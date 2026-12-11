//! The local terminal window. Each stream has its own renderer and connection.

use std::collections::BTreeMap;
use std::sync::{mpsc, Arc, OnceLock};
use std::time::Instant;

use anyhow::Result;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::json;
use tao::dpi::LogicalSize;
use tao::event_loop::{EventLoopProxy, EventLoopWindowTarget};
use tao::window::{Window, WindowBuilder};
use wry::{WebContext, WebView};

use crate::i18n;
use crate::session::terminal::local::{Connection, Frame};
use crate::signal::Status;

use super::{designed, native, page_builder, Asset, Backend, UiEvent};
use super::terminal_geometry::Placement;
use super::appearance::Appearance;

static PAGE: OnceLock<String> = OnceLock::new();
const CONFIG_LIMIT: usize = 128 * 1024;
const IPC_LIMIT: usize = 16 * 1024 * 1024;

fn asset(path: &str) -> Option<Asset> {
    Some(match path {
        "/terminal.js" => ("text/javascript", include_bytes!("terminal.js")),
        "/shell-bridge.js" => ("text/javascript", include_bytes!("shell-bridge.js")),
        "/shell-chrome.js" => ("text/javascript", include_bytes!("shell-chrome.js")),
        "/shell-settings.js" => ("text/javascript", include_bytes!("shell-settings.js")),
        "/js/ui/terminal/shell/card.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/card.js")),
        "/js/ui/terminal/shell/drag.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/drag.js")),
        "/js/ui/terminal/shell/gutters.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/gutters.js")),
        "/js/ui/terminal/shell/layout.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/layout.js")),
        "/js/ui/terminal/shell/pane.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/pane.js")),
        "/js/ui/terminal/shell/pane-layout.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/pane-layout.js")),
        "/js/ui/terminal/shell/settings.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/settings.js")),
        "/js/ui/terminal/shell/settings-view.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/settings-view.js")),
        "/js/ui/terminal/shell/sidebar.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/sidebar.js")),
        "/js/ui/terminal/shell/tab-drag.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/tab-drag.js")),
        "/js/ui/terminal/shell/tab-preview.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/tab-preview.js")),
        "/js/ui/terminal/shell/tabs.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/tabs.js")),
        "/js/ui/terminal/shell/title.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/title.js")),
        "/js/ui/terminal/shell/view.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/view.js")),
        "/js/ui/terminal/shell/workspace.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/workspace.js")),
        "/js/ui/terminal/shell/zoom.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/shell/zoom.js")),
        "/shell.css" => ("text/css", include_bytes!("../../../web/static/shell.css")),
        "/js/ui/terminal/shell/terminal-icons/claude-code.svg" => ("image/svg+xml", include_bytes!("../../../web/static/js/ui/terminal/shell/terminal-icons/claude-code.svg")),
        "/js/ui/terminal/shell/terminal-icons/codex.svg" => ("image/svg+xml", include_bytes!("../../../web/static/js/ui/terminal/shell/terminal-icons/codex.svg")),
        "/js/ui/terminal/shell/terminal-icons/terminal.svg" => ("image/svg+xml", include_bytes!("../../../web/static/js/ui/terminal/shell/terminal-icons/terminal.svg")),
        "/vendor/xterm.css" => ("text/css", include_bytes!("../../../web/static/vendor/xterm.css")),
        "/vendor/xterm.mjs" => ("text/javascript", include_bytes!("../../../web/static/vendor/xterm.mjs")),
        "/vendor/addon-search.mjs" => ("text/javascript", include_bytes!("../../../web/static/vendor/addon-search.mjs")),
        "/vendor/addon-fit.mjs" => ("text/javascript", include_bytes!("../../../web/static/vendor/addon-fit.mjs")),
        "/vendor/addon-unicode11.mjs" => ("text/javascript", include_bytes!("../../../web/static/vendor/addon-unicode11.mjs")),
        "/js/proto.js" => ("text/javascript", include_bytes!("../../../web/static/js/proto.js")),
        "/js/ui/terminal/terminal-groups.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-groups.js")),
        "/js/ui/terminal/terminal-emulator.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-emulator.js")),
        "/js/ui/terminal/terminal-keys.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-keys.js")),
        "/js/ui/keyboard-layout.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/keyboard-layout.js")),
        "/js/ui/split-divider.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/split-divider.js")),
        "/js/ui/scroll-sideways.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/scroll-sideways.js")),
        "/js/ui/terminal/terminal-clipboard.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-clipboard.js")),
        "/js/ui/terminal/terminal-font.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-font.js")),
        "/js/ui/terminal/terminal-ime-anchor.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-ime-anchor.js")),
        "/js/ui/terminal/terminal-opening.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-opening.js")),
        "/js/ui/terminal/terminal-search.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-search.js")),
        "/js/ui/hold-menu.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/hold-menu.js")),
        "/js/ui/terminal/terminal-unicode.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-unicode.js")),
        "/js/ui/terminal/terminal-scrollback.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-scrollback.js")),
        "/js/ui/terminal/terminal-text-size.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-text-size.js")),
        "/js/session/credit.js" => ("text/javascript", include_bytes!("../../../web/static/js/session/credit.js")),
        "/js/ui/floating.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/floating.js")),
        "/js/ui/progress.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/progress.js")),
        "/js/session/terminal-channel.js" => ("text/javascript", include_bytes!("../../../web/static/js/session/terminal-channel.js")),
        "/js/ui/terminal/terminal-interaction.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-interaction.js")),
        "/js/ui/terminal/terminal-path.js" => ("text/javascript", include_bytes!("../../../web/static/js/ui/terminal/terminal-path.js")),
        "/fonts/MapleMonoNL-Regular.ttf.woff2" => ("font/woff2", include_bytes!("../../../web/static/fonts/MapleMonoNL-Regular.ttf.woff2")),
        "/fonts/MapleMonoNL-Bold.ttf.woff2" => ("font/woff2", include_bytes!("../../../web/static/fonts/MapleMonoNL-Bold.ttf.woff2")),
        "/fonts/MapleMonoNL-Italic.ttf.woff2" => ("font/woff2", include_bytes!("../../../web/static/fonts/MapleMonoNL-Italic.ttf.woff2")),
        "/fonts/MapleMonoNL-BoldItalic.ttf.woff2" => ("font/woff2", include_bytes!("../../../web/static/fonts/MapleMonoNL-BoldItalic.ttf.woff2")),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::{asset, super::page_asset};

    #[test]
    fn terminal_assets_serve_the_shared_fonts_and_loader() {
        for (style, size) in [("Regular", 66676), ("Bold", 69560), ("Italic", 75408), ("BoldItalic", 77876)] {
            let path = format!("/fonts/MapleMonoNL-{style}.ttf.woff2");
            let response = page_asset("", Some(asset), &path);
            assert_eq!(response.status(), 200, "{path}");
            assert_eq!(response.headers()["Content-Type"], "font/woff2", "{path}");
            assert!(response.body().starts_with(b"wOF2"), "{path}");
            assert_eq!(response.body().len(), size, "{path}");
        }
        assert_eq!(page_asset("", Some(asset), "/js/ui/terminal/terminal-font.js").headers()["Content-Type"],
            "text/javascript; charset=utf-8");
    }

    /// Every module the window imports, followed from terminal.js, is served: a missing one
    /// stops the whole window script.
    #[test]
    fn terminal_assets_serve_every_imported_module() {
        let mut pending = vec!["/terminal.js".to_owned()];
        let mut seen = std::collections::BTreeSet::new();
        while let Some(path) = pending.pop() {
            if !seen.insert(path.clone()) { continue; }
            let response = page_asset("", Some(asset), &path);
            assert_eq!(response.status(), 200, "{path} is imported but not served");
            assert_eq!(response.headers()["Content-Type"], "text/javascript; charset=utf-8", "{path}");
            let source = std::str::from_utf8(response.body()).unwrap();
            let directory = &path[..path.rfind('/').unwrap()];
            for quote in ["'", "\""] {
                for part in source.split(&format!(" from {quote}")).skip(1) {
                    let target = &part[..part.find(quote).unwrap()];
                    if !target.starts_with('.') { continue; }
                    // Like a browser: `..` stops at the root.
                    let mut segments: Vec<&str> = directory.split('/').filter(|segment| !segment.is_empty()).collect();
                    for segment in target.split('/') {
                        match segment {
                            "." => {}
                            ".." => { segments.pop(); }
                            segment => segments.push(segment),
                        }
                    }
                    pending.push(format!("/{}", segments.join("/")));
                }
            }
        }
        assert!(seen.contains("/js/ui/terminal/shell/workspace.js") && seen.contains("/js/ui/terminal/terminal-path.js"));
        assert_eq!(page_asset("", Some(asset), "/shell.css").headers()["Content-Type"], "text/css; charset=utf-8");
        for icon in ["claude-code", "codex", "terminal"] {
            let path = format!("/js/ui/terminal/shell/terminal-icons/{icon}.svg");
            assert_eq!(page_asset("", Some(asset), &path).headers()["Content-Type"], "image/svg+xml", "{path}");
        }
    }
}

