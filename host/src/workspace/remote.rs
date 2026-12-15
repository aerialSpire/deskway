//! The workspace across a pipe (Windows): the network service, which is not the person, asks
//! the user worker, which is (`service::worker`). Requests carry an id and are answered in any
//! order: a `run` that waits does not hold up a file read behind it.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::workspace::{Answer, Code, DesktopOp, Op, WorkError, Workspace};
use crate::service::ipc::{Pipe, WorkspaceIdentity};
use crate::platform::WorkspaceState;
use crate::platform::workspace::{WorkspaceActivity, WorkspaceWatch};
use crate::signal::Control;
use crate::wake::Wake;

mod browser;

#[derive(Serialize, Deserialize)]
struct Request {
    id: u64,
    op: RequestOp,
}

// Both variants use the original {"op": "<tool>", ...} form on the pipe.
#[derive(Serialize, Deserialize)]
#[serde(untagged)]
enum RequestOp {
    Work(Op),
    Desktop(DesktopOp),
    Browser(browser::Operation),
    // Only the network host issues this operation, after verifying the browser's console password.
    Unlocked { workspace_user: u64, operation: browser::Operation },
}

#[derive(Serialize, Deserialize)]
enum Reply {
    Answer { id: u64, answer: Answer },
    CheckManager { request: u64, check: u64 },
    Workspace(WorkspaceState),
    Pty { resource: u64, event: browser::Notice },
}

struct Link {
    pipe: Arc<Pipe>,
    identity: WorkspaceIdentity,
    next: AtomicU64,
    waiting: Mutex<Option<HashMap<u64, Sender<RequestEvent>>>>,
    sending: Mutex<()>,
    state: Mutex<LinkWorkspace>,
    terminals: Mutex<HashMap<u64, crate::platform::pty::PtyEvents>>,
}

enum RequestEvent {
    Answer(Answer),
    CheckManager(u64),
}

struct LinkWorkspace {
    current: WorkspaceState,
    sign_in: Option<u64>,
    current_token: Arc<AtomicBool>,
}

impl LinkWorkspace {
    fn update(&mut self, next: WorkspaceState) {
        if self.current != next {
            // Old data sessions retain this token, including packets already queued at a relay.
            self.current_token.store(false, Ordering::Release);
            self.current_token = Arc::new(AtomicBool::new(true));
            self.current = next;
        }
    }
}

impl Link {
    fn new(pipe: Arc<Pipe>, identity: WorkspaceIdentity) -> Self {
        Self {
            pipe, identity, next: AtomicU64::new(0), waiting: Mutex::new(Some(HashMap::new())),
            sending: Mutex::default(),
            state: Mutex::new(LinkWorkspace { current: WorkspaceState::NO_USER, sign_in: None, current_token: Arc::new(AtomicBool::new(true)) }),
            terminals: Mutex::default(),
        }
    }

    fn send(&self, op: RequestOp, reply: Option<Sender<RequestEvent>>) -> Option<u64> {
        // A write belongs to this connection. Reply dispatch and expiry must not wait on it.
        let _sending = self.sending.lock().unwrap();
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        {
            let mut guard = self.waiting.lock().unwrap();
            let waiting = guard.as_mut()?;
            if let Some(reply) = reply {
                waiting.insert(id, reply);
            }
        }
        if self.pipe.send_json(&Request { id, op }).is_err() {
            self.remove(id);
            return None;
        }
        Some(id)
    }

    fn remove(&self, id: u64) -> Option<Sender<RequestEvent>> {
        self.waiting.lock().unwrap().as_mut()?.remove(&id)
    }

    fn request(&self, op: RequestOp, timeout: Option<Duration>) -> Result<Answer, RecvTimeoutError> {
        self.request_with_guard(op, timeout, None)
    }

