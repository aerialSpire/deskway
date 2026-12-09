//! Native input for Deskway Shell's custom Windows title bar.

use std::cell::Cell;
use std::mem::size_of;

use anyhow::Result;
use tao::platform::windows::WindowExtWindows;
use tao::window::Window;
use windows::core::w;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{PtInRect, ScreenToClient, ValidateRect};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetCapture, ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TME_NONCLIENT,
    TRACKMOUSEEVENT,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::*;

use super::ui::app_window_frame;

#[derive(Clone, Copy, Default)]
pub struct ShellHitRegions {
    pub maximize: [f64; 4],
    pub drag: [[f64; 4]; 2],
    pub viewport: f64,
}

pub struct ShellChrome {
    state: Box<ShellRegions>,
}

struct ShellRegions {
    window: HWND,
    button: HWND,
    hand: Option<HCURSOR>,
    thread: u32,
    regions: Cell<ShellHitRegions>,
    button_rect: Cell<Option<RECT>>,
    hovered: Cell<bool>,
    on_maximize_hover: Box<dyn Fn(bool)>,
}

impl ShellChrome {
    pub fn new(window: &Window, on_maximize_hover: impl Fn(bool) + 'static) -> Result<Self> {
        let hwnd = HWND(window.hwnd() as _);
        // The WebView2 renderer may belong to another process. A paint-free sibling above it
        // receives non-client input on the same thread as the frameless terminal window.
        let button = unsafe {
            CreateWindowExW(
                Default::default(),
                w!("STATIC"),
                w!(""),
                WS_CHILD | WS_CLIPSIBLINGS,
                0,
                0,
                0,
                0,
                Some(hwnd),
                None,
                None,
                None,
            )?
        };
        let chrome = Self {
            state: Box::new(ShellRegions {
                window: hwnd,
                button,
                hand: unsafe { LoadCursorW(None, IDC_HAND).ok() },
                thread: unsafe { GetWindowThreadProcessId(hwnd, None) },
                regions: Cell::default(),
                button_rect: Cell::default(),
                hovered: Cell::default(),
                on_maximize_hover: Box::new(on_maximize_hover),
            }),
        };
        let address = chrome.state.address();
        anyhow::ensure!(
            unsafe { SetWindowSubclass(button, Some(maximize_button), address, address) }.as_bool(),
            "terminal maximize button subclass"
        );
        anyhow::ensure!(
            unsafe { SetWindowSubclass(hwnd, Some(shell_drag), address, address) }.as_bool(),
            "terminal frame subclass"
        );
        app_window_frame(window);
        Ok(chrome)
    }

    pub fn set_regions(&self, regions: ShellHitRegions) {
        self.state.regions.set(regions);
        self.refresh();
        unsafe {
            let _ = EnumChildWindows(
                Some(self.state.window),
                Some(install_drag),
                LPARAM(self.state.address() as isize),
            );
        }
    }

    pub fn refresh(&self) {
        let mut client = RECT::default();
        if unsafe { GetClientRect(self.state.window, &mut client) }.is_err() {
            return;
        }
        let regions = self.state.regions.get();
        let rect = caption_rect(
            regions.maximize,
            regions.viewport,
            client.right,
            self.state.scale(),
        );
        if rect == self.state.button_rect.get() {
            return;
        }
        let button = self.state.button;
        self.state.set_hovered(false);
        unsafe {
            if GetCapture() == button {
                let _ = ReleaseCapture();
            }
            let rect_updated = if let Some(rect) = rect {
                SetWindowPos(
                    button,
                    Some(HWND_TOP),
                    rect.left,
                    rect.top,
                    rect.right - rect.left,
                    rect.bottom - rect.top,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                )
                .is_ok()
            } else {
                let _ = ShowWindow(button, SW_HIDE);
                true
            };
            if rect_updated {
                self.state.button_rect.set(rect);
            }
        }
    }
}

impl Drop for ShellChrome {
    fn drop(&mut self) {
        let address = self.state.address();
        unsafe {
            let _ = RemoveWindowSubclass(self.state.button, Some(maximize_button), address);
            let _ = DestroyWindow(self.state.button);
            let _ = EnumChildWindows(
                Some(self.state.window),
                Some(remove_drag),
                LPARAM(address as isize),
            );
            let _ = RemoveWindowSubclass(self.state.window, Some(shell_drag), address);
        }
    }
}

impl ShellRegions {
    fn address(&self) -> usize {
        self as *const Self as usize
    }

    fn scale(&self) -> f64 {
        let dpi = unsafe { GetDpiForWindow(self.window) };
        if dpi == 0 {
            1.0
        } else {
            f64::from(dpi) / 96.0
        }
    }

    fn set_hovered(&self, on: bool) {
        if self.hovered.replace(on) != on {
            (self.on_maximize_hover)(on);
        }
    }
}