pub enum Event {
    Ipc(String),
    #[cfg(windows)]
    MaximizeHover(bool),
    // Acknowledgement bounds the queued UI work even when the window is busy.
    Output(u64, Frame, mpsc::SyncSender<()>),
    ControlReply(u64, Option<String>),
    End(u64),
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "kebab-case")]
enum Request {
    Ready {
        #[cfg(target_os = "macos")]
        bar_height: f64,
    },
    Save { state: serde_json::Value },
    Appearance { mode: Appearance },
    #[cfg(target_os = "macos")]
    FrameTheme { dark: bool },
    Copy { text: String },
    Paste { id: u64 },
    OpenUrl { url: String },
    Drag,
    #[cfg(windows)]
    Resize { direction: ResizeDirection },
    #[cfg(windows)]
    Regions { maximize: [f64; 4], drag: [[f64; 4]; 2], viewport: f64 },
    ToggleMaximize,
    Minimize,
    Close,
    Connect { id: u64 },
    Control { id: u64, request: wire::control::Control },
    Disconnect { id: u64 },
    Send { id: u64, binary: bool, data: String },
}

#[cfg(windows)]
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum ResizeDirection {
    North, East, South, West, NorthEast, NorthWest, SouthEast, SouthWest,
}

#[cfg(windows)]
impl From<ResizeDirection> for tao::window::ResizeDirection {
    fn from(direction: ResizeDirection) -> Self {
        match direction {
            ResizeDirection::North => Self::North,
            ResizeDirection::East => Self::East,
            ResizeDirection::South => Self::South,
            ResizeDirection::West => Self::West,
            ResizeDirection::NorthEast => Self::NorthEast,
            ResizeDirection::NorthWest => Self::NorthWest,
            ResizeDirection::SouthEast => Self::SouthEast,
            ResizeDirection::SouthWest => Self::SouthWest,
        }
    }
}

