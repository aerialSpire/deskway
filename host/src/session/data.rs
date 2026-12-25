//! The browser workspace. Opening a channel starts no host program.

use std::collections::{HashMap, VecDeque};
use std::sync::{mpsc::Sender, Arc, Mutex};
use std::time::{Duration, Instant};

use peer::state::Signal;
use str0m::channel::{Channel, ChannelData, ChannelId, Reliability};
use str0m::Event;
use wire::control::Control;
use wire::types::Reason;
use super::terminal::registry::PresentationList;

use super::terminal::{self, registry::{Lease, Release, ShellReply}, Port, Terminal};
use super::file_manager::FileManager;
use super::{file_transfer::{Page, Transfers}, Cx, Role, SessionEvent};
use crate::workspace::BrowserUser;
#[cfg(desktop_host)]
use wire::control::{Password, UnlockResult};
use wire::control::WorkspaceRefusal;

const WORKSPACE_RETRY: Duration = Duration::from_millis(250);

#[derive(PartialEq, Eq)]
struct WorkspaceAccess {
    reason: Option<Reason>,
    user: Option<u64>,
    account: Option<String>,
}

struct LiveWorkspace {
    browser: crate::workspace::Browser,
    page: Arc<Mutex<Page>>,
    #[cfg(desktop_host)]
    unlock: Arc<crate::workspace::unlock::Unlock>,
    #[cfg(desktop_host)]
    audit: Arc<crate::audit::Audit>,
    published: Option<WorkspaceAccess>,
    account_retry: Option<Instant>,
    #[cfg(desktop_host)]
    unlocking: bool,
    #[cfg(desktop_host)]
    unlock_reply: Option<Control>,
}

impl LiveWorkspace {
    fn access(&mut self, reason: Option<Reason>, user: Option<u64>, now: Instant) -> Option<WorkspaceAccess> {
        let locked = reason == Some(Reason::Locked);
        if let Some(previous) = self.published.as_ref().filter(|state| state.reason == reason && state.user == user) {
            if !locked || previous.account.is_some() || self.account_retry.is_some_and(|when| when > now) {
                return None;
            }
        }
        #[cfg(desktop_host)]
        let account = user.filter(|_| locked).and_then(|user| self.unlock.account(user));
        #[cfg(not(desktop_host))]
        let account = None;
        self.account_retry = (locked && account.is_none()).then_some(now + WORKSPACE_RETRY);
        let access = WorkspaceAccess { reason, user, account };
        (self.published.as_ref() != Some(&access)).then_some(access)
    }
}

struct ChannelPort<'a>(Channel<'a>);

impl Port for ChannelPort<'_> {
    fn write(&mut self, binary: bool, data: &[u8]) -> anyhow::Result<bool> {
        Ok(self.0.write(binary, data)?)
    }

    fn buffered(&mut self) -> usize {
        self.0.buffered_amount()
    }
}

pub struct Data {
    lease: Lease,
    live: LiveWorkspace,
    greeting: Option<Vec<Control>>,
    /// The hello the browser got, once it did.
    hello: Option<Control>,
    terminals: HashMap<ChannelId, Terminal>,
    replay_gzip: bool,
    transfers: Option<Transfers>,
    manager: Option<FileManager>,
    files_visible: bool,
    reported_tools: (bool, bool),
    content: Option<Transfers>,
    browser: Option<BrowserUser>,
    status: Option<StatusStream>,
    shells: bool,
    // One shell job or its unsent reply, plus one busy write result and one coalesced read.
    shell_request: Option<(ChannelId, bool, Option<ShellReply>)>,
    shell_rejection: Option<(ShellReply, bool)>,
    shell_read_waiting: bool,
    own: Sender<SessionEvent>,
    #[cfg(desktop_host)]
    last_url: Option<u32>,
    #[cfg(desktop_host)]
    can_open_url: bool,
}

impl Data {
    pub(crate) fn new(workspace: crate::platform::WorkspaceSession, own: Sender<SessionEvent>, greeting: Vec<Control>) -> Self {
        #[cfg(desktop_host)]
        let can_open_url = greeting.iter().any(|message| matches!(message, Control::Hello { caps, .. }
            if [wire::caps::DESK, wire::caps::INPUT].into_iter().all(|cap| caps.iter().any(|value| value == cap))));
        Self {
            lease: workspace.lease,
            live: LiveWorkspace { browser: workspace.browser, page: workspace.page, published: None, account_retry: None,
                #[cfg(desktop_host)]
                unlock: workspace.unlock,
                #[cfg(desktop_host)]
                audit: workspace.audit,
                #[cfg(desktop_host)]
                unlocking: false,
                #[cfg(desktop_host)]
                unlock_reply: None,
            },
            greeting: Some(greeting),
            hello: None,
            terminals: HashMap::new(),
            replay_gzip: false,
            manager: None,
            files_visible: false,
            reported_tools: (false, false),
            content: None,
            transfers: None,
            own,
            #[cfg(desktop_host)]
            last_url: None,
            #[cfg(desktop_host)]
            can_open_url,
            browser: None,
            status: None,
            shells: false,
            shell_request: None,
            shell_rejection: None,
            shell_read_waiting: false,
        }
    }

    // Idle channels and subscriptions to the terminal inventory are not remote use.
    fn active_tools(&self) -> (bool, bool) {
        let terminal = self.terminals.values().any(|term| term.id().is_some());
        let files = (self.files_visible && self.manager.as_ref().is_some_and(|m| m.asked.channel.is_some()))
            || [&self.transfers, &self.content].into_iter().flatten().any(|t| !t.idle());
        (terminal, files)
    }

    fn report_tools(&mut self, cx: &Cx, tools: (bool, bool)) {
        if self.reported_tools == tools { return; }
        self.reported_tools = tools;
        let (terminal, files) = tools;
        cx.update(super::SessionUpdate::Tools { id: self.lease.id().to_owned(), terminal, files });
    }

    fn bind_files(&mut self, browser: BrowserUser, page: Arc<Mutex<Page>>) {
        let (lease, own) = (&self.lease, &self.own);
        self.manager = Some(FileManager::new(browser.manage.clone(), browser.close_manager.clone(), lease.clone(), own.clone()));
        self.content = Some(Transfers::content(browser.transfers.clone(), browser.read_content.clone(), browser.work_content.clone(), lease.clone(), own.clone()));
        self.transfers = Some(Transfers::new(browser.transfers.clone(), page, lease.clone(), own.clone()));
        self.browser = Some(browser);
    }

    /// Whether the person may use this computer's workspace now: signed in there, unlocked.
    pub(super) fn open_to_person(&self) -> bool {
        self.authenticated() && self.browser.is_some() && self.lease.is_admitted()
    }

    pub(super) fn authenticated(&self) -> bool {
        self.greeting.is_none() && self.lease.registered()
    }

