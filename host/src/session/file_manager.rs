use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::Instant;

use wire::file_manager::{Error, Reply, Request, MAX_BYTES};

use super::asked::{Asked, Next, WorkerSlot};
use super::terminal::registry::Lease;
use super::{Cx, SessionEvent};
use crate::workspace::{ManageFiles, terminal_path::terminal_path};

pub(super) struct FileManager {
    pub asked: Asked<Request>,
    call: ManageFiles,
    close_manager: Arc<dyn Fn() + Send + Sync>,
    lease: Lease,
    wake: Sender<SessionEvent>,
    active: Arc<AtomicBool>,
}

impl FileManager {
    pub fn new(call: ManageFiles, close_manager: Arc<dyn Fn() + Send + Sync>, lease: Lease, wake: Sender<SessionEvent>) -> Self {
        Self { asked: Asked::new(MAX_BYTES), call, close_manager, lease, wake, active: Arc::new(AtomicBool::new(true)) }
    }

    pub fn poll(&mut self, cx: &mut Cx) -> Option<Instant> {
        let (id, request, slot) = match self.asked.poll(cx, WorkerSlot::for_files) {
            Next::Wait(until) => return until,
            Next::Run(id, request, slot) => (id, request, slot),
        };
        let r = request.id();
        let call = self.call.clone();
        let wake = self.wake.clone();
        let lease = self.lease.clone();
        let active = self.active.clone();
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
                    let _ = wake.send(SessionEvent::Answered { channel: id, parts: vec![encode(r, reply)] });
                }
            })
            .is_err()
        {
            self.asked.answered(id, vec![encode(r, Reply::Error { r, why: Error::Io })]);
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
