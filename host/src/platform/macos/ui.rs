use std::cell::{Cell, RefCell};
use std::path::Path;
use std::process::{Command, Stdio};
use std::ptr::{self, NonNull};
use std::rc::Rc;
use std::sync::Mutex;

use anyhow::{bail, Context, Result};
use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::rc::{Retained, Weak};
use objc2::runtime::{AnyObject, NSObjectProtocol, ProtocolObject};
use objc2::{ffi, sel, MainThreadMarker, MainThreadOnly as _, Message as _};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationPolicy, NSApplicationDidChangeScreenParametersNotification,
    NSApplicationTerminateReply, NSBackingStoreType, NSColor, NSEvent, NSEventMask,
    NSEventModifierFlags, NSEventType, NSPopUpMenuWindowLevel, NSScreen,
    NSStatusWindowLevel, NSWindow,
    NSWindowCollectionBehavior, NSWindowStyleMask, NSWorkspace,
};
use objc2_core_foundation::{CGPoint, CGRect};
use objc2_core_graphics::{CGDisplayBounds, CGMainDisplayID, CGPreflightScreenCaptureAccess};
use objc2_foundation::{
    NSAppleEventManager, NSBundle, NSNotification, NSNotificationCenter, NSNumber, NSPoint, NSRect, NSSize, NSString, NSURL,
};
use objc2_service_management::{SMAppService, SMAppServiceStatus};
use tao::event_loop::{EventLoop, EventLoopWindowTarget};
use tao::monitor::MonitorHandle;
use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS, WindowBuilderExtMacOS, WindowExtMacOS};
use tao::window::{Window, WindowBuilder};

use crate::display::DisplayInfo;
use crate::i18n::t;
use crate::input::IndicatorPassthrough;

const OVERLAY_BEHAVIOR: NSWindowCollectionBehavior = NSWindowCollectionBehavior::CanJoinAllSpaces
    .union(NSWindowCollectionBehavior::FullScreenAuxiliary)
    .union(NSWindowCollectionBehavior::Stationary)
    .union(NSWindowCollectionBehavior::IgnoresCycle);

const INSTALLED_APP: &str = "/Applications/Deskway.app";

fn app_bundle(exe: &Path) -> Option<&Path> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    (macos.ends_with("MacOS") && contents.ends_with("Contents") && bundle.extension().is_some_and(|ext| ext == "app"))
        .then_some(bundle)
}

/// An ordinary launch from an unpacked copy follows the installed app before requesting permissions.
pub fn redirect_to_installed() -> Result<bool> {
    if std::env::var_os("DESKWAY_HOME").is_some() {
        return Ok(false);
    }
    let exe = std::env::current_exe()?;
    let installed = Path::new(INSTALLED_APP);
    if !app_bundle(&exe).is_some_and(|bundle| bundle != installed) ||
        !installed.join("Contents/MacOS/deskway-host").is_file()
    {
        return Ok(false);
    }
    let status = Command::new("/usr/bin/open").args(["-n", "-a", INSTALLED_APP]).status()
        .context("open the installed Deskway app")?;
    anyhow::ensure!(status.success(), "could not open {INSTALLED_APP} ({status})");
    Ok(true)
}

