//! Android devices through ADB: the ADB server's smart-socket protocol on loopback, the shell and
//! file sync, device features built on them, and a scrcpy-server client that turns the device
//! screen into H.264 Annex B access units, injects input and reaches the clipboard.
//!
//! The crate knows nothing about the host. It speaks only to the local ADB server
//! (`127.0.0.1`, never another interface) and addresses every device explicitly by serial or
//! transport id. What the server calls a device ([`DeviceInfo::key`]) and what the device says it
//! is ([`Properties::identity`]) are private: no error names either.
//!
//! Nothing waits for a device forever: every call has a limit (`stream`), except the streams that
//! are quiet while nothing changes (the device list, a scrcpy session, a command the caller
//! stops itself).
//!
//! Every operation is a separate function, so the host can classify it under its AI
//! permission presets:
//!
//! | Preset | Operations |
//! |--------|------------|
//! | view   | `frame`, `ui_tree`, `properties`, `display`, `battery`, `storage`, `scrcpy::apps`, a scrcpy session's video |
//! | basic  | scrcpy control messages (touch, keys, text, scroll, panels, rotate), `start_app`, `open_url`, `force_stop` |
//! | full   | `shell*`, `spawn_shell`, `push`, `read_range`, `stat`, `list`, `install`, `uninstall`, `logcat_tail`, `scrcpy::clipboard`, `scrcpy::set_clipboard` |
//!
//! Pairing and connecting wireless devices (`Adb::pair`, `Adb::connect`, `Adb::disconnect`)
//! change the computer's ADB setup and belong to the person, not to an AI client.

mod apps;
mod devices;
#[cfg(test)]
mod fake;
mod info;
mod logcat;
pub mod platform_tools;
pub mod quote;
mod screen;
pub mod scrcpy;
mod server;
mod shell;
mod stream;
mod sync;
mod ui;

pub use devices::{DeviceInfo, DeviceState, Link, Tracker};
pub use info::{names_one, Battery, BatteryStatus, Display, Properties, Size, Storage};
pub use screen::Frame;
pub use server::{find_adb, Adb, Device, Target, DEFAULT_PORT};
pub use shell::{ShellEvent, ShellOutput, ShellProcess};
pub use stream::{timed_out, Stopper};
pub use sync::{Entry, FileKind, Stat};
pub use ui::{Element, ElementId, Rect, UiTree};
