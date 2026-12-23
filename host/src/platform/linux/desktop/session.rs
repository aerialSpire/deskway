//! What the desktop's programs are started with: Openbox's settings and look, the input
//! method's, and the environment that names this desktop's display and message bus.
//!
//! Everything is written into the desktop's own directory: the host user's own settings are
//! never touched.

use std::ffi::OsString;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

use anyhow::Result;

use super::control;

/// Openbox's configuration, and its theme "Deskway" by file name.
const OPENBOX_RC: &str = include_str!("openbox/rc.xml");
const OPENBOX_THEME: [(&str, &str); 5] = [
    ("themerc", include_str!("openbox/themerc")),
    ("close.xbm", include_str!("openbox/close.xbm")),
    ("iconify.xbm", include_str!("openbox/iconify.xbm")),
    ("max.xbm", include_str!("openbox/max.xbm")),
    ("max_toggled.xbm", include_str!("openbox/max_toggled.xbm")),
];

/// fcitx5's settings: the keyboard layout first, Pinyin second (Ctrl+Space switches).
const FCITX5_PROFILE: &str = "\
[Groups/0]
Name=Default
Default Layout=us
DefaultIM=pinyin

[Groups/0/Items/0]
Name=keyboard-us
Layout=

[Groups/0/Items/1]
Name=pinyin
Layout=

[GroupOrder]
0=Default
";

/// The session's files and folders, all in the desktop's directory.
#[derive(Clone, Debug)]
pub struct Paths {
    /// The desktop's directory.
    pub dir: PathBuf,
    pub xauthority: PathBuf,
    /// The session's own `XDG_RUNTIME_DIR`. Programs look there for the sockets of the session
    /// they belong to: in the host user's they would find the Wayland display and the sound of
    /// a desktop this computer shows, and open there.
    pub runtime: PathBuf,
    /// The session message bus's socket.
    pub bus: PathBuf,
    pub openbox: PathBuf,
    /// A data directory (as in `XDG_DATA_DIRS`) that holds Openbox's theme.
    pub data: PathBuf,
    /// fcitx5's configuration home (`XDG_CONFIG_HOME` for it alone).
    pub fcitx5: PathBuf,
}

impl Paths {
    pub fn new(dir: &Path) -> Paths {
        let at = |name: &str| dir.join(name);
        Paths { dir: dir.to_path_buf(), xauthority: at("Xauthority"), runtime: at("runtime"), bus: at("runtime/bus"), openbox: at("openbox.xml"), data: at("share"), fcitx5: at("fcitx5") }
    }

    /// Writes the programs' settings and makes the runtime folder anew. fcitx5's are the person's
    /// once written: they may have set it up since.
    pub fn write(&self) -> Result<()> {
        self.clear_runtime();
        control::private_dir(&self.runtime)?;
        std::fs::write(&self.openbox, OPENBOX_RC)?;
        let theme = self.data.join("themes/Deskway/openbox-3");
        std::fs::create_dir_all(&theme)?;
        for (name, text) in OPENBOX_THEME {
            std::fs::write(theme.join(name), text)?;
        }
        let profile = self.fcitx5.join("fcitx5");
        std::fs::create_dir_all(&profile)?;
        if !profile.join("profile").exists() {
            std::fs::write(profile.join("profile"), FCITX5_PROFILE)?;
        }
        Ok(())
    }

    /// Removes the runtime folder once the session has ended.
    pub fn clear_runtime(&self) {
        if let Some(meta) = std::fs::symlink_metadata(&self.runtime).ok().filter(|m| m.is_dir()) {
            remove_within(&self.runtime, meta.dev());
        }
    }
}

/// Removes `dir` and what it holds on the filesystem `dev`. Programs mount the person's files
/// in the runtime folder (gvfs, the document portal): what is still mounted stays.
fn remove_within(dir: &Path, dev: u64) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        match std::fs::symlink_metadata(entry.path()) {
            Ok(meta) if meta.dev() != dev => {}
            Ok(meta) if meta.is_dir() => remove_within(&entry.path(), dev),
            _ => drop(std::fs::remove_file(entry.path())),
        }
    }
    let _ = std::fs::remove_dir(dir);
}