/// Open the exact bundle once this process has released its instance lock.
pub fn reopen_after_exit() -> Result<()> {
    let exe = std::env::current_exe()?;
    let app = app_bundle(&exe).context("Deskway must be running from an app bundle to reopen")?;
    Command::new("/bin/sh")
        .args(["-c", r#"
            remaining=100
            while /bin/kill -0 "$1" 2>/dev/null; do
                [ "$remaining" -gt 0 ] || exit 1
                remaining=$((remaining - 1))
                /bin/sleep 0.1
            done
            if [ -n "${DESKWAY_HOME+x}" ]; then
                exec /usr/bin/open -n -a "$2" --env "DESKWAY_HOME=$DESKWAY_HOME"
            fi
            exec /usr/bin/open -n -a "$2"
        "#, "deskway-reopen"])
        .arg(std::process::id().to_string())
        .arg(app)
        .stdin(Stdio::null())
        .spawn()
        .context("schedule Deskway to reopen")?;
    Ok(())
}

pub const PANEL_HEIGHT: f64 = 680.0;

/// The catalog key for a page window that cannot be made.
pub const PANEL_ERROR: &str = "err.panel";
/// AppKit colours the shared glyph for the current menu bar appearance.
pub const TRAY_TEMPLATE: bool = true;
pub use crate::icon::template_rgba as tray_rgba;
/// A transfer note has a window of its own, which stays in the remote stream.
pub const NOTE_WINDOW: bool = true;

pub fn tray_size() -> u32 {
    36 // The status item is 18 points, at 2× on Retina.
}

pub fn configure_event_loop<T: 'static>(event_loop: &mut EventLoop<T>) {
    event_loop.set_activation_policy(ActivationPolicy::Accessory);
    event_loop.set_activate_ignoring_other_apps(false);
}

/// Dock Quit and Command-Q close the UI. Tray quit and permission relaunch exit Tao directly.
pub fn intercept_quit(close: impl Fn() -> bool + 'static) -> Result<()> {
    let mtm = MainThreadMarker::new().context("install quit handler on the main thread")?;
    let app = NSApplication::sharedApplication(mtm);
    let delegate = app.delegate().context("missing Tao application delegate")?;
    let object: &AnyObject = (&*delegate).as_ref();
    let handler = RcBlock::new(move |_: NonNull<AnyObject>, _: NonNull<NSApplication>| {
        // loginwindow supplies kAEQuitReason for logout, restart and shutdown.
        let reason: Option<Retained<AnyObject>> = NSAppleEventManager::sharedAppleEventManager()
            .currentAppleEvent().and_then(|event| unsafe {
                objc2::msg_send![&*event, paramDescriptorForKeyword: u32::from_be_bytes(*b"why?")]
            });
        if reason.is_some() || !close() {
            NSApplicationTerminateReply::TerminateNow
        } else {
            NSApplicationTerminateReply::TerminateCancel
        }
    });
    // Extend Tao's delegate without replacing its lifecycle callbacks. The runtime copies
    // the block, which receives self and sender and returns NSUInteger on 64-bit macOS.
    unsafe {
        let imp = ffi::imp_implementationWithBlock(RcBlock::as_ptr(&handler).cast());
        let class = ptr::from_ref(object.class()).cast_mut();
        if !ffi::class_addMethod(class, sel!(applicationShouldTerminate:), imp, c"Q@:@".as_ptr()).as_bool() {
            ffi::imp_removeBlock(imp);
            bail!("could not install Deskway quit handler");
        }
    }
    // Refresh AppKit's cached optional delegate methods.
    app.setDelegate(None);
    app.setDelegate(Some(&delegate));
    Ok(())
}

/// The page draws into the title bar while AppKit owns the window buttons.
pub fn panel_window(builder: WindowBuilder) -> WindowBuilder {
    builder.with_fullsize_content_view(true).with_titlebar_transparent(true).with_title_hidden(true)
}

/// `fit_panel` keeps it inside the screen it is on.
pub fn panel_height(_primary: Option<MonitorHandle>) -> f64 {
    PANEL_HEIGHT
}

fn native(window: &Window) -> &NSWindow {
    // Tao owns the NSWindow for the lifetime of the Window and all calls here are on the main thread.
    unsafe { &*window.ns_window().cast::<NSWindow>() }
}

pub fn activate() {
    if let Some(mtm) = MainThreadMarker::new() {
        let app = NSApplication::sharedApplication(mtm);
        app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
        app.activate();
    }
}

pub fn show_panel(window: &Window) {
    activate();
    window.set_minimized(false);
    fit_panel(window);
    window.set_visible(true);
    window.set_focus();
}

fn accessory_if_closed(open: bool) {
    if !open {
        if let Some(mtm) = MainThreadMarker::new() {
            NSApplication::sharedApplication(mtm).setActivationPolicy(NSApplicationActivationPolicy::Accessory);
        }
    }
}

pub fn hide_panel(window: &Window, terminal_open: bool) {
    window.set_visible(false);
    accessory_if_closed(terminal_open);
}

pub fn terminal_closed(panel_open: bool) {
    accessory_if_closed(panel_open);
}

fn panel_frame(frame: NSRect, screen: NSRect, available: NSRect) -> NSRect {
    let width = frame.size.width.min(available.size.width);
    let height = PANEL_HEIGHT.min((screen.size.height - 96.0).max(1.0)).min(available.size.height);
    NSRect::new(
        NSPoint::new(
            frame.origin.x.clamp(available.origin.x, available.origin.x + available.size.width - width),
            (frame.origin.y + frame.size.height - height)
                .clamp(available.origin.y, available.origin.y + available.size.height - height),
        ),
        NSSize::new(width, height),
    )
}

fn fit_panel_frame(window: &NSWindow, mtm: MainThreadMarker) {
    if let Some(screen) = window.screen().or_else(|| NSScreen::mainScreen(mtm)) {
        let previous = window.frame();
        let frame = panel_frame(previous, screen.frame(), screen.visibleFrame());
        if frame != previous {
            window.setFrame_display(frame, true);
        }
    }
}

pub fn fit_panel(window: &Window) {
    fit_panel_frame(native(window), MainThreadMarker::new().expect("panel uses the main thread"));
}

pub struct PanelWindow {
    monitor: Retained<AnyObject>,
    screen_observer: Retained<ProtocolObject<dyn NSObjectProtocol>>,
    region: Rc<Cell<Option<[f64; 4]>>>,
}

impl PanelWindow {
    pub fn new(window: &Window, on_screen_change: impl Fn() + 'static) -> Result<Self> {
        let mtm = MainThreadMarker::new().context("panel drag uses the main thread")?;
        let window = native(window).retain();
        window.setExcludedFromWindowsMenu(false);
        let region = Rc::new(Cell::new(None::<[f64; 4]>));
        let drag_region = region.clone();
        let handler = RcBlock::new(move |event: NonNull<NSEvent>| {
            // AppKit supplies the original event on the main thread.
            let down = unsafe { event.as_ref() };
            if down.r#type() == NSEventType::KeyDown {
                // The host has no application menu to dispatch Command-Q.
                let modifiers = NSEventModifierFlags::Command | NSEventModifierFlags::Shift
                    | NSEventModifierFlags::Control | NSEventModifierFlags::Option;
                if down.modifierFlags() & modifiers == NSEventModifierFlags::Command
                    && down.charactersIgnoringModifiers().is_some_and(|key| key.to_string().eq_ignore_ascii_case("q"))
                {
                    NSApplication::sharedApplication(mtm).terminate(None);
                    return ptr::null_mut();
                }
                return event.as_ptr();
            }
            if down.window(mtm).as_deref().is_some_and(|target| ptr::eq(target, &*window)) {
                let point = down.locationInWindow();
                let size = window.frame().size;
                if drag_region.get().is_some_and(|[left, top, right, bottom]| {
                    (left..right).contains(&point.x) && (top..bottom).contains(&(size.height - point.y))
                }) {
                    window.performWindowDragWithEvent(down);
                    fit_panel_frame(&window, mtm);
                    return ptr::null_mut();
                }
            }
            event.as_ptr()
        });
        let monitor = unsafe {
            NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::LeftMouseDown | NSEventMask::KeyDown, &handler)
        }.context("install Deskway window drag handler")?;
        let on_screen_change = RcBlock::new(move |_: NonNull<NSNotification>| on_screen_change());
        let screen_observer = unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(NSApplicationDidChangeScreenParametersNotification), None, None, &on_screen_change,
            )
        };
        Ok(Self { monitor, screen_observer, region })
    }

    pub fn set_region(&self, region: Option<[f64; 4]>) {
        self.region.set(region);
    }
}

