//! Signaling connection, host status and session admission. The desk seat has one holder.
//! AI devices and data-only browser pages use separate sets of slots. Losing signaling leaves
//! the sessions in place, and their holders are reported again on reconnect.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::ErrorKind;
use std::net::{Shutdown, TcpStream, ToSocketAddrs};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use deskway_server_connection::Address;
use polling::{Event, Events, Poller};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message as WsMessage, WebSocket};

use crate::audit::Audit;
use crate::auth::{ClientIdentity, TransportKey};
use crate::auth::enrollment::{AiAccess, Enrollment, LiveAuthority, Snapshot, Status as KeyStatus};
use crate::config::Config;
use crate::discovery::{Browse, Change};
use crate::display::DisplayInfo;
use crate::mcp::gate::{self, Access, SharedAccess};
use crate::mcp::{Facts, SharedFacts};
use crate::platform::{Desk, DesktopFeatures, Features, Platform, PlatformEvent, Router, WorkspaceState};
use wire::control::Control as Message;
use wire::signal::Signal as Wire;
use wire::types::{self as types, Reason};
use peer::state::End;
use crate::session::{self, SessionEvent, SessionUpdate};
use crate::session::terminal::registry::{BrowserAdmission, Registry as Terminals, Release as TerminalRelease};
#[cfg(desktop_host)]
use crate::session::terminal::local::LocalSlot;
use crate::settings::{PanelRequest, Settings};
use crate::vitals::{self, Sample};
use crate::wake::{Wake, Waker, WeakWake};
use crate::workspace::Op;
#[cfg(windows)]
use crate::service::ipc::WorkspaceIdentity;

mod alive;
mod registry;
mod seats;
mod workspaces;

use registry::{Entry, Nonces, Registry};
pub(crate) use registry::DeskActivity;
use seats::{Seat, Seats};
use workspaces::{Admit as SlotAdmit, Slots};

pub(crate) fn latency_bars(ms: u64) -> u8 {
    4 - wire::LATENCY_BARS_MS.iter().filter(|&&bound| ms >= bound).count() as u8
}

/// Only the local Shell needs the revision for a confirmed takeover.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PanelTerminal {
    #[serde(flatten)]
    pub row: wire::types::TerminalPresentation,
    pub holder_rev: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ToolUse {
    pub id: String,
    pub name: String,
    pub desktop: bool,
    pub terminal: bool,
    pub files: bool,
    /// Used from a browser known to run on this very computer.
    #[serde(default)]
    pub here: bool,
}

/// What the panel shows, wherever the host runs.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Status {
    pub online: bool,
    /// The latest signaling round trip in milliseconds, for this connection.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rtt: Option<u64>,
    /// Whether this computer accepts remote connections.
    pub remote_access: bool,
    pub controller: Option<String>,
    /// The controller's browser is known to run on this very computer.
    pub controller_here: bool,
    pub workspaces: Vec<types::Holder>,
    pub tools: Vec<ToolUse>,
    pub ai_sessions: Vec<types::Holder>,
    /// What AI clients may do here now: "off", "on" or "stopped".
    pub ai_state: String,
    #[serde(default)]
    pub ai_stop_save_failed: bool,
    /// The display being shown to the controller, for the on-screen border.
    pub display: Option<DisplayInfo>,
    pub name: String,
    pub server: String,
    /// The account this computer belongs to, as the server last said.
    pub account: Option<crate::config::Account>,
    pub auto_lock: bool,
    pub locked_access: bool,
    #[cfg(desktop_host)]
    pub privacy_mode: bool,
    #[cfg(desktop_host)]
    pub privacy_active: bool,
    pub sound: bool,
    /// Why the server cannot be reached, when it cannot.
    pub problem: Option<String>,
    /// A line about files arriving, beside the indicator's name: text, and their folder.
    pub note: Option<(String, Option<String>)>,
    /// The host's language setting; None follows the system.
    pub lang: Option<String>,
    /// The keep-awake setting (`power`).
    pub prevent_sleep: bool,
    /// Reopen terminals after a restart.
    pub reopen_terminals: bool,
    /// Available only to the panel of the terminal workspace user.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terminals: Option<Vec<PanelTerminal>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terminal_groups: Option<Vec<wire::types::TerminalGroup>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terminal_epoch: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub terminal_locked: bool,
}

impl Status {
    /// Whom the on-screen strip names, besides AI clients: the desktop's controller and the
    /// tools in use, without a person at this very computer.
    #[cfg(desktop_host)]
    pub fn remote_people(&self) -> (Option<String>, Vec<ToolUse>) {
        (self.controller.clone().filter(|_| !self.controller_here), self.tools.iter().filter(|tool| !tool.here).cloned().collect())
    }

    #[cfg(desktop_host)]
    pub fn project_terminals(&mut self, workspace: Option<(crate::session::terminal::registry::LocalTerminals, u64)>) {
        let terminals = workspace.map(|(local, user)| local.status(user));
        self.terminal_locked = matches!(terminals, Some(Err(Reason::Locked)));
        let (epoch, rows, groups) = terminals.and_then(Result::ok).map_or((None, None, None), |(epoch, rows, groups)| {
            (Some(epoch), Some(rows), Some(groups))
        });
        self.terminal_epoch = epoch;
        self.terminals = rows;
        self.terminal_groups = groups;
    }

    /// Before the first connection attempt.
    pub fn offline(cfg: &Config) -> Status {
        Status { name: cfg.name.clone(), server: cfg.server.clone(), account: cfg.account.clone(), auto_lock: cfg.auto_lock,
            locked_access: cfg.locked_access,
            #[cfg(desktop_host)]
            privacy_mode: cfg.privacy_mode,
            sound: cfg.sound, lang: cfg.lang.clone(), prevent_sleep: cfg.prevent_sleep, reopen_terminals: cfg.reopen_terminals,
            remote_access: cfg.remote_access, ..Status::default() }
    }
}

pub type Notifier = Box<dyn Fn(Status) + Send>;

fn describe(e: &anyhow::Error) -> String {
    if matches!(e.downcast_ref::<ureq::Error>(), Some(ureq::Error::Status(404, _))) {
        return crate::i18n::t("problem.incompatible");
    }
    let raw = format!("{e:#}");
    let lower = raw.to_lowercase();
    let what = if lower.contains("tls") || lower.contains("certificate") {
        "problem.tls"
    } else if lower.contains("dns") || lower.contains("resolve") || lower.contains("no such host") {
        "problem.dns"
    } else if lower.contains("refused") || lower.contains("timed out") || lower.contains("unreachable") || lower.contains("10060") || lower.contains("10061") {
        "problem.network"
    } else if lower.contains("401") {
        "problem.revoked"
    } else {
        "status.no_server"
    };
    crate::i18n::tf("problem.detail", &[("what", crate::i18n::t(what)), ("detail", raw.chars().take(160).collect())])
}

/// What the host is asked to do, by its settings (`settings::Settings`) and by the app.
#[derive(Debug, PartialEq)]
pub enum Control {
    WorkspaceChanged(WorkspaceState),
    #[cfg(windows)]
    ConsoleWorkspaceChanged(WorkspaceState, Option<WorkspaceIdentity>),
    #[cfg(windows)]
    PanelsChanged(Vec<WorkspaceIdentity>),
    #[cfg(windows)]
    ConsoleAgent(u32, AgentReady),
    Disconnect,
    DisconnectWorkspace(String),
    DisconnectAi(String),
    SetAutoLock(bool),
    SetLockedAccess(bool),
    /// Reopen terminals after a restart, on or off (already saved).
    SetReopenTerminals(bool),
    SetSound(bool),
    /// The shared clipboard on or off (already saved).
    SetClipShare(bool),
    /// The computer's remote access switch (already saved).
    SetRemoteAccess(bool),
    /// Stop AI control here, until a browser of the account allows it again.
    StopAi,
    /// Start with the computer or not.
    SetAutoStart(bool),
    /// A setting changed: the panel shows it.
    Report,
    /// The devices this host proxies changed (`devices`): the status says so.
    DevicesChanged,
    /// The pinned local server announced itself while signaling was offline.
    ServerAnnounced,
    /// What the desk offers changed (the Android app's permissions): the hello says it again.
    #[cfg(target_os = "android")]
    DeskChanged,
    #[cfg(target_os = "macos")]
    ClearAccount(AccountCleanupReply),
    #[cfg(desktop_host)]
    ClearAccountAndQuit,
    Quit,
}

#[cfg(target_os = "macos")]
#[derive(Debug)]
pub struct AccountCleanupReply(pub Arc<Sender<Result<()>>>);

#[cfg(target_os = "macos")]
impl PartialEq for AccountCleanupReply {
    fn eq(&self, other: &Self) -> bool { Arc::ptr_eq(&self.0, &other.0) }
}

/// A proxied device's desk seat while its browser sessions use it.
struct DeviceDesk {
    seat: Registry<Sender<SessionEvent>>,
    device: Arc<crate::devices::Proxied>,
}

/// The seat a session's desk messages are for, and what carries the holder's acts out: the
/// host's own desktop or a proxied device.
struct DeskSeat<'a> {
    seat: &'a mut Registry<Sender<SessionEvent>>,
    router: &'a crate::platform::Router,
    platform: &'a dyn Platform,
}

pub struct DesktopParams {
    pub features: DesktopFeatures,
    pub platform: Arc<dyn Platform>,
    /// Everything the platform reports.
    pub events: Receiver<PlatformEvent>,
    /// Whether this computer can take a session now (macOS: the needed permissions).
    pub can_host: Box<dyn Fn() -> bool + Send>,
}

struct Desktop {
    features: DesktopFeatures,
    platform: Arc<dyn Platform>,
    router: Arc<Router>,
    can_host: Box<dyn Fn() -> bool + Send>,
}

/// What a host needs to run.
pub struct Params {
    pub cfg: Config,
    pub view_only: bool,
    pub desktop: Option<DesktopParams>,
    pub browser: Option<crate::workspace::Browser>,
    #[cfg(windows)]
    pub panel_presence: Option<(WorkspaceState, PanelPresence)>,
    #[cfg(windows)]
    pub(crate) workspace_verifier: crate::platform::workspace::ConsoleVerifier,
    pub notify: Notifier,
    #[cfg(desktop_host)]
    pub local_terminals: LocalSlot,
    /// Where the controlling browser's clipboard switch is saved.
    pub settings: Arc<Settings>,
    /// The person's workspace, when this process can reach one (`workspace`).
    pub workspace: Option<Arc<dyn crate::workspace::Workspace>>,
    /// The person's workspace as an administrator, where it is apart (the Windows admin worker).
    pub admin: Option<Arc<dyn crate::workspace::Workspace>>,
    /// Where proxied devices keep their id secret (`devices`); None: this host proxies none.
    pub devices: Option<std::path::PathBuf>,
}

#[cfg(windows)]
pub struct PanelPresence {
    pub identity: Option<WorkspaceIdentity>,
    pub panels: Vec<WorkspaceIdentity>,
    pub console_session: fn() -> u32,
}

#[cfg(windows)]
pub struct AgentReady {
    platform: Arc<crate::platform::Remote>,
    ready: Arc<Sender<()>>,
}

#[cfg(windows)]
impl std::fmt::Debug for AgentReady {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AgentReady").finish_non_exhaustive()
    }
}

#[cfg(windows)]
impl PartialEq for AgentReady {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.ready, &other.ready)
    }
}

#[cfg(windows)]
impl AgentReady {
    pub fn new(platform: Arc<crate::platform::Remote>, ready: Sender<()>) -> Self {
        Self { platform, ready: Arc::new(ready) }
    }
}

struct Host {
    cfg: Config,
    view_only: bool,
    auto_lock: bool,
    sound: bool,
    clip_share: bool,
    /// The person's remote access switch.
    remote_access: bool,
    #[cfg(windows)]
    panel_presence: Option<PanelPresence>,
    #[cfg(windows)]
    console: u32,
    #[cfg(windows)]
    console_agent: Option<(u32, AgentReady)>,
    /// The session's browser asks to switch the shared clipboard.
    #[cfg_attr(not(desktop_host), allow(dead_code))]
    share_tx: Wake<bool>,
    online: bool,
    rtt: Option<u64>,
    /// Why the last attempt to reach the server failed, in words for the panel.
    problem: Option<String>,
    quit: bool,
    desktop: Option<Desktop>,
    terminal: Option<Terminals>,
    status_pending: bool,
    /// The terminals that needed attention in the last status sent: a change sends another.
    attention: Vec<(u64, wire::types::Attention)>,
    hello_pending: bool,
    browser: Option<crate::workspace::Browser>,
    workspace_state: WorkspaceState,
    #[cfg(desktop_host)]
    workspace_unlock: Arc<crate::workspace::unlock::Unlock>,
    transfers: session::file_transfer::Registry,
    /// Overview requests received on this socket while the remote gate was closed.
    previews_pending: bool,
    vitals_pending: bool,
    machine: Option<types::Machine>,
    sampling: Option<Receiver<Option<Sample>>>,
    out_tx: Wake<String>,
    updates_tx: Wake<SessionUpdate>,
    /// The desk and AI sessions (their handles feed the session threads).
    sessions: Seats<Sender<SessionEvent>>,
    workspaces: Slots<Sender<SessionEvent>, { wire::MAX_WORKSPACES }>,
    /// The desk seat of each proxied device a browser session is for (`devices`), and the device
    /// each such session is for. The host's own desk is `sessions.desk`.
    device_desks: HashMap<String, DeviceDesk>,
    session_devices: HashMap<String, Arc<crate::devices::Proxied>>,
    /// The connect nonces issued, per session: one set for every session, whoever controls.
    nonces: Nonces,
    /// Sessions ended for new ones (replaced or taken over) whose threads have not finished
    /// yet. The status waits for them: their bye or end reaches the server before the status
    /// that no longer names them, so their ends hear why.
    replaced: Vec<String>,
    /// What the AI side knows of this computer, kept here and read by AI sessions' tools.
    facts: SharedFacts,
    /// What AI clients may do on this host's devices now, read by their sessions.
    access: SharedAccess,
    /// When an AI client last acted on each device's screen: the status names those just used.
    ai_acted: HashMap<String, Instant>,
    /// The devices this host proxies (`devices`); None when they cannot be followed here.
    devices: Option<Arc<crate::devices::Devices>>,
    screen: Arc<crate::mcp::Screen>,
    /// The person's workspace, whose programs outlive sessions (`workspace`).
    workspace: Option<Arc<dyn crate::workspace::Workspace>>,
    admin: Option<Arc<dyn crate::workspace::Workspace>>,
    /// What AI clients did here.
    audit: Arc<Audit>,
    /// The input desktop, as the platform last reported it.
    desk: Option<Desk>,
    display: Option<DisplayInfo>,
    /// Every display attached, as the platform last reported.
    displays: Vec<DisplayInfo>,
    note: Option<(String, Option<String>)>,
    notify: Notifier,
    /// None if the trust store could not be opened: then every offer is refused.
    transport: Option<TransportKey>,
    key_ready: bool,
    key_online: bool,
    key_retry_at: Option<Instant>,
    key_revision: u64,
    key_worker: Option<std::thread::JoinHandle<()>>,
    key_tx: Wake<KeySync>,
    key_latch: KeyStatus,
    #[cfg(desktop_host)]
    clear_account: bool,
    pending_account: Option<crate::config::Account>,
    ai_stop_save_failed: bool,
    pending_clip_share: Option<bool>,
    authority: LiveAuthority,
    pages: HashMap<(String, String), Instant>,
    session_logins: HashMap<String, String>,
    settings: Arc<Settings>,
}

enum KeySync {
    Snapshot(u64, LiveAuthority, KeyStatus, std::sync::mpsc::Sender<()>),
    Finished(u64, Enrollment, Result<(KeyStatus, LiveAuthority)>),
}

impl Host {
    fn remote_refusal(&self) -> Option<Reason> {
        if !self.remote_access { return Some(Reason::RemoteOff); }
        #[cfg(windows)]
        if let Some(source) = &self.panel_presence {
            let Some(identity) = source.identity.as_ref().filter(|identity| identity.session() == self.console && self.console != u32::MAX)
                else { return Some(Reason::NoUserSession) };
            return (!identity.present_in(source.panels.iter())).then_some(Reason::PanelUnavailable);
        }
        None
    }

    fn remote_enabled(&self) -> bool {
        self.remote_refusal().is_none()
    }

    /// Whether the switches, this computer's own and the account's, let browsers open it.
    fn browsers_allowed(&self) -> bool {
        self.remote_access && self.cfg.enrollment.as_ref().is_none_or(|enrollment| enrollment.browser_allowed(&self.cfg.id))
    }

    /// Whether browsers may see its screen and load in the device list now.
    fn overview_allowed(&self) -> bool {
        self.remote_enabled() && self.browsers_allowed()
    }

    #[cfg(windows)]
    fn refresh_presence(&mut self, console: Option<u32>, workspace: Option<(WorkspaceState, Option<WorkspaceIdentity>)>, panels: Option<Vec<WorkspaceIdentity>>) {
        let was_open = self.remote_enabled();
        let mut revoke = None;
        let mut state = None;
        if let Some(source) = &mut self.panel_presence {
            self.console = console.unwrap_or_else(source.console_session);
            let switched_console = source.identity.as_ref().is_some_and(|old| old.session() != self.console);
            let changed_user = workspace.as_ref().is_some_and(|(next, identity)| {
                self.workspace_state.user.is_some() && next.user.is_some()
                    && (self.workspace_state.user != next.user || &source.identity != identity)
            });
            if let Some((next, identity)) = workspace {
                source.identity = identity;
                state = Some(next);
            }
            if let Some(panels) = panels { source.panels = panels; }
            if was_open {
                revoke = if switched_console || changed_user { Some(Reason::UserChanged) } else { self.remote_refusal() };
            }
        } else {
            state = workspace.map(|(state, _)| state);
        }
        if let Some(reason) = revoke { self.close_remote(reason); }
        if state.is_some_and(|next| self.update_workspace(next)) || revoke.is_some() {
            self.status_changed();
        }
    }

    #[cfg(windows)]
    fn ready_console_agent(&mut self) {
        let Some((session, _)) = self.console_agent.as_ref() else { return };
        let session = *session;
        let console = self.panel_presence.as_ref().map_or(u32::MAX, |source| (source.console_session)());
        if self.quit || session != console || console == u32::MAX {
            self.console_agent = None;
            return;
        }
        self.refresh_presence(Some(console), None, None);
        // Retired desk threads can still send platform calls until they report Ended.
        if !self.replaced.is_empty() { return; }
        let (_, agent) = self.console_agent.take().unwrap();
        let desk = self.sessions.desk.current().map(|desk| desk.id.as_str());
        agent.platform.retain_desk_replay(desk);
        let _ = agent.ready.send(());
    }

    fn workspace_access(&self) -> Option<Reason> {
        self.browser.as_ref()?;
        self.workspace_state.refusal_with_unlock(self.view_only, self.cfg.locked_access)
    }

    fn update_workspace(&mut self, next: WorkspaceState) -> bool {
        if self.browser.is_none() { return false; }
        let previous = std::mem::replace(&mut self.workspace_state, next);
        if previous == next {
            return false;
        }
        if let Some(terminal) = &self.terminal {
            terminal.workspace_changed(next, self.cfg.locked_access);
        }
        let changed_user = previous.user.is_some() && previous.user != next.user;
        if let Some(user) = next.user {
            self.retire_sessions(Reason::UserChanged, |host, _, entry| {
                host.terminal.as_ref().and_then(|terminal| terminal.browser_user(&entry.id))
                    .is_some_and(|admitted| admitted != user)
            });
        } else {
            self.retire_sessions(Reason::NoUserSession, |_, seat, _| seat.is_none());
        }
        if changed_user {
            self.transfers.clear();
        }
        self.wake_workspaces();
        true
    }

    fn wake_workspaces(&self) {
        if let Some(terminal) = &self.terminal {
            for (_, entry) in self.entries().filter(|(_, entry)| terminal.contains(&entry.id)) {
                let _ = entry.handle.send(SessionEvent::TerminalReady);
            }
        }
    }

    fn features(&self) -> Features {
        Features {
            desktop: self.desktop.as_ref().map(|d| d.features), browser: self.browser.is_some(),
            work: self.workspace.is_some(), view_only: self.view_only,
            simulators: self.devices.is_some() && crate::devices::simulators_available(),
        }
    }

    /// What a browser may do on this computer now.
    fn browser_caps(&self) -> Vec<String> {
        let features = self.features();
        let mut caps = features.desk_caps(self.sound);
        caps.extend(features.workspace_control_caps());
        caps
    }

    /// The caps changed: the server hears them, and every browser connected now.
    fn announce_caps(&mut self) {
        self.hello_pending = true;
        let caps = self.browser_caps();
        for entry in self.workspaces.entries() {
            let _ = entry.handle.send(SessionEvent::Caps(caps.clone()));
        }
    }

    fn hello(&self) -> Wire {
        let features = self.features();
        let mut caps = features.desk_caps(self.sound);
        if features.browser {
            caps.push(wire::caps::WORKSPACE.into());
        }
        if self.machine.is_some() {
            caps.push(wire::caps::VITALS.into());
        }
        let tools = features.tools().map(String::from).collect();
        Wire::Hello {
            version: wire::PROTOCOL_VERSION, caps, tools: Some(tools),
            app: Some(env!("CARGO_PKG_VERSION").into()), machine: self.machine.clone(),
            form: features.desktop.and_then(|d| d.form),
        }
    }

    fn update_rtt(&mut self, rtt: Option<u64>) {
        let previous = std::mem::replace(&mut self.rtt, rtt);
        if previous.map(latency_bars) != rtt.map(latency_bars) {
            self.report();
        }
    }

    fn report(&self) {
        // Settings an administrator or the panel changed meanwhile show at once.
        let cfg = self.settings.load().unwrap_or_else(|_| self.cfg.clone());
        let controller = self.sessions.desk.controller();
        #[cfg(desktop_host)]
        let privacy_active = cfg.privacy_mode && controller.is_some();
        self.update_facts(&cfg.name);
        self.change_ai_access(|access| {
            access.host = self.cfg.id.clone();
            access.levels = self.ai_levels();
        });
        (self.notify)(Status {
            online: self.online,
            rtt: self.rtt,
            remote_access: self.remote_access,
            tools: self.workspaces.active_tools(self.sessions.desk.current().filter(|_| controller.is_some()).map(|e| e.id.as_str())),
            controller_here: self.sessions.desk.current().is_some_and(|e| self.workspaces.is_here(&e.id)),
            controller,
            workspaces: self.workspaces.holders().filter(|holder| holder.established).collect(),
            ai_sessions: self.ai_holders().into_iter().filter(|holder| holder.established).collect(),
            ai_state: self.ai_state().as_str().to_string(),
            ai_stop_save_failed: self.ai_stop_save_failed,
            display: self.display.clone(),
            name: cfg.name,
            server: cfg.server,
            account: cfg.account,
            locked_access: self.cfg.locked_access,
            auto_lock: cfg.auto_lock,
            #[cfg(desktop_host)]
            privacy_mode: cfg.privacy_mode,
            #[cfg(desktop_host)]
            privacy_active,
            sound: cfg.sound,
            problem: if self.online && self.key_ready { None } else { self.problem.clone() },
            note: self.note.clone(),
            prevent_sleep: cfg.prevent_sleep,
            reopen_terminals: cfg.reopen_terminals,
            lang: cfg.lang,
            terminals: None,
            terminal_epoch: None,
            terminal_groups: None,
            terminal_locked: false,
        });
    }