pub(super) struct TerminalWindow {
    #[cfg(windows)]
    chrome: native::ShellChrome,
    view: WebView,
    placement: Placement,
    pub window: Window,
    pub generation: u64,
    proxy: EventLoopProxy<UiEvent>,
    ready: bool,
    streams: BTreeMap<u64, Arc<Connection>>,
}

impl TerminalWindow {
    const MIN_WIDTH: f64 = 640.0;

    pub fn new(target: &EventLoopWindowTarget<UiEvent>, ctx: &mut WebContext, proxy: EventLoopProxy<UiEvent>, generation: u64) -> Result<Self> {
        let builder = WindowBuilder::new()
            .with_title("Deskway Shell")
            .with_visible(false)
            .with_inner_size(LogicalSize::new(800.0, 500.0))
            .with_min_inner_size(LogicalSize::new(Self::MIN_WIDTH, 480.0));
        #[cfg(target_os = "macos")]
        let builder = native::panel_window(builder);
        #[cfg(windows)]
        let builder = {
            use tao::platform::windows::WindowBuilderExtWindows;
            use tao::window::Icon;
            let icon = |size| Icon::from_rgba(crate::icon::terminal_rgba(size), size, size).ok();
            builder.with_decorations(false).with_window_icon(icon(32)).with_taskbar_icon(icon(64))
        };
        let window = builder.build(target)?;
        #[cfg(target_os = "macos")]
        native::terminal_background(&window, window.theme() == tao::window::Theme::Dark);
        let ipc = proxy.clone();
        let builder = page_builder(ctx, "deskway-terminal", designed(&PAGE, include_str!("terminal.html")), Some(asset))
            .with_ipc_handler(move |message| {
                if message.body().len() <= IPC_LIMIT {
                    let _ = ipc.send_event(UiEvent::Terminal(generation, Event::Ipc(message.body().clone())));
                }
            });
        let view = builder.build(&window)?;
        #[cfg(windows)]
        let chrome = {
            let proxy = proxy.clone();
            native::ShellChrome::new(&window, move |hovered| {
                let _ = proxy.send_event(UiEvent::Terminal(generation, Event::MaximizeHover(hovered)));
            })?
        };
        let placement = Placement::restore(&window);
        Ok(Self {
            #[cfg(windows)]
            chrome,
            view, placement, window, generation, proxy, ready: false, streams: BTreeMap::new(),
        })
    }

