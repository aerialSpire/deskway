
//! Browser workspace requests use the user worker's existing pipe. Each step carries at
//! most one channel frame and awaits its reply before sending more.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{self, Write};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc::{self, RecvTimeoutError}, Arc, Condvar, Mutex};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use wire::file_manager as manager;
use wire::file_transfer::{Error, CHUNK};
use wire::terminal::FRAME;
use wire::types::ShellChoice;

use super::{Link, Remote, Reply, RequestOp};
use crate::session::terminal::runtime::{Record, Recovered, Runtime};
use crate::platform::pty::{ProgramSource, PtyEvent, PtyEvents, OUTPUT_FRAMES};
use crate::service::ipc::Pipe;
use crate::platform::{Pty, WorkspaceState};
use crate::platform::shells::{BrowserPtys, OpenedPty, PtyRequest, ShellSnapshot};
use crate::platform::workspace::{WorkspaceActivity, WorkspaceUse};
use crate::workspace::{Answer, Browser, BrowserUser, Code, Conflict, ContentWork, ContentResult, Download, StampedFile, StampedRequest, Upload, WorkError};

const PUBLISH_REPLY_TIMEOUT: Duration = Duration::from_secs(5);
const PTY_PROCESS_REPLY_TIMEOUT: Duration = Duration::from_millis(350);

#[derive(Serialize, Deserialize)]
#[serde(tag = "browser", rename_all = "snake_case")]
pub(super) enum Operation {
    Manager { lease: u64, request: manager::Request },
    CloseManager { lease: u64 },
    ManagerPermission { check: u64, allowed: bool },
    Stamped { lease: u64, request: StampedRequest },
    ContentWork { lease: u64, request: ContentWork },
    ContentRead { lease: u64, handle: String, offset: u64, length: usize },
    OpenPty(PtyRequest),
    Recover,
    ShellSettings { preferred: Option<String> },
    CheckShell { id: String },
    CheckTerminalDirectory { directory: Vec<u16> },
    OpenTerminalUrl { url: String },
    ListenPty { resource: u64 },
    PtyConsumed { resource: u64 },
    OpenLease,
    Step { resource: u64, step: Step },
    Close { resource: u64 },
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Step {
    Conflict,
    AcceptConflict,
    Prepare,
    Write(String),
    Verify(String),
    Publish,
    Read(usize),
    Rewind,
    Finish,
    PtyWrite(String),
    Resize(u16, u16),
    Redraw(u16, u16),
    Terminate,
    PtyProcessIds,
    Remember(Record),
}

impl Operation {
    pub(super) fn terminal(&self) -> bool {
        matches!(self, Self::OpenPty(_) | Self::Recover | Self::ShellSettings { .. } | Self::CheckShell { .. }
            | Self::CheckTerminalDirectory { .. } | Self::ListenPty { .. } | Self::PtyConsumed { .. }
            | Self::Step { .. } | Self::Close { .. })
    }
}

#[derive(Serialize, Deserialize)]
pub(super) enum Notice {
    Output { bytes: String, directory: Option<String> },
    History { bytes: String, directory: Option<String>, #[serde(default)] end: u64, #[serde(default)] wall: u64 },
    Exit(i32),
    Error(PtyError),
    Writable,
}

#[derive(Serialize, Deserialize)]
pub(super) enum PtyError {
    Wait,
    Denied,
    Io,
}

impl From<io::Error> for PtyError {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted => Self::Wait,
            io::ErrorKind::PermissionDenied => Self::Denied,
            _ => Self::Io,
        }
    }
}

impl From<PtyError> for io::Error {
    fn from(error: PtyError) -> Self {
        match error {
            PtyError::Wait => io::ErrorKind::WouldBlock,
            PtyError::Denied => io::ErrorKind::PermissionDenied,
            PtyError::Io => io::ErrorKind::Other,
        }.into()
    }
}

fn value(value: impl Serialize) -> Answer {
    Ok(serde_json::to_value(value).expect("browser workspace reply serializes"))
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().collect()
}

fn path(wide: &[u16]) -> PathBuf {
    OsString::from_wide(wide).into()
}

impl Remote {
    pub fn browser_with_terminals(self: &Arc<Self>, runtime: Arc<Self>) -> Browser {
        let mut browser = self.browser();
        let workspace = self.clone();
        let bind = Arc::new(move |user, unlocked| {
            let (owner, sign_in, access) = workspace.checked_browser_link(user, unlocked)?;
            let (state, identity) = runtime.snapshot();
            if !owner.identity.matches(&identity?) { return None; }
            let (link, logon, allowed) = runtime.checked_browser_link(state.user?, unlocked)?;
            if sign_in != logon { return None; }
            let guard: peer::net::SendGuard = Arc::new(move || access() && allowed());
            Some((link, logon, guard))
        });
        let restore = bind.clone();
        browser.recover = Some(Arc::new(move |user, unlocked| {
            let (link, logon, guard) = restore(user, unlocked).ok_or(io::ErrorKind::NotConnected)?;
            if !guard() { return Err(io::ErrorKind::PermissionDenied.into()); }
            link.recover(logon, unlocked)
        }));
        browser.ptys = Arc::new(move |user, unlocked| {
            let (link, logon, guard) = bind(user, unlocked)?;
            Some(link.browser_ptys(logon, unlocked, guard))
        });
        browser
    }

    pub fn browser(self: &Arc<Self>) -> Browser {
        let state = self.clone();
        let bound = self.clone();
        let terminals = self.clone();
        Browser {
            recover: None,
            state: Arc::new(move || state.worker.lock().unwrap().as_ref()
                .map_or(WorkspaceState::NO_USER, |link| link.state.lock().unwrap().current)),
            ptys: Arc::new(move |user, unlocked| {
                let (link, sign_in, allowed) = terminals.checked_browser_link(user, unlocked)?;
                Some(link.browser_ptys(sign_in, unlocked, allowed))
            }),
            bind: Arc::new(move |user, unlocked| {
                let (link, sign_in, allowed) = bound.checked_browser_link(user, unlocked)?;
                link.browser_user(sign_in, unlocked, allowed)
            }),
        }
    }

    // Validate the network generation and capture its worker sign-in under the same lock.
    fn checked_browser_link(&self, user: u64, unlocked: bool) -> Option<(Arc<Link>, u64, peer::net::SendGuard)> {
        let link = self.worker.lock().unwrap().clone()?;
        let state = link.state.lock().unwrap();
        if state.current.user != Some(user) || state.current.refusal_with_unlock(false, unlocked).is_some() { return None; }
        let sign_in = state.sign_in?;
        let token = state.current_token.clone();
        let allowed: peer::net::SendGuard = Arc::new(move || token.load(Ordering::Acquire));
        drop(state);
        Some((link, sign_in, allowed))
    }
}

