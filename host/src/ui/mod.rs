//! Desktop UI: tray icon, host panel, the on-screen "being controlled" indicator, and the
//! Windows installer window.
//!
//! The panel is the same on every computer; what runs the host behind it is its [`Backend`]:
//! on Windows the network service, reached over its pipe (`service`), on macOS the host in this
//! process (`inprocess`). The host's [`Status`] and the backend's own facts (`Backend::extras`)
//! make the page's state; the page's messages are [`PageMessage`]s, and the requests among them
//! that the host carries out are [`PanelRequest`]s.

use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use anyhow::Result;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};
use tao::window::{Window, WindowBuilder};
use tray_icon::menu::{Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, MouseButton, TrayIconBuilder, TrayIconEvent};
use wry::{WebContext, WebView, WebViewBuilder};

use crate::discovery::{Browse, Change};
use crate::i18n::{self, t};
use crate::icon::TrayBadge;
use crate::local_server::{Phase, State as LocalState};
use crate::platform::ui as native;
use crate::settings::PanelRequest;
use crate::signal::{latency_bars, Status};

mod appearance;
mod indicator;
mod local;
mod privacy;
mod terminal;
mod terminal_geometry;
#[cfg(target_os = "macos")]
mod inprocess;
#[cfg(windows)]
mod service;
#[cfg(windows)]
pub mod setup;

#[cfg(target_os = "macos")]
use inprocess::{BackendEvent, InProcess as HostBackend};
#[cfg(windows)]
use service::{BackendEvent, Service as HostBackend};

use appearance::Appearance;
use indicator::Indicator;
use terminal::TerminalWindow;

const PANEL_HTML: &str = include_str!("panel.html");
static PANEL: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Deskway's tokens and shared components, followed by host components (docs/design.md).
const DESIGN_CSS: &str = include_str!("web/design.css");
const DESIGN_HOST_CSS: &str = include_str!("web/design-host.css");
const INTER_LATIN: &[u8] = include_bytes!("web/fonts/InterVariable-latin.woff2");
const INTER_OFL: &str = include_str!("web/fonts/Inter-OFL.txt");
static DESIGN_STYLE: std::sync::OnceLock<String> = std::sync::OnceLock::new();
const DESIGN_MARK: &str = "<!--design-->";
/// What every page shares (page.js), in place of its marker, with the host's languages.
const PAGE_JS: &str = include_str!("page.js");
const PAGE_MARK: &str = "<!--page-->";