    /// What AI clients may do here now (off with no trust store: every offer is refused then).
    fn ai_state(&self) -> types::AiState {
        if let Some(enrollment) = &self.cfg.enrollment {
            return match enrollment.ai_access() {
                AiAccess::On { .. } => types::AiState::On,
                AiAccess::Stopped => types::AiState::Stopped,
                AiAccess::Off => types::AiState::Off,
            };
        }
        types::AiState::Off
    }

    fn ai_resume(&self) -> Option<&str> {
        self.cfg.enrollment.as_ref()?.ai_resume()
    }

    fn ai_levels(&self) -> BTreeMap<String, types::Level> {
        self.cfg.enrollment.as_ref().map(Enrollment::ai_levels).unwrap_or_default()
    }

    /// The facts AI sessions read, brought up to date (`name`: the computer's, as configured).
    fn update_facts(&self, name: &str) {
        let admin = self.cfg.enrollment.as_ref().is_some_and(|enrollment| {
            matches!(enrollment.ai_access(), AiAccess::On { admin: true })
        });
        let facts = Facts {
            id: self.cfg.id.clone(),
            access: "native",
            name: crate::platform::facts_name(name),
            os: std::env::consts::OS.to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            displays: self.displays.clone(),
            desk: self.desk,
            person: self.sessions.desk.controller(),
            // Linux has none to give, with a desktop or without (`platform::linux::programs`).
            admin: (!cfg!(target_os = "linux")).then_some(admin),
            view_only: self.view_only,
            // Asked of the workspace when read (`tools::Ctx::facts`).
            user_session: false,
        };
        let mut f = self.facts.write().unwrap_or_else(|e| e.into_inner());
        if *f != facts {
            *f = facts;
        }
    }

    /// Changes what AI clients may do, and tells their sessions. Input still under way ends with
    /// the right to act, and commands still running on a proxied device with its full level.
    fn change_ai_access(&self, change: impl FnOnce(&mut Access)) {
        let old = gate::read(&self.access).clone();
        let mut new = old.clone();
        change(&mut new);
        if new == old { return; }
        *self.access.write().unwrap_or_else(|e| e.into_inner()) = new.clone();
        for entry in self.sessions.ai.entries() {
            let _ = entry.handle.send(SessionEvent::AiAccess);
        }
        let full = |access: &Access, device: &str| access.levels.get(device) == Some(&types::Level::Full);
        if let Some(devices) = &self.devices {
            devices.stop_programs(|device| full(&old, device) && !full(&new, device));
        }
        self.publish_ai_sessions(None);
    }

    /// The AI sessions, those of a client a person paused marked.
    fn ai_holders(&self) -> Vec<types::Holder> {
        let access = gate::read(&self.access);
        self.sessions.ai.holders().map(|holder| types::Holder {
            paused: holder.cred.as_ref().is_some_and(|client| access.paused.contains(client)).then_some(true), ..holder
        }).collect()
    }

    fn on_ai_control(&mut self, session: String, action: types::AiAction) {
        let Some(client) = self.sessions.ai.get(&session).map(|entry| entry.controller.clone()) else { return };
        self.change_ai_access(|access| match action {
            types::AiAction::Pause => { access.paused.insert(client); }
            types::AiAction::Resume | types::AiAction::End => { access.paused.remove(&client); }
        });
        if action == types::AiAction::End {
            return self.on_control(Control::DisconnectAi(session));
        }
        self.status_changed();
    }

    /// An AI client acts on a device's screen: the status says so while it goes on.
    fn on_ai_acting(&mut self, device: String) {
        if self.ai_acted.insert(device, Instant::now()).is_none() { self.status_changed(); }
    }

    fn expire_ai_acting(&mut self, now: Instant) {
        let before = self.ai_acted.len();
        self.ai_acted.retain(|_, at| now.saturating_duration_since(*at) < AI_ACTING);
        if self.ai_acted.len() != before { self.status_changed(); }
    }

    /// The seat at this computer's screen or at one of its devices' (none before a session).
    fn seat_of(&self, device: &str) -> Option<&Registry<Sender<SessionEvent>>> {
        if device == self.cfg.id { Some(&self.sessions.desk) } else { self.device_desks.get(device).map(|desk| &desk.seat) }
    }

    /// The physical device was taken over through its other entry.
    fn on_release(&mut self, device: &str, by: String) {
        let Some(id) = self.seat_of(device).and_then(|seat| seat.current()).map(|entry| entry.id.clone()) else { return };
        if self.release_desk(&id, Some((wire::control::DeskCloseReason::Taken, Some(by))), false) { self.status_changed(); }
    }

    fn status_changed(&mut self) {
        if self.ai_stop_save_failed {
            self.save_ai_stop();
        }
        self.publish_status();
    }

    fn publish_status(&mut self) {
        if let Some(desk) = &self.desktop {
            (desk.features.ai_awake)(self.sessions.ai.entries().next().is_some());
        }
        self.status_pending = true;
        self.report();
    }

    fn start_signaling(&mut self) {
        self.hello_pending = false;
        self.previews_pending = false;
        self.vitals_pending = false;
        // The server says again how linked devices are used.
        self.change_ai_access(|access| access.linked.clear());
        self.status_changed();
    }

    /// Previews for the account's device list, of this host's devices browsers may open.
    fn start_previews(&self) {
        let Some(enrollment) = &self.cfg.enrollment else { return };
        if let Some(desk) = self.desktop.as_ref().filter(|_| enrollment.browser_allowed(&self.cfg.id)) {
            desk.platform.thumbnails(true);
        }
        let Some(devices) = &self.devices else { return };
        let ids = devices.report().into_iter().filter(|d| d.online && enrollment.browser_allowed(&d.id)).map(|d| d.id).collect();
        devices.thumbnails(ids, self.out_tx.clone());
    }

    /// Starts pending previews and returns whether a vitals sample was requested.
    fn serve_pending_overview(&mut self) -> bool {
        if self.quit || !self.remote_enabled() {
            return false;
        }
        if std::mem::take(&mut self.previews_pending) {
            self.start_previews();
        }
        std::mem::take(&mut self.vitals_pending)
    }

    fn take_hello(&mut self) -> Option<Wire> {
        std::mem::take(&mut self.hello_pending).then(|| self.hello())
    }

    /// Build status for this socket with the capabilities it has announced. Wait for replaced
    /// sessions to queue their goodbyes before reporting their successors.
    fn take_status(&mut self) -> Option<Wire> {
        if !std::mem::take(&mut self.status_pending) || !self.replaced.is_empty() {
            return None;
        }
        let holder = self.sessions.desk.holder();
        let ai_sessions = self.ai_holders();
        let mut ai_input: Vec<_> = self.ai_acted.keys().cloned().collect();
        ai_input.sort_unstable();
        // Only browsers are shown the terminals.
        let terminals = self.terminal.as_ref().filter(|_| self.browsers_allowed()).map(Terminals::status);
        self.attention = self.terminal.as_ref().map(Terminals::attention).unwrap_or_default();
        let workspaces = self.workspaces.holders().collect();
        Some(Wire::Status { displays: self.displays.clone(), holder, ai_sessions, workspaces, ai_state: Some(self.ai_state()), ai_resume: self.ai_resume().map(str::to_owned), ai_levels: self.ai_levels(), ai_input, terminals, workspace_access: self.workspace_access(), remote_off: !self.remote_access, proxied: self.proxied_status() })
    }

    /// The proxied devices as the status reports them, each with the session holding its screen.
    fn proxied_status(&self) -> Vec<types::ProxiedDevice> {
        let mut list = self.devices.as_deref().map(crate::devices::Devices::report).unwrap_or_default();
        for d in &mut list {
            d.holder = self.device_desks.get(&d.id).and_then(|desk| desk.seat.holder());
        }
        list
    }

    fn attention_changed(&self) -> bool {
        self.terminal.as_ref().map(Terminals::attention).unwrap_or_default() != self.attention
    }

    fn entries(&self) -> impl Iterator<Item = (Option<Seat>, &Entry<Sender<SessionEvent>>)> {
        self.sessions.ai.entries().map(|entry| (Some(Seat::Ai), entry))
            .chain(self.workspaces.entries().map(|entry| (None, entry)))
    }

    fn entry(&self, id: &str) -> Option<&Entry<Sender<SessionEvent>>> {
        self.sessions.ai.get(id).or_else(|| self.workspaces.get(id))
    }

    /// Releases workspace access before asking a session to say goodbye.
    fn end_session(&mut self, id: &str, end: End) {
        let Some(cur) = self.entry(id) else { return };
        let handle = cur.handle.clone();
        if let Some(terminal) = &self.terminal {
            let release = match end.reason {
                Reason::Failed => TerminalRelease::Lost(Instant::now()),
                reason => TerminalRelease::Explicit(reason),
            };
            terminal.end(id, release);
        }
        if matches!(end.reason, Reason::Taken | Reason::Ended) {
            let page = (cur.controller.clone(), cur.page.clone());
            self.transfers.forget_session(id);
            self.pages.remove(&page);
        }
        let _ = handle.send(SessionEvent::End(end));
    }

    fn retire_sessions(&mut self, reason: Reason, matches: impl Fn(&Self, Option<Seat>, &Entry<Sender<SessionEvent>>) -> bool) {
        let ids: Vec<_> = self.entries().filter(|(seat, entry)| matches(self, *seat, entry))
            .map(|(seat, entry)| (seat, entry.id.clone())).collect();
        let lock = !matches!(reason, Reason::UserChanged | Reason::NoUserSession);
        let mut desk = false;
        for (seat, id) in ids {
            self.end_session(&id, End::plain(reason));
            desk |= self.release_desk(&id, None, lock);
            if seat == Some(Seat::Ai) {
                self.release_ai(&id);
            } else {
                self.workspaces.ended(&id);
            }
            self.replaced.push(id);
        }
        if desk { self.status_changed(); }
    }

    fn send(&self, m: &Wire) {
        let _ = self.out_tx.send(serde_json::to_string(m).expect("signal serializes"));
    }

    fn refuse(&self, session: &str, reason: Reason) {
        eprintln!("session refused: {} {session:?}", reason.as_str());
        self.send(&Wire::bye(session, reason));
    }

    fn reconcile_authority(&mut self, authority: LiveAuthority) {
        self.transfers.forget_untrusted(|login| authority.logins.contains(login));
        self.pages.retain(|(login, _), _| authority.logins.contains(login));
        self.retire_sessions(Reason::Ended, |_, seat, entry| {
            let live = if seat == Some(Seat::Ai) { &authority.grants } else { &authority.logins };
            !live.contains(&entry.controller)
        });
        if let Some(terminal) = &self.terminal {
            terminal.retain_unlocks(|login| authority.logins.contains(login));
        }
        self.authority = authority;
    }

    /// The device a session is for: this host's own or a proxied one.
    fn session_device(&self, session: &str) -> &str {
        self.session_devices.get(session).map_or(&self.cfg.id, |device| &device.id)
    }

    /// Ends the browser sessions of devices whose switch no longer lets browsers in.
    fn enforce_browser_access(&mut self) {
        let Some(enrollment) = self.cfg.enrollment.clone() else { return };
        self.retire_sessions(Reason::BrowserOff, |host, seat, entry| {
            seat.is_none() && !enrollment.browser_allowed(host.session_device(&entry.id))
        });
    }

    /// Ends the sessions of proxied devices that went away. One that came back is another
    /// connection: its sessions start anew.
    fn retire_lost_devices(&mut self) {
        let Some(devices) = &self.devices else { return };
        let lost: HashSet<String> = self.device_desks.iter().filter(|(_, desk)| !devices.current(&desk.device)).map(|(id, _)| id.clone()).collect();
        if lost.is_empty() { return; }
        self.retire_sessions(Reason::Offline, |host, _, entry| host.session_devices.get(&entry.id).is_some_and(|device| lost.contains(&device.id)));
        self.device_desks.retain(|id, _| !lost.contains(id));
    }

    fn request_key_sync(&mut self) {
        self.key_ready = false;
        self.key_revision += 1;
        self.key_retry_at = Some(Instant::now());
    }

    fn apply_key_latch(&mut self, status: KeyStatus) {
        if status != KeyStatus::Ready && self.key_latch != KeyStatus::Removed {
            self.key_latch = status;
            self.key_ready = false;
            self.reconcile_authority(LiveAuthority::default());
            self.problem = Some(crate::i18n::t(match status {
                KeyStatus::Removed => "problem.revoked",
                _ => "problem.sign_in_again",
            }));
            self.status_changed();
        }
    }

    fn admission_problem(&self) -> Option<Reason> {
        if self.transport.is_none() || self.key_latch != KeyStatus::Ready
            || self.cfg.enrollment.as_ref().is_none_or(|entry| entry.status() != KeyStatus::Ready)
        {
            Some(Reason::Auth)
        } else if self.key_ready {
            None
        } else {
            Some(Reason::SyncPending)
        }
    }

    fn start_key_sync(&mut self) {
        if self.quit || (!self.key_online && self.key_latch == KeyStatus::Ready)
            || self.key_worker.is_some() || self.key_retry_at.is_none_or(|when| when > Instant::now())
        {
            return;
        }
        self.key_retry_at = None;
        let cfg = self.cfg.clone();
        let Some(mut enrollment) = cfg.enrollment.clone() else { return };
        let settings = self.settings.clone();
        let tx = self.key_tx.clone();
        let revision = self.key_revision;
        let latch = self.key_latch;
        self.key_worker = Some(std::thread::spawn(move || {
            let result = (|| {
                let save = |next: &Enrollment| settings.update_enrollment(next);
                if latch != KeyStatus::Ready {
                    enrollment.latch(latch, &save)?;
                    return Ok((latch, LiveAuthority::default()));
                }
                let connection = cfg.connection()?;
                let http = connection.http(ureq::builder().redirects(0).timeout(Duration::from_secs(3)))?;
                let authorization = format!("Bearer {}", cfg.token);
                let snapshot: Snapshot = http.get(&connection.url("/api/host/sync"))
                    .query("id", &cfg.id).set("Authorization", &authorization).call()?.into_json()?;
                let (applied, wait) = std::sync::mpsc::channel();
                tx.send(KeySync::Snapshot(revision, enrollment.live_authority(&snapshot), snapshot.status, applied))
                    .map_err(|_| anyhow::anyhow!("signaling stopped before reconciling the key snapshot"))?;
                wait.recv_timeout(Duration::from_secs(3)).context("key snapshot was superseded or signaling stopped")?;
                let status = enrollment.synchronize(&snapshot, save, |id, epoch| {
                    http.post(&connection.url("/api/host/ack"))
                        .query("id", &cfg.id).set("Authorization", &authorization)
                        .send_json(serde_json::json!({ "id": id, "epoch": epoch }))?;
                    Ok(())
                })?;
                Ok((status, LiveAuthority { logins: snapshot.logins, grants: snapshot.grants }))
            })();
            let _ = tx.send(KeySync::Finished(revision, enrollment, result));
        }));
    }

    fn on_key_sync(&mut self, event: KeySync) {
        match event {
            KeySync::Snapshot(revision, authority, status, applied) if !self.quit && revision == self.key_revision => {
                self.reconcile_authority(authority);
                self.apply_key_latch(status);
                let _ = applied.send(());
            }
            KeySync::Snapshot(..) => {}
            KeySync::Finished(revision, enrollment, result) => {
                if let Some(worker) = self.key_worker.take() {
                    let _ = worker.join();
                }
                // A Stop pressed while the worker ran is in this thread's enrollment only.
                let mut enrollment = enrollment;
                if let Some(resume) = self.ai_resume().map(str::to_owned) {
                    enrollment.merge_ai_stop(&resume);
                }
                self.cfg.enrollment = Some(enrollment);
                self.enforce_browser_access();
                if let Some(account) = self.pending_account.take() {
                    self.set_account(account);
                }
                if let Some(on) = self.pending_clip_share.take() {
                    self.browser_set_clip_share(on);
                }
                if revision != self.key_revision {
                    self.status_changed();
                    return;
                }
                match result {
                    Ok((KeyStatus::Ready, authority)) if self.key_latch == KeyStatus::Ready => {
                        self.authority = authority;
                        self.key_ready = true;
                        self.problem = None;
                    }
                    Ok((status, _)) => self.apply_key_latch(status),
                    Err(error) => {
                        eprintln!("cannot synchronize the computer key: {error:#}");
                        if self.key_latch == KeyStatus::Ready {
                            self.apply_key_latch(self.cfg.enrollment.as_ref().unwrap().status());
                        }
                        if self.key_latch == KeyStatus::Ready {
                            self.problem = Some(describe(&error));
                        }
                        self.key_retry_at = Some(Instant::now() + Duration::from_secs(2));
                    }
                }
                self.status_changed();
            }
        }
    }

    fn save_ai_stop(&mut self) {
        let Some(enrollment) = &self.cfg.enrollment else { return };
        let Some(resume) = enrollment.ai_resume() else { return };
        self.ai_stop_save_failed = match self.settings.merge_ai_stop(&enrollment.host, &enrollment.token, resume) {
            Ok(()) => false,
            Err(error) => {
                eprintln!("could not save the AI Stop: {error:#}");
                true
            }
        };
    }

    fn set_account(&mut self, account: crate::config::Account) {
        if self.key_worker.is_some() {
            self.pending_account = Some(account);
        } else {
            let _ = self.settings.set_account(account);
            self.status_changed();
        }
    }

    /// A browser asks for a connect nonce for a new session.
    fn on_challenge(&mut self, m: &Value) {
        let session = m["session"].as_str().unwrap_or_default();
        if session.is_empty() || session.len() > 64 {
            return;
        }
        if let Some(reason) = self.remote_refusal() {
            return self.refuse(session, reason);
        }
        if let Some(reason) = self.admission_problem() {
            return self.refuse(session, reason);
        }
        let nonce = self.nonces.issue(session, Instant::now());
        self.send(&Wire::Nonce { session: session.to_string(), nonce });
    }

    fn on_offer(&mut self, offer: Wire) {
        let Wire::Offer { session, epoch, sdp, ice, user, login, from, device, auth } = offer else { return };
        let device = device.unwrap_or_else(|| self.cfg.id.clone());
        if let Some(reason) = self.remote_refusal() {
            return self.refuse(&session, reason);
        }
        // The offer of a session holding a seat, again (its answer may not have arrived): the
        // session answers that epoch again. Only the end that started it can send on its id
        // (the server routes by session), and nothing new is admitted.
        if let Some(cur) = self.entry(&session) {
            if self.session_logins.get(&session).is_some_and(|held| *held != login) {
                return self.refuse(&session, Reason::Auth);
            }
            let _ = cur.handle.send(SessionEvent::Negotiate { sdp, epoch, ice: None });
            return;
        }
        if let Some(reason) = self.admission_problem() {
            return self.refuse(&session, reason);
        }
        let Some(auth) = auth else {
            self.nonces.discard(&session);
            return self.refuse(&session, Reason::Auth);
        };
        if !self.nonces.take(&session, &auth.nonce, Instant::now()) {
            return self.refuse(&session, Reason::Auth);
        }
        let Some(enrollment) = self.cfg.enrollment.as_ref() else { return self.refuse(&session, Reason::Auth) };
        let offer = crate::auth::offers::Offer {
            enrollment, authority: &self.authority, auth: &auth, user: &user, login: &login, session: &session,
            from: from.as_deref(), sdp: &sdp, device: &device,
        };
        let (verified, answer_mac) = match crate::auth::offers::verify(&offer, &mut self.pages, Instant::now()) {
            Ok(checked) => checked,
            Err(reason) => return self.refuse(&session, reason),
        };
        let features = self.features();
        let browser = verified.role == types::Role::Browser;
        self.retire_lost_devices();
        // A session for a proxied device: its screen and input only, never the host's workspace.
        let proxied = if device == self.cfg.id {
            None
        } else {
            match self.devices.as_ref().and_then(|devices| devices.open(&device)) {
                Some(proxied) => Some(proxied),
                None => return self.refuse(&session, Reason::Offline),
            }
        };
        if browser {
            if !session::browser::accepts(&sdp) { return self.refuse(&session, Reason::Forbidden); }
        } else {
            // A device that lists its own tools (the Android app's phone) says for each what is not
            // allowed; its programs, files and terminals need nothing more.
            if self.desktop.as_ref().is_some_and(|desktop| desktop.features.tools.is_none() && !(desktop.can_host)()) {
                return self.refuse(&session, Reason::Permissions);
            }
            if self.ai_state() != types::AiState::On {
                return self.refuse(&session, Reason::AiOff);
            }
            if session::ai::has_media(&sdp) { return self.refuse(&session, Reason::Forbidden); }
        }
        let name = verified.name.clone();
        let admission = if browser { self.workspaces.admit(&verified.controller, &verified.page) }
            else { self.sessions.ai.admit(&verified.controller, "") };
        match admission {
            SlotAdmit::Full => return self.refuse(&session, Reason::Full),
            SlotAdmit::Replace(id) => {
                let id = id.to_owned();
                if browser {
                    self.end_session(&id, End::plain(Reason::Failed));
                    self.workspaces.ended(&id);
                    self.release_desk(&id, None, false);
                } else {
                    self.end_session(&id, End { reason: Reason::Taken, by: Some(name.clone()), same: true });
                    self.sessions.ai.ended(&id);
                }
                self.replaced.push(id);
            }
            SlotAdmit::Start => {}
        }
        let greeting = if browser {
            self.pages.insert((verified.controller.clone(), verified.page.clone()), verified.retain_until());
            let caps = match &proxied {
                Some(proxied) => proxied.caps(self.view_only),
                None => self.browser_caps(),
            };
            vec![Message::Hello { version: wire::PROTOCOL_VERSION, caps }]
        } else {
            vec![session::ai::hello()]
        };
        let sign = if let Some(mac) = answer_mac {
            mac
        } else if let Some(transport) = &self.transport {
            transport.answer_signer(&self.cfg.id, &session)
        } else {
            return self.refuse(&session, Reason::Auth);
        };
        let ice = ice.as_slice();
        let params = session::Params { session: session.clone(), sdp: sdp.clone(), stun: peer::stun::urls(ice), turn: peer::turn::servers(ice), out: self.out_tx.clone(), updates: self.updates_tx.clone(), sign, greeting };
        let workspace = (browser && features.browser && proxied.is_none()).then(|| {
            let lease = self.terminal.as_ref().expect("a workspace was admitted").admit_browser(BrowserAdmission {
                id: session.clone(), name: name.clone(), cred: verified.controller.clone(),
                user: self.workspace_state.user,
            });
            let page = self.transfers.admit(&verified.controller, &verified.page, &session, verified.retain_until());
            crate::platform::WorkspaceSession {
                lease, page, browser: self.browser.as_ref().unwrap().clone(),
                #[cfg(desktop_host)]
                unlock: self.workspace_unlock.clone(),
                #[cfg(desktop_host)]
                audit: self.audit.clone(),
            }
        });
        let tx = if browser {
            let mut params = params;
            let greeting = std::mem::take(&mut params.greeting);
            let desktop = match &proxied {
                Some(proxied) => Some(crate::platform::DeskParams {
                    session: session.clone(), offer: sdp, platform: proxied.platform.clone(), view_only: self.view_only,
                    takes_files: proxied.has(wire::caps::FILES), sound: false, share: None,
                }),
                None => self.desktop.as_ref().map(|desktop| crate::platform::DeskParams {
                    session: session.clone(), offer: sdp, platform: desktop.platform.clone(), view_only: self.view_only,
                    takes_files: features.desk_caps(false).iter().any(|cap| cap == wire::caps::FILES), sound: self.sound, share: Some(self.share_tx.clone()),
                }),
            };
            // Whose apps, elements and log the browser may ask for.
            let inspected = match &proxied {
                Some(proxied) => Some(proxied.workspace.clone()),
                None => self.workspace.clone().filter(|_| features.tool("app_list").is_some()),
            };
            let id = session.clone();
            session::spawn(params, |own| session::browser::Browser::new(id, workspace, own, greeting, desktop, inspected))
        } else {
                let client = Arc::new(ClientIdentity { device: verified.controller.clone(), name: name.clone() });
                let gate = gate::Gate::new(self.audit.clone(), client.clone(), session.clone(), self.access.clone());
                let tunnels = Arc::new(crate::tools::tunnel::Tunnels::new(verified.controller.clone(), self.access.clone()));
                let updates = self.updates_tx.clone();
                let acting = Box::new(move |device: &str| { let _ = updates.send(SessionUpdate::AiActing(device.into())); });
                let updates = self.updates_tx.clone();
                let marks: crate::tools::Marks = Arc::new(move |device: &str, mark| { let _ = updates.send(SessionUpdate::AiMark(device.into(), mark)); });
                let platform = self.desktop.as_ref().map(|d| d.platform.clone());
                self.publish_ai_sessions(Some((session.clone(), verified.controller.clone())));
                let ctx = crate::tools::Session {
                    facts: self.facts.clone(), client, session: session.clone(),
                    platform,
                    replies: self.desktop.as_ref().map(|d| d.router.replies.clone()).unwrap_or_default(),
                    workspace: self.workspace.clone(), tunnels: tunnels.clone(),
                    admin: self.admin.clone(), audit: self.audit.clone(),
                    terminals: self.terminal.as_ref().map(Terminals::ai_handle),
                    devices: self.devices.clone(),
                    marks: Some(marks),
                };
                let screen = self.screen.clone();
                session::spawn(params, move |own| session::ai::Ai::new(crate::mcp::spawn(features, gate, ctx, screen, acting, own.clone()), session::ai::IDLE, tunnels, own))
        };
        self.session_logins.insert(session.clone(), login);
        let entry = Entry { id: session, name, user, controller: verified.controller, page: verified.page, since: crate::auth::unix_now(), handle: tx };
        if browser {
            if let Some(proxied) = proxied {
                self.session_devices.insert(entry.id.clone(), proxied.clone());
                self.device_desks.entry(proxied.id.clone()).or_insert_with(|| DeviceDesk { seat: Registry::default(), device: proxied });
            }
            self.workspaces.start(entry);
        } else {
            eprintln!("session started by {:?} (AI)", entry.name);
            self.sessions.ai.start(entry);
        }
        self.status_changed();
    }

