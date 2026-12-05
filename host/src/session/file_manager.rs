use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use str0m::channel::ChannelId;
use wire::control::{Control, TerminalSendFile};
use wire::file_manager::{Error, FileKind, Reply, Request, MAX_BYTES};

use super::data::WorkerSlot;
use super::terminal::registry::{AttachmentId, Lease};
use super::{Cx, SessionEvent};
use crate::workspace::{ManageFiles, terminal_path::terminal_path};

type SendOffer = (AttachmentId, Vec<String>);
type SendReply = (AttachmentId, Vec<TerminalSendFile>);

pub(super) struct FileManager {
    pub channel: Option<ChannelId>,
    call: ManageFiles,
    close_manager: Arc<dyn Fn() + Send + Sync>,
    lease: Lease,
    wake: Sender<SessionEvent>,
    queued: VecDeque<Request>,
    reply: Option<Vec<u8>>,
    running: bool,
    active: Arc<AtomicBool>,
    offers: VecDeque<SendOffer>,
    preparing_offer: Option<Receiver<SendReply>>,
    ready_offer: Option<SendReply>,
}

impl FileManager {
    pub fn new(call: ManageFiles, close_manager: Arc<dyn Fn() + Send + Sync>, lease: Lease, wake: Sender<SessionEvent>) -> Self {
        Self {
            channel: None,
            call,
            close_manager,
            lease,
            wake,
            queued: VecDeque::new(),
            reply: None,
            running: false,
            active: Arc::new(AtomicBool::new(true)),
            offers: VecDeque::new(),
            preparing_offer: None,
            ready_offer: None,
        }
    }

    pub fn receive(&mut self, binary: bool, data: &[u8]) -> bool {
        if binary || data.len() > MAX_BYTES || self.queued.len() >= 16 {
            return false;
        }
        let Ok(request) = serde_json::from_slice(data) else {
            return false;
        };
        self.queued.push_back(request);
        true
    }

    pub fn reply(&mut self, text: Vec<u8>) {
        self.running = false;
        self.reply = Some(text);
    }

    pub fn poll(&mut self, cx: &mut Cx) -> Option<Instant> {
        let id = self.channel?;
        if let Some(reply) = &self.reply {
            match cx.rtc.channel(id)?.write(false, reply) {
                Ok(false) => return Some(Instant::now() + Duration::from_millis(10)),
                Ok(true) => self.reply = None,
                Err(_) => {
                    cx.rtc.direct_api().close_data_channel(id);
                    self.close();
                    return None;
                }
            }
        }
        if self.running || self.queued.is_empty() {
            return None;
        }
        let Some(slot) = WorkerSlot::for_files() else {
            return Some(Instant::now() + Duration::from_millis(10));
        };
        let request = self.queued.pop_front().unwrap();
        let r = request.id();
        let call = self.call.clone();
        let wake = self.wake.clone();
        let lease = self.lease.clone();
        let active = self.active.clone();
        self.running = true;
        if std::thread::Builder::new()
            .name("file-manager".into())
            .spawn(move || {
                let allowed = || active.load(Ordering::Acquire) && lease.holds_seat();
                let reply = match request {
                    Request::ResolveTerminalPath { r, id, text } => {
                        match terminal_path(&text, || lease.terminal_cwd(id)) {
                            Ok(text) => call(Request::ResolveTerminalPath { r, id, text }, &allowed),
                            Err(why) => Reply::Error { r, why },
                        }
                    }
                    request => call(request, &allowed),
                };
                drop(slot);
                if allowed() {
                    let _ = wake.send(SessionEvent::FileManager { channel: id, text: encode(r, reply) });
                }
            })
            .is_err()
        {
            self.reply(encode(r, Reply::Error { r, why: Error::Io }));
            return Some(Instant::now());
        }
        None
    }

    pub fn offer(&mut self, key: AttachmentId, paths: Vec<String>) {
        if self.offers.len() == crate::terminal_send::PENDING_OFFERS {
            self.offers.pop_front();
        }
        self.offers.push_back((key, paths));
    }

    pub fn poll_offer(&mut self, cx: &mut Cx) -> Option<Instant> {
        if let Some(work) = &self.preparing_offer {
            match work.try_recv() {
                Ok(result) => self.ready_offer = Some(result),
                Err(mpsc::TryRecvError::Empty) => return None,
                Err(mpsc::TryRecvError::Disconnected) => {}
            }
            self.preparing_offer = None;
        }
        if let Some((key, files)) = self.ready_offer.take().filter(|(_, files)| !files.is_empty()) {
            let bytes = serde_json::to_vec(&Control::TerminalSendOffer { id: key.terminal, files: files.clone() }).ok()?;
            let sent = self.lease.while_attached(&key, || {
                cx.control().and_then(|id| cx.rtc.channel(id))
                    .is_some_and(|mut channel| channel.write(false, &bytes).unwrap_or(false))
            });
            if sent == Some(false) {
                self.ready_offer = Some((key, files));
                return Some(Instant::now() + Duration::from_millis(10));
            }
        }
        if self.offers.is_empty() { return None; }
        let Some(slot) = WorkerSlot::for_files() else {
            return Some(Instant::now() + Duration::from_millis(10));
        };
        let (key, paths) = self.offers.pop_front()?;
        let (done, work) = mpsc::channel();
        let call = self.call.clone();
        let lease = self.lease.clone();
        let wake = self.wake.clone();
        let active = self.active.clone();
        if std::thread::Builder::new().name("terminal-send".into()).spawn(move || {
            let allowed = || active.load(Ordering::Acquire) && lease.while_attached(&key, || ()).is_some();
            let mut files = Vec::new();
            for text in paths {
                if !allowed() { break; }
                let request = Request::ResolveTerminalPath { r: 0, id: key.terminal, text };
                if let Reply::ResolvedTerminalPath { path, kind: FileKind::File, size, .. } = call(request, &allowed) {
                    if let Some(name) = Path::new(&path).file_name().and_then(|name| name.to_str()).map(str::to_owned) {
                        files.push(TerminalSendFile { path, name, size });
                    }
                }
            }
            drop(slot);
            let _ = done.send((key, files));
            let _ = wake.send(SessionEvent::TerminalReady);
        }).is_ok() {
            self.preparing_offer = Some(work);
        }
        None
    }

    fn close(&self) {
        if self.active.swap(false, Ordering::AcqRel) && self.channel.is_some() {
            let close_manager = self.close_manager.clone();
            std::thread::spawn(move || close_manager());
        }
    }
}

impl Drop for FileManager {
    fn drop(&mut self) {
        self.close();
    }
}

fn encode(r: u32, reply: Reply) -> Vec<u8> {
    let text = serde_json::to_vec(&reply).expect("file manager reply");
    if text.len() <= MAX_BYTES {
        text
    } else {
        serde_json::to_vec(&Reply::Error {
            r,
            why: Error::Limit,
        })
        .expect("file manager error")
    }
}