impl Link {
    pub(super) fn terminal_notice(&self, resource: u64, event: Notice) {
        let mut terminals = self.terminals.lock().unwrap();
        let Some(listener) = terminals.get_mut(&resource) else { return; };
        let event = match event {
            Notice::Output { bytes, directory } => match STANDARD.decode(bytes) {
                Ok(bytes) if !bytes.is_empty() && bytes.len() <= FRAME => PtyEvent::Bytes(bytes, directory),
                _ => PtyEvent::Error(io::ErrorKind::InvalidData.into()),
            },
            Notice::History { bytes, directory, end, wall } => match STANDARD.decode(bytes) {
                Ok(bytes) if !bytes.is_empty() && bytes.len() <= FRAME => PtyEvent::History(bytes, directory, end, wall),
                _ => PtyEvent::Error(io::ErrorKind::InvalidData.into()),
            },
            Notice::Exit(code) => PtyEvent::Exit(code),
            Notice::Error(error) => PtyEvent::Error(error.into()),
            Notice::Writable => { (listener.writable)(); return; }
        };
        // The worker cannot send more than the listener's bounded window without credit.
        if !(listener.output)(event) { terminals.remove(&resource); }
    }

    fn recover(self: &Arc<Self>, user: u64, unlocked: bool) -> io::Result<Recovered> {
        let snapshot: Snapshot = self.browser_request_as(Operation::Recover, Some(PUBLISH_REPLY_TIMEOUT), unlocked.then_some(user))
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        let shells = snapshot.shells.into_iter().map(|(record, token, opened)| {
            let pty = ResourceLink { link: self.clone(), id: opened.id, terminal: opened.terminal, shell: opened.shell, user, unlocked };
            (record, token, OpenedPty { pty: Box::new(pty), directory: path(&opened.launch_directory) })
        }).collect();
        Ok(Recovered { epoch: snapshot.epoch, last_id: snapshot.last_id, shells })
    }

    fn browser_ptys(self: Arc<Self>, user: u64, unlocked: bool, allowed: peer::net::SendGuard) -> BrowserPtys {
        let verified = unlocked.then_some(user);
        let worker = self.clone();
        let checker = self.clone();
        let directories = self.clone();
        let can_open = allowed.clone();
        let can_read = allowed.clone();
        let can_check = allowed.clone();
        BrowserPtys {
            open: Arc::new(move |request| {
                if !can_open() { return Err(io::ErrorKind::PermissionDenied.into()); }
                let opened = self.browser_request_as::<Result<PtyOpened, PtyError>>(Operation::OpenPty(request), None, verified)
                    .map_err(|_| io::ErrorKind::BrokenPipe)??;
                let pty = ResourceLink {
                    link: self.clone(), id: opened.id, terminal: opened.terminal, shell: opened.shell,
                    user, unlocked,
                };
                if !can_open() { return Err(io::ErrorKind::PermissionDenied.into()); }
                Ok(OpenedPty { pty: Box::new(pty), directory: path(&opened.launch_directory) })
            }),
            shells: Arc::new(move |preferred| {
                if !can_read() { return Err(io::ErrorKind::PermissionDenied.into()); }
                let snapshot = worker.browser_request_as::<Result<ShellSnapshot, PtyError>>(Operation::ShellSettings { preferred }, Some(PUBLISH_REPLY_TIMEOUT), verified)
                    .map_err(|_| io::ErrorKind::BrokenPipe)??;
                if !can_read() { return Err(io::ErrorKind::PermissionDenied.into()); }
                Ok(snapshot)
            }),
            check_shell: Arc::new(move |id| {
                if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
                checker.browser_request_as::<Result<(), PtyError>>(Operation::CheckShell { id }, Some(PUBLISH_REPLY_TIMEOUT), verified)
                    .map_err(|_| io::ErrorKind::BrokenPipe)??;
                if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
                Ok(())
            }),
            check_directory: Arc::new(move |directory| {
                if !can_check() { return Err(io::ErrorKind::PermissionDenied.into()); }
                let directory = wide(&directory);
                directories.browser_request_as::<Result<(), PtyError>>(Operation::CheckTerminalDirectory { directory }, Some(PUBLISH_REPLY_TIMEOUT), verified)
                    .map_err(|_| io::ErrorKind::BrokenPipe)??;
                if !can_check() { return Err(io::ErrorKind::PermissionDenied.into()); }
                Ok(())
            }),
        }
    }

    fn browser_user(self: Arc<Self>, user: u64, unlocked: bool, allowed: peer::net::SendGuard) -> Option<BrowserUser> {
        let verified = unlocked.then_some(user);
        let id = self.browser_request_as::<Result<u64, Error>>(Operation::OpenLease, None, verified).ok()?.ok()?;
        let lease = Arc::new(ResourceLink { link: self.clone(), id, user, unlocked, terminal: None, shell: None });
        let open_url = self.clone();
        let (manage, read, content) = (self.clone(), self.clone(), self.clone());
        let close_manager = self.clone();
        let content_allowed = allowed.clone();
        let stamped = self.clone();
        let (manage_allowed, read_allowed) = (allowed.clone(), allowed.clone());
        Some(BrowserUser {
            open_url: Arc::new(move |url, seated| {
                seated() && open_url.browser_request_as::<bool>(Operation::OpenTerminalUrl { url }, Some(PUBLISH_REPLY_TIMEOUT), verified).unwrap_or(false)
            }),
            manage: Arc::new(move |request, seated| {
                let r = request.id();
                let guard = || seated() && manage_allowed();
                if guard() {
                    let op = operation_for(Operation::Manager { lease: id, request }, verified);
                    if let Ok(Ok(reply)) = manage.request_with_guard(op, None, Some(&guard)) {
                        if guard() {
                            if let Ok(reply) = serde_json::from_value(reply) { return reply; }
                        }
                    }
                }
                manager::Reply::Error { r, why: manager::Error::Denied }
            }),
            close_manager: Arc::new(move || {
                let _ = close_manager.browser_request::<()>(Operation::CloseManager { lease: id }, None);
            }),
            work_content: Arc::new(move |request, seated| {
                let cleanup = matches!(request, ContentWork::ZipClose(_));
                let commit = matches!(request, ContentWork::TextCommit { .. });
                if !cleanup && (!seated() || !content_allowed()) {
                    return Err(manager::Error::Denied);
                }
                let result: Result<ContentResult, manager::Error> = content.browser_request_as(
                    Operation::ContentWork { lease: id, request }, None, verified,
                ).map_err(|_| if commit { manager::Error::Unconfirmed } else { manager::Error::Cancelled })?;
                result
            }),
            read_content: Arc::new(move |handle, offset, length, seated| {
                if !seated() || !read_allowed() { return Err(manager::Error::Denied); }
                let data: Result<String, manager::Error> = read.browser_request_as(Operation::ContentRead {
                    lease: id, handle: handle.into(), offset, length,
                }, None, verified).map_err(|_| manager::Error::Cancelled)?;
                if !seated() || !read_allowed() { return Err(manager::Error::Denied); }
                let bytes = STANDARD.decode(data?).map_err(|_| manager::Error::Io)?;
                if bytes.len() != length { return Err(manager::Error::Io); }
                Ok(bytes)
            }),
            transfers: Arc::new(move |request, seated| {
                let (name, resource, size): (Vec<u16>, u64, Option<u64>) =
                    stamped.files(Operation::Stamped { lease: id, request }, seated, verified)?;
                let resource = ResourceLink { link: stamped.clone(), id: resource, user, unlocked, terminal: None, shell: None };
                let file = match size {
                    Some(size) => StampedFile::Download(Box::new(Source { resource, size })),
                    None => StampedFile::Upload(Box::new(resource)),
                };
                Ok((path(&name), file))
            }),
            send_guard: Some(allowed),
            _lease: Some(lease),
        })
    }