    #[cfg(desktop_host)]
    fn unlock(&mut self, cx: &mut Cx, password: Password) {
        use crate::workspace::unlock::reply;
        if !cx.active() || !self.authenticated() { return; }
        let live = &mut self.live;
        if live.unlocking || live.unlock_reply.is_some() { return; }
        let Some(check) = self.lease.unlock_check() else {
            live.unlock_reply = Some(reply(UnlockResult::Unavailable));
            return;
        };
        let (lease, own) = (self.lease.clone(), self.own.clone());
        let (unlock, audit, device) = (live.unlock.clone(), live.audit.clone(), self.lease.credential().unwrap_or_default());
        live.unlocking = std::thread::Builder::new().name("workspace-unlock".into()).spawn(move || {
            let started = Instant::now();
            let write_audit = |what, ms| audit.write(&crate::audit::Record { call: None,
                at: crate::auth::unix_now(), client: &lease.name(), credential: &device,
                // The host's own: read back under its id.
                session: lease.id(), target: "", access: "native", tool: "workspace_unlock", what, detail: String::new(), ms,
            });
            let (result, completed) = unlock.attempt(check.user, password.expose(),
                || lease.checking_unlock(check), || lease.grant_unlock(check));
            drop(password);
            if completed {
                if let Control::WorkspaceUnlockResult { result, .. } = &result {
                    write_audit(result.as_str(), Some(started.elapsed().as_millis() as u64));
                }
            }
            let _ = own.send(SessionEvent::WorkspaceUnlock(result));
        }).is_ok();
        if !live.unlocking { live.unlock_reply = Some(reply(UnlockResult::Unavailable)); }
    }

    fn sync_workspace(&mut self, cx: &mut Cx) -> Option<Instant> {
        #[cfg(desktop_host)]
        if let Some(reply) = &self.live.unlock_reply {
            if !cx.try_send_control(reply) {
                return Some(Instant::now() + Duration::from_millis(50));
            }
            self.live.unlock_reply = None;
        }
        if self.browser.as_ref().and_then(|browser| browser.send_guard.as_ref()).is_some_and(|guard| !guard()) {
            self.pause_workspace(cx);
        }
        let user = self.lease.user();
        let mut reason = self.lease.workspace_access();
        let mut retry = None;
        if reason.is_some() {
            if self.browser.is_some() {
                self.pause_workspace(cx);
            }
        } else if self.browser.is_none() {
            let live = &self.live;
            let browser = user.and_then(|user| (live.browser.bind)(user, self.lease.unlocked()));
            if let Some(browser) = browser {
                let page = live.page.clone();
                self.bind_files(browser, page);
            } else {
                reason = Some(Reason::NoUserSession);
                retry = Some(Instant::now() + WORKSPACE_RETRY);
            }
        }
        let live = &mut self.live;
        let access = live.access(reason, user, Instant::now());
        let retry = retry.or(live.account_retry);
        let Some(access) = access else { return retry; };
        let reason_value = match reason {
            None => None,
            Some(Reason::Locked) => Some(WorkspaceRefusal::Locked),
            Some(Reason::ViewOnly) => Some(WorkspaceRefusal::ViewOnly),
            Some(_) => Some(WorkspaceRefusal::NoUserSession),
        };
        if cx.try_send_control(&Control::WorkspaceAccess { reason: reason_value, account: access.account.clone() }) {
            live.published = Some(access);
            retry
        } else {
            Some(Instant::now() + Duration::from_millis(50))
        }
    }

    fn pause_workspace(&mut self, cx: &mut Cx) {
        self.live.published = None;
        self.live.account_retry = None;
        let channels = [self.manager.as_ref().and_then(|manager| manager.asked.channel),
            self.transfers.as_ref().and_then(Transfers::channel), self.content.as_ref().and_then(Transfers::channel)];
        for id in channels.into_iter().flatten() { cx.rtc.direct_api().close_data_channel(id); }
        let at = Instant::now();
        for (id, mut terminal) in self.terminals.drain() {
            cx.rtc.direct_api().close_data_channel(id);
            terminal.transport_closed(at);
        }
        self.files_visible = false;
        self.manager = None;
        if let Some(mut content) = self.content.take() { content.ended(Reason::Left); }
        if let Some(mut transfers) = self.transfers.take() { transfers.detach(); }
        self.browser = None;
    }

    #[cfg(desktop_host)]
    fn open_terminal_url(&mut self, seq: u32, id: u64, text: String) {
        if self.last_url.is_some_and(|last| seq == last || seq.wrapping_sub(last) >= 1 << 31) {
            return;
        }
        self.last_url = Some(seq);
        let dispatch = self.browser.as_ref().and_then(|browser| {
            let url = crate::workspace::terminal_url(&text)?;
            let allowed = self.terminals.values().find_map(|terminal| terminal.open_url_guard(id))?;
            Some((browser.open_url.clone(), url.to_string(), allowed, super::asked::WorkerSlot::for_files()?))
        });
        let own = self.own.clone();
        if let Some((open, url, allowed, slot)) = dispatch {
            std::thread::spawn(move || {
                let _slot = slot;
                let ok = open(url, &allowed);
                let _ = own.send(SessionEvent::TerminalUrlResult { seq, ok });
            });
        } else {
            let _ = own.send(SessionEvent::TerminalUrlResult { seq, ok: false });
        }
    }

    fn start_shell_request(&mut self, channel: ChannelId, change: Option<(u32, String)>) {
        let seq = change.as_ref().map(|(seq, _)| *seq);
        let (lease, own) = (self.lease.clone(), self.own.clone());
        let pending = std::thread::Builder::new().name("shell-settings".into()).spawn(move || {
            let reply = lease.shell_reply(change);
            let _ = own.send(SessionEvent::ShellReply { channel, reply });
        }).err().map(|_| ShellReply::failed(seq));
        self.shell_request = Some((channel, seq.is_some(), pending));
    }

    fn queue_shell_request(&mut self, channel: ChannelId, change: Option<(u32, String)>) -> bool {
        match (change, self.shell_request.as_ref()) {
            (Some(_), _) if self.shell_rejection.is_some() => return false,
            (Some((seq, _)), Some(_)) => {
                self.shell_rejection = Some((ShellReply::failed(Some(seq)), false));
            }
            (None, Some((_, writing, _))) => self.shell_read_waiting |= *writing,
            (change, None) => self.start_shell_request(channel, change),
        }
        true
    }

    fn request_shells(&mut self, cx: &mut Cx, channel: ChannelId, change: Option<(u32, String)>) {
        if !self.shells || !cx.active() { return; }
        if change.is_some() && self.shell_rejection.is_some() { self.flush_shell_reply(cx); }
        if !self.queue_shell_request(channel, change) {
            if let Some((_, logged)) = &mut self.shell_rejection {
                if !std::mem::replace(logged, true) {
                    cx.log(format_args!("shell write rejected: busy reply already waiting for credit"));
                }
            }
        }
    }

    fn end_terminal(&mut self, cx: &mut Cx, id: u64) {
        if let Some(reply) = self.end_terminal_reply(cx.active(), id) {
            super::send_message(cx.rtc, cx.control(), &reply);
        }
    }

