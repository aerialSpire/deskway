use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::{GetLastError, SetLastError, COLORREF, HWND, LPARAM, LRESULT, POINT, WIN32_ERROR, WPARAM};
use windows::Win32::Graphics::Gdi::{CreateDIBSection, CreateSolidBrush, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
use windows::Win32::UI::HiDpi::{GetDpiForSystem, GetDpiForWindow, GetSystemMetricsForDpi};
use windows::Win32::UI::WindowsAndMessaging::*;
use anyhow::Result;
use tao::dpi::{PhysicalPosition, PhysicalSize};
use tao::event::Event;
use tao::event_loop::{ControlFlow, EventLoop, EventLoopBuilder, EventLoopWindowTarget};
use tao::monitor::MonitorHandle;
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Window, WindowBuilder};
use tray_icon::menu::{ContextMenu, Menu};

use crate::display::DisplayInfo;
use crate::input::IndicatorPassthrough;

/// The catalog key for a page window that cannot be made: WebView2 may be missing.
pub const PANEL_ERROR: &str = "err.webview";
/// The tray shows the tile in its own colours.
pub const TRAY_TEMPLATE: bool = false;
/// A transfer note is part of the indicator strip.
pub const NOTE_WINDOW: bool = false;

fn tray_dpi() -> u32 {
    unsafe {
        let dpi = FindWindowW(w!("Shell_TrayWnd"), None).map_or(0, |taskbar| GetDpiForWindow(taskbar));
        if dpi == 0 { GetDpiForSystem() } else { dpi }
    }
}

pub fn tray_size() -> u32 {
    unsafe { GetSystemMetricsForDpi(SM_CXSMICON, tray_dpi()) as u32 }
}

// Windows adds its own row padding. The glyph box leaves clear space inside the bitmap.
const TRAY_MENU_BITMAP_SIZE: f32 = 18.0;
const TRAY_MENU_GLYPH_SIZE: f32 = 15.0;

/// Owns the DIBs attached to the native popup. Keep the menu alive until they are detached.
pub struct TrayMenuBitmaps {
    menu: Menu,
    positions: [u32; 3],
    bitmaps: [Option<MenuBitmap>; 3],
    dpi: u32,
}

impl TrayMenuBitmaps {
    pub fn new(menu: &Menu, positions: [u32; 3]) -> Result<Self> {
        let mut icons = Self { menu: menu.clone(), positions, bitmaps: Default::default(), dpi: 0 };
        icons.update()?;
        Ok(icons)
    }

    pub fn update(&mut self) -> Result<()> {
        let dpi = tray_dpi();
        if dpi == self.dpi {
            return Ok(());
        }
        self.dpi = 0; // A partially successful update must rebuild every row next time.
        let scale = dpi as f32 / 96.0;
        let size = (TRAY_MENU_BITMAP_SIZE * scale).round() as u32;
        let glyph_size = TRAY_MENU_GLYPH_SIZE * scale;
        let center = menu_text_center(size, dpi);
        let menu = HMENU(self.menu.hpopupmenu() as _);
        let glyphs = [TrayGlyph::Host, TrayGlyph::Terminal, TrayGlyph::Blank];
        for (index, glyph) in glyphs.into_iter().enumerate() {
            let pixels = crate::icon::draw(size, |x, y| {
                let x = 0.5 + (x - 0.5) * size as f32 / glyph_size;
                let y = 0.5 + (y * size as f32 - center) / glyph_size;
                glyph.pixel(x, y)
            });
            let bitmap = MenuBitmap::new(size, pixels)?;
            set_menu_bitmap(menu, self.positions[index], bitmap.0)?;
            // The old handle is no longer in use once SetMenuItemInfoW succeeds.
            self.bitmaps[index] = Some(bitmap);
        }
        self.dpi = dpi;
        Ok(())
    }
}

impl Drop for TrayMenuBitmaps {
    fn drop(&mut self) {
        let menu = HMENU(self.menu.hpopupmenu() as _);
        for (position, bitmap) in self.positions.into_iter().zip(&self.bitmaps) {
            if bitmap.is_some() {
                let _ = set_menu_bitmap(menu, position, HBITMAP::default());
            }
        }
    }
}

fn set_menu_bitmap(menu: HMENU, position: u32, bitmap: HBITMAP) -> Result<()> {
    let info = MENUITEMINFOW {
        cbSize: size_of::<MENUITEMINFOW>() as u32, fMask: MIIM_BITMAP, hbmpItem: bitmap,
        ..Default::default()
    };
    unsafe { SetMenuItemInfoW(menu, position, true, &info)?; }
    Ok(())
}

struct MenuBitmap(HBITMAP);

