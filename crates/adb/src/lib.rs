//! Android devices through ADB: the ADB server's smart-socket protocol on loopback, the shell,
//! file sync and port forwarding, device features built on them, and a scrcpy-server client
//! that turns the device screen into H.264 Annex B access units and injects input.
//!
//! The crate knows nothing about the host. It speaks only to the local ADB server
//! (`127.0.0.1`, never another interface) and addresses every device explicitly by serial or
//! transport id. Serials are private: [`DeviceInfo::key`] is the stable key the host maps to
//! the opaque id it shows elsewhere.
//!
//! Every operation is a separate function, so the host can classify it under its AI
//! permission presets:
//!
//! | Preset | Operations |
//! |--------|------------|
//! | view   | `screenshot`, `frame`, `ui_tree`, `properties`, `display`, `battery`, a scrcpy session's video |
//! | basic  | scrcpy control messages (touch, keys, text, scroll, clipboard, panels, rotate), `start_app`, `force_stop`, `packages` |
//! | full   | `shell`, `exec`, `spawn_shell`, `push`, `pull`, `stat`, `list`, `install`, `uninstall`, `logcat_*`, `forward`, `local_abstract` |
//!
//! Pairing and connecting wireless devices (`Adb::pair`, `Adb::connect`, `Adb::disconnect`)
//! change the computer's ADB setup and belong to the person, not to an AI client.

mod apps;
mod devices;
mod info;
mod logcat;
pub mod platform_tools;
pub mod quote;
mod screen;
pub mod scrcpy;
mod server;
mod shell;
mod sync;
mod ui;

pub use devices::{DeviceInfo, DeviceState, Link, Tracker};
pub use info::{Battery, BatteryStatus, Display, Properties, Size};
pub use logcat::LogStream;
pub use screen::Frame;
pub use server::{find_adb, Adb, Device, Target, DEFAULT_PORT};
pub use shell::{ShellEvent, ShellOutput, ShellProcess, Stopper};
pub use sync::{Entry, FileKind, Stat};
pub use ui::{Element, ElementId, Rect, UiTree};
