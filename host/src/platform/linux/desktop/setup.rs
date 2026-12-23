//! What the virtual desktop needs installed, found at run time. The host itself needs none of
//! it: `scripts/install-linux-desktop.sh` installs these packages (Debian and Ubuntu names).

use std::path::{Path, PathBuf};

/// The programs the desktop cannot start without, and the package each comes from.
pub const REQUIRED: [(&str, &str); 4] = [
    ("Xvfb", "xvfb"),
    ("openbox", "openbox"),
    ("dbus-daemon", "dbus"),
    // The Deskway Shell asks it for fonts.
    ("fc-match", "fontconfig"),
];

/// Started when installed: Chinese input. The installer adds its fonts and frontends too.
pub const INPUT_METHOD: (&str, &str) = ("fcitx5", "fcitx5");

/// Where `name` is on `PATH`, if it is an executable file there.
pub fn find(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|dir| dir.join(name)).find(|p| executable(p))
}

fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// The packages to install before the desktop can start, in `REQUIRED` order, given which
/// programs `present` finds.
pub fn missing(present: impl Fn(&str) -> bool) -> Vec<&'static str> {
    REQUIRED.iter().filter(|(program, _)| !present(program)).map(|(_, package)| *package).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_programs_name_their_packages_in_order() {
        assert_eq!(missing(|_| true), Vec::<&str>::new());
        assert_eq!(missing(|_| false), ["xvfb", "openbox", "dbus", "fontconfig"]);
        assert_eq!(missing(|p| p != "fc-match" && p != "Xvfb"), ["xvfb", "fontconfig"]);
    }

    #[test]
    fn only_executable_files_on_path_are_found() {
        assert!(find("sh").is_some());
        assert!(find("deskway-no-such-program").is_none());
    }
}