    /// Returns whether the message requests a vitals sample.
    fn on_message(&mut self, text: &str) -> bool {
        let Ok(m) = serde_json::from_str::<Value>(text) else { return false };
        let session = m["session"].as_str().unwrap_or_default().to_owned();
        match m["type"].as_str().unwrap_or_default() {
            "host-authority" => {
                let Ok(Wire::HostAuthority { status, epoch, logins, grants }) = serde_json::from_value::<Wire>(m) else { return false };
                let Ok(status) = serde_json::from_value::<KeyStatus>(Value::String(status)) else { return false };
                // The signaling socket carries no queue: the key sync fetches it.
                let snapshot = Snapshot {
                    status, epoch: epoch.unwrap_or_default(), logins: logins.into_iter().collect(),
                    grants: grants.into_iter().collect(), queue: Vec::new(),
                };
                if let Some(enrollment) = &self.cfg.enrollment {
                    self.reconcile_authority(enrollment.live_authority(&snapshot));
                    self.apply_key_latch(snapshot.status);
                    self.key_online = true;
                    self.request_key_sync();
                }
            }
            "key-state" => self.request_key_sync(),
            "host-revocation" => {
                if let Ok(Wire::HostRevocation { logins, grants, reset }) = serde_json::from_value(m) {
                    self.request_key_sync();
                    if reset {
                        self.apply_key_latch(KeyStatus::SignInAgain);
                    } else {
                        let mut authority = std::mem::take(&mut self.authority);
                        for login in logins { authority.logins.remove(&login); }
                        for grant in grants { authority.grants.remove(&grant); }
                        self.reconcile_authority(authority);
                    }
                }
            }
            "host-removed" => {
                self.request_key_sync();
                self.apply_key_latch(KeyStatus::Removed);
            }
            "challenge" => self.on_challenge(&m),
            // A malformed offer is refused; it has used up its session's nonce.
            "offer" => match serde_json::from_value::<Wire>(m) {
                Ok(offer @ Wire::Offer { .. }) => self.on_offer(offer),
                _ => {
                    self.nonces.discard(&session);
                    self.refuse(&session, Reason::Auth);
                }
            },
            "restart" => {
                let Ok(Wire::Restart { login, epoch, sdp, ice, .. }) = serde_json::from_value::<Wire>(m) else { return false };
                if self.session_logins.get(&session).is_some_and(|held| *held != login) {
                    self.refuse(&session, Reason::Auth);
                    return false;
                }
                if let Some(cur) = self.entry(&session) {
                    let _ = cur.handle.send(SessionEvent::Negotiate { sdp, epoch, ice: Some(ice) });
                }
            }
            "candidate" => {
                let Ok(Wire::Candidate { candidate, .. }) = serde_json::from_value::<Wire>(m) else { return false };
                if let Some(cur) = self.entry(&session).filter(|_| !candidate.candidate.is_empty()) {
                    let _ = cur.handle.send(SessionEvent::RemoteCandidate(candidate.candidate));
                }
            }
            // The browser ends its session through the server (its channel never opened, or
            // cannot carry it now).
            "bye" => {
                if let Some(cur) = self.entry(&session) {
                    let reason = serde_json::from_value(m["reason"].clone()).unwrap_or(Reason::Left);
                    let _ = cur.handle.send(SessionEvent::PeerBye(reason));
                }
            }
            "thumbs" => {
                if let Ok(Wire::Thumbs { on, vitals }) = serde_json::from_value(m) {
                    let sample = on && vitals == Some(true) && self.machine.is_some();
                    if self.remote_enabled() {
                        self.previews_pending = false;
                        if on {
                            self.start_previews();
                        } else if let Some(desk) = &self.desktop {
                            desk.platform.thumbnails(false);
                        }
                        return sample;
                    }
                    self.previews_pending = on;
                    self.vitals_pending |= sample;
                }
            }
            // Who this computer belongs to, for the panel.
            "account" => {
                if let Ok(Wire::Account { user, display }) = serde_json::from_value::<Wire>(m.clone()) {
                    self.set_account(crate::config::Account { user, display });
                }
            }
            "locate" => self.on_locate(&m),
            "relay-list" => self.on_relay_list(m),
            "ai-control" => {
                if let Ok(Wire::AiControl { session, action }) = serde_json::from_value(m) { self.on_ai_control(session, action); }
            }
            "linked-use" => {
                if let Ok(Wire::LinkedUse { device, usage }) = serde_json::from_value(m) {
                    self.change_ai_access(|access| { access.linked.insert(device, usage); });
                }
            }
            "release" => {
                if let Ok(Wire::Release { device, by }) = serde_json::from_value(m) { self.on_release(&device, by); }
            }
            // A browser of the account reads what AI clients did here, a page at a time.
            "auditreq" if self.remote_enabled() => {
                if let Ok(Wire::AuditRequest { probe, query }) = serde_json::from_value::<Wire>(m.clone()) {
                    let mut q: crate::audit::Query = serde_json::from_value(query).unwrap_or_default();
                    q.limit = q.limit.clamp(1, 200);
                    let page = serde_json::to_value(self.audit.calls(&q, &self.cfg.id)).expect("a page serializes");
                    self.send(&Wire::Audit { probe, page });
                }
            }
            _ => {}
        }
        false
    }

    /// A browser or AI client of the account says where it runs: answered `here` when that is
    /// this computer (`peer::here`). Looking takes up to a second, so not on this thread.
    fn on_locate(&self, m: &Value) {
        let Ok(Wire::Locate { probe, place }) = serde_json::from_value::<Wire>(m.clone()) else { return };
        let out = self.out_tx.clone();
        let _ = std::thread::Builder::new().name("locate".into()).spawn(move || {
            if peer::here::any_here(&place) {
                let _ = out.send(serde_json::to_string(&Wire::Here { probe }).expect("signal serializes"));
            }
        });
    }

    fn on_relay_list(&self, m: Value) {
        let Ok(Wire::RelayList { probe, relays }) = serde_json::from_value::<Wire>(m) else { return };
        let out = self.out_tx.clone();
        let _ = std::thread::Builder::new().name("relay-rtt".into()).spawn(move || {
            let addresses: Vec<_> = relays.into_iter().filter_map(|(id, addr)| Some((id, addr.parse().ok()?))).collect();
            let times = peer::stun::measure(addresses.iter().map(|(_, addr)| *addr));
            let rtts = addresses.into_iter().filter_map(|(id, addr)| Some((id, times.get(&addr)?.as_millis() as u32))).collect();
            let _ = out.send(serde_json::to_string(&Wire::RelayRtts { probe, rtts }).expect("signal serializes"));
        });
    }

    fn on_update(&mut self, u: SessionUpdate) {
        match u {
            SessionUpdate::Established(id) => {
                let established = self.sessions.ai.established(&id)
                    || self.workspaces.established(&id);
                if established {
                    self.status_changed();
                }
            }
            SessionUpdate::Ended(id) => self.on_ended(&id),
            SessionUpdate::PathChanged(id, lost_at) => {
                if let Some(desk) = self.desk_seat(&id) {
                    desk.seat.path_changed(&id, lost_at.is_some());
                }
                if let Some(terminal) = &self.terminal {
                    terminal.path_changed(&id, lost_at);
                }
            }
            #[cfg(desktop_host)]
            SessionUpdate::WorkspaceUnlocked => self.wake_workspaces(),
            SessionUpdate::TerminalChanged => {
                self.wake_workspaces();
                self.status_changed();
            }
            SessionUpdate::TerminalPresentation => {
                self.report();
                if self.attention_changed() { self.status_changed(); }
            }
            SessionUpdate::DeskOpen { id, view, display, force } => self.open_desk(&id, view, display, force),
            SessionUpdate::Tools { id, terminal, files } => {
                if self.workspaces.tools(&id, terminal, files) { self.report(); }
            }
            // An AI client's session is not among them: it shows wherever it runs.
            SessionUpdate::Here(id) => {
                if self.workspaces.mark_here(&id) { self.report(); }
            }
            SessionUpdate::AiActing(device) => self.on_ai_acting(device),
            SessionUpdate::AiMark(device, mark) => {
                if let Some(entry) = self.seat_of(&device).and_then(|seat| seat.current()) {
                    let _ = entry.handle.send(SessionEvent::AiMark(mark));
                }
            }
            SessionUpdate::DeskHeld(id) => {
                if self.desk_seat(&id).is_some_and(|desk| desk.seat.hold(&id)) {
                    if !self.session_devices.contains_key(&id) { self.note = None; }
                    self.status_changed();
                }
            }
            SessionUpdate::DeskRelease(id) => {
                if self.release_desk(&id, Some((wire::control::DeskCloseReason::Left, None)), true) { self.status_changed(); }
            }
        }
    }

    fn on_ended(&mut self, session: &str) {
        self.session_logins.remove(session);
        if let Some(terminal) = &self.terminal {
            terminal.end(session, TerminalRelease::Lost(Instant::now()));
        }
        // The replaced session has said goodbye: the status may name its successor now.
        let pending = self.replaced.len();
        self.replaced.retain(|r| r != session);
        let desk = self.release_desk(session, None, true);
        self.session_devices.remove(session);
        self.device_desks.retain(|_, desk| self.session_devices.values().any(|device| Arc::ptr_eq(device, &desk.device)));
        if self.release_ai(session) || self.workspaces.ended(session) || desk || self.replaced.len() != pending { self.status_changed(); }
    }

    fn release_ai(&mut self, id: &str) -> bool {
        if !self.sessions.ai.ended(id) { return false; }
        self.publish_ai_sessions(None);
        true
    }

    /// Whose input the host's own desktop and its proxied devices carry out besides the holder's:
    /// of the AI sessions here, and the one `joining` (its id and client), those that may act there.
    fn publish_ai_sessions(&self, joining: Option<(String, String)>) {
        let access = self.access.clone();
        let sessions: Vec<_> = self.sessions.ai.entries().map(|entry| (entry.id.clone(), entry.controller.clone())).chain(joining).collect();
        let may_act = move |device: &str| {
            let access = gate::read(&access);
            sessions.iter().filter(|(_, client)| access.acts(client, device)).map(|(id, _)| id.clone()).collect::<Vec<_>>()
        };
        if let Some(desktop) = &self.desktop {
            let own = gate::read(&self.access).host.clone();
            desktop.platform.ai_sessions(may_act(&own));
        }
        if let Some(devices) = &self.devices {
            devices.ai_sessions(Arc::new(may_act));
        }
    }

    /// The seat of the device a session is for; None when that device has no desk here now.
    fn desk_seat(&mut self, session: &str) -> Option<DeskSeat<'_>> {
        if let Some(device) = self.session_devices.get(session) {
            let desk = self.device_desks.get_mut(&device.id).filter(|desk| Arc::ptr_eq(&desk.device, device))?;
            return Some(DeskSeat { seat: &mut desk.seat, router: &desk.device.router, platform: &*desk.device.platform });
        }
        let desktop = self.desktop.as_ref()?;
        Some(DeskSeat { seat: &mut self.sessions.desk, router: &desktop.router, platform: &*desktop.platform })
    }

    fn open_desk(&mut self, id: &str, view: types::View, display: Option<String>, force: bool) {
        use wire::control::{DeskCloseReason, DeskRefusal};
        let Some(mut entry) = self.workspaces.get(id).cloned() else { return };
        if self.remote_refusal().is_some() { return; }
        let own = !self.session_devices.contains_key(id);
        let refusal = match &self.desktop {
            _ if !own => None,
            None => Some(DeskRefusal::NoDesktop),
            Some(desktop) if !(desktop.can_host)() => Some(DeskRefusal::Permissions),
            _ => None,
        };
        let device = self.session_device(id).to_owned();
        let holder = self.desk_seat(id).and_then(|desk| desk.seat.conflict(id, force, Instant::now()));
        // Whoever holds the physical device through its other entry is asked for, too.
        let elsewhere = !force && gate::read(&self.access).linked.get(&device) == Some(&types::LinkUse::Held)
            && self.desk_seat(id).is_some_and(|desk| desk.seat.get(id).is_none());
        if let Some(why) = refusal.or_else(|| (holder.is_some() || elsewhere).then_some(DeskRefusal::Active)) {
            let _ = entry.handle.send(SessionEvent::DeskMessage(Message::DeskRefused { why, holder }));
            return;
        }
        let Some(desk) = self.desk_seat(id) else { return };
        if desk.seat.get(id).is_none() {
            if let Some(old) = desk.seat.current().map(|entry| entry.id.clone()) {
                self.release_desk(&old, Some((DeskCloseReason::Taken, Some(entry.name.clone()))), false);
            }
            let Some(desk) = self.desk_seat(id) else { return };
            *desk.router.desk.lock().unwrap() = Some(entry.handle.clone());
            desk.platform.desk_claim(id.into());
            entry.since = crate::auth::unix_now();
            if own { self.note = None; }
        }
        let Some(desk) = self.desk_seat(id) else { return };
        let activity = desk.seat.start(entry.clone());
        let clip_share = self.clip_share && self.session_devices.get(id).is_none_or(|device| device.has(wire::caps::CLIPBOARD));
        let _ = entry.handle.send(SessionEvent::DeskGranted { view, display, clip_share, activity });
        self.status_changed();
    }

    fn release_desk(&mut self, id: &str, message: Option<(wire::control::DeskCloseReason, Option<String>)>, lock: bool) -> bool {
        let own = !self.session_devices.contains_key(id);
        let Some(desk) = self.desk_seat(id) else { return false };
        let Some(entry) = desk.seat.get(id).cloned() else { return false };
        desk.seat.ended(id);
        *desk.router.desk.lock().unwrap() = None;
        desk.platform.video_stop(id);
        if let Some((reason, by)) = message {
            let _ = entry.handle.send(SessionEvent::DeskMessage(Message::DeskClosed { reason, by }));
        }
        if own {
            self.note = None;
            self.display = None;
            if lock && self.auto_lock && !self.quit { self.lock_session(); }
        }
        true
    }

    /// Events from the platform for the host itself. Thumbnails go out on `ws` when connected.
    fn on_platform(&mut self, e: PlatformEvent, ws: Option<&mut Socket>) -> Result<()> {
        let e = match e {
            PlatformEvent::CaptureUpdate { session, event, .. }
                if self.sessions.desk.current().is_some_and(|entry| entry.id == session) => *event,
            PlatformEvent::CaptureUpdate { .. } => return Ok(()),
            other => other,
        };
        match e {
            PlatformEvent::Thumbnail { display, jpeg } if self.overview_allowed() => {
                if let Some(ws) = ws {
                    use base64::Engine;
                    let data = base64::engine::general_purpose::STANDARD.encode(&jpeg.0);
                    ws.send(WsMessage::text(serde_json::to_string(&Wire::Thumb { screen: display, device: None, data })?))?;
                }
            }
            // A display plugged in or out: the controller's detail page shows the new layout.
            PlatformEvent::DisplaysChanged(list) => {
                if list != self.displays {
                    self.displays = list;
                    self.status_changed();
                }
            }
            PlatformEvent::Desktop(d) => {
                if self.desk != Some(d) {
                    self.desk = Some(d);
                    self.report();
                }
            }
            PlatformEvent::Capturing { current, .. } => {
                if self.display.as_ref() != Some(&current) {
                    self.display = Some(current);
                    self.report();
                }
            }
            PlatformEvent::TransferNote(note) => {
                self.note = note.map(|n| (n.text, n.folder));
                self.report();
            }
            _ => {}
        }
        Ok(())
    }

    fn on_control(&mut self, c: Control) {
        match c {
            Control::WorkspaceChanged(state) => {
                if self.update_workspace(state) { self.status_changed(); }
            }
            #[cfg(windows)]
            Control::ConsoleWorkspaceChanged(state, identity) => self.refresh_presence(None, Some((state, identity)), None),
            #[cfg(windows)]
            Control::PanelsChanged(panels) => self.refresh_presence(None, None, Some(panels)),
            #[cfg(windows)]
            Control::ConsoleAgent(session, ready) => {
                self.console_agent = Some((session, ready));
                self.ready_console_agent();
            }
            // The panel's Disconnect is the person's session.
            Control::Disconnect => {
                if let Some(id) = self.sessions.desk.current().map(|entry| entry.id.clone()) {
                    self.release_desk(&id, Some((wire::control::DeskCloseReason::Ended, None)), true);
                    self.status_changed();
                }
            }
            Control::DisconnectAi(id) => {
                if self.sessions.ai.get(&id).is_some() { self.end_session(&id, End::plain(Reason::Ended)); }
            }
            Control::DisconnectWorkspace(id) => {
                if self.workspaces.get(&id).is_some() {
                    self.end_session(&id, End::plain(Reason::Ended));
                    if self.release_desk(&id, None, true) { self.status_changed(); }
                }
            }
            Control::SetLockedAccess(on) => {
                self.cfg.locked_access = on;
                if let Some(terminal) = &self.terminal {
                    terminal.workspace_changed(self.workspace_state, on);
                    self.wake_workspaces();
                }
                self.status_pending = true;
            }
            Control::SetReopenTerminals(on) => {
                if let Some(terminal) = &self.terminal { terminal.set_reopen(on); }
            }
            Control::SetAutoLock(on) => {
                self.auto_lock = on;
                if let Some(desk) = &self.desktop {
                    desk.platform.auto_lock(on);
                }
            }
            Control::SetSound(on) => {
                self.sound = on;
                if self.desktop.is_some() {
                    for entry in self.workspaces.entries() {
                        let _ = entry.handle.send(SessionEvent::Sound(on));
                    }
                    // A connection carries sound only when its offer began with it: one open now
                    // hears that it went, and a later one that it is back.
                    if on { self.hello_pending = true; } else { self.announce_caps(); }
                }
            }
            Control::SetClipShare(on) => self.set_clip_share(on),
            Control::SetRemoteAccess(on) => self.set_remote_access(on),
            Control::SetAutoStart(on) => {
                if let Some(desk) = &self.desktop {
                    desk.platform.autostart(on);
                }
            }
            Control::StopAi => {
                let stopped = self.cfg.enrollment.as_mut().is_some_and(Enrollment::stop_ai);
                if stopped {
                    self.retire_sessions(Reason::AiOff, |_, seat, _| seat == Some(Seat::Ai));
                    self.save_ai_stop();
                    self.publish_status();
                } else {
                    self.status_changed();
                }
            }
            Control::Report => self.report(),
            Control::DevicesChanged => {
                self.retire_lost_devices();
                self.status_changed();
            }
            Control::ServerAnnounced => {}
            #[cfg(target_os = "android")]
            Control::DeskChanged => self.announce_caps(),
            #[cfg(target_os = "macos")]
            Control::ClearAccount(reply) => {
                let workspaces = self.account_workspaces();
                let done = reply.0.clone();
                let worker = std::thread::Builder::new().name("account-cleanup".into()).spawn(move || {
                    let _ = done.send(clear_workspaces(workspaces));
                });
                if let Err(error) = worker {
                    let _ = reply.0.send(Err(error).context(crate::i18n::t("err.account_cleanup")));
                }
            }
            #[cfg(desktop_host)]
            Control::ClearAccountAndQuit => {
                self.clear_account = true;
                self.on_control(Control::Quit);
            }
            Control::Quit => {
                self.quit = true;
                if let Some(terminal) = &mut self.terminal {
                    terminal.stop();
                }
                self.retire_sessions(Reason::Ended, |_, _, _| true);
            }
        }
    }

    #[cfg(desktop_host)]
    fn account_workspaces(&mut self) -> [Option<Arc<dyn crate::workspace::Workspace>>; 2] {
        self.transfers.clear();
        self.pages.clear();
        [self.workspace.clone(), self.admin.clone()]
    }

    /// Revokes everything a remote connection can keep.
    fn close_remote(&mut self, reason: Reason) {
        self.nonces = Nonces::default();
        self.pages.clear();
        self.retire_sessions(reason, |_, _, _| true);
        if let Some(terminal) = &self.terminal {
            if reason == Reason::RemoteOff { terminal.retain_unlocks(|_| false); }
            terminal.release_reservations();
        }
        self.transfers.clear();
        if let Some(desk) = &self.desktop {
            desk.platform.thumbnails(false);
        }
    }

    /// Locks the person's session from their own workspace, the process Windows lets lock it.
    fn lock_session(&self) {
        let Some(workspace) = self.workspace.clone() else { return };
        std::thread::spawn(move || {
            if let Err(e) = workspace.call(Op::LockScreen) {
                eprintln!("cannot lock: {:?}", e.message);
            }
        });
    }

    fn set_remote_access(&mut self, on: bool) {
        self.remote_access = on;
        if !on {
            self.close_remote(Reason::RemoteOff);
            for workspace in [&self.workspace, &self.admin].into_iter().flatten() {
                crate::workspace::stop_programs(workspace.clone());
            }
            if let Some(devices) = &self.devices { devices.stop_programs(|_| true); }
        }
        self.status_changed();
    }

    /// The shared clipboard switched: the session in progress follows at once, the panel shows it.
    fn set_clip_share(&mut self, on: bool) {
        self.clip_share = on;
        let devices = self.device_desks.values().filter(|desk| desk.device.has(wire::caps::CLIPBOARD)).map(|desk| &desk.seat);
        for holder in std::iter::once(&self.sessions.desk).chain(devices).filter_map(|seat| seat.current()) {
            let _ = holder.handle.send(SessionEvent::ClipShare(on));
        }
        self.report();
    }

    /// The controlling browser switched it: it is the computer's setting, saved like the panel's.
    /// A change comes back from the settings (`SetClipShare`); a switch to what it already is
    /// is answered at once, so the browser shows it.
    fn browser_set_clip_share(&mut self, on: bool) {
        if self.key_worker.is_some() {
            self.pending_clip_share = Some(on);
            return;
        }
        if let Err(e) = self.settings.handle(PanelRequest::ClipShare(on)) {
            eprintln!("{e:#}");
        }
        if self.clip_share == on {
            self.set_clip_share(on);
        }
    }
}