impl MenuBitmap {
    fn new(size: u32, mut pixels: Vec<u8>) -> Result<Self> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size as i32, biHeight: -(size as i32), biPlanes: 1, biBitCount: 32,
                biCompression: BI_RGB.0, ..Default::default()
            },
            ..Default::default()
        };
        for pixel in pixels.chunks_exact_mut(4) {
            let alpha = u16::from(pixel[3]);
            for channel in &mut pixel[..3] {
                *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
            }
            pixel.swap(0, 2);
        }
        let mut bits = std::ptr::null_mut();
        let bitmap = Self(unsafe { CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0)? });
        unsafe { std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits.cast(), pixels.len()); }
        Ok(bitmap)
    }
}

impl Drop for MenuBitmap {
    fn drop(&mut self) {
        let _ = unsafe { DeleteObject(self.0.into()) };
    }
}

enum TrayGlyph {
    Host,
    Terminal,
    Blank,
}

impl TrayGlyph {
    fn pixel(&self, x: f32, y: f32) -> Option<([f32; 3], f32)> {
        match self {
            Self::Host => crate::icon::tray_menu_mark(x, y),
            Self::Terminal => {
                let dy = (y - 0.5).abs();
                let chevron = dy <= 0.24 && (x - (0.46 - dy)).abs() <= 0.06;
                let underscore = (0.50..=0.80).contains(&x) && (0.66..=0.74).contains(&y);
                // Tao allows process dark mode. This neutral reads on both native backgrounds.
                (chevron || underscore).then_some(([128.0; 3], 1.0))
            }
            Self::Blank => None,
        }
    }
}

fn menu_text_center(size: u32, dpi: u32) -> f32 {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateFontIndirectW, DeleteDC, GetGlyphOutlineW, GetTextMetricsW,
        SelectObject, FIXED, GDI_ERROR, GGO_METRICS, GLYPHMETRICS, MAT2, TEXTMETRICW,
    };
    use windows::Win32::UI::HiDpi::SystemParametersInfoForDpi;

    let center = size as f32 / 2.0;
    let mut metrics = NONCLIENTMETRICSW { cbSize: size_of::<NONCLIENTMETRICSW>() as u32, ..Default::default() };
    unsafe {
        if SystemParametersInfoForDpi(SPI_GETNONCLIENTMETRICS.0, metrics.cbSize, Some((&raw mut metrics).cast()), 0, dpi).is_err() {
            return center;
        }
        let dc = CreateCompatibleDC(None);
        if dc.is_invalid() { return center; }
        let font = CreateFontIndirectW(&metrics.lfMenuFont);
        let old = SelectObject(dc, font.into());
        let mut text = TEXTMETRICW::default();
        let mut cap = GLYPHMETRICS::default();
        let one = FIXED { value: 1, fract: 0 };
        let identity = MAT2 { eM11: one, eM22: one, ..Default::default() };
        let mut offset = 0.0;
        if !old.is_invalid() && GetTextMetricsW(dc, &mut text).as_bool()
            && GetGlyphOutlineW(dc, u32::from(b'H'), GGO_METRICS, &mut cap, 0, None, &identity) != GDI_ERROR as u32
        {
            // The text cell straddles the row middle. Use the middle of its visible capitals.
            let baseline = text.tmAscent as f32 - text.tmHeight as f32 / 2.0;
            offset = baseline - cap.gmptGlyphOrigin.y as f32 + cap.gmBlackBoxY as f32 / 2.0;
        }
        let _ = DeleteDC(dc);
        let _ = DeleteObject(font.into());
        center + offset
    }
}

pub fn configure_event_loop<T: 'static>(_event_loop: &mut EventLoop<T>) {}

/// The app-window icon for its title, Alt+Tab and the taskbar.
pub fn panel_window(builder: WindowBuilder) -> WindowBuilder {
    let icon = |size: u32| tao::window::Icon::from_rgba(crate::icon::rgba(size, false), size, size).ok();
    builder.with_window_icon(icon(32)).with_taskbar_icon(icon(64))
}

/// Keep a DWM frame on windows that draw their own title bar.
pub fn app_window_frame(window: &Window) {
    use windows::Win32::Graphics::Dwm::{
        DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMNCRP_ENABLED,
        DWMWA_NCRENDERING_POLICY, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows::Win32::UI::Controls::MARGINS;

    let hwnd = HWND(window.hwnd() as _);
    let policy = DWMNCRP_ENABLED;
    let corners = DWMWCP_ROUND;
    // WM_NCCALCSIZE removes the standard frame. A one-pixel extension gives DWM
    // an edge to compose without changing the client rectangle or its hit regions.
    let margins = MARGINS { cyTopHeight: 1, ..Default::default() };
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd, DWMWA_NCRENDERING_POLICY, (&raw const policy).cast(), size_of_val(&policy) as u32,
        );
        let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
        // Windows 10 does not support the corner preference; the frame still applies.
        let _ = DwmSetWindowAttribute(
            hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const corners).cast(), size_of_val(&corners) as u32,
        );
    }
}

