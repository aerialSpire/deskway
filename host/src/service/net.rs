//! The network service (`DeskwayNet`): signaling and sessions, using the agent's platform
//! through [`Remote`]; the pipe the desktop panels use to reach it, whose requests its
//! [`Settings`] carry out.
//!
//! The panel runs as whoever is signed in, so the pipe takes only what the person at the
//! computer may decide: end the session, the auto-lock, keep-awake, automatic start and
//! shared-clipboard switches, the language, adding a device and taking devices away.
//! Signing the computer in or out, and uninstalling, change files only administrators can
//! write (the panel asks for an elevated copy of this program).
//!
//! Installed but not signed in, the service waits for a sign-in and tells the panels so.

use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use windows_service::service::UserEventCode;

use super::ipc::{self, Pipe, PipeShape, AGENT_PIPE, TERMINAL_PIPE, TERMINAL_SHAPE, UI_PIPE, UI_SHAPE};
use crate::config::Config;
use crate::local_server;
use crate::platform::{Platform, PlatformEvent, Remote};
use crate::session::terminal::local::{self as terminal, Connection, Frame, LocalSlot};
use crate::session::terminal::registry::{Lease, LocalTerminals};
use crate::settings::{PanelRequest, Settings};
use crate::signal::{self, Control, Status};
use crate::wake::Wake;

/// The host's queue, so the service can end it when it stops.
static HOST: Mutex<Option<(Wake<Control>, bool)>> = Mutex::new(None);
static CLEANUP: AtomicBool = AtomicBool::new(false);
static STOPPING: AtomicBool = AtomicBool::new(false);

pub const NET_SERVICE: &str = "DeskwayNet";
pub const AGENT_SERVICE: &str = "Deskway";

/// Sent to this service by the installer and the uninstaller (`ControlService`, administrators
/// only): every panel is asked to quit, so the program file is no longer in use.
pub const CLOSE_PANELS: UserEventCode = unsafe { UserEventCode::from_unchecked(128) };
pub const CLOSE_WORKSPACES: UserEventCode = unsafe { UserEventCode::from_unchecked(129) };

/// What the service tells a panel.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub enum ToPanel {
    Status(Status),
    /// This computer is not signed in: the panel offers to sign it in, and names the computer
    /// signed out here, if any, so the same account signing in takes it back.
    SignedOut(Option<crate::config::Kept>),
    /// Deskway is being installed again or removed: the panel quits.
    Exit,
    /// The agent's last browser trust error, if any.
    RootProblem(Option<String>),
    Local(local_server::State),
    LocalOwner(Result<String, String>),
    LocalAccess(bool),
    LocalReply(local_server::Request, Result<local_server::Reply, String>),
    DevLeft(Result<(), String>),
    TerminalControl { generation: u64, id: u64, reply: Option<String> },
}

