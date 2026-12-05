//! The desk seat's data-only browser role. Opening a channel starts no host program.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc::Sender, Arc, Mutex};
use std::time::{Duration, Instant};

use peer::state::Signal;
use str0m::change::SdpOffer;
use str0m::channel::{Channel, ChannelData, ChannelId, Reliability};
use str0m::media::{Direction, MediaKind};
use str0m::Event;
use wire::control::Control;
use wire::types::{Reason, TerminalGroupEdit};
use super::terminal::registry::PresentationList;

use super::terminal::{self, registry::{Lease, Release, ShellReply}, Port, Terminal};
use super::file_manager::FileManager;
use super::{file_transfer::{Page, Transfers}, Cx, Role, SessionEvent};
use crate::workspace::BrowserUser;
#[cfg(desktop_host)]
use wire::control::{Password, UnlockResult, WorkspaceRefusal};

#[cfg(desktop_host)]
struct LiveWorkspace {
    workspace: crate::platform::DeskWorkspace,
    published: Option<(Option<Reason>, Option<u64>)>,
    unlocking: bool,
    unlock_reply: Option<Control>,
}

/// A single enabled application media section, covered by the same proof as a picture offer.
pub fn data_only(sdp: &str) -> bool {
    SdpOffer::from_sdp_string(sdp).is_ok_and(|offer| {
        matches!(&offer.media_lines[..], [media] if media.typ.is_channel() && !media.disabled)
    })
}

/// A unified offer has a data channel, a picture, and optionally receive-only sound.
pub fn unified_offer(sdp: &str) -> bool {
    SdpOffer::from_sdp_string(sdp).is_ok_and(|offer| {
        let lines = &offer.media_lines;
        let channels = lines.iter().filter(|m| m.typ.is_channel()).count();
        let video = lines.iter().filter(|m| m.typ == MediaKind::Video.into()).count();
        let audio = lines.iter().filter(|m| m.typ == MediaKind::Audio.into() && m.direction() == Direction::RecvOnly).count();
        channels == 1 && video == 1 && audio <= 1
            && lines.len() == channels + video + audio
            && lines.iter().all(|m| !m.disabled)
    })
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
    #[cfg(desktop_host)]
    live: Option<LiveWorkspace>,
    greeting: Option<Vec<Control>>,
    #[cfg(desktop_host)]
    sound_hello: Option<Control>,
    terminal: Terminal,
    terminal_channel: Option<ChannelId>,
    transfers: Option<Transfers>,
    manager: Option<FileManager>,
    content: Option<Transfers>,
    _browser: Option<BrowserUser>,
    status: Option<StatusStream>,
    shells: bool,
    // One shell job or its unsent reply, plus one busy write result and one coalesced read.
    shell_request: Option<(ChannelId, bool, Option<ShellReply>)>,
    shell_rejection: Option<(ShellReply, bool)>,
    shell_read_waiting: bool,
    own: Sender<SessionEvent>,
    #[cfg(desktop_host)]
    last_url: Option<u32>,
}

impl Data {
    pub(crate) fn new(lease: Lease, browser: BrowserUser, page: Arc<Mutex<Page>>, own: Sender<SessionEvent>, greeting: Vec<Control>) -> Self {
        let mut data = Self::unbound(lease, own, greeting);
        data.bind_files(browser, page);
        data
    }

    #[cfg(desktop_host)]
    pub(super) fn unified(workspace: crate::platform::DeskWorkspace, own: Sender<SessionEvent>, greeting: Vec<Control>) -> Self {
        let mut data = Self::unbound(workspace.lease.clone(), own, greeting);
        data.live = Some(LiveWorkspace { workspace, published: None, unlocking: false, unlock_reply: None });
        data
    }