/// Never taller than the screen, leaving room for the taskbar; the panel's content scrolls
/// between its bars.
pub fn panel_height(primary: Option<MonitorHandle>) -> f64 {
    let height = 700.0f64;
    primary.map_or(height, |m| height.min(m.size().to_logical::<f64>(m.scale_factor()).height - 96.0).max(420.0))
}

pub fn show_panel(window: &Window) {
    window.set_visible(true);
    window.set_focus();
}

pub fn hide_panel(window: &Window, _terminal_open: bool) {
    window.set_visible(false);
}

/// Windows keeps the panel on the screens itself.
pub fn fit_panel(_window: &Window) {}

/// The panel's window: Windows moves it from the page's own `drag` message.
pub struct PanelWindow;

impl PanelWindow {
    pub fn new(window: &Window, _on_screen_change: impl Fn() + 'static) -> Result<Self> {
        app_window_frame(window);
        Ok(PanelWindow)
    }

    pub fn set_region(&self, _region: Option<[f64; 4]>) {}
}

const BORDER_COLOR: COLORREF = COLORREF(0x002A_61A8); // #A8612A as 0x00BBGGRR
const BORDER_WIDTH: i32 = 3;

unsafe extern "system" fn border_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    DefWindowProcW(hwnd, msg, w, l)
}

/// Keeps a window out of screen capture and duplication.
fn exclude_from_capture(hwnd: HWND) -> windows::core::Result<()> {
    unsafe { SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) }
}

fn exclude_indicator_window(hwnd: HWND) {
    if let Err(e) = exclude_from_capture(hwnd) {
        eprintln!("cannot exclude window from capture: {e}");
    }
}

/// Thin click-through windows along the four edges of the primary display.
pub struct Border {
    windows: Vec<HWND>,
}

impl Border {
    pub fn new() -> Result<Border> {
        unsafe {
            let instance = GetModuleHandleW(None)?;
            let class = w!("DeskwayBorder");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(border_proc),
                hInstance: instance.into(),
                lpszClassName: class,
                hbrBackground: CreateSolidBrush(BORDER_COLOR),
                ..Default::default()
            };
            RegisterClassW(&wc); // already registered is fine
            let (w, h) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
            let t = BORDER_WIDTH;
            let mut windows = Vec::new();
            for (x, y, cx, cy) in [(0, 0, w, t), (0, h - t, w, t), (0, 0, t, h), (w - t, 0, t, h)] {
                let hwnd = CreateWindowExW(
                    WS_EX_TOPMOST | OVERLAY_STYLE | PASSTHROUGH_STYLE,
                    class,
                    &HSTRING::new(),
                    WS_POPUP,
                    x,
                    y,
                    cx,
                    cy,
                    None,
                    None,
                    Some(instance.into()),
                    None,
                )?;
                SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA)?;
                exclude_indicator_window(hwnd);
                windows.push(hwnd);
            }
            Ok(Border { windows })
        }
    }

    /// Moves the border to the edges of a display, in virtual desktop pixels.
    pub fn place(&self, d: &DisplayInfo) {
        let t = BORDER_WIDTH;
        let (x, y, w, h) = (d.x, d.y, d.w, d.h);
        let rects = [(x, y, w, t), (x, y + h - t, w, t), (x, y, t, h), (x + w - t, y, t, h)];
        for (hwnd, (x, y, cx, cy)) in self.windows.iter().zip(rects) {
            unsafe {
                let _ = SetWindowPos(*hwnd, Some(HWND_TOPMOST), x, y, cx, cy, SWP_NOACTIVATE);
            }
        }
    }

    /// Windows excludes each window from capture when it is made (`prepare_indicator`).
    pub fn exclude_from_capture(&self, _indicator: &Window) {}

    pub fn show(&self, on: bool) {
        for hwnd in &self.windows {
            unsafe {
                let _ = ShowWindow(*hwnd, if on { SW_SHOWNOACTIVATE } else { SW_HIDE });
            }
        }
    }

    pub fn include_in_capture_for_test(&self) {
        for hwnd in &self.windows {
            unsafe {
                let _ = SetWindowDisplayAffinity(*hwnd, WDA_NONE);
            }
        }
    }

    pub fn exclude_for_test(&self) {
        for hwnd in &self.windows {
            exclude_indicator_window(*hwnd);
        }
    }
}