/// Runs the network service until the process is stopped.
pub fn run(dev: bool, view_only: bool) -> Result<()> {
    if !dev {
        crate::config::use_dir(crate::service::machine_dir());
        super::harden::network();
        super::KillJob::keep_service_children()?;
    }
    crate::i18n::from_config();
    let for_panels = Arc::new(Mutex::new(None::<Arc<Settings>>));

    let (events, from_agent) = channel();
    let host_events = Arc::new(Mutex::new(None::<std::sync::mpsc::Sender<PlatformEvent>>));
    let to_host = host_events.clone();
    let platform = Remote::new(events);
    std::thread::spawn(move || {
        for event in from_agent {
            if let PlatformEvent::ServerRootSynced { error } = event {
                PANELS.root_problem(error);
            } else if let Some(host) = to_host.lock().unwrap().as_ref() {
                let _ = host.send(event);
            }
        }
    });
    serve_agent(dev, platform.clone())?;
    let dir = crate::config::dir()?;
    let agent = platform.clone();
    let apply_settings = for_panels.clone();
    let (hub_states, from_hub) = channel();
    let local = Arc::new(local_server::Handle::start(
        dir.clone(), move |state| {
            if !dev {
                let _ = hub_states.send(state.clone());
            }
            PANELS.local(state);
        },
        move |on| {
            if !dev && super::install::autostart() != Some(on) {
                agent.autostart(on);
                let until = std::time::Instant::now() + Duration::from_secs(3);
                while super::install::autostart() != Some(on) {
                    anyhow::ensure!(std::time::Instant::now() < until, "automatic startup setting was not applied");
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
            Ok(())
        },
        move || !dev && super::install::autostart().unwrap_or(false),
        dev_clear_sign_in,
        move |cfg| {
            if let (Some(settings), Some(_)) = (apply_settings.lock().unwrap().clone(), cfg) {
                if let Err(e) = settings.apply_saved() {
                    eprintln!("{e:#}");
                }
            }
        },
    )?);
    let watch = Arc::downgrade(&local);
    super::watch::watch_file(&dir, "host.json", move || {
        let Some(local) = watch.upgrade() else { return false };
        local.changed();
        true
    })?;
    serve_ui(dev, for_panels.clone(), Arc::downgrade(&local), platform.clone())?;
    if !dev {
        finish_enrollment(&dir, from_hub);
    }
    while let Some(cfg) = signed_in() {
        let (to_host, platform_events) = channel();
        *host_events.lock().unwrap() = Some(to_host);
        run_host(dev, view_only, &dir, cfg, platform.clone(), platform_events, &for_panels)?;
        *for_panels.lock().unwrap() = None;
        *HOST.lock().unwrap() = None;
        *host_events.lock().unwrap() = None;
        if !dev {
            break;
        }
    }
    Ok(())
}

fn run_host(
    dev: bool, view_only: bool, dir: &std::path::Path, cfg: Config,
    platform: Arc<Remote>, platform_events: Receiver<PlatformEvent>,
    for_panels: &Mutex<Option<Arc<Settings>>>,
) -> Result<()> {
    crate::i18n::from_config();
    PANELS.status(Status::offline(&cfg));
    let (control_tx, control_rx) = signal::control_channel();
    let panels = PANELS.start_host(control_tx.clone(), dev);

    let local_terminals = LocalSlot::default();
    let (settings, awake) = Settings::start(dir.to_path_buf(), &cfg, Some(platform.clone()), control_tx.clone());
    if let Err(e) = awake {
        eprintln!("{e:#}");
    }
    let settings = Arc::new(settings);
    *for_panels.lock().unwrap() = Some(settings.clone());

    // Run by hand (`--dev`), this process is the person; as the service it is not, and the
    // person's workspace is the user worker's.
    // As the service, the admin worker too, while it runs (`worker::Kind::Admin`); by hand, this
    // process is all there is, and its own rights decide (`platform::start_program`).
    use crate::platform::workspace::ConsoleVerifier;
    type Workspace = Arc<dyn crate::workspace::Workspace>;
    let (workspace, admin, (browser, workspace_verifier), terminal_user, panel_presence): (Workspace, Option<Workspace>, _, PanelUser, _) = if dev {
        let lock = std::env::var_os("DESKWAY_TEST_WORKSPACE_LOCK").map(std::path::PathBuf::from);
        if lock.is_none() {
            crate::platform::workspace::sweep_user_files();
        }
        let powershell_init = std::env::var("DESKWAY_TEST_WORKSPACE_POWERSHELL_INIT").ok();
        let browser = crate::platform::workspace::browser(lock, powershell_init);
        let state = browser.state.clone();
        let own = ipc::WorkspaceIdentity::own()?;
        let (local_state, local_identity) = (state.clone(), own.clone());
        let verifier = ConsoleVerifier::new(move || (local_state(), Some(local_identity.clone())));
        (Arc::new(crate::workspace::Local::default()), None, (browser, verifier),
            Box::new(move |panel| own.matches(panel).then(|| state().user).flatten()), None)
    } else {
        use super::worker::Kind;
        use crate::workspace::remote::Remote;
        let user = Arc::new(Remote::user(control_tx.clone()));
        let admin = Arc::new(Remote::new(true));
        serve_worker(user.clone(), Kind::User)?;
        serve_worker(admin.clone(), Kind::Admin)?;
        let runtime = Arc::new(Remote::terminals(local_terminals.clone()));
        serve_worker(runtime.clone(), Kind::Terminal)?;
        let browser = user.browser_with_terminals(runtime);
        let terminals = user.clone();
        let worker = user.clone();
        let verifier = ConsoleVerifier::new(move || worker.snapshot());
        let (state, identity) = user.snapshot();
        let presence = signal::PanelPresence {
            identity,
            panels,
            console_session: || unsafe { windows::Win32::System::RemoteDesktop::WTSGetActiveConsoleSessionId() },
        };
        (user, Some(admin), (browser, verifier), Box::new(move |panel| terminals.terminal_user(panel)), Some((state, presence)))
    };
    let _watch = if dev {
        Some(crate::platform::workspace::WorkspaceWatch::start(browser.state.clone(), move |state| {
            let _ = control_tx.send(Control::WorkspaceChanged(state));
        })?)
    } else {
        None
    };
    let workspace = Some(workspace);
    let desktop = Some(signal::DesktopParams { features: crate::platform::DESKTOP, platform, events: platform_events, can_host: Box::new(|| true) });
    *PANELS.terminals.lock().unwrap() = Some(PanelTerminals { local: local_terminals.clone(), user: terminal_user });
    let params = signal::Params { cfg, view_only, desktop, browser: Some(browser), notify: Box::new(|st| PANELS.status(st)), local_terminals, settings, workspace, admin, panel_presence, workspace_verifier, devices: crate::config::dir().ok() };
    if !STOPPING.load(Ordering::Acquire) {
        if let Err(error) = signal::run(params, control_rx) {
            eprintln!("host stopped: {error:#}");
        }
    }
    *PANELS.terminals.lock().unwrap() = None;
    Ok(())
}

fn wait_for_hub(states: &Receiver<local_server::State>, pin: &str) -> Result<()> {
    use deskway_server_connection::Address;
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    loop {
        let state = states.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
            .map_err(|_| anyhow::anyhow!(crate::i18n::t("local.failed")))?;
        if let Some(address) = state.address {
            anyhow::ensure!(Address::parse(&address)?.fingerprint() == Some(pin), crate::i18n::t("local.failed"));
            return Ok(());
        }
        anyhow::ensure!(state.enabled && state.phase != local_server::Phase::Failed, crate::i18n::t("local.failed"));
    }
}

#[test]
fn enrollment_waits_for_the_ready_address_of_its_hub() {
    let pin = "ab".repeat(32);
    let (states, receiver) = channel();
    let mut state = local_server::State::default();
    state.enabled = true;
    state.phase = local_server::Phase::Starting;
    states.send(state.clone()).unwrap();
    state.address = Some(format!("https://localhost:8443#ca={pin}"));
    states.send(state.clone()).unwrap();
    wait_for_hub(&receiver, &pin).unwrap();
    states.send(state).unwrap();
    assert!(wait_for_hub(&receiver, &"cd".repeat(32)).is_err());
}

fn finish_enrollment(dir: &std::path::Path, hub_states: Receiver<local_server::State>) {
    use super::install::{ENROLLMENT_HANDOFF, ENROLLMENT_RESULT};
    let path = dir.join(ENROLLMENT_HANDOFF);
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return,
        Err(error) => {
            eprintln!("cannot read computer enrollment: {error}");
            return;
        }
    };
    let result = (|| -> Result<()> {
        let handoff: super::install::EnrollmentHandoff = serde_json::from_slice(&bytes)?;
        handoff.require_cleanup(dir)?;
        let address = deskway_server_connection::Address::parse(&handoff.draft.config.server)?;
        if let Some(pin) = local_server::own_hub_pin(dir, &address)? {
            wait_for_hub(&hub_states, &pin)?;
        }
        let previous = Config::previous_in(dir).filter(|current| !handoff.draft.config.same_account(current));
        Config::settle_in(dir, handoff.draft.commit(dir)?)?;
        if let Some(previous) = previous {
            crate::leave_previous_account(&previous);
        }
        Ok(())
    })();
    let _ = std::fs::remove_file(&path);
    let error = result.err().map(|error| error.to_string());
    if let Ok(message) = serde_json::to_vec(&error) {
        if let Err(error) = crate::config::write_private(&dir.join(ENROLLMENT_RESULT), &message) {
            eprintln!("cannot report computer enrollment: {error:#}");
        }
    }
}

/// The sign-in, waited for: until a person signs this computer in from a panel, the panels are
/// told it is signed out. Signing out restarts the service, which waits here again.
fn signed_in() -> Option<Config> {
    while !STOPPING.load(Ordering::Acquire) {
        if let Ok(cfg) = Config::load() {
            if cfg.connection().is_ok() {
                return Some(cfg);
            }
        }
        PANELS.signed_out(Config::kept());
        std::thread::sleep(Duration::from_millis(250));
    }
    None
}

type PanelUser = Box<dyn Fn(&ipc::WorkspaceIdentity) -> Option<u64> + Send + Sync>;

struct PanelTerminals {
    local: LocalSlot,
    user: PanelUser,
}

#[derive(Clone)]
struct Panel {
    pipe: Arc<Pipe>,
    identity: Option<ipc::WorkspaceIdentity>,
}

/// The panels connected now, and what they were last told.
struct Panels {
    list: Mutex<Vec<Panel>>,
    terminals: Mutex<Option<PanelTerminals>>,
    left: Condvar,
    state: Mutex<PanelState>,
}

#[derive(Clone)]
struct PanelState {
    revision: u64,
    latest: Option<ToPanel>,
    root_problem: Option<String>,
    local: Option<local_server::State>,
}

static PANELS: Panels = Panels { list: Mutex::new(Vec::new()), terminals: Mutex::new(None), left: Condvar::new(),
    state: Mutex::new(PanelState { revision: 0, latest: None, root_problem: None, local: None }) };

impl Panels {
    fn local(&self, state: local_server::State) {
        let mut snapshot = self.state.lock().unwrap();
        snapshot.local = Some(state.clone());
        snapshot.revision += 1;
        drop(snapshot);
        self.send(&ToPanel::Local(state));
    }

    fn root_problem(&self, error: Option<String>) {
        let mut snapshot = self.state.lock().unwrap();
        snapshot.root_problem = error.clone();
        snapshot.revision += 1;
        drop(snapshot);
        self.send(&ToPanel::RootProblem(error));
    }

    fn status(&self, st: Status) {
        let message = ToPanel::Status(st);
        let mut snapshot = self.state.lock().unwrap();
        snapshot.latest = Some(message.clone());
        snapshot.revision += 1;
        drop(snapshot);
        self.send(&message);
    }

    /// Said once, not every time the sign-in is looked for.
    fn signed_out(&self, kept: Option<crate::config::Kept>) {
        let mut snapshot = self.state.lock().unwrap();
        if matches!(&snapshot.latest, Some(ToPanel::SignedOut(k)) if *k == kept) {
            return;
        }
        let m = ToPanel::SignedOut(kept);
        snapshot.latest = Some(m.clone());
        snapshot.revision += 1;
        drop(snapshot);
        self.send(&m);
    }

    fn workspace(&self, identity: &ipc::WorkspaceIdentity) -> Option<(LocalTerminals, u64)> {
        let terminals = self.terminals.lock().unwrap();
        let terminals = terminals.as_ref()?;
        Some((terminals.local.get()?, (terminals.user)(identity)?))
    }

    fn lease(&self, identity: &ipc::WorkspaceIdentity) -> Option<Lease> {
        let (local, user) = self.workspace(identity)?;
        local.lease(user)
    }

    fn send_to(&self, panel: &Panel, m: &ToPanel) -> Result<()> {
        if let ToPanel::Status(status) = m {
            let mut status = status.clone();
            status.project_terminals(panel.identity.as_ref()
                .and_then(|identity| self.workspace(identity)));
            panel.pipe.send_json(&ToPanel::Status(status))
        } else {
            panel.pipe.send_json(m)
        }
    }

    /// Sent outside the lock; a panel that stopped reading is dropped.
    fn send(&self, m: &ToPanel) {
        let now = self.list.lock().unwrap().clone();
        for panel in now {
            if self.send_to(&panel, m).is_err() {
                self.drop_panel(&panel.pipe);
            }
        }
    }

    fn join(&self, panel: Panel) -> Result<()> {
        loop {
            let snapshot = self.state.lock().unwrap().clone();
            if let Some(m) = snapshot.latest.as_ref() {
                self.send_to(&panel, m)?;
            }
            panel.pipe.send_json(&ToPanel::RootProblem(snapshot.root_problem))?;
            if let Some(state) = snapshot.local {
                panel.pipe.send_json(&ToPanel::Local(state))?;
            }
            let state = self.state.lock().unwrap();
            if state.revision != snapshot.revision {
                continue;
            }
            let mut list = self.list.lock().unwrap();
            list.push(panel);
            Self::changed(&list);
            return Ok(());
        }
    }

    fn leave(&self, p: &Arc<Pipe>) {
        let mut list = self.list.lock().unwrap();
        let before = list.len();
        list.retain(|c| !Arc::ptr_eq(&c.pipe, p));
        if list.len() != before {
            Self::changed(&list);
            self.left.notify_all();
        }
    }

    fn drop_panel(&self, pipe: &Arc<Pipe>) {
        self.leave(pipe);
        pipe.cancel();
    }

    fn reply(&self, pipe: &Arc<Pipe>, message: ToPanel) {
        if pipe.send_json(&message).is_err() {
            self.drop_panel(pipe);
        }
    }

    fn identities(list: &[Panel]) -> Vec<ipc::WorkspaceIdentity> {
        list.iter().filter_map(|p| p.identity.clone()).collect()
    }

    fn start_host(&self, control: Wake<Control>, dev: bool) -> Vec<ipc::WorkspaceIdentity> {
        let list = self.list.lock().unwrap();
        *HOST.lock().unwrap() = Some((control, dev));
        if dev { Vec::new() } else { Self::identities(&list) }
    }

    fn changed(list: &[Panel]) {
        if let Some((host, false)) = HOST.lock().unwrap().as_ref() {
            let _ = host.send(Control::PanelsChanged(Self::identities(list)));
        }
    }

    fn contains(&self, identity: &ipc::WorkspaceIdentity) -> bool {
        identity.present_in(self.list.lock().unwrap().iter().filter_map(|panel| panel.identity.as_ref()))
    }

    /// Asks every panel to quit and waits until they have closed their pipes, or `wait` ends.
    fn close_all(&self, wait: Duration) -> usize {
        self.send(&ToPanel::Exit);
        let list = self.list.lock().unwrap();
        let (list, _) = self.left.wait_timeout_while(list, wait, |l| !l.is_empty()).unwrap();
        list.len()
    }
}

/// The service is stopping: the session in progress ends, and its browser is told so instead
/// of trying to reconnect.
pub fn stop() {
    STOPPING.store(true, Ordering::Release);
    if let Some((host, _)) = HOST.lock().unwrap().as_ref() {
        let _ = host.send(if CLEANUP.load(Ordering::Acquire) { Control::ClearAccountAndQuit } else { Control::Quit });
    }
}

pub fn prepare_cleanup() {
    CLEANUP.store(true, Ordering::Release);
}

/// The installer asks (`CLOSE_PANELS`): every panel quits by itself.
pub fn close_panels() {
    let left = PANELS.close_all(Duration::from_secs(10));
    eprintln!("panels asked to quit; {left} still connected");
}

/// Waits for the agent on its pipe, one connection at a time, for as long as the service runs.
fn serve_agent(dev: bool, platform: Arc<Remote>) -> Result<()> {
    let path = super::agent::key_path(dev)?;
    if dev {
        ipc::load_key(&path, true)?;
    }
    let sddl = format!("D:P(A;;GA;;;SY)(A;;GA;;;{})", ipc::own_sid()?);
    std::thread::Builder::new().name("agent-link".into()).spawn(move || {
        // Created once and kept: between agents the name stays ours, so no other program can
        // take it while the console session changes.
        let pipe = loop {
            match Pipe::create(&ipc::pipe_name(AGENT_PIPE, dev), &sddl) {
                Ok(p) => break Arc::new(p),
                Err(e) => {
                    eprintln!("agent link: {e:#} (another program holds the agent pipe; remote control is unavailable until it exits)");
                    std::thread::sleep(Duration::from_secs(5));
                }
            }
        };
        loop {
            let r = pipe.accept().and_then(|()| {
                // The key is read for every connection: the service writes a new one when it starts.
                let key = ipc::load_key(&path, dev)?;
                ipc::handshake_server(&pipe, &key)?;
                if !dev {
                    use windows::Win32::System::RemoteDesktop::WTSGetActiveConsoleSessionId;
                    let session = pipe.client_session()?;
                    let (ready, wait) = channel();
                    let host = {
                        let host = HOST.lock().unwrap();
                        if host.is_none() {
                            platform.retain_desk_replay(None);
                        }
                        host.as_ref().map(|(host, _)| host.clone())
                    };
                    if let Some(host) = host {
                        host.send(Control::ConsoleAgent(session, signal::AgentReady::new(platform.clone(), ready)))
                            .map_err(|_| anyhow::anyhow!("host control queue closed"))?;
                        wait.recv().context("host did not accept the console agent")?;
                    }
                    anyhow::ensure!(session != u32::MAX && session == unsafe { WTSGetActiveConsoleSessionId() },
                        "agent session is no longer at the console");
                }
                eprintln!("agent link: agent connected");
                let served = platform.attach(pipe.clone());
                eprintln!("agent link: agent left");
                served
            });
            if let Err(e) = r {
                eprintln!("agent link: {e:#}");
            }
            pipe.disconnect();
            std::thread::sleep(Duration::from_millis(200));
        }
    })?;
    Ok(())
}

/// A worker's pipe: interactive users may connect (the worker is the person) but not serve it;
/// the key of this run (`worker::Kind::key_path`) tells the worker from anyone else.
fn serve_worker(remote: Arc<crate::workspace::remote::Remote>, kind: super::worker::Kind) -> Result<()> {
    let sddl = format!("D:P(A;;GA;;;SY)(A;;GA;;;{})(A;;0x12019b;;;IU)", ipc::own_sid()?);
    std::thread::Builder::new().name(format!("{}-link", kind.what())).spawn(move || {
        let pipe = loop {
            match Pipe::create(kind.pipe(), &sddl) {
                Ok(p) => break Arc::new(p),
                Err(e) => {
                    eprintln!("{} link: {e:#}", kind.what());
                    std::thread::sleep(Duration::from_secs(5));
                }
            }
        };
        loop {
            let r = pipe.accept().and_then(|()| {
                let key = ipc::load_key(&kind.key_path(), false)?;
                ipc::handshake_server(&pipe, &key)?;
                eprintln!("{} link: connected", kind.what());
                let served = remote.attach(pipe.clone());
                eprintln!("{} link: left", kind.what());
                served
            });
            if let Err(e) = r {
                eprintln!("{} link: {e:#}", kind.what());
            }
            pipe.disconnect();
            std::thread::sleep(Duration::from_millis(200));
        }
    })?;
    Ok(())
}

fn dev_clear_sign_in(dir: &std::path::Path) -> Result<()> {
    if let Some((host, _)) = HOST.lock().unwrap().as_ref() {
        let _ = host.send(Control::Quit);
    }
    crate::config::remove_sign_in_root(dir).and(crate::platform::sync_dev_browser_root(dir, None))
}

#[derive(Serialize, Deserialize)]
enum TerminalHandshake {
    Open,
}

#[derive(Serialize, Deserialize)]
enum PanelHandshake {
    PanelPresent(ipc::WorkspaceIdentity),
}

#[derive(Deserialize)]
#[serde(untagged)]
enum UiRequest {
    Presence(PanelHandshake),
    Panel(PanelRequest),
}

fn relay_terminal(pipe: Pipe, connection: Connection, allowed: impl Fn() -> bool) {
    let result = std::thread::scope(|scope| {
        let pipe = &pipe;
        let connection = &connection;
        std::thread::Builder::new().spawn_scoped(scope, move || loop {
            match pipe.recv_frame(wire::terminal::FRAME) {
                Ok((binary, bytes)) => {
                    if connection.send_wait(Frame { binary, bytes }).is_err() { break; }
                }
                Err(_) => {
                    connection.finish();
                    pipe.cancel();
                    break;
                }
            }
        })?;
        while let Some(Frame { binary, bytes }) = connection.receive() {
            if binary && !allowed() { continue; }
            if pipe.send_frame(binary, &bytes, wire::terminal::FRAME).is_err() {
                connection.finish();
                break;
            }
        }
        pipe.cancel();
        Ok::<(), std::io::Error>(())
    });
    if let Err(error) = result { eprintln!("start terminal pipe reader: {error}"); }
}

fn serve_terminal(pipe: Pipe) {
    let deadline = Some(Instant::now() + Duration::from_secs(5));
    if !matches!(pipe.read_json(64, deadline), Ok(TerminalHandshake::Open)) { return; }
    let lease = pipe.client_identity().ok().and_then(|identity| PANELS.lease(&identity));
    use wire::terminal::TerminalError;
    let why = if let Some(lease) = lease {
        match terminal::connect(lease.clone()) {
            Ok(connection) => return relay_terminal(pipe, connection, || lease.pane_output_allowed()),
            Err(error) => {
                eprintln!("start terminal driver: {error}");
                TerminalError::Start
            }
        }
    } else {
        eprintln!("terminal open refused: workspace unavailable");
        TerminalError::Open
    };
    let _ = pipe.send_json(&wire::terminal::Terminal::Error { why, holder: None });
}

fn serve_clients(
    name: String, sddl: String, shape: PipeShape,
    serve: impl Fn(Pipe) + Send + Sync + 'static,
) -> Result<()> {
    let serve = Arc::new(serve);
    std::thread::Builder::new().name(name.clone()).spawn(move || {
        let mut first = true;
        loop {
            let pipe = match Pipe::create_instance(&name, &sddl, first, shape) {
                Ok(pipe) => pipe,
                Err(error) => {
                    eprintln!("listen on {name}: {error:#}");
                    std::thread::sleep(Duration::from_secs(1));
                    continue;
                }
            };
            if let Err(error) = pipe.accept() {
                eprintln!("accept on {name}: {error:#}");
                std::thread::sleep(Duration::from_millis(200));
                continue;
            }
            first = false;
            let serve = serve.clone();
            if let Err(error) = std::thread::Builder::new().spawn(move || serve(pipe)) {
                eprintln!("start client handler on {name}: {error}");
            }
        }
    })?;
    Ok(())
}

fn serve_ui(dev: bool, settings: Arc<Mutex<Option<Arc<Settings>>>>, local: Weak<local_server::Handle>, agent: Arc<Remote>) -> Result<()> {
    // SYSTEM and this service have full access. Signed-in (interactive) users may read and
    // write, but 0x12019B leaves out FILE_CREATE_PIPE_INSTANCE: they cannot add servers of their own.
    let sddl = format!("D:P(A;;GA;;;SY)(A;;GA;;;{})(A;;0x12019b;;;IU)", ipc::own_sid()?);
    serve_clients(ipc::pipe_name(UI_PIPE, dev), sddl.clone(), UI_SHAPE,
        move |pipe| serve_panel(pipe, dev, &settings, &local, &agent))?;
    serve_clients(ipc::pipe_name(TERMINAL_PIPE, dev), sddl, TERMINAL_SHAPE, serve_terminal)
}

fn serve_panel(pipe: Pipe, dev: bool, settings: &Mutex<Option<Arc<Settings>>>, local: &Weak<local_server::Handle>, agent: &Remote) {
    let Ok(first) = pipe.recv_json::<UiRequest>() else { return };
    let first = match first {
        UiRequest::Presence(PanelHandshake::PanelPresent(console)) => {
            if !dev && pipe.client_sid().is_ok_and(|sid| sid == "S-1-5-18") {
                let _ = pipe.send_json(&PANELS.contains(&console));
            }
            return;
        }
        UiRequest::Panel(request) => request,
    };
    let pipe = Arc::new(pipe);
    let identity = pipe.client_identity().ok();
    if PANELS.join(Panel { pipe: pipe.clone(), identity: identity.clone() }).is_err() {
        return;
    }
    let admin_link_allowed = || -> Result<bool> {
        let owner = if dev {
            Some(ipc::own_sid()?)
        } else {
            Config::local_service(&super::machine_dir())?.and_then(|s| s.owner)
        };
        pipe.allows_admin_link(owner.as_deref())
    };
    for r in std::iter::once(first).chain(std::iter::from_fn(|| pipe.recv_json::<PanelRequest>().ok())) {
        if r == PanelRequest::LocalOwner {
            let owner = local_server::localized(pipe.client_sid(), "local.owner_failed")
                .map_err(|e| e.to_string());
            PANELS.reply(&pipe, ToPanel::LocalOwner(owner));
            continue;
        }
        if r == PanelRequest::LocalAccess {
            PANELS.reply(&pipe, ToPanel::LocalAccess(admin_link_allowed().unwrap_or(false)));
            continue;
        }
        if let PanelRequest::Local(request) = r {
            use local_server::Request::*;
            if matches!(request, Start | StopAndDelete) && !dev {
                PANELS.reply(&pipe, ToPanel::LocalReply(request, Err(crate::i18n::t("err.need_admin"))));
            } else if request == Setup && !admin_link_allowed().unwrap_or(false) {
                PANELS.reply(&pipe, ToPanel::LocalReply(request, Err(crate::i18n::t("local.link_restricted"))));
            } else if let Some(local) = local.upgrade() {
                let reply = pipe.clone();
                local.request(request, None, move |r| {
                    PANELS.reply(&reply, ToPanel::LocalReply(request, r));
                });
            }
            continue;
        }
        if r == PanelRequest::SyncLocalRoot {
            agent.sync_server_root();
            continue;
        }
        if r == PanelRequest::DevLeave {
            if dev {
                let result = crate::config::dir()
                    .and_then(|dir| Config::sign_out().and_then(|()| dev_clear_sign_in(&dir)))
                    .map_err(|e| format!("{e:#}"));
                let _ = pipe.send_json(&ToPanel::DevLeft(result));
            }
            continue;
        }
        if let PanelRequest::TerminalControl { generation, id, request } = r {
            let lease = identity.as_ref().and_then(|identity| PANELS.lease(identity));
            let client = pipe.clone();
            if terminal::control(lease, request, move |reply| {
                PANELS.reply(&client, ToPanel::TerminalControl { generation, id, reply: Some(reply) });
            }).is_err() {
                PANELS.reply(&pipe, ToPanel::TerminalControl { generation, id, reply: None });
            }
            continue;
        }
        // Not signed in yet: there is nothing to change.
        let Some(settings) = settings.lock().unwrap().clone() else { continue };
        if let Err(e) = settings.handle(r) {
            eprintln!("{e:#}");
        }
    }
    PANELS.leave(&pipe);
}

/// Whether the system service is installed, in which case the panel is only a remote for it.
pub fn installed() -> bool {
    use windows_service::service::ServiceAccess;
    use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};
    ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)
        .and_then(|m| m.open_service(NET_SERVICE, ServiceAccess::QUERY_STATUS))
        .is_ok()
}