    pub fn focus(&self) {
        #[cfg(target_os = "macos")]
        native::activate();
        self.window.set_minimized(false);
        self.window.set_visible(true);
        self.window.set_focus();
    }

    pub fn update(&mut self, status: Option<&Status>) {
        let terminals = status.and_then(|s| s.terminals.as_ref());
        if terminals.is_none() {
            self.disconnect_all();
        }
        if self.ready {
            let locked = status.is_some_and(|s| s.terminal_locked);
            let epoch = status.and_then(|status| status.terminal_epoch.as_ref());
            let groups = status.and_then(|status| status.terminal_groups.as_ref());
            self.script(&format!("setTerminalStatus({}, {locked}, {}, {})", json!(terminals), json!(epoch), json!(groups)));
        }
    }

    pub fn relabel(&self) {
        if self.ready {
            self.script(&format!("setLang({})", i18n::page_data()));
        }
    }

    pub(super) fn show_appearance(&self, mode: Appearance, saved: bool) {
        if self.ready {
            self.script(&format!("setHostAppearance({}, {saved})", json!(mode)));
        }
    }

    pub fn window_changed(&mut self) {
        self.placement.sample(&self.window);
        self.sync_window_chrome();
    }

    fn sync_window_chrome(&self) {
        #[cfg(windows)]
        if self.ready {
            self.chrome.refresh();
            self.script(&format!("setShellMaximized({})", self.window.is_maximized()));
        }
    }

    pub fn screens_changed(&mut self) { self.placement.screens_changed(&self.window); }

    pub fn placement_deadline(&self) -> Option<Instant> { self.placement.deadline() }

    pub fn save_placement_if_due(&mut self, now: Instant) {
        if self.placement.deadline().is_some_and(|deadline| deadline <= now) {
            self.placement.flush();
        }
    }

    fn script(&self, script: &str) {
        let _ = self.view.evaluate_script(script);
    }

    fn disconnect(&mut self, id: u64) {
        if let Some(stream) = self.streams.remove(&id) {
            stream.cancel();
        }
    }

    fn disconnect_all(&mut self) {
        for (_, stream) in std::mem::take(&mut self.streams) {
            stream.cancel();
        }
    }

    fn connect(&mut self, id: u64, backend: &impl Backend) {
        if self.streams.contains_key(&id) { return; }
        match backend.terminal() {
            Ok(connection) => {
                let connection = Arc::new(connection);
                let reader = connection.clone();
                let proxy = self.proxy.clone();
                let generation = self.generation;
                let thread = std::thread::Builder::new().spawn(move || {
                    while let Some(frame) = reader.receive() {
                        let (ack, consumed) = mpsc::sync_channel(1);
                        if proxy.send_event(UiEvent::Terminal(generation, Event::Output(id, frame, ack))).is_err()
                            || consumed.recv().is_err() {
                            reader.cancel();
                            return;
                        }
                    }
                    let _ = proxy.send_event(UiEvent::Terminal(generation, Event::End(id)));
                });
                match thread {
                    Ok(_) => {
                        self.streams.insert(id, connection);
                        self.script(&format!("terminalConnected({id})"));
                    }
                    Err(error) => {
                        connection.cancel();
                        eprintln!("start terminal window reader: {error}");
                        self.script(&format!("terminalEnded({id})"));
                    }
                }
            }
            Err(e) => {
                eprintln!("{}: {e:#}", i18n::t("terminal.open_failed"));
                #[cfg(windows)]
                if crate::service::ipc::pipe_busy(&e) {
                    self.script(&format!("terminalEnded({id}, 'busy')"));
                    return;
                }
                self.script(&format!("terminalEnded({id})"));
            }
        }
    }