impl Drop for PanelWindow {
    fn drop(&mut self) {
        unsafe {
            NSEvent::removeMonitor(&self.monitor);
            NSNotificationCenter::defaultCenter().removeObserver((&*self.screen_observer).as_ref());
        }
    }
}

pub fn indicator_builder(builder: WindowBuilder) -> WindowBuilder {
    builder.with_focusable(false)
}

thread_local! {
    static INDICATOR_WINDOW: RefCell<Option<Weak<NSWindow>>> = const { RefCell::new(None) };
}

pub fn prepare_indicator(window: &Window, strip: bool) -> Result<()> {
    let window = native(window);
    prepare_overlay(window, NSStatusWindowLevel + 2, false);
    if strip {
        INDICATOR_WINDOW.with(|slot| *slot.borrow_mut() = Some(Weak::new(window)));
    }
    Ok(())
}

pub fn reset_indicator_mouse(window: &Window) {
    set_overlay_ignores_mouse(native(window), false);
}

fn set_overlay_ignores_mouse(window: &NSWindow, ignores: bool) {
    window.setIgnoresMouseEvents(ignores);
}

fn prepare_overlay(window: &NSWindow, level: isize, ignores_mouse: bool) {
    window.setCollectionBehavior(OVERLAY_BEHAVIOR);
    window.setHidesOnDeactivate(false);
    window.setExcludedFromWindowsMenu(true);
    window.setLevel(level);
    set_overlay_ignores_mouse(window, ignores_mouse);
}