type Socket = WebSocket<MaybeTlsStream<TcpStream>>;

fn tcp(ws: &Socket) -> &TcpStream {
    match ws.get_ref() {
        MaybeTlsStream::Plain(s) => s,
        MaybeTlsStream::NativeTls(s) => s.get_ref(),
        _ => unreachable!("signaling uses plain TCP or native TLS"),
    }
}

/// How long after an AI client's last act on a device's screen the status still names it: the
/// other entry of the same phone takes no AI input meanwhile.
const AI_ACTING: Duration = Duration::from_secs(30);

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Default)]
struct Connecting {
    cancelled: bool,
    socket: Option<TcpStream>,
}

fn time_left(deadline: Instant) -> std::io::Result<Duration> {
    deadline.checked_duration_since(Instant::now()).filter(|left| !left.is_zero())
        .ok_or_else(|| std::io::Error::new(ErrorKind::TimedOut, "signaling connection timed out"))
}

fn connect(cfg: &Config, deadline: Instant, attempt: &Mutex<Connecting>) -> Result<Socket> {
    let connection = cfg.connection()?;
    let ws = connection.websocket_with_tcp(&format!("/ws/host?id={}&v={}", cfg.id, wire::PROTOCOL_VERSION), |req| {
        req.headers_mut().insert("Authorization", format!("Bearer {}", cfg.token).parse().context("token header")?);
        Ok(())
    }, |host, port| {
        let mut error = None;
        for addr in (host, port).to_socket_addrs().context("resolve signaling hostname")? {
            if attempt.lock().unwrap().cancelled {
                anyhow::bail!("signaling connection cancelled");
            }
            match TcpStream::connect_timeout(&addr, time_left(deadline)?) {
                Ok(stream) => {
                    let left = time_left(deadline)?;
                    stream.set_read_timeout(Some(left))?;
                    stream.set_write_timeout(Some(left))?;
                    let mut attempt = attempt.lock().unwrap();
                    anyhow::ensure!(!attempt.cancelled, "signaling connection cancelled");
                    attempt.socket = Some(stream.try_clone()?);
                    return Ok(stream);
                }
                Err(e) => error = Some(e),
            }
        }
        Err(error.context("signaling hostname resolved to no addresses")?.into())
    });
    if let Err(error) = &ws {
        if matches!(error.downcast_ref::<tungstenite::Error>(), Some(tungstenite::Error::Http(_))) {
            if let Ok(left) = time_left(deadline) {
                let http = connection.http(ureq::builder().redirects(0).timeout(left.min(Duration::from_secs(3))))?;
                let response = http.get(&connection.url("/api/host/sync"))
                    .query("id", &cfg.id).set("Authorization", &format!("Bearer {}", cfg.token)).call();
                if let Err(missing @ ureq::Error::Status(404, _)) = response {
                    return Err(missing.into());
                }
            }
        }
    }
    let ws = ws?;
    tcp(&ws).set_write_timeout(Some(alive::WRITE_TIMEOUT))?;
    // A blocking TLS write can also need to read, so bound that wait too.
    tcp(&ws).set_read_timeout(Some(alive::WRITE_TIMEOUT))?;
    Ok(ws)
}

/// Wait on the control queue and the result together. Shutting down the registered socket
/// interrupts both TLS and HTTP upgrade, even if the peer keeps sending partial data.
fn await_connection(host: &mut Host, q: &Queues, timeout: Duration) -> Result<Option<Socket>> {
    let deadline = Instant::now() + timeout;
    let poller = Arc::new(Poller::new()?);
    q.wake.attach(&poller);
    let (done, result) = q.wake.channel();
    let attempt = Arc::new(Mutex::new(Connecting::default()));
    let worker = attempt.clone();
    let cfg = host.cfg.clone();
    std::thread::Builder::new().name("signal-connect".into()).spawn(move || {
        let _ = done.send(connect(&cfg, deadline, &worker));
    })?;

    let outcome = (|| {
        let mut events = Events::new();
        loop {
            let first = match q.control.try_recv() {
                Ok(control) => Some(control),
                Err(TryRecvError::Empty) => None,
                Err(TryRecvError::Disconnected) => Some(Control::Quit),
            };
            q.drain_local(host, first);
            if host.quit {
                return Ok(None);
            }
            let left = time_left(deadline)?;
            match result.try_recv() {
                Ok(result) => return result.map(Some),
                Err(TryRecvError::Disconnected) => anyhow::bail!("signaling connection worker stopped"),
                Err(TryRecvError::Empty) => {}
            }
            poller.wait(&mut events, Some(left))?;
        }
    })();
    let mut attempt = attempt.lock().unwrap();
    attempt.cancelled = true;
    if let Some(socket) = attempt.socket.take().filter(|_| !matches!(&outcome, Ok(Some(_)))) {
        let _ = socket.shutdown(Shutdown::Both);
    }
    outcome
}

struct Connection<'a> {
    ws: &'a mut Socket,
    poller: Arc<Poller>,
}

const READABLE: Event = Event::readable(0);

impl<'a> Connection<'a> {
    fn register(ws: &'a mut Socket, wake: &Waker) -> Result<Self> {
        let poller = Arc::new(Poller::new()?);
        // SAFETY: the connection borrows the socket until Drop deregisters it.
        unsafe { poller.add(tcp(ws), READABLE)? };
        let connection = Self { ws, poller };
        wake.attach(&connection.poller);
        Ok(connection)
    }
}

impl Drop for Connection<'_> {
    fn drop(&mut self) {
        if let Err(e) = self.poller.delete(tcp(self.ws)) {
            eprintln!("cannot deregister signaling socket: {e}");
        }
    }
}

/// The control receiver and the shared wake handle for this host's queues.
pub struct Controls {
    rx: Receiver<Control>,
    wake: Waker,
    sender: WeakWake<Control>,
}

pub fn control_channel() -> (Wake<Control>, Controls) {
    let wake = Waker::default();
    let (tx, rx) = wake.channel();
    let sender = tx.downgrade();
    (tx, Controls { rx, wake, sender })
}

struct Queues {
    wake: Waker,
    out: Receiver<String>,
    updates: Receiver<SessionUpdate>,
    platform: Option<Receiver<PlatformEvent>>,
    control: Receiver<Control>,
    share: Receiver<bool>,
    keys: Receiver<KeySync>,
}

impl Queues {
    fn drain_control(&self, host: &mut Host, first: Option<Control>) -> bool {
        let mut announced = false;
        for c in first.into_iter().chain(self.control.try_iter()) {
            announced |= c == Control::ServerAnnounced;
            host.on_control(c);
        }
        #[cfg(windows)]
        host.refresh_presence(None, None, None);
        announced
    }

    fn on_message(&self, host: &mut Host, text: &str) -> bool {
        self.drain_control(host, None);
        !host.quit && host.on_message(text)
    }

    /// What can be handled without the server.
    fn drain_local(&self, host: &mut Host, first: Option<Control>) -> bool {
        host.transfers.expire(Instant::now());
        host.expire_ai_acting(Instant::now());
        let announced = self.drain_control(host, first);
        while let Ok(u) = self.updates.try_recv() {
            host.on_update(u);
        }
        #[cfg(windows)]
        host.ready_console_agent();
        while let Ok(on) = self.share.try_recv() {
            host.browser_set_clip_share(on);
        }
        for event in self.keys.try_iter() {
            host.on_key_sync(event);
        }
        host.start_key_sync();
        announced
    }

    fn wait_for_retry(&self, host: &mut Host, deadline: Instant) {
        while !host.quit {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            let first = match self.control.recv_timeout(left.min(Duration::from_millis(200))) {
                Ok(c) => Some(c),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => Some(Control::Quit),
            };
            let announced = self.drain_local(host, first);
            // Displays and notes still count offline; thumbnails have nowhere to go.
            for e in self.platform.iter().flat_map(Receiver::try_iter) {
                let _ = host.on_platform(e, None);
            }
            if announced {
                break;
            }
        }
    }
}

fn serve(ws: &mut Socket, host: &mut Host, q: &Queues) -> Result<()> {
    let connection = Connection::register(ws, &q.wake)?;
    let ws = &mut *connection.ws;
    let poller = &connection.poller;
    let mut events = Events::new();
    ws.send(WsMessage::text(serde_json::to_string(&host.hello())?))?;
    host.start_signaling();
    let mut alive = alive::Alive::new(Instant::now());
    let mut sampling_here = false;
    let mut sample_requested = false;
    loop {
        tcp(ws).set_nonblocking(true)?;
        let read = match ws.read() {
            Ok(m) => {
                let now = Instant::now();
                alive.heard(now);
                match m {
                    WsMessage::Text(t) => {
                        sample_requested |= q.on_message(host, t.as_str()) && !sampling_here;
                    }
                    WsMessage::Pong(payload) => {
                        alive.pong(&payload, now);
                        host.update_rtt(alive.rtt());
                    }
                    _ => {}
                }
                true
            }
            Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock => false,
            Err(e) => return Err(e.into()),
        };
        // Blocking sends and flushes use WRITE_TIMEOUT, including tungstenite's automatic
        // replies. This keeps the write deadline without juggling partial WebSocket or TLS writes.
        tcp(ws).set_nonblocking(false)?;
        let now = Instant::now();
        match alive.due(now) {
            alive::Due::Nothing => {}
            alive::Due::Ping => ws.send(WsMessage::Ping(alive.ping_payload(now).to_vec().into()))?,
            alive::Due::Gone => anyhow::bail!("the server said nothing for {}s", alive::SILENT.as_secs()),
        }
        q.drain_local(host, None);
        sample_requested |= host.serve_pending_overview() && !sampling_here;
        if let Some(samples) = &host.sampling {
            let result = samples.try_recv();
            if !matches!(result, Err(TryRecvError::Empty)) {
                host.sampling = None;
                // A sample from an old connection must never be sent on its replacement.
                if std::mem::take(&mut sampling_here) && host.overview_allowed() {
                    if let Ok(Some(sample)) = result {
                        ws.send(WsMessage::text(serde_json::to_string(&sample.message())?))?;
                    }
                }
            }
        }
        // If a worker survived a reconnect, wait for it before sampling for this socket.
        if sample_requested && !host.overview_allowed() {
            sample_requested = false;
        }
        if sample_requested && host.sampling.is_none() {
            sample_requested = false;
            let (tx, rx) = q.wake.channel();
            if Sample::request(tx).is_ok() {
                host.sampling = Some(rx);
                sampling_here = true;
            }
        }
        for e in q.platform.iter().flat_map(Receiver::try_iter) {
            host.on_platform(e, Some(ws))?;
        }
        while let Ok(m) = q.out.try_recv() {
            ws.send(WsMessage::text(m))?;
        }
        if let Some(hello) = host.take_hello() {
            ws.send(WsMessage::text(serde_json::to_string(&hello)?))?;
        }
        if let Some(status) = host.take_status() {
            ws.send(WsMessage::text(serde_json::to_string(&status)?))?;
        }
        ws.flush()?;
        if host.quit && !host.has_sessions() {
            return Ok(());
        }

        // Keep the same processing order for each message. Read again before sleeping because
        // tungstenite and native TLS can hold data after the underlying socket stops being readable.
        if !read {
            if !events.is_empty() {
                poller.modify(tcp(ws), READABLE)?;
                events.clear();
            }
            let deadline = host.key_retry_at.filter(|_| host.key_worker.is_none())
                .map_or_else(|| alive.next_deadline(), |when| when.min(alive.next_deadline()));
            let deadline = host.transfers.next_deadline().into_iter()
                .chain(host.ai_acted.values().map(|at| *at + AI_ACTING)).fold(deadline, Instant::min);
            poller.wait(&mut events, Some(deadline.saturating_duration_since(Instant::now())))?;
        }
    }
}

impl Host {
    fn has_sessions(&self) -> bool {
        !self.replaced.is_empty() || self.entries().next().is_some()
    }

    /// The host as it starts: offline, nobody in control, with the trust store of `cfg`'s
    /// folder (None refuses every offer).
    fn new(p: Params, transport: Option<TransportKey>, controls: Controls) -> (Host, Queues) {
        let Params { cfg, view_only, desktop, browser, notify, settings, workspace, admin, devices,
            #[cfg(windows)]
            panel_presence,
            #[cfg(windows)]
            workspace_verifier,
            #[cfg(desktop_host)]
            local_terminals,
        } = p;
        let Controls { rx: control, wake, sender } = controls;
        let devices = devices.and_then(|dir| crate::devices::Devices::start(&dir, Arc::new(move || {
            if let Some(tx) = sender.upgrade() {
                let _ = tx.send(Control::DevicesChanged);
            }
        })).map(Arc::new).map_err(|e| eprintln!("proxied devices unavailable: {e:#}")).ok());
        let (out_tx, out) = wake.channel();
        let (updates_tx, updates) = wake.channel();
        let (share_tx, share) = wake.channel();
        let (key_tx, keys) = wake.channel();
        let (desktop, platform_events) = desktop.map(|d| {
            let (router, events) = Router::spawn(d.events, &wake);
            d.platform.auto_lock(cfg.auto_lock);
            (Desktop { features: d.features, platform: d.platform, router, can_host: d.can_host }, events)
        }).unzip();
        let initial_workspace = || browser.as_ref().map_or(WorkspaceState::READY, |b| (b.state)());
        #[cfg(not(windows))]
        let workspace_state = initial_workspace();
        #[cfg(windows)]
        let (workspace_state, panel_presence) = panel_presence
            .map_or_else(|| (initial_workspace(), None), |(state, presence)| (state, Some(presence)));
        #[cfg(windows)]
        let console = panel_presence.as_ref().map_or(u32::MAX, |p| (p.console_session)());
        #[cfg(target_os = "macos")]
        let workspace_verifier = crate::platform::ConsoleVerifier;
        let terminal = browser.as_ref().map(|b| {
            let registry = Terminals::guarded(b.ptys.clone(), #[cfg(windows)] b.recover.clone(), Some(settings.clone()), b.state.clone(), workspace_state, view_only, updates_tx.clone());
            if cfg.locked_access { registry.workspace_changed(workspace_state, true); }
            registry
        });
        #[cfg(desktop_host)]
        local_terminals.publish(terminal.as_ref().map(Terminals::local_handle));
        let host = Host {
            view_only,
            auto_lock: cfg.auto_lock,
            sound: cfg.sound,
            clip_share: cfg.clip_share,
            remote_access: cfg.remote_access,
            #[cfg(windows)]
            console,
            #[cfg(windows)]
            panel_presence,
            #[cfg(windows)]
            console_agent: None,
            cfg,
            share_tx,
            online: false,
            rtt: None,
            problem: None,
            quit: false,
            desktop,
            terminal,
            status_pending: false,
            attention: Vec::new(),
            hello_pending: false,
            workspace_state,
            #[cfg(desktop_host)]
            workspace_unlock: Arc::new(crate::workspace::unlock::Unlock::new(workspace_verifier)),
            browser,
            transfers: Default::default(),
            previews_pending: false,
            vitals_pending: false,
            machine: vitals::machine(),
            sampling: None,
            out_tx,
            updates_tx,
            sessions: Seats::default(),
            device_desks: HashMap::new(),
            session_devices: HashMap::new(),
            workspaces: Slots::default(),
            nonces: Nonces::default(),
            replaced: Vec::new(),
            facts: Arc::new(RwLock::new(Facts::default())),
            access: SharedAccess::default(),
            ai_acted: HashMap::new(),
            devices,
            screen: Arc::default(),
            workspace,
            admin,
            audit: Arc::new(Audit::new(crate::config::dir().ok())),
            desk: None,
            display: None,
            displays: Vec::new(),
            note: None,
            notify,
            transport,
            key_ready: false,
            key_online: false,
            key_retry_at: None,
            key_revision: 0,
            key_worker: None,
            key_tx,
            key_latch: KeyStatus::Ready,
            #[cfg(desktop_host)]
            clear_account: false,
            pending_account: None,
            ai_stop_save_failed: false,
            pending_clip_share: None,
            authority: LiveAuthority::default(),
            pages: HashMap::new(),
            session_logins: HashMap::new(),
            settings,
        };
        (host, Queues { wake, out, updates, platform: platform_events, control, share, keys })
    }
}

const MAX_RETRY_DELAY: Duration = Duration::from_secs(30);

struct AnnouncementWake {
    pin: String,
    sender: WeakWake<Control>,
    last_wake: Mutex<Option<Instant>>,
}

impl AnnouncementWake {
    fn on_change(&self, change: Change, now: Instant) {
        let Change::Update { server: Some(server), .. } = change else { return };
        if server.address.fingerprint() != Some(self.pin.as_str()) {
            return;
        }
        let mut last_wake = self.last_wake.lock().unwrap();
        if last_wake.is_some_and(|last| now.duration_since(last) < MAX_RETRY_DELAY) {
            return;
        }
        if self.sender.upgrade().is_some_and(|tx| tx.send(Control::ServerAnnounced).is_ok()) {
            *last_wake = Some(now);
        }
    }
}

/// Runs the host until it is told to quit or `control` closes.
pub fn run(p: Params, control: Controls) -> Result<()> {
    let transport = crate::config::dir().and_then(|d| TransportKey::open(&d)).map_err(|e| eprintln!("transport key unavailable: {e:#}")).ok();
    let address = Address::parse(&p.cfg.server).ok();
    let announcement = address.as_ref().and_then(Address::fingerprint).map(|pin| Arc::new(AnnouncementWake {
        pin: pin.into(), sender: control.sender.clone(), last_wake: Mutex::new(None),
    }));
    let (mut host, q) = Host::new(p, transport, control);
    let cfg = host.cfg.clone();
    let view_only = host.view_only;
    host.report();
    let mut delay = Duration::from_secs(1);
    let mut browse = None;
    eprintln!("Deyrion host: {:?} -> {:?}{}", cfg.name, cfg.server, if view_only { " (view only)" } else { "" });
    while !host.quit {
        if host.cfg.enrollment.is_none() || host.transport.is_none() {
            host.problem = Some(crate::i18n::t("problem.sign_in_again"));
            host.report();
            q.wait_for_retry(&mut host, Instant::now() + MAX_RETRY_DELAY);
            continue;
        }
        if host.key_latch != KeyStatus::Ready {
            q.wait_for_retry(&mut host, Instant::now() + MAX_RETRY_DELAY);
            continue;
        }
        match await_connection(&mut host, &q, CONNECT_TIMEOUT) {
            Ok(Some(mut ws)) => {
                browse = None;
                eprintln!("connected");
                host.problem = None;
                host.online = true;
                delay = Duration::from_secs(1);
                if let Err(e) = serve(&mut ws, &mut host, &q) {
                    eprintln!("connection lost: {e}");
                }
                host.key_online = false;
                host.request_key_sync();
                host.online = false;
                host.rtt = None;
                host.report();
                // Thumbnails resume only if the server asks again after reconnecting.
                if let Some(desk) = &host.desktop {
                    desk.platform.thumbnails(false);
                }
            }
            Ok(None) => break,
            Err(e) => {
                host.problem = Some(describe(&e));
                eprintln!("cannot reach server: {e}");
                host.report();
            }
        }
        // A fresh announcement can shorten a retry wait. Keep its cooldown across reconnects.
        if !host.quit && browse.is_none() {
            if let Some(announcement) = announcement.clone() {
                browse = Browse::start(move |change| announcement.on_change(change, Instant::now()))
                    .map_err(|e| eprintln!("cannot browse for the local server: {e:#}")).ok();
            }
        }
        q.wait_for_retry(&mut host, Instant::now() + delay);
        delay = (delay * 2).min(MAX_RETRY_DELAY);
    }
    drop(browse);
    // Without signaling, still wait for session-owned resources to be released before exit.
    while host.has_sessions() {
        let Ok(update) = q.updates.recv() else { break };
        host.on_update(update);
    }
    if let Some(worker) = host.key_worker.take() {
        for event in q.keys.try_iter() {
            host.on_key_sync(event);
        }
        let _ = worker.join();
        for event in q.keys.try_iter() {
            host.on_key_sync(event);
        }
    }
    host.report();
    #[cfg(desktop_host)]
    if host.clear_account {
        clear_workspaces(host.account_workspaces())?;
    }
    Ok(())
}

#[cfg(desktop_host)]
fn clear_workspaces(workspaces: [Option<Arc<dyn crate::workspace::Workspace>>; 2]) -> Result<()> {
    let failures: Vec<_> = workspaces.into_iter().flatten()
        .filter_map(|workspace| workspace.clear_account().err().map(|error| error.message))
        .collect();
    anyhow::ensure!(failures.is_empty(), "{} ({})", crate::i18n::t("err.account_cleanup"), failures.join(", "));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use wire::host_key::OfferContext;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc::channel;
    use std::thread;

    use tungstenite::protocol::frame::{coding::{Data, OpCode}, Frame};
    use crate::platform::{Bytes, Call, Desk, Forward};
    use serde_json::json;

    #[derive(Default)]
    struct Calls(Mutex<Vec<Call>>);
    impl Forward for Calls {
        fn forward(&self, call: Call) {
            self.0.lock().unwrap().push(call);
        }
    }

    /// A host as `run` makes it, offline, in a folder of its own; `trust` decides who may connect.
    #[test]
    fn stalled_tls_and_websocket_handshakes_time_out_or_quit() {
        for (scheme, quit) in [("https", false), ("http", false), ("https", true), ("http", true)] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let mut test = Test::new(&format!("connect-{scheme}-{quit}"), false, false);
            test.host.cfg.server = format!("{scheme}://{}", listener.local_addr().unwrap());
            let control = test.control.clone();
            let (done, result) = channel();
            let timeout = Duration::from_millis(if quit { 10_000 } else { 350 });
            let worker = thread::spawn(move || {
                done.send(await_connection(&mut test.host, &test.q, timeout)).unwrap();
            });
            let (mut socket, _) = listener.accept().unwrap();
            if quit {
                socket.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                assert!(socket.read(&mut [0; 4096]).unwrap() > 0);
                control.send(Control::Quit).unwrap();
                assert!(result.recv_timeout(Duration::from_secs(2)).unwrap().unwrap().is_none());
            } else {
                assert!(result.recv_timeout(Duration::from_secs(2)).unwrap().is_err());
            }
            drop(socket);
            worker.join().unwrap();
        }
    }

