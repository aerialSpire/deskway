//! What `platform::Local` takes from a Linux computer: the virtual desktop's capture, input,
//! clipboard and display notice, the OpenH264 encoder, and files received into Downloads.
//! What a Linux host does not have is said here, once.

use std::io;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use super::desktop::{control, setup, supervise::VirtualDesktop};
use crate::platform::{DesktopFeatures, Local};
use crate::signal::DesktopParams;

/// The virtual desktop's tools for AI clients: its screen and input. It has no accessibility
/// tree, windows or apps an AI tool could read reliably, so those are not offered.
const SCREEN_TOOLS: &[&str] = &["screenshot", "wait_for", "click", "move", "drag", "scroll", "key", "type"];

pub use super::desktop::capture::Capture as NativeCapture;
pub use super::desktop::clipboard::Clipboard as NativeClipboard;
pub use super::desktop::input::XTest as NativeInput;
pub use super::desktop::supervise::DisplayWatch;
pub use super::encoder::Encoder as NativeEncoder;
pub use Files as NativeFiles;

/// The virtual desktop, when its packages are installed; otherwise none, and the host offers
/// terminals and files only, as without it. Installing them later takes a restart of the host.
pub(super) fn virtual_desktop() -> anyhow::Result<Option<Arc<VirtualDesktop>>> {
    let missing = setup::missing(|p| setup::find(p).is_some());
    if !missing.is_empty() {
        return Ok(None);
    }
    let dir = control::dir()?;
    Ok(Some(Arc::new(VirtualDesktop::new(dir.clone(), control::load_config(&dir)))))
}

/// The desk the virtual desktop offers to sessions and the screen tools.
pub(super) fn desk_params(desktop: &Arc<VirtualDesktop>) -> DesktopParams {
    let (events, platform_events) = std::sync::mpsc::channel();
    let platform = Arc::new(Local::new(events, desktop.clone()));
    let desktop = desktop.clone();
    DesktopParams {
        // An AI client's work keeps nothing awake here: see `keep_awake`.
        features: DesktopFeatures { caps: crate::session::desk::caps, ai_awake: |_| {}, tools: Some(SCREEN_TOOLS), form: None },
        platform,
        events: platform_events,
        can_host: Box::new(move || desktop.can_host()),
    }
}

/// Nothing to do: a Linux host runs as a service and leaves the computer's sleep to it, and the
/// virtual screen never sleeps.
pub fn keep_awake(_: bool) {}

/// Nothing to lock: the virtual desktop has no lock screen of its own.
pub fn lock_screen() {}

/// The service manager starts a Linux host (`deploy/systemd`), not the host itself.
pub fn set_autostart(_: bool) -> anyhow::Result<()> {
    anyhow::bail!("systemd starts Deskway Host on Linux: use systemctl enable or disable deskway-host")
}

/// Received files go to the host user's Downloads folder.
pub struct Files;

impl Files {
    pub fn new() -> Files {
        Files
    }
}

/// `XDG_DOWNLOAD_DIR` when set, else `~/Downloads`.
fn downloads(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let home = env("HOME").filter(|h| h.starts_with('/'));
    match env("XDG_DOWNLOAD_DIR").filter(|d| !d.is_empty()) {
        Some(dir) => Some(match (dir.strip_prefix("$HOME"), &home) {
            (Some(rest), Some(home)) => PathBuf::from(format!("{home}{rest}")),
            _ => PathBuf::from(dir),
        }),
        None => home.map(|h| Path::new(&h).join("Downloads")),
    }
    .filter(|p| p.is_absolute())
}

impl crate::transfer::Host for Files {
    fn locked(&mut self) -> bool {
        false
    }

    fn downloads(&mut self) -> Option<PathBuf> {
        downloads(|k| std::env::var(k).ok())
    }

    fn make_folder(&mut self, dir: &Path) -> io::Result<()> {
        match std::fs::DirBuilder::new().mode(0o700).create(dir) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && std::fs::symlink_metadata(dir)?.is_dir() => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// The host already runs as the host user.
    fn as_user<T>(&mut self, f: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
        f()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downloads_follow_the_xdg_setting_or_the_home_folder() {
        let env = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string());
        assert_eq!(downloads(env(&[("HOME", "/home/a")])), Some(PathBuf::from("/home/a/Downloads")));
        assert_eq!(downloads(env(&[("HOME", "/home/a"), ("XDG_DOWNLOAD_DIR", "$HOME/Téléchargements")])), Some(PathBuf::from("/home/a/Téléchargements")));
        assert_eq!(downloads(env(&[("XDG_DOWNLOAD_DIR", "/data/in")])), Some(PathBuf::from("/data/in")));
        assert_eq!(downloads(env(&[("HOME", "relative")])), None);
    }
}