/// The visible strip's frame in Quartz coordinates.
static INDICATOR_FRAME: Mutex<Option<CGRect>> = Mutex::new(None);

/// Records the strip's frame on the main thread whenever it is shown, placed or hidden.
pub fn set_indicator_frame(window: Option<&Window>) {
    let frame = window.map(native).filter(|window| window.isVisible()).map(|window| {
        let mut frame = window.frame();
        // Quartz starts at the top of the main display, AppKit at its bottom.
        frame.origin.y = CGDisplayBounds(CGMainDisplayID()).size.height - frame.origin.y - frame.size.height;
        frame
    });
    *INDICATOR_FRAME.lock().unwrap() = frame;
}

/// Checks the last frame without accessing AppKit from the input thread.
fn over_indicator(point: CGPoint) -> bool {
    INDICATOR_FRAME.lock().unwrap().is_some_and(|frame| {
        point.x >= frame.origin.x && point.x < frame.origin.x + frame.size.width
            && point.y >= frame.origin.y && point.y < frame.origin.y + frame.size.height
    })
}

fn set_indicator_ignores_mouse(ignores: bool) -> bool {
    let mut changed = false;
    DispatchQueue::main().exec_sync(|| {
        let window = INDICATOR_WINDOW.with(|slot| slot.borrow().as_ref().and_then(Weak::load));
        if let Some(window) = window {
            set_overlay_ignores_mouse(&window, ignores);
            changed = true;
        }
    });
    changed
}

pub(super) fn indicator_passthrough(point: CGPoint) -> Option<IndicatorPassthrough> {
    if over_indicator(point) && set_indicator_ignores_mouse(true) {
        Some(IndicatorPassthrough::new(|| {
            set_indicator_ignores_mouse(false);
        }))
    } else {
        None
    }
}

fn screen_for(mtm: MainThreadMarker, id: Option<u32>) -> Option<Retained<NSScreen>> {
    let screens = NSScreen::screens(mtm);
    if let Some(id) = id {
        if let Some(screen) = screens.iter().find(|screen| screen_id(screen) == Some(id)) {
            return Some(screen);
        }
    }
    screens.firstObject()
}

fn screen_id(screen: &NSScreen) -> Option<u32> {
    screen.deviceDescription()
        .objectForKey(&NSString::from_str("NSScreenNumber"))?
        .downcast::<NSNumber>().ok().map(|number| number.unsignedIntValue())
}