/// Shows the border on screen and counts its pixels in real captures, with and without
/// capture exclusion. Only pixel counts are produced: no frame is kept or written.
pub fn border_capture_test() -> Result<()> {
    let event_loop = EventLoopBuilder::<()>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let border = Border::new()?;
    border.include_in_capture_for_test();
    border.show(true);
    let (tx, rx) = std::sync::mpsc::channel::<u8>();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        let counts = super::capture::border_pixel_test(rx, done_tx);
        println!("{counts}");
        let _ = proxy.send_event(());
    });
    let _ = tx.send(0);
    let mut stage = 0;
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::WaitUntil(std::time::Instant::now() + std::time::Duration::from_millis(50));
        if done_rx.try_recv().is_ok() {
            stage += 1;
            if stage == 1 {
                border.exclude_for_test();
                let _ = tx.send(1);
            }
        }
        if let Event::UserEvent(()) = event {
            border.show(false);
            *flow = ControlFlow::Exit;
        }
    })
}

/// Marks the strip's native window for the input agent in the same desktop.
const INDICATOR_PROPERTY: PCWSTR = w!("Deskway.RemoteAccessIndicator");
const OVERLAY_STYLE: WINDOW_EX_STYLE = WINDOW_EX_STYLE(WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0);
const PASSTHROUGH_STYLE: WINDOW_EX_STYLE = WINDOW_EX_STYLE(WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0);
const INDICATOR_PASSTHROUGH: isize = PASSTHROUGH_STYLE.0 as isize;

fn set_indicator_style(hwnd: HWND, style: isize) -> windows::core::Result<()> {
    unsafe {
        SetLastError(WIN32_ERROR(0));
        if SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style) == 0 {
            GetLastError().ok()?;
        }
        SetWindowPos(hwnd, None, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
    }
}

/// Excludes the indicator from capture and marks the strip's root window for hit-testing.
pub fn prepare_indicator(window: &Window, strip: bool) -> Result<()> {
    let hwnd = HWND(window.hwnd() as _);
    exclude_indicator_window(hwnd);
    unsafe {
        // Clicking the bar must not pull focus away from what the local user is doing.
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | OVERLAY_STYLE.0 as isize);
        if strip {
            SetPropW(hwnd, INDICATOR_PROPERTY, Some(windows::Win32::Foundation::HANDLE(hwnd.0)))?;
        }
    }
    Ok(())
}

pub fn reset_indicator_mouse(window: &Window) {
    let hwnd = HWND(window.hwnd() as _);
    let ex = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
    if ex & INDICATOR_PASSTHROUGH != 0 {
        if let Err(e) = set_indicator_style(hwnd, ex & !INDICATOR_PASSTHROUGH) {
            eprintln!("cannot restore indicator mouse handling: {e}");
        }
    }
}

pub(super) fn indicator_passthrough() -> Result<Option<IndicatorPassthrough>> {
    let mut point = POINT::default();
    unsafe {
        GetCursorPos(&mut point)?;
        let hwnd = GetAncestor(WindowFromPoint(point), GA_ROOT);
        if hwnd.is_invalid() || GetPropW(hwnd, INDICATOR_PROPERTY).is_invalid() {
            return Ok(None);
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let layered = WS_EX_LAYERED.0 as isize;
        // Tao rebuilds the styles when showing the window. Apply both styles here so the
        // layered window honors WS_EX_TRANSPARENT for hit-testing across processes.
        let added = INDICATOR_PASSTHROUGH & !ex;
        if added == 0 {
            return Ok(None);
        }
        let restore = IndicatorPassthrough::new(move || {
            if !GetPropW(hwnd, INDICATOR_PROPERTY).is_invalid() {
                let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                if let Err(e) = set_indicator_style(hwnd, ex & !added) {
                    eprintln!("cannot restore indicator mouse handling: {e}");
                }
            }
        });
        set_indicator_style(hwnd, ex | added)?;
        if added & layered != 0 {
            SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA)?;
        }
        Ok(Some(restore))
    }
}

pub fn indicator_builder(builder: WindowBuilder) -> WindowBuilder {
    builder.with_skip_taskbar(true)
}

#[derive(Default)]
pub struct PrivacyWindows {
    windows: Vec<Option<PrivacyWindow>>,
    rectangles: Vec<(i32, i32, i32, i32)>,
    hooks: Option<[HWINEVENTHOOK; 2]>,
}

#[derive(Default)]
struct PrivacyOrder {
    covers: Vec<HWND>,
    controls: [Option<HWND>; 2],
}

thread_local! {
    static PRIVACY_ORDER: std::cell::RefCell<PrivacyOrder> = std::cell::RefCell::default();
}

fn raise_privacy_window(hwnd: HWND, topmost: bool) {
    let level = if topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
    unsafe { let _ = SetWindowPos(hwnd, Some(level), 0, 0, 0, 0, flags); }
}

impl PrivacyOrder {
    fn raise(&self) {
        for &hwnd in self.covers.iter().chain(self.controls.iter().flatten()) {
            raise_privacy_window(hwnd, true);
        }
    }
}