    fn request_with_guard(&self, op: RequestOp, timeout: Option<Duration>, guard: Option<&dyn Fn() -> bool>) -> Result<Answer, RecvTimeoutError> {
        let (tx, rx) = channel();
        let id = self.send(op, Some(tx)).ok_or(RecvTimeoutError::Disconnected)?;
        let deadline = timeout.map(|timeout| Instant::now() + timeout);
        loop {
            let event = match deadline {
                Some(end) => rx.recv_timeout(end.saturating_duration_since(Instant::now())),
                None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            match event {
                Ok(RequestEvent::Answer(answer)) => return Ok(answer),
                Ok(RequestEvent::CheckManager(check)) => {
                    // The seat guard can wait for registry state. Keep the pipe reader free
                    // to deliver workspace replies while the requesting thread checks it.
                    let allowed = guard.is_some_and(|guard| guard());
                    let _ = self.send(RequestOp::Browser(browser::Operation::ManagerPermission { check, allowed }), None);
                }
                Err(error) => {
                    self.remove(id);
                    return Err(error);
                }
            }
        }
    }
}

/// The network service's side: the worker connected now, if any, and the requests it holds.
#[derive(Default)]
pub struct Remote {
    worker: Mutex<Option<Arc<Link>>>,
    workspace_updates: Option<Wake<Control>>,
    terminals: Option<crate::session::terminal::local::LocalSlot>,
    generation: AtomicU64,
    /// The administrator's worker: absent, it is no administrator, not nobody signed in.
    admin: bool,
}

impl Remote {
    pub fn new(admin: bool) -> Remote {
        Remote { admin, ..Default::default() }
    }

    pub fn terminals(slot: crate::session::terminal::local::LocalSlot) -> Remote {
        Remote { terminals: Some(slot), ..Default::default() }
    }

    pub fn user(updates: Wake<Control>) -> Remote {
        Remote { workspace_updates: Some(updates), ..Default::default() }
    }

    pub(crate) fn snapshot(&self) -> (WorkspaceState, Option<WorkspaceIdentity>) {
        let worker = self.worker.lock().unwrap();
        worker.as_ref().map_or((WorkspaceState::NO_USER, None), |link| {
            let state = link.state.lock().unwrap().current;
            (state, state.user.map(|_| link.identity.clone()))
        })
    }

    fn state_changed(&self, state: WorkspaceState, identity: Option<WorkspaceIdentity>) {
        if let Some(updates) = &self.workspace_updates {
            let _ = updates.send(Control::ConsoleWorkspaceChanged(state, identity));
        }
    }

    /// Why a request finds no worker.
    fn absent(&self) -> WorkError {
        if self.admin {
            WorkError::new(Code::ElevationUnavailable, "there are no administrator rights to use here now", "The person signed in must be an administrator; check computer_info, or run without elevated.")
        } else {
            WorkError::new(Code::NoUserSession, crate::workspace::NO_USER_SESSION.0, crate::workspace::NO_USER_SESSION.1)
        }
    }