    fn end_terminal_reply(&mut self, active: bool, id: u64) -> Option<Control> {
        self.greeting.is_none().then(|| Control::EndTerminalResult {
            id, ok: active && match self.lease.terminate_by_id(id) {
                Some(Ok(terminated)) => {
                    if let Some(terminal) = self.terminals.values_mut().find(|terminal| terminal.id() == Some(id)) {
                        terminal.terminated(terminated);
                    }
                    true
                }
                Some(Err(error)) => {
                    eprintln!("{}: {error}", crate::i18n::t("terminal.close_failed"));
                    false
                }
                None => false,
            },
        })
    }

    fn pump_shell_replies(&mut self, id: ChannelId, port: &mut impl Port) -> anyhow::Result<bool> {
        let mut send = |reply: &ShellReply| -> anyhow::Result<bool> {
            Ok(port.buffered() <= wire::DATA_CHUNK
                && self.lease.publish_shell_reply(reply, |json| port.write(false, json.as_bytes()))?)
        };
        let sent = (|| {
            let mut progress = false;
            if let Some((_, _, Some(reply))) = self.shell_request.as_ref().filter(|(channel, _, _)| *channel == id) {
                let sent = send(reply);
                if matches!(sent, Ok(false)) { return Ok(false); }
                self.shell_request = None;
                sent?;
                progress = true;
            }
            if let Some((reply, _)) = &self.shell_rejection {
                let sent = send(reply);
                if !matches!(sent, Ok(false)) {
                    self.shell_rejection = None;
                    sent?;
                    progress = true;
                }
            }
            Ok(progress)
        })();
        if self.shell_request.is_none() && std::mem::take(&mut self.shell_read_waiting) {
            self.start_shell_request(id, None);
        }
        sent
    }

    /// Writes the shell replies that fit; the rest goes when the control channel has room again
    /// (its buffered-low event).
    fn flush_shell_reply(&mut self, cx: &mut Cx) -> Option<Instant> {
        if !cx.active() || (self.shell_request.is_none() && self.shell_rejection.is_none()) { return None; }
        let id = cx.control()?;
        let mut port = ChannelPort(cx.rtc.channel(id)?);
        match self.pump_shell_replies(id, &mut port) {
            Ok(_) => None,
            Err(error) => {
                cx.log(format_args!("cannot write shell reply: {error:#}"));
                Some(Instant::now())
            }
        }
    }

    pub(super) fn control_message(&mut self, cx: &mut Cx, d: ChannelData, control: Control) -> bool {
        match control {
            Control::Hello { caps, .. } => {
                // The browser opens the shell after our hello, with its caps already known.
                if let Some(greeting) = self.greeting.take() {
                    let both = |capability| caps.iter().any(|cap| cap == capability) && greeting.iter().any(|message| {
                        matches!(message, Control::Hello { caps, .. } if caps.iter().any(|cap| cap == capability))
                    });
                    self.shells = both(wire::caps::SHELLS);
                    self.replay_gzip = both(wire::caps::REPLAY_GZIP);
                    self.status = Some(StatusStream::default());
                    for message in greeting {
                        super::send_message(cx.rtc, Some(d.id), &message);
                        if matches!(message, Control::Hello { .. }) { self.hello = Some(message); }
                    }
                }
            }
            Control::FilesView { visible } if cx.active() && self.authenticated() => self.files_visible = visible,
            Control::Shells {} => self.request_shells(cx, d.id, None),
            Control::SetShell { seq, id } => self.request_shells(cx, d.id, Some((seq, id))),
            Control::TerminalGroup { seq, op } => {
                let ok = cx.active() && self.authenticated() && self.lease.edit_group(op);
                super::send_message(cx.rtc, Some(d.id), &Control::TerminalGroupResult { seq, ok });
            }
            Control::EndTerminal { id } => self.end_terminal(cx, id),
            Control::TerminalRename { id, name } if cx.active() && self.authenticated() => self.lease.rename(id, &name),
            Control::TerminalSeen { id } if cx.active() && self.authenticated() => self.lease.seen(id),
            #[cfg(desktop_host)]
            Control::WorkspaceUnlock { password } => {
                use zeroize::Zeroize;
                let mut bytes = d.data;
                bytes.zeroize();
                self.unlock(cx, password);
            }
            #[cfg(desktop_host)]
            Control::OpenTerminalUrl { seq, id, url } if self.can_open_url && cx.active() && self.authenticated() => {
                self.open_terminal_url(seq, id, url);
            }
            Control::End { reason, .. } => return cx.signal(Signal::PeerEnded(reason)),
            _ => {}
        }
        false
    }

    fn open_terminal(&mut self, id: ChannelId) -> bool {
        if self.terminals.len() >= 32 { return false; }
        let own = self.own.clone();
        let mut terminal = Terminal::new(self.lease.clone(), move || { let _ = own.send(SessionEvent::TerminalReady); });
        terminal.negotiate(true, self.replay_gzip);
        self.terminals.insert(id, terminal);
        true
    }

    fn close_terminal(&mut self, id: ChannelId, lost_at: Instant) -> bool {
        let Some(mut terminal) = self.terminals.remove(&id) else { return false };
        terminal.transport_closed(lost_at);
        true
    }

    fn poll_terminal(cx: &mut Cx, id: ChannelId, terminal: &mut Terminal) -> Option<Instant> {
        let mut port = ChannelPort(cx.rtc.channel(id)?);
        match terminal.pump(&mut port) {
            Ok(progress) => progress.then(Instant::now),
            Err(failure) => {
                terminal.pump_failed(failure);
                // If the channel cannot send even an error, its close reports the failure.
                if terminal.pump(&mut port).is_err() {
                    cx.rtc.direct_api().close_data_channel(id);
                    terminal.discard_reply();
                }
                Some(Instant::now())
            }
        }
    }
}

impl Role for Data {
    /// The browser hears a hello again when it says something else than the one it got.
    fn caps_changed(&mut self, cx: &mut Cx, caps: Vec<String>) {
        let greeted = self.greeting.is_none();
        for message in self.greeting.iter_mut().flatten().chain(&mut self.hello) {
            let Control::Hello { caps: said, .. } = message else { continue };
            if *said == caps { continue; }
            said.clone_from(&caps);
            if greeted { super::send_message(cx.rtc, cx.control(), message); }
        }
    }

    fn send_guard(&self) -> Option<peer::net::SendGuard> {
        self.browser.as_ref().and_then(|browser| browser.send_guard.clone())
    }

    fn releaser(&self) -> Box<dyn Fn() + Send> {
        Box::new(|| {})
    }

