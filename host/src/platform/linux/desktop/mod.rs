//! The optional virtual desktop of a Linux host: one graphical session of its own, started on
//! request, that a browser views and controls like any desktop host's screen. It never takes
//! over a desktop the computer already shows, its programs keep running while no one is
//! connected, and nothing is captured or encoded while no one watches.
//!
//! The host needs no graphics library to start: the desktop's programs are found when it
//! starts (`setup`), the X protocol is spoken over the display's socket (`x11`), and the
//! pieces the shared pipelines take are here: `capture::Capture` (`video::Capturer`),
//! `input::XTest` (`input::Backend`), the H.264 encoder (`platform::linux::encoder`),
//! `supervise::DisplayWatch` and `clipboard::Clipboard`. `supervise::VirtualDesktop` runs
//! the processes (`processes`, with the settings of `session`): Xvfb, Openbox, the input method
//! and the Deskway Shell (`shell`), which is this program too. What the Shell and the AI tools
//! both need is beside them: the open windows (`windows`), the installed apps (`entries`) and the
//! session's message bus (`dbus`).

mod auth;
pub(crate) mod capture;
pub(crate) mod clipboard;
mod command;
pub(crate) mod control;
pub(super) mod dbus;
pub(super) mod entries;
pub(crate) mod input;
mod keymap;
pub(super) mod processes;
mod resolution;
mod session;
pub(crate) mod setup;
mod shell;
pub(crate) mod supervise;
pub(super) mod windows;
pub(super) mod x11;

pub use command::run as command;

#[cfg(test)]
mod tests;
