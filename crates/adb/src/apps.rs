//! Apps: the installed packages, starting and stopping them, installing and removing them.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

use anyhow::{bail, ensure, Context, Result};

use crate::quote::{command, quote};
use crate::server::Device;
use crate::shell::MAX_OUTPUT;

fn checked_package(name: &str) -> Result<&str> {
    let valid = !name.is_empty()
        && name.len() <= 255
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_');
    ensure!(valid, "invalid package name {name:?}");
    Ok(name)
}

/// Parses `pm list packages` (`package:com.example` lines), sorted.
fn parse_packages(text: &str) -> Vec<String> {
    let mut packages: Vec<String> = text.lines().filter_map(|l| l.trim().strip_prefix("package:")).map(str::to_string).collect();
    packages.sort();
    packages
}

/// The launcher activity in `cmd package resolve-activity --brief` output: its last line,
/// `package/activity`.
fn parse_component(text: &str) -> Option<&str> {
    let last = text.lines().map(str::trim).rfind(|l| !l.is_empty())?;
    (last.contains('/') && !last.contains(' ')).then_some(last)
}

/// `pm` and `cmd package` print `Success`, or `Failure [REASON]` and still exit 0 on some
/// versions.
fn check_package_result(what: &str, output: &str) -> Result<()> {
    if output.lines().any(|l| l.trim() == "Success") {
        return Ok(());
    }
    bail!("{what} failed: {}", output.trim());
}

impl Device {
    /// Installed packages; with `third_party`, only the ones the person installed.
    pub fn packages(&self, third_party: bool) -> Result<Vec<String>> {
        let line = if third_party { "pm list packages -3" } else { "pm list packages" };
        Ok(parse_packages(&self.shell(line)?.checked("pm list packages")?.stdout_text()))
    }

    /// Starts `package` at its launcher activity, as tapping its icon would.
    pub fn start_app(&self, package: &str) -> Result<()> {
        let package = checked_package(package)?;
        let resolve = command(&[
            "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c",
            "android.intent.category.LAUNCHER", package,
        ]);
        let resolved = self.shell(&resolve)?.checked("resolve-activity")?.stdout_text();
        let component = parse_component(&resolved).with_context(|| format!("{package} has no launcher activity"))?;
        let start = command(&[
            "am", "start", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-n", component,
        ]);
        let output = self.shell(&start)?.checked("am start")?;
        let text = format!("{}{}", output.stdout_text(), String::from_utf8_lossy(&output.stderr));
        ensure!(!text.contains("Error"), "am start failed: {}", text.trim());
        Ok(())
    }

    pub fn force_stop(&self, package: &str) -> Result<()> {
        self.shell(&command(&["am", "force-stop", checked_package(package)?]))?.checked("am force-stop")?;
        Ok(())
    }

    /// Installs (or updates) the APK at `apk`. Streams it to the package manager when the device
    /// has `cmd` (Android 7 and later), else pushes it first.
    pub fn install(&self, apk: &Path) -> Result<()> {
        let mut file = File::open(apk).with_context(|| format!("could not open {}", apk.display()))?;
        let size = file.metadata()?.len();
        if self.features()?.iter().any(|f| f == "cmd") {
            let mut stream = self.exec_stream(&format!("cmd package install -r -S {size}"))?;
            std::io::copy(&mut file, &mut stream).context("sending the APK")?;
            stream.flush()?;
            let mut output = String::new();
            (&mut stream).take(MAX_OUTPUT as u64).read_to_string(&mut output)?;
            return check_package_result("install", &output);
        }
        let mut suffix = [0u8; 8];
        getrandom::getrandom(&mut suffix)?;
        let remote = format!("/data/local/tmp/deskway-{}.apk", suffix.iter().map(|b| format!("{b:02x}")).collect::<String>());
        self.push(&mut file, &remote, 0o644)?;
        let installed = self.shell(&format!("pm install -r {}", quote(&remote)));
        let removed = self.shell(&format!("rm -f {}", quote(&remote)));
        let output = installed?;
        removed?;
        check_package_result("install", &format!("{}{}", output.stdout_text(), String::from_utf8_lossy(&output.stderr)))
    }

    pub fn uninstall(&self, package: &str) -> Result<()> {
        let output = self.shell(&command(&["pm", "uninstall", checked_package(package)?]))?;
        check_package_result("uninstall", &format!("{}{}", output.stdout_text(), String::from_utf8_lossy(&output.stderr)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_names_are_checked() {
        assert!(checked_package("com.example.app_2").is_ok());
        for name in ["", "com.x;reboot", "a b", "$(x)", "../x", "a/b"] {
            assert!(checked_package(name).is_err(), "{name}");
        }
    }

    #[test]
    fn packages_are_listed() {
        assert_eq!(parse_packages("package:com.b\npackage:com.a\n\nnoise\n"), ["com.a", "com.b"]);
    }

    #[test]
    fn the_launcher_component_is_the_last_line() {
        let text = "priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false\ncom.android.settings/.Settings\n";
        assert_eq!(parse_component(text), Some("com.android.settings/.Settings"));
        assert_eq!(parse_component("No activity found\n"), None);
        assert_eq!(parse_component(""), None);
    }

    #[test]
    fn package_results_need_success() {
        assert!(check_package_result("install", "Performing Streamed Install\nSuccess\n").is_ok());
        let error = check_package_result("install", "Failure [INSTALL_FAILED_INVALID_APK]\n").unwrap_err();
        assert_eq!(error.to_string(), "install failed: Failure [INSTALL_FAILED_INVALID_APK]");
        assert!(check_package_result("uninstall", "").is_err());
    }
}