    fn channel_open(&mut self, cx: &mut Cx, id: ChannelId, label: &str) -> bool {
        let reliable = cx.rtc.channel(id).is_some_and(|ch| {
            ch.config().is_some_and(|c| c.ordered && matches!(c.reliability, Reliability::Reliable))
        });
        if reliable && label == "control" && cx.control().is_none() { return true; }
        if reliable && self.open_to_person() {
            match label {
                wire::terminal::CHANNEL if self.open_terminal(id) => {
                    if let Some(mut channel) = cx.rtc.channel(id) {
                        channel.set_buffered_amount_low_threshold(terminal::LOW - 1);
                    }
                    return false;
                }
                wire::file_transfer::CHANNEL => {
                    if let Some(transfer) = &mut self.transfers {
                        if let Some(old) = transfer.attach(id) {
                            cx.rtc.direct_api().close_data_channel(old);
                        }
                        return false;
                    }
                }
                wire::file_manager::CHANNEL => {
                    if let Some(manager) = self.manager.as_mut().filter(|manager| manager.asked.channel.is_none()) {
                        manager.asked.channel = Some(id);
                        return false;
                    }
                }
                wire::file_content::CHANNEL => {
                    if let Some(content) = self.content.as_mut().filter(|content| content.channel().is_none()) {
                        content.attach(id);
                        return false;
                    }
                }
                _ => {}
            }
        }
        cx.rtc.direct_api().close_data_channel(id);
        false
    }

    fn control_open(&mut self, cx: &mut Cx) {
        if let Some(mut channel) = cx.control().and_then(|id| cx.rtc.channel(id)) {
            channel.set_buffered_amount_low_threshold(wire::DATA_CHUNK);
        }
    }

    fn channel_data(&mut self, cx: &mut Cx, d: ChannelData) -> bool {
        if cx.control() == Some(d.id) && !d.binary {
            if let Ok(message) = serde_json::from_slice(&d.data) {
                return self.control_message(cx, d, message);
            }
        } else if !self.authenticated() || !self.lease.is_admitted() {
            return false;
        } else if let Some(terminal) = self.terminals.get_mut(&d.id) {
            terminal.message(cx.active(), d.binary, d.data);
        } else if let Some(manager) = self.manager.as_mut().filter(|m| m.asked.channel == Some(d.id)) {
            manager.asked.receive(cx, &d);
        } else if let Some(content) = self.content.as_mut().filter(|t| t.channel() == Some(d.id)) {
            if !content.receive(d.data, d.binary) {
                cx.rtc.direct_api().close_data_channel(d.id);
                content.protocol_error();
            }
        } else if let Some(transfer) = self.transfers.as_mut().filter(|t| t.channel() == Some(d.id)) {
            if !transfer.receive(d.data, d.binary) {
                cx.rtc.direct_api().close_data_channel(d.id);
                transfer.protocol_error();
            }
        }
        false
    }

    fn rtc_event(&mut self, cx: &mut Cx, e: Event) {
        if matches!(e, Event::ChannelBufferedAmountLow(id) if cx.control() == Some(id)) {
            self.flush_shell_reply(cx);
        }
        if let Event::ChannelClose(id) = e {
            if cx.control() == Some(id) {
                self.shell_request = None;
                self.shell_rejection = None;
                self.shell_read_waiting = false;
            }
            if self.close_terminal(id, cx.lost_at().unwrap_or_else(Instant::now)) { return; }
            if let Some(manager) = self.manager.as_mut().filter(|m| m.asked.channel == Some(id)) { manager.asked.detach(); }
            if let Some(content) = self.content.as_mut().filter(|t| t.channel() == Some(id)) { content.ended(Reason::Left); }
            if let Some(transfer) = self.transfers.as_mut().filter(|t| t.channel() == Some(id)) {
                transfer.detach();
            }
        }
    }

    #[cfg(desktop_host)]
    fn terminal_url_result(&mut self, cx: &mut Cx, seq: u32, ok: bool) {
        if self.authenticated() {
            super::send_message(cx.rtc, cx.control(), &Control::OpenTerminalUrlResult { seq, ok });
        }
    }

    #[cfg(desktop_host)]
    fn workspace_unlock_result(&mut self, result: Control) {
        self.live.unlocking = false;
        self.live.unlock_reply = Some(result);
    }

    fn shell_reply(&mut self, channel: ChannelId, reply: ShellReply) {
        if let Some((id, _, pending)) = &mut self.shell_request {
            if *id == channel && pending.is_none() { *pending = Some(reply); }
        }
    }

    fn answered(&mut self, channel: ChannelId, parts: Vec<Vec<u8>>) {
        if let Some(manager) = self.manager.as_mut() {
            manager.asked.answered(channel, parts);
        }
    }

    fn ended(&mut self, reason: Reason, lost_at: Option<Instant>) {
        self.lease.end(match reason {
            Reason::Failed | Reason::Gone if self.greeting.is_none() => Release::Lost(lost_at.unwrap_or_else(Instant::now)),
            Reason::Failed | Reason::Gone => Release::Explicit(Reason::Failed),
            reason => Release::Explicit(reason),
        });
        self.manager = None;
        if let Some(mut content) = self.content.take() { content.ended(Reason::Left); }
        if let Some(mut transfer) = self.transfers.take() {
            transfer.ended(reason);
        } else {
            self.live.page.lock().unwrap().ended(self.lease.id(), reason);
        }
    }

    fn before_wait(&mut self, cx: &mut Cx, _: usize) -> Option<Instant> {
        if !cx.active() || !self.authenticated() {
            self.report_tools(cx, (false, false));
            return None;
        }
        let access = self.sync_workspace(cx);
        if !self.lease.is_admitted() {
            self.report_tools(cx, (false, false));
            return access;
        }
        let shells = self.flush_shell_reply(cx);
        let status = self.live.published.as_ref().filter(|access| access.reason.is_none())
            .and_then(|_| self.status.as_mut()).and_then(|status| status.poll(cx, &self.lease, self.shells));
        let terminals = self.terminals.iter_mut().flat_map(|(&id, terminal)| {
            Self::poll_terminal(cx, id, terminal).into_iter().chain(terminal.poll_send_offers(cx))
        }).min();
        let transfer = self.transfers.as_mut().and_then(|t| t.poll(cx));
        let manager = self.manager.as_mut().and_then(|m| m.poll(cx));
        let content = self.content.as_mut().and_then(|t| t.poll(cx));
        self.report_tools(cx, self.active_tools());
        terminals.into_iter().chain(transfer).chain(manager).chain(content).chain(status).chain(shells).chain(access).min()
    }
}

#[derive(Default)]
struct StatusStream {
    last: Option<PresentationList>,
    sent_at: HashMap<u64, Instant>,
    next: Option<Instant>,
    revision: u64,
    pending: VecDeque<Vec<u8>>,
}

impl StatusStream {
    fn poll(&mut self, cx: &mut Cx, lease: &Lease, shells: bool) -> Option<Instant> {
        let id = cx.control()?;
        let mut channel = cx.rtc.channel(id)?;
        let now = Instant::now();
        let queued = !self.pending.is_empty();
        if !queued { self.collect(lease, shells, now)?; }
        while let Some(frame) = self.pending.front() {
            if channel.buffered_amount() > wire::DATA_CHUNK || !channel.write(false, frame).ok()? {
                return Some(now + Duration::from_millis(50));
            }
            self.pending.pop_front();
        }
        if queued { Some(now) } else { self.next }
    }