pub(super) fn panel_present(console: ipc::WorkspaceIdentity) -> Result<bool> {
    let pipe = UiClient::open_pipe(UI_PIPE, false)?;
    pipe.send_json(&PanelHandshake::PanelPresent(console))?;
    // The longest valid response is `false`.
    pipe.read_json(5, Some(std::time::Instant::now() + Duration::from_secs(1)))
}

/// The panel's end of the pipe.
pub struct UiClient {
    pipe: Arc<Pipe>,
}

impl UiClient {
    /// Connects, and checks the pipe really belongs to the running network service: a program
    /// that grabbed the name first could otherwise show a false status.
    pub fn connect(dev: bool) -> Result<(UiClient, Receiver<ToPanel>)> {
        let pipe = Arc::new(Self::open_pipe(UI_PIPE, dev)?);
        let (tx, rx) = channel();
        let p = pipe.clone();
        std::thread::spawn(move || {
            while let Ok(m) = p.recv_json::<ToPanel>() {
                if tx.send(m).is_err() {
                    break;
                }
            }
        });
        pipe.send_json(&PanelRequest::LocalAccess)?;
        Ok((UiClient { pipe }, rx))
    }

    fn open_pipe(base: &str, dev: bool) -> Result<Pipe> {
        let name = ipc::pipe_name(base, dev);
        let pipe = Pipe::connect_wait(&name, Duration::from_millis(250)).with_context(|| format!("connect to {name}"))?;
        if !dev {
            let expected = service_pid(NET_SERVICE)?;
            anyhow::ensure!(pipe.server_pid()? == expected, crate::i18n::t("err.pipe_taken"));
        }
        Ok(pipe)
    }

