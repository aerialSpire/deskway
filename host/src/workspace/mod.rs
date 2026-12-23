//! An AI client's workspace runs with the local user's rights. Requests use the tool names
//! and arguments from proto/tools.json. The Windows user worker carries the same requests
//! over its pipe; Linux and macOS run them in-process.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::auth::ClientIdentity;

pub mod apps;
pub mod elements;
mod desktop;
pub(crate) mod mobile;
mod files;
pub(crate) mod terminal_path;
mod local;
pub mod procs;
#[cfg(windows)]
pub mod remote;

pub use local::Local;
pub(crate) use files::new_partial_name;
pub use desktop::{DesktopOp, UiAction};
#[cfg(desktop_tools)]
pub use desktop::WindowAction;
pub use mobile::{MobileOp, NotificationAction};

/// How long `run` waits by default.
const WAIT_DEFAULT: u64 = 30_000;

fn wait_default() -> u64 {
    WAIT_DEFAULT
}

/// Bytes one read returns at most: a larger file is read in parts.
pub(crate) const READ_MOST: u64 = 256 << 10;

fn read_default() -> u64 {
    READ_MOST
}

fn cols_default() -> u16 {
    120
}

fn rows_default() -> u16 {
    30
}

/// One request.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Op {
    /// Starts `command` through the system's shell and waits for it, at most `wait_ms`.
    Run {
        command: String,
        starter: ClientIdentity,
        #[serde(default)]
        cwd: Option<String>,
        #[serde(default = "wait_default")]
        wait_ms: u64,
        /// As an administrator (`platform::start_program`).
        #[serde(default)]
        elevated: bool,
    },
    /// Starts `command` (a shell, when there is none) in a terminal of its own.
    ProcStart {
        starter: ClientIdentity,
        #[serde(default)]
        command: Option<String>,
        #[serde(default)]
        cwd: Option<String>,
        #[serde(default = "cols_default")]
        cols: u16,
        #[serde(default = "rows_default")]
        rows: u16,
        #[serde(default)]
        elevated: bool,
    },
    /// Types into a terminal's program: text, then keys by name.
    ProcWrite {
        id: u64,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        keys: Vec<String>,
    },
    /// What a program printed from `from` (bytes into its output) on, waiting at most
    /// `wait_ms` for some.
    ProcRead {
        id: u64,
        #[serde(default)]
        from: u64,
        #[serde(default)]
        wait_ms: u64,
    },
    ProcKill { id: u64 },
    ProcList,
    /// End every program in the workspace when remote access is disabled.
    StopAll,
    ClearAccount,
    /// Lock the person's session: Windows locks a session only for a process of that person on
    /// their desktop, which the user workspace is.
    LockScreen,
    FsList { path: String },
    FsStat { path: String },
    /// `length` bytes from `offset`; text when they are UTF-8, else base64.
    FsRead {
        path: String,
        #[serde(default)]
        offset: u64,
        #[serde(default = "read_default")]
        length: u64,
    },
    /// Text, or base64 bytes; appended, or replacing the file.
    FsWrite {
        path: String,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        base64: Option<String>,
        #[serde(default)]
        append: bool,
    },
    FsHash { path: String },
    FsMove { from: String, to: String },
    FsDelete {
        path: String,
        #[serde(default)]
        recursive: bool,
    },
}

/// What kind of failure: the code an AI client sees.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    NotFound,
    Denied,
    Exists,
    NotEmpty,
    InvalidArgs,
    Busy,
    NoUserSession,
    ElevationUnavailable,
    Io,
    Failed,
}

impl Code {
    pub fn as_str(self) -> &'static str {
        match self {
            Code::NotFound => "not_found",
            Code::Denied => "denied",
            Code::Exists => "exists",
            Code::NotEmpty => "not_empty",
            Code::InvalidArgs => "invalid_args",
            Code::Busy => "busy",
            Code::NoUserSession => "no_user_session",
            Code::ElevationUnavailable => "elevation_unavailable",
            Code::Io => "io",
            Code::Failed => "failed",
        }
    }
}