unsafe extern "system" fn privacy_event(
    _: HWINEVENTHOOK, event: u32, hwnd: HWND, object: i32, child: i32, _: u32, _: u32,
) {
    if hwnd.is_invalid() || object != OBJID_WINDOW.0 || child != 0
        || !matches!(event, EVENT_SYSTEM_FOREGROUND | EVENT_OBJECT_SHOW | EVENT_OBJECT_REORDER)
        || unsafe { GetAncestor(hwnd, GA_ROOT) } != hwnd {
        return;
    }
    PRIVACY_ORDER.with(|slot| {
        // SetWindowPos can dispatch another WinEvent while changing the order.
        if let Ok(order) = slot.try_borrow_mut() {
            order.raise();
        }
    });
}

pub fn privacy_supported() -> bool {
    static SUPPORTED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    // Earlier builds accept the affinity but black out the window in the capture.
    *SUPPORTED.get_or_init(|| sysinfo::System::kernel_version().ok()
        .and_then(|build| build.parse::<u32>().ok()).is_some_and(|build| build >= 19041))
}

impl PrivacyWindows {
    pub fn sync<T: 'static>(&mut self, target: &EventLoopWindowTarget<T>) -> bool {
        let mut rectangles: Vec<_> = target.available_monitors().map(|monitor| {
            let (p, s) = (monitor.position(), monitor.size());
            (p.x, p.y, s.width as i32, s.height as i32)
        }).collect();
        rectangles.sort_unstable();
        rectangles.dedup();
        if rectangles == self.rectangles {
            // Fall back to the existing refresh if either subscription was unavailable.
            return self.hooks.is_some_and(|hooks| hooks.iter().any(HWINEVENTHOOK::is_invalid));
        }
        self.windows.resize_with(rectangles.len(), || None);
        for (window, &(x, y, w, h)) in self.windows.iter_mut().zip(&rectangles) {
            let result = (|| -> Result<()> {
                if window.is_none() {
                    *window = Some(PrivacyWindow::new()?);
                }
                unsafe {
                    SetWindowPos(window.as_ref().unwrap().0, Some(HWND_TOPMOST), x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW)?;
                }
                Ok(())
            })();
            if let Err(e) = result {
                eprintln!("cannot place a privacy window: {e:#}");
            }
        }
        self.rectangles = rectangles;
        PRIVACY_ORDER.with(|slot| {
            slot.borrow_mut().covers = self.windows.iter().flatten().map(|window| window.0).collect();
        });
        if self.hooks.is_none() && self.windows.iter().any(Option::is_some) {
            // Out-of-context events arrive on the UI thread. Ignore our own z-order changes.
            self.hooks = Some([
                (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
                (EVENT_OBJECT_SHOW, EVENT_OBJECT_REORDER),
            ].map(|(first, last)| unsafe {
                SetWinEventHook(first, last, None, Some(privacy_event), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS)
            }));
        }
        true
    }
}

impl Drop for PrivacyWindows {
    fn drop(&mut self) {
        if let Some(hooks) = self.hooks.take() {
            for hook in hooks.into_iter().filter(|hook| !hook.is_invalid()) {
                unsafe { let _ = UnhookWinEvent(hook); }
            }
        }
        PRIVACY_ORDER.with(|slot| *slot.borrow_mut() = PrivacyOrder::default());
    }
}

pub fn privacy_order(panel: Option<&Window>, indicator: Option<&Window>, on: bool) {
    let panel = panel.map(|window| HWND(window.hwnd() as _));
    if on {
        PRIVACY_ORDER.with(|slot| {
            let mut order = slot.borrow_mut();
            order.controls = [panel, indicator.map(|window| HWND(window.hwnd() as _))];
            order.raise();
        });
    } else if let Some(panel) = panel {
        raise_privacy_window(panel, false);
    }
}

struct PrivacyWindow(HWND);

impl PrivacyWindow {
    fn new() -> Result<Self> {
        use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND};
        let class = w!("DeskwayPrivacy");
        unsafe {
            let instance = GetModuleHandleW(None)?;
            let wc = WNDCLASSW {
                lpfnWndProc: Some(privacy_proc), hInstance: instance.into(), lpszClassName: class,
                ..Default::default()
            };
            RegisterClassW(&wc);
            let window = Self(CreateWindowExW(
                WS_EX_TOPMOST | OVERLAY_STYLE | PASSTHROUGH_STYLE, class, &HSTRING::new(),
                WS_POPUP, 0, 0, 1, 1, None, None, Some(instance.into()), None,
            )?);
            let hwnd = window.0;
            let corners = DWMWCP_DONOTROUND;
            let _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE,
                (&raw const corners).cast(), size_of_val(&corners) as u32);
            let acrylic = privacy_acrylic(hwnd);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, acrylic as isize);
            SetLayeredWindowAttributes(hwnd, COLORREF(0), if acrylic { 255 } else { 245 }, LWA_ALPHA)?;
            // Never show the cover if Windows could not exclude it from the picture.
            exclude_from_capture(hwnd)?;
            let mut affinity = 0;
            GetWindowDisplayAffinity(hwnd, &mut affinity)?;
            anyhow::ensure!(affinity == WDA_EXCLUDEFROMCAPTURE.0, "capture exclusion is unavailable");
            Ok(window)
        }
    }
}