/// The design stylesheet and page bridge, inserted once per page.
pub(crate) fn designed(page: &'static std::sync::OnceLock<String>, html: &str) -> &'static str {
    page.get_or_init(|| {
        let design = DESIGN_STYLE.get_or_init(|| {
            let font = format!("data:font/woff2;base64,{}", STANDARD.encode(INTER_LATIN));
            let css = DESIGN_CSS.replace("fonts/InterVariable-latin.woff2", &font);
            format!("<style>\n/*\n{INTER_OFL}\n*/\n{css}\n{DESIGN_HOST_CSS}</style>")
        });
        let languages: Vec<&str> = i18n::Lang::ALL.iter().map(|l| l.code()).collect();
        html.replacen(DESIGN_MARK, design, 1)
            .replacen(PAGE_MARK, &format!("<script>\nconst LANGUAGES = {};\n{PAGE_JS}</script><script type=\"module\">import {{ installFocusRule }} from \"./js/ui/focus.js\"; import {{ installClipTips }} from \"./js/ui/tip.js\"; installFocusRule(); installClipTips();</script><script type=\"module\" src=\"./page-context.js\"></script>", json!(languages)), 1)
    })
}

type Asset = (&'static str, &'static [u8]);
type Assets = fn(&str) -> Option<Asset>;

fn component_asset(path: &str) -> Option<Asset> {
    if path == "/icons/mark-host.svg" {
        return Some(("image/svg+xml", include_bytes!("web/icons/mark-host.svg")));
    }
    let script = match path {
        "/lang.js" => include_str!("lang.js"),
        "/js/appearance.js" => include_str!("web/js/appearance.js"),
        "/page-context.js" => include_str!("page-context.js"),
        "/js/ui/app-feel.js" => include_str!("web/js/ui/app-feel.js"),
        "/js/ui/focus.js" => include_str!("web/js/ui/focus.js"),
        "/js/ui/confirmation.js" => include_str!("web/js/ui/confirmation.js"),
        "/js/i18n.js" => include_str!("web/js/i18n.js"),
        "/js/env.js" => include_str!("web/js/env.js"),
        "/js/language.js" => include_str!("web/js/language.js"),
        "/js/dom.js" => include_str!("web/js/dom.js"),
        "/js/ui/controls.js" => include_str!("web/js/ui/controls.js"),
        "/js/ui/dom-update.js" => include_str!("web/js/ui/dom-update.js"),
        "/js/ui/password-field.js" => include_str!("web/js/ui/password-field.js"),
        "/js/ui/menu.js" => include_str!("web/js/ui/menu.js"),
        "/js/ui/stepper.js" => include_str!("web/js/ui/stepper.js"),
        "/js/ui/ai-names.js" => include_str!("web/js/ui/ai-names.js"),
        "/js/ui/tip.js" => include_str!("web/js/ui/tip.js"),
        "/window-buttons.js" => include_str!("window-buttons.js"),
        "/js/ui/native-confirmation.js" => include_str!("web/js/ui/native-confirmation.js"),
        _ => return None,
    };
    Some(("text/javascript", script.as_bytes()))
}

fn page_asset(html: &'static str, extra: Option<Assets>, path: &str) -> wry::http::Response<std::borrow::Cow<'static, [u8]>> {
    use std::borrow::Cow;
    use wry::http::Response;

    let asset = if path == "/index.html" { Some(("text/html", html.as_bytes())) }
        else { component_asset(path).or_else(|| extra.and_then(|assets| assets(path))) };
    let Some((kind, body)) = asset else {
        return Response::builder().status(404).body(Cow::Borrowed(&[][..])).unwrap();
    };
    let content_type = if kind.starts_with("text/") { format!("{kind}; charset=utf-8") } else { kind.to_owned() };
    Response::builder()
        .header("Content-Type", content_type)
        .header("Access-Control-Allow-Origin", "*")
        .body(Cow::Borrowed(body)).unwrap()
}

/// The embedded document and its modules share a private WebView protocol.
fn page_builder<'a>(ctx: &'a mut WebContext, scheme: &str, html: &'static str, extra: Option<Assets>) -> WebViewBuilder<'a> {
    let url = format!("{scheme}://localhost/index.html");
    let windows_url = format!("http://{scheme}.localhost/index.html");
    let builder = WebViewBuilder::new_with_web_context(ctx)
        .with_initialization_script(i18n::page_script())
        .with_custom_protocol(scheme.into(), move |_, request| page_asset(html, extra, request.uri().path()))
        .with_url(&url)
        .with_navigation_handler(move |next| next == url || next == windows_url);
    #[cfg(target_os = "macos")]
    let builder = builder.with_accept_first_mouse(true);
    builder
}

pub enum UiEvent {
    /// The host's status; None while it cannot be reached (the Windows network service).
    Status(Option<Status>),
    /// An enrollment has succeeded and is waiting for the person's confirmation.
    ConfirmRemote(RemoteConfirmation),
    /// A message from the indicator or transfer notice.
    Ipc(String),
    /// Panel messages belong to one instance of the page.
    PanelIpc(u64, String),
    Terminal(u64, terminal::Event),
    TerminalClose(u64),
    #[cfg(target_os = "macos")]
    CloseMainWindows,
    /// The screens changed: the panel stays on them.
    ScreenChanged,
    TrayOpen,
    Menu(MenuId),
    /// Draw the panel again (a setting changed elsewhere).
    #[cfg(windows)]
    Refresh,
    /// The backend's own events.
    Backend(BackendEvent),
    LocalServersChanged(Weak<LocalServersSnapshot>),
}

/// What a page sends (`cmd`).
#[derive(Deserialize, Debug, PartialEq)]
#[serde(tag = "cmd", rename_all = "kebab-case")]
pub enum PageMessage {
    Ready,
    Lang { lang: String },
    CycleAppearance,
    OverlayReady,
    OverlaySize { w: f64, h: f64 },
    TransferReady,
    TransferSize { w: f64, h: f64 },
    Drag,
    DragRegion {
        rect: Option<[f64; 4]>,
        #[cfg(target_os = "macos")]
        title_center: f64,
    },
    Close,
    Disconnect,
    DisconnectWorkspace { id: String },
    DisconnectAi { id: String },
    /// The strip's confirmed request to turn off remote access.
    DisableRemote,
    /// Opens the panel's remote access confirmation for the current account.
    AllowRemote,
    /// The person's answer to the panel's confirmation.
    RemoteAnswer { allow: bool },
    #[cfg(windows)]
    QuitAnswer { allow: bool },
    OpenTerminal,
    /// Stop AI control here (the indicator's and the panel's Stop AI control).
    StopAi,
    OpenFolder,
    Lock { on: bool },
    LockedAccess { on: bool },
    ReopenTerminals { on: bool },
    PrivacyMode { on: bool },
    Sound { on: bool },
    Autostart { on: bool },
    PreventSleep { on: bool },
    StartService,
    FindLocalServers,
    LocalService { action: crate::local_server::Request },
    Login { server: String, user: String, password: String },
    Leave,
    ScreenRequest,
    AccessibilityRequest,
    ScreenSettings,
    AccessibilitySettings,
    FullDiskAccessSettings,
    LoginSettings,
    #[cfg(target_os = "macos")]
    ReopenForPermissions,
}

impl PageMessage {
    /// The request the host carries out for this message, if it is one.
    fn request(&self) -> Option<PanelRequest> {
        Some(match self {
            PageMessage::Disconnect => PanelRequest::Disconnect,
            PageMessage::DisconnectWorkspace { id } => PanelRequest::DisconnectWorkspace(id.clone()),
            PageMessage::DisconnectAi { id } => PanelRequest::DisconnectAi(id.clone()),
            PageMessage::DisableRemote => PanelRequest::DisableRemoteAccess,
            PageMessage::StopAi => PanelRequest::StopAi,
            PageMessage::LockedAccess { on } => PanelRequest::LockedAccess(*on),
            PageMessage::ReopenTerminals { on } => PanelRequest::ReopenTerminals(*on),
            PageMessage::Lock { on } => PanelRequest::AutoLock(*on),
            PageMessage::PrivacyMode { on } => PanelRequest::PrivacyMode(*on),
            PageMessage::Sound { on } => PanelRequest::Sound(*on),
            PageMessage::Autostart { on } => PanelRequest::AutoStart(*on),
            PageMessage::PreventSleep { on } => PanelRequest::PreventSleep(*on),
            PageMessage::Lang { lang } => PanelRequest::Lang(lang.clone()),
            // Removing access needs no administrator: it only takes access away.
            _ => return None,
        })
    }
}

/// The account shown in the dialog, and where the enrollment answer goes, if any.
pub struct RemoteConfirmation {
    account: String,
    server: String,
    enrollment: Option<std::sync::mpsc::Sender<bool>>,
}

/// Asks the person before settling an enrollment. Dismissing the panel means Not now.
fn confirm_remote(proxy: &EventLoopProxy<UiEvent>, cfg: &crate::config::Config) -> bool {
    let (reply, answer) = std::sync::mpsc::channel();
    let account = cfg.account.as_ref().map(|a| a.user.clone()).unwrap_or_default();
    let confirmation = RemoteConfirmation { account, server: cfg.server.clone(), enrollment: Some(reply) };
    proxy.send_event(UiEvent::ConfirmRemote(confirmation)).is_ok() && answer.recv().unwrap_or(false)
}

/// What runs the host behind the panel.
trait Backend {
    /// Runs or reaches the host; its status arrives as `UiEvent::Status`. True if the panel
    /// opens at once.
    fn start(&mut self) -> bool;
    fn enrolled(&self) -> bool;
    /// The facts of this computer the panel shows besides the host's status (whether it is
    /// signed in, how it starts, what it may do).
    fn extras(&self) -> Value;
    fn local(&self) -> &local::Panel;
    fn terminal(&self) -> Result<crate::session::terminal::local::Connection>;
    fn terminal_control(&self, generation: u64, id: u64, request: wire::control::Control) -> bool;
    /// Enables remote access after confirmation at the computer.
    fn allow_remote_access(&mut self);
    /// A request for the host. True if the panel should be drawn again now.
    fn request(&mut self, r: PanelRequest) -> bool;
    /// A page message that is the backend's own. True if the panel should be drawn again now.
    fn page(&mut self, m: PageMessage) -> bool;
    /// The host's status arrived, or could not be had (None).
    fn status(&mut self, status: Option<&Status>);
    /// One of the backend's own events. True if the panel goes on (and is drawn again), false
    /// if it quits.
    fn event(&mut self, e: BackendEvent) -> bool;
    /// Quit was chosen in the tray. True if the panel can quit now.
    fn quit(&mut self) -> bool;
}

/// The panel page's state: the host's status (as it is before any arrives, if none has), with
/// the backend's facts over it.
fn panel_state(status: Option<&Status>, extras: Value) -> Value {
    let none = Status::default();
    let s = status.unwrap_or(&none);
    let mut state = json!({
        "name": crate::shown_name(&s.name), "auto_lock": s.auto_lock, "locked_access": s.locked_access, "sound": s.sound,
        "privacy_mode": s.privacy_mode, "privacy_supported": privacy::supported(),
        "remote_access": status.map(|s| s.remote_access),
        "online": s.online, "controller": s.controller,
        "workspaces": s.workspaces.iter().map(|entry| json!({ "id": entry.session, "name": entry.name })).collect::<Vec<_>>(),
        "latency": s.rtt.map(|ms| json!({ "bars": latency_bars(ms), "text": latency_text(ms) })), "version": env!("CARGO_PKG_VERSION"),
        "ai_sessions": s.ai_sessions.iter().map(|entry| json!({ "id": entry.session, "name": entry.name, "since": entry.since })).collect::<Vec<_>>(), "ai_state": s.ai_state, "ai_stop_save_failed": s.ai_stop_save_failed,
        "terminal_count": s.terminals.as_ref().map(Vec::len),
        "problem": s.problem, "prevent_sleep": s.prevent_sleep, "reopen_terminals": s.reopen_terminals,
        "keep_awake_min_battery": crate::power::MIN_BATTERY_PERCENT,
        "account": s.account, "server": s.server,
    });
    if let (Some(state), Value::Object(extras)) = (state.as_object_mut(), extras) {
        state.extend(extras);
    }
    state
}

fn latency_text(ms: u64) -> String {
    if ms == 0 { "<1 ms".into() } else { format!("{ms} ms") }
}

fn root_problem(error: Option<&str>) -> Option<String> {
    error.map(|e| crate::i18n::tf("err.root_trust", &[("e", e.to_string())]))
}

const MAX_LOCAL_SERVERS: usize = 32;

#[derive(Clone, PartialEq, Serialize)]
struct LocalServer {
    name: String,
    address: String,
}

#[derive(Default)]
struct LocalServers {
    by_instance: HashMap<String, LocalServer>,
    by_name: BTreeSet<(String, String)>,
}

impl LocalServers {
    fn update(&mut self, change: Change) -> bool {
        let Change::Update { instance, server } = change else {
            let changed = !self.by_instance.is_empty();
            self.by_instance.clear();
            self.by_name.clear();
            return changed;
        };
        let next = server.map(|s| LocalServer { name: s.name, address: s.address.saved() });
        if self.by_instance.get(&instance) == next.as_ref() {
            return false;
        }
        if let Some(old) = self.by_instance.remove(&instance) {
            self.by_name.remove(&(old.name, instance.clone()));
        }
        if let Some(server) = next {
            self.by_name.insert((server.name.clone(), instance.clone()));
            self.by_instance.insert(instance, server);
        }
        true
    }

    fn snapshot(&self) -> Vec<LocalServer> {
        self.by_name.iter().take(MAX_LOCAL_SERVERS)
            .map(|(_, instance)| self.by_instance[instance].clone())
            .collect()
    }
}

#[derive(Default)]
pub(crate) struct LocalServersSnapshot(Mutex<Option<Vec<LocalServer>>>);

impl LocalServersSnapshot {
    /// Only the first update to an empty slot needs to post an event.
    fn replace(&self, latest: Vec<LocalServer>) -> bool {
        self.0.lock().unwrap().replace(latest).is_none()
    }

    fn take(&self) -> Option<Vec<LocalServer>> {
        self.0.lock().unwrap().take()
    }
}

struct LocalDiscovery {
    _browse: Option<Browse>,
    results: Arc<LocalServersSnapshot>,
}

impl LocalDiscovery {
    fn start(proxy: EventLoopProxy<UiEvent>) -> Self {
        let results = Arc::new(LocalServersSnapshot::default());
        let slot = results.clone();
        let mut found = LocalServers::default();
        let browse = Browse::start(move |change| {
            if found.update(change) && slot.replace(found.snapshot()) {
                let _ = proxy.send_event(UiEvent::LocalServersChanged(Arc::downgrade(&slot)));
            }
        }).map_err(|e| eprintln!("cannot browse for local servers: {e:#}")).ok();
        Self { _browse: browse, results }
    }
}

struct App {
    backend: HostBackend,
    /// The host's last status; None before the first, or while it cannot be reached.
    status: Option<Status>,
    /// The language the windows show now.
    shown: i18n::Lang,
    appearance: Appearance,
    /// The remote access confirmation currently shown in the panel.
    remote: Option<RemoteConfirmation>,
}

impl App {
    /// Applies an appearance to both windows. The panel announces a choice made there; a save that
    /// fails is reported by the window where the choice was made.
    fn set_appearance(&mut self, mode: Appearance, panel: &Panel, terminal: Option<&TerminalWindow>, from_panel: bool) {
        let saved = mode == self.appearance || match crate::config::dir().and_then(|dir| mode.save(&dir)) {
            Ok(()) => true,
            Err(error) => {
                eprintln!("cannot save window appearance: {error:#}");
                false
            }
        };
        if saved { self.appearance = mode; }
        panel.show_appearance(self.appearance, from_panel, saved);
        if let Some(terminal) = terminal {
            terminal.show_appearance(self.appearance, saved || from_panel);
        }
    }

    /// This computer offers terminals now (the panel's button and the tray entry follow it).
    fn offers_terminals(&self) -> bool {
        self.status.as_ref().is_some_and(|s| s.terminals.is_some())
    }

    fn state(&self) -> Value {
        let mut state = panel_state(self.status.as_ref(), self.backend.extras());
        state["remote_confirmation"] = json!(self.remote.as_ref().map(|r| json!({ "account": r.account, "server": r.server })));
        state
    }

    /// Answers the current confirmation, if the account on the panel is still the one asked.
    fn remote_answer(&mut self, allow: bool) {
        let Some(confirm) = self.remote.take() else { return };
        if let Some(enrollment) = confirm.enrollment {
            let _ = enrollment.send(allow);
        } else if allow && self.status.as_ref().is_some_and(|s| !s.remote_access && s.server == confirm.server
            && s.account.as_ref().is_some_and(|account| account.user == confirm.account)) {
            self.backend.allow_remote_access();
        }
    }
}

const PANEL_IDLE: Duration = Duration::from_secs(5 * 60);

#[derive(Default)]
struct Panel {
    page: Option<PanelPage>,
    frame: Option<PanelFrame>,
    generation: u64,
    close_at: Option<Instant>,
}

struct PanelFrame {
    native: native::PanelWindow,
    window: Window,
}

impl PanelFrame {
    fn new(target: &EventLoopWindowTarget<UiEvent>, proxy: &EventLoopProxy<UiEvent>) -> Result<Self> {
        let builder = native::panel_window(WindowBuilder::new())
            .with_title(crate::product::NAME)
            .with_inner_size(LogicalSize::new(380.0, native::panel_height(target.primary_monitor())))
            .with_resizable(false)
            .with_maximizable(false)
            .with_visible(false);
        #[cfg(windows)]
        let builder = builder.with_decorations(false);
        let window = builder.build(target)?;
        let screens = proxy.clone();
        let native = native::PanelWindow::new(&window, move || {
            let _ = screens.send_event(UiEvent::ScreenChanged);
        })?;
        Ok(Self { native, window })
    }
}

struct PanelPage {
    view: WebView,
    ready: bool,
    showing_sign_in: bool,
    discovery: Option<LocalDiscovery>,
}

impl PanelPage {
    fn discover(&mut self, on: bool, proxy: &EventLoopProxy<UiEvent>) {
        if on == self.discovery.is_some() {
            return;
        }
        self.discovery = on.then(|| LocalDiscovery::start(proxy.clone()));
        let _ = self.view.evaluate_script(&format!("searchLocalServers({on})"));
    }

    fn show_local_servers(&self, source: Weak<LocalServersSnapshot>) {
        let results = self.discovery.as_ref()
            .filter(|discovery| source.ptr_eq(&Arc::downgrade(&discovery.results)))
            .and_then(|discovery| discovery.results.take());
        if let Some(results) = results {
            let _ = self.view.evaluate_script(&format!("showLocalServers({})", json!(results)));
        }
    }
}

impl Panel {
    fn window(&self) -> Option<&Window> {
        self.frame.as_ref().map(|frame| &frame.window)
    }

    #[cfg(target_os = "macos")]
    fn is_open(&self) -> bool {
        // A closed panel keeps its native frame, even after releasing the page.
        self.page.is_some() && self.close_at.is_none()
    }

    fn show(&mut self, target: &EventLoopWindowTarget<UiEvent>, ctx: &mut WebContext, proxy: &EventLoopProxy<UiEvent>) {
        if let Err(e) = self.open(target, ctx, proxy) {
            eprintln!("{}: {e}", t(native::PANEL_ERROR));
        }
    }

    fn open(&mut self, target: &EventLoopWindowTarget<UiEvent>, ctx: &mut WebContext, proxy: &EventLoopProxy<UiEvent>) -> Result<()> {
        if self.frame.is_none() {
            self.frame = Some(PanelFrame::new(target, proxy)?);
        }
        let window = &self.frame.as_ref().unwrap().window;
        if self.page.is_none() {
            self.generation += 1;
            let generation = self.generation;
            let ipc = proxy.clone();
            let view = page_builder(ctx, "deskway-panel", designed(&PANEL, PANEL_HTML), None)
                .with_ipc_handler(move |r| {
                    let _ = ipc.send_event(UiEvent::PanelIpc(generation, r.body().to_string()));
                })
                .build(window);
            match view {
                Ok(view) => self.page = Some(PanelPage {
                    view,
                    ready: false,
                    showing_sign_in: false,
                    discovery: None,
                }),
                Err(e) => {
                    self.release();
                    return Err(e.into());
                }
            }
        }
        self.close_at = None;
        native::show_panel(window);
        Ok(())
    }

    fn hide(&mut self, terminal_open: bool) {
        if let Some(page) = self.page.as_ref().filter(|page| page.ready) {
            let _ = page.view.evaluate_script("hideLoginPassword()");
        }
        if let Some(window) = self.window() {
            native::hide_panel(window, terminal_open);
        }
        if self.page.is_some() && self.close_at.is_none() {
            self.close_at = Some(Instant::now() + PANEL_IDLE);
        }
    }

    fn release(&mut self) {
        self.close_at = None;
        self.page = None;
        #[cfg(windows)]
        {
            self.frame = None;
        }
        #[cfg(target_os = "macos")]
        if let Some(frame) = &self.frame {
            frame.native.set_region(None);
        }
    }

    fn relabel(&self) {
        if let Some(page) = &self.page {
            let _ = page.view.evaluate_script(&format!("setLang({})", i18n::page_data()));
        }
    }

    fn show_appearance(&self, mode: Appearance, announce: bool, saved: bool) {
        if let Some(page) = self.page.as_ref().filter(|page| page.ready) {
            let _ = page.view.evaluate_script(&format!("setHostAppearance({}, {announce}, {saved})", json!(mode)));
        }
    }

    fn render(&mut self, app: &App) {
        if let Some(page) = self.page.as_mut().filter(|page| page.ready) {
            let state = app.state();
            // The local service can hide sign-in before the computer is enrolled.
            page.showing_sign_in = state["enrolled"] == false && state["local"]["state"]["enabled"] != true;
            let _ = page.view.evaluate_script(&format!("render({state})"));
        }
    }

    fn sync_discovery(&mut self, proxy: &EventLoopProxy<UiEvent>) {
        if let Some(page) = &mut self.page {
            let on = page.showing_sign_in && self.close_at.is_none() && self.frame.as_ref()
                .is_some_and(|frame| frame.window.is_visible() && !frame.window.is_minimized());
            page.discover(on, proxy);
        }
    }
}

/// Opens the terminal window, or brings the open one forward: the panel's button and the tray menu.
fn open_terminal(
    terminal: &mut Option<TerminalWindow>, generation: &mut u64, app: &App,
    target: &EventLoopWindowTarget<UiEvent>, ctx: &mut WebContext, proxy: &EventLoopProxy<UiEvent>,
) {
    if let Some(window) = terminal {
        window.focus();
    } else if app.offers_terminals() {
        *generation += 1;
        match TerminalWindow::new(target, ctx, proxy.clone(), *generation) {
            Ok(mut window) => {
                window.update(app.status.as_ref());
                window.focus();
                *terminal = Some(window);
            }
            Err(e) => eprintln!("{}: {e}", t(native::PANEL_ERROR)),
        }
    }
}

/// Shows everything in the language now chosen, if the windows show another: the panel, the
/// indicator and the tray menu.
fn follow_language(app: &mut App, panel: &Panel, terminal: Option<&TerminalWindow>, indicator: &mut Option<Indicator>, tray: &[(TrayRow, MenuItem)]) {
    if i18n::current() == app.shown {
        return;
    }
    app.shown = i18n::current();
    panel.relabel();
    if let Some(terminal) = terminal { terminal.relabel(); }
    for (row, item) in tray {
        if let Some(label) = row.label(app.shown) { item.set_text(label); }
    }
    if let Some(i) = indicator {
        i.relabel();
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TrayRow {
    Open,
    Terminal,
    Separator,
    Quit,
}

const TRAY_ROWS: [TrayRow; 4] = [TrayRow::Open, TrayRow::Terminal, TrayRow::Separator, TrayRow::Quit];

impl TrayRow {
    fn label(self, lang: i18n::Lang) -> Option<String> {
        let key = match self {
            Self::Open => "tray.open",
            Self::Terminal => "tray.terminal",
            Self::Separator => return None,
            Self::Quit => "tray.quit",
        };
        Some(i18n::lookup(lang, key))
    }

    fn enabled(self, offers_terminals: bool) -> bool {
        match self {
            Self::Separator => false,
            Self::Terminal => offers_terminals,
            Self::Open | Self::Quit => true,
        }
    }
}

const TRAY_ATTENTION_DELAY: Duration = Duration::from_secs(5);

#[derive(Default)]
struct TrayAttention {
    server: Option<Instant>,
    local: Option<Instant>,
}

impl TrayAttention {
    /// Returns the badge and the next wake-up needed to change it.
    fn update(&mut self, now: Instant, controlled: bool, server_unreachable: bool, local_failed: bool) -> (Option<TrayBadge>, Option<Instant>) {
        for (deadline, active) in [(&mut self.server, server_unreachable), (&mut self.local, local_failed)] {
            if active {
                deadline.get_or_insert(now + TRAY_ATTENTION_DELAY);
            } else {
                *deadline = None;
            }
        }
        if controlled {
            return (Some(TrayBadge::Controlled), None);
        }
        match self.server.into_iter().chain(self.local).min() {
            Some(deadline) if deadline <= now => (Some(TrayBadge::Attention), None),
            deadline => (None, deadline),
        }
    }
}

fn tray_text(status: Option<&Status>, local: Option<&LocalState>, server_deadline: Option<Instant>, now: Instant) -> String {
    if let Some(s) = status {
        let person = s.controller.as_ref().map(|name| i18n::tf("status.controlled", &[("name", name.clone())]));
        let ai = match s.ai_sessions.as_slice() {
            [] => None,
            [one] => Some(i18n::tf("panel.ai_using", &[("name", one.name.clone())])),
            [one, two] => {
                let name = i18n::tf("ai.names.two", &[("name", one.name.clone()), ("other", two.name.clone())]);
                Some(i18n::tf("panel.ai_using_many", &[("name", name)]))
            }
            [one, rest @ ..] => {
                let name = i18n::tf("ai.names.more", &[("name", one.name.clone()), ("n", rest.len().to_string())]);
                Some(i18n::tf("panel.ai_using_many", &[("name", name)]))
            }
        };
        if person.is_some() || ai.is_some() {
            return person.into_iter().chain(ai).collect::<Vec<_>>().join(" · ");
        }
    }
    let server_key = server_deadline.map(|deadline| if deadline <= now { "status.no_server" } else { "status.connecting" });
    let key = match local.map(|s| s.phase) {
        Some(Phase::Failed) => Some("local.failed"),
        _ if server_key.is_some() => server_key,
        Some(Phase::Starting) => Some("local.starting"),
        Some(Phase::Setup) => Some("local.setup"),
        Some(Phase::Running) => Some("local.running"),
        Some(Phase::Off) if local.is_some_and(|s| s.own) => Some("local.stopped"),
        _ => None,
    };
    if let Some(key) = key {
        return t(key);
    }
    match status {
        Some(s) if s.online => {
            let online = t("status.online");
            if let Some(ms) = s.rtt { format!("{online} · {}", latency_text(ms)) } else { online }
        }
        Some(_) => t("status.connecting"),
        None => t("login.title"),
    }
}

fn tray_icon(badge: Option<TrayBadge>) -> Result<Icon> {
    let size = native::tray_size();
    let pixels = native::tray_rgba(size, badge);
    Ok(Icon::from_rgba(pixels, size, size)?)
}

pub fn run(at_login: bool, dev: bool) -> Result<()> {
    #[cfg(windows)]
    let open_panel = if dev { None } else {
        use std::os::windows::io::FromRawHandle;
        use windows::Win32::System::Threading::{CreateEventW, SetEvent};
        // Open the event before taking the mutex so a second launch can signal during startup.
        let event = unsafe { CreateEventW(None, false, false, windows::core::w!("Local\\DeskwayHostOpenPanel"))? };
        let owned = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(event.0) };
        if !crate::platform::first_instance() {
            if !at_login {
                unsafe { SetEvent(event)? };
            }
            return Ok(());
        }
        Some(owned)
    };

    let mut event_loop = EventLoopBuilder::<UiEvent>::with_user_event().build();
    native::configure_event_loop(&mut event_loop);
    let proxy = event_loop.create_proxy();
    #[cfg(target_os = "macos")]
    {
        let close = proxy.clone();
        native::intercept_quit(move || close.send_event(UiEvent::CloseMainWindows).is_ok())?;
    }
    #[cfg(windows)]
    if let Some(event) = open_panel {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0};
        use windows::Win32::System::Threading::{WaitForSingleObject, INFINITE};
        let open = proxy.clone();
        std::thread::Builder::new().name("open-panel".into()).spawn(move || {
            while unsafe { WaitForSingleObject(HANDLE(event.as_raw_handle()), INFINITE) } == WAIT_OBJECT_0 {
                if open.send_event(UiEvent::TrayOpen).is_err() { break; }
            }
        })?;
    }

    let data_dir = crate::config::dir()?.join("webview");
    let mut ctx = WebContext::new(Some(data_dir));
    #[cfg(target_os = "macos")]
    let mut panel = Panel { frame: Some(PanelFrame::new(&event_loop, &proxy)?), ..Panel::default() };
    #[cfg(windows)]
    let mut panel = Panel::default();

    let appearance = crate::config::dir().map(|dir| Appearance::restore(&dir)).unwrap_or_default();
    let mut app = App { backend: HostBackend::new(proxy.clone(), at_login, dev), status: None,
        shown: i18n::current(), appearance, remote: None };
    let menu = Menu::new();
    let mut tray_items = Vec::new();
    for row in TRAY_ROWS {
        if let Some(label) = row.label(app.shown) {
            let item = MenuItem::new(label, row.enabled(app.offers_terminals()), None);
            menu.append(&item)?;
            tray_items.push((row, item));
        } else {
            menu.append(&PredefinedMenuItem::separator())?;
        }
    }
    let item = |row| &tray_items.iter().find(|(kind, _)| *kind == row).expect("tray row exists").1;
    let terminal_item = item(TrayRow::Terminal).clone();
    let (open_id, terminal_id, quit_id) = (item(TrayRow::Open).id().clone(), terminal_item.id().clone(), item(TrayRow::Quit).id().clone());
    #[cfg(windows)]
    let mut menu_bitmaps = native::TrayMenuBitmaps::new(&menu, [TrayRow::Open, TrayRow::Terminal, TrayRow::Quit].map(|row| {
        TRAY_ROWS.iter().position(|&kind| kind == row).expect("tray row exists") as u32
    }))?;
    let tray = TrayIconBuilder::new()
        .with_icon(tray_icon(None)?)
        .with_tooltip(crate::product::NAME)
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(false)
        .with_icon_as_template(native::TRAY_TEMPLATE)
        .build()?;
    let p = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: tray_icon::MouseButtonState::Up, .. } = e {
            let _ = p.send_event(UiEvent::TrayOpen);
        }
    }));
    let p = proxy.clone();
    MenuEvent::set_event_handler(Some(move |e: MenuEvent| {
        let _ = p.send_event(UiEvent::Menu(e.id));
    }));

    // Started with the system, the host stays in the tray until someone opens it.
    if app.backend.start() && !at_login {
        let _ = proxy.send_event(UiEvent::TrayOpen);
    }

    let mut indicator: Option<Indicator> = None;
    let mut privacy = privacy::Privacy::default();
    let mut terminal: Option<TerminalWindow> = None;
    let mut terminal_generation = 0u64;
    let mut tray_badge = None;
    let mut tray_state = String::new();
    let mut attention = TrayAttention::default();
    let mut tray_wake = None;

    event_loop.run(move |event, target, flow| {
        #[cfg(target_os = "macos")]
        if matches!(event, Event::LoopDestroyed) || matches!(*flow, ControlFlow::ExitWithCode(_)) {
            // AppKit can terminate the loop directly, and Tao still delivers queued events on exit.
            return;
        }
        if panel.close_at.is_some_and(|deadline| Instant::now() >= deadline) {
            panel.release();
        }
        if let Some(terminal) = &mut terminal { terminal.save_placement_if_due(Instant::now()); }
        let next = panel.close_at.into_iter().chain(tray_wake).chain(privacy.wake)
            .chain(terminal.as_ref().and_then(TerminalWindow::placement_deadline)).min();
        *flow = next.map_or(ControlFlow::Wait, ControlFlow::WaitUntil);
        let panel_ipc = matches!(&event, Event::UserEvent(UiEvent::PanelIpc(..)));
        let refresh_privacy = matches!(&event, Event::UserEvent(UiEvent::ScreenChanged))
            || matches!(&event, Event::WindowEvent { event: WindowEvent::Focused(true), window_id, .. }
                if panel.window().is_some_and(|window| window.id() == *window_id));
        let event = match event {
            Event::UserEvent(UiEvent::PanelIpc(generation, text)) => {
                if panel.page.is_none() || generation != panel.generation { return; }
                Event::UserEvent(UiEvent::Ipc(text))
            }
            event => event,
        };
        #[cfg(windows)]
        let check_tray_dpi = matches!(event, Event::UserEvent(_) | Event::MainEventsCleared
            | Event::WindowEvent { event: WindowEvent::Focused(true) | WindowEvent::ScaleFactorChanged { .. }, .. });
        // The indicator follows the controllers of this computer.
        let show_controller = |app: &App, indicator: &mut Option<Indicator>, target: &tao::event_loop::EventLoopWindowTarget<UiEvent>, ctx: &mut WebContext| {
            let s = app.status.clone().unwrap_or_default();
            let (person, tools) = s.remote_people();
            if indicator.is_none() && (person.is_some() || !tools.is_empty() || !s.ai_sessions.is_empty()) {
                match Indicator::new(target, ctx, proxy.clone()) {
                    Ok(i) => *indicator = Some(i),
                    Err(e) => eprintln!("cannot show the on-screen indicator: {e}"),
                }
            }
            if let Some(i) = indicator {
                i.name = person;
                i.ai = s.ai_sessions;
                i.tools = tools;
                i.display = s.display;
                i.note = s.note;
                i.sync();
            }
        };
        match event {
            Event::WindowEvent { event: WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }, window_id, .. }
                if terminal.as_ref().is_some_and(|terminal| terminal.window.id() == window_id) =>
            {
                if let Some(terminal) = &mut terminal { terminal.window_changed(); }
            }
            Event::WindowEvent { event: WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }, window_id, .. }
                if indicator.as_ref().is_some_and(|i| i.window.id() == window_id) =>
            {
                if let Some(i) = &indicator {
                    i.fill();
                }
            }
            #[cfg(target_os = "macos")]
            Event::UserEvent(UiEvent::CloseMainWindows) => {
                app.remote_answer(false);
                terminal = None;
                panel.hide(false);
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, window_id, .. } if panel.window().is_some_and(|window| window.id() == window_id) => {
                app.remote_answer(false);
                #[cfg(windows)]
                app.backend.cancel_quit();
                // Closing the panel never stops the host: it keeps running in the tray.
                panel.hide(terminal.is_some());
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, window_id, .. }
                if terminal.as_ref().is_some_and(|terminal| terminal.window.id() == window_id) =>
            {
                terminal = None;
                #[cfg(target_os = "macos")]
                native::terminal_closed(panel.is_open());
            }
            Event::UserEvent(UiEvent::TerminalClose(generation))
                if terminal.as_ref().is_some_and(|window| window.generation == generation) =>
            {
                terminal = None;
                #[cfg(target_os = "macos")]
                native::terminal_closed(panel.is_open());
            }
            Event::UserEvent(UiEvent::Terminal(generation, event)) => {
                if let Some(window) = terminal.as_mut().filter(|window| window.generation == generation) {
                    if let Some(mode) = window.event(event, app.status.as_ref(), &app.backend, app.appearance) {
                        app.set_appearance(mode, &panel, Some(window), false);
                    }
                }
            }
            // Permissions may have changed in System Settings meanwhile.
            Event::WindowEvent { event: WindowEvent::Focused(true), window_id, .. } if panel.window().is_some_and(|window| window.id() == window_id) => panel.render(&app),
            Event::UserEvent(UiEvent::ScreenChanged) => {
                if let Some(window) = panel.window().filter(|window| window.is_visible()) {
                    native::fit_panel(window);
                }
                if let Some(terminal) = &mut terminal { terminal.screens_changed(); }
            }
            #[cfg(windows)]
            Event::UserEvent(UiEvent::Refresh) => panel.render(&app),
            // The Dock icon: windows that show come forward by themselves. With none showing, the
            // terminal window comes back if it is open (minimized), else the panel opens.
            Event::Reopen { has_visible_windows, .. } => {
                if !has_visible_windows {
                    if let Some(terminal) = &terminal {
                        terminal.focus();
                    } else {
                        panel.show(target, &mut ctx, &proxy);
                        panel.render(&app);
                    }
                }
            }
            Event::UserEvent(UiEvent::TrayOpen) => {
                panel.show(target, &mut ctx, &proxy);
                panel.render(&app);
            }
            Event::UserEvent(UiEvent::Menu(id)) => {
                if id == open_id {
                    panel.show(target, &mut ctx, &proxy);
                    panel.render(&app);
                } else if id == terminal_id {
                    open_terminal(&mut terminal, &mut terminal_generation, &app, target, &mut ctx, &proxy);
                } else if id == quit_id {
                    if app.backend.quit() {
                        terminal = None;
                        panel.release();
                        // Lets the signaling thread tell the viewer, so it does not keep reconnecting.
                        std::thread::sleep(std::time::Duration::from_millis(300));
                        *flow = ControlFlow::Exit;
                    } else {
                        #[cfg(windows)]
                        {
                            panel.show(target, &mut ctx, &proxy);
                            if panel.page.is_none() {
                                app.backend.cancel_quit();
                            }
                            panel.render(&app);
                        }
                    }
                }
            }
            Event::UserEvent(UiEvent::Status(st)) => {
                app.backend.status(st.as_ref());
                if let Some(s) = &st {
                    // The host holds the setting, and its notices use it: this panel follows.
                    if let Some(lang) = s.lang.as_deref().and_then(i18n::Lang::parse) {
                        i18n::set(Some(lang.code()));
                    }
                }
                app.status = st;
                terminal_item.set_enabled(TrayRow::Terminal.enabled(app.offers_terminals()));
                follow_language(&mut app, &panel, terminal.as_ref(), &mut indicator, &tray_items);
                if let Some(window) = &mut terminal { window.update(app.status.as_ref()); }
                show_controller(&app, &mut indicator, target, &mut ctx);
                panel.render(&app);
            }
            Event::UserEvent(UiEvent::ConfirmRemote(confirm)) => {
                app.remote = Some(confirm);
                panel.show(target, &mut ctx, &proxy);
                if panel.page.is_none() {
                    app.remote_answer(false);
                }
                panel.render(&app);
            }
            Event::UserEvent(UiEvent::Backend(e)) => {
                if app.backend.event(e) {
                    panel.render(&app);
                } else {
                    terminal = None;
                    panel.release();
                    *flow = ControlFlow::Exit;
                }
            }
            Event::UserEvent(UiEvent::LocalServersChanged(source)) => {
                if let Some(page) = &panel.page {
                    page.show_local_servers(source);
                }
            }
            Event::UserEvent(UiEvent::Ipc(text)) => {
                let Ok(m) = serde_json::from_str::<PageMessage>(&text) else { return };
                match m {
                    PageMessage::Ready => {
                        if let Some(page) = &mut panel.page {
                            page.ready = true;
                            // A reload starts with an empty list and needs a fresh browse.
                            page.discovery = None;
                            #[cfg(target_os = "macos")]
                            if let Some(frame) = &panel.frame {
                                let inset = native::traffic_light_inset(&frame.window);
                                let _ = page.view.evaluate_script(&format!("setPanelTrafficInset({inset})"));
                            }
                        }
                        // The language may have changed while the page was loading.
                        panel.relabel();
                        panel.show_appearance(app.appearance, false, true);
                        panel.render(&app);
                    }
                    PageMessage::CycleAppearance if panel_ipc => {
                        app.set_appearance(app.appearance.next(), &panel, terminal.as_ref(), true);
                    }
                    PageMessage::OverlayReady => {
                        if let Some(i) = &mut indicator {
                            i.ready = true;
                            i.sync();
                        }
                    }
                    PageMessage::OverlaySize { w, h } => {
                        if let Some(i) = &mut indicator {
                            i.fit(w, h);
                        }
                    }
                    PageMessage::TransferReady => {
                        if let Some(i) = &mut indicator {
                            i.note_ready = true;
                            i.sync();
                        }
                    }
                    PageMessage::TransferSize { w, h } => {
                        if let Some(i) = &mut indicator {
                            i.fit_note(w, h);
                        }
                    }
                    PageMessage::PrivacyMode { .. } if !panel_ipc || !privacy::supported() => {},
                    PageMessage::Drag => {
                        if let Some(window) = panel.window() { let _ = window.drag_window(); }
                    }
                    PageMessage::DragRegion { rect, #[cfg(target_os = "macos")] title_center } => {
                        if let Some(frame) = &panel.frame {
                            frame.native.set_region(rect);
                            #[cfg(target_os = "macos")]
                            if let Some(page) = &panel.page {
                                native::center_traffic_lights(&frame.window, &page.view, title_center);
                            }
                        }
                    }
                    PageMessage::Close => {
                        app.remote_answer(false);
                        #[cfg(windows)]
                        app.backend.cancel_quit();
                        panel.hide(terminal.is_some());
                    }
                    PageMessage::AllowRemote if app.remote.is_none() => {
                        if let Some(s) = app.status.as_ref().filter(|s| !s.remote_access) {
                            if let Some(account) = &s.account {
                                app.remote = Some(RemoteConfirmation { account: account.user.clone(), server: s.server.clone(), enrollment: None });
                                panel.render(&app);
                            }
                        }
                    }
                    PageMessage::RemoteAnswer { allow } => {
                        app.remote_answer(allow);
                        panel.render(&app);
                    }
                    PageMessage::OpenTerminal => open_terminal(&mut terminal, &mut terminal_generation, &app, target, &mut ctx, &proxy),
                    PageMessage::FindLocalServers => {
                        if let Some(page) = &mut panel.page {
                            page.discovery = None;
                        }
                    }
                    // Only the folder the host named; the page cannot choose another.
                    PageMessage::OpenFolder => {
                        if let Some((_, Some(folder))) = indicator.as_ref().and_then(|i| i.note.clone()) {
                            if let Err(e) = crate::platform::file_metadata::open_folder(std::path::Path::new(&folder)) {
                                eprintln!("cannot open {folder}: {e}");
                            }
                        }
                    }
                    m => {
                        let redraw = match m.request() {
                            Some(r) => {
                                // The panel shows the chosen language at once; the host keeps it.
                                if let PanelRequest::Lang(code) = &r {
                                    i18n::set(i18n::Lang::parse(code).map(|l| l.code()));
                                    follow_language(&mut app, &panel, terminal.as_ref(), &mut indicator, &tray_items);
                                }
                                app.backend.request(r)
                            }
                            None => app.backend.page(m),
                        };
                        if redraw {
                            panel.render(&app);
                        }
                    }
                }
            }
            _ => {}
        }
        let status = app.status.as_ref();
        let local = app.backend.local().state.as_ref();
        let local_stopped = local.is_some_and(|s| s.own && s.phase == Phase::Off);
        let server_unreachable = !local_stopped && app.backend.enrolled()
            && status.is_some_and(|s| !s.online);
        let controlled = status.is_some_and(|s| s.controller.is_some() || !s.tools.is_empty() || !s.ai_sessions.is_empty());
        let now = Instant::now();
        let (badge, next_wake) = attention.update(now, controlled, server_unreachable, local.is_some_and(|s| s.phase == Phase::Failed));
        tray_wake = next_wake;
        let badge_changed = badge != tray_badge;
        if badge_changed {
            if let Ok(icon) = tray_icon(badge) {
                #[cfg(windows)]
                let _ = tray.set_icon(Some(icon));
                #[cfg(target_os = "macos")]
                let _ = tray.set_icon_with_as_template(Some(icon), native::TRAY_TEMPLATE);
            }
            tray_badge = badge;
        }
        let state = tray_text(status, local, attention.server, now);
        if state != tray_state {
            let _ = tray.set_tooltip(Some(format!("{} · {state}", crate::product::NAME)));
            tray_state = state;
        }
        #[cfg(windows)]
        if badge_changed || check_tray_dpi {
            let _ = menu_bitmaps.update();
        }
        if *flow != ControlFlow::Exit {
            privacy.sync(privacy::supported() && status.is_some_and(|s| s.privacy_active), refresh_privacy, target, panel.window(), indicator.as_ref().map(|i| &i.window));
            panel.sync_discovery(&proxy);
            let next = panel.close_at.into_iter().chain(tray_wake).chain(privacy.wake)
                .chain(terminal.as_ref().and_then(TerminalWindow::placement_deadline)).min();
            *flow = next.map_or(ControlFlow::Wait, ControlFlow::WaitUntil);
        }
    })
}

