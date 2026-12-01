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
use wire::browse::{self, Browse, BrowseError};
use wire::control::Control;
use wire::types::{Reason, TerminalPresentation};

use super::terminal::{self, registry::{Lease, Release}, Port, Terminal};
use super::file_manager::FileManager;
use super::{file_transfer::{Page, Transfers}, Cx, Role, SessionEvent};
use crate::i18n::t;
use crate::workspace::{BrowseFiles, BrowserUser};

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
    greeting: Option<Vec<Control>>,
    #[cfg(desktop_host)]
    sound_hello: Option<Control>,
    terminal: Terminal,
    terminal_channel: Option<ChannelId>,
    files: Option<Files>,
    transfers: Option<Transfers>,
    manager: Option<FileManager>,
    content: Option<Transfers>,
    manager_peer: bool,
    content_peer: bool,
    _browser: Option<BrowserUser>,
    status: Option<StatusStream>,
    #[cfg(desktop_host)]
    own: Sender<SessionEvent>,
    #[cfg(desktop_host)]
    last_url: Option<u32>,
}

impl Data {
    pub(crate) fn new(lease: Lease, browser: BrowserUser, page: Arc<Mutex<Page>>, own: Sender<SessionEvent>, greeting: Vec<Control>) -> Self {
        let terminal_wake = own.clone();
        Self {
            lease: lease.clone(),
            greeting: Some(greeting),
            #[cfg(desktop_host)]
            sound_hello: None,
            terminal: Terminal::new(lease.clone(), move || { let _ = terminal_wake.send(SessionEvent::TerminalReady); }),
            terminal_channel: None,
            files: Some(Files {
                call: browser.browse.clone(), lease: lease.clone(), own: own.clone(), channel: None, work: Work::Idle,
            }),
            manager: Some(FileManager::new(browser.manage.clone(), browser.close_manager.clone(), lease.clone(), own.clone())),
            content: Some(Transfers::content(browser.transfers.clone(), browser.read_content.clone(), browser.work_content.clone(), lease.clone(), own.clone())),
            manager_peer: false,
            content_peer: false,
            transfers: Some(Transfers::new(browser.transfers.clone(), page, lease, own.clone())),
            #[cfg(desktop_host)]
            own,
            #[cfg(desktop_host)]
            last_url: None,
            _browser: Some(browser),
            status: None,
        }
    }