    pub(super) fn event(&mut self, event: Event, status: Option<&Status>, backend: &impl Backend, appearance: Appearance) -> Option<Appearance> {
        match event {
            Event::Ipc(text) => {
                let Ok(message) = serde_json::from_str(&text) else { return None };
                match message {
                    Request::Ready { #[cfg(target_os = "macos")] bar_height } => {
                        self.disconnect_all();
                        self.ready = true;
                        self.relabel();
                        let state = crate::config::dir().ok()
                            .and_then(|dir| crate::config::read_json::<serde_json::Value>(&dir.join("terminal-window.json"), CONFIG_LIMIT));
                        #[cfg(target_os = "macos")]
                        let inset = {
                            native::center_traffic_lights(&self.window, &self.view, bar_height / 2.0);
                            native::traffic_light_inset(&self.window)
                        };
                        #[cfg(windows)]
                        let inset = 0.0;
                        let home = std::env::home_dir().map(|path| path.to_string_lossy().into_owned());
                        self.script(&format!("initShell({})", json!({
                            "mac": cfg!(target_os = "macos"), "fonts": native::terminal_fonts(), "saved": state, "inset": inset,
                            "home": home, "minWidth": Self::MIN_WIDTH, "appearance": appearance,
                        })));
                        self.sync_window_chrome();
                        self.update(status);
                    }
                    Request::Connect { id } if self.ready && status.is_some_and(|s| s.terminals.is_some()) => {
                        self.connect(id, backend);
                    }
                    Request::Connect { id } => self.script(&format!("terminalEnded({id})")),
                    Request::Control { id, request } if self.ready => {
                        if !status.is_some_and(|s| s.terminals.is_some()) || !backend.terminal_control(self.generation, id, request) {
                            self.script(&format!("terminalControlReply({id}, null)"));
                        }
                    }
                    Request::Disconnect { id } => self.disconnect(id),
                    Request::Save { state } if self.ready && text.len() <= CONFIG_LIMIT && state["version"] == 1 => {
                        let result = crate::config::dir().and_then(|dir| {
                            crate::config::write_private(&dir.join("terminal-window.json"), &serde_json::to_vec(&state)?)
                        });
                        if let Err(error) = result { eprintln!("terminal preferences: {error:#}"); }
                    }
                    Request::Appearance { mode } if self.ready => return Some(mode),
                    #[cfg(target_os = "macos")]
                    Request::FrameTheme { dark } if self.ready => native::terminal_background(&self.window, dark),
                    #[cfg(windows)]
                    Request::Regions { maximize, drag, viewport } if self.ready => {
                        self.chrome.set_regions(native::ShellHitRegions { maximize, drag, viewport });
                    }
                    Request::Copy { text } if self.ready && !text.is_empty() => {
                        crate::platform::set_clipboard_text(&text);
                    }
                    Request::Paste { id } if self.streams.contains_key(&id) => {
                        if let Some(text) = crate::platform::clipboard_text() {
                            self.script(&format!("terminalPaste({id}, {})", json!(text)));
                        }
                    }
                    Request::OpenUrl { url } if self.ready => {
                        if let Some(url) = crate::workspace::terminal_url(&url) {
                            if let Err(error) = native::open_browser(url.as_str()) {
                                eprintln!("terminal link: {error:#}");
                            }
                        }
                    }
                    Request::Drag => { let _ = self.window.drag_window(); }
                    #[cfg(windows)]
                    Request::Resize { direction } if !self.window.is_maximized() => {
                        let _ = self.window.drag_resize_window(direction.into());
                    }
                    Request::ToggleMaximize => {
                        self.placement.sample(&self.window);
                        self.window.set_maximized(!self.window.is_maximized());
                        self.window_changed();
                    }
                    Request::Minimize => self.window.set_minimized(true),
                    Request::Close => {
                        let _ = self.proxy.send_event(UiEvent::TerminalClose(self.generation));
                    }
                    Request::Send { id, binary, data } if self.streams.contains_key(&id) => {
                        let result = if binary { STANDARD.decode(data).ok() } else { Some(data.into_bytes()) };
                        let stream = &self.streams[&id];
                        if result.is_none_or(|bytes| stream.send(Frame { binary, bytes }).is_err()) {
                            self.disconnect(id);
                            self.script(&format!("terminalEnded({id})"));
                        }
                    }
                    _ => {}
                }
            }
            #[cfg(windows)]
            Event::MaximizeHover(on) if self.ready => self.script(&format!("setShellMaximizeHover({on})")),
            Event::Output(id, frame, ack) => {
                if self.streams.contains_key(&id) {
                    let data = if frame.binary { STANDARD.encode(frame.bytes) }
                        else { String::from_utf8_lossy(&frame.bytes).into_owned() };
                    self.script(&format!("terminalMessage({id}, {}, {})", frame.binary, json!(data)));
                }
                let _ = ack.send(());
            }
            Event::ControlReply(id, reply) if self.ready => {
                self.script(&format!("terminalControlReply({id}, {})", json!(reply)));
            }
            Event::End(id) if self.streams.contains_key(&id) => {
                self.disconnect(id);
                self.script(&format!("terminalEnded({id})"));
            }
            _ => {}
        }
        None
    }
}

impl Drop for TerminalWindow {
    fn drop(&mut self) {
        self.placement.sample(&self.window);
        self.placement.flush();
        self.disconnect_all();
    }
}
