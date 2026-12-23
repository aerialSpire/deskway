//! Apps: the installed packages, starting and stopping them, installing and removing them.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::time::Duration;

use anyhow::{bail, ensure, Context, Result};

use crate::quote::{command, quote};
use crate::server::Device;
use crate::shell::{ShellOutput, MAX_OUTPUT};
use crate::stream::Limit;

fn checked_package(name: &str) -> Result<&str> {
    let valid = !name.is_empty()
        && name.len() <= 255
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_');
    ensure!(valid, "invalid package name {name:?}");
    Ok(name)
}

/// How long the package manager may take over an APK it was sent: it checks and compiles it
/// without a word.
const INSTALL_STALL: Duration = Duration::from_secs(180);

/// `am start` says `Error: …` when nothing was started, and exits with 0 on some versions.
fn started(output: &ShellOutput) -> bool {
    let error = |text: &[u8]| String::from_utf8_lossy(text).lines().any(|l| l.trim_start().starts_with("Error"));
    output.success() && !error(&output.stdout) && !error(&output.stderr)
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
        ensure!(started(&self.shell(&start)?), "{package} could not be started");
        Ok(())
    }

    /// Opens `url` in the app the device has for it. An error when it has none.
    pub fn open_url(&self, url: &str) -> Result<()> {
        let view = command(&["am", "start", "-a", "android.intent.action.VIEW", "-d", url]);
        ensure!(started(&self.shell(&view)?), "no app on the device opens this address");
        Ok(())
    }

    pub fn force_stop(&self, package: &str) -> Result<()> {
        self.shell(&command(&["am", "force-stop", checked_package(package)?]))?.checked("am force-stop")?;
        Ok(())
    }

    /// Installs (or updates) the APK at `apk`. Streams it to the package manager when the device
    /// has `cmd` (Android 7 and later), else pushes it first.
    pub fn install(&self, apk: &Path) -> Result<()> {
        let mut file = File::open(apk).context("could not open the APK")?;
        let size = file.metadata()?.len();
        if self.features()?.iter().any(|f| f == "cmd") {
            let mut stream = self.exec_stream(&format!("cmd package install -r -S {size}"), Limit::Stall(INSTALL_STALL))?;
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
        let installed = self.shell_within(&format!("pm install -r {}", quote(&remote)), INSTALL_STALL);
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
    fn a_start_that_reports_an_error_did_not_start() {
        let said = |status, stdout: &str, stderr: &str| started(&ShellOutput { status, stdout: stdout.into(), stderr: stderr.into() });
        assert!(said(0, "Starting: Intent { act=android.intent.action.VIEW dat=https://a/Error }\n", ""));
        assert!(said(0, "Starting: Intent { }\n", "Warning: Activity not started, its current task has been brought to the front\n"));
        assert!(!said(0, "Starting: Intent { }\n", "Error: Activity not started, unable to resolve Intent { }\n"));
        assert!(!said(1, "", ""));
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