pub(crate) fn terminal_screens(_window: &Window) -> Vec<crate::platform::WindowScreen> {
    let Some(mtm) = MainThreadMarker::new() else { return Vec::new() };
    NSScreen::screens(mtm).iter().filter_map(|screen| {
        let display = screen_id(&screen)?;
        let id = super::displays::uuid(display)?;
        let area = screen.visibleFrame();
        Some(crate::platform::WindowScreen { key: display.to_string(), id,
            restorable_bounds: [area.origin.x, area.origin.y, area.size.width, area.size.height] })
    }).collect()
}

pub(crate) fn terminal_frame(window: &Window) -> Option<(String, crate::platform::WindowFrame)> {
    let window = native(window);
    let screen = window.screen()?;
    let key = screen_id(&screen)?.to_string();
    let frame = window.frame();
    Some((key, [frame.origin.x, frame.origin.y, frame.size.width, frame.size.height]))
}

pub(crate) fn set_terminal_frame(window: &Window, [x, y, w, h]: crate::platform::WindowFrame) -> bool {
    native(window).setFrame_display(NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)), false);
    true
}

pub(crate) fn terminal_background(window: &Window, dark: bool) {
    // Match the Shell's frame beneath WebKit at the native rounded window edge.
    let (red, green, blue) = if dark { (19.0, 22.0, 25.0) } else { (231.0, 233.0, 236.0) };
    let frame = NSColor::colorWithSRGBRed_green_blue_alpha(red / 255.0, green / 255.0, blue / 255.0, 1.0);
    native(window).setBackgroundColor(Some(&frame));
}

/// Sizes the indicator and puts it against the top of the display's visible area, `top_offset`
/// below it, centred; then shows it.
pub fn place_indicator(window: &Window, w: f64, h: f64, display: Option<&DisplayInfo>, top_offset: f64) {
    let mtm = MainThreadMarker::new().expect("indicator uses the main thread");
    let id = display.and_then(|display| super::displays::cg_id(&display.id));
    if let Some(screen) = screen_for(mtm, id) {
        let bounds = screen.frame();
        let available = screen.visibleFrame();
        let w = w.min(available.size.width);
        let frame = NSRect::new(
            NSPoint::new(
                bounds.origin.x + (bounds.size.width - w) * 0.5,
                available.origin.y + available.size.height - h - top_offset,
            ),
            NSSize::new(w, h),
        );
        native(window).setFrame_display(frame, true);
        native(window).orderFrontRegardless();
    }
}

pub struct Border {
    windows: Vec<Retained<NSWindow>>,
    display_id: Cell<Option<u32>>,
}

fn borderless_overlay(mtm: MainThreadMarker, color: &NSColor, opaque: bool) -> Retained<NSWindow> {
    let window = unsafe {
        let window = NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm), NSRect::new(NSPoint::ZERO, NSSize::new(1.0, 1.0)),
            NSWindowStyleMask::Borderless, NSBackingStoreType::Buffered, false,
        );
        window.setReleasedWhenClosed(false);
        window
    };
    window.setOpaque(opaque);
    window.setBackgroundColor(Some(color));
    window.setHasShadow(false);
    prepare_overlay(&window, NSStatusWindowLevel, true);
    window
}

fn window_id(window: &NSWindow) -> u32 {
    u32::try_from(window.windowNumber()).unwrap_or(0)
}

impl Border {
    pub fn new() -> Result<Self> {
        let mtm = MainThreadMarker::new().context("border uses the main thread")?;
        let color = NSColor::colorWithSRGBRed_green_blue_alpha(
            168.0 / 255.0,
            97.0 / 255.0,
            42.0 / 255.0,
            1.0,
        );
        let mut windows = Vec::with_capacity(4);
        for _ in 0..4 {
            windows.push(borderless_overlay(mtm, &color, true));
        }
        Ok(Self {
            windows,
            display_id: Cell::new(None),
        })
    }

