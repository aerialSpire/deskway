//! iPhones, iPads and iOS simulators driven through WebDriverAgent (WDA), for the host to offer
//! as proxied devices. Pure parsers and state with thin I/O around them; no host internals.
//!
//! - `client`: the WDA HTTP client (sessions, screen, UI tree, input, apps, alerts, lock).
//! - `actions`: touch gestures as W3C pointer actions; `source`: the UI tree as a flat list.
//! - `mjpeg`: WDA's MJPEG screen stream; `frame`: frames from either capture path and the
//!   stream that falls back to MJPEG; `usb_screen` (macOS): the USB screen capture.
//! - `simctl`: simulators; `devicectl`: real devices on macOS; `xcodebuild`: building and
//!   running WDA; `problem`: why a device cannot be driven yet, with recovery steps.
//! - `usbmux`: loopback forwards to device ports over USB; `goios`: go-ios for Windows and
//!   Linux; `artifact`: pinned downloads (WDA source, go-ios) checked by SHA-256.
//!
//! A device's UDID is its private `key`: it is used here and must never leave the host.
//!
//! What each operation does, for the host's AI permission presets:
//!
//! | Preset | Operations |
//! |--------|------------|
//! | view   | `Session::{screenshot, screen, window_size, source, find, find_all, orientation, is_locked, alert_text, app_state, running_apps}`, `ScreenStream`, `MjpegStream`, `simctl::screenshot`, device and simulator lists |
//! | basic  | `Session::{touch, tap, long_press, swipe, pinch, tap_element, click, type_text, press, launch_app, activate_app, terminate_app, accept_alert, dismiss_alert, set_orientation, lock, unlock, configure_mjpeg}`, `simctl::{launch, terminate, open_url}` |
//! | full   | `simctl::{install, grant, create, boot, shutdown, erase, delete}`, `xcodebuild::{build, run}`, `goios`, `artifact` |

pub mod actions;
pub mod artifact;
pub mod client;
pub mod devicectl;
pub mod error;
pub mod frame;
pub mod goios;
pub mod mjpeg;
mod plist;
pub mod problem;
mod process;
pub mod simctl;
pub mod source;
#[cfg(test)]
mod test_support;
#[cfg(target_os = "macos")]
pub mod usb_screen;
pub mod usbmux;
pub mod xcodebuild;

pub use actions::{Finger, Point};
pub use client::{Session, Wda};
pub use error::{Error, Result, WdaCode};
pub use frame::{CaptureKind, Frame, ScreenStream};
pub use problem::Problem;
pub use process::Service;
pub use source::{ElementId, UiElement, UiTree};

/// An app installed on a device or simulator.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstalledApp {
    pub bundle_id: String,
    pub name: String,
}

/// The same device whatever form its UDID takes: usbmuxd, devicectl and capture devices differ
/// in dashes and case.
pub(crate) fn same_udid(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.chars().filter(|c| *c != '-').map(|c| c.to_ascii_lowercase()).collect::<String>();
    norm(a) == norm(b)
}