    /// Serves one connected worker until it leaves. The requests it still held fail: their
    /// programs run on, and proc_list finds them when it is back.
    pub fn attach(&self, pipe: Arc<Pipe>) -> Result<()> {
        let link = Arc::new(Link::new(pipe.clone(), pipe.client_identity()?));
        *self.worker.lock().unwrap() = Some(link.clone());
        let served = loop {
            match pipe.recv_json::<Reply>() {
                Ok(Reply::Answer { id, answer }) => {
                    if let Some(tx) = link.remove(id) {
                        let _ = tx.send(RequestEvent::Answer(answer));
                    }
                }
                Ok(Reply::CheckManager { request, check }) => {
                    if let Some(tx) = link.waiting.lock().unwrap().as_ref().and_then(|waiting| waiting.get(&request)) {
                        let _ = tx.send(RequestEvent::CheckManager(check));
                    }
                }
                Ok(Reply::Workspace(mut state)) => {
                    let mut workspace = link.state.lock().unwrap();
                    let sign_in = state.user;
                    // A worker reconnect gets a new generation even in the same Windows sign-in.
                    state.user = sign_in.map(|_| {
                        if sign_in == workspace.sign_in {
                            workspace.current.user.unwrap()
                        } else {
                            self.generation.fetch_add(1, Ordering::Relaxed)
                        }
                    });
                    workspace.sign_in = sign_in;
                    workspace.update(state);
                    drop(workspace);
                    self.state_changed(state, state.user.map(|_| link.identity.clone()));
                }
                Ok(Reply::Pty { resource, event }) => link.terminal_notice(resource, event),
                Err(e) => break Err(e),
            }
        };
        link.state.lock().unwrap().update(WorkspaceState::NO_USER);
        *self.worker.lock().unwrap() = None;
        link.terminals.lock().unwrap().clear();
        let pending = {
            let _sending = link.sending.lock().unwrap();
            link.waiting.lock().unwrap().take().unwrap_or_default()
        };
        self.state_changed(WorkspaceState::NO_USER, None);
        for (_, tx) in pending {
            let _ = tx.send(RequestEvent::Answer(Err(WorkError::new(Code::Failed, "the person's session ended before it answered", "Check computer_info, then proc_list."))));
        }
        if let Some(local) = self.terminals.as_ref().and_then(|slot| slot.get()) {
            local.runtime_disconnected();
        }
        served
    }

    pub fn terminal_user(&self, client: &WorkspaceIdentity) -> Option<u64> {
        let link = self.worker.lock().unwrap().clone()?;
        if !link.identity.matches(client) { return None; }
        let user = link.state.lock().unwrap().current.user;
        user
    }

    fn request(&self, op: RequestOp) -> Answer {
        let link = self.worker.lock().unwrap().clone().ok_or_else(|| self.absent())?;
        link.request(op, None).unwrap_or_else(|_| Err(self.absent()))
    }
}

impl Workspace for Remote {
    fn available(&self) -> bool {
        self.worker.lock().unwrap().is_some()
    }

    fn clear_account(&self) -> Answer {
        // The supervising service still owns the account job if the worker is gone.
        let Some(link) = self.worker.lock().unwrap().clone() else {
            return Ok(serde_json::Value::Null);
        };
        link.request(RequestOp::Work(Op::ClearAccount), Some(Duration::from_secs(4))).unwrap_or_else(|_| {
            Err(WorkError::new(Code::Failed, "the workspace did not confirm program cleanup", "Try again while signed in."))
        })
    }