    pub fn place(&self, display: &DisplayInfo) {
        self.display_id.set(super::displays::cg_id(&display.id));
    }

    pub fn exclude_from_capture(&self, indicator: &Window) {
        let ids = std::array::from_fn(|index| {
            let window = if index == 0 { native(indicator) } else { &self.windows[index - 1] };
            window_id(window)
        });
        super::capture::set_overlay_windows(ids);
    }

    pub fn show(&self, on: bool) {
        let mtm = MainThreadMarker::new().expect("border uses the main thread");
        let screen = on.then(|| screen_for(mtm, self.display_id.get())).flatten();
        let Some(screen) = screen else {
            for window in &self.windows {
                window.orderOut(None);
            }
            return;
        };
        let frame = screen.frame();
        let (x, y, w, h) = (
            frame.origin.x,
            frame.origin.y,
            frame.size.width,
            frame.size.height,
        );
        let t = 3.0;
        for (window, (x, y, w, h)) in self.windows.iter().zip([
            (x, y, w, t),
            (x, y + h - t, w, t),
            (x, y, t, h),
            (x + w - t, y, t, h),
        ]) {
            window.setFrame_display(NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)), true);
            window.orderFrontRegardless();
        }
    }
}

#[derive(Default)]
pub struct PrivacyWindows(std::collections::BTreeMap<u32, Retained<NSWindow>>);

const PRIVACY_LEVEL: isize = NSPopUpMenuWindowLevel + 1;

impl PrivacyWindows {
    pub fn sync<T: 'static>(&mut self, _target: &EventLoopWindowTarget<T>) -> bool {
        let mtm = MainThreadMarker::new().expect("privacy windows use the main thread");
        let screens: std::collections::BTreeMap<_, _> = NSScreen::screens(mtm).iter()
            .filter_map(|screen| Some((screen_id(&screen)?, screen.frame())))
            .collect();
        self.0.retain(|id, window| {
            let attached = screens.contains_key(id);
            if !attached { window.orderOut(None); }
            attached
        });
        for (id, frame) in screens {
            let window = self.0.entry(id).or_insert_with(|| {
                // The host design's --screen color, without adding another blur renderer.
                let color = NSColor::colorWithSRGBRed_green_blue_alpha(30.0 / 255.0, 34.0 / 255.0, 38.0 / 255.0, 0.96);
                let window = borderless_overlay(mtm, &color, false);
                window.setLevel(PRIVACY_LEVEL);
                window
            });
            if window.frame() != frame { window.setFrame_display(frame, true); }
        }
        let ids: Vec<_> = self.0.values().map(|window| window_id(window)).collect();
        if super::capture::set_privacy_windows(ids) {
            for window in self.0.values().filter(|window| !window.isVisible()) {
                window.orderFrontRegardless();
            }
        }
        false // The panel and strip use higher window levels regardless of cover geometry.
    }
}

impl Drop for PrivacyWindows {
    fn drop(&mut self) {
        if !self.0.is_empty() {
            for window in self.0.values() { window.orderOut(None); }
            super::capture::set_privacy_windows(Vec::new());
        }
    }
}

pub fn privacy_order(panel: Option<&Window>, indicator: Option<&Window>, on: bool) {
    if let Some(panel) = panel {
        native(panel).setLevel(if on { PRIVACY_LEVEL + 1 } else { 0 });
    }
    if let Some(indicator) = indicator {
        native(indicator).setLevel(if on { PRIVACY_LEVEL + 2 } else { NSStatusWindowLevel + 2 });
    }
}

pub fn request_permission(screen: bool) {
    if screen {
        if !CGPreflightScreenCaptureAccess() {
            super::capture::request_screen_access();
        }
    } else {
        super::request_accessibility();
    }
}

pub fn open_permission_settings(screen: bool) -> Result<()> {
    let pane = if screen {
        "Privacy_ScreenCapture"
    } else {
        "Privacy_Accessibility"
    };
    open_system_settings(&format!("com.apple.preference.security?{pane}"))
}