    fn unbound(lease: Lease, own: Sender<SessionEvent>, greeting: Vec<Control>) -> Self {
        let terminal_wake = own.clone();
        Self {
            lease: lease.clone(),
            #[cfg(desktop_host)]
            live: None,
            greeting: Some(greeting),
            #[cfg(desktop_host)]
            sound_hello: None,
            terminal: Terminal::new(lease.clone(), move || { let _ = terminal_wake.send(SessionEvent::TerminalReady); }),
            terminal_channel: None,
            manager: None,
            content: None,
            transfers: None,
            own,
            #[cfg(desktop_host)]
            last_url: None,
            _browser: None,
            status: None,
            shells: false,
            shell_request: None,
            shell_rejection: None,
            shell_read_waiting: false,
        }
    }

    fn bind_files(&mut self, browser: BrowserUser, page: Arc<Mutex<Page>>) {
        let (lease, own) = (&self.lease, &self.own);
        self.manager = Some(FileManager::new(browser.manage.clone(), browser.close_manager.clone(), lease.clone(), own.clone()));
        self.content = Some(Transfers::content(browser.transfers.clone(), browser.read_content.clone(), browser.work_content.clone(), lease.clone(), own.clone()));
        self.transfers = Some(Transfers::new(browser.transfers.clone(), page, lease.clone(), own.clone()));
        self._browser = Some(browser);
    }

    pub(super) fn authenticated(&self) -> bool {
        self.greeting.is_none() && self.lease.seated()
    }

