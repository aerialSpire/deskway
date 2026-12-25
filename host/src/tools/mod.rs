//! The tools a computer carries out for AI clients, one module per area. Each is declared once in
//! `proto/tools.json`; the table here maps a name to its function, and a test checks the two
//! name the same tools. A tool is `fn(&Granted, &Value, &Ctx)`: it
//! runs only with the gate's leave, and is only translation between its arguments and the
//! computer (`Platform`, `Workspace`).

use std::ops::Deref;
use std::sync::{Arc, Mutex};

use serde_json::Value;

use crate::display::DisplayInfo;
use crate::auth::ClientIdentity;
use crate::mcp::gate::{Granted, ToolError};
use crate::mcp::{Facts, SharedFacts};
use crate::platform::{Platform, Replies};

mod audit;
mod info;
pub mod tunnel;

mod desktop;
mod mobile;
mod screen;
mod terminal;
mod virtual_devices;
mod work;

/// The latest screenshot of a caller: what its pixels are of.
#[derive(Clone, Debug, PartialEq)]
pub struct Shot {
    pub display: DisplayInfo,
    pub w: u32,
    pub h: u32,
}

/// What a caller was last shown: positions and element ids are of these.
#[derive(Default)]
pub struct Seen {
    pub shot: Option<Shot>,
    /// The elements of the latest `ui_tree`, and where each was on the screen: x, y, w, h.
    pub elements: std::collections::HashMap<String, [i32; 4]>,
}

/// Told where on a device's screen an AI client acts, by the device's id (`Control::AiAct`).
pub type Marks = Arc<dyn Fn(&str, wire::control::Control) + Send + Sync>;

/// What one AI session's tools work with.
pub struct Session {
    pub facts: SharedFacts,
    pub platform: Option<Arc<dyn Platform>>,
    pub client: Arc<ClientIdentity>,
    /// The AI session: its input is the AI client's hand (`platform::local`).
    pub session: String,
    /// Answers the platform gives under an id (screenshots).
    pub replies: Arc<Replies>,
    /// The person's workspace, when someone is signed in (the computer's, kept by the host:
    /// its programs outlive sessions).
    pub workspace: Option<Arc<dyn crate::workspace::Workspace>>,
    /// The loopback ports this session's client may reach (`tunnel`), which its session reads.
    pub tunnels: Arc<tunnel::Tunnels>,
    /// The person's workspace as an administrator, where it is a process of its own (the
    /// Windows admin worker); `work` sends it what is asked as an administrator.
    pub admin: Option<Arc<dyn crate::workspace::Workspace>>,
    /// What AI clients did here, read only (`audit_read`).
    pub audit: Arc<crate::audit::Audit>,
    /// The Deskway terminals, where the computer has them (`terminal_*`).
    pub terminals: Option<crate::session::terminal::registry::AiTerminals>,
    /// The devices this host proxies, which a call may name (`crate::devices`).
    pub devices: Option<Arc<crate::devices::Devices>>,
    /// Shows whoever watches where this session acts.
    pub marks: Option<Marks>,
}

impl Session {
    pub(super) fn user_workspace(&self) -> Result<&dyn crate::workspace::Workspace, ToolError> {
        let (message, next) = crate::workspace::NO_USER_SESSION;
        self.workspace.as_deref().ok_or_else(|| ToolError::new("no_user_session", message, next))
    }

    /// Waits for what the tool `name` needs started first (`Workspace::ready`).
    pub fn ready(&self, name: &str) -> Result<(), ToolError> {
        self.workspace.as_ref().map_or(Ok(()), |w| w.ready(name).map_err(work::failed))
    }

    /// This session's tools on a proxied device instead: its screen and workspace, and facts of
    /// its own.
    pub fn for_device(&self, device: &crate::devices::Proxied) -> Session {
        let host = self.facts();
        let facts = Facts {
            id: device.id.clone(), access: device.access, name: device.name.clone(), os: device.os.into(), version: host.version,
            displays: device.displays.clone(), view_only: host.view_only, ..Facts::default()
        };
        Session {
            facts: Arc::new(std::sync::RwLock::new(facts)),
            platform: Some(device.platform.clone()),
            client: self.client.clone(),
            session: self.session.clone(),
            replies: device.router.replies.clone(),
            workspace: Some(device.workspace.clone()),
            tunnels: Arc::default(),
            admin: None,
            audit: self.audit.clone(),
            terminals: None,
            devices: None,
            marks: self.marks.clone(),
        }
    }

    /// The session `name`, of the client of that name, on a computer with nothing to work with
    /// but what a test puts in.
    #[cfg(test)]
    pub fn testing(name: &str) -> Session {
        Session {
            facts: Arc::default(), platform: None, session: name.into(),
            client: Arc::new(ClientIdentity { device: name.into(), name: name.into() }),
            replies: Arc::default(), workspace: None, tunnels: Arc::default(), admin: None,
            audit: Arc::new(crate::audit::Audit::new(None)), terminals: None, devices: None, marks: None,
        }
    }

