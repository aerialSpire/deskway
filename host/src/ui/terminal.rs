//! The local terminal window. Each stream has its own renderer and connection.

use std::collections::BTreeMap;
use std::sync::{mpsc, Arc, OnceLock};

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

static PAGE: OnceLock<String> = OnceLock::new();
const CONFIG_LIMIT: usize = 128 * 1024;
const IPC_LIMIT: usize = 16 * 1024 * 1024;

fn asset(path: &str) -> Option<Asset> {
    Some(match path {
        "/terminal.js" => ("text/javascript", include_bytes!("terminal.js")),
        "/terminal-layout.js" => ("text/javascript", include_bytes!("terminal-layout.js")),
        "/terminal-settings.js" => ("text/javascript", include_bytes!("terminal-settings.js")),
        "/vendor/xterm.css" => ("text/css", include_bytes!("../../../web/static/vendor/xterm.css")),
        "/vendor/xterm.mjs" => ("text/javascript", include_bytes!("../../../web/static/vendor/xterm.mjs")),
        "/vendor/addon-search.mjs" => ("text/javascript", include_bytes!("../../../web/static/vendor/addon-search.mjs")),
        "/vendor/addon-fit.mjs" => ("text/javascript", include_bytes!("../../../web/static/vendor/addon-fit.mjs")),
        "/js/proto.js" => ("text/javascript", include_bytes!("../../../web/static/js/proto.js")),
        "/js/terminal-font.js" => ("text/javascript", include_bytes!("../../../web/static/js/terminal-font.js")),
        "/js/terminal-search.js" => ("text/javascript", include_bytes!("../../../web/static/js/terminal-search.js")),
        "/web/static/js/terminal-scrollback.js" => ("text/javascript", include_bytes!("../../../web/static/js/terminal-scrollback.js")),
        "/web/static/js/terminal-text-size.js" => ("text/javascript", include_bytes!("../../../web/static/js/terminal-text-size.js")),
        "/js/session/credit.js" => ("text/javascript", include_bytes!("../../../web/static/js/session/credit.js")),
        "/js/session/terminal-channel.js" => ("text/javascript", include_bytes!("../../../web/static/js/session/terminal-channel.js")),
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
        assert_eq!(page_asset("", Some(asset), "/js/terminal-font.js").headers()["Content-Type"],
            "text/javascript; charset=utf-8");
    }
}

pub enum Event {
    Ipc(String),
    #[cfg(windows)]
    MaximizeHover(bool),
    // Acknowledgement bounds the queued UI work even when the window is busy.
    Output(u64, Frame, mpsc::SyncSender<()>),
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
    Copy { text: String },
    Paste { id: u64 },
    Drag,
    #[cfg(windows)]
    Resize { direction: ResizeDirection },
    #[cfg(windows)]
    Regions { maximize: [f64; 4], drag: [[f64; 4]; 2] },
    ToggleMaximize,
    Minimize,
    Close,
    Connect { id: u64 },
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
    #[cfg(windows)]
    _maximize_hover: maximize_hover::MaximizeHover,
    view: WebView,
    pub window: Window,
    pub generation: u64,
    proxy: EventLoopProxy<UiEvent>,
    ready: bool,
    streams: BTreeMap<u64, Arc<Connection>>,
}

impl TerminalWindow {
    pub fn new(target: &EventLoopWindowTarget<UiEvent>, ctx: &mut WebContext, proxy: EventLoopProxy<UiEvent>, generation: u64) -> Result<Self> {
        let builder = native::panel_window(WindowBuilder::new())
            .with_title("Deskway Shell")
            .with_visible(false)
            .with_inner_size(LogicalSize::new(800.0, 500.0))
            .with_min_inner_size(LogicalSize::new(640.0, 480.0));
        #[cfg(target_os = "macos")]
        let builder = {
            use tao::platform::macos::WindowBuilderExtMacOS;
            builder.with_fullsize_content_view(true).with_titlebar_transparent(true).with_title_hidden(true)
        };
        let window = builder.build(target)?;
        #[cfg(windows)]
        let chrome = native::ShellChrome::new(&window)?;
        #[cfg(windows)]
        let maximize_hover = maximize_hover::MaximizeHover::new(&window, proxy.clone(), generation)?;
        let ipc = proxy.clone();
        let builder = page_builder(ctx, "deskway-terminal", designed(&PAGE, include_str!("terminal.html")), Some(asset))
            .with_ipc_handler(move |message| {
                if message.body().len() <= IPC_LIMIT {
                    let _ = ipc.send_event(UiEvent::Terminal(generation, Event::Ipc(message.body().clone())));
                }
            });
        let view = builder.build(&window)?;
        Ok(Self {
            #[cfg(windows)]
            chrome,
            #[cfg(windows)]
            _maximize_hover: maximize_hover,
            view, window, generation, proxy, ready: false, streams: BTreeMap::new(),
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
            self.script(&format!("setTerminalStatus({}, {locked}, {})", json!(terminals), json!(epoch)));
        }
    }

    pub fn relabel(&self) {
        if self.ready {
            self.script(&format!("setLang({})", i18n::page_data()));
        }
    }

    #[cfg(windows)]
    pub fn window_changed(&self) {
        if self.ready {
            self.script(&format!("setShellMaximized({})", self.window.is_maximized()));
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
                self.streams.insert(id, connection.clone());
                let proxy = self.proxy.clone();
                let generation = self.generation;
                std::thread::spawn(move || {
                    while let Some(frame) = connection.receive() {
                        let (ack, consumed) = mpsc::sync_channel(1);
                        if proxy.send_event(UiEvent::Terminal(generation, Event::Output(id, frame, ack))).is_err()
                            || consumed.recv().is_err() {
                            connection.cancel();
                            return;
                        }
                    }
                    let _ = proxy.send_event(UiEvent::Terminal(generation, Event::End(id)));
                });
                self.script(&format!("terminalConnected({id})"));
            }
            Err(e) => {
                eprintln!("{}: {e:#}", i18n::t("terminal.open_failed"));
                self.script(&format!("terminalEnded({id})"));
            }
        }
    }

    pub fn event(&mut self, event: Event, status: Option<&Status>, backend: &impl Backend) {
        match event {
            Event::Ipc(text) => {
                let Ok(message) = serde_json::from_str(&text) else { return };
                match message {
                    Request::Ready { #[cfg(target_os = "macos")] bar_height } => {
                        self.disconnect_all();
                        self.ready = true;
                        self.relabel();
                        let state = crate::config::dir().ok()
                            .and_then(|dir| std::fs::read(dir.join("terminal-window.json")).ok())
                            .filter(|bytes| bytes.len() <= CONFIG_LIMIT)
                            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
                        #[cfg(target_os = "macos")]
                        let inset = {
                            native::center_terminal_traffic_lights(&self.window, &self.view, bar_height);
                            native::terminal_traffic_inset(&self.window)
                        };
                        #[cfg(windows)]
                        let inset = 0.0;
                        self.script(&format!("initShell({}, {}, {}, {inset})", cfg!(target_os = "macos"), json!(native::terminal_fonts()), json!(state)));
                        #[cfg(windows)]
                        self.window_changed();
                        self.update(status);
                    }
                    Request::Connect { id } if self.ready && status.is_some_and(|s| s.terminals.is_some()) => {
                        self.connect(id, backend);
                    }
                    Request::Connect { id } => self.script(&format!("terminalEnded({id})")),
                    Request::Disconnect { id } => self.disconnect(id),
                    Request::Save { state } if self.ready && text.len() <= CONFIG_LIMIT && state["version"] == 1 => {
                        let result = crate::config::dir().and_then(|dir| {
                            crate::config::write_private(&dir.join("terminal-window.json"), &serde_json::to_vec(&state)?)
                        });
                        if let Err(error) = result { eprintln!("terminal preferences: {error:#}"); }
                    }
                    #[cfg(windows)]
                    Request::Regions { maximize, drag } => self.chrome.set_regions(native::ShellHitRegions { maximize, drag }),
                    Request::Copy { text } if self.ready && !text.is_empty() => {
                        crate::platform::set_clipboard_text(&text);
                    }
                    Request::Paste { id } if self.streams.contains_key(&id) => {
                        if let Some(text) = crate::platform::clipboard_text() {
                            self.script(&format!("terminalPaste({id}, {})", json!(text)));
                        }
                    }
                    Request::Drag => { let _ = self.window.drag_window(); }
                    #[cfg(windows)]
                    Request::Resize { direction } if !self.window.is_maximized() => {
                        let _ = self.window.drag_resize_window(direction.into());
                    }
                    Request::ToggleMaximize => {
                        self.window.set_maximized(!self.window.is_maximized());
                        #[cfg(windows)]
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
            Event::End(id) if self.streams.contains_key(&id) => {
                self.disconnect(id);
                self.script(&format!("terminalEnded({id})"));
            }
            _ => {}
        }
    }
}

impl Drop for TerminalWindow {
    fn drop(&mut self) {
        self.disconnect_all();
    }
}

#[cfg(windows)]
mod maximize_hover {
    use std::cell::Cell;

    use tao::platform::windows::WindowExtWindows;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT};
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{HTMAXBUTTON, WM_NCMOUSELEAVE, WM_NCMOUSEMOVE};

    use super::{Event, EventLoopProxy, Result, UiEvent, Window};

    pub(super) struct MaximizeHover {
        window: HWND,
        state: Box<HoverState>,
    }

    struct HoverState {
        proxy: EventLoopProxy<UiEvent>,
        generation: u64,
        hovered: Cell<bool>,
    }

    impl MaximizeHover {
        pub(super) fn new(window: &Window, proxy: EventLoopProxy<UiEvent>, generation: u64) -> Result<Self> {
            let window = HWND(window.hwnd() as _);
            let state = Box::new(HoverState { proxy, generation, hovered: Cell::new(false) });
            let address = (&*state as *const HoverState) as usize;
            anyhow::ensure!(unsafe { SetWindowSubclass(window, Some(caption_hover), address, address) }.as_bool(), "terminal maximize hover subclass");
            Ok(Self { window, state })
        }
    }

    impl Drop for MaximizeHover {
        fn drop(&mut self) {
            let address = (&*self.state as *const HoverState) as usize;
            unsafe { let _ = RemoveWindowSubclass(self.window, Some(caption_hover), address); }
        }
    }

    // Windows owns the non-client button. Mirror its hover into the shared WebView button.
    unsafe extern "system" fn caption_hover(window: HWND, message: u32, w: WPARAM, l: LPARAM, _: usize, data: usize) -> LRESULT {
        let hovered = match message {
            WM_NCMOUSEMOVE => w.0 == HTMAXBUTTON as usize,
            WM_NCMOUSELEAVE => false,
            _ => return DefSubclassProc(window, message, w, l),
        };
        let state = &*(data as *const HoverState);
        if state.hovered.replace(hovered) != hovered {
            if hovered {
                let mut track = TRACKMOUSEEVENT { cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE | TME_NONCLIENT, hwndTrack: window, dwHoverTime: 0 };
                let _ = TrackMouseEvent(&mut track);
            }
            let _ = state.proxy.send_event(UiEvent::Terminal(state.generation, Event::MaximizeHover(hovered)));
        }
        DefSubclassProc(window, message, w, l)
    }
}
