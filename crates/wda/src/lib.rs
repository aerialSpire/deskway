//! iPhones, iPads and iOS simulators driven through WebDriverAgent (WDA), for the host to offer
//! as proxied devices. Pure parsers and state with thin I/O around them; no host internals.
//!
//! - `client`: the WDA HTTP client (sessions, screen, UI tree, input, apps, pasteboard).
//! - `actions`: touch gestures as W3C pointer actions; `source`: the UI tree as a flat list.
//! - `mjpeg`: WDA's MJPEG screen stream; `frame`: frames from either capture path and the
//!   stream that falls back to MJPEG; `usb_screen` (macOS): the USB screen capture.
//! - `simctl`: simulators; `devicectl`: real devices on macOS; `xcodebuild`: building and
//!   running WDA; `problem`: why a device cannot be driven yet, with recovery steps.
//! - `usbmux`: loopback forwards to device ports over USB; `goios`: go-ios for Windows and
//!   Linux. WDA's source and go-ios are fetched when first needed (the `artifact` crate).
//!
//! A device's UDID is its private `key`: it is used here and must never leave the host, and
//! neither may what a tool printed (`Error::says` is what others are told).

pub mod actions;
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
pub use client::{Session, Wda, WdaElement};
pub use error::{Error, Result, WdaCode};
pub use frame::{CaptureKind, Frame, ScreenStream};
pub use problem::Problem;
pub use process::{Service, Stops};
pub use source::{ElementId, UiElement, UiTree};

/// An app installed on a device or simulator.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstalledApp {
    pub bundle_id: String,
    pub name: String,
}

/// A loopback port free now, for a tool that is told which one to listen on.
pub fn free_port() -> std::io::Result<u16> {
    Ok(std::net::TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port())
}

/// The same device whatever form its UDID takes: usbmuxd, devicectl and capture devices differ
/// in dashes and case.
pub(crate) fn same_udid(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.chars().filter(|c| *c != '-').map(|c| c.to_ascii_lowercase()).collect::<String>();
    norm(a) == norm(b)
}