    fn browser_request<T: DeserializeOwned>(&self, operation: Operation, timeout: Option<Duration>) -> Result<T, Error> {
        self.browser_request_as(operation, timeout, None)
    }

    fn browser_request_as<T: DeserializeOwned>(&self, operation: Operation, timeout: Option<Duration>, verified: Option<u64>) -> Result<T, Error> {
        let answer = self.request(operation_for(operation, verified), timeout).map_err(|err| match err {
            RecvTimeoutError::Timeout => Error::Unconfirmed,
            RecvTimeoutError::Disconnected => Error::Cancelled,
        })?;
        serde_json::from_value(answer.map_err(|_| Error::Cancelled)?).map_err(|_| Error::Cancelled)
    }

    fn files<T: DeserializeOwned>(&self, operation: Operation, seated: &dyn Fn() -> bool, verified: Option<u64>) -> Result<T, Error> {
        if !seated() { return Err(Error::Cancelled); }
        self.browser_request_as(operation, None, verified)?
    }
}

fn operation_for(operation: Operation, verified: Option<u64>) -> RequestOp {
    match verified {
        Some(workspace_user) => RequestOp::Unlocked { workspace_user, operation },
        None => RequestOp::Browser(operation),
    }
}

#[derive(Serialize, Deserialize)]
struct PtyOpened {
    terminal: Option<u64>,
    id: u64,
    launch_directory: Vec<u16>,
    shell: Option<ShellChoice>,
}

#[derive(Serialize, Deserialize)]
struct Snapshot {
    epoch: String,
    last_id: u64,
    shells: Vec<(Record, crate::terminal_send::Token, PtyOpened)>,
}

struct ResourceLink {
    terminal: Option<u64>,
    link: Arc<Link>,
    id: u64,
    user: u64,
    unlocked: bool,
    shell: Option<ShellChoice>,
}

impl ResourceLink {
    fn files<T: DeserializeOwned>(&self, step: Step, seated: &dyn Fn() -> bool) -> Result<T, Error> {
        self.link.files(Operation::Step { resource: self.id, step }, seated, self.unlocked.then_some(self.user))
    }

    fn pty<T: DeserializeOwned>(&self, step: Step) -> io::Result<T> {
        self.link.pty_step(self.id, step, None, self.unlocked.then_some(self.user))
    }
}

impl Link {
    fn pty_step<T: DeserializeOwned>(
        &self, resource: u64, step: Step, timeout: Option<Duration>, verified: Option<u64>,
    ) -> io::Result<T> {
        let result: Result<T, PtyError> = self.browser_request_as(Operation::Step { resource, step }, timeout, verified)
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        result.map_err(io::Error::from)
    }
}

impl Drop for ResourceLink {
    fn drop(&mut self) {
        self.link.terminals.lock().unwrap().remove(&self.id);
        let _ = self.link.send(RequestOp::Browser(Operation::Close { resource: self.id }), None);
    }
}

impl Upload for ResourceLink {
    fn set_workspace_unlock(&mut self, unlocked: bool) { self.unlocked = unlocked; }

    fn conflict(&mut self, seated: &dyn Fn() -> bool) -> Result<Option<Conflict>, Error> {
        self.files(Step::Conflict, seated)
    }

    fn accept_conflict(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        self.files(Step::AcceptConflict, seated)
    }

    fn prepare(&mut self, seated: &dyn Fn() -> bool) -> Result<u64, Error> {
        self.files(Step::Prepare, seated)
    }

    fn write(&mut self, bytes: &[u8], seated: &dyn Fn() -> bool) -> Result<(), Error> {
        self.files(Step::Write(STANDARD.encode(bytes)), seated)
    }

    fn verify(&mut self, digest: &str, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        self.files(Step::Verify(digest.into()), seated)
    }

    fn publish(&mut self) -> Result<bool, Error> {
        self.link.browser_request_as(Operation::Step { resource: self.id, step: Step::Publish }, Some(PUBLISH_REPLY_TIMEOUT), self.unlocked.then_some(self.user))?
    }
}

struct Source {
    resource: ResourceLink,
    size: u64,
}

impl Download for Source {
    fn set_workspace_unlock(&mut self, unlocked: bool) { self.resource.unlocked = unlocked; }

    fn size(&self) -> u64 { self.size }

    fn rewind(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        self.resource.files(Step::Rewind, seated)
    }

    fn read(&mut self, bytes: &mut [u8], seated: &dyn Fn() -> bool) -> Result<(), Error> {
        let data: String = self.resource.files(Step::Read(bytes.len()), seated)?;
        let count = STANDARD.decode_slice(&data, bytes).map_err(|_| Error::Io)?;
        if count == bytes.len() { Ok(()) } else { Err(Error::Io) }
    }

    fn finish(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        self.resource.files(Step::Finish, seated)
    }
}

impl Write for ResourceLink {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.pty(Step::PtyWrite(STANDARD.encode(&bytes[..bytes.len().min(FRAME)])))
    }

    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

impl Pty for ResourceLink {
    fn set_workspace_unlock(&mut self, unlocked: bool) { self.unlocked = unlocked; }

    fn shell_choice(&self) -> Option<&ShellChoice> { self.shell.as_ref() }
    fn program_source(&self) -> Option<ProgramSource> {
        let link = self.link.clone();
        let resource = self.id;
        let verified = self.unlocked.then_some(self.user);
        Some(ProgramSource::Windows(Box::new(move || {
            link.pty_step(resource, Step::PtyProcessIds, Some(PTY_PROCESS_REPLY_TIMEOUT), verified)
        })))
    }
    fn listen(&mut self, events: PtyEvents) -> io::Result<()> {
        self.link.terminals.lock().unwrap().insert(self.id, events);
        self.link.browser_request::<Result<(), PtyError>>(Operation::ListenPty { resource: self.id }, None)
            .map_err(|_| io::ErrorKind::BrokenPipe)?.map_err(io::Error::from)
    }

    fn consumed(&mut self) {
        let _ = self.link.send(RequestOp::Browser(Operation::PtyConsumed { resource: self.id }), None);
    }
    fn resize(&mut self, rows: u16, cols: u16) -> io::Result<()> { self.pty(Step::Resize(rows, cols)) }
    fn redraw(&mut self, rows: u16, cols: u16) -> io::Result<()> { self.pty(Step::Redraw(rows, cols)) }
    fn terminate(&mut self) -> io::Result<bool> { self.pty(Step::Terminate) }
    fn metadata(&self, record: Record) -> crate::session::terminal::runtime::Save {
        let (link, id, user) = (self.link.clone(), self.id, self.user);
        Box::new(move |unlocked| {
            link.pty_step(id, Step::Remember(record), Some(PUBLISH_REPLY_TIMEOUT), unlocked.then_some(user))
        })
    }
    fn runtime_id(&self) -> Option<u64> { self.terminal }
}