pub fn open_full_disk_access_settings() -> Result<()> {
    open_system_settings("com.apple.preference.security?Privacy_AllFiles")
}

pub fn open_system_settings(pane: &str) -> Result<()> {
    let url = NSURL::URLWithString(&NSString::from_str(&format!("x-apple.systempreferences:{pane}")))
        .with_context(|| t("err.mac_settings"))?;
    if !NSWorkspace::sharedWorkspace().openURL(&url) {
        bail!(t("err.mac_settings"));
    }
    Ok(())
}

fn login_service() -> Option<Retained<SMAppService>> {
    NSBundle::mainBundle().bundleIdentifier()?;
    Some(unsafe { SMAppService::mainAppService() })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LoginStatus {
    Enabled,
    Approval,
    Disabled,
    Unavailable,
}

impl LoginStatus {
    pub fn registered(&self) -> bool {
        matches!(self, Self::Enabled | Self::Approval)
    }
}

fn service_status(service: &SMAppService) -> LoginStatus {
    match unsafe { service.status() } {
        SMAppServiceStatus::Enabled => LoginStatus::Enabled,
        SMAppServiceStatus::RequiresApproval => LoginStatus::Approval,
        // Background Task Management can report NotFound before the app registers.
        _ => LoginStatus::Disabled,
    }
}

pub fn login_status() -> LoginStatus {
    let Some(service) = login_service() else {
        return LoginStatus::Unavailable;
    };
    service_status(&service)
}

/// Rebind the enabled login item after moving a legacy bundle to Applications.
pub fn refresh_login_item() -> Result<()> {
    if login_status().registered() {
        set_login(false)?;
        set_login(true)?;
    }
    Ok(())
}

pub fn set_login(on: bool) -> Result<()> {
    let Some(service) = login_service() else {
        anyhow::ensure!(!on, t("err.mac_login_app"));
        return Ok(());
    };
    let was_registered = service_status(&service).registered();
    if was_registered == on {
        return Ok(());
    }
    let result = unsafe {
        if on {
            service.registerAndReturnError()
        } else {
            service.unregisterAndReturnError()
        }
    };
    // Registration can reach RequiresApproval even when the call reports an error.
    if result.is_ok() || service_status(&service).registered() == on {
        return Ok(());
    }
    result.map_err(|error| {
        anyhow::anyhow!(
            "{} ({} / {})",
            error.localizedDescription(),
            error.domain(),
            error.code()
        )
    })
}

pub fn open_login_settings() {
    unsafe { SMAppService::openSystemSettingsLoginItems() };
}


/// Shows a folder in Finder.
pub fn open_folder(path: &str) {
    let _ = std::process::Command::new("open").arg(path).spawn();
}

pub fn open_browser(url: &str) -> anyhow::Result<()> {
    let status = std::process::Command::new("/usr/bin/open").arg(url).status()?;
    anyhow::ensure!(status.success(), "cannot open the system browser");
    Ok(())
}

pub fn terminal_fonts() -> Vec<String> {
    use std::ffi::{c_char, c_void, CStr};

    type Ref = *const c_void;
    const UTF8: u32 = 0x0800_0100;
    const MONOSPACE: u32 = 1 << 10;

    #[link(name = "CoreText", kind = "framework")]
    extern "C" {
        fn CTFontCollectionCreateFromAvailableFonts(options: Ref) -> Ref;
        fn CTFontCollectionCreateMatchingFontDescriptors(collection: Ref) -> Ref;
        fn CTFontCreateWithFontDescriptor(descriptor: Ref, size: f64, transform: Ref) -> Ref;
        fn CTFontGetSymbolicTraits(font: Ref) -> u32;
        fn CTFontCopyFamilyName(font: Ref) -> Ref;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFArrayGetCount(array: Ref) -> isize;
        fn CFArrayGetValueAtIndex(array: Ref, index: isize) -> Ref;
        fn CFStringGetCString(string: Ref, buffer: *mut c_char, size: isize, encoding: u32) -> bool;
        fn CFRelease(value: Ref);
    }

    struct Owned(Ref);
    impl Owned {
        fn new(value: Ref) -> Option<Self> { (!value.is_null()).then(|| Self(value)) }
    }
    impl Drop for Owned {
        fn drop(&mut self) { unsafe { CFRelease(self.0) } }
    }

    unsafe {
        let Some(collection) = Owned::new(CTFontCollectionCreateFromAvailableFonts(std::ptr::null())) else {
            return Vec::new();
        };
        let Some(descriptors) = Owned::new(CTFontCollectionCreateMatchingFontDescriptors(collection.0)) else {
            return Vec::new();
        };
        let mut names = std::collections::BTreeSet::new();
        for index in 0..CFArrayGetCount(descriptors.0) {
            let descriptor = CFArrayGetValueAtIndex(descriptors.0, index);
            let Some(font) = Owned::new(CTFontCreateWithFontDescriptor(descriptor, 13.0, std::ptr::null())) else { continue };
            if CTFontGetSymbolicTraits(font.0) & MONOSPACE == 0 { continue; }
            let Some(name) = Owned::new(CTFontCopyFamilyName(font.0)) else { continue };
            let mut bytes = [0; 1024];
            if CFStringGetCString(name.0, bytes.as_mut_ptr(), bytes.len() as isize, UTF8) {
                if let Ok(name) = CStr::from_ptr(bytes.as_ptr()).to_str() {
                    names.insert(name.to_owned());
                }
            }
        }
        names.into_iter().collect()
    }
}


/// Centres the traffic lights at the page's title line. The webview keeps the inset through redraws.
pub fn center_traffic_lights(window: &Window, view: &wry::WebView, center_y: f64) {
    use objc2_app_kit::NSWindowButton;
    use wry::WebViewExtMacOS;
    let Some(close) = native(window).standardWindowButton(NSWindowButton::CloseButton) else { return };
    let frame = close.frame();
    // wry makes the title bar the inset plus one button tall but keeps each button where AppKit put it,
    // frame.origin.y (a few points) above the bar's bottom: the buttons' top lands that much above the inset.
    let top = (center_y - frame.size.height / 2.0 + frame.origin.y).max(0.0);
    let _ = view.set_traffic_light_inset(tao::dpi::LogicalPosition::new(frame.origin.x, top));
}

pub fn traffic_light_inset(window: &Window) -> f64 {
    use objc2_app_kit::NSWindowButton;
    native(window).standardWindowButton(NSWindowButton::ZoomButton).map_or(76.0, |button| {
        let frame = button.frame();
        frame.origin.x + frame.size.width + 12.0
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_relaunch_path_is_the_app_that_owns_the_executable() {
        let installed = Path::new(INSTALLED_APP);
        assert_eq!(app_bundle(&installed.join("Contents/MacOS/deskway-host")), Some(installed));
        let download = Path::new("/tmp/Downloads/Deskway.app");
        assert_eq!(app_bundle(&download.join("Contents/MacOS/deskway-host")), Some(download));
        assert_eq!(app_bundle(Path::new("/tmp/target/release/deskway-host")), None);
    }

    #[test]
    fn panel_stays_in_the_visible_area_on_a_small_display() {
        let screen = NSRect::new(NSPoint::new(640.0, 0.0), NSSize::new(640.0, 480.0));
        let available = NSRect::new(NSPoint::new(680.0, 0.0), NSSize::new(600.0, 456.0));
        let previous = NSRect::new(NSPoint::ZERO, NSSize::new(380.0, PANEL_HEIGHT));
        let fitted = panel_frame(previous, screen, available);
        assert_eq!(fitted, NSRect::new(NSPoint::new(680.0, 72.0), NSSize::new(380.0, 384.0)));
    }
}