fn caption_rect(
    [x, y, width, height]: [f64; 4],
    viewport: f64,
    client_width: i32,
    scale: f64,
) -> Option<RECT> {
    if ![x, y, width, height, viewport]
        .into_iter()
        .all(f64::is_finite)
        || x < 0.0
        || y < 0.0
        || width <= 0.0
        || height <= 0.0
        || x + width > viewport
    {
        return None;
    }
    // Pin the right inset during a native resize, before the new DOM geometry reaches IPC.
    let left = client_width.saturating_sub(((viewport - x) * scale).round() as i32);
    let right = client_width.saturating_sub(((viewport - x - width) * scale).round() as i32);
    (left >= 0 && left < right).then(|| RECT {
        left,
        right,
        top: (y * scale).round() as i32,
        bottom: ((y + height) * scale).round() as i32,
    })
}

fn message_point(l: LPARAM) -> POINT {
    POINT {
        x: l.0 as i16 as i32,
        y: (l.0 >> 16) as i16 as i32,
    }
}

unsafe fn contains_pointer(window: HWND, position: LPARAM) -> bool {
    let mut bounds = RECT::default();
    GetClientRect(window, &mut bounds).is_ok()
        && PtInRect(&bounds, message_point(position)).as_bool()
}

unsafe extern "system" fn maximize_button(
    window: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    address: usize,
) -> LRESULT {
    let state = &*(address as *const ShellRegions);
    match message {
        WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
        WM_SETCURSOR if u32::from(l.0 as u16) == HTMAXBUTTON => {
            if let Some(cursor) = state.hand {
                SetCursor(Some(cursor));
                return LRESULT(1);
            }
        }
        WM_ERASEBKGND => return LRESULT(1),
        WM_PAINT => {
            let _ = ValidateRect(Some(window), None);
            return LRESULT(0);
        }
        WM_NCMOUSEMOVE if !state.hovered.get() => {
            let mut track = TRACKMOUSEEVENT {
                cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                dwFlags: TME_LEAVE | TME_NONCLIENT,
                hwndTrack: window,
                dwHoverTime: 0,
            };
            let _ = TrackMouseEvent(&mut track);
            state.set_hovered(true);
        }
        WM_NCMOUSELEAVE => state.set_hovered(false),
        WM_NCLBUTTONDOWN => {
            // Capturing the press makes release arrive as a client mouse message. This lets a
            // user cancel by moving outside the button, just like the standard caption control.
            let _ = SetCapture(window);
            return LRESULT(0);
        }
        WM_MOUSEMOVE if GetCapture() == window => state.set_hovered(contains_pointer(window, l)),
        WM_LBUTTONUP if GetCapture() == window => {
            let inside = contains_pointer(window, l);
            let _ = ReleaseCapture();
            state.set_hovered(false);
            if inside {
                let command = if IsZoomed(state.window).as_bool() {
                    SC_RESTORE
                } else {
                    SC_MAXIMIZE
                };
                let _ = PostMessageW(
                    Some(state.window),
                    WM_SYSCOMMAND,
                    WPARAM(command as usize),
                    LPARAM(GetMessagePos() as isize),
                );
            }
            return LRESULT(0);
        }
        WM_CAPTURECHANGED => state.set_hovered(false),
        WM_CANCELMODE if GetCapture() == window => {
            let _ = ReleaseCapture();
            state.set_hovered(false);
        }
        _ => {}
    }
    DefSubclassProc(window, message, w, l)
}

unsafe extern "system" fn install_drag(window: HWND, data: LPARAM) -> windows::core::BOOL {
    let state = &*(data.0 as *const ShellRegions);
    if window != state.button && GetWindowThreadProcessId(window, None) == state.thread {
        let address = data.0 as usize;
        let _ = SetWindowSubclass(window, Some(shell_drag), address, address);
    }
    true.into()
}

unsafe extern "system" fn remove_drag(window: HWND, data: LPARAM) -> windows::core::BOOL {
    let state = &*(data.0 as *const ShellRegions);
    if GetWindowThreadProcessId(window, None) == state.thread {
        let _ = RemoveWindowSubclass(window, Some(shell_drag), data.0 as usize);
    }
    true.into()
}

unsafe extern "system" fn shell_drag(
    window: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    address: usize,
) -> LRESULT {
    if message == WM_NCHITTEST {
        let state = &*(address as *const ShellRegions);
        let mut point = message_point(l);
        if ScreenToClient(state.window, &mut point).as_bool() {
            let scale = state.scale();
            let x = f64::from(point.x) / scale;
            let y = f64::from(point.y) / scale;
            if state
                .regions
                .get()
                .drag
                .into_iter()
                .any(|[left, top, width, height]| {
                    x >= left && y >= top && x < left + width && y < top + height
                })
            {
                return LRESULT(if window == state.window {
                    HTCAPTION as isize
                } else {
                    HTTRANSPARENT as isize
                });
            }
        }
    }
    DefSubclassProc(window, message, w, l)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caption_is_aligned_to_the_live_window_edge_at_each_dpi() {
        let button = [716.0, 4.0, 32.0, 32.0];
        assert_eq!(
            caption_rect(button, 800.0, 800, 1.0),
            Some(RECT {
                left: 716,
                top: 4,
                right: 748,
                bottom: 36,
            })
        );
        assert_eq!(
            caption_rect(button, 800.0, 1500, 1.5),
            Some(RECT {
                left: 1374,
                top: 6,
                right: 1422,
                bottom: 54,
            })
        );
        assert_eq!(caption_rect([0.0; 4], 800.0, 1200, 1.5), None);
    }
}