    fn call(&self, op: Op) -> Answer {
        self.request(RequestOp::Work(op))
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        self.request(RequestOp::Desktop(op))
    }
}

/// The worker's side: answers every request, each on a thread of its own, until the pipe closes.
pub fn serve(pipe: Arc<Pipe>, ws: Arc<dyn Workspace>, activity: Option<Arc<WorkspaceActivity>>,
    runtime: Option<Arc<crate::session::terminal::runtime::Runtime>>) -> Result<()> {
    let notices = pipe.clone();
    let previous = Mutex::new(None);
    let announce = Arc::new(move |state| {
        let mut previous = previous.lock().unwrap();
        if *previous != Some(state) {
            *previous = Some(state);
            let _ = notices.send_json(&Reply::Workspace(state));
        }
    });
    let watch = activity.as_ref().and_then(|activity| {
        let announce = announce.clone();
        WorkspaceWatch::for_worker(activity.clone(), move |state| announce(state)).ok()
    });
    anyhow::ensure!(runtime.is_none() || watch.is_some(), "terminal workspace unavailable");
    let browser = activity.as_ref().filter(|_| watch.is_some()).map(|activity| {
        let mut worker = browser::Worker::new(crate::platform::workspace::browser(None, None), activity.clone(), announce);
        worker.runtime = runtime;
        Arc::new(worker)
    });
    serve_requests(pipe, ws, browser, activity)
}

fn serve_requests(
    pipe: Arc<Pipe>, ws: Arc<dyn Workspace>, browser: Option<Arc<browser::Worker>>,
    activity: Option<Arc<WorkspaceActivity>>,
) -> Result<()> {
    let mut closed = false;
    let result = loop {
        let Request { id, op } = match pipe.recv_json() {
            Ok(request) => request,
            Err(error) => break Err(error),
        };
        if browser.as_ref().is_some_and(|b| b.runtime.is_some()) {
            let permitted = match &op {
                RequestOp::Browser(op) | RequestOp::Unlocked { operation: op, .. } => op.terminal(),
                _ => false,
            };
            if !permitted { break Err(anyhow::anyhow!("invalid terminal runtime operation")); }
        }
        if matches!(op, RequestOp::Work(Op::ClearAccount)) {
            closed = true;
            let answer = ws.clear_account();
            let _ = pipe.send_json(&Reply::Answer { id, answer });
            continue;
        }
        if closed {
            let answer = Err(WorkError::new(Code::Denied, "the account workspace is closed", ""));
            let _ = pipe.send_json(&Reply::Answer { id, answer });
            continue;
        }
        if let RequestOp::Browser(browser::Operation::PtyConsumed { resource }) = op {
            if let Some(worker) = &browser { worker.consumed(resource); }
            continue;
        }
        if let RequestOp::Browser(browser::Operation::ManagerPermission { check, allowed }) = op {
            if let Some(worker) = &browser { worker.manager_permission(check, allowed); }
            continue;
        }
        // Signal in pipe order before dispatching cleanup, which may wait on a running request.
        if let RequestOp::Browser(browser::Operation::CloseManager { lease }) = &op {
            if let Some(worker) = &browser { worker.cancel_manager(*lease); }
        }
        let (pipe, ws, browser) = (pipe.clone(), ws.clone(), browser.clone());
        let activity = activity.clone();
        std::thread::spawn(move || {
            let _used = activity.as_ref().map(WorkspaceActivity::begin);
            let answer = match op {
                RequestOp::Work(op) => ws.call(op),
                RequestOp::Desktop(op) => ws.desktop(op),
                RequestOp::Browser(op) => browser.as_ref().ok_or_else(|| WorkError::new(Code::Denied, "no browser workspace", ""))
                    .and_then(|worker| worker.call(id, op, &pipe)),
                RequestOp::Unlocked { workspace_user, operation } => browser.as_ref()
                    .ok_or_else(|| WorkError::new(Code::Denied, "no browser workspace", ""))
                    .and_then(|worker| worker.call_with_unlock(id, operation, &pipe, Some(workspace_user))),
            };
            let _ = pipe.send_json(&Reply::Answer { id, answer });
        });
    };
    if let Some(browser) = browser { browser.disconnect(); }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::ClientIdentity;
    use crate::service::ipc;
    use serde_json::json;

    /// Answers each request with what it was, after a while for `run`.
    struct Echo;
    impl Workspace for Echo {
        fn call(&self, op: Op) -> Answer {
            match op {
                Op::Run { wait_ms, .. } => {
                    std::thread::sleep(std::time::Duration::from_millis(wait_ms));
                    Ok(json!("ran"))
                }
                Op::FsStat { path } => Err(WorkError::new(Code::NotFound, path, "")),
                other => Ok(serde_json::to_value(other).unwrap()),
            }
        }

        fn desktop(&self, op: DesktopOp) -> Answer {
            Ok(serde_json::to_value(op).unwrap())
        }
    }

    #[test]
    fn workspace_requests_keep_their_pipe_shape() {
        let starter = ClientIdentity { device: "c1".into(), name: "Claude".into() };
        for (op, wire_op) in [
            (RequestOp::Work(Op::FsStat { path: "p".into() }), json!({ "op": "fs_stat", "path": "p" })),
            (RequestOp::Desktop(DesktopOp::ClipboardSet { text: "t".into() }), json!({ "op": "clipboard_set", "text": "t" })),
            (RequestOp::Work(Op::ProcStart { command: None, cwd: None, cols: 120, rows: 30, elevated: false, starter }),
                json!({ "op": "proc_start", "command": null, "cwd": null, "cols": 120, "rows": 30, "elevated": false, "starter": { "device": "c1", "name": "Claude" } })),
        ] {
            let wire = json!({ "id": 1, "op": wire_op });
            assert_eq!(serde_json::to_value(Request { id: 1, op }).unwrap(), wire);
            let decoded: Request = serde_json::from_value(wire.clone()).unwrap();
            assert_eq!(serde_json::to_value(decoded).unwrap(), wire);
        }
    }

    #[test]
    fn unanswered_requests_expire_and_release_the_pending_reply() {
        let name = format!(r"\\.\pipe\deskway-test-ws-timeout-{}", std::process::id());
        let sddl = format!("D:P(A;;GA;;;{})", ipc::own_sid().unwrap());
        let pipe = Arc::new(Pipe::create(&name, &sddl).unwrap());
        let connect = std::thread::spawn(move || Pipe::connect(&name).unwrap());
        pipe.accept().unwrap();
        let client = connect.join().unwrap();
        let link = Link::new(pipe, WorkspaceIdentity::own().unwrap());
        let timeout = Duration::from_millis(20);
        assert!(matches!(link.request(RequestOp::Browser(browser::Operation::Step {
            resource: 1, step: browser::Step::Publish,
        }), Some(timeout)), Err(RecvTimeoutError::Timeout)));
        assert!(matches!(client.recv_json::<Request>().unwrap().op, RequestOp::Browser(_)));
        assert!(link.waiting.lock().unwrap().as_ref().unwrap().is_empty());
    }

    #[test]
    fn requests_cross_the_pipe_and_a_slow_one_holds_up_nothing() {
        let name = format!(r"\\.\pipe\deskway-test-ws-{}", std::process::id());
        let sddl = format!("D:P(A;;GA;;;{})", ipc::own_sid().unwrap());
        let server = Arc::new(Pipe::create(&name, &sddl).unwrap());
        let accepting = {
            let s = server.clone();
            std::thread::spawn(move || s.accept())
        };
        let client = Arc::new(Pipe::connect(&name).unwrap());
        accepting.join().unwrap().unwrap();
        std::thread::spawn(move || serve(client, Arc::new(Echo), None, None));

        let remote = Arc::new(Remote::new(false));
        assert!(!remote.available());
        assert_eq!(remote.call(Op::ProcList).unwrap_err().code, Code::NoUserSession, "no worker, no session");
        assert_eq!(Remote::new(true).call(Op::ProcList).unwrap_err().code, Code::ElevationUnavailable, "no admin worker, no administrator");
        let attached = {
            let (r, s) = (remote.clone(), server.clone());
            std::thread::spawn(move || r.attach(s))
        };
        while !remote.available() {
            std::thread::yield_now();
        }
        let slow = {
            let r = remote.clone();
            let starter = ClientIdentity { device: "c1".into(), name: "Claude".into() };
            std::thread::spawn(move || r.call(Op::Run { command: "x".into(), cwd: None, wait_ms: 400, elevated: false, starter }))
        };
        let t = std::time::Instant::now();
        assert_eq!(remote.call(Op::ProcList).unwrap(), json!({ "op": "proc_list" }));
        assert!(t.elapsed() < std::time::Duration::from_millis(300), "answered while run waits");
        assert_eq!(remote.call(Op::FsStat { path: "p".into() }).unwrap_err().code, Code::NotFound, "errors cross too");
        assert_eq!(slow.join().unwrap().unwrap(), json!("ran"));
        server.disconnect();
        assert!(attached.join().unwrap().is_err());
        assert!(!remote.available(), "gone with the pipe");
    }
}