/// Where shared data is: the XDG data directories (`XDG_DATA_HOME`, then `XDG_DATA_DIRS` or its
/// default) and snap's.
pub fn data_dirs() -> Vec<PathBuf> {
    let set = |name| std::env::var_os(name).filter(|v| !v.is_empty());
    let home = set("XDG_DATA_HOME").map(PathBuf::from).or_else(|| set("HOME").map(|h| Path::new(&h).join(".local/share")));
    let system = set("XDG_DATA_DIRS").unwrap_or_else(|| OsString::from("/usr/local/share:/usr/share"));
    home.into_iter().chain(std::env::split_paths(&system)).chain([PathBuf::from("/var/lib/snapd/desktop")]).collect()
}

/// What a program of the session has in its environment, and what it has not: its display and
/// authorization, its own runtime folder and message bus, the input method when one runs, and
/// accessibility switched on in the toolkits that wait to be asked. Variables that name another
/// session, or send a toolkit to one, go.
pub fn environment(display: u32, paths: &Paths, input_method: bool) -> (Vec<(&'static str, OsString)>, &'static [&'static str]) {
    let mut set = vec![
        ("DISPLAY", OsString::from(format!(":{display}"))),
        ("XAUTHORITY", paths.xauthority.clone().into()),
        ("XDG_RUNTIME_DIR", paths.runtime.clone().into()),
        ("DBUS_SESSION_BUS_ADDRESS", OsString::from(format!("unix:path={}", paths.bus.display()))),
        ("XDG_SESSION_TYPE", "x11".into()),
        // Qt and Firefox describe their controls to `ui_tree` only then; GTK always does.
        ("QT_LINUX_ACCESSIBILITY_ALWAYS_ON", "1".into()),
        ("GNOME_ACCESSIBILITY", "1".into()),
    ];
    if input_method {
        set.extend([("GTK_IM_MODULE", "fcitx".into()), ("QT_IM_MODULE", "fcitx".into()), ("XMODIFIERS", "@im=fcitx".into())]);
    }
    // A service may have no language at all; programs then show and take only ASCII.
    if ["LC_ALL", "LC_CTYPE", "LANG"].iter().all(|name| std::env::var_os(name).is_none_or(|v| v.is_empty())) {
        set.push(("LANG", "C.UTF-8".into()));
    }
    (set, &["WAYLAND_DISPLAY", "WAYLAND_SOCKET", "GDK_BACKEND", "QT_QPA_PLATFORM", "PULSE_SERVER", "SESSION_MANAGER", "XDG_SESSION_ID"])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_session_environment_names_its_own_display_and_bus() {
        let paths = Paths::new(Path::new("/s"));
        for input_method in [false, true] {
            let (set, unset) = environment(7, &paths, input_method);
            let get = |k: &str| set.iter().find(|(n, _)| *n == k).and_then(|(_, v)| v.to_str());
            assert_eq!(get("DISPLAY"), Some(":7"));
            assert_eq!(get("XAUTHORITY"), Some("/s/Xauthority"));
            assert_eq!(get("DBUS_SESSION_BUS_ADDRESS"), Some("unix:path=/s/runtime/bus"));
            assert_eq!(get("XDG_RUNTIME_DIR"), Some("/s/runtime"), "not the person's, where their Wayland display is");
            assert_eq!(get("XMODIFIERS"), input_method.then_some("@im=fcitx"));
            assert!(unset.contains(&"WAYLAND_DISPLAY"));
        }
    }

    #[test]
    fn settings_are_written_afresh_but_the_input_methods_are_kept() {
        let paths = Paths::new(&std::env::temp_dir().join(format!("deskway-session-{}", std::process::id())));
        std::fs::create_dir_all(&paths.dir).unwrap();
        paths.write().unwrap();
        let profile = paths.fcitx5.join("fcitx5/profile");
        for file in [&paths.openbox, &profile] {
            std::fs::write(file, "changed").unwrap();
        }
        // What a session left, a socket's name that leads nowhere among it.
        std::fs::create_dir_all(paths.runtime.join("at-spi")).unwrap();
        std::os::unix::fs::symlink("/nowhere", paths.runtime.join("at-spi/bus_0")).unwrap();
        paths.write().unwrap();
        assert_eq!(std::fs::read_dir(&paths.runtime).unwrap().count(), 0);
        assert_eq!(std::fs::metadata(&paths.runtime).unwrap().mode() & 0o777, 0o700);
        assert_eq!(std::fs::read_to_string(&paths.openbox).unwrap(), OPENBOX_RC);
        assert_eq!(std::fs::read_to_string(&profile).unwrap(), "changed");
        assert!(paths.data.join("themes/Deskway/openbox-3/themerc").is_file());
        paths.clear_runtime();
        assert!(!paths.runtime.exists());
        std::fs::remove_dir_all(&paths.dir).unwrap();
    }
}