    #[cfg(desktop_host)]
    pub(super) fn unlock(&mut self, cx: &mut Cx, password: Password) {
        use crate::workspace::unlock::reply;
        if !cx.active() || !self.authenticated() { return; }
        let Some(live) = &mut self.live else { return; };
        if live.unlocking || live.unlock_reply.is_some() { return; }
        if self.lease.workspace_access() != Some(Reason::Locked) {
            live.unlock_reply = Some(reply(UnlockResult::Unavailable));
            return;
        }
        let (lease, own) = (self.lease.clone(), self.own.clone());
        let (unlock, audit, device) = (live.workspace.unlock.clone(), live.workspace.audit.clone(), live.workspace.device.clone());
        live.unlocking = std::thread::Builder::new().name("workspace-unlock".into()).spawn(move || {
            let started = Instant::now();
            let write_audit = |what, ms| audit.write(&crate::audit::Record {
                at: crate::auth::unix_now(), client: &lease.name(), device: &device,
                session: lease.id(), tool: "workspace_unlock", what, detail: String::new(), ms,
            });
            let eligible = || lease.seated() && lease.workspace_access() == Some(Reason::Locked);
            let (result, completed) = match lease.user() {
                Some(user) => unlock.attempt(user, password.expose(), eligible, || lease.unlock(user)),
                None => (reply(UnlockResult::Unavailable), false),
            };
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

    #[cfg(desktop_host)]
    pub(super) fn unlock_result(&mut self, result: Control) {
        if let Some(live) = &mut self.live {
            live.unlocking = false;
            live.unlock_reply = Some(result);
        }
    }

    #[cfg(desktop_host)]
    fn send_workspace(cx: &mut Cx, message: &Control) -> bool {
        let bytes = serde_json::to_vec(message).unwrap();
        cx.control().and_then(|id| cx.rtc.channel(id))
            .is_some_and(|mut channel| channel.write(false, &bytes).unwrap_or(false))
    }

    #[cfg(desktop_host)]
    fn sync_workspace(&mut self, cx: &mut Cx) -> Option<Instant> {
        let live = self.live.as_mut()?;
        if let Some(reply) = &live.unlock_reply {
            if !Self::send_workspace(cx, reply) {
                return Some(Instant::now() + Duration::from_millis(50));
            }
            live.unlock_reply = None;
        }
        if self._browser.as_ref().and_then(|browser| browser.send_guard.as_ref()).is_some_and(|guard| !guard()) {
            self.pause_workspace(cx);
        }
        let user = self.lease.user();
        let mut reason = self.lease.workspace_access();
        let mut retry = None;
        if reason.is_some() {
            if self._browser.is_some() {
                self.pause_workspace(cx);
            }
        } else if self._browser.is_none() {
            let live = self.live.as_ref().unwrap();
            let browser = user.and_then(|user| (live.workspace.browser.bind)(user, self.lease.unlocked()));
            if let Some(browser) = browser {
                let page = live.workspace.page.clone();
                self.bind_files(browser, page);
            } else {
                reason = Some(Reason::NoUserSession);
                retry = Some(Instant::now() + Duration::from_millis(250));
            }
        }
        let live = self.live.as_mut().unwrap();
        if live.published == Some((reason, user)) { return retry; }
        let account = if reason == Some(Reason::Locked) {
            user.and_then(|user| live.workspace.unlock.account(user))
        } else {
            None
        };
        let reason_value = match reason {
            None => None,
            Some(Reason::Locked) => Some(WorkspaceRefusal::Locked),
            Some(Reason::ViewOnly) => Some(WorkspaceRefusal::ViewOnly),
            Some(_) => Some(WorkspaceRefusal::NoUserSession),
        };
        if Self::send_workspace(cx, &Control::WorkspaceAccess { reason: reason_value, account }) {
            live.published = Some((reason, user));
            retry
        } else {
            Some(Instant::now() + Duration::from_millis(50))
        }
    }

    #[cfg(desktop_host)]
    fn pause_workspace(&mut self, cx: &mut Cx) {
        self.live.as_mut().unwrap().published = None;
        let channels = [self.terminal_channel, self.manager.as_ref().and_then(|manager| manager.channel),
            self.transfers.as_ref().and_then(Transfers::channel), self.content.as_ref().and_then(Transfers::channel)];
        for id in channels.into_iter().flatten() { cx.rtc.direct_api().close_data_channel(id); }
        if let Some(id) = self.terminal_channel { self.close_terminal(id, Instant::now()); }
        self.manager = None;
        if let Some(mut content) = self.content.take() { content.ended(Reason::Left); }
        if let Some(mut transfers) = self.transfers.take() { transfers.detach(); }
        self._browser = None;
        if let Some(status) = &mut self.status {
            status.pending.clear();
            status.last = None;
        }
    }

    #[cfg(desktop_host)]
    pub(super) fn withdraw_sound(&mut self, cx: &mut Cx) {
        if let Some(greeting) = &mut self.greeting {
            super::withdraw_sound(greeting, cx.rtc, None);
        } else if let Some(hello) = self.sound_hello.take() {
            let control = cx.control();
            super::withdraw_sound(&mut [hello], cx.rtc, control);
        }
    }

    #[cfg(desktop_host)]
    pub(super) fn open_terminal_url(&mut self, seq: u32, id: u64, text: String) {
        if self.last_url.is_some_and(|last| seq == last || seq.wrapping_sub(last) >= 1 << 31) {
            return;
        }
        self.last_url = Some(seq);
        let dispatch = self._browser.as_ref().and_then(|browser| {
            let url = crate::workspace::terminal_url(&text)?;
            Some((browser.open_url.clone(), url.to_string(), self.terminal.open_url_guard(id)?, WorkerSlot::for_files()?))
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

    pub(super) fn request_shells(&mut self, cx: &mut Cx, channel: ChannelId, change: Option<(u32, String)>) {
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

    pub(super) fn end_terminal(&mut self, cx: &mut Cx, id: u64) {
        if let Some(reply) = self.end_terminal_reply(cx.active(), id) {
            super::send_message(cx.rtc, cx.control(), &reply);
        }
    }

    fn end_terminal_reply(&mut self, active: bool, id: u64) -> Option<Control> {
        self.greeting.is_none().then(|| Control::EndTerminalResult {
            id, ok: active && self.terminal.terminate_by_id(id),
        })
    }

    fn pump_shell_replies(&mut self, id: ChannelId, port: &mut impl Port) -> anyhow::Result<bool> {
        let mut send = |reply: &ShellReply| -> anyhow::Result<bool> {
            Ok(port.buffered() <= wire::DATA_CHUNK
                && self.lease.publish_shell_reply(reply, |bytes| port.write(false, bytes))?)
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

    fn open_terminal(&mut self, id: ChannelId) -> bool {
        if self.terminal_channel.is_some() { return false; }
        self.terminal_channel = Some(id);
        true
    }

    fn close_terminal(&mut self, id: ChannelId, lost_at: Instant) -> bool {
        if self.terminal_channel.take_if(|current| *current == id).is_none() { return false; }
        self.terminal.transport_closed(lost_at);
        true
    }

    fn poll_terminal(&mut self, cx: &mut Cx) -> Option<Instant> {
        let id = self.terminal_channel?;
        let mut port = ChannelPort(cx.rtc.channel(id)?);
        match self.terminal.pump(&mut port) {
            Ok(progress) => progress.then(Instant::now),
            Err(failure) => {
                self.terminal.pump_failed(failure);
                // If the channel cannot send even an error, its close reports the failure.
                if self.terminal.pump(&mut port).is_err() {
                    cx.rtc.direct_api().close_data_channel(id);
                    self.terminal.discard_reply();
                }
                Some(Instant::now())
            }
        }
    }
}

impl Role for Data {
    fn send_guard(&self) -> Option<peer::net::SendGuard> {
        self._browser.as_ref().and_then(|browser| browser.send_guard.clone())
    }

    fn releaser(&self) -> Box<dyn Fn() + Send> {
        Box::new(|| {})
    }

    fn accepts(&self, sdp: &str) -> bool {
        data_only(sdp)
    }

    fn channel_open(&mut self, cx: &mut Cx, id: ChannelId, label: &str) -> bool {
        let reliable = cx.rtc.channel(id).is_some_and(|ch| {
            ch.config().is_some_and(|c| c.ordered && matches!(c.reliability, Reliability::Reliable))
        });
        #[cfg(desktop_host)]
        let reliable = reliable && (self.live.is_none() || (self.authenticated() && self._browser.is_some() && self.lease.holds_seat()));
        if reliable {
            match label {
                "control" if cx.control().is_none() => return true,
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
                    if let Some(manager) = self.manager.as_mut().filter(|manager| manager.channel.is_none()) {
                        manager.channel = Some(id);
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
            match serde_json::from_slice(&d.data) {
                Ok(Control::Hello { caps, .. }) => {
                    // The browser opens the shell after our hello, with its caps already known.
                    if let Some(greeting) = self.greeting.take() {
                        let takeover = greeting.iter().any(|message| {
                            matches!(message, Control::Hello { caps, .. } if wire::caps::takeover(caps))
                        });
                        let both = |capability| caps.iter().any(|cap| cap == capability) && greeting.iter().any(|message| {
                            matches!(message, Control::Hello { caps, .. } if caps.iter().any(|cap| cap == capability))
                        });
                        self.shells = both(wire::caps::SHELLS);
                        self.terminal.negotiate(takeover, true, both(wire::caps::REPLAY_GZIP));
                        self.status = Some(StatusStream::default());
                        for message in greeting {
                            super::send_message(cx.rtc, Some(d.id), &message);
                            #[cfg(desktop_host)]
                            if matches!(&message, Control::Hello { caps, .. } if caps.iter().any(|cap| cap == wire::caps::AUDIO)) {
                                self.sound_hello = Some(message);
                            }
                        }
                    }
                }
                Ok(Control::Shells {}) => self.request_shells(cx, d.id, None),
                Ok(Control::SetShell { seq, id }) => self.request_shells(cx, d.id, Some((seq, id))),
                Ok(Control::TerminalGroup { seq, op, id, name, color, directory, terminal, workspace }) => {
                    let ok = cx.active() && self.authenticated() && self.lease.edit_group(TerminalGroupEdit {
                        op, id, name, color, directory, terminal, workspace,
                    });
                    super::send_message(cx.rtc, Some(d.id), &Control::TerminalGroupResult { seq, ok });
                }
                Ok(Control::EndTerminal { id }) => self.end_terminal(cx, id),
                Ok(Control::End { reason, .. }) => return cx.signal(Signal::PeerEnded(reason)),
                _ => {}
            }
        } else if !self.authenticated() || !self.lease.holds_seat() {
            return false;
        } else if self.terminal_channel == Some(d.id) {
            self.terminal.message(cx.active() && self.greeting.is_none(), d.binary, d.data);
        } else if let Some(manager) = self.manager.as_mut().filter(|m| m.channel == Some(d.id)) {
            if !manager.receive(d.binary, &d.data) {
                cx.rtc.direct_api().close_data_channel(d.id);
                self.manager = None;
            }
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
            if self.manager.as_ref().is_some_and(|m| m.channel == Some(id)) { self.manager = None; }
            if let Some(content) = self.content.as_mut().filter(|t| t.channel() == Some(id)) { content.ended(Reason::Left); }
            if let Some(transfer) = self.transfers.as_mut().filter(|t| t.channel() == Some(id)) {
                transfer.detach();
            }
        }
    }

    fn shell_reply(&mut self, channel: ChannelId, reply: ShellReply) {
        if let Some((id, _, pending)) = &mut self.shell_request {
            if *id == channel && pending.is_none() { *pending = Some(reply); }
        }
    }

    fn file_manager_reply(&mut self, channel: ChannelId, text: Vec<u8>) {
        if let Some(manager) = self.manager.as_mut().filter(|manager| manager.channel == Some(channel)) {
            manager.reply(text);
        }
    }

    fn ended(&mut self, reason: Reason, lost_at: Option<Instant>) {
        self.lease.end(match reason {
            Reason::Failed | Reason::Gone => self.terminal.loss_cause(lost_at.unwrap_or_else(Instant::now)),
            reason => Release::Explicit(reason),
        });
        self.manager = None;
        if let Some(mut content) = self.content.take() { content.ended(Reason::Left); }
        if let Some(mut transfer) = self.transfers.take() {
            transfer.ended(reason);
        } else {
            #[cfg(desktop_host)]
            if let Some(live) = &self.live {
                live.workspace.page.lock().unwrap().ended(self.lease.id(), reason);
            }
        }
    }

    fn before_wait(&mut self, cx: &mut Cx, _: usize) -> Option<Instant> {
        if !cx.active() || !self.authenticated() { return None; }
        #[cfg(desktop_host)]
        let access = self.sync_workspace(cx);
        #[cfg(not(desktop_host))]
        let access: Option<Instant> = None;
        if !self.lease.holds_seat() { return access; }
        let shells = self.flush_shell_reply(cx);
        let status = self.status.as_mut().and_then(|status| status.poll(cx, &self.lease, self.shells));
        let terminal = self.poll_terminal(cx);
        let offer = self.manager.as_mut().and_then(|manager| {
            while let Some((key, paths)) = self.terminal.take_send_offer() {
                manager.offer(key, paths);
            }
            manager.poll_offer(cx)
        });
        let transfer = self.transfers.as_mut().and_then(|t| t.poll(cx));
        let manager = self.manager.as_mut().and_then(|m| m.poll(cx));
        let content = self.content.as_mut().and_then(|t| t.poll(cx));
        terminal.into_iter().chain(offer).chain(transfer).chain(manager).chain(content).chain(status).chain(shells).chain(access).min()
    }
}

#[derive(Default)]
struct StatusStream {
    last: Option<PresentationList>,
    next: Option<Instant>,
    revision: u64,
    pending: VecDeque<Vec<u8>>,
}

impl StatusStream {
    fn poll(&mut self, cx: &mut Cx, lease: &Lease, shells: bool) -> Option<Instant> {
        let id = cx.control()?;
        let mut channel = cx.rtc.channel(id)?;
        let now = Instant::now();
        if self.pending.is_empty() && self.next.is_none_or(|next| now >= next) {
            let mut snapshot = lease.presentation()?;
            if !shells {
                for row in &mut snapshot.terminals { row.shell = None; }
            }
            if self.last.as_ref() != Some(&snapshot) {
                self.revision += 1;
                self.pending = status_batches(self.revision, &snapshot)?;
                self.last = Some(snapshot);
            }
            self.next = Some(now + Duration::from_secs(1));
        }
        while let Some(frame) = self.pending.front() {
            if channel.buffered_amount() > wire::DATA_CHUNK || !channel.write(false, frame).ok()? {
                return Some(now + Duration::from_millis(50));
            }
            self.pending.pop_front();
        }
        self.next
    }
}

fn status_batches(rev: u64, snapshot: &PresentationList) -> Option<VecDeque<Vec<u8>>> {
    #[derive(Default)]
    struct Batch<'a> {
        groups: Vec<&'a wire::types::TerminalGroup>,
        terminals: Vec<&'a wire::types::TerminalPresentation>,
    }
    impl Batch<'_> {
        fn frame(self, rev: u64, more: bool) -> Option<Vec<u8>> {
            // The wire type owns the arrays. Only the entries in this frame are cloned.
            serde_json::to_vec(&Control::TerminalList { rev, more,
                terminals: self.terminals.into_iter().cloned().collect(),
                groups: self.groups.into_iter().cloned().collect(),
            }).ok()
        }
    }
    let mut frames = VecDeque::new();
    let mut batch = Batch::default();
    // The rest of the frame is the envelope, including the revision and array separators.
    let mut size = 128;
    for (group, row) in snapshot.groups.iter().map(|group| (Some(group), None))
        .chain(snapshot.terminals.iter().map(|row| (None, Some(row)))) {
        let cost = if let Some(group) = group { serde_json::to_vec(group) } else { serde_json::to_vec(row?) }.ok()?.len() + 1;
        if cost + 128 >= wire::DATA_CHUNK { return None; }
        if size + cost >= wire::DATA_CHUNK {
            frames.push_back(std::mem::take(&mut batch).frame(rev, true)?);
            size = 128;
        }
        size += cost;
        batch.groups.extend(group);
        batch.terminals.extend(row);
    }
    frames.push_back(batch.frame(rev, false)?);
    Some(frames)
}

const MAX_FILE_WORKERS: usize = 2;
static FILE_WORKERS: AtomicUsize = AtomicUsize::new(0);

pub(super) struct WorkerSlot(&'static AtomicUsize);

impl WorkerSlot {
    pub fn for_files() -> Option<Self> {
        Self::take(&FILE_WORKERS)
    }

    fn take(workers: &'static AtomicUsize) -> Option<Self> {
        workers.try_update(Ordering::Relaxed, Ordering::Relaxed, |count| {
            (count < MAX_FILE_WORKERS).then_some(count + 1)
        }).ok().map(|_| Self(workers))
    }
}

impl Drop for WorkerSlot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::terminal::registry::Registry;
    use crate::wake::Waker;

    fn admitted(registry: &Registry, id: &str) -> Data {
        let lease = registry.admit(id.into(), "browser".into(), "device".into());
        let data = Data {
            lease: lease.clone(),
            #[cfg(desktop_host)]
            live: None,
            greeting: None,
            #[cfg(desktop_host)]
            sound_hello: None,
            terminal: Terminal::new(lease.clone(), || {}),
            terminal_channel: None,
            transfers: None,
            manager: None,
            content: None,
            _browser: None,
            status: None,
            shells: false,
            shell_request: None,
            shell_rejection: None,
            shell_read_waiting: false,
            own: std::sync::mpsc::channel().0,
            #[cfg(desktop_host)]
            last_url: None,
        };
        data
    }

    fn rtc_with_test_cert() -> str0m::Rtc {
        let rcgen::CertifiedKey { cert, signing_key } = rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
        str0m::Rtc::builder().set_dtls_cert(str0m::config::DtlsCert {
            certificate: cert.der().to_vec(), private_key: signing_key.serialize_der(),
        }).build(Instant::now())
    }

    #[test]
    fn another_terminal_channel_can_attach_once_the_first_closes() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(super::super::terminal::registry::fake_pty()), updates);
        let mut data = admitted(&registry, "session");
        let mut rtc = rtc_with_test_cert();
        let mut api = rtc.sdp_api();
        let [first, early, second] = [wire::terminal::CHANNEL; 3].map(|label| api.add_channel(label.into()));
        for (channel, allowed) in [(first, true), (early, false), (second, true)] {
            assert_eq!(data.open_terminal(channel), allowed);
            if allowed {
                data.terminal.message(true, false, br#"{"t":"open","rows":24,"cols":80}"#.to_vec());
            }
            assert_eq!(registry.status().iter().filter(|kept| kept.attached).map(|kept| kept.id).collect::<Vec<_>>(), [1]);
            if !allowed {
                assert!(!data.close_terminal(early, Instant::now()));
                assert!(data.close_terminal(first, Instant::now()));
            }
        }
        assert_eq!(registry.status().len(), 1);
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
            if attached {
                let open = Msg::Open { id: Some(target), rows: 24, cols: 80, new: None, take: None, holder_rev: None, group: None, replay_limit: None };
                data.terminal.message(true, false, serde_json::to_vec(&open).unwrap());
                data.terminal.pump(&mut port).unwrap();
                assert!(matches!(serde_json::from_slice::<Msg>(&port.writes[0].1).unwrap(),
                    Msg::Opened { id: Some(id), .. } if id == target));
                port.writes.clear();
            }

            for (active, id, ok) in [(false, target, false), (true, target + 1, false), (true, target, true)] {
                let request = serde_json::from_value(json!({"t": "end-terminal", "id": id})).unwrap();
                let Control::EndTerminal { id } = request else { unreachable!() };
                let reply = data.end_terminal_reply(active, id).unwrap();
                assert_eq!(serde_json::to_value(reply).unwrap(), json!({"t": "end-terminal-result", "id": id, "ok": ok}));
                assert_eq!(data.lease.presentation().unwrap().terminals.is_empty(), ok);
            }
            assert_eq!(data.terminal.pump(&mut port).unwrap(), attached);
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
                &["control", wire::terminal::CHANNEL], Duration::from_secs(8), |rtc, event| {
                match event {
                    Event::ChannelOpen(id, label) if label == "control" => {
                        control = Some(id);
                        super::super::send_message(rtc, control, &hello(browser));
                    }
                    Event::ChannelOpen(id, label) if label == wire::terminal::CHANNEL => terminal = Some(id),
                    Event::ChannelData(frame) if Some(frame.id) == control => {
                        if let Control::Hello { caps, .. } = serde_json::from_slice(&frame.data).unwrap() {
                            assert_eq!(caps.iter().any(|cap| cap == wire::caps::REPLAY_GZIP), host);
                            greeted = true;
                        }
                    }
                    Event::ChannelData(frame) if Some(frame.id) == terminal && !frame.binary => {
                        result = Some(serde_json::from_slice::<Msg>(&frame.data).unwrap());
                    }
                    _ => {}
                }
                if let Some(channel) = terminal.filter(|_| greeted && !opened) {
                    opened = true;
                    let open = Msg::Open { id: Some(id), rows: 24, cols: 80, new: None, take: None, holder_rev: None, group: None, replay_limit: None };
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
                &["control", wire::terminal::CHANNEL], Duration::from_secs(8), |rtc, event| {
                match event {
                    Event::ChannelOpen(id, label) if label == "control" => {
                        control = Some(id);
                        super::super::send_message(rtc, control, &hello(browser));
                    }
                    Event::ChannelOpen(id, label) if label == wire::terminal::CHANNEL => terminal = Some(id),
                    Event::ChannelData(frame) if Some(frame.id) == control => {
                        let message: Value = serde_json::from_slice(&frame.data).unwrap();
                        match message["t"].as_str().unwrap() {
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
                    assert!(rtc.channel(id).unwrap().write(false, br#"{"t":"open","rows":24,"cols":80}"#).unwrap());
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