    #[test]
    fn rejected_handshake_distinguishes_a_rollback_from_revoked_credentials() {
        use std::io::{BufRead, BufReader};
        for (sync_status, problem) in [("404 Not Found", "problem.incompatible"), ("401 Unauthorized", "problem.revoked")] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let mut test = Test::new(problem, false, false);
            test.host.cfg.server = format!("http://{}", listener.local_addr().unwrap());
            let http = thread::spawn(move || {
                for (path, status) in [("/ws/host?", "401 Unauthorized"), ("/api/host/sync?", sync_status)] {
                    let (mut socket, _) = listener.accept().unwrap();
                    socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                    let mut reader = BufReader::new(&socket);
                    let mut request = String::new();
                    reader.read_line(&mut request).unwrap();
                    assert!(request.starts_with(&format!("GET {path}")), "{request}");
                    loop {
                        request.clear();
                        if reader.read_line(&mut request).unwrap() == 0 || request == "\r\n" {
                            break;
                        }
                    }
                    write!(socket, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                }
            });
            let error = await_connection(&mut test.host, &test.q, Duration::from_secs(5)).unwrap_err();
            assert!(describe(&error).contains(&crate::i18n::t(problem)));
            http.join().unwrap();
        }
    }

    #[test]
    fn reconnect_revokes_the_old_seat_before_a_failing_queue_sync() {
        let mut t = Test::new("reconnect-revocation", true, true);
        let desk = t.holding(PHONE);
        t.host.pages.insert((PHONE.into(), "page".into()), Instant::now() + Duration::from_secs(60));

        let (applied, queue) = channel();
        t.host.on_key_sync(KeySync::Snapshot(t.host.key_revision,
            LiveAuthority { logins: [PHONE.into()].into(), ..LiveAuthority::default() },
            KeyStatus::Ready, applied));
        queue.try_recv().unwrap();
        assert!(t.host.sessions.desk.current().is_some());

        // The login ends while there is no signaling connection. Reconnection
        // must not wait for HTTP, and must close the seat from the first frame.
        t.host.request_key_sync();
        t.host.start_key_sync();
        assert!(t.host.key_worker.is_none());
        t.host.on_message(r#"{"type":"host-authority","status":"ready","epoch":1}"#);
        assert!(matches!(desk.try_recv(), Ok(SessionEvent::End(End { reason: Reason::Ended, .. }))));
        assert!(t.host.sessions.desk.current().is_none());
        assert!(t.host.pages.is_empty());
        assert_eq!(t.host.admission_problem(), Some(Reason::SyncPending));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        t.host.cfg.server = format!("http://{}", listener.local_addr().unwrap());
        let http = thread::spawn(move || {
            use std::io::BufRead;
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = String::new();
            std::io::BufReader::new(&socket).read_line(&mut request).unwrap();
            assert!(request.starts_with("GET /api/host/sync?"));
            socket.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        t.host.start_key_sync();
        let result = t.q.keys.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(matches!(&result, KeySync::Finished(_, _, Err(_))));
        t.host.on_key_sync(result);
        http.join().unwrap();
        assert_eq!(t.host.admission_problem(), Some(Reason::SyncPending));
        assert!(t.host.authority.logins.is_empty());
    }

    #[cfg(desktop_host)]
    #[test]
    fn reconnect_reconciles_workspace_unlocks_before_key_sync() {
        let locked = WorkspaceState { locked: true, ..WorkspaceState::READY };
        let mut t = Test::with_params("reconnect-workspace-unlock", true, true,
            Features { browser: true, ..Features::default() }, true, |p| {
                p.browser.as_mut().unwrap().state = Arc::new(move || locked);
            });
        let admit = |host: &Host, id: &str, cred: &str| host.terminal.as_ref().unwrap().admit_browser(BrowserAdmission {
            id: id.into(), name: id.into(), cred: cred.into(), user: locked.user,
        });
        for (id, login) in [("phone", PHONE), ("laptop", "laptop")] {
            let lease = admit(&t.host, id, login);
            assert!(lease.grant_unlock(lease.unlock_check().unwrap()));
            t.host.terminal.as_ref().unwrap().end(id, TerminalRelease::Lost(Instant::now()));
        }

        // The logins can change while the socket is away, even with no sessions left to retire.
        t.host.request_key_sync();
        t.host.on_message(&json!({ "type": "host-authority", "status": "ready", "epoch": 1, "logins": ["laptop"] }).to_string());
        assert!(admit(&t.host, "returning phone", PHONE).unlock_check().is_some());
        assert!(admit(&t.host, "returning laptop", "laptop").unlock_check().is_none());
        assert!(!t.host.key_ready);

        t.host.on_message(&json!({ "type": "host-authority", "status": "ready", "epoch": 2, "logins": ["laptop"] }).to_string());
        let laptop = admit(&t.host, "after password change", "laptop");
        assert!(laptop.grant_unlock(laptop.unlock_check().unwrap()));
        t.host.terminal.as_ref().unwrap().end("after password change", TerminalRelease::Lost(Instant::now()));
        t.host.set_remote_access(false);
        t.host.set_remote_access(true);
        assert!(admit(&t.host, "after remote access restored", "laptop").unlock_check().is_some());
    }

    #[test]
    fn signaling_reconciles_snapshot_revocations_before_releasing_the_queue_worker() {
        let mut t = Test::new("snapshot-before-queue", true, true);
        let desk = t.holding(PHONE);
        let (applied, queue) = channel();
        assert!(matches!(queue.try_recv(), Err(TryRecvError::Empty)));
        t.host.on_key_sync(KeySync::Snapshot(t.host.key_revision, LiveAuthority::default(), KeyStatus::Ready, applied));
        queue.try_recv().unwrap();
        assert!(matches!(desk.try_recv(), Ok(SessionEvent::End(End { reason: Reason::Ended, .. }))));
    }

    #[test]
    fn live_revocations_apply_while_a_key_acknowledgement_is_pending() {
        let mut t = Test::new("live-revocation", true, true);
        let desk = t.holding(PHONE);
        let (tx, ai) = channel();
        t.host.sessions.ai.start(Entry {
            id: "ai".into(), name: "Claude".into(), user: "u".into(),
            controller: CLAUDE.into(), since: 0, page: String::new(), handle: tx,
        });
        t.host.authority.grants.insert(CLAUDE.into());
        let end = Instant::now() + Duration::from_secs(60);
        t.host.pages.insert((PHONE.into(), "page".into()), end);

        let (ack, pending) = channel();
        t.host.request_key_sync();
        let old_revision = t.host.key_revision;
        t.host.key_worker = Some(thread::spawn(move || pending.recv().unwrap()));
        t.host.on_message(&json!({"type":"host-revocation","grants":[CLAUDE]}).to_string());
        assert!(matches!(ai.try_recv(), Ok(SessionEvent::End(End { reason: Reason::Ended, .. }))));
        assert!(t.host.sessions.desk.current().is_some());
        assert_eq!(t.host.admission_problem(), Some(Reason::SyncPending));
        t.host.on_message(&json!({"type":"host-revocation","logins":[PHONE]}).to_string());
        assert!(matches!(desk.try_recv(), Ok(SessionEvent::End(End { reason: Reason::Ended, .. }))));
        assert!(t.host.pages.is_empty());
        t.host.on_message(r#"{"type":"host-revocation","reset":true}"#);
        assert_eq!(t.host.admission_problem(), Some(Reason::Auth));

        ack.send(()).unwrap();
        let enrollment = t.host.cfg.enrollment.clone().unwrap();
        t.host.on_key_sync(KeySync::Finished(old_revision, enrollment,
            Ok((KeyStatus::Ready, LiveAuthority::default()))));
        assert_eq!(t.host.admission_problem(), Some(Reason::Auth));
        t.host.on_message(r#"{"type":"host-removed"}"#);
        assert_eq!(t.host.key_latch, KeyStatus::Removed);
    }

    struct Test {
        host: Host,
        q: Queues,
        control: Wake<Control>,
        shown: Arc<Mutex<Vec<Status>>>,
        dir: std::path::PathBuf,
        // Only the Windows overview test reads the platform calls back.
        #[cfg_attr(not(windows), allow(dead_code))]
        calls: Arc<Calls>,
    }

    impl Test {
        fn new(name: &str, can_host: bool, trust: bool) -> Test {
            Self::with_features(name, can_host, trust, Features { desktop: Some(crate::platform::TEST_DESKTOP), ..Features::default() })
        }

        fn with_features(name: &str, can_host: bool, trust: bool, features: Features) -> Test {
            Self::with_remote_access(name, can_host, trust, features, true)
        }

        /// Builds a test host with the switch already saved in its config.
        fn with_remote_access(name: &str, can_host: bool, trust: bool, features: Features, remote_access: bool) -> Test {
            Self::with_params(name, can_host, trust, features, remote_access, |_| {})
        }

        fn with_params(name: &str, can_host: bool, trust: bool, features: Features, remote_access: bool, prepare: impl FnOnce(&mut Params)) -> Test {
            let dir = std::env::temp_dir().join(format!("deskway-signal-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("host.json"), json!({ "server": "https://s.example", "id": "H1", "token": "t", "name": "Desk", "remote_access": remote_access }).to_string()).unwrap();
            let cfg = Config::update_in(&dir, |cfg| {
                cfg.enrollment = trust.then(|| crate::auth::enrollment::Enrollment::new("u2".into(), "H1".into(), "t".into(), 1, &[7; 32]));
            }).unwrap();
            let calls = Arc::new(Calls::default());
            let platform: Arc<dyn Platform> = calls.clone();
            let (control, control_rx) = control_channel();
            let (settings, _) = Settings::start(dir.clone(), &cfg, features.desktop.map(|_| platform.clone()), control.clone());
            let (_events_tx, events) = channel();
            let shown = Arc::new(Mutex::new(Vec::new()));
            let to = shown.clone();
            let transport = trust.then(|| TransportKey::open(&dir).unwrap());
            let desktop = features.desktop.map(|features| DesktopParams { features, platform, events, can_host: Box::new(move || can_host) });
            let workspace = features.work.then(|| Arc::new(crate::workspace::Local::default()) as Arc<dyn crate::workspace::Workspace>);
            let mut p = Params { cfg, view_only: features.view_only, desktop, browser: features.browser.then(|| crate::workspace::Browser {
                #[cfg(windows)]
                recover: None,
                state: Arc::new(|| WorkspaceState::READY),
                ptys: Arc::new(|_, _| Some(crate::platform::shells::BrowserPtys::testing(|_, _| panic!("admission alone must not start a shell")))),
                bind: Arc::new(|_, _| Some(crate::workspace::BrowserUser {
                    #[cfg(desktop_host)]
                    open_url: Arc::new(|_, _| false),
                    manage: Arc::new(|_, _| unreachable!()),
                    close_manager: Arc::new(|| {}),
                    work_content: Arc::new(|_, _| Err(wire::file_manager::Error::Unsupported)),
                    read_content: Arc::new(|_, _, _, _| unreachable!()),
                    transfers: Arc::new(|_, _| unreachable!()),
                    send_guard: None,
                    #[cfg(windows)]
                    _lease: None,
                })),
            }), notify: Box::new(move |s| to.lock().unwrap().push(s)),
                #[cfg(windows)]
                panel_presence: None,
                #[cfg(windows)]
                workspace_verifier: crate::platform::workspace::ConsoleVerifier::new(|| (WorkspaceState::READY, None)),
                #[cfg(desktop_host)]
                local_terminals: LocalSlot::default(),
                settings: Arc::new(settings), workspace, admin: None, devices: None };
            prepare(&mut p);
            let (mut host, q) = Host::new(p, transport, control_rx);
            host.key_ready = trust;
            if trust {
                host.authority.logins.insert(PHONE.into());
            }
            Test { host, q, control, shown, dir, calls }
        }

        /// Start signaling against a plain WebSocket server on loopback.
        fn serve(mut self) -> (WebSocket<TcpStream>, Wake<Control>, Receiver<Result<()>>) {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            self.host.cfg.server = format!("http://{}", listener.local_addr().unwrap());
            let control = self.control.clone();
            let (done, host) = channel();
            thread::spawn(move || {
                let result = await_connection(&mut self.host, &self.q, CONNECT_TIMEOUT)
                    .and_then(|ws| ws.map_or(Ok(()), |mut ws| serve(&mut ws, &mut self.host, &self.q)));
                let _ = done.send(result);
            });
            let (socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut server = tungstenite::accept(socket).unwrap();
            assert_eq!(read_signal(&mut server)["type"], "hello");
            assert!(matches!(server.read().unwrap(), WsMessage::Ping(_)));
            server.flush().unwrap(); // tungstenite queued the pong when it read the ping
            assert_eq!(read_signal(&mut server)["type"], "status");
            (server, control, host)
        }

        /// What went to the server since the last call.
        fn sent(&mut self) -> Vec<Value> {
            let mut sent: Vec<_> = self.q.out.try_iter().map(|m| serde_json::from_str(&m).unwrap()).collect();
            sent.extend(self.host.take_hello().map(|hello| serde_json::to_value(hello).unwrap()));
            sent.extend(self.host.take_status().map(|status| serde_json::to_value(status).unwrap()));
            sent
        }

        fn offer(&mut self) -> Value {
            let auth = json!({ "k": "host-mac", "nonce": "unissued", "key_epoch": 0 });
            self.q.on_message(&mut self.host, &json!({ "type": "offer", "session": "s1", "epoch": 0, "sdp": "v=0", "ice": [], "user": "u", "login_id": "phone", "auth": auth }).to_string());
            self.sent().pop().expect("an answer to the offer")
        }

        /// A session holding the computer, established, from the device `cred`, and what it is
        /// told.
        fn holding(&mut self, cred: &str) -> Receiver<SessionEvent> {
            let (tx, rx) = channel();
            let entry = Entry { id: "s1".into(), name: "Ann".into(), user: "u".into(), controller: cred.into(), since: 0, page: String::new(), handle: tx };
            self.host.workspaces.start(entry.clone());
            self.host.workspaces.established("s1");
            self.host.sessions.desk.start(entry);
            rx
        }

        fn controller_key(&self) -> p256::ecdsa::SigningKey {
            p256::ecdsa::SigningKey::from_slice(&[7; 32]).unwrap()
        }

        fn signed_offer(&mut self, key: &p256::ecdsa::SigningKey, session: &str) -> Vec<Value> {
            self.offer_from(key, PHONE, session, BROWSER_SDP)
        }

        fn offer_from(&mut self, key: &p256::ecdsa::SigningKey, cred: &str, session: &str, sdp: &str) -> Vec<Value> {
            self.offer_for("H1", 1, key, cred, session, sdp)
        }

        /// An offer for `device`, from the browser page numbered `page`.
        fn offer_for(&mut self, device: &str, page: u8, key: &p256::ecdsa::SigningKey, cred: &str, session: &str, sdp: &str) -> Vec<Value> {
            use p256::ecdsa::signature::Signer;
            use wire::host_key::{encode, mac};
            self.host.on_message(&json!({ "type": "challenge", "session": session }).to_string());
            let reply = self.sent().into_iter().find(|m| m["type"] == "nonce").expect("a nonce");
            let nonce = reply["nonce"].as_str().unwrap();
            let page = if cred == PHONE { format!("+{}", encode(&[page; 16])) } else { String::new() };
            let (ai, name) = match cred {
                CLAUDE => (CLAUDE, "Claude"),
                CURSOR => (CURSOR, "Cursor"),
                _ => ("", "Phone"),
            };
            let device = if ai.is_empty() { device } else { "" };
            let context = OfferContext { account: "u2", host: "H1", epoch: 1, login: cred, session, nonce, page: &page, ai, grant: ai, device };
            let mut auth = json!({ "nonce": nonce, "key_epoch": 1, "page": page });
            if ai.is_empty() {
                auth["k"] = json!("host-mac");
                auth["mac"] = json!(encode(&mac(&key.to_bytes().into(), &context.offer(sdp))));
            } else {
                let signed: p256::ecdsa::Signature = key.sign(&context.offer(sdp));
                auth["k"] = json!("ai-v3");
                auth["ai_id"] = json!(ai);
                auth["grant"] = json!(ai);
                auth["sig"] = json!(encode(&signed.to_bytes()));
            }
            self.q.on_message(&mut self.host, &json!({ "type": "offer", "session": session, "epoch": 0, "sdp": sdp, "ice": [], "user": "u2", "login_id": cred, "from": name, "device": (!device.is_empty()).then_some(device), "auth": auth }).to_string());
            self.sent()
        }

        fn apply_update(&mut self, update: wire::host_key::KeyUpdate) {
            let snapshot = Snapshot {
                status: crate::auth::enrollment::Status::Ready,
                epoch: 1,
                logins: self.host.authority.logins.clone(),
                grants: self.host.authority.grants.clone(),
                queue: vec![update],
            };
            let enrollment = self.host.cfg.enrollment.as_ref().unwrap();
            self.host.reconcile_authority(enrollment.live_authority(&snapshot));
            self.host.cfg.enrollment.as_mut().unwrap().synchronize(
                &snapshot,
                |state| self.host.settings.update_enrollment(state),
                |_, _| Ok(()),
            ).unwrap();
            self.host.authority.grants = snapshot.grants;
            self.host.status_changed();
        }

        fn grant_ai(&mut self) -> [p256::ecdsa::SigningKey; 3] {
            use base64::{engine::general_purpose::STANDARD, Engine};
            use p256::pkcs8::EncodePublicKey;
            use wire::host_key::{encode, fields, mac, KeyChange, KeyUpdate};
            let keys = [7u8, 8, 9].map(|b| p256::ecdsa::SigningKey::from_slice(&[b; 32]).unwrap());
            for (index, ai) in [(1, CLAUDE), (2, CURSOR)] {
                let key = STANDARD.encode(keys[index].verifying_key().to_public_key_der().unwrap().as_bytes());
                let id = encode(&[index as u8; 16]);
                let message = fields(&[b"ai-grant", b"u2", b"H1", b"1", id.as_bytes(), ai.as_bytes(), ai.as_bytes(), key.as_bytes()]);
                self.host.authority.grants.insert(ai.into());
                let change = KeyChange::AiGrant {
                    ai_id: ai.into(), grant: ai.into(), key, mac: encode(&mac(&[7; 32], &message)),
                };
                self.apply_update(KeyUpdate { id, epoch: 1, change });
            }
            keys
        }

        fn switch(&mut self, phone: &p256::ecdsa::SigningKey, allow: bool, counter: u64) {
            let enrollment = self.host.cfg.enrollment.as_ref().unwrap();
            self.apply_update(crate::auth::enrollment::signed_switch(
                enrollment, &phone.to_bytes().into(), &enrollment.host, counter, allow, false, enrollment.ai_resume(),
            ));
        }

        /// A session holding `seat`, established, from the device `cred`, and what it is told.
        /// Records workspace operations instead of carrying them out, so a lock never locks the
        /// computer running the tests.
        fn workspace_ops(&mut self) -> Receiver<Op> {
            let (tx, rx) = channel();
            self.host.workspace = Some(Arc::new(WorkspaceCalls(tx)));
            rx
        }

        fn seated(&mut self, seat: Seat, id: &str, cred: &str) -> Receiver<SessionEvent> {
            let (tx, rx) = channel();
            let entry = Entry { id: id.into(), name: cred.into(), user: "u".into(), controller: cred.into(), since: 0, page: String::new(), handle: tx };
            match seat {
                Seat::Desk => {
                    self.host.workspaces.start(entry.clone());
                    self.host.workspaces.established(id);
                    self.host.sessions.desk.start(entry);
                }
                Seat::Ai => { self.host.sessions.ai.start(entry); self.host.sessions.ai.established(id); }
            }
            rx
        }

        fn workspace_session(&mut self, id: &str, page: &str) -> Receiver<SessionEvent> {
            let (tx, rx) = channel();
            self.host.terminal.as_ref().unwrap().admit_browser(BrowserAdmission {
                id: id.into(), name: "Phone".into(), cred: PHONE.into(), user: self.host.workspace_state.user,
            });
            self.host.workspaces.start(Entry { id: id.into(), name: "Phone".into(), user: "u2".into(),
                controller: PHONE.into(), page: page.into(), since: 0, handle: tx });
            self.host.workspaces.established(id);
            rx
        }
    }

    #[test]
    fn matching_local_announcement_interrupts_retry_wait() {
        let mut t = Test::new("local-retry", false, false);
        let pin = "ab".repeat(32);
        let announce = |name: &str, fingerprint: &str| Change::Update {
            instance: format!("{name}._deskway._tcp.local."),
            server: Some(crate::discovery::Server {
                name: name.into(),
                address: Address::parse(&format!("https://hub.local:18499#ca={fingerprint}")).unwrap(),
            }),
        };
        let wake = AnnouncementWake { pin: pin.clone(), sender: t.control.downgrade(), last_wake: Mutex::new(None) };
        let now = Instant::now();
        wake.on_change(Change::Update { instance: "hub._deskway._tcp.local.".into(), server: None }, now);
        wake.on_change(announce("hub", &"cd".repeat(32)), now);
        assert!(matches!(t.q.control.try_recv(), Err(TryRecvError::Empty)));

        // A notification already queued behind other work must still end the wait.
        t.control.send(Control::Report).unwrap();
        wake.on_change(announce("hub", &pin), now);
        let deadline = Instant::now() + Duration::from_secs(2);
        t.q.wait_for_retry(&mut t.host, deadline);
        assert!(Instant::now() < deadline);
        assert!(matches!(t.q.control.try_recv(), Err(TryRecvError::Empty)));

        wake.on_change(Change::Reset, now);
        wake.on_change(announce("renamed-hub", &pin), now + MAX_RETRY_DELAY - Duration::from_millis(1));
        assert!(matches!(t.q.control.try_recv(), Err(TryRecvError::Empty)));
        wake.on_change(announce("renamed-hub", &pin), now + MAX_RETRY_DELAY);
        assert_eq!(t.q.control.try_recv().unwrap(), Control::ServerAnnounced);
    }

    #[test]
    fn the_first_round_trip_and_changes_in_signal_bars_are_reported() {
        let mut test = Test::with_features("latency", false, false, Features::default());
        for ms in [0, 99, 100, 179, 180, 259, 260, 261, 20] {
            test.host.update_rtt(Some(ms));
            assert_eq!(test.host.rtt, Some(ms));
        }
        let reported: Vec<_> = test.shown.lock().unwrap().iter().filter_map(|s| s.rtt).collect();
        assert_eq!(reported, [0, 100, 180, 260, 20]);
    }

    #[test]
    fn a_preview_request_samples_vitals_only_when_supported_and_requested() {
        for (cap, flag, want) in [(true, Some(true), true), (true, None, false), (true, Some(false), false), (false, Some(true), false)] {
            let mut test = Test::with_features("vitals", false, false, Features::default());
            if !cap {
                test.host.machine = None;
            }
            let Wire::Hello { caps, app, machine, .. } = test.host.hello() else { panic!("expected hello") };
            assert_eq!(caps.iter().any(|cap| cap == wire::caps::VITALS), cap);
            assert_eq!(app.as_deref(), Some(env!("CARGO_PKG_VERSION")));
            assert_eq!(machine.is_some(), cap);

            let shown = test.shown.clone();
            let (mut server, control, done) = test.serve();
            let mut request = json!({ "type": "thumbs", "on": true });
            if let Some(flag) = flag {
                request["vitals"] = json!(flag);
            }
            server.send(WsMessage::text(request.to_string())).unwrap();
            if want {
                // A real sample of the system: under a full test run it can take a while.
                server.get_mut().set_read_timeout(Some(SAMPLE_WAIT)).unwrap();
                let report = read_signal(&mut server);
                assert_eq!(report["type"], "vitals");
                assert!(report["cpu"].is_number() && report["memory"].is_object() && report["disks"].is_array());
                assert!(shown.lock().unwrap().last().is_some_and(|s| s.rtt.is_some()), "the panel keeps its own latency");
            } else {
                server.get_mut().set_read_timeout(Some(Duration::from_millis(500))).unwrap();
                assert!(matches!(server.read(), Err(tungstenite::Error::Io(e))
                    if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut)));
            }
            control.send(Control::Quit).unwrap();
            done.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
        }
    }

    #[test]
    fn a_request_after_reconnecting_waits_for_the_hosts_previous_sample() {
        let mut test = Test::with_features("vitals-reconnect", false, false, Features::default());
        let (finish_old_sample, old_sample) = test.q.wake.channel();
        test.host.sampling = Some(old_sample);
        let (mut server, control, done) = test.serve();
        server.send(WsMessage::text(r#"{"type":"thumbs","on":true,"vitals":true}"#)).unwrap();
        server.get_mut().set_read_timeout(Some(Duration::from_millis(500))).unwrap();
        assert!(matches!(server.read(), Err(tungstenite::Error::Io(e))
            if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut)));

        finish_old_sample.send(None).unwrap();
        server.get_mut().set_read_timeout(Some(SAMPLE_WAIT)).unwrap();
        assert_eq!(read_signal(&mut server)["type"], "vitals");
        control.send(Control::Quit).unwrap();
        done.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
    }

    /// How long a test waits for the host's real CPU, memory and disk sample.
    const SAMPLE_WAIT: Duration = Duration::from_secs(15);

    #[test]
    fn latency_bars_follow_the_shared_bounds() {
        for (ms, bars) in [(0, 4), (99, 4), (100, 3), (179, 3), (180, 2), (259, 2), (260, 1), (5000, 1)] {
            assert_eq!(latency_bars(ms), bars, "{ms} ms");
        }
    }

    fn read_signal(server: &mut WebSocket<TcpStream>) -> Value {
        serde_json::from_str(server.read().unwrap().into_text().unwrap().as_str()).unwrap()
    }

    #[test]
    fn queued_messages_wake_an_idle_connection_and_are_written_in_full() {
        for (name, size, max_ms) in [("wake", 32, Some(75)), ("large-write", 200 * 1024, None)] {
            let test = Test::new(name, true, false);
            let out = test.host.out_tx.clone();
            let (mut server, control, host) = test.serve();
            let text = "x".repeat(size);
            let queued = text.clone();
            let sender = thread::spawn(move || {
                // Let signaling settle into its wait while the server stays silent.
                thread::sleep(Duration::from_millis(50));
                let start = Instant::now();
                out.send(queued).unwrap();
                start
            });
            let received = server.read().unwrap();
            let finished = Instant::now();
            assert_eq!(received, WsMessage::text(text));
            let elapsed = finished.duration_since(sender.join().unwrap());
            if let Some(ms) = max_ms {
                assert!(elapsed < Duration::from_millis(ms), "{size} bytes took {elapsed:?}");
            }
            control.send(Control::Quit).unwrap();
            host.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
        }
    }

    #[test]
    fn all_websocket_frames_in_one_tcp_write_are_handled() {
        let mut test = Test::new("buffered", true, false);
        let session = test.holding(PHONE);
        let updates = test.host.updates_tx.clone();
        let (mut server, control, host) = test.serve();
        let mut batch = Vec::new();
        // Candidates go straight to the session. They cannot wake signaling as a queued reply would.
        let candidates = ["one", "two", "three", "four"];
        for candidate in candidates {
            let text = serde_json::to_vec(&Wire::Candidate {
                session: "s1".into(),
                candidate: types::IceCandidate {
                    candidate: candidate.into(),
                    sdp_mid: None,
                    sdp_m_line_index: None,
                    username_fragment: None,
                },
            }).unwrap();
            Frame::message(text, OpCode::Data(Data::Text), true).format(&mut batch).unwrap();
        }
        assert_eq!(server.get_mut().write(&batch).unwrap(), batch.len());
        for candidate in candidates {
            let event = session.recv_timeout(Duration::from_secs(2)).unwrap();
            assert!(matches!(event, SessionEvent::RemoteCandidate(got) if got == candidate));
        }
        control.send(Control::Quit).unwrap();
        updates.send(SessionUpdate::Ended("s1".into())).unwrap();
        host.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
    }

    const CLAUDE: &str = "Q0xBVURF";

    #[cfg(desktop_host)]
    #[test]
    fn the_strip_leaves_out_only_people_known_to_be_at_this_computer() {
        let mut t = Test::new("strip-here", true, true);
        let _ai = t.seated(Seat::Ai, "ai", CLAUDE);
        let mut handles = Vec::new();
        for id in ["local", "remote"] {
            let (tx, rx) = channel();
            handles.push(rx);
            t.host.workspaces.start(Entry {
                id: id.into(), name: id.into(), user: "u".into(), controller: PHONE.into(), since: 0, page: id.into(), handle: tx,
            });
            t.host.on_update(SessionUpdate::Established(id.into()));
            t.host.on_update(SessionUpdate::Tools { id: id.into(), terminal: true, files: false });
        }
        let shown = t.shown.clone();
        let strip = || {
            let status = shown.lock().unwrap().last().unwrap().clone();
            let (person, tools) = status.remote_people();
            (person, tools.into_iter().map(|tool| tool.id).collect::<Vec<_>>(), status.ai_sessions.len())
        };
        t.host.open_desk("local", desk_view(), None, false);
        assert_eq!(strip(), (Some("local".into()), vec!["local".into(), "remote".into()], 1), "unknown counts as remote");
        for id in ["local", "ai"] { t.host.on_update(SessionUpdate::Here(id.into())); }
        assert_eq!(strip(), (None, vec!["remote".into()], 1), "an AI client on this computer still shows");
        assert_eq!(shown.lock().unwrap().last().unwrap().controller.as_deref(), Some("local"), "the panel still names them");
        t.host.open_desk("remote", desk_view(), None, true);
        assert_eq!(strip().0.as_deref(), Some("remote"));
    }

    #[cfg(desktop_host)]
    #[test]
    fn privacy_follows_the_desk_and_saved_setting() {
        let mut t = Test::new("privacy-seat", true, true);
        let shown = t.shown.clone();
        let active = || shown.lock().unwrap().last().unwrap().privacy_active;
        t.host.settings.handle(PanelRequest::PrivacyMode(true)).unwrap();
        t.q.drain_local(&mut t.host, None);
        let _ai = t.seated(Seat::Ai, "ai", CLAUDE);
        let (tx, _person) = channel();
        t.host.workspaces.start(Entry {
            id: "s1".into(), name: "Phone".into(), user: "u".into(), controller: PHONE.into(), since: 0, page: String::new(), handle: tx,
        });
        t.host.on_update(SessionUpdate::Established("s1".into()));
        assert!(!active(), "a connected workspace has no privacy cover");
        t.host.open_desk("s1", desk_view(), None, false);
        assert!(active());
        t.host.on_update(SessionUpdate::Tools { id: "s1".into(), terminal: true, files: true });
        assert!(shown.lock().unwrap().last().unwrap().tools[0].desktop);
        t.host.on_update(SessionUpdate::DeskHeld("s1".into()));
        assert!(!active());
        assert!(t.host.sessions.desk.get("s1").is_some());
        assert!(shown.lock().unwrap().last().unwrap().controller.is_none());
        assert!(!shown.lock().unwrap().last().unwrap().tools[0].desktop);
        t.host.on_update(SessionUpdate::Tools { id: "s1".into(), terminal: false, files: false });
        assert!(shown.lock().unwrap().last().unwrap().tools.is_empty());
        t.host.open_desk("s1", desk_view(), None, false);
        assert!(active());
        for on in [false, true] {
            t.host.settings.handle(PanelRequest::PrivacyMode(on)).unwrap();
            t.q.drain_local(&mut t.host, None);
            assert_eq!(active(), on);
        }
        t.host.on_control(Control::Disconnect);
        assert!(!active());
        assert!(t.host.workspaces.get("s1").is_some());
    }
    const CURSOR: &str = "Q1VSU09S";

    const PHONE: &str = "UEhPTkU";

    const BROWSER_SDP: &str = concat!(
        "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0 1 2\r\n",
        "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=mid:0\r\na=sctp-port:5000\r\n",
        "m=video 9 UDP/TLS/RTP/SAVPF 96\r\nc=IN IP4 0.0.0.0\r\na=mid:1\r\na=recvonly\r\na=rtpmap:96 VP8/90000\r\n",
        "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=mid:2\r\na=recvonly\r\na=rtpmap:111 opus/48000/2\r\n",
    );

    fn desk_view() -> types::View { types::View { w: 800, h: 600, max_w: 800, max_h: 600, fps: 30 } }

    fn ended(rx: &Receiver<SessionEvent>) -> Option<End> {
        match rx.try_recv() {
            Ok(SessionEvent::End(end)) => Some(end),
            _ => None,
        }
    }

    fn reason(rx: &Receiver<SessionEvent>) -> Option<Reason> {
        ended(rx).map(|e| e.reason)
    }

    fn statuses(sent: &[Value]) -> Vec<&Value> {
        sent.iter().filter(|m| m["type"] == "status").collect()
    }

    #[test]
    fn offers_are_refused_with_the_reason_the_browser_shows() {
        let mut t = Test::new("refuse", true, false);
        assert_eq!(t.offer(), json!({ "type": "bye", "session": "s1", "reason": "auth" }), "no enrollment: nobody is let in");
        let mut t = Test::new("unsigned", true, true);
        assert_eq!(t.offer()["reason"], "auth", "no proof holds");
    }

    #[test]
    fn browser_admission_and_desktop_permissions_are_independent() {
        for (features, allowed, want) in [
            (Features { desktop: Some(crate::platform::TEST_DESKTOP), ..Features::default() }, false, Some(wire::control::DeskRefusal::Permissions)),
            (Features { desktop: Some(crate::platform::TEST_DESKTOP), view_only: true, ..Features::default() }, true, None),
            (Features { browser: true, work: true, ..Features::default() }, true, Some(wire::control::DeskRefusal::NoDesktop)),
        ] {
            let mut t = Test::with_features("browser-admission", allowed, true, features);
            let phone = t.controller_key();
            t.signed_offer(&phone, "offered");
            assert!(t.host.workspaces.get("offered").is_some());
            assert!(t.host.sessions.desk.current().is_none());
            let (tx, rx) = channel();
            t.host.workspaces.start(Entry { id: "asked".into(), name: "Phone".into(), user: "u".into(), controller: PHONE.into(),
                page: "another".into(), since: 0, handle: tx });
            t.host.workspaces.established("asked");
            t.host.open_desk("asked", desk_view(), None, false);
            if let Some(want) = want {
                assert!(matches!(rx.try_recv(), Ok(SessionEvent::DeskMessage(Message::DeskRefused { why, holder: None })) if why == want));
                assert!(t.host.sessions.desk.current().is_none());
            } else {
                assert!(matches!(rx.try_recv(), Ok(SessionEvent::DeskGranted { .. })));
            }
        }
    }

    #[test]
    fn workspace_status_admission_and_end_follow_the_console_user() {
        for (index, native, view_only, wanted) in [
            (0, WorkspaceState::READY, false, None),
            (1, WorkspaceState { user: Some(1), locked: true }, false, Some(Reason::Locked)),
            (2, WorkspaceState::NO_USER, false, Some(Reason::NoUserSession)),
            (3, WorkspaceState::READY, true, Some(Reason::ViewOnly)),
        ] {
            let mut t = Test::with_features(&format!("workspace-{index}"), true, true, Features {
                desktop: Some(crate::platform::TEST_DESKTOP), browser: true, work: true, view_only, simulators: false,
            });
            let state = Arc::new(Mutex::new(native));
            let watch = state.clone();
            t.host.browser.as_mut().unwrap().state = Arc::new(move || *watch.lock().unwrap());
            t.host.on_control(Control::WorkspaceChanged(native));
            t.host.status_changed();
            let output = t.sent();
            let status = output.iter().rfind(|m| m["type"] == "status").unwrap();
            assert_eq!(status["workspace_access"].as_str(), wanted.map(|why| why.as_str()));
            t.host.on_control(Control::SetLockedAccess(true));
            assert_eq!(t.host.workspace_access(), wanted.filter(|reason| *reason != Reason::Locked));
            t.host.on_control(Control::SetLockedAccess(false));
            assert_eq!(t.host.workspace_access(), wanted);
            let phone = t.controller_key();
            let offer = t.offer_from(&phone, PHONE, "workspace", BROWSER_SDP);
            let reported = statuses(&offer);
            assert_eq!(reported[0]["workspaces"][0]["session"], "workspace");
            assert!(reported[0].get("holder").is_none());
            assert!(t.host.terminal.as_ref().unwrap().contains("workspace"));
            t.host.on_ended("workspace");
        }
    }

    #[test]
    fn workspace_disconnection_leaves_the_other_page_and_never_locks() {
        let mut t = Test::with_features("workspace-disconnect", true, true, Features {
            desktop: Some(crate::platform::TEST_DESKTOP), browser: true, ..Features::default()
        });
        t.host.auto_lock = true;
        let ops = t.workspace_ops();
        let first = t.workspace_session("first", "one");
        let second = t.workspace_session("second", "two");
        t.host.report();
        let listed = t.shown.lock().unwrap().last().unwrap().workspaces.clone();
        assert_eq!(listed.iter().map(|entry| entry.session.as_str()).collect::<Vec<_>>(), ["first", "second"]);
        t.host.on_control(Control::DisconnectWorkspace("first".into()));
        assert_eq!(reason(&first), Some(Reason::Ended));
        assert!(second.try_recv().is_err());
        t.host.on_ended("first");
        assert!(t.host.workspaces.get("second").is_some());
        assert!(ops.recv_timeout(Duration::from_millis(100)).is_err());
    }


    #[test]
    fn queued_workspace_revocations_apply_before_the_next_offer() {
        for revoked in [WorkspaceState::NO_USER, WorkspaceState { user: Some(2), locked: false }] {
            let mut t = Test::with_features("queued-workspace-revocation", true, true, Features {
                desktop: Some(crate::platform::TEST_DESKTOP), browser: true, ..Features::default()
            });
            let phone = t.controller_key();
            let old = t.workspace_session("old", "page");
            let other = t.workspace_session("other", "another");
            t.control.send(Control::WorkspaceChanged(revoked)).unwrap();
            t.control.send(Control::WorkspaceChanged(WorkspaceState::READY)).unwrap();
            t.offer_from(&phone, PHONE, "next", BROWSER_SDP);
            let why = if revoked.user.is_some() { Reason::UserChanged } else { Reason::NoUserSession };
            assert_eq!(reason(&old), Some(why));
            assert_eq!(reason(&other), Some(why));
            assert!(t.host.workspaces.get("next").is_some());
            t.host.on_ended("old");
            assert!(t.host.terminal.as_ref().unwrap().contains("next"));
        }
    }

    #[test]
    fn sound_capability_follows_the_desktop_switch() {
        let mut t = Test::new("sound-cap", false, false);
        let rx = t.holding(PHONE);
        let advertises_sound = |m: &Value| m["caps"].as_array().unwrap().iter().any(|c| c == wire::caps::AUDIO);
        assert!(advertises_sound(&serde_json::to_value(t.host.hello()).unwrap()));
        for on in [false, true] {
            t.host.on_control(Control::SetSound(on));
            assert!(matches!(rx.try_recv(), Ok(SessionEvent::Sound(value)) if value == on));
            let told = rx.try_iter().find_map(|event| if let SessionEvent::Caps(caps) = event { Some(caps) } else { None });
            assert_eq!(told, (!on).then(|| t.host.browser_caps()), "a connection that is open hears only that sound went");
            let hello = t.sent().into_iter().find(|m| m["type"] == "hello").unwrap();
            assert_eq!(advertises_sound(&hello), on);
            let features = t.host.features();
            assert_eq!(features.desk_caps(on).iter().any(|c| c == wire::caps::AUDIO), on);
            assert!(!features.workspace_control_caps().iter().any(|c| c == wire::caps::AUDIO));
        }
        let headless = Test::with_features("sound-headless", false, false, Features::default());
        assert!(!advertises_sound(&serde_json::to_value(headless.host.hello()).unwrap()));
    }


    #[test]
    fn readmission_replaces_only_the_workspace_with_that_login_and_page() {
        let mut t = Test::with_features("workspace-readmission", true, true, Features {
            browser: true, ..Features::default()
        });
        let page = wire::host_key::encode(&[1; 16]);
        let old = t.workspace_session("old", &page);
        let others: Vec<_> = (1..wire::MAX_WORKSPACES).map(|i| t.workspace_session(&format!("other-{i}"), &format!("page-{i}"))).collect();
        let key = t.controller_key();
        t.offer_from(&key, PHONE, "replacement", BROWSER_SDP);
        assert_eq!(reason(&old), Some(Reason::Failed));
        t.host.on_ended("old");
        assert!(t.host.workspaces.get("replacement").is_some());
        assert_eq!(t.host.workspaces.entries().count(), wire::MAX_WORKSPACES);
        assert!(others.iter().all(|other| other.try_recv().is_err()));
        t.host.on_ended("replacement");
        let _sixteenth = t.workspace_session("sixteenth", "sixteenth-page");
        let refused = t.offer_from(&key, PHONE, "seventeenth", BROWSER_SDP);
        let reply = refused.iter().find(|m| m["type"] == "bye" && m["session"] == "seventeenth").unwrap();
        assert_eq!(reply["reason"], "full");
    }

    #[test]
    fn a_login_needs_the_computer_key_and_current_authority() {
        let mut t = Test::new("proof", true, true);
        let wrong = p256::ecdsa::SigningKey::from_slice(&[9; 32]).unwrap();
        assert_eq!(t.signed_offer(&wrong, "wrong-key")[0]["reason"], "auth");
        let key = t.controller_key();
        t.host.authority.logins.clear();
        assert_eq!(t.signed_offer(&key, "removed-login")[0]["reason"], "auth");
    }


    #[test]
    fn desktop_handoff_keeps_the_displaced_browser_and_workspace() {
        let mut t = Test::with_features("desk-handoff", true, true, Features {
            desktop: Some(crate::platform::TEST_DESKTOP), browser: true, ..Features::default()
        });
        let first = t.workspace_session("first", "one");
        let second = t.workspace_session("second", "two");
        t.host.open_desk("unknown", desk_view(), None, true);
        assert!(t.host.sessions.desk.current().is_none());
        t.host.open_desk("first", desk_view(), None, false);
        let Ok(SessionEvent::DeskGranted { activity, .. }) = first.try_recv() else { panic!("expected desk grant") };
        activity.record(Instant::now());
        t.host.open_desk("second", desk_view(), None, false);
        assert!(matches!(second.try_recv(), Ok(SessionEvent::DeskMessage(Message::DeskRefused { why: wire::control::DeskRefusal::Active, holder: Some(holder) })) if holder.session == "first"));
        t.host.open_desk("second", desk_view(), None, true);
        assert!(matches!(first.try_recv(), Ok(SessionEvent::DeskMessage(Message::DeskClosed { reason: wire::control::DeskCloseReason::Taken, by: Some(by) })) if by == "Phone"));
        assert!(matches!(second.try_recv(), Ok(SessionEvent::DeskGranted { .. })));
        assert!(t.host.terminal.as_ref().unwrap().contains("first"));
        assert_eq!(t.host.sessions.desk.current().unwrap().id, "second");
        t.host.on_update(SessionUpdate::DeskRelease("second".into()));
        assert!(matches!(second.try_recv(), Ok(SessionEvent::DeskMessage(Message::DeskClosed { reason: wire::control::DeskCloseReason::Left, .. }))));
        assert!(t.host.terminal.as_ref().unwrap().contains("second"));
        assert!(t.host.sessions.desk.current().is_none());
    }

    #[test]
    fn only_ends_that_give_up_control_lock_the_computer() {
        type EndDesk = fn(&mut Test);
        let cases: [(&str, EndDesk, bool); 8] = [
            ("page replaced", |t| {
                let key = t.controller_key();
                t.signed_offer(&key, "replacement");
                assert!(t.host.workspaces.get("replacement").is_some());
                t.host.on_ended("desk");
            }, false),
            ("taken by another device", |t| {
                let (handle, _other) = channel();
                t.host.workspaces.start(Entry { id: "other".into(), name: "Laptop".into(), user: "u2".into(),
                    controller: "laptop".into(), page: "other-page".into(), since: 0, handle });
                t.host.workspaces.established("other");
                t.host.open_desk("other", desk_view(), None, true);
                assert_eq!(t.host.sessions.desk.current().unwrap().id, "other");
                assert!(t.shown.lock().unwrap().iter().all(|status| status.controller.is_some()));
            }, false),
            ("left after the hold", |t| t.host.on_update(SessionUpdate::DeskRelease("desk".into())), true),
            ("person at the computer", |t| t.host.on_control(Control::Disconnect), true),
            ("remote access off", |t| t.host.on_control(Control::SetRemoteAccess(false)), true),
            ("device removed", |t| t.host.reconcile_authority(LiveAuthority::default()), true),
            ("path lost for good", |t| {
                t.host.on_update(SessionUpdate::PathChanged("desk".into(), Some(Instant::now())));
                t.host.on_update(SessionUpdate::Ended("desk".into()));
            }, true),
            ("user changed", |t| t.host.on_control(Control::WorkspaceChanged(WorkspaceState { user: Some(2), locked: false })), false),
        ];
        for (index, (what, end, lock)) in cases.into_iter().enumerate() {
            let mut t = Test::with_features(&format!("desk-lock-{index}"), true, true, Features {
                desktop: Some(crate::platform::TEST_DESKTOP), browser: true, ..Features::default()
            });
            let page = wire::host_key::encode(&[1; 16]);
            let _desk = t.workspace_session("desk", &page);
            t.host.auto_lock = true;
            let ops = t.workspace_ops();
            t.host.open_desk("desk", desk_view(), None, false);
            t.shown.lock().unwrap().clear();
            end(&mut t);
            assert!(t.host.sessions.desk.get("desk").is_none(), "{what}");
            let locked = std::iter::from_fn(|| ops.recv_timeout(Duration::from_millis(100)).ok())
                .filter(|op| *op == Op::LockScreen).count();
            assert_eq!(locked, usize::from(lock), "{what}");
        }
    }

    /// A phone the host proxies has a seat of its own: taken, handed over and given up as the
    /// host's is, and its sessions last only as long as its connection and its browser switch.
    #[test]
    fn a_proxied_devices_seat_follows_its_connection_and_its_switch() {
        use crate::devices::testing::{Port, ID};
        let mut t = Test::new("proxied-seat", true, true);
        let port = Arc::new(Port::default());
        t.host.devices = Some(crate::devices::Devices::testing(port.clone()));
        let key = t.controller_key();
        let switch = |t: &Test, counter: u64, on: bool| {
            let mut enrollment = t.host.cfg.enrollment.clone().unwrap();
            enrollment.set_browser(ID, counter, on);
            KeySync::Finished(t.host.key_revision, enrollment, Ok((KeyStatus::Ready, LiveAuthority { logins: [PHONE.into()].into(), ..LiveAuthority::default() })))
        };
        // Why `session` was refused, if it was: an earlier one's end may come in between.
        let offer = |t: &mut Test, session: &str, page: u8| {
            let sent = t.offer_for(ID, page, &key, PHONE, session, BROWSER_SDP);
            sent.iter().find(|m| m["type"] == "bye" && m["session"] == session).map(|m| m["reason"].clone())
        };
        let claims = |calls: &crate::devices::testing::Calls| calls.0.lock().unwrap().iter().filter_map(|c| match c {
            Call::DeskClaim { session } => Some(format!("+{session}")),
            Call::VideoStop { session } => Some(format!("-{session}")),
            _ => None,
        }).collect::<Vec<_>>();

        let first = port.plug();
        assert_eq!(offer(&mut t, "a", 1), Some(json!("browser_off")), "found, but not turned on");
        let on = switch(&t, 1, true);
        t.host.on_key_sync(on);
        for (session, page) in [("a", 1), ("b", 2)] {
            assert_eq!(offer(&mut t, session, page), None);
        }
        t.host.open_desk("a", desk_view(), None, false);
        t.host.device_desks[ID].seat.activity().record(Instant::now());
        t.host.open_desk("b", desk_view(), None, false);
        assert_eq!(claims(&first), ["+a"], "someone is using it");
        t.host.open_desk("b", desk_view(), None, true);
        assert_eq!(claims(&first), ["+a", "-a", "+b"]);
        assert!(t.host.sessions.desk.current().is_none() && t.calls.0.lock().unwrap().iter().all(|c| !matches!(c, Call::DeskClaim { .. })), "the host's own desk is another seat");

        // Unplugged and plugged in again: another connection, whose sessions start anew.
        let second = port.plug();
        t.host.on_control(Control::DevicesChanged);
        assert_eq!(claims(&first).last().unwrap(), "-b");
        assert!(t.host.workspaces.get("a").is_none() && t.host.workspaces.get("b").is_none());
        assert_eq!(offer(&mut t, "c", 3), None);
        t.host.open_desk("c", desk_view(), None, false);
        assert_eq!(claims(&second), ["+c"]);
        for gone in ["a", "b"] { t.host.on_ended(gone); }
        assert!(t.host.device_desks[ID].seat.get("c").is_some(), "the end of an old session leaves the new one's seat");

        let off = switch(&t, 2, false);
        t.host.on_key_sync(off);
        assert_eq!(claims(&second), ["+c", "-c"]);
        assert!(t.host.workspaces.get("c").is_none());
        t.host.on_ended("c");
        assert!(t.host.device_desks.is_empty() && t.host.session_devices.is_empty(), "nothing of it is kept");
        let on = switch(&t, 3, true);
        t.host.on_key_sync(on);
        port.unplug();
        assert_eq!(offer(&mut t, "d", 4), Some(json!("offline")));
    }

    /// The clipboard of a phone is shared with who controls it as the computer's own is, and
    /// follows the same switch.
    #[test]
    fn a_proxied_device_shares_its_clipboard_as_the_computer_does() {
        let mut t = Test::with_features("proxied-clip", true, true, Features {
            desktop: Some(crate::platform::TEST_DESKTOP), browser: true, ..Features::default()
        });
        let port = Arc::new(crate::devices::testing::Port::default());
        port.plug();
        let device = crate::devices::Devices::testing(port).open(crate::devices::testing::ID).unwrap();
        let session = t.workspace_session("s1", "one");
        t.host.session_devices.insert("s1".into(), device.clone());
        t.host.device_desks.insert(device.id.clone(), DeviceDesk { seat: Registry::default(), device });
        t.host.clip_share = true;
        t.host.open_desk("s1", desk_view(), None, false);
        t.host.set_clip_share(false);
        let shares: Vec<bool> = session.try_iter().filter_map(|e| match e {
            SessionEvent::DeskGranted { clip_share, .. } => Some(clip_share),
            SessionEvent::ClipShare(on) => Some(on),
            _ => None,
        }).collect();
        assert_eq!(shares, [true, false]);
    }

    /// While the same phone is held through its other entry, a session here takes it over only when
    /// asked to; taken over there, the session here ends as on any takeover.
    #[test]
    fn a_linked_entry_shares_one_hold_with_its_other_entry() {
        let mut t = Test::with_features("linked-hold", true, true, Features {
            desktop: Some(crate::platform::TEST_DESKTOP), browser: true, ..Features::default()
        });
        let session = t.workspace_session("s1", "one");
        let used = |t: &mut Test, how: &str| { t.host.on_message(&json!({ "type": "linked-use", "device": "H1", "use": how }).to_string()); };
        for (how, force, granted) in [("held", false, false), ("ai", false, true), ("held", false, true), ("free", false, true)] {
            used(&mut t, how);
            t.host.open_desk("s1", desk_view(), None, force);
            let got = session.try_recv();
            assert_eq!(matches!(got, Ok(SessionEvent::DeskGranted { .. })), granted, "{how}: a session that holds it keeps it");
        }
        t.host.on_message(&json!({ "type": "release", "device": "H1", "by": "Tablet" }).to_string());
        assert!(matches!(session.try_recv(), Ok(SessionEvent::DeskMessage(Message::DeskClosed { reason: wire::control::DeskCloseReason::Taken, by: Some(by) })) if by == "Tablet"));
        assert!(t.host.sessions.desk.current().is_none());
        used(&mut t, "held");
        t.host.open_desk("s1", desk_view(), None, true);
        assert!(matches!(session.try_recv(), Ok(SessionEvent::DeskGranted { .. })), "taken over");
        t.host.start_signaling();
        assert!(gate::read(&t.host.access).linked.is_empty(), "a new connection says it again");
    }

    /// A person pauses, resumes and ends one AI session; the status says so, and names the
    /// devices AI clients act on while they do.
    #[test]
    fn one_ai_session_is_paused_and_ended_and_its_acts_are_reported() {
        let mut t = Test::new("ai-control", true, true);
        let claude = t.seated(Seat::Ai, "a1", CLAUDE);
        let cursor = t.seated(Seat::Ai, "a2", CURSOR);
        t.host.status_changed();
        t.sent();
        for (action, paused) in [("pause", json!(true)), ("resume", Value::Null)] {
            t.host.on_message(&json!({ "type": "ai-control", "session": "a1", "action": action }).to_string());
            let sent = t.sent();
            let sessions = &statuses(&sent)[0]["ai_sessions"];
            let marks: BTreeMap<_, _> = sessions.as_array().unwrap().iter().map(|s| (s["session"].as_str().unwrap(), s["paused"].clone())).collect();
            assert_eq!((&marks["a1"], &marks["a2"]), (&paused, &Value::Null), "{action}");
            assert!(matches!(claude.try_iter().last(), Some(SessionEvent::AiAccess)), "{action}: its tunnels hear of it");
        }
        // A client that leaves and comes back is still paused; ended, it starts anew.
        t.host.on_message(&json!({ "type": "ai-control", "session": "a1", "action": "pause" }).to_string());
        t.host.on_update(SessionUpdate::Ended("a1".into()));
        let claude = t.seated(Seat::Ai, "a3", CLAUDE);
        assert!(gate::read(&t.host.access).paused.contains(CLAUDE));
        assert_eq!(t.host.ai_holders().iter().find(|h| h.session == "a3").unwrap().paused, Some(true));
        cursor.try_iter().for_each(drop);
        t.host.on_message(&json!({ "type": "ai-control", "session": "a3", "action": "end" }).to_string());
        assert!(gate::read(&t.host.access).paused.is_empty());
        assert!(matches!(claude.try_iter().last(), Some(SessionEvent::End(End { reason: Reason::Ended, .. }))));
        assert!(!cursor.try_iter().any(|e| matches!(e, SessionEvent::End(_))), "the other session goes on");

        let watching = t.seated(Seat::Desk, "b1", PHONE);
        t.sent();
        let mark = Message::AiAct { display: "d".into(), points: None, area: None, ms: 0 };
        for device in ["H1", "another"] { t.host.on_update(SessionUpdate::AiMark(device.into(), mark.clone())); }
        assert_eq!(watching.try_iter().filter(|e| matches!(e, SessionEvent::AiMark(m) if *m == mark)).count(), 1, "who has its screen open is shown where");
        for _ in 0..2 { t.host.on_update(SessionUpdate::AiActing("H1".into())); }
        let sent = t.sent();
        assert_eq!((statuses(&sent).len(), &statuses(&sent)[0]["ai_input"]), (1, &json!(["H1"])));
        let acted = t.host.ai_acted["H1"];
        t.host.expire_ai_acting(acted + AI_ACTING - Duration::from_millis(1));
        assert!(t.sent().is_empty());
        t.host.expire_ai_acting(acted + AI_ACTING);
        assert_eq!(statuses(&t.sent())[0]["ai_input"], Value::Null);
    }

    /// Commands on a phone end when its AI level drops below full, or remote access closes.
    #[test]
    fn commands_on_a_phone_end_with_its_full_level() {
        use crate::devices::testing::{Port, ID};
        let mut t = Test::new("phone-commands", true, true);
        let port = Arc::new(Port::default());
        t.host.devices = Some(crate::devices::Devices::testing(port.clone()));
        let phone = port.plug();
        let level = |t: &Test, level: Option<types::Level>| t.host.change_ai_access(|access| {
            access.levels.remove(ID);
            if let Some(level) = level { access.levels.insert(ID.into(), level); }
        });
        let stops = |want: usize| {
            let end = Instant::now() + Duration::from_secs(5);
            while phone.1.lock().unwrap().len() < want && Instant::now() < end { std::thread::sleep(Duration::from_millis(5)); }
            assert_eq!(*phone.1.lock().unwrap(), vec![Op::StopAll; want]);
        };
        for (next, want) in [(Some(types::Level::Full), 0), (Some(types::Level::Basic), 1), (None, 1), (Some(types::Level::Full), 1), (None, 2)] {
            level(&t, next);
            stops(want);
        }
        t.host.on_control(Control::SetRemoteAccess(false));
        stops(3);
    }

    /// An AI client acts on a phone, and what it does there goes on, only while it may.
    #[test]
    fn input_on_a_phone_ends_with_the_right_to_act() {
        use crate::devices::testing::{Port, ID};
        use types::Level::{Basic, Full, View};
        let mut t = Test::new("phone-input", true, true);
        let port = Arc::new(Port::default());
        t.host.devices = Some(crate::devices::Devices::testing(port.clone()));
        let phone = port.plug();
        let _claude = t.seated(Seat::Ai, "a1", CLAUDE);
        let _cursor = t.seated(Seat::Ai, "a2", CURSOR);
        let after = |change: &dyn Fn(&mut Access)| {
            t.host.change_ai_access(change);
            let told = std::mem::take(&mut *phone.0.lock().unwrap()).into_iter().rev();
            told.into_iter().find_map(|call| if let Call::AiSessions { sessions } = call { Some(sessions) } else { None }).expect("the phone is told")
        };
        for (level, may) in [(Full, &["a1", "a2"][..]), (Basic, &["a1", "a2"]), (View, &[]), (Basic, &["a1", "a2"])] {
            assert_eq!(after(&|access| { access.levels.insert(ID.into(), level); }), may, "{level:?}");
        }
        assert_eq!(after(&|access| { access.paused.insert(CLAUDE.into()); }), ["a2"], "the paused client's alone");
        assert_eq!(after(&|access| access.paused.clear()), ["a1", "a2"]);
    }

    /// The computer's own browser switch ends the sessions already open, terminals included.
    #[test]
    fn turning_browser_access_off_ends_open_sessions() {
        let mut t = Test::new("browser-off", true, true);
        let desk = t.holding(PHONE);
        t.host.terminal = Some(Terminals::with_test_terminals("desk", t.host.updates_tx.clone()));
        let switch = |t: &mut Test, counter: u64, on: bool| {
            let mut enrollment = t.host.cfg.enrollment.clone().unwrap();
            enrollment.set_browser("H1", counter, on);
            let authority = LiveAuthority { logins: [PHONE.into()].into(), ..LiveAuthority::default() };
            t.host.on_key_sync(KeySync::Finished(t.host.key_revision, enrollment, Ok((KeyStatus::Ready, authority))));
        };
        switch(&mut t, 1, false);
        assert!(matches!(desk.try_iter().last(), Some(SessionEvent::End(End { reason: Reason::BrowserOff, .. }))));
        assert!(t.host.workspaces.entries().next().is_none() && t.host.sessions.desk.current().is_none());
        t.calls.0.lock().unwrap().clear();
        t.host.on_message(&json!({ "type": "thumbs", "on": true }).to_string());
        assert!(t.calls.0.lock().unwrap().is_empty(), "no previews of it either");
        assert!(!t.host.overview_allowed(), "nor its load");
        t.host.replaced.clear();
        for (counter, on) in [(2, false), (3, true)] {
            switch(&mut t, counter, on);
            let sent = t.sent();
            let status = statuses(&sent)[0];
            assert_eq!((status.get("terminals").is_some(), status.get("remote_off")), (on, None), "its terminals are for browsers alone");
        }
    }

    #[test]
    fn a_malformed_offer_is_refused_before_any_check() {
        let mut t = Test::new("malformed", true, true);
        let auth = json!({ "k": "host-mac", "nonce": "n", "key_epoch": 0 });
        let offer = json!({ "type": "offer", "session": "s1", "epoch": 0, "sdp": "v=0", "ice": [], "user": "u", "login_id": "phone", "auth": auth });
        for (case, field, value) in [
            ("no proof", "auth", Value::Null), ("no login", "login_id", Value::Null), ("no ICE configuration", "ice", Value::Null),
            ("an epoch that is no number", "epoch", json!("0")), ("an unknown proof", "auth", json!({ "k": "other", "nonce": "n", "key_epoch": 0 })),
        ] {
            let mut bad = offer.clone();
            if value.is_null() { bad.as_object_mut().unwrap().remove(field); } else { bad[field] = value; }
            t.host.on_message(&bad.to_string());
            assert_eq!(t.sent(), [json!({ "type": "bye", "session": "s1", "reason": "auth" })], "{case}");
            assert!(t.host.sessions.desk.current().is_none(), "{case}");
        }
    }

    #[test]
    fn a_repeated_offer_goes_to_the_session_that_holds_the_computer() {
        let mut t = Test::new("repeat", true, true);
        let rx = t.holding("c1");
        t.host.on_message(&json!({ "type": "offer", "session": "s1", "epoch": 0, "sdp": "v=0", "ice": [], "user": "u", "login_id": "c1", "auth": { "k": "host-mac", "nonce": "n", "key_epoch": 0 } }).to_string());
        assert!(matches!(rx.try_recv(), Ok(SessionEvent::Negotiate { epoch: 0, .. })), "answered again by the session, not admitted anew");
        assert!(t.sent().is_empty(), "no refusal, no new nonce used");
        t.host.on_message(&json!({ "type": "restart", "session": "s1", "login_id": "c1", "epoch": 3, "sdp": "v=0", "ice": [] }).to_string());
        assert!(matches!(rx.try_recv(), Ok(SessionEvent::Negotiate { epoch: 3, .. })));
        t.host.on_message(&json!({ "type": "bye", "session": "s1", "reason": "failed" }).to_string());
        assert!(matches!(rx.try_recv(), Ok(SessionEvent::PeerBye(Reason::Failed))), "the browser's bye with its reason");
    }

    #[test]
    fn the_status_names_the_holder_until_it_ends() {
        let mut t = Test::new("status", true, true);
        let _rx = t.holding("c1");
        t.host.status_changed();
        let sent = t.sent();
        assert_eq!(statuses(&sent)[0]["holder"], json!({ "session": "s1", "cred": "c1", "name": "Ann", "user": "u", "established": true, "since": 0 }));
        t.host.on_update(SessionUpdate::Ended("s1".into()));
        let sent = t.sent();
        assert_eq!(statuses(&sent).len(), 1);
        assert!(statuses(&sent)[0].get("holder").is_none(), "nobody holds it: no holder");
    }

    #[test]
    fn the_person_here_ends_the_session_with_its_reason() {
        let mut t = Test::new("end", true, true);
        let rx = t.holding("c1");
        t.host.on_control(Control::Disconnect);
        assert!(matches!(rx.try_recv(), Ok(SessionEvent::DeskMessage(Message::DeskClosed { reason: wire::control::DeskCloseReason::Ended, .. }))));
        assert!(t.host.workspaces.get("s1").is_some());
        t.host.on_control(Control::Quit);
        assert_eq!(reason(&rx), Some(Reason::Ended));
        assert!(t.host.quit);
        let rx = t.holding(PHONE);
        t.host.reconcile_authority(LiveAuthority::default());
        assert_eq!(reason(&rx), Some(Reason::Ended));
    }

    #[test]
    fn an_off_host_refuses_every_new_connection() {
        for desktop in [None, Some(crate::platform::TEST_DESKTOP)] {
            let mut t = Test::with_remote_access("remote-off", false, true, Features { desktop, ..Features::default() }, false);
            let offer = json!({ "type": "offer", "session": "offer", "epoch": 0, "sdp": "v=0", "ice": [], "user": "u", "login_id": "phone", "auth": { "k": "host-mac", "nonce": "n", "key_epoch": 0 } });
            for (kind, message) in [("challenge", json!({ "type": "challenge", "session": "challenge" })), ("offer", offer)] {
                t.host.on_message(&message.to_string());
                assert_eq!(t.sent(), [json!({ "type": "bye", "session": kind, "reason": "remote_off" })]);
            }
            assert!(t.host.pages.is_empty());
        }
    }

    /// Records host requests to the user or administrator workspace.
    struct WorkspaceCalls(Sender<Op>);

    impl crate::workspace::Workspace for WorkspaceCalls {
        fn call(&self, op: Op) -> crate::workspace::Answer {
            self.0.send(op).unwrap();
            Ok(Value::Null)
        }

        #[cfg(desktop_host)]
        fn desktop(&self, _: crate::workspace::DesktopOp) -> crate::workspace::Answer { unreachable!() }
    }

    #[test]
    fn a_change_of_attention_reports_the_terminals_again() {
        let mut t = Test::new("attention", true, true);
        t.host.terminal = Some(Terminals::with_test_terminals("desk", t.host.updates_tx.clone()));
        t.host.on_update(SessionUpdate::TerminalChanged);
        let attention = |sent: &[Value]| statuses(sent).last().map(|status| status["terminals"].as_array().unwrap()
            .iter().filter_map(|terminal| terminal.get("attention").cloned()).collect::<Vec<_>>());
        assert_eq!(attention(&t.sent()), Some(vec![]));
        t.host.on_update(SessionUpdate::TerminalPresentation);
        assert_eq!(attention(&t.sent()), None, "nothing changed: no status");
        let id = t.host.terminal.as_ref().unwrap().status()[0].id;
        t.host.terminal.as_ref().unwrap().report_program(id, "state=blocked:kind=permission:app=codex");
        t.host.on_update(SessionUpdate::TerminalPresentation);
        assert_eq!(attention(&t.sent()), Some(vec![json!("waiting")]));
    }

    #[test]
    fn turning_remote_access_off_revokes_both_seats_and_their_resources() {
        let mut t = Test::new("remote-cleanup", true, true);
        t.host.pages.insert((PHONE.into(), "page".into()), Instant::now() + Duration::from_secs(60));
        let desk = t.seated(Seat::Desk, "desk", PHONE);
        let ai = t.seated(Seat::Ai, "ai", CLAUDE);
        t.host.terminal = Some(Terminals::with_test_terminals("desk", t.host.updates_tx.clone()));
        let (user, user_ops) = std::sync::mpsc::channel();
        let (admin, admin_ops) = std::sync::mpsc::channel();
        t.host.workspace = Some(Arc::new(WorkspaceCalls(user)));
        t.host.admin = Some(Arc::new(WorkspaceCalls(admin)));

        t.host.on_control(Control::SetRemoteAccess(false));
        for seat in [&desk, &ai] {
            assert_eq!(reason(seat), Some(Reason::RemoteOff));
        }
        assert!(t.host.sessions.desk.current().is_none() && t.host.sessions.ai.entries().next().is_none());
        assert!(t.host.pages.is_empty());
        let terminals = t.host.terminal.as_ref().unwrap().status();
        assert_eq!(terminals.len(), 2);
        assert!(terminals.iter().any(|terminal| !terminal.attached && terminal.name == "Phone"));
        assert!(terminals.iter().any(|terminal| terminal.attached && terminal.here == Some(true)));
        for ops in [user_ops, admin_ops] {
            assert_eq!(ops.recv_timeout(Duration::from_secs(1)).unwrap(), Op::StopAll);
            assert!(ops.try_recv().is_err());
        }
        assert!(t.sent().is_empty());
        assert!(!t.shown.lock().unwrap().last().unwrap().remote_access);
        t.host.replaced.clear();
        t.host.status_changed();
        let sent = t.sent();
        assert_eq!((&statuses(&sent)[0]["remote_off"], statuses(&sent)[0].get("terminals")), (&json!(true), None));

        t.host.on_control(Control::SetRemoteAccess(true));
        assert!(t.shown.lock().unwrap().last().unwrap().remote_access);
        t.host.on_message(r#"{"type":"challenge","session":"new"}"#);
        assert_eq!(t.sent()[0]["type"], "nonce");
    }

    #[cfg(windows)]
    fn with_panel_presence(name: &str, state: WorkspaceState, present: &[u64]) -> Test {
        let features = Features { desktop: Some(crate::platform::TEST_DESKTOP), browser: true, ..Features::default() };
        Test::with_params(name, true, true, features, true, |p| {
            let panels = present.iter().copied().map(test_panel).collect();
            p.panel_presence = Some((state, PanelPresence {
                identity: state.user.map(test_panel),
                panels,
                console_session: || 1,
            }));
        })
    }

    #[cfg(windows)]
    fn test_panel(user: u64) -> crate::service::ipc::WorkspaceIdentity {
        serde_json::from_value(json!({ "sid": format!("S-1-5-21-{user}"), "session": user })).unwrap()
    }

    #[cfg(windows)]
    mod presence {
        use super::*;

        #[test]
        fn reopening_the_gate_serves_pending_overview_requests_on_the_same_socket() {
            let ready = WorkspaceState { user: Some(1), locked: false };
            for (vitals, reconnect) in [(false, false), (true, false), (true, true)] {
                let mut t = with_panel_presence("pending-overview", ready, &[]);
                t.host.machine = Some(types::Machine { cpu: "Test CPU".into(), cores: 1, threads: 1, memory: 1 });
                t.host.start_signaling();
                let request = json!({ "type": "thumbs", "on": true, "vitals": vitals }).to_string();
                assert!(!t.q.on_message(&mut t.host, &request));
                assert!(!t.q.on_message(&mut t.host, r#"{"type":"thumbs","on":true}"#));
                assert!(!t.host.serve_pending_overview());
                let previews = || t.calls.0.lock().unwrap().iter()
                    .filter(|call| **call == Call::Thumbnails { on: true }).count();
                assert_eq!(previews(), 0);

                if reconnect {
                    t.host.start_signaling();
                }
                t.control.send(Control::PanelsChanged(vec![test_panel(1)])).unwrap();
                t.q.drain_control(&mut t.host, None);
                assert!(t.host.remote_enabled());
                assert_eq!(t.host.serve_pending_overview(), vitals && !reconnect);
                assert!(!t.host.serve_pending_overview());
                assert_eq!(previews(), usize::from(!reconnect));
            }
        }

        #[test]
        fn the_initial_gate_uses_the_connected_panels_and_console_user() {
            let ready = WorkspaceState { user: Some(1), locked: false };
            for (state, panels, refusal) in [
                (WorkspaceState::NO_USER, &[1, 2][..], Some(Reason::NoUserSession)),
                (ready, &[], Some(Reason::PanelUnavailable)),
                (ready, &[2], Some(Reason::PanelUnavailable)),
                (ready, &[1, 2], None),
                (WorkspaceState { locked: true, ..ready }, &[1], None),
            ] {
                let mut t = with_panel_presence("initial-presence", state, panels);
                assert_eq!(t.host.remote_refusal(), refusal);
                t.host.set_remote_access(false);
                assert_eq!(t.host.remote_refusal(), Some(Reason::RemoteOff));
                t.host.set_remote_access(true);
                assert_eq!(t.host.remote_refusal(), refusal);
            }
        }

        #[test]
        fn losing_the_console_panel_clears_both_seats_and_requires_a_fresh_offer() {
            for (state, panels, expected) in [
                (WorkspaceState { user: Some(1), locked: false }, vec![test_panel(2)], Reason::PanelUnavailable),
                (WorkspaceState::NO_USER, vec![test_panel(1)], Reason::NoUserSession),
            ] {
                let ready = WorkspaceState { user: Some(1), locked: false };
                let mut t = with_panel_presence("panel-loss", ready, &[1]);
                let desk = t.seated(Seat::Desk, "desk", PHONE);
                let ai = t.seated(Seat::Ai, "ai", CLAUDE);
                let (user, ops) = channel();
                t.host.workspace = Some(Arc::new(WorkspaceCalls(user)));
                let now = Instant::now();
                t.host.pages.insert((PHONE.into(), "page".into()), now + Duration::from_secs(60));
                let old_nonce = t.host.nonces.issue("old-offer", now);
                t.control.send(Control::ConsoleWorkspaceChanged(state, state.user.map(test_panel))).unwrap();
                t.control.send(Control::PanelsChanged(panels)).unwrap();
                let offer = json!({ "type": "offer", "session": "desk", "epoch": 0, "sdp": "v=0", "ice": [], "user": "u", "login_id": "phone" });
                t.q.on_message(&mut t.host, &offer.to_string());
                for seat in [&desk, &ai] {
                    assert_eq!(reason(seat), Some(expected));
                }
                assert_eq!(t.sent(), [json!({ "type": "bye", "session": "desk", "reason": expected })]);
                assert!(t.host.sessions.desk.current().is_none() && t.host.sessions.ai.entries().next().is_none());
                assert!(t.host.pages.is_empty());
                assert!(matches!(ops.try_recv(), Err(TryRecvError::Empty)));
                t.host.on_message(r#"{"type":"challenge","session":"old-offer"}"#);
                assert_eq!(t.sent(), [json!({ "type": "bye", "session": "old-offer", "reason": expected })]);
                assert!(!t.host.on_message(r#"{"type":"thumbs","on":true,"vitals":true}"#));
                t.host.on_message(r#"{"type":"auditreq","probe":"audit","query":{}}"#);
                assert!(t.sent().is_empty());

                t.control.send(Control::PanelsChanged(vec![test_panel(1)])).unwrap();
                t.control.send(Control::ConsoleWorkspaceChanged(ready, Some(test_panel(1)))).unwrap();
                t.q.drain_control(&mut t.host, None);
                assert!(t.host.remote_enabled());
                assert!(!t.host.nonces.take("old-offer", &old_nonce, now));
                assert_eq!(t.offer()["reason"], "auth");
                t.signed_offer(&t.controller_key(), "fresh");
                assert!(t.host.workspaces.get("fresh").is_some());
                assert!(t.host.sessions.desk.current().is_none());
            }
        }

        #[test]
        fn changing_the_console_user_ends_both_seats_even_with_both_panels_connected() {
            let ready = WorkspaceState { user: Some(1), locked: false };
            for (worker_reconnects, agent_first, panels) in [
                (false, false, &[1, 2][..]),
                (true, false, &[1, 2]),
                (true, true, &[1, 2]),
                (true, true, &[1]),
            ] {
                let mut t = with_panel_presence("panel-user-change", ready, panels);
                let desk = t.seated(Seat::Desk, "desk", PHONE);
                let ai = t.seated(Seat::Ai, "ai", CLAUDE);
                t.host.panel_presence.as_mut().unwrap().console_session = || 2;
                let wait = agent_first.then(|| {
                    let (ready, wait) = channel();
                    let platform = crate::platform::Remote::new(channel().0);
                    t.host.on_control(Control::ConsoleAgent(2, AgentReady::new(platform, ready)));
                    assert_eq!(t.host.remote_refusal(), Some(Reason::NoUserSession));
                    assert_eq!(wait.try_recv(), Err(TryRecvError::Empty));
                    wait
                });
                if worker_reconnects {
                    t.host.on_control(Control::ConsoleWorkspaceChanged(WorkspaceState::NO_USER, None));
                    assert_eq!(t.host.remote_refusal(), Some(Reason::NoUserSession));
                }
                let new_workspace = || Control::ConsoleWorkspaceChanged(WorkspaceState { user: Some(2), ..ready }, Some(test_panel(2)));
                if !agent_first {
                    t.host.on_control(new_workspace());
                }
                assert_eq!(reason(&desk), Some(Reason::UserChanged));
                assert_eq!(reason(&ai), Some(Reason::UserChanged));
                if let Some(wait) = wait {
                    t.host.on_update(SessionUpdate::Ended("desk".into()));
                    t.host.on_update(SessionUpdate::Ended("ai".into()));
                    t.q.drain_local(&mut t.host, None);
                    assert_eq!(wait.try_recv(), Ok(()));
                }
                if agent_first {
                    t.host.on_control(new_workspace());
                }
                assert_eq!(t.host.remote_enabled(), panels.contains(&2));
                assert!(t.host.sessions.desk.current().is_none() && t.host.sessions.ai.entries().next().is_none());
            }

            let mut t = with_panel_presence("console-detached", ready, &[1]);
            let desk = t.seated(Seat::Desk, "desk", PHONE);
            let ai = t.seated(Seat::Ai, "ai", CLAUDE);
            t.host.panel_presence.as_mut().unwrap().console_session = || u32::MAX;
            t.q.drain_control(&mut t.host, None);
            assert_eq!(t.host.remote_refusal(), Some(Reason::NoUserSession));
            assert_eq!(reason(&desk), Some(Reason::UserChanged));
            assert_eq!(reason(&ai), Some(Reason::UserChanged));
        }
    }

    #[test]
    fn the_panel_hears_who_controls_and_what_changed() {
        let mut t = Test::new("report", true, true);
        let _rx = t.holding("c1");
        t.host.on_control(Control::Report);
        let s = t.shown.lock().unwrap().pop().expect("a status");
        assert_eq!((s.controller.as_deref(), s.name.as_str(), s.online), (Some("Ann"), "Desk", false));
        // Settings saved meanwhile show as saved.
        Config::update_in(&t.dir, |c| c.prevent_sleep = true).unwrap();
        t.host.on_control(Control::Report);
        assert!(t.shown.lock().unwrap().pop().unwrap().prevent_sleep);
        // The browser's clipboard switch is saved like the panel's, and comes back to the host.
        t.host.browser_set_clip_share(true);
        assert!(Config::load_from(&t.dir).unwrap().clip_share);
        assert!(t.q.control.try_iter().any(|c| c == Control::SetClipShare(true)));
    }

    #[test]
    fn ai_facts_use_the_platform_name_when_the_config_name_is_left_blank() {
        let mut t = Test::new("mac-name", true, true);
        t.host.on_control(Control::Report);
        assert_eq!(t.host.facts.read().unwrap().name, "Desk");
        Config::update_in(&t.dir, |c| c.name.clear()).unwrap();
        t.host.on_control(Control::Report);
        let name = t.host.facts.read().unwrap().name.clone();
        assert_eq!(name, crate::platform::facts_name(""));
    }

    #[test]
    fn platform_events_go_to_the_session_the_host_or_both() {
        let (events_tx, events) = channel();
        let (router, host) = Router::spawn(events, &Waker::default());
        // No session yet: its events are dropped, the host's still arrive.
        events_tx.send(PlatformEvent::Frame(Bytes(vec![1]))).unwrap();
        events_tx.send(PlatformEvent::DisplaysChanged(Vec::new())).unwrap();
        assert_eq!(host.recv_timeout(Duration::from_secs(5)).unwrap(), PlatformEvent::DisplaysChanged(Vec::new()));

        let (session_tx, session) = channel();
        *router.desk.lock().unwrap() = Some(session_tx);
        let d = DisplayInfo { id: "A".into(), x: 0, y: 0, w: 10, h: 10, primary: true };
        events_tx.send(PlatformEvent::Desktop(Desk::Winlogon)).unwrap();
        events_tx.send(PlatformEvent::Capturing { list: vec![d.clone()], current: d.clone() }).unwrap();
        events_tx.send(PlatformEvent::Thumbnail { display: "A".into(), jpeg: Bytes(vec![0xff, 0xd8]) }).unwrap();
        let to_session: Vec<PlatformEvent> = (0..2)
            .map(|_| match session.recv_timeout(Duration::from_secs(5)).unwrap() {
                SessionEvent::Platform(e) => e,
                _ => panic!("not a platform event"),
            })
            .collect();
        assert_eq!(to_session, vec![PlatformEvent::Desktop(Desk::Winlogon), PlatformEvent::Capturing { list: vec![d.clone()], current: d.clone() }]);
        // The input desktop is the host's too: the AI side reads it from the host's facts.
        assert_eq!(host.recv_timeout(Duration::from_secs(5)).unwrap(), PlatformEvent::Desktop(Desk::Winlogon));
        assert_eq!(host.recv_timeout(Duration::from_secs(5)).unwrap(), PlatformEvent::Capturing { list: vec![d.clone()], current: d });
        assert!(matches!(host.recv_timeout(Duration::from_secs(5)).unwrap(), PlatformEvent::Thumbnail { .. }));
        assert!(session.try_recv().is_err(), "thumbnails are the host's alone");
    }

    #[test]
    fn ai_admission_requires_permission_and_shares_the_computer_up_to_the_limit() {
        let mut t = Test::new("ai-admission", true, true);
        let [phone, claude, cursor] = t.grant_ai();
        // The bye for one session. An admitted session runs on its own thread and may end at any
        // time (these offers carry no usable SDP), so its bye can arrive with a later offer's answer.
        let bye = |sent: &[Value], session: &str| sent.iter().find(|m| m["type"] == "bye" && m["session"] == session).cloned();
        let reason = |sent: &[Value], session: &str| bye(sent, session).map(|m| m["reason"].as_str().unwrap().to_string());
        // Refused at admission; an admitted session's own end ("failed", it has no usable SDP) is not a refusal.
        let refused = |sent: &[Value], session: &str| reason(sent, session).filter(|why| why != "failed");
        // E1: never allowed.
        assert_eq!(reason(&t.offer_from(&claude, CLAUDE, "a1", "v=0"), "a1").as_deref(), Some("ai_off"));
        t.switch(&phone, true, 10);
        // Never with media, never taking over.
        assert_eq!(reason(&t.offer_from(&claude, CLAUDE, "a2", "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n"), "a2").as_deref(), Some("forbidden"));
        // A desk holder does not use an AI slot.
        let _person = t.seated(Seat::Desk, "d1", PHONE);
        let sent = t.offer_from(&claude, CLAUDE, "a4", "v=0");
        let status = statuses(&sent).pop().cloned().expect("a status");
        assert_eq!((status["holder"]["session"].as_str(), status["ai_sessions"][0]["session"].as_str(), status["ai_state"].as_str()), (Some("d1"), Some("a4"), Some("on")));
        let _other: Vec<_> = (1..wire::MAX_AI_SESSIONS).map(|n| t.seated(Seat::Ai, &format!("slot{n}"), &format!("device{n}"))).collect();
        let sent = t.offer_from(&cursor, CURSOR, "ninth", "v=0");
        assert_eq!(reason(&sent, "ninth").as_deref(), Some("full"));
        t.host.on_ended("slot1");
        let sent = t.offer_from(&cursor, CURSOR, "a5", "v=0");
        assert!(refused(&sent, "a5").is_none(), "another device can join: {sent:?}");
        let status = statuses(&sent).pop().unwrap();
        assert_eq!(status["ai_sessions"].as_array().unwrap().len(), wire::MAX_AI_SESSIONS);
        assert_eq!(status["ai_sessions"][0]["session"], "a4");
        assert_eq!(status["ai_sessions"][wire::MAX_AI_SESSIONS-1]["session"], "a5");
        t.host.sessions.ai.established("a4");
        let sent = t.offer_from(&claude, CLAUDE, "a6", "v=0");
        assert!(refused(&sent, "a6").is_none(), "the same device replaces itself at capacity: {sent:?}");
        assert!(t.host.sessions.ai.get("a4").is_none());
        assert!(t.host.sessions.ai.get("a6").is_some());
        assert!(t.host.sessions.ai.get("a5").is_some());
        assert_eq!(t.host.replaced, ["a4"]);
        assert_eq!(t.host.sessions.desk.current().unwrap().id, "d1", "the person's session is untouched");
    }

    #[test]
    fn missing_desktop_permissions_keep_ai_out_only_where_no_tool_says_so_itself() {
        let desktop = |tools| Features { desktop: Some(crate::platform::DesktopFeatures { tools, ..crate::platform::TEST_DESKTOP }), ..Features::default() };
        for (index, features, refused) in [
            (0, Features::default(), None),
            (1, desktop(None), Some("permissions")),
            (2, desktop(Some(crate::platform::android::TOOLS)), None),
        ] {
            let mut t = Test::with_features(&format!("ai-permissions-{index}"), false, true, features);
            let [phone, claude, _] = t.grant_ai();
            assert_eq!(t.offer_from(&claude, CLAUDE, "off", "v=0")[0]["reason"], "ai_off", "case {index}");
            t.switch(&phone, true, 10);
            let _ = t.sent();
            let sent = t.offer_from(&claude, CLAUDE, "ai", "v=0");
            match refused {
                Some(reason) => assert_eq!(sent[0]["reason"], reason, "case {index}"),
                None => assert_eq!(statuses(&sent)[0]["ai_sessions"][0]["session"], "ai", "case {index}"),
            }
        }
    }

    /// Where a browser or AI client runs: this computer answers `here` when that is itself, and
    /// says nothing otherwise (what counts as itself is `peer::here`'s).
    #[test]
    fn a_locate_naming_this_computer_is_answered_here_and_no_other() {
        let mut t = Test::new("locate", true, true);
        let me = peer::here::machine().expect("this machine's locator");
        for (place, want) in [(vec!["x.example".to_string(), me], Some(json!({ "type": "here", "probe": "p1" }))), (vec!["machine:00".into()], None)] {
            t.host.on_message(&json!({ "type": "locate", "probe": "p1", "where": place }).to_string());
            let got = t.q.out.recv_timeout(Duration::from_millis(1500)).ok().map(|m| serde_json::from_str::<Value>(&m).unwrap());
            assert_eq!(got, want, "{place:?}");
        }
    }

    #[test]
    fn a_relay_list_is_answered_with_measured_round_trips() {
        let mut t = Test::new("relay-rtt", true, true);
        let socket = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let addr = socket.local_addr().unwrap();
        let responder = std::thread::spawn(move || {
            let mut request = [0; 20];
            let (_, source) = socket.recv_from(&mut request).unwrap();
            // A Binding success with a fixed XOR-MAPPED-ADDRESS. Echo the transaction ID.
            let mut answer = [
                0x01, 0x01, 0, 12, 0x21, 0x12, 0xa4, 0x42, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                0, 0x20, 0, 8, 0, 1, 0x32, 0x9a, 0x5e, 0x12, 0xa4, 0x43,
            ];
            answer[8..20].copy_from_slice(&request[8..20]);
            socket.send_to(&answer, source).unwrap();
        });
        t.host.on_message(&json!({ "type": "relay-list", "probe": "p1", "relays": { "node": addr.to_string() } }).to_string());
        let report = t.q.out.recv_timeout(Duration::from_secs(5)).unwrap();
        let Wire::RelayRtts { probe, rtts } = serde_json::from_str(&report).unwrap() else { panic!("expected a measurement report") };
        assert_eq!(probe, "p1");
        assert_eq!(rtts.len(), 1);
        assert!(rtts.contains_key("node"));
        responder.join().unwrap();
    }

    #[test]
    fn a_stop_pressed_during_key_sync_survives_its_save_and_its_result() {
        let mut t = Test::new("ai-stop-sync", true, true);
        let [phone, ..] = t.grant_ai();
        t.switch(&phone, true, 10);
        let read_by_worker = t.host.cfg.enrollment.clone().unwrap();
        t.host.on_control(Control::StopAi);
        let resume = t.host.ai_resume().unwrap().to_owned();

        t.host.settings.update_enrollment(&read_by_worker).unwrap();
        let saved = t.host.settings.load().unwrap().enrollment.unwrap();
        assert_eq!((saved.ai_resume(), saved.ai_access()), (Some(resume.as_str()), AiAccess::Stopped));

        let revision = t.host.key_revision;
        t.host.on_key_sync(KeySync::Finished(revision, read_by_worker, Err(anyhow::anyhow!("offline"))));
        assert_eq!(t.host.ai_state(), types::AiState::Stopped);
        assert_eq!(t.host.ai_resume(), Some(resume.as_str()));
    }

    #[test]
    fn a_failed_stop_save_keeps_the_stop_and_retries_on_status_change() {
        let mut t = Test::new("ai-stop-save", true, true);
        let [phone, ..] = t.grant_ai();
        t.switch(&phone, true, 10);
        // Make the config unwritable to this enrollment until the next status change.
        Config::update_in(&t.dir, |cfg| cfg.token = "other".into()).unwrap();
        t.host.on_control(Control::StopAi);
        let resume = t.host.ai_resume().unwrap().to_owned();
        assert_eq!(t.host.ai_state(), types::AiState::Stopped);
        assert!(t.shown.lock().unwrap().last().unwrap().ai_stop_save_failed);

        Config::update_in(&t.dir, |cfg| cfg.token = "t".into()).unwrap();
        t.host.status_changed();
        assert!(!t.shown.lock().unwrap().last().unwrap().ai_stop_save_failed);
        let saved = t.host.settings.load().unwrap().enrollment.unwrap();
        assert_eq!(saved.ai_resume(), Some(resume.as_str()));
    }

    /// Only the desk triggers auto-lock, even when several AI sessions end together.
    #[test]
    fn stop_switch_off_removal_and_disconnect_end_the_affected_ai_sessions() {
        // (what happens, the AI session's end)
        type Change = fn(&mut Test, &p256::ecdsa::SigningKey);
        let cases: [(&str, Change, Reason, bool); 4] = [
            ("stop at the computer", |t, _| t.host.on_control(Control::StopAi), Reason::AiOff, true),
            ("the switch turned off", |t, phone| t.switch(phone, false, 11), Reason::Ended, true),
            ("the AI grant removed", |t, _| t.host.reconcile_authority(LiveAuthority { logins: [PHONE.into()].into(), grants: [CURSOR.into()].into() }), Reason::Ended, false),
            ("disconnect in the panel", |t, _| t.host.on_control(Control::DisconnectAi("a1".into())), Reason::Ended, false),
        ];
        for (i, (what, act, why, all)) in cases.into_iter().enumerate() {
            let mut t = Test::new(&format!("ai-end-{i}"), true, true);
            let [phone, ..] = t.grant_ai();
            t.switch(&phone, true, 10);
            let person = t.seated(Seat::Desk, "d1", PHONE);
            let ai = t.seated(Seat::Ai, "a1", CLAUDE);
            let other = t.seated(Seat::Ai, "a2", CURSOR);
            act(&mut t, &phone);
            assert_eq!(reason(&ai), Some(why), "{what}");
            assert_eq!(reason(&other), all.then_some(why), "{what}");
            t.host.on_ended("a1");
            assert_eq!(t.host.sessions.ai.get("a2").is_none(), all, "{what}");
            assert_eq!(reason(&person), None, "{what}: the person's session goes on");
        }
        let mut t = Test::new("ai-stopped", true, true);
        let [phone, ..] = t.grant_ai();
        t.switch(&phone, true, 10);
        t.host.on_control(Control::StopAi);
        assert_eq!(statuses(&t.sent()).pop().unwrap()["ai_state"], "stopped");
        assert_eq!(t.shown.lock().unwrap().last().unwrap().ai_state, "stopped", "the panel shows it");

        let mut t = Test::new("ai-lock", true, true);
        t.host.auto_lock = true;
        let ops = t.workspace_ops();
        let _ai = t.seated(Seat::Ai, "a1", CLAUDE);
        let _person = t.seated(Seat::Desk, "d1", PHONE);
        t.host.on_update(SessionUpdate::Ended("a1".into()));
        assert!(ops.recv_timeout(Duration::from_millis(100)).is_err(), "an AI client leaving never locks the person out");
        t.host.on_update(SessionUpdate::Ended("d1".into()));
        assert_eq!(ops.recv_timeout(Duration::from_secs(1)).unwrap(), Op::LockScreen,
            "the person's session ending locks their session from their workspace, as set");
    }
}