    pub(super) fn authenticated(&self) -> bool {
        self.greeting.is_none() && self.lease.holds_seat()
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
    #[cfg(windows)]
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
                browse::CHANNEL => {
                    if let Some(files) = self.files.as_mut().filter(|files| files.channel.is_none()) {
                        files.channel = Some(id);
                        return false;
                    }
                }
                wire::caps::FILE_MANAGER if self.manager_peer => {
                    if let Some(manager) = self.manager.as_mut().filter(|manager| manager.channel.is_none()) {
                        manager.channel = Some(id);
                        return false;
                    }
                }
                wire::caps::FILE_CONTENT if self.content_peer => {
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

    fn channel_data(&mut self, cx: &mut Cx, d: ChannelData) -> bool {
        if cx.control() == Some(d.id) && !d.binary {
            match serde_json::from_slice(&d.data) {
                Ok(Control::Hello { caps, .. }) => {
                    // The browser opens the shell after our hello, with its caps already known.
                    if let Some(greeting) = self.greeting.take() {
                        let requires_unified = greeting.iter().any(|message| {
                            matches!(message, Control::Hello { caps, .. } if caps.iter().any(|cap| cap == wire::caps::UNIFIED_SESSION))
                        });
                        if requires_unified && !caps.iter().any(|cap| cap == wire::caps::UNIFIED_SESSION) {
                            return cx.signal(Signal::LocalEnd(peer::state::End::plain(Reason::Forbidden)));
                        }
                        let offers_takeover = greeting.iter().any(|message| {
                            matches!(message, Control::Hello { caps, .. } if caps.iter().any(|cap| cap == wire::caps::TERMINAL_TAKEOVER))
                        });
                        self.terminal.negotiate(&caps, offers_takeover);
                        if caps.iter().any(|cap| cap == wire::caps::TERMINAL_STATUS) {
                            self.status = Some(StatusStream::default());
                        }
                        self.manager_peer = caps.iter().any(|cap| cap == wire::caps::FILE_MANAGER);
                        self.content_peer = self.manager_peer
                            && caps.iter().any(|cap| cap == wire::caps::FILE_TRANSFER)
                            && caps.iter().any(|cap| cap == wire::caps::FILE_CONTENT);
                        for message in greeting {
                            super::send_message(cx.rtc, Some(d.id), &message);
                            #[cfg(desktop_host)]
                            if matches!(&message, Control::Hello { caps, .. } if caps.iter().any(|cap| cap == wire::caps::AUDIO)) {
                                self.sound_hello = Some(message);
                            }
                        }
                    }
                }
                Ok(Control::End { reason, .. }) => return cx.signal(Signal::PeerEnded(reason)),
                _ => {}
            }
        } else if !self.authenticated() {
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
        } else if let Some(files) = self.files.as_mut().filter(|files| files.channel == Some(d.id)) {
            if !files.request(d.binary, &d.data) {
                cx.rtc.direct_api().close_data_channel(d.id);
                self.files = None;
            }
        }
        false
    }

    fn rtc_event(&mut self, cx: &mut Cx, e: Event) {
        if let Event::ChannelClose(id) = e {
            if self.close_terminal(id, cx.lost_at().unwrap_or_else(Instant::now)) { return; }
            if self.manager.as_ref().is_some_and(|m| m.channel == Some(id)) { self.manager = None; }
            if let Some(content) = self.content.as_mut().filter(|t| t.channel() == Some(id)) { content.ended(Reason::Left); }
            if self.files.as_ref().is_some_and(|files| files.channel == Some(id)) {
                self.files = None;
            } else if let Some(transfer) = self.transfers.as_mut().filter(|t| t.channel() == Some(id)) {
                transfer.detach();
            }
        }
    }

    fn file_reply(&mut self, text: Vec<u8>) {
        if let Some(files) = &mut self.files {
            files.work = Work::Reply(text);
        }
    }

    fn file_manager_reply(&mut self, text: Vec<u8>) {
        if let Some(manager) = &mut self.manager { manager.reply(text); }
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
        }
    }

    fn before_wait(&mut self, cx: &mut Cx, _: usize) -> Option<Instant> {
        if !cx.active() || !self.authenticated() {
            return None;
        }
        let status = self.status.as_mut().and_then(|status| status.poll(cx, &self.lease));
        let terminal = self.poll_terminal(cx);
        let files = self.files.as_mut().and_then(|files| files.poll(cx));
        let transfer = self.transfers.as_mut().and_then(|t| t.poll(cx));
        let manager = self.manager.as_mut().and_then(|m| m.poll(cx));
        let content = self.content.as_mut().and_then(|t| t.poll(cx));
        terminal.into_iter().chain(files).chain(transfer).chain(manager).chain(content).chain(status).min()
    }
}

#[derive(Default)]
struct StatusStream {
    last: Option<Vec<TerminalPresentation>>,
    next: Option<Instant>,
    revision: u64,
    pending: VecDeque<Vec<u8>>,
}

impl StatusStream {
    fn poll(&mut self, cx: &mut Cx, lease: &Lease) -> Option<Instant> {
        let id = cx.control()?;
        let mut channel = cx.rtc.channel(id)?;
        let now = Instant::now();
        if self.pending.is_empty() && self.next.is_none_or(|next| now >= next) {
            let rows = lease.presentation()?;
            if self.last.as_ref() != Some(&rows) {
                self.revision += 1;
                self.pending = status_batches(self.revision, &rows)?;
                self.last = Some(rows);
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

fn status_batches(rev: u64, rows: &[TerminalPresentation]) -> Option<VecDeque<Vec<u8>>> {
    let mut frames = VecDeque::new();
    let mut batch = Vec::new();
    // The rest of the frame is the envelope, including the revision and array separators.
    let mut size = 128;
    for row in rows {
        let cost = serde_json::to_vec(row).ok()?.len() + 1;
        if cost + 128 >= wire::DATA_CHUNK { return None; }
        if size + cost >= wire::DATA_CHUNK {
            let terminals = std::mem::take(&mut batch);
            frames.push_back(serde_json::to_vec(&Control::TerminalList { rev, more: true, terminals }).ok()?);
            size = 128;
        }
        size += cost;
        batch.push(row.clone());
    }
    frames.push_back(serde_json::to_vec(&Control::TerminalList { rev, more: false, terminals: batch }).ok()?);
    Some(frames)
}

struct Files {
    call: BrowseFiles,
    lease: Lease,
    own: Sender<SessionEvent>,
    channel: Option<ChannelId>,
    work: Work,
}

const MAX_FILE_WORKERS: usize = 2;
static FILE_WORKERS: AtomicUsize = AtomicUsize::new(0);

pub(super) struct WorkerSlot(&'static AtomicUsize);

impl WorkerSlot {
    pub fn for_files() -> Option<Self> {
        Self::take(&FILE_WORKERS)
    }

    fn take(workers: &'static AtomicUsize) -> Option<Self> {
        workers.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |count| {
            (count < MAX_FILE_WORKERS).then_some(count + 1)
        }).ok().map(|_| Self(workers))
    }
}

impl Drop for WorkerSlot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

enum Work {
    Idle,
    Request(Browse, &'static str),
    Running,
    Reply(Vec<u8>),
}

impl Files {
    fn request(&mut self, binary: bool, bytes: &[u8]) -> bool {
        if !matches!(self.work, Work::Idle) || binary || bytes.len() > browse::MAX_BYTES {
            return false;
        }
        let Ok(op) = serde_json::from_slice(bytes) else { return false };
        let operation = match op {
            Browse::List { .. } => "list",
            Browse::Mkdir { .. } => "mkdir",
            Browse::Rename { .. } => "rename",
            Browse::Delete { .. } => "delete",
            _ => return false,
        };
        self.work = Work::Request(op, operation);
        true
    }

    fn start(&mut self, workers: &'static AtomicUsize) {
        let Work::Request(op, operation) = std::mem::replace(&mut self.work, Work::Running) else { unreachable!() };
        let Some(slot) = WorkerSlot::take(workers) else {
            self.work = Work::Reply(error(BrowseError::Busy));
            return;
        };
        let (call, own, lease) = (self.call.clone(), self.own.clone(), self.lease.clone());
        let worker = std::thread::Builder::new().name("files".into()).spawn(move || {
            if !lease.holds_seat() {
                return;
            }
            let (path, reply) = call(op, &|| lease.holds_seat());
            let mut text = encode(&reply);
            let outcome = if text.len() > browse::MAX_BYTES {
                text = error(BrowseError::Io);
                BrowseError::Io.as_str()
            } else if let Browse::Error { why } = reply {
                why.as_str()
            } else {
                "ok"
            };
            eprintln!("{} device={:?} operation={operation} path={path:?} outcome={outcome}", t("files.operation"), lease.name());
            drop(slot);
            let _ = own.send(SessionEvent::Browse(text));
        });
        if worker.is_err() {
            self.work = Work::Reply(error(BrowseError::Io));
        }
    }

    fn poll(&mut self, cx: &mut Cx) -> Option<Instant> {
        if matches!(self.work, Work::Request(..)) {
            self.start(&FILE_WORKERS);
        }
        let Work::Reply(reply) = &self.work else { return None };
        let id = self.channel?;
        match cx.rtc.channel(id)?.write(false, reply) {
            Ok(false) => return Some(Instant::now() + Duration::from_millis(10)),
            Ok(true) => {}
            Err(_) => cx.rtc.direct_api().close_data_channel(id),
        }
        self.work = Work::Idle;
        Some(Instant::now())
    }
}

fn encode(reply: &Browse) -> Vec<u8> {
    serde_json::to_vec(reply).expect("file reply serializes")
}

fn error(why: BrowseError) -> Vec<u8> {
    encode(&Browse::Error { why })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::terminal::registry::Registry;
    use crate::wake::Waker;
    use std::path::PathBuf;
    use std::sync::{mpsc, Mutex};

    fn admitted(registry: &Registry, id: &str, call: impl Fn(Browse, &dyn Fn() -> bool) -> (PathBuf, Browse) + Send + Sync + 'static) -> (Data, mpsc::Receiver<SessionEvent>) {
        let (own, replies) = mpsc::channel();
        let lease = registry.admit(id.into(), "browser".into(), "device".into());
        let data = Data {
            lease: lease.clone(),
            greeting: None,
            #[cfg(desktop_host)]
            sound_hello: None,
            terminal: Terminal::new(lease.clone(), || {}),
            terminal_channel: None,
            files: Some(Files { call: Arc::new(call), lease, own, channel: None, work: Work::Idle }),
            transfers: None,
            manager: None,
            content: None,
            manager_peer: false,
            content_peer: false,
            _browser: None,
            status: None,
            #[cfg(desktop_host)]
            own: std::sync::mpsc::channel().0,
            #[cfg(desktop_host)]
            last_url: None,
        };
        (data, replies)
    }

    #[test]
    fn another_terminal_channel_can_attach_once_the_first_closes() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(super::super::terminal::registry::fake_pty()), updates);
        let (mut data, _) = admitted(&registry, "session", listing);
        let rcgen::CertifiedKey { cert, signing_key } = rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
        let mut rtc = str0m::Rtc::builder().set_dtls_cert(str0m::config::DtlsCert {
            certificate: cert.der().to_vec(), private_key: signing_key.serialize_der(),
        }).build(Instant::now());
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

    fn listing(_: Browse, _: &dyn Fn() -> bool) -> (PathBuf, Browse) {
        (PathBuf::from("/"), Browse::Listing { path: vec![], entries: vec![], roots: None, cursor: None })
    }

    fn reply(replies: &mpsc::Receiver<SessionEvent>) -> Browse {
        let SessionEvent::Browse(text) = replies.recv_timeout(Duration::from_secs(2)).unwrap() else {
            panic!("expected file reply");
        };
        serde_json::from_slice(&text).unwrap()
    }

    #[test]
    fn browsing_on_an_admitted_connection_does_not_open_a_terminal() {
        static SHELLS: AtomicUsize = AtomicUsize::new(0);
        static WORKERS: AtomicUsize = AtomicUsize::new(0);
        let open = |_, _| -> std::io::Result<Box<dyn crate::platform::Pty>> {
            SHELLS.fetch_add(1, Ordering::Relaxed);
            Err(std::io::ErrorKind::Unsupported.into())
        };
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(open, updates);
        let (mut data, replies) = admitted(&registry, "session", listing);
        let files = data.files.as_mut().unwrap();
        assert!(files.request(false, br#"{"t":"list"}"#));
        assert!(!files.request(false, br#"{"t":"list"}"#));
        files.start(&WORKERS);
        assert!(matches!(reply(&replies), Browse::Listing { .. }));
        data.ended(Reason::Left, None);
        assert_eq!(SHELLS.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn a_queued_change_cannot_start_after_the_seat_ends() {
        static WORKERS: AtomicUsize = AtomicUsize::new(0);
        for replaces in [false, true] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| unreachable!(), updates);
            let (mut data, replies) = admitted(&registry, "old", listing);
            let mut files = data.files.take().unwrap();
            assert!(files.request(false, br#"{"t":"delete","path":[],"entry":"eA"}"#));
            registry.end("old", Release::Explicit(if replaces { Reason::Taken } else { Reason::Ended }));
            if replaces {
                registry.admit("new".into(), "browser".into(), "device".into());
            }
            files.start(&WORKERS);
            drop(files);
            assert_eq!(replies.recv_timeout(Duration::from_secs(2)).err(), Some(mpsc::RecvTimeoutError::Disconnected));
        }
    }

    #[test]
    fn blocking_calls_keep_worker_slots_even_after_their_sessions_end() {
        static WORKERS: AtomicUsize = AtomicUsize::new(0);
        static ENTERED: Mutex<Option<Sender<()>>> = Mutex::new(None);
        static BLOCK: Mutex<()> = Mutex::new(());
        let block = BLOCK.lock().unwrap();
        let (entered, started) = mpsc::channel();
        *ENTERED.lock().unwrap() = Some(entered);
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| unreachable!(), updates);
        let mut running = Vec::new();
        for i in 0..MAX_FILE_WORKERS {
            let id = i.to_string();
            let (mut data, replies) = admitted(&registry, &id, |op, seated| {
                ENTERED.lock().unwrap().as_ref().unwrap().send(()).unwrap();
                let _blocked = BLOCK.lock().unwrap();
                listing(op, seated)
            });
            let files = data.files.as_mut().unwrap();
            assert!(files.request(false, br#"{"t":"list"}"#));
            files.start(&WORKERS);
            started.recv_timeout(Duration::from_secs(2)).unwrap();
            data.ended(Reason::Taken, None);
            running.push(replies);
        }
        let (mut data, replies) = admitted(&registry, "next", listing);
        let files = data.files.as_mut().unwrap();
        assert!(files.request(false, br#"{"t":"list"}"#));
        files.start(&WORKERS);
        let Work::Reply(text) = std::mem::replace(&mut files.work, Work::Idle) else { panic!("expected busy reply") };
        assert_eq!(serde_json::from_slice::<Browse>(&text).unwrap(), Browse::Error { why: BrowseError::Busy });
        drop(block);
        for replies in running {
            assert!(matches!(reply(&replies), Browse::Listing { .. }));
        }
        assert!(files.request(false, br#"{"t":"list"}"#));
        files.start(&WORKERS);
        assert!(matches!(reply(&replies), Browse::Listing { .. }));
    }
}