impl Drop for PrivacyWindow {
    fn drop(&mut self) {
        unsafe { let _ = DestroyWindow(self.0); }
    }
}

unsafe extern "system" fn privacy_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{FillRect, HDC};

    if msg == WM_ERASEBKGND {
        let mut rect = RECT::default();
        let _ = GetClientRect(hwnd, &mut rect);
        let color = if GetWindowLongPtrW(hwnd, GWLP_USERDATA) == 0 { PRIVACY_COLOR } else { 0 };
        let brush = CreateSolidBrush(COLORREF(color));
        FillRect(HDC(w.0 as _), &rect, brush);
        let _ = DeleteObject(brush.into());
        return LRESULT(1);
    }
    DefWindowProcW(hwnd, msg, w, l)
}

// #1E2226, the host design's --screen color, in Windows' BGR order.
const PRIVACY_COLOR: u32 = 0x0026_221e;

unsafe fn privacy_acrylic(hwnd: HWND) -> bool {
    use windows::Win32::Graphics::Dwm::DwmExtendFrameIntoClientArea;
    use windows::Win32::System::LibraryLoader::GetProcAddress;
    use windows::Win32::UI::Controls::MARGINS;

    #[repr(C)]
    struct AccentPolicy { state: u32, flags: u32, color: u32, animation: u32 }
    #[repr(C)]
    struct Attribute { kind: u32, data: *const AccentPolicy, size: usize }
    type Compose = unsafe extern "system" fn(HWND, *const Attribute) -> windows::core::BOOL;
    const ACCENT_ENABLE_ACRYLIC_BLUR_BEHIND: u32 = 4;
    const WCA_ACCENT_POLICY: u32 = 19;
    let Ok(user) = GetModuleHandleW(w!("user32.dll")) else { return false };
    let Some(compose) = GetProcAddress(user, windows::core::s!("SetWindowCompositionAttribute")) else { return false };
    let compose: Compose = std::mem::transmute(compose);
    // The accent policy tints the DWM acrylic itself, leaving the window fully click-through.
    let policy = AccentPolicy { state: ACCENT_ENABLE_ACRYLIC_BLUR_BEHIND, flags: 0, color: (230 << 24) | PRIVACY_COLOR, animation: 0 };
    let mut attr = Attribute { kind: WCA_ACCENT_POLICY, data: &policy, size: size_of_val(&policy) };
    let margins = MARGINS { cxLeftWidth: -1, ..Default::default() };
    if !compose(hwnd, &attr).as_bool() {
        return false;
    }
    if DwmExtendFrameIntoClientArea(hwnd, &margins).is_ok() {
        return true;
    }
    let disabled = AccentPolicy { state: 0, ..policy };
    attr.data = &disabled;
    let _ = compose(hwnd, &attr);
    false
}

#[cfg(test)]
#[test]
fn privacy_window_is_excluded_and_click_through_before_showing() {
    let window = PrivacyWindow::new().unwrap();
    unsafe {
        assert!(!IsWindowVisible(window.0).as_bool());
        let styles = GetWindowLongPtrW(window.0, GWL_EXSTYLE) as u32;
        let required = (WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED).0;
        assert_eq!(styles & required, required);
        let mut affinity = 0;
        GetWindowDisplayAffinity(window.0, &mut affinity).unwrap();
        assert_eq!(affinity, WDA_EXCLUDEFROMCAPTURE.0);
    }
}

/// Sizes the indicator for the display it goes to and puts it against the top edge, `top`
/// below it, centred; then shows it. Physical pixels throughout, as the display rectangles are.
pub fn place_indicator(window: &Window, w: f64, h: f64, display: Option<&DisplayInfo>, top: f64) {
    let d = display.cloned().or_else(|| window.primary_monitor().map(|m| DisplayInfo { id: String::new(), x: 0, y: 0, w: m.size().width as i32, h: m.size().height as i32, primary: true }));
    if let Some(d) = d {
        // Displays can have different scaling, and a window sized for one shows a white
        // margin (or a cut-off strip) on the other.
        let scale = window.available_monitors().find(|m| m.position().x == d.x && m.position().y == d.y).map(|m| m.scale_factor()).unwrap_or_else(|| window.scale_factor());
        let (pw, ph) = ((w * scale).round() as u32, (h * scale).round() as u32);
        window.set_outer_position(PhysicalPosition::new(d.x + (d.w - pw as i32) / 2, d.y + (top * scale).round() as i32));
        window.set_inner_size(PhysicalSize::new(pw, ph));
    }
    window.set_visible(true);
}

