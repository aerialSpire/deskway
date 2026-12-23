//! Google's Android SDK Platform-Tools, which `adb` comes in: fetched only when the person asks
//! for it and accepts Google's terms ([`TERMS`]), never shipped with Deskway.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use artifact::Artifact;

/// The terms Google licenses Platform-Tools under. Whoever installs it accepts them.
pub const TERMS: &str = "https://developer.android.com/studio/terms";

/// Platform-Tools 37.0.3 (stable channel), checked against the sizes and SHA-1 sums of Google's
/// repository manifest when it was pinned.
#[cfg(windows)]
const PLATFORM_TOOLS: Option<Artifact> = Some(Artifact {
    name: "platform-tools-37.0.3.zip",
    url: "https://dl.google.com/android/repository/platform-tools_r37.0.3-win.zip",
    sha256: "89d108360a3bf2924d3bea837239edaccc22fd6ff5befd3787c4348a9fe4f09d",
});
#[cfg(target_os = "macos")]
const PLATFORM_TOOLS: Option<Artifact> = Some(Artifact {
    name: "platform-tools-37.0.3.zip",
    url: "https://dl.google.com/android/repository/platform-tools_r37.0.3-darwin.zip",
    sha256: "df21339b9371fef9b19264404338dc686f59a88a1dce634b963da344909001d6",
});
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const PLATFORM_TOOLS: Option<Artifact> = Some(Artifact {
    name: "platform-tools-37.0.3.zip",
    url: "https://dl.google.com/android/repository/platform-tools_r37.0.3-linux.zip",
    sha256: "214548146cadb2ca3508143d8a1d4be4c59de5bb837253e3ede89ed74cf450d1",
});
/// Google builds it for x86-64 Linux only; distributions package `adb` for other processors.
#[cfg(not(any(windows, target_os = "macos", all(target_os = "linux", target_arch = "x86_64"))))]
const PLATFORM_TOOLS: Option<Artifact> = None;

pub(crate) const PROGRAM: &str = if cfg!(windows) { "adb.exe" } else { "adb" };

fn program(folder: PathBuf) -> PathBuf {
    folder.join("platform-tools").join(PROGRAM)
}

/// The `adb` that [`install`] left in `dir`. Nothing is fetched.
pub fn installed(dir: &Path) -> Option<PathBuf> {
    Some(program(PLATFORM_TOOLS?.unpacked(dir)?)).filter(|p| p.is_file())
}

/// Fetches Platform-Tools into `dir` unless it is there, for a person who accepted [`TERMS`].
/// Returns its `adb`.
pub fn install(dir: &Path) -> Result<PathBuf> {
    let tools = PLATFORM_TOOLS.context("Google provides no Platform-Tools for this processor; install your distribution's adb package")?;
    Ok(program(tools.unpack(dir)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_is_installed_until_asked() {
        assert_eq!(installed(Path::new("/nonexistent")), None);
        if let Some(tools) = PLATFORM_TOOLS {
            assert!(tools.url.contains(tools.name.trim_start_matches("platform-tools-").trim_end_matches(".zip")));
        }
    }
}