    pub fn terminal(dev: bool) -> Result<Connection> {
        let pipe = Self::open_pipe(TERMINAL_PIPE, dev)?;
        pipe.send_json(&TerminalHandshake::Open)?;
        let (client, relay) = terminal::connection_pair();
        std::thread::Builder::new().spawn(move || relay_terminal(pipe, relay, || true))?;
        Ok(client)
    }

    pub fn send(&self, r: PanelRequest) -> Result<()> {
        self.pipe.send_json(&r)
    }
}

pub fn service_pid(name: &str) -> Result<u32> {
    use windows_service::service::ServiceAccess;
    use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let s = m.open_service(name, ServiceAccess::QUERY_STATUS)?;
    s.query_status()?.process_id.with_context(|| crate::i18n::t("status.service_down"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn panel_messages_round_trip() {
        let exit = serde_json::to_string(&ToPanel::Exit).unwrap();
        assert!(matches!(serde_json::from_str::<ToPanel>(&exit).unwrap(), ToPanel::Exit));
        let kept = crate::config::Kept { server: "https://s.example".into(), id: "H1".into(), user: Some("me".into()) };
        let out = serde_json::to_string(&ToPanel::SignedOut(Some(kept.clone()))).unwrap();
        assert!(matches!(serde_json::from_str::<ToPanel>(&out).unwrap(), ToPanel::SignedOut(Some(k)) if k == kept));
        let st = Status { prevent_sleep: true, ..Status::default() };
        let back: ToPanel = serde_json::from_str(&serde_json::to_string(&ToPanel::Status(st)).unwrap()).unwrap();
        assert!(matches!(back, ToPanel::Status(s) if s.prevent_sleep));
    }
}