pub(crate) fn terminal_screens(window: &Window) -> Vec<crate::ui::terminal_geometry::Screen> {
    use tao::platform::windows::MonitorHandleExtWindows;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, HMONITOR, MONITORINFO};
    let ids = super::displays::stable_ids();
    window.available_monitors().filter_map(|monitor| {
        let key = monitor.name()?;
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !unsafe { GetMonitorInfoW(HMONITOR(monitor.hmonitor() as _), &mut info) }.as_bool() { return None; }
        let r = info.rcWork;
        let id = ids.get(&key).cloned().unwrap_or_else(|| key.clone());
        Some(crate::ui::terminal_geometry::Screen { key, id,
            work_area: [r.left, r.top, r.right - r.left, r.bottom - r.top].map(f64::from) })
    }).collect()
}

pub(crate) fn terminal_frame(window: &Window) -> Option<(String, crate::ui::terminal_geometry::Frame)> {
    let key = window.current_monitor()?.name()?;
    let pos = window.outer_position().ok()?;
    let size = window.outer_size();
    Some((key, [pos.x.into(), pos.y.into(), size.width.into(), size.height.into()]))
}

pub(crate) fn set_terminal_frame(window: &Window, [x, y, w, h]: crate::ui::terminal_geometry::Frame) -> bool {
    let hwnd = HWND(window.hwnd() as _);
    let place = || unsafe {
        SetWindowPos(hwnd, None, x as i32, y as i32, w as i32, h as i32, SWP_NOACTIVATE | SWP_NOZORDER).is_ok()
    };
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if !place() { return false; }
    // Moving to a different-DPI screen lets Tao resize to preserve logical size. The saved frame is in pixels.
    dpi == unsafe { GetDpiForWindow(hwnd) } || place()
}

/// Shows a folder in Explorer.
pub fn open_folder(path: &str) {
    let _ = std::process::Command::new("explorer.exe").arg(path).spawn();
}

pub fn open_browser(url: &str) -> anyhow::Result<()> {
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let result = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    anyhow::ensure!(result.0 as isize > 32, "cannot open the system browser");
    Ok(())
}


pub fn terminal_fonts() -> Vec<String> {
    use windows::core::Interface;
    use windows::Win32::Graphics::DirectWrite::*;

    unsafe {
        let Ok(factory) = DWriteCreateFactory::<IDWriteFactory>(DWRITE_FACTORY_TYPE_SHARED) else {
            return Vec::new();
        };
        let mut collection = None;
        if factory.GetSystemFontCollection(&mut collection, false).is_err() { return Vec::new(); }
        let Some(collection) = collection else { return Vec::new() };
        let mut names = std::collections::BTreeSet::new();
        for index in 0..collection.GetFontFamilyCount() {
            let Ok(family) = collection.GetFontFamily(index) else { continue };
            let Ok(font) = family.GetFirstMatchingFont(
                DWRITE_FONT_WEIGHT_NORMAL, DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL,
            ) else { continue };
            if !font.cast::<IDWriteFont1>().is_ok_and(|font| font.IsMonospacedFont().as_bool()) { continue; }
            let Ok(localized) = family.GetFamilyNames() else { continue };
            let mut selected = 0;
            let mut found = windows::core::BOOL(0);
            if localized.FindLocaleName(w!("en-us"), &mut selected, &mut found).is_err() || !found.as_bool() {
                selected = 0;
            }
            let Ok(length) = localized.GetStringLength(selected) else { continue };
            let mut name = vec![0; length as usize + 1];
            if localized.GetString(selected, &mut name).is_ok() {
                if let Ok(name) = String::from_utf16(&name[..length as usize]) {
                    names.insert(name);
                }
            }
        }
        names.into_iter().collect()
    }
}


#[derive(Default)]
pub struct ShellHitRegions {
    pub maximize: [f64; 4],
    pub drag: [[f64; 4]; 2],
}

/// The WebView and frame use the same hit regions, scaled to the current monitor.
/// Passing the non-client regions through the WebView lets Windows own the resize,
/// caption double-click and maximize hover.
pub struct ShellChrome {
    window: HWND,
    state: Box<ShellRegions>,
}

struct ShellRegions {
    window: HWND,
    regions: std::cell::RefCell<ShellHitRegions>,
    maximize_hovered: std::cell::Cell<bool>,
    on_maximize_hover: Box<dyn Fn(bool)>,
}