enum Resource {
    Lease(crate::workspace::FileManager),
    Upload(Box<dyn Upload>),
    Download(Box<dyn Download>),
    Pty(Box<dyn Pty>),
}

struct OpenResource {
    resource: Arc<Mutex<Resource>>,
    output: Option<Arc<OutputCredit>>,
    manager_open: Option<Arc<AtomicBool>>,
    _used: WorkspaceUse,
}

impl Drop for OpenResource {
    fn drop(&mut self) {
        if let Some(output) = &self.output { output.close(); }
        if let Some(open) = &self.manager_open { open.store(false, Ordering::Release); }
    }
}

struct OutputCredit {
    remaining: Mutex<Option<usize>>,
    space: Condvar,
}

impl OutputCredit {
    fn take(&self) -> bool {
        let mut remaining = self.space.wait_while(self.remaining.lock().unwrap(), |n| *n == Some(0)).unwrap();
        if let Some(n) = remaining.as_mut() { *n -= 1; true } else { false }
    }

    fn consumed(&self) {
        if let Some(n) = self.remaining.lock().unwrap().as_mut() {
            *n = (*n + 1).min(OUTPUT_FRAMES);
            self.space.notify_one();
        }
    }

    fn close(&self) {
        *self.remaining.lock().unwrap() = None;
        self.space.notify_one();
    }
}

pub(super) struct Worker {
    pub(super) runtime: Option<Arc<Runtime>>,
    browser: Browser,
    next: AtomicU64,
    alive: AtomicBool,
    resources: Mutex<HashMap<u64, OpenResource>>,
    manager_checks: Mutex<HashMap<u64, mpsc::Sender<bool>>>,
    activity: Arc<WorkspaceActivity>,
    announce: Arc<dyn Fn(WorkspaceState) + Send + Sync>,
}

impl Worker {
    pub fn new(browser: Browser, activity: Arc<WorkspaceActivity>, announce: Arc<dyn Fn(WorkspaceState) + Send + Sync>) -> Self {
        Self {
            browser, runtime: None, next: AtomicU64::new(0),
            alive: AtomicBool::new(true), resources: Mutex::default(), manager_checks: Mutex::default(), activity, announce,
        }
    }

    pub fn disconnect(&self) {
        self.alive.store(false, Ordering::Release);
        self.manager_checks.lock().unwrap().clear();
        self.resources.lock().unwrap().clear();
    }

    fn insert(&self, resource: Resource) -> Result<u64, Error> {
        let mut resources = self.resources.lock().unwrap();
        if !self.alive.load(Ordering::Acquire) { return Err(Error::Cancelled); }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let output = matches!(resource, Resource::Pty(_)).then(|| Arc::new(OutputCredit {
            remaining: Mutex::new(Some(OUTPUT_FRAMES)), space: Condvar::new(),
        }));
        let manager_open = matches!(resource, Resource::Lease(_)).then(|| Arc::new(AtomicBool::new(true)));
        resources.insert(id, OpenResource { resource: Arc::new(Mutex::new(resource)), output, manager_open, _used: self.activity.begin() });
        Ok(id)
    }

    pub(super) fn cancel_manager(&self, lease: u64) {
        if let Some(open) = self.resources.lock().unwrap().get(&lease).and_then(|resource| resource.manager_open.as_ref()) {
            open.store(false, Ordering::Release);
        }
    }

    pub(super) fn manager_permission(&self, check: u64, allowed: bool) {
        if let Some(reply) = self.manager_checks.lock().unwrap().remove(&check) {
            let _ = reply.send(allowed);
        }
    }

    fn check_manager(&self, request: u64, pipe: &Pipe) -> bool {
        // Check the network-side lease at the point of use, even if the close request
        // has yet to reach this worker or the Windows workspace itself is still ready.
        let check = self.next.fetch_add(1, Ordering::Relaxed);
        let (reply, result) = mpsc::channel();
        {
            let mut pending = self.manager_checks.lock().unwrap();
            if !self.alive.load(Ordering::Acquire) { return false; }
            pending.insert(check, reply);
        }
        if pipe.send_json(&Reply::CheckManager { request, check }).is_ok() {
            if let Ok(allowed) = result.recv_timeout(PUBLISH_REPLY_TIMEOUT) { return allowed; }
        }
        self.manager_checks.lock().unwrap().remove(&check);
        false
    }

    pub(super) fn consumed(&self, id: u64) {
        if let Some(output) = self.resources.lock().unwrap().get(&id).and_then(|open| open.output.as_ref()) {
            output.consumed();
        }
    }

    fn listen(&self, id: u64, pipe: &Arc<Pipe>) -> Answer {
        let (resource, output) = self.resources.lock().unwrap().get(&id)
            .and_then(|open| Some((open.resource.clone(), open.output.clone()?))).ok_or_else(invalid)?;
        let mut resource = resource.lock().unwrap();
        let Resource::Pty(pty) = &mut *resource else { return Err(invalid()); };
        let writable = pipe.clone();
        let pipe = pipe.clone();
        let access = self.browser.state.clone();
        let announce = self.announce.clone();
        value(pty.listen(PtyEvents {
            output: Box::new(move |event| {
                if !output.take() { return false; }
                let event = match event {
                    PtyEvent::Bytes(bytes, directory) => {
                        // A kept terminal may drain while locked. Publish any live refusal
                        // before delivering bytes that could be queued to an attachment.
                        let current = access();
                        if current.refusal(false).is_some() { announce(current); }
                        Notice::Output { bytes: STANDARD.encode(bytes), directory }
                    }
                    PtyEvent::History(bytes, directory, end, wall) => Notice::History { bytes: STANDARD.encode(bytes), directory, end, wall },
                    PtyEvent::Exit(code) => Notice::Exit(code),
                    PtyEvent::Error(error) => Notice::Error(error.into()),
                };
                pipe.send_json(&Reply::Pty { resource: id, event }).is_ok()
            }),
            writable: Arc::new(move || {
                let _ = writable.send_json(&Reply::Pty { resource: id, event: Notice::Writable });
            }),
        }).map_err(PtyError::from))
    }

    pub fn call(&self, id: u64, op: Operation, pipe: &Arc<Pipe>) -> Answer {
        self.call_with_unlock(id, op, pipe, None)
    }