/// What an AI client is told when nobody is signed in at the computer: what happened, and what
/// to do next. AI-facing texts are English, whatever the computer's language.
pub const NO_USER_SESSION: (&str, &str) = ("nobody is signed in at this computer", "Sign in locally and, on Windows, open the Deskway panel.");

/// Why a request was not carried out: a code, what happened, and what to do next.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct WorkError {
    pub code: Code,
    pub message: String,
    pub next: String,
}

impl WorkError {
    pub fn new(code: Code, message: impl Into<String>, next: impl Into<String>) -> WorkError {
        WorkError { code, message: message.into(), next: next.into() }
    }
}

pub type Answer = Result<Value, WorkError>;

/// What a workspace answers for a kind of request it does not carry out. The tools behind them
/// are not offered there, so only a confused caller sees it.
pub(crate) fn unsupported() -> WorkError {
    WorkError::new(Code::Failed, "this device does not do that", "Call devices to see which tools it has.")
}

pub type ManageFiles = Arc<dyn Fn(wire::file_manager::Request, &dyn Fn() -> bool) -> wire::file_manager::Reply + Send + Sync>;
pub type ReadContent = Arc<dyn Fn(&str, u64, usize, &dyn Fn() -> bool) -> Result<Vec<u8>, wire::file_manager::Error> + Send + Sync>;

pub type WorkContent = Arc<dyn Fn(ContentWork, &dyn Fn() -> bool) -> Result<ContentResult, wire::file_manager::Error> + Send + Sync>;

#[derive(serde::Serialize, serde::Deserialize)]
pub enum ContentWork {
    ZipOpen(Vec<wire::file_manager::FileRef>),
    ZipRead { handle: String, offset: u64 },
    ZipClose(String),
    TextCheck { handle: String, base: String, overwrite: Option<String> },
    TextCommit { handle: String, revision: String, data: String },
}

#[derive(serde::Serialize, serde::Deserialize)]
pub enum ContentResult {
    Handle(String),
    Chunk(String),
    Closed,
    Current(String),
    Changed(String),
    Saved(String),
}

pub use file_transfer::{Conflict, Download, FileTransfers, StampedFile, StampedRequest, Upload};
mod file_transfer;

pub(crate) fn sweep_user_files(allowed: &dyn Fn() -> bool) {
    files::transfer::sweep_home(allowed);
    if let Ok((_, cache)) = files::image_cache::open(false, allowed) {
        files::image_cache::sweep(&cache, allowed);
    }
}
#[cfg(test)]
pub(crate) use files::transfer::upload as staged_upload;

pub(crate) fn local_browser(ptys: crate::platform::shells::BrowserPtys, state: Arc<BrowserState>) -> Browser {
    let terminal_access = state.clone();
    let ptys = Arc::new(move |id, unlocked| {
        let now = terminal_access();
        (now.user == Some(id) && now.refusal_with_unlock(false, unlocked).is_none()).then(|| ptys.clone())
    });
    let access = state.clone();
    Browser { state, ptys, #[cfg(windows)] recover: None, bind: Arc::new(move |id, unlocked| {
        let now = access();
        if now.user != Some(id) || now.refusal_with_unlock(false, unlocked).is_some() { return None; }
        let manager = Arc::new(std::sync::Mutex::new(FileManager::default()));
        let content = manager.clone();
        let work = manager.clone();
        let stamped = manager.clone();
        let close_manager = manager.clone();
        let transfers: FileTransfers = Arc::new(move |request, allowed| stamped.lock().unwrap().stamped(request, allowed));
        Some(BrowserUser {
            transfers,
            #[cfg(desktop_host)]
            open_url: Arc::new(|url, allowed| {
                terminal_url(&url).is_some_and(|url| allowed() && crate::platform::ui::open_browser(url.as_str()).is_ok())
            }),
            manage: Arc::new(move |request, allowed| manager.lock().unwrap().call(request, allowed)),
            close_manager: Arc::new(move || close_manager.lock().unwrap().close()),
            work_content: Arc::new(move |request, allowed| work.lock().unwrap().content(request, allowed)),
            read_content: Arc::new(move |handle, offset, length, allowed| content.lock().unwrap().read(handle, offset, length, allowed)),
            send_guard: None,
            #[cfg(windows)]
            _lease: None,
        })
    }) }
}