    fn collect(&mut self, lease: &Lease, shells: bool, now: Instant) -> Option<()> {
        let throttled = self.next.is_some_and(|next| now < next);
        let unchanged_holder = self.last.as_ref().filter(|_| throttled).map(|last| last.holder_version);
        let Some(mut snapshot) = lease.presentation(unchanged_holder) else { return Some(()) };
        if !shells {
            for row in &mut snapshot.terminals { row.shell = None; }
        }
        let changes = status_changes(self.last.as_ref(), &mut snapshot, &self.sent_at, now);
        if !changes.empty() {
            let rev = self.revision + 1;
            let changed: Vec<_> = changes.terminals.iter().map(|row| row.status.id).collect();
            let removed = changes.removed.clone();
            self.pending = status_batches(rev, &snapshot.epoch, changes)?;
            self.revision = rev;
            if let Some(removed) = removed { for id in removed { self.sent_at.remove(&id); } }
            self.sent_at.extend(changed.into_iter().map(|id| (id, now)));
        }
        self.last = Some(snapshot);
        self.next = Some(now + Duration::from_secs(1));
        Some(())
    }
}

#[derive(Default)]
struct StatusChanges {
    terminals: Vec<wire::types::TerminalPresentation>,
    removed: Option<Vec<u64>>,
    order: Option<Vec<u64>>,
    groups: Option<Vec<wire::types::TerminalGroup>>,
}

impl StatusChanges {
    fn empty(&self) -> bool {
        self.terminals.is_empty() && self.removed.is_none() && self.order.is_none() && self.groups.is_none()
    }

    fn frame(self, epoch: &str, rev: u64, more: bool) -> Option<Vec<u8>> {
        serde_json::to_vec(&Control::TerminalList { epoch: epoch.into(), rev, more,
            terminals: self.terminals, removed: self.removed, order: self.order, groups: self.groups,
        }).ok()
    }
}

fn status_changes(previous: Option<&PresentationList>, next: &mut PresentationList,
    sent_at: &HashMap<u64, Instant>, now: Instant) -> StatusChanges {
    let previous = previous.filter(|last| last.epoch == next.epoch);
    let old: HashMap<_, _> = previous.into_iter().flat_map(|list| &list.terminals)
        .map(|row| (row.status.id, row)).collect();
    let order: Vec<_> = next.terminals.iter().map(|row| row.status.id).collect();
    let present: std::collections::HashSet<_> = order.iter().copied().collect();
    let removed: Vec<_> = previous.into_iter().flat_map(|list| &list.terminals)
        .map(|row| row.status.id).filter(|id| !present.contains(id)).collect();
    let mut changes = StatusChanges {
        removed: (!removed.is_empty()).then_some(removed),
        order: previous.is_none_or(|last| !last.terminals.iter().map(|row| row.status.id)
            .eq(order.iter().copied())).then_some(order),
        groups: previous.is_none_or(|last| last.groups != next.groups).then(|| next.groups.clone()),
        ..StatusChanges::default()
    };
    for row in &mut next.terminals {
        if let Some(&old) = old.get(&row.status.id) {
            if sent_at.get(&row.status.id).is_some_and(|at| now.duration_since(*at) < Duration::from_secs(10)) {
                let output = std::mem::replace(&mut row.last_output, old.last_output);
                if row != old { row.last_output = output; }
            }
            if row == old { continue; }
        }
        changes.terminals.push(row.clone());
    }
    changes
}

