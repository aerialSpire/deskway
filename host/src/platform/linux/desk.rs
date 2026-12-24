//! What `platform::Local` and the AI tools take from a Linux computer: the virtual desktop's
//! capture, input, clipboard and display notice, its windows, programs and their controls, the
//! OpenH264 encoder, and files received into Downloads. What a Linux host does not have is said
//! here, once.

use std::io;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use super::desktop::{control, setup, supervise::{Status, VirtualDesktop}};
use crate::platform::{DesktopFeatures, Local};
use crate::signal::DesktopParams;
use crate::workspace::{Answer, Code, DesktopOp, Op, WorkError, Workspace};

/// How long an app an AI client opens waits for the desktop to start: the first start
/// downloads the encoder.
const OPEN_WAIT: Duration = Duration::from_secs(60);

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
        features: DesktopFeatures { caps: crate::session::desk::caps, ai_awake: |_| {}, tools: None, form: None },
        platform,
        events: platform_events,
        can_host: Box::new(move || desktop.can_host()),
    }
}

/// The host user's workspace on a computer with a virtual desktop: AI tools for windows, apps,
/// controls and the clipboard act there. Opening an app starts a stopped desktop; the others
/// say it is stopped.
pub(super) struct DesktopWorkspace {
    pub user: Arc<dyn Workspace>,
    pub desktop: Arc<VirtualDesktop>,
}

impl Workspace for DesktopWorkspace {
    fn call(&self, op: Op) -> Answer {
        self.user.call(op)
    }

    fn ready(&self, name: &str) -> Result<(), WorkError> {
        if name != "app_open" {
            return Ok(());
        }
        self.desktop.open(OPEN_WAIT).map_err(|why| WorkError::new(Code::Failed, why, "Try again in a moment. If it stays so, someone has to look at deskway-host desktop diagnose on the computer."))
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        match op {
            // The installed apps are known without a desktop.
            DesktopOp::AppList => {}
            _ if matches!(self.desktop.status(), Status::Running { .. }) => {}
            _ => return Err(WorkError::new(Code::Failed, "the virtual desktop is not running", "Open an app with app_open: that starts it.")),
        }
        self.user.desktop(op)
    }
}

/// The clipboard as the AI tools use it, with a connection of its own: to a browser sharing the
/// clipboard, a text put there is a program's copy like any other.
fn clipboard() -> &'static NativeClipboard {
    static CLIPBOARD: OnceLock<NativeClipboard> = OnceLock::new();
    CLIPBOARD.get_or_init(|| NativeClipboard::start(std::sync::mpsc::channel().0))
}

pub fn clipboard_text() -> Option<String> {
    clipboard().text().unwrap_or_else(|e| {
        eprintln!("virtual desktop clipboard: {e:#}");
        None
    })
}

pub fn set_clipboard_text(text: &str) -> bool {
    clipboard().set_text(text.to_string()).is_ok()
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

/// The host user's Downloads folder.
pub(crate) fn download_folder() -> Option<PathBuf> {
    downloads(|k| std::env::var(k).ok())
}

/// `XDG_DOWNLOAD_DIR` when set, in the environment or the user's `user-dirs.dirs` (where a
/// desktop names it in the user's language), else `~/Downloads`.
fn downloads(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let home = env("HOME").filter(|h| h.starts_with('/'));
    let config = env("XDG_CONFIG_HOME").filter(|c| c.starts_with('/')).or_else(|| home.as_ref().map(|h| format!("{h}/.config")));
    let named = || {
        let dirs = std::fs::read_to_string(Path::new(&config?).join("user-dirs.dirs")).ok()?;
        dirs.lines().find_map(|l| Some(l.trim().strip_prefix("XDG_DOWNLOAD_DIR=")?.trim_matches('"').to_string()))
    };
    match env("XDG_DOWNLOAD_DIR").or_else(named).filter(|d| !d.is_empty()) {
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
        let dir = download_folder()?;
        // An account no one has used a desktop with has none yet. Without it, saving says why.
        let _ = std::fs::create_dir_all(&dir);
        Some(dir)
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
        let config = std::env::temp_dir().join(format!("deskway-user-dirs-{}", std::process::id()));
        std::fs::create_dir_all(&config).unwrap();
        std::fs::write(config.join("user-dirs.dirs"), "# made by xdg-user-dirs-update\nXDG_DESKTOP_DIR=\"$HOME/Schreibtisch\"\nXDG_DOWNLOAD_DIR=\"$HOME/Herunter geladen\"\n").unwrap();
        let named = downloads(|k| match k { "HOME" => Some("/home/a".into()), "XDG_CONFIG_HOME" => config.to_str().map(String::from), _ => None });
        assert_eq!(named, Some(PathBuf::from("/home/a/Herunter geladen")));
        std::fs::remove_dir_all(&config).unwrap();
    }
}
