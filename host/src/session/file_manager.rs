use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::{Duration, Instant};

use str0m::channel::ChannelId;
use wire::file_manager::{Error, Reply, Request, MAX_BYTES};

use super::data::WorkerSlot;
use super::terminal::registry::Lease;
use super::{Cx, SessionEvent};
use crate::workspace::{ManageFiles, terminal_path::terminal_path};

pub(super) struct FileManager {
    pub channel: Option<ChannelId>,
    call: ManageFiles,
    close_manager: Arc<dyn Fn() + Send + Sync>,
    lease: Lease,
    wake: Sender<SessionEvent>,
    queued: VecDeque<Request>,
    reply: Option<Vec<u8>>,
    running: Option<ChannelId>,
    active: Arc<AtomicBool>,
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
            running: None,
            active: Arc::new(AtomicBool::new(true)),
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

    pub fn detach(&mut self) {
        self.channel = None;
        self.queued.clear();
        self.reply = None;
    }

    pub fn reply(&mut self, id: ChannelId, text: Vec<u8>) {
        if self.running != Some(id) { return; }
        self.running = None;
        if self.channel == Some(id) { self.reply = Some(text); }
    }

    pub fn poll(&mut self, cx: &mut Cx) -> Option<Instant> {
        let id = self.channel?;
        if let Some(reply) = &self.reply {
            match cx.rtc.channel(id)?.write(false, reply) {
                Ok(false) => return Some(Instant::now() + Duration::from_millis(10)),
                Ok(true) => self.reply = None,
                Err(_) => {
                    cx.rtc.direct_api().close_data_channel(id);
                    self.detach();
                    return None;
                }
            }
        }
        if self.running.is_some() || self.queued.is_empty() {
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
        self.running = Some(id);
        if std::thread::Builder::new()
            .name("file-manager".into())
            .spawn(move || {
                let allowed = || active.load(Ordering::Acquire) && lease.is_admitted();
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
            self.reply(id, encode(r, Reply::Error { r, why: Error::Io }));
            return Some(Instant::now());
        }
        None
    }

}

impl Drop for FileManager {
    fn drop(&mut self) {
        self.active.store(false, Ordering::Release);
        let close_manager = self.close_manager.clone();
        std::thread::spawn(move || close_manager());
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