    /// The host's facts, with the workspace user's availability read at call time.
    pub fn facts(&self) -> Facts {
        let mut f = self.facts.read().unwrap_or_else(|e| e.into_inner()).clone();
        f.user_session = self.workspace.as_ref().is_some_and(|w| w.available());
        f
    }
}

/// The caller's view and the session it uses to run a tool.
pub struct Ctx<'a> {
    pub host: &'a Session,
    pub seen: &'a Mutex<Seen>,
}

/// Where an AI client acts on a display, as parts of it (0..1 each way).
pub(crate) enum Mark {
    /// The way of each finger, or of the pointer.
    Paths(Vec<Vec<(f64, f64)>>),
    /// An element.
    Area(wire::types::Area),
}

impl Ctx<'_> {
    /// Shows whoever watches where this acts, over `took`.
    pub(crate) fn mark(&self, display: &str, mark: Mark, took: std::time::Duration) {
        let Some(marks) = &self.marks else { return };
        let (points, area) = match mark {
            Mark::Paths(paths) => (Some(paths.into_iter().zip(0..)
                .flat_map(|(path, i)| path.into_iter().map(move |(x, y)| wire::types::TouchPoint { id: i, x, y })).collect()), None),
            Mark::Area(area) => (None, Some(area)),
        };
        marks(&self.facts().id, wire::control::Control::AiAct { display: display.into(), points, area, ms: took.as_millis() as u32 });
    }
}

impl Deref for Ctx<'_> {
    type Target = Session;
    fn deref(&self) -> &Session { self.host }
}

/// What a tool gives back: data, or an image with what it shows.
pub enum Output {
    Data(Value),
    Image { jpeg: Vec<u8>, about: Value },
}

pub(crate) type Tool = fn(&Granted, &Value, &Ctx) -> Result<Output, ToolError>;

/// A tool's function, whoever offers it: a host's own device by its `Features`, a proxied
/// device by its own list (`crate::devices`).
pub(crate) fn function(name: &str) -> Option<Tool> {
    TOOLS.iter().find(|(_, tool, _)| *tool == name).map(|(_, _, call)| *call)
}

pub(crate) enum Group {
    Base,
    Work,
    /// The Deskway terminals: where the computer has a browser workspace.
    Terminal,
    /// The screen and input: where the host has a desktop.
    Screen,
    /// Windows, apps, the accessibility tree and the clipboard: where its desktop's system has them.
    Apps,
    /// Only phones, tablets, emulators and simulators (`crate::devices`); never a computer's.
    Mobile,
    /// The host's own simulators: a Mac with Xcode (`Features::simulators`).
    Simulators,
}

// Keep the hello's order on hosts that offer the full set.
pub(crate) const TOOLS: &[(Group, &str, Tool)] = &[
    (Group::Base, "device_info", info::device_info),
    (Group::Base, "audit_read", audit::audit_read),
    (Group::Screen, "screenshot", screen::screenshot),
    (Group::Screen, "wait_for", screen::wait_for),
    (Group::Screen, "click", screen::click),
    (Group::Screen, "move", screen::pointer_move),
    (Group::Screen, "drag", screen::drag),
    (Group::Screen, "scroll", screen::scroll),
    (Group::Screen, "key", screen::key),
    (Group::Screen, "type", screen::type_text),
    (Group::Work, "run", work::start),
    (Group::Work, "proc_start", work::start),
    (Group::Work, "proc_write", work::work),
    (Group::Work, "proc_read", work::work),
    (Group::Work, "proc_kill", work::work),
    (Group::Work, "proc_list", work::work),
    (Group::Work, "fs_list", work::work),
    (Group::Work, "fs_stat", work::work),
    (Group::Work, "fs_read", work::work),
    (Group::Work, "fs_write", work::work),
    (Group::Work, "fs_hash", work::work),
    (Group::Work, "fs_move", work::work),
    (Group::Work, "fs_delete", work::work),
    (Group::Terminal, "terminal_list", terminal::list),
    (Group::Terminal, "terminal_read", terminal::read),
    (Group::Terminal, "terminal_write", terminal::write),
    (Group::Terminal, "terminal_open", terminal::open),
    (Group::Terminal, "terminal_rename", terminal::rename),
    (Group::Terminal, "terminal_close", terminal::close),
    (Group::Apps, "clipboard_get", desktop::work),
    (Group::Apps, "clipboard_set", desktop::work),
    (Group::Work, "tunnel", tunnel::tunnel),
    (Group::Apps, "windows", desktop::work),
    (Group::Apps, "window_act", desktop::work),
    (Group::Apps, "app_list", desktop::work),
    (Group::Apps, "app_open", desktop::work),
    (Group::Apps, "app_quit", desktop::work),
    (Group::Apps, "ui_tree", desktop::work),
    (Group::Apps, "ui_act", desktop::work),
    (Group::Mobile, "gesture", screen::gesture),
    (Group::Mobile, "app_install", mobile::work),
    (Group::Mobile, "app_uninstall", mobile::work),
    (Group::Mobile, "logs", mobile::work),
    (Group::Mobile, "notifications", mobile::work),
    (Group::Simulators, "virtual_devices", virtual_devices::virtual_devices),
];