fn status_batches(rev: u64, epoch: &str, changes: StatusChanges) -> Option<VecDeque<Vec<u8>>> {
    let mut frames = VecDeque::new();
    let mut batch = StatusChanges::default();
    // The epoch, revision, and array names and separators.
    const ENVELOPE: usize = 192;
    let mut size = ENVELOPE;
    let mut reserve = |cost: usize, batch: &mut StatusChanges| {
        if cost + ENVELOPE >= wire::DATA_CHUNK { return None; }
        if size + cost >= wire::DATA_CHUNK {
            frames.push_back(std::mem::take(batch).frame(epoch, rev, true)?);
            size = ENVELOPE;
        }
        size += cost;
        Some(())
    };
    for row in changes.terminals {
        reserve(serde_json::to_vec(&row).ok()?.len() + 1, &mut batch)?;
        batch.terminals.push(row);
    }
    macro_rules! append {
        ($field:ident) => {
            if let Some(values) = changes.$field {
                batch.$field.get_or_insert_with(Vec::new);
                for value in values {
                    reserve(serde_json::to_vec(&value).ok()?.len() + 1, &mut batch)?;
                    batch.$field.get_or_insert_with(Vec::new).push(value);
                }
            }
        };
    }
    append!(removed);
    append!(order);
    append!(groups);
    frames.push_back(batch.frame(epoch, rev, false)?);
    Some(frames)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::terminal::registry::Registry;
    use crate::wake::Waker;
    use str0m::channel::ChannelConfig;

    fn presentation_row(id: u64) -> wire::types::TerminalPresentation {
        serde_json::from_value(serde_json::json!({ "id": id, "number": id, "since": 1, "attached": false,
            "name": "", "group": "home", "workspace_group": "home" })).unwrap()
    }

    #[test]
    fn random_list_edits_reconstruct_the_full_list_across_frames() {
        let mut seed = 41u64;
        let mut random = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            seed >> 32
        };
        let mut previous = None;
        let mut applied = HashMap::new();
        let mut order = Vec::new();
        let mut groups = Vec::new();
        let mut split = false;
        for rev in 1..=50 {
            let mut terminals: Vec<_> = (1..=160).filter_map(|id| {
                (random() % 7 != 0).then(|| {
                    let mut row = presentation_row(id);
                    row.title = Some(format!("{} {}", random() % 8, "x".repeat(600)));
                    row
                })
            }).collect();
            let len = terminals.len();
            terminals.rotate_left(random() as usize % len);
            let mut next = PresentationList { epoch: "run".into(), terminals, holder_version: 1,
                groups: vec![wire::types::TerminalGroup { id: "home".into(), name: format!("Home {}", random() % 4),
                    kind: wire::types::GroupKind::Workspace, color: None, directory: None }] };
            let changes = status_changes(previous.as_ref(), &mut next, &HashMap::new(), Instant::now());
            let frames = status_batches(rev, &next.epoch, changes).unwrap();
            split |= frames.len() > 1;
            let mut new_order = None;
            let mut new_groups = None;
            for (index, frame) in frames.iter().enumerate() {
                assert!(frame.len() <= wire::DATA_CHUNK);
                let Control::TerminalList { rev: revision, more, terminals, removed, order, groups, .. } = serde_json::from_slice(frame).unwrap() else { panic!("expected terminal list") };
                assert_eq!(revision, rev);
                assert_eq!(more, index + 1 < frames.len());
                for id in removed.into_iter().flatten() { applied.remove(&id); }
                applied.extend(terminals.into_iter().map(|row| (row.status.id, row)));
                if let Some(order) = order { new_order.get_or_insert_with(Vec::new).extend(order); }
                if let Some(groups) = groups { new_groups.get_or_insert_with(Vec::new).extend(groups); }
            }
            if let Some(next) = new_order { order = next; }
            if let Some(next) = new_groups { groups = next; }
            assert_eq!(order.iter().map(|id| &applied[id]).collect::<Vec<_>>(), next.terminals.iter().collect::<Vec<_>>());
            assert_eq!(groups, next.groups);
            assert_eq!(applied.len(), order.len());
            previous = Some(next);
        }
        assert!(split);
    }

    #[test]
    fn a_time_only_change_waits_ten_seconds() {
        let mut next = PresentationList { epoch: "run".into(), terminals: vec![presentation_row(1)],
            holder_version: 0, groups: Vec::new() };
        let previous = PresentationList { epoch: next.epoch.clone(), terminals: next.terminals.clone(),
            holder_version: 0, groups: Vec::new() };
        let now = Instant::now();
        let sent = HashMap::from([(1, now)]);
        for seconds in [1, 9, 10] {
            next.terminals[0].last_output = Some(123);
            let delta = status_changes(Some(&previous), &mut next, &sent, now + Duration::from_secs(seconds));
            assert_eq!(delta.empty(), seconds < 10);
        }
    }

    #[test]
    fn a_change_of_holder_bypasses_the_presentation_rate_limit() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
        let first = admitted(&registry, "first");
        let second = admitted(&registry, "second");
        let now = Instant::now();
        let mut status = StatusStream::default();
        status.collect(&first.lease, true, now).unwrap();
        assert_eq!(status.revision, 1);
        let mut terminal = Terminal::new(first.lease.clone(), || {});
        terminal.message(true, false, br#"{"t":"open","new":true,"rows":24,"cols":80}"#.to_vec());
        let id = terminal.id().unwrap();
        status.collect(&first.lease, true, now).unwrap();
        assert_eq!(status.revision, 2);
        first.lease.rename(id, "Shell");
        status.collect(&first.lease, true, now).unwrap();
        assert_eq!(status.revision, 2);
        status.collect(&first.lease, true, now + Duration::from_secs(1)).unwrap();
        assert_eq!(status.revision, 3);
        let mut other = Terminal::new(second.lease, || {});
        other.message(true, false, serde_json::to_vec(&serde_json::json!({
            "t": "open", "id": id, "take": true, "rows": 24, "cols": 80
        })).unwrap());
        status.collect(&first.lease, true, now + Duration::from_secs(1)).unwrap();
        assert_eq!(status.revision, 4);
        assert_eq!(status.last.unwrap().terminals[0].closable, Some(false));
    }

    fn admitted(registry: &Registry, id: &str) -> Data {
        let lease = registry.admit(id.into(), "browser".into(), id.into());
        let browser = crate::workspace::local_browser(
            crate::platform::shells::BrowserPtys::testing(|_, _| Ok(terminal::registry::fake_pty())),
            Arc::new(|| crate::platform::WorkspaceState::READY),
        );
        let page = super::super::file_transfer::Registry::default().admit(
            id, "page", id, Instant::now(),
        );
        let workspace = crate::platform::WorkspaceSession { lease, browser, page,
            #[cfg(desktop_host)]
            unlock: crate::workspace::unlock::Unlock::testing(|_| None),
            #[cfg(desktop_host)]
            audit: Arc::new(crate::audit::Audit::new(None)),
        };
        let mut data = Data::new(workspace, std::sync::mpsc::channel().0, Vec::new());
        data.greeting = None;
        data
    }

    #[cfg(desktop_host)]
    #[test]
    fn missing_locked_account_retries_and_is_published_when_known() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
        let mut data = admitted(&registry, "session");
        let live = &mut data.live;
        use std::sync::atomic::{AtomicUsize, Ordering};
        let lookups = Arc::new(AtomicUsize::new(0));
        let calls = lookups.clone();
        live.unlock = crate::workspace::unlock::Unlock::testing(move |user|
            (calls.fetch_add(1, Ordering::Relaxed) == 1).then(|| format!("User {user}")));

        let now = Instant::now();
        let reason = Some(Reason::Locked);
        let user = Some(42);
        let first = live.access(reason, user, now).unwrap();
        assert_eq!(first.account, None);
        live.published = Some(first);
        assert_eq!(live.account_retry, Some(now + WORKSPACE_RETRY));
        assert!(live.access(reason, user, now).is_none());
        assert_eq!(lookups.load(Ordering::Relaxed), 1);

        let access = live.access(reason, user, now + WORKSPACE_RETRY).unwrap();
        assert_eq!(access.account.as_deref(), Some("User 42"));
        live.published = Some(access);
        assert_eq!(live.account_retry, None);
        assert!(live.access(reason, user, now + 2 * WORKSPACE_RETRY).is_none());
        assert_eq!(lookups.load(Ordering::Relaxed), 2);
    }

    fn rtc_with_test_cert() -> str0m::Rtc {
        str0m::Rtc::builder().set_dtls_cert(crate::session::test_cert()).build(Instant::now())
    }

    #[test]
    fn file_manager_survives_a_channel_close() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
        let mut data = admitted(&registry, "session");
        let browser = (data.live.browser.bind)(data.lease.user().unwrap(), false).unwrap();
        data.bind_files(browser, data.live.page.clone());
        let now = Instant::now();
        let mut rtc = rtc_with_test_cert();
        let mut peer = super::super::Peer { session: "session".into(), out: Waker::default().channel().0,
            updates: Waker::default().channel().0, established: false, machine: peer::state::Machine::new(now),
            control: None, release: Box::new(|| {}), started: now, lost_at: None };
        let id = rtc.sdp_api().add_channel(wire::file_manager::CHANNEL.into());
        data.manager.as_mut().unwrap().asked.channel = Some(id);
        assert_eq!(data.active_tools(), (false, false));
        data.files_visible = true;
        assert_eq!(data.active_tools(), (false, true));
        data.rtc_event(&mut Cx { rtc: &mut rtc, peer: &mut peer }, Event::ChannelClose(id));
        assert!(data.manager.as_ref().is_some_and(|manager| manager.asked.channel.is_none()));
        assert_eq!(data.active_tools(), (false, false));
    }

    #[test]
    fn two_workspace_sessions_hold_two_terminals_each_and_take_only_one() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
        let mut sessions = [admitted(&registry, "first"), admitted(&registry, "second")];
        let channels: Vec<_> = (0..2).map(|_| {
            let mut rtc = rtc_with_test_cert();
            let mut api = rtc.sdp_api();
            (0..33).map(|_| api.add_channel(wire::terminal::CHANNEL.into())).collect::<Vec<_>>()
        }).collect();
        let open = |data: &mut Data, channel: ChannelId, message: Vec<u8>| {
            data.terminals.get_mut(&channel).unwrap().message(true, false, message);
        };
        let new = || br#"{"t":"open","new":true,"rows":24,"cols":80}"#.to_vec();
        for (data, ids) in sessions.iter_mut().zip(&channels) {
            assert_eq!(data.active_tools(), (false, false));
            for &channel in &ids[..2] {
                assert!(data.open_terminal(channel));
                open(data, channel, new());
                assert_eq!(data.active_tools(), (true, false));
            }
        }
        assert_eq!(registry.status().iter().filter(|kept| kept.attached).count(), 4);
        let target = sessions[0].terminals[&channels[0][0]].id().unwrap();
        let take = channels[1][2];
        assert!(sessions[1].open_terminal(take));
        open(&mut sessions[1], take, serde_json::to_vec(&wire::terminal::Terminal::Open {
            rows: 24, cols: 80, id: Some(target), take: Some(true), force: None, holder_rev: None,
            new: None, group: None, dir: None, replay_limit: None,
        }).unwrap());
        assert_eq!(sessions[1].terminals[&take].id(), Some(target));
        assert_eq!(sessions[0].terminals[&channels[0][0]].id(), None);
        assert!(sessions[0].close_terminal(channels[0][0], Instant::now()));
        assert_eq!(registry.status().iter().filter(|kept| kept.attached).count(), 4);
        assert_eq!(registry.status().iter().find(|kept| kept.id == target).unwrap().name, "browser");
        assert!(sessions[1].terminals[&take].id().is_some());
        for &channel in &channels[1][3..32] { assert!(sessions[1].open_terminal(channel)); }
        assert!(!sessions[1].open_terminal(channels[1][32]));
        sessions[1].ended(Reason::Left, None);
        assert_eq!(registry.status().iter().filter(|kept| kept.attached).count(), 1);
    }

    #[test]
    fn end_terminal_replies_for_detached_and_attached_shells() {
        use serde_json::json;
        use terminal::FakePort;
        use wire::terminal::Terminal as Msg;

        for attached in [false, true] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
            let mut data = admitted(&registry, "session");
            let target = terminal::registry::seed_replay(&data.lease, b"");
            let mut port = FakePort::default();
            let channel = rtc_with_test_cert().sdp_api().add_channel(wire::terminal::CHANNEL.into());
            assert!(data.open_terminal(channel));
            if attached {
                let open = Msg::Open { id: Some(target), rows: 24, cols: 80, new: None, take: None, force: None, holder_rev: None, group: None, dir: None, replay_limit: None };
                data.terminals.get_mut(&channel).unwrap().message(true, false, serde_json::to_vec(&open).unwrap());
                data.terminals.get_mut(&channel).unwrap().pump(&mut port).unwrap();
                assert!(matches!(serde_json::from_slice::<Msg>(&port.writes[0].1).unwrap(),
                    Msg::Opened { id: Some(id), .. } if id == target));
                port.writes.clear();
            }

            for (active, id, ok) in [(false, target, false), (true, target + 1, false), (true, target, true)] {
                let request = serde_json::from_value(json!({"t": "end-terminal", "id": id})).unwrap();
                let Control::EndTerminal { id } = request else { unreachable!() };
                let reply = data.end_terminal_reply(active, id).unwrap();
                assert_eq!(serde_json::to_value(reply).unwrap(), json!({"t": "end-terminal-result", "id": id, "ok": ok}));
                assert_eq!(data.lease.presentation(None).unwrap().terminals.is_empty(), ok);
            }
            assert_eq!(data.terminals.get_mut(&channel).unwrap().pump(&mut port).unwrap(), attached);
            if attached {
                assert_eq!(port.writes, [(false, serde_json::to_vec(&Msg::Closed {}).unwrap())]);
            }
        }
    }

    #[test]
    fn shells_overlap_with_and_without_control_credit() {
        use serde_json::{Value, json};
        use terminal::FakePort;

        let id = rtc_with_test_cert().sdp_api().add_channel("control".into());
        let settings = json!({"t":"shell-settings", "shells":[]});
        let failed = |seq| json!({"t":"set-shell-result", "seq":seq, "ok":false});
        let write = |seq| Some((seq, "cmd".into()));
        for (first, next, expected) in [
            (None, write(2), vec![settings.clone(), failed(2)]),
            (write(1), write(2), vec![failed(1), failed(2)]),
            (None, None, vec![settings.clone()]),
            (write(1), None, vec![failed(1), settings.clone()]),
        ] {
            for (waiting_for_reply, buffered, writable) in [
                (true, 0, true),
                (true, wire::DATA_CHUNK + 1, true),
                (false, 0, true),
                (false, wire::DATA_CHUNK + 1, true),
                (false, 0, false),
            ] {
                let (updates, _) = Waker::default().channel();
                let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
                let mut data = admitted(&registry, "session");
                let (own, events) = std::sync::mpsc::channel();
                data.own = own;
                let finish = |data: &mut Data| {
                    let SessionEvent::ShellReply { channel, reply } = events.recv_timeout(Duration::from_secs(2)).unwrap()
                        else { panic!("expected shell reply") };
                    data.shell_reply(channel, reply);
                };
                assert!(data.queue_shell_request(id, first.clone()));
                if !waiting_for_reply { finish(&mut data); }

                assert!(data.queue_shell_request(id, next.clone()));
                let mut port = FakePort { buffered, result: Ok(writable), ..FakePort::default() };
                if buffered > wire::DATA_CHUNK || !writable {
                    assert!(!data.pump_shell_replies(id, &mut port).unwrap());
                    if buffered > wire::DATA_CHUNK { assert!(port.writes.is_empty()); }
                    if next.is_some() { assert!(!data.queue_shell_request(id, write(3))); }
                    port = FakePort::default();
                }

                if waiting_for_reply { finish(&mut data); }
                assert!(data.pump_shell_replies(id, &mut port).unwrap());
                if first.is_some() && next.is_none() {
                    finish(&mut data);
                    assert!(data.pump_shell_replies(id, &mut port).unwrap());
                }
                assert!(!data.pump_shell_replies(id, &mut port).unwrap());
                assert!(data.shell_request.is_none() && data.shell_rejection.is_none());
                let replies: Vec<Value> = port.writes.iter().map(|(binary, bytes)| {
                    assert!(!binary);
                    serde_json::from_slice(bytes).unwrap()
                }).collect();
                assert_eq!(replies, expected, "first={first:?}, next={next:?}, buffered={buffered}, writable={writable}, waiting_for_reply={waiting_for_reply}");
            }
        }
    }

    #[test]
    fn replay_gzip_requires_both_control_hellos() {
        use wire::terminal::{ReplayEncoding, Terminal as Msg};

        let hello = |gzip| Control::Hello {
            version: wire::PROTOCOL_VERSION,
            caps: if gzip { vec![wire::caps::REPLAY_GZIP.into()] } else { Vec::new() },
        };
        let history = b"terminal output\r\n".repeat(100);
        for (host, browser, expected) in [(true, true, true), (true, false, false), (false, true, false)] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
            let mut data = admitted(&registry, "s1");
            let id = terminal::registry::seed_replay(&data.lease, &history);
            data.greeting = Some(vec![hello(host)]);
            let (mut control, mut terminal) = (None, None);
            let (mut greeted, mut opened) = (false, false);
            let mut result = None;
            let end = super::super::tests::exchange(|own| { data.own = own; data },
                &["control"], Duration::from_secs(8), |rtc, event| {
                match event {
                    Event::ChannelOpen(id, label) if label == "control" => {
                        control = Some(id);
                        super::super::send_message(rtc, control, &hello(browser));
                    }
                    Event::ChannelOpen(id, label) if label == wire::terminal::CHANNEL => terminal = Some(id),
                    Event::ChannelData(frame) if Some(frame.id) == control => {
                        match serde_json::from_slice(&frame.data).unwrap() {
                            Control::Hello { caps, .. } => {
                                assert_eq!(caps.iter().any(|cap| cap == wire::caps::REPLAY_GZIP), host);
                                greeted = true;
                            }
                            Control::WorkspaceAccess { reason: None, .. } => {
                                rtc.direct_api().create_data_channel(ChannelConfig { label: wire::terminal::CHANNEL.into(), ..Default::default() });
                            }
                            _ => {}
                        }
                    }
                    Event::ChannelData(frame) if Some(frame.id) == terminal && !frame.binary => {
                        result = Some(serde_json::from_slice::<Msg>(&frame.data).unwrap());
                    }
                    _ => {}
                }
                if let Some(channel) = terminal.filter(|_| greeted && !opened) {
                    opened = true;
                    let open = Msg::Open { id: Some(id), rows: 24, cols: 80, new: None, take: None, force: None, holder_rev: None, group: None, dir: None, replay_limit: None };
                    assert!(rtc.channel(channel).unwrap().write(false, &serde_json::to_vec(&open).unwrap()).unwrap());
                }
                result.is_some()
            });
            assert!(end.is_none(), "host={host} browser={browser}: {end:?}");
            let Some(Msg::Opened { id: attached, replay: Some(bytes), encoding, .. }) = result
                else { panic!("expected opened with replay: {result:?}") };
            assert_eq!(attached, Some(id));
            assert_eq!(encoding, expected.then_some(ReplayEncoding::Gzip));
            if expected { assert!(bytes < history.len()); }
            else { assert_eq!(bytes, history.len()); }
        }
    }

    /// A person turns on control of the phone, or sound off, while a browser is connected.
    #[test]
    fn a_connected_browser_hears_once_that_the_caps_changed() {
        let hello = |caps: &[&str]| Control::Hello { version: wire::PROTOCOL_VERSION, caps: caps.iter().map(|cap| cap.to_string()).collect() };
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty()), updates);
        let mut data = admitted(&registry, "s1");
        data.greeting = Some(vec![hello(&[wire::caps::DESK])]);
        let (mut control, mut heard) = (None, Vec::new());
        let session = std::cell::OnceCell::new();
        let end = super::super::tests::exchange(|own| { let _ = session.set(own.clone()); data.own = own; data },
            &["control"], Duration::from_secs(8), |rtc, event| {
            match event {
                Event::ChannelOpen(id, _) => {
                    control = Some(id);
                    super::super::send_message(rtc, control, &hello(&[]));
                }
                Event::ChannelData(frame) if Some(frame.id) == control => {
                    if let Control::Hello { caps, .. } = serde_json::from_slice(&frame.data).unwrap() {
                        heard.push(caps);
                        let session: &Sender<SessionEvent> = session.get().unwrap();
                        let say = |caps: &[&str]| session.send(SessionEvent::Caps(caps.iter().map(|cap| cap.to_string()).collect())).unwrap();
                        match heard.len() {
                            1 => for _ in 0..2 { say(&[wire::caps::DESK, wire::caps::INPUT]); },
                            2 => say(&[wire::caps::DESK]),
                            _ => {}
                        }
                    }
                }
                _ => {}
            }
            heard.len() == 3
        });
        assert!(end.is_none(), "{end:?}");
        assert_eq!(heard, [vec![wire::caps::DESK], vec![wire::caps::DESK, wire::caps::INPUT], vec![wire::caps::DESK]]);
    }

    #[test]
    fn shell_frames_require_both_control_hellos() {
        use serde_json::{Value, json};
        use wire::types::ShellChoice;

        let hello = |shells| Control::Hello {
            version: wire::PROTOCOL_VERSION,
            caps: if shells { vec![wire::caps::SHELLS.into()] } else { Vec::new() },
        };
        for (host, browser, expected) in [(true, true, true), (true, false, false), (false, true, false)] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| Ok(terminal::registry::fake_pty_with_shell(ShellChoice {
                id: "cmd".into(), name: "Command Prompt".into(),
            })), updates);
            let mut data = admitted(&registry, "s1");
            data.greeting = Some(vec![hello(host)]);
            let (mut control, mut terminal) = (None, None);
            let (mut initial_status, mut opened, mut row_seen) = (false, false, false);
            let mut replies = Vec::new();
            let set = Control::SetShell { seq: 7, id: "cmd".into() };
            let end = super::super::tests::exchange(|own| { data.own = own; data },
                &["control"], Duration::from_secs(8), |rtc, event| {
                match event {
                    Event::ChannelOpen(id, label) if label == "control" => {
                        control = Some(id);
                        super::super::send_message(rtc, control, &hello(browser));
                    }
                    Event::ChannelOpen(id, label) if label == wire::terminal::CHANNEL => terminal = Some(id),
                    Event::ChannelData(frame) if Some(frame.id) == control => {
                        let message: Value = serde_json::from_slice(&frame.data).unwrap();
                        match message["t"].as_str().unwrap() {
                            "workspace-access" => {
                                assert!(message.get("reason").is_none());
                                rtc.direct_api().create_data_channel(ChannelConfig { label: wire::terminal::CHANNEL.into(), ..Default::default() });
                            }
                            "terminal-list" => {
                                let rows = message["terminals"].as_array().unwrap();
                                initial_status = true;
                                if let Some(row) = rows.first() {
                                    assert_eq!(row.get("shell"), expected.then(|| json!("Command Prompt")).as_ref());
                                    row_seen = true;
                                }
                            }
                            "shell-settings" | "set-shell-result" => {
                                assert!(expected, "unexpected reply with host={host} browser={browser}: {message}");
                                if message["t"] == "shell-settings" {
                                    super::super::send_message(rtc, control, &set);
                                }
                                replies.push(message);
                            }
                            _ => {}
                        }
                    }
                    _ => {}
                }
                if let Some(id) = terminal.filter(|_| initial_status && !opened) {
                    opened = true;
                    super::super::send_message(rtc, control, &Control::Shells {});
                    if !expected { super::super::send_message(rtc, control, &set); }
                    assert!(rtc.channel(id).unwrap().write(false, br#"{"t":"open","new":true,"rows":24,"cols":80}"#).unwrap());
                }
                row_seen && (!expected || replies.len() >= 2)
            });
            assert!(end.is_none() && row_seen, "no terminal row with host={host} browser={browser}: {end:?}");
            if expected {
                assert_eq!(replies, [json!({"t":"shell-settings", "shells":[]}), json!({"t":"set-shell-result", "seq":7, "ok":false})]);
            } else {
                assert!(replies.is_empty());
            }
        }
    }
}