/// Shows the on-screen indicator for a made-up controller, until its "disconnect" is clicked:
/// for trying the strip and its border by hand.
pub fn indicator_test() -> Result<()> {
    let mut event_loop = EventLoopBuilder::<UiEvent>::with_user_event().build();
    native::configure_event_loop(&mut event_loop);
    let proxy = event_loop.create_proxy();
    let mut ctx = WebContext::new(None);
    let mut indicator = Indicator::new(&event_loop, &mut ctx, proxy)?;
    indicator.name = Some("Deskway test".into());
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let Event::UserEvent(UiEvent::Ipc(text)) = event else { return };
        match serde_json::from_str::<PageMessage>(&text) {
            Ok(PageMessage::OverlayReady) => {
                indicator.ready = true;
                indicator.sync();
            }
            Ok(PageMessage::OverlaySize { w, h }) => indicator.fit(w, h),
            Ok(PageMessage::Disconnect) => *flow = ControlFlow::Exit,
            _ => {}
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_menu_rows_follow_terminal_availability() {
        use i18n::Lang::{En, ZhHans};
        for (lang, open, terminal, quit) in [
            (En, "Open Deyrion Host", "Open Deyrion Shell", "Quit"),
            (ZhHans, "打开 Deyrion Host", "打开 Deyrion 终端", "退出"),
        ] {
            assert_eq!(
                TRAY_ROWS.map(|row| row.label(lang)),
                [Some(open.to_owned()), Some(terminal.to_owned()), None, Some(quit.to_owned())],
                "{lang:?}",
            );
        }
        for (offers_terminals, enabled) in [
            (false, [true, false, false, true]),
            (true, [true, true, false, true]),
        ] {
            assert_eq!(
                TRAY_ROWS.map(|row| row.enabled(offers_terminals)),
                enabled,
                "offers_terminals={offers_terminals}",
            );
        }
    }

    #[test]
    fn tray_attention_waits_for_each_failure_and_control_is_immediate() {
        use TrayBadge::{Attention, Controlled};
        let now = Instant::now();
        let at = |secs| now + Duration::from_secs(secs);
        let mut tray = TrayAttention::default();
        for (secs, controlled, server, local, badge, wake) in [
            (0, false, false, false, None, None),
            (1, false, true, false, None, Some(6)),
            (3, true, true, false, Some(Controlled), None),
            (4, false, false, false, None, None),
            (5, false, true, false, None, Some(10)),
            (9, false, true, true, None, Some(10)),
            (10, false, true, true, Some(Attention), None),
            (11, false, false, true, None, Some(14)),
            (14, false, false, true, Some(Attention), None),
            (15, false, false, false, None, None),
        ] {
            assert_eq!(tray.update(at(secs), controlled, server, local), (badge, wake.map(at)), "at {secs}s");
        }
    }

    #[test]
    fn tray_text_reports_a_server_failure_at_the_attention_deadline() {
        let mut attention = TrayAttention::default();
        let now = Instant::now();
        let status = Status::default();
        let (_, wake) = attention.update(now, false, true, false);
        let deadline = wake.unwrap();
        assert_eq!(tray_text(Some(&status), None, attention.server, deadline - Duration::from_millis(1)), t("status.connecting"));
        assert_eq!(tray_text(Some(&status), None, attention.server, deadline), t("status.no_server"));
        attention.update(deadline, false, false, false);
        assert_eq!(tray_text(Some(&status), None, attention.server, deadline), t("status.connecting"));
    }

    #[test]
    fn local_server_updates_keep_one_pending_snapshot_sorted_and_capped() {
        let mut found = LocalServers::default();
        let slot = LocalServersSnapshot::default();
        for i in (0..40).rev() {
            assert!(found.update(Change::Update {
                instance: format!("instance-{}", 40 - i),
                server: Some(crate::discovery::Server {
                    name: format!("Hub {i:02}"),
                    address: deskway_server_connection::Address::parse("https://hub.local:18499").unwrap(),
                }),
            }));
            assert_eq!(slot.replace(found.snapshot()), i == 39);
        }
        let names: Vec<_> = slot.take().unwrap().into_iter().map(|server| server.name).collect();
        assert_eq!(names, (0..32).map(|i| format!("Hub {i:02}")).collect::<Vec<_>>());
        assert!(slot.take().is_none());

        assert!(found.update(Change::Update { instance: "instance-40".into(), server: None }));
        assert!(slot.replace(found.snapshot()));
        assert_eq!(slot.take().unwrap().last().unwrap().name, "Hub 32");

        assert!(found.update(Change::Reset));
        assert!(slot.replace(found.snapshot()));
        assert!(slot.take().unwrap().is_empty());
    }

    #[test]
    fn every_window_embeds_both_design_layers_and_the_page_bridge() {
        let font = format!("data:font/woff2;base64,{}", STANDARD.encode(INTER_LATIN));
        let panel = designed(&PANEL, PANEL_HTML);
        assert!(panel.contains(&font) && panel.contains(INTER_OFL));
        static PAGES: [std::sync::OnceLock<String>; 4] = [const { std::sync::OnceLock::new() }; 4];
        for ((name, html), cache) in [("panel", PANEL_HTML), ("setup", include_str!("setup.html")),
            ("terminal", include_str!("terminal.html")), ("overlay", include_str!("overlay.html"))].into_iter().zip(&PAGES) {
            assert_eq!(html.matches(DESIGN_MARK).count(), 1, "{name}.html has one design marker");
            assert_eq!(html.matches(PAGE_MARK).count(), 1, "{name}.html has one page marker");
            let page = designed(cache, html);
            assert!(page.find("--accent:").unwrap() < page.find(DESIGN_HOST_CSS).unwrap(), "{name}: shared design before host design");
            assert!(page.contains(PAGE_JS) && !page.contains(DESIGN_MARK) && !page.contains(PAGE_MARK), "{name}: embedded design and bridge");
            assert!(!page.contains("<select"), "{name}: no native select");
            assert!(!html.contains(".innerHTML = `") && !html.contains("esc("), "{name}: text goes in as text, never as markup");
            let document = page_asset(page, None, "/index.html");
            assert_eq!(document.headers()["Content-Type"], "text/html; charset=utf-8");
            assert_eq!(document.body().as_ref(), page.as_bytes());
        }
        for path in ["/js/appearance.js", "/lang.js", "/page-context.js", "/js/ui/app-feel.js", "/js/dom.js", "/js/ui/controls.js", "/js/ui/focus.js", "/js/ui/confirmation.js", "/js/ui/native-confirmation.js", "/window-buttons.js",
            "/js/i18n.js", "/js/env.js", "/js/language.js", "/js/ui/password-field.js", "/js/ui/menu.js", "/js/ui/stepper.js", "/js/ui/tip.js"] {
            assert_eq!(page_asset(panel, None, path).headers()["Content-Type"], "text/javascript; charset=utf-8", "{path}");
        }
        assert_eq!(page_asset(panel, None, "/icons/mark-host.svg").headers()["Content-Type"], "image/svg+xml");
        assert_eq!(page_asset(panel, None, "/missing.js").status(), 404);
    }

    #[test]
    fn the_panel_state_is_the_status_with_the_backend_facts() {
        let account = Some(crate::config::Account { user: "me".into(), display: "Alex".into() });
        let s = Status { online: true, rtt: Some(0), name: "Desk".into(), server: "https://s.example".into(), account, prevent_sleep: true, ..Status::default() };
        let state = panel_state(Some(&s), json!({ "enrolled": true, "autostart": false }));
        assert_eq!((state["account"]["user"].as_str(), state["account"]["display"].as_str(), state["server"].as_str()), (Some("me"), Some("Alex"), Some("https://s.example")), "the account and its server, for the footer");
        assert_eq!((state["name"].as_str(), state["online"].as_bool(), state["enrolled"].as_bool()), (Some("Desk"), Some(true), Some(true)));
        assert_eq!(state["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(state["latency"], json!({ "bars": 4, "text": "<1 ms" }));
        assert_eq!((state["autostart"].as_bool(), state["prevent_sleep"].as_bool()), (Some(false), Some(true)));
        // Before any status: nothing is claimed, and the backend's facts still show.
        let none = panel_state(None, json!({ "enrolled": false }));
        assert!(none["latency"].is_null());
        assert_eq!((none["online"].as_bool(), none["controller"].is_null(), none["enrolled"].as_bool()), (Some(false), true, Some(false)));
    }

    #[test]
    fn page_messages_name_the_host_requests() {
        let m = |s: &str| serde_json::from_str::<PageMessage>(s).unwrap();
        assert_eq!(m(r#"{"cmd":"stop-ai"}"#).request(), Some(PanelRequest::StopAi));
        assert_eq!(m(r#"{"cmd":"disable-remote"}"#).request(), Some(PanelRequest::DisableRemoteAccess));
        assert_eq!(m(r#"{"cmd":"allow-remote"}"#).request(), None);
        assert_eq!(m(r#"{"cmd":"locked-access","on":true}"#).request(), Some(PanelRequest::LockedAccess(true)));
        assert_eq!(m(r#"{"cmd":"reopen-terminals","on":true}"#).request(), Some(PanelRequest::ReopenTerminals(true)));
        assert_eq!(m(r#"{"cmd":"lock","on":true}"#).request(), Some(PanelRequest::AutoLock(true)));
        assert_eq!(m(r#"{"cmd":"privacy-mode","on":true}"#).request(), Some(PanelRequest::PrivacyMode(true)));
        assert_eq!(m(r#"{"cmd":"drag-region","rect":null,"title_center":30}"#), PageMessage::DragRegion {
            rect: None,
            #[cfg(target_os = "macos")]
            title_center: 30.0,
        });
        assert_eq!(m(r#"{"cmd":"overlay-size","w":200,"h":28}"#).request(), None);
        assert_eq!(m(r#"{"cmd":"full-disk-access-settings"}"#), PageMessage::FullDiskAccessSettings);
    }
}