    pub fn call_with_unlock(&self, id: u64, op: Operation, pipe: &Arc<Pipe>, verified: Option<u64>) -> Answer {
        if let Operation::ListenPty { resource } = op { return self.listen(resource, pipe); }
        let user = (self.browser.state)().user;
        if verified.is_some() && verified != user { return Err(invalid()); }
        let unlocked = verified.is_some();
        let allowed = || {
            let current = (self.browser.state)();
            self.alive.load(Ordering::Acquire) && user == current.user && current.refusal_with_unlock(false, unlocked).is_none()
        };
        if let Operation::Step { resource, step } = op {
            let resource = self.resources.lock().unwrap().get(&resource)
                .map(|open| open.resource.clone()).ok_or_else(invalid)?;
            // A program sample skips a terminal whose write is blocked rather than wait behind it,
            // and leaves the PTY's write authorization as it is.
            if matches!(step, Step::PtyProcessIds) {
                let Ok(mut resource) = resource.try_lock() else { return value(Err::<Vec<u32>, _>(PtyError::Wait)); };
                return resource.step(step, &allowed);
            }
            let mut resource = resource.lock().unwrap();
            // Metadata uses the editing lease, never change the attached writer's grant.
            if let Step::Remember(record) = step {
                let Resource::Pty(pty) = &*resource else { return Err(invalid()) };
                if !allowed() { return value(Err::<(), _>(PtyError::Denied)); }
                return value(pty.metadata(record)(unlocked).map_err(PtyError::from));
            }
            if let Resource::Pty(pty) = &mut *resource { pty.set_workspace_unlock(unlocked); }
            return resource.step(step, &allowed);
        }
        if let Operation::Close { resource } = op {
            let old = self.resources.lock().unwrap().remove(&resource);
            drop(old);
            return value(());
        }
        let lease = match &op {
            Operation::Manager { lease, .. } | Operation::CloseManager { lease } | Operation::ContentRead { lease, .. } | Operation::ContentWork { lease, .. } | Operation::Stamped { lease, .. } => Some(*lease),
            _ => None,
        };
        if let Some(lease) = lease {
            let (resource, manager_open) = self.resources.lock().unwrap().get(&lease)
                .and_then(|open| Some((open.resource.clone(), open.manager_open.clone()?))).ok_or_else(invalid)?;
            let Resource::Lease(manager) = &mut *resource.lock().unwrap() else { return Err(invalid()); };
            let seated = || allowed() && self.resources.lock().unwrap().contains_key(&lease);
            return match op {
                Operation::Manager { request, .. } => value(manager.call(request, &|| {
                    seated() && manager_open.load(Ordering::Acquire) && self.check_manager(id, pipe)
                        && manager_open.load(Ordering::Acquire) && seated()
                })),
                Operation::CloseManager { .. } => {
                    manager.close();
                    value(())
                }
                Operation::ContentWork { request, .. } => value(manager.content(request, &seated)),
                Operation::Stamped { request, .. } => value(manager.stamped(request, &seated)
                    .and_then(|(name, file)| {
                        let (resource, size) = match file {
                            StampedFile::Upload(file) => (Resource::Upload(file), None),
                            StampedFile::Download(file) => {
                                let size = file.size();
                                (Resource::Download(file), Some(size))
                            }
                        };
                        self.insert(resource).map(|id| (wide(&name), id, size))
                    })),

                Operation::ContentRead { handle, offset, length, .. } => {
                    value(manager.read(&handle, offset, length, &seated).map(|bytes| STANDARD.encode(bytes)))
                }
                _ => unreachable!(),
            };
        }
        match op {
            Operation::OpenLease => {
                user.and_then(|user| (self.browser.bind)(user, unlocked)).ok_or_else(invalid)?;
                value(if allowed() { self.insert(Resource::Lease(crate::workspace::FileManager::default())) } else { Err(Error::Cancelled) })
            }
            Operation::Recover => {
                let runtime = self.runtime.as_ref().filter(|_| allowed() && user.is_some()).ok_or_else(invalid)?;
                let recovered = runtime.recover();
                let shells = recovered.shells.into_iter().map(|(record, token, opened)| {
                    let shell = opened.pty.shell_choice().cloned();
                    let id = self.insert(Resource::Pty(opened.pty)).map_err(|_| invalid())?;
                    let terminal = Some(record.id);
                    Ok((record, token, PtyOpened { id, terminal, shell, launch_directory: wide(&opened.directory) }))
                }).collect::<Result<_, WorkError>>()?;
                value(Snapshot { epoch: recovered.epoch, last_id: recovered.last_id, shells })
            }
            Operation::OpenPty(mut request) => value((|| {
                let ptys = user.filter(|_| allowed()).and_then(|user| (self.browser.ptys)(user, unlocked)).ok_or(PtyError::Denied)?;
                request.unlocked = unlocked;
                let token = request.token;
                let open = || (ptys.open)(request);
                let OpenedPty { pty, directory } = match &self.runtime {
                    Some(runtime) => runtime.open(token, open),
                    None => open(),
                }.map_err(PtyError::from)?;
                if !allowed() { return Err(PtyError::Denied); }
                let launch_directory = wide(&directory);
                let shell = pty.shell_choice().cloned();
                let terminal = pty.runtime_id();
                self.insert(Resource::Pty(pty)).map(|id| PtyOpened { id, terminal, launch_directory, shell }).map_err(|_| PtyError::Io)
            })()),
            Operation::ShellSettings { preferred } => value((|| {
                let ptys = user.filter(|_| allowed()).and_then(|user| (self.browser.ptys)(user, unlocked)).ok_or(PtyError::Denied)?;
                let snapshot = (ptys.shells)(preferred).map_err(PtyError::from)?;
                if !allowed() { return Err(PtyError::Denied); }
                Ok(snapshot)
            })()),
            Operation::CheckShell { id } => value((|| {
                let ptys = user.filter(|_| allowed()).and_then(|user| (self.browser.ptys)(user, unlocked)).ok_or(PtyError::Denied)?;
                (ptys.check_shell)(id).map_err(PtyError::from)?;
                if !allowed() { return Err(PtyError::Denied); }
                Ok(())
            })()),
            Operation::CheckTerminalDirectory { directory } => value((|| {
                let ptys = user.filter(|_| allowed()).and_then(|user| (self.browser.ptys)(user, unlocked)).ok_or(PtyError::Denied)?;
                (ptys.check_directory)(path(&directory)).map_err(PtyError::from)
            })()),
            Operation::OpenTerminalUrl { url } => {
                let browser = user.and_then(|user| (self.browser.bind)(user, unlocked)).ok_or_else(invalid)?;
                value((browser.open_url)(url, &allowed))
            }
            Operation::Step { .. } | Operation::Close { .. } | Operation::ListenPty { .. } | Operation::PtyConsumed { .. } |
            Operation::Manager { .. } | Operation::CloseManager { .. } | Operation::ManagerPermission { .. } | Operation::ContentRead { .. } | Operation::ContentWork { .. } | Operation::Stamped { .. } => unreachable!(),
        }
    }
}

fn invalid() -> WorkError {
    WorkError::new(Code::Denied, "browser workspace unavailable", "")
}