pub(crate) use files::manager::Manager as FileManager;

#[cfg(any(desktop_host, test))]
pub(crate) mod unlock;

pub type BrowserState = dyn Fn() -> crate::platform::WorkspaceState + Send + Sync;

#[derive(Clone)]
pub struct Browser {
    pub state: Arc<BrowserState>,
    pub(crate) ptys: crate::platform::shells::BindPtys,
    #[cfg(windows)]
    pub(crate) recover: Option<crate::session::terminal::runtime::Recover>,
    pub bind: Arc<dyn Fn(u64, bool) -> Option<BrowserUser> + Send + Sync>,
}

#[cfg(desktop_host)]
type OpenUrl = Arc<dyn Fn(String, &dyn Fn() -> bool) -> bool + Send + Sync>;

#[cfg(desktop_host)]
pub fn terminal_url(text: &str) -> Option<url::Url> {
    if text.len() > 4096 || text.chars().any(|ch| ch.is_control() || ch.is_whitespace()) { return None; }
    let (scheme, authority) = text.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") { return None; }
    let authority = authority.split(['/', '?', '#']).next()?;
    if authority.is_empty() || authority.contains(['@', '\\']) { return None; }
    let url = url::Url::parse(text).ok()?;
    (url.has_host() && url.username().is_empty() && url.password().is_none()).then_some(url)
}

#[derive(Clone)]
pub struct BrowserUser {
    pub manage: ManageFiles,
    pub close_manager: Arc<dyn Fn() + Send + Sync>,
    pub read_content: ReadContent,
    pub work_content: WorkContent,
    pub transfers: FileTransfers,
    #[cfg(desktop_host)]
    pub open_url: OpenUrl,
    pub(crate) send_guard: Option<peer::net::SendGuard>,
    #[cfg(windows)]
    pub(crate) _lease: Option<Arc<dyn Send + Sync>>,
}

/// Ends every program AI clients started in a workspace. Its answer may take a while, so not on
/// the caller's thread.
pub fn stop_programs(workspace: Arc<dyn Workspace>) {
    std::thread::spawn(move || {
        if let Err(e) = workspace.call(Op::StopAll) {
            eprintln!("cannot stop programs: {:?}", e.message);
        }
    });
}

/// Carries out requests with the workspace user's rights.
pub trait Workspace: Send + Sync {
    fn call(&self, op: Op) -> Answer;

    /// Starts what the tool `name` needs first (a phone's WebDriverAgent, a virtual desktop) and
    /// waits for it, which can take minutes. Requests do not wait for that themselves, so who
    /// calls can ask in between whether the tool may still act.
    fn ready(&self, name: &str) -> Result<(), WorkError> {
        let _ = name;
        Ok(())
    }

    /// What concerns the person's desktop: windows, apps, the accessibility tree, the
    /// clipboard. A workspace without one (an Android phone's) refuses it.
    fn desktop(&self, op: DesktopOp) -> Answer {
        let _ = op;
        Err(unsupported())
    }

    /// What only phones, tablets, emulators and simulators do (`crate::devices`).
    fn mobile(&self, op: MobileOp) -> Answer {
        let _ = op;
        Err(unsupported())
    }

    /// What `device_info` says of the device beyond what the host knows: fields and values.
    fn facts(&self) -> serde_json::Map<String, serde_json::Value> { Default::default() }

    /// The workspace can carry requests out (the Windows worker is connected).
    fn clear_account(&self) -> Answer { self.call(Op::ClearAccount) }

    fn available(&self) -> bool {
        true
    }
}