impl ShellChrome {
    pub fn new(window: &Window, on_maximize_hover: impl Fn(bool) + 'static) -> Result<Self> {
        use windows::Win32::UI::Shell::SetWindowSubclass;
        let hwnd = HWND(window.hwnd() as _);
        let state = Box::new(ShellRegions {
            window: hwnd, regions: Default::default(), maximize_hovered: Default::default(),
            on_maximize_hover: Box::new(on_maximize_hover),
        });
        let address = (&*state as *const ShellRegions) as usize;
        anyhow::ensure!(unsafe { SetWindowSubclass(hwnd, Some(shell_frame), address, address) }.as_bool(), "terminal frame subclass");
        let chrome = Self { window: hwnd, state };
        app_window_frame(window);
        unsafe {
            SetWindowPos(hwnd, None, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED)?;
        }
        Ok(chrome)
    }

    pub fn set_regions(&self, regions: ShellHitRegions) {
        self.state.regions.replace(regions);
        let address = (&*self.state as *const ShellRegions) as usize;
        unsafe { let _ = EnumChildWindows(Some(self.window), Some(shell_child), LPARAM(address as isize)); }
    }
}

impl Drop for ShellChrome {
    fn drop(&mut self) {
        use windows::Win32::UI::Shell::RemoveWindowSubclass;
        let address = (&*self.state as *const ShellRegions) as usize;
        unsafe {
            let _ = EnumChildWindows(Some(self.window), Some(remove_shell_child), LPARAM(address as isize));
            let _ = RemoveWindowSubclass(self.window, Some(shell_frame), address);
        }
    }
}

unsafe extern "system" fn shell_child(window: HWND, data: LPARAM) -> windows::core::BOOL {
    use windows::Win32::UI::Shell::SetWindowSubclass;
    let address = data.0 as usize;
    let _ = SetWindowSubclass(window, Some(shell_frame), address, address);
    true.into()
}

unsafe extern "system" fn remove_shell_child(window: HWND, data: LPARAM) -> windows::core::BOOL {
    use windows::Win32::UI::Shell::RemoveWindowSubclass;
    let _ = RemoveWindowSubclass(window, Some(shell_frame), data.0 as usize);
    true.into()
}

unsafe extern "system" fn shell_frame(window: HWND, message: u32, w: WPARAM, l: LPARAM, _: usize, data: usize) -> LRESULT {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTONEAREST, ScreenToClient};
    use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT};
    use windows::Win32::UI::Shell::DefSubclassProc;

    let state = &*(data as *const ShellRegions);
    let root = window == state.window;
    if root && matches!(message, WM_NCMOUSEMOVE | WM_NCMOUSELEAVE) {
        let hovered = message == WM_NCMOUSEMOVE && w.0 == HTMAXBUTTON as usize;
        if state.maximize_hovered.replace(hovered) != hovered {
            if hovered {
                let mut track = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE | TME_NONCLIENT, hwndTrack: window, dwHoverTime: 0 };
                let _ = TrackMouseEvent(&mut track);
            }
            (state.on_maximize_hover)(hovered);
        }
    }
    if message == WM_NCCALCSIZE && root && w.0 != 0 {
        if IsZoomed(window).as_bool() {
            // The monitor of the rectangle the window is about to have. Coming back from
            // minimized, the window itself is still parked off screen, nearest the primary
            // monitor: a window maximized on another one then got the primary's work area and
            // its content was drawn off its own frame, black.
            let params = &mut *(l.0 as *mut NCCALCSIZE_PARAMS);
            let monitor = MonitorFromRect(&params.rgrc[0], MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if GetMonitorInfoW(monitor, &mut info).as_bool() {
                params.rgrc[0] = info.rcWork;
            }
        }
        return LRESULT(0);
    }
    if message == WM_NCHITTEST {
        let screen = POINT { x: l.0 as i16 as i32, y: (l.0 >> 16) as i16 as i32 };
        let dpi = GetDpiForWindow(state.window).max(96);
        let mut point = screen;
        let _ = ScreenToClient(state.window, &mut point);
        let x = f64::from(point.x) * 96.0 / f64::from(dpi);
        let y = f64::from(point.y) * 96.0 / f64::from(dpi);
        let in_rect = |[left, top, width, height]: [f64; 4]| {
            x >= left && y >= top && x < left + width && y < top + height
        };
        let regions = state.regions.borrow();
        let hit = if in_rect(regions.maximize) { HTMAXBUTTON }
            else if regions.drag.into_iter().any(in_rect) { HTCAPTION }
            else { HTCLIENT };
        if hit != HTCLIENT {
            return LRESULT(if root { hit as isize } else { HTTRANSPARENT as isize });
        }
    }
    DefSubclassProc(window, message, w, l)
}