impl Resource {
    fn step(&mut self, step: Step, allowed: &dyn Fn() -> bool) -> Answer {
        match (self, step) {
            (Self::Pty(pty), step) => {
                if !allowed() {
                    return match step {
                        Step::Resize(..) | Step::Redraw(..) => value(Ok::<(), PtyError>(())),
                        Step::Terminate => value(Err::<bool, _>(PtyError::Denied)),
                        Step::PtyProcessIds => value(Err::<Vec<u32>, _>(PtyError::Denied)),
                        Step::PtyWrite(_) => value(Err::<usize, _>(PtyError::Wait)),
                        _ => Err(invalid()),
                    };
                }
                match step {
                    Step::Resize(rows, cols) => value(pty.resize(rows, cols).map_err(PtyError::from)),
                    Step::Redraw(rows, cols) => value(pty.redraw(rows, cols).map_err(PtyError::from)),
                    Step::Terminate => value(pty.terminate().map_err(PtyError::from)),
                    Step::PtyProcessIds => {
                        let result = pty.program_source().unwrap_or(ProgramSource::Empty).process_ids();
                        value(result.map_err(PtyError::from))
                    }
                    Step::PtyWrite(text) => {
                        let bytes = STANDARD.decode(text).map_err(|_| invalid())?;
                        if bytes.len() > FRAME { return Err(invalid()); }
                        value(pty.write(&bytes).map_err(PtyError::from))
                    }
                    _ => Err(invalid()),
                }
            }
            (Self::Upload(file), Step::Conflict) => value(file.conflict(allowed)),
            (Self::Upload(file), Step::AcceptConflict) => value(file.accept_conflict(allowed)),
            (Self::Upload(file), Step::Prepare) => value(file.prepare(allowed)),
            (Self::Upload(file), Step::Write(text)) => {
                let bytes = STANDARD.decode(text).map_err(|_| invalid())?;
                if bytes.len() > CHUNK { return Err(invalid()); }
                value(file.write(&bytes, allowed))
            }
            (Self::Upload(file), Step::Verify(digest)) => value(file.verify(&digest, allowed)),
            (Self::Upload(file), Step::Publish) => value(if allowed() { file.publish() } else { Err(Error::Cancelled) }),
            (Self::Download(file), Step::Rewind) => value(file.rewind(allowed)),
            (Self::Download(file), Step::Read(len)) if len <= CHUNK => {
                let mut bytes = vec![0; len];
                value(file.read(&mut bytes, allowed).map(|()| STANDARD.encode(bytes)))
            }
            (Self::Download(file), Step::Finish) => value(file.finish(allowed)),
            _ => Err(invalid()),
        }
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::ipc;
    use crate::wake::Waker;
    use std::fs;

    fn worker_pipe(label: &str) -> (Arc<Pipe>, Arc<Pipe>) {
        let name = format!(r"\\.\pipe\deskway-test-{label}-{}", std::process::id());
        let server = Arc::new(Pipe::create(&name, &format!("D:P(A;;GA;;;{})", ipc::own_sid().unwrap())).unwrap());
        let opened = std::thread::spawn(move || Pipe::connect(&name).unwrap());
        server.accept().unwrap();
        (server, Arc::new(opened.join().unwrap()))
    }

    #[test]
    fn ten_terminals_survive_three_network_replacements() {
        use crate::platform::pty::test_events;
        use crate::session::terminal::groups::Assignment;

        let runtime = Arc::new(Runtime::new());
        for round in 0..=3 {
            let (server, client) = worker_pipe("runtime");
            let signed_in = WorkspaceState { user: Some(12345), locked: round % 2 == 1 };
            let browser = crate::workspace::local_browser(
                BrowserPtys::testing(|_, _| Ok(Box::new(EchoPty(Arc::default())))),
                Arc::new(move || signed_in),
            );
            let mut worker = Worker::new(browser, Arc::default(), Arc::new(|_| {}));
            worker.runtime = Some(runtime.clone());
            client.send_json(&Reply::Workspace(signed_in)).unwrap();
            let served = std::thread::spawn(move || super::super::serve_requests(
                client, Arc::new(crate::workspace::Local::default()), Some(Arc::new(worker)), None,
            ));
            let (updates, notices) = Waker::default().channel();
            let remote = Arc::new(Remote::user(updates));
            let (owner_pipe, owner_client) = worker_pipe("runtime-owner");
            let (changes, changed) = Waker::default().channel();
            let owner = Arc::new(Remote::user(changes));
            let browser = owner.browser_with_terminals(remote.clone());
            let pipe = owner_pipe.clone();
            let owner_thread = std::thread::spawn(move || owner.attach(pipe));
            let pipe = server.clone();
            let attached = std::thread::spawn(move || remote.attach(pipe));
            let wait = Duration::from_secs(5);
            notices.recv_timeout(wait).unwrap();
            // Equal generations on independent links do not imply the same Windows sign-in.
            owner_client.send_json(&Reply::Workspace(WorkspaceState::READY)).unwrap();
            changed.recv_timeout(wait).unwrap();
            assert!((browser.ptys)(0, true).is_none());
            owner_client.send_json(&Reply::Workspace(signed_in)).unwrap();
            changed.recv_timeout(wait).unwrap();
            assert!((browser.ptys)(0, true).is_none(), "the previous generation is stale");
            let unlocked = signed_in.locked;
            if unlocked { assert!((browser.ptys)(1, false).is_none()); }
            let ptys = (browser.ptys)(1, unlocked).unwrap();
            let snapshot = (browser.recover.unwrap())(1, unlocked).unwrap();
            assert_eq!(snapshot.epoch, runtime.epoch);
            assert_eq!(snapshot.shells.len(), if round == 0 { 0 } else { 10 });
            let mut recovered = snapshot.shells.into_iter();
            let mut active = Vec::new();
            for id in 1..=10 {
                let token = [id as u8; 16];
                let name = Some(format!("shell-{id}"));
                let mut pty = if round == 0 {
                    let pty = (ptys.open)(PtyRequest { preferred: None, start: None, rows: 24, cols: 80, unlocked: false, token }).unwrap().pty;
                    assert_eq!(pty.runtime_id(), Some(id));
                    pty.metadata(Record { read: Default::default(), id, number: id, name, device: None, since: 10, joined: id, assignment: Assignment::Inherit, holder_rev: 1 })(false).unwrap();
                    pty
                } else {
                    let (record, saved, opened) = recovered.next().unwrap();
                    assert_eq!((record.id, record.name, saved), (id, name, token));
                    opened.pty
                };
                let (events, rx) = test_events();
                pty.listen(events).unwrap();
                if round > 0 {
                    let PtyEvent::History(bytes, ..) = rx.recv_timeout(wait).unwrap() else { panic!("missing replay") };
                    assert_eq!(bytes, vec![b'0' + id as u8; round]);
                    pty.consumed();
                }
                let input = [b'0' + id as u8];
                pty.write_all(&input).unwrap();
                let PtyEvent::Bytes(bytes, _) = rx.recv_timeout(wait).unwrap() else { panic!("missing live output") };
                assert_eq!(bytes, input);
                pty.consumed();
                active.push((pty, rx));
            }
            server.disconnect();
            owner_pipe.disconnect();
            assert!(owner_thread.join().unwrap().is_err());
            assert!(attached.join().unwrap().is_err());
            assert!(served.join().unwrap().is_err());
        }
    }

    #[test]
    fn browser_requests_keep_resources_on_the_worker_and_enforce_its_lock() {
        let (server, client) = worker_pipe("browser-ws");
        // The worker knows the Windows sign-in, while the first network generation is zero.
        let signed_in = WorkspaceState { user: Some(12345), locked: false };
        let state = Arc::new(Mutex::new(signed_in));
        let current = state.clone();
        let echoed = Arc::new(Mutex::new(None));
        let echo = echoed.clone();
        let browser = crate::workspace::local_browser(
            BrowserPtys::testing(move |_, _| Ok(Box::new(EchoPty(echo.clone())))),
            Arc::new(move || *current.lock().unwrap()),
        );
        client.send_json(&super::super::Reply::Workspace(signed_in)).unwrap();
        let activity = Arc::new(WorkspaceActivity::default());
        let (used, usage) = std::sync::mpsc::channel();
        assert!(!activity.watch(move |active| { let _ = used.send(active); }));
        let announce = client.clone();
        let worker = Arc::new(Worker::new(browser, activity, Arc::new(move |state| {
            announce.send_json(&Reply::Workspace(state)).unwrap();
        })));
        let served = {
            let pipe = client.clone();
            let worker = worker.clone();
            std::thread::spawn(move || super::super::serve_requests(
                pipe, Arc::new(crate::workspace::Local::default()),
                // Observe resource activity on its own, without counting the requests.
                Some(worker), None,
            ))
        };
        let (updates, notices) = Waker::default().channel();
        let remote = Arc::new(Remote::user(updates));
        let attached = {
            let remote = remote.clone();
            let pipe = server.clone();
            std::thread::spawn(move || remote.attach(pipe))
        };
        notices.recv_timeout(Duration::from_secs(5)).unwrap();
        let browser = remote.browser();
        assert!((browser.bind)(1, false).is_none());
        let user = (browser.bind)(0, false).unwrap();
        assert!(usage.recv_timeout(Duration::from_secs(5)).unwrap());
        assert!(matches!(*worker.resources.lock().unwrap()[&0].resource.lock().unwrap(), Resource::Lease(_)));
        drop(user);
        assert!(!usage.recv_timeout(Duration::from_secs(5)).unwrap());
        assert!(worker.resources.lock().unwrap().is_empty());
        assert!((browser.bind)(0, true).is_some(), "locked access can be enabled on an unlocked desktop");
        let user = (browser.bind)(0, false).unwrap();
        let opened = ((browser.ptys)(0, false).unwrap().open)(PtyRequest { preferred: None, start: None, rows: 24, cols: 80, unlocked: false, token: [0; 16] }).unwrap();
        assert_eq!(opened.directory, std::env::current_dir().unwrap());
        let mut pty = opened.pty;
        let pty_processes = |pty: &dyn Pty| pty.program_source().unwrap().process_ids();
        assert_eq!(pty_processes(&*pty).unwrap(), [42]);
        let opened = worker.resources.lock().unwrap().values()
            .find(|open| matches!(*open.resource.lock().unwrap(), Resource::Pty(_))).unwrap().resource.clone();
        let writing = opened.lock().unwrap();
        assert_eq!(pty_processes(&*pty).unwrap_err().kind(), io::ErrorKind::WouldBlock, "a blocked write skips the sample");
        drop(writing);
        let (listener, events) = crate::platform::pty::test_events();
        pty.listen(listener).unwrap();
        assert_eq!(pty.write(b"pty bytes").unwrap(), 9);
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)).unwrap(), PtyEvent::Bytes(bytes, None) if bytes == b"pty bytes"));
        pty.consumed();
        let send = user.send_guard.as_ref().unwrap();
        assert!(send());

        let dir = std::env::temp_dir().join(format!("deskway-test-ipc-{}", wire::crypto::hex(&wire::crypto::random::<8>())));
        fs::create_dir(&dir).unwrap();
        let path = dir.canonicalize().unwrap().join("example.txt");
        let chunks = [vec![1; CHUNK], vec![2; CHUNK], vec![3; 3]];
        let length = chunks.iter().map(Vec::len).sum::<usize>();
        let text = path.parent().unwrap().to_str().unwrap().to_owned();
        let manager::Reply::Directory { dir: folder, .. } =
            (user.manage)(manager::Request::ResolveDir { r: 1, text: Some(text), dir: None }, &|| true) else {
            panic!("the user worker should resolve the folder");
        };
        let upload = |size: usize| {
            let request = StampedRequest::Upload { path: folder.path.clone(), stamp: folder.stamp.clone(), name: "example.txt".into(), size: size as u64 };
            let Ok((_, StampedFile::Upload(file))) = (user.transfers)(request, &|| true) else { panic!("expected an upload") };
            file
        };
        let codec = base64::engine::general_purpose::URL_SAFE_NO_PAD;
        let listed = |user: &BrowserUser| {
            let manager::Reply::Listing { dir: Some(dir), rows, .. } = (user.manage)(manager::Request::List {
                r: 1, path: Some(folder.path.clone()), sort: manager::FileSort {
                    by: manager::SortBy::Name, direction: manager::SortDirection::Asc,
                }, hidden: false, folders_only: false, cursor: None,
            }, &|| true) else { panic!("the worker should return its indexed listing"); };
            let row = rows.into_iter().find(|row| row.entry.name == codec.encode("example.txt")).unwrap();
            manager::FileRef { dir, entry: row.entry.name, stamp: row.stamp }
        };
        let mut output = upload(length);
        assert_eq!(output.prepare(&|| true), Ok(0));
        output.write(&chunks[0], &|| true).unwrap();
        state.lock().unwrap().locked = true;
        assert_eq!((browser.state)(), WorkspaceState::READY, "the network side has not received the lock");
        assert!((echoed.lock().unwrap().as_mut().unwrap().output)(PtyEvent::Bytes(b"background".to_vec(), Some(r"C:\Work".into()))));
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)).unwrap(), PtyEvent::Bytes(bytes, Some(directory)) if bytes == b"background" && directory == r"C:\Work"));
        pty.consumed();
        assert!((browser.state)().locked, "the lock notice comes before the kept output");
        assert!(!send(), "a queued network packet loses permission when the lock arrives");
        assert_eq!(pty_processes(&*pty).unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(output.write(&chunks[1], &|| true), Err(Error::Cancelled));
        assert_eq!(pty.write(b"unavailable").unwrap_err().kind(), io::ErrorKind::WouldBlock);
        assert!((browser.bind)(0, false).is_none());
        assert!((browser.bind)(1, true).is_none(), "the verified sign-in must still match");
        let verified = (browser.bind)(0, true).unwrap();
        let access = verified.send_guard.as_ref().unwrap();
        assert!(access());
        assert!(matches!((verified.manage)(manager::Request::Places { r: 2 }, &|| true), manager::Reply::Places { .. }));
        pty.set_workspace_unlock(true);
        assert_eq!(pty_processes(&*pty).unwrap(), [42]);
        assert_eq!(pty.write(b"verified").unwrap(), 8);
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)).unwrap(), PtyEvent::Bytes(bytes, _) if bytes == b"verified"));
        pty.consumed();
        pty.set_workspace_unlock(false);
        assert_eq!(pty.write(b"unavailable").unwrap_err().kind(), io::ErrorKind::WouldBlock);
        state.lock().unwrap().locked = false;
        client.send_json(&Reply::Workspace(signed_in)).unwrap();
        notices.recv_timeout(Duration::from_secs(5)).unwrap(); // lock before background output
        notices.recv_timeout(Duration::from_secs(5)).unwrap(); // lock before verified output
        notices.recv_timeout(Duration::from_secs(5)).unwrap(); // unlock
        assert!(!send(), "unlock cannot revive packets from the ended session");
        assert!(!access(), "unlock withdraws access bound during the lock");
        drop(verified);
        assert!((browser.bind)(0, false).unwrap().send_guard.unwrap()());
        assert_eq!(output.prepare(&|| true), Ok(CHUNK as u64));
        for bytes in &chunks[1..] {
            output.write(bytes, &|| true).unwrap();
        }
        output.verify(&wire::crypto::hex(&wire::crypto::sha256(&chunks.concat())), &|| true).unwrap();
        assert_eq!(output.publish(), Ok(false));
        drop(output);
        let reader = (browser.bind)(0, false).unwrap();
        let entry = listed(&reader);
        let request = StampedRequest::Download { path: entry.dir.path, stamp: entry.stamp, entry: entry.entry };
        let Ok((_, StampedFile::Download(mut input))) = (reader.transfers)(request, &|| true) else { panic!("expected a download") };
        assert_eq!(input.size(), length as u64);
        for expected in chunks {
            let mut bytes = vec![0; expected.len()];
            input.read(&mut bytes, &|| true).unwrap();
            assert_eq!(bytes, expected);
        }
        input.finish(&|| true).unwrap();
        drop(input);
        let bytes = b"replacement";
        let mut replacement = upload(bytes.len());
        assert_eq!(replacement.conflict(&|| true).unwrap().unwrap().size, length as u64);
        replacement.accept_conflict(&|| true).unwrap();
        assert_eq!(replacement.prepare(&|| true), Ok(0));
        replacement.write(bytes, &|| true).unwrap();
        replacement.verify(&wire::crypto::hex(&wire::crypto::sha256(bytes)), &|| true).unwrap();
        assert_eq!(replacement.publish(), Ok(true));
        assert_eq!(fs::read(&path).unwrap(), bytes);
        drop(replacement);
        let lease = (browser.bind)(0, false).unwrap();
        let lease_id = worker.next.load(Ordering::Relaxed) - 1;
        let manager_open = worker.resources.lock().unwrap()[&lease_id].manager_open.clone().unwrap();
        let other = (browser.bind)(0, false).unwrap();
        let entry = listed(&lease);
        let open = manager::Request::ContentOpen { r: 2, entry: entry.clone(), purpose: manager::ContentPurpose::Preview };
        assert!(matches!((user.manage)(open.clone(), &|| true), manager::Reply::Error { why: manager::Error::Denied, .. }));
        assert!(matches!((other.manage)(open.clone(), &|| true), manager::Reply::Error { why: manager::Error::Stale, .. }));
        let manager::Reply::Content { handle, .. } = (lease.manage)(open, &|| true) else {
            panic!("the listing lease should be able to open content");
        };
        assert_eq!((lease.read_content)(&handle, 2, 5, &|| true).unwrap(), b"place");
        assert_eq!((other.read_content)(&handle, 0, 1, &|| true), Err(manager::Error::Stale));
        assert_delete_cancelled(&lease, entry.clone(), &path, None);
        assert_delete_cancelled(&lease, entry, &path, Some(&manager_open));
        assert_eq!((lease.read_content)(&handle, 0, 1, &|| true), Err(manager::Error::Stale));
        drop(other);
        drop(lease);
        server.disconnect();
        assert!(attached.join().unwrap().is_err());
        assert!(served.join().unwrap().is_err());
        assert!((browser.bind)(0, false).is_none());
        assert_eq!(pty.write(b"ended").unwrap_err().kind(), io::ErrorKind::BrokenPipe);
        fs::remove_dir_all(dir).unwrap();
    }

    fn assert_delete_cancelled(lease: &BrowserUser, entry: manager::FileRef, path: &Path, close: Option<&AtomicBool>) {
        let manager::Reply::JobStarted { job, .. } = (lease.manage)(manager::Request::JobStart {
            r: 3, op: manager::JobOp::Delete { entries: vec![entry], mode: manager::DeleteMode::Permanent },
        }, &|| true) else { panic!("the delete job should start"); };
        let (pinned, at_delete) = mpsc::channel();
        let (resume, resumed) = mpsc::channel();
        let checks = AtomicU64::new(0);
        let resumed = Mutex::new(resumed);
        let still_seated = Arc::new(AtomicBool::new(true));
        let guard = {
            let still_seated = still_seated.clone();
            move || {
                // Dispatch, manager request, job step, then the check on the pinned delete handle.
                if checks.fetch_add(1, Ordering::Relaxed) == 3 {
                    pinned.send(()).unwrap();
                    resumed.lock().unwrap().recv_timeout(Duration::from_secs(5)).unwrap();
                }
                still_seated.load(Ordering::Acquire)
            }
        };
        let manage = lease.manage.clone();
        let running = std::thread::spawn(move || manage(manager::Request::JobNext { r: 4, job }, &guard));
        at_delete.recv_timeout(Duration::from_secs(5)).unwrap();
        let closing = if let Some(open) = close {
            let close_manager = lease.close_manager.clone();
            let closing = std::thread::spawn(move || close_manager());
            let until = std::time::Instant::now() + Duration::from_secs(3);
            while open.load(Ordering::Acquire) {
                assert!(std::time::Instant::now() < until, "close must signal before taking the manager lock");
                std::thread::sleep(Duration::from_millis(1));
            }
            Some(closing)
        } else {
            still_seated.store(false, Ordering::Release);
            None
        };
        resume.send(()).unwrap();
        let reply = running.join().unwrap();
        if let Some(closing) = closing { closing.join().unwrap(); }
        assert!(matches!(reply,
            manager::Reply::Error { why: manager::Error::Denied, .. }
            | manager::Reply::JobUpdate { why: Some(manager::Error::Denied), .. }
        ), "{reply:?}");
        assert_eq!(fs::read(path).unwrap(), b"replacement");
    }

    struct EchoPty(Arc<Mutex<Option<PtyEvents>>>);

    impl Write for EchoPty {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if !(self.0.lock().unwrap().as_mut().unwrap().output)(PtyEvent::Bytes(bytes.to_vec(), None)) {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            Ok(bytes.len())
        }
        fn flush(&mut self) -> io::Result<()> { Ok(()) }
    }

    impl Pty for EchoPty {
        fn program_source(&self) -> Option<ProgramSource> {
            Some(ProgramSource::Windows(Box::new(|| Ok(vec![42]))))
        }

        fn listen(&mut self, events: PtyEvents) -> io::Result<()> {
            *self.0.lock().unwrap() = Some(events);
            Ok(())
        }
        fn resize(&mut self, _: u16, _: u16) -> io::Result<()> { Ok(()) }
        fn redraw(&mut self, rows: u16, cols: u16) -> io::Result<()> { self.resize(rows, cols) }
        fn terminate(&mut self) -> io::Result<bool> { Ok(true) }
    }
}
