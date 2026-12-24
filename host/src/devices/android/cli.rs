//! `deskway-host android …`: what this host needs to reach Android devices over ADB and what it
//! finds, fetching what is missing ahead of its first use, and wireless debugging. All of it is
//! the person's to do on the computer itself; no AI tool reaches it.

use std::path::Path;

use adb::{find_adb, platform_tools, scrcpy, Adb, DeviceState};
use anyhow::{bail, Result};

use crate::i18n::{t, tf};

/// Runs `args` (after `android`) with what is downloaded kept in `dir`; the lines to print.
pub fn run(dir: &Path, args: &[String]) -> Result<Vec<String>> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args[..] {
        ["status"] => Ok(status(dir)),
        ["setup"] => setup(dir),
        ["setup", "--install-adb"] => bail!(tf("android.adb_terms", &[("url", platform_tools::TERMS.into())])),
        ["setup", "--install-adb", "--accept-sdk-license"] => {
            let path = platform_tools::install(dir)?;
            Adb::default().ensure_running(Some(&path))?;
            let mut lines = vec![tf("android.adb_installed", &[("path", path.display().to_string())])];
            lines.extend(setup(dir)?);
            Ok(lines)
        }
        ["pair", address, code] => wireless(Adb::default().pair(address, code)?, "Successfully paired", "android.paired"),
        ["connect", address] => {
            wireless(Adb::default().connect(address)?, "connected to", "android.connected")
        }
        ["disconnect", address] => {
            Adb::default().disconnect(address)?;
            Ok(vec![t("android.disconnected")])
        }
        _ => bail!(t("android.usage")),
    }
}

fn setup(dir: &Path) -> Result<Vec<String>> {
    scrcpy::SERVER.fetch(dir)?;
    Ok(vec![tf("android.scrcpy_saved", &[("version", scrcpy::VERSION.into())])])
}

/// The outcome of a wireless request: the ADB server accepts one that then fails, and says so
/// only in its `answer`.
fn wireless(answer: String, success: &str, done: &str) -> Result<Vec<String>> {
    if !answer.contains(success) || answer.starts_with("failed") {
        bail!("{}", answer.trim());
    }
    Ok(vec![t(done)])
}

fn status(dir: &Path) -> Vec<String> {
    let mut lines = vec![match platform_tools::installed(dir).or_else(|| find_adb(None)) {
        Some(path) => tf("android.adb", &[("path", path.display().to_string())]),
        None => t("android.no_adb"),
    }];
    let adb = Adb::default();
    match adb.version() {
        Ok(version) => {
            lines.push(tf("android.server", &[("version", version.to_string())]));
            let devices = adb.devices().unwrap_or_default();
            if devices.is_empty() {
                lines.push(t("android.no_devices"));
            }
            for d in devices {
                let state = t(match d.state {
                    DeviceState::Online => "device.state.ready",
                    DeviceState::Unauthorized => "device.state.unauthorized",
                    DeviceState::Offline => "device.state.offline",
                    DeviceState::Recovery | DeviceState::Other(_) => "device.state.failed",
                });
                let name = d.model.as_deref().unwrap_or("Android").replace('_', " ");
                lines.push(tf("android.device", &[("name", name), ("state", state)]));
            }
        }
        Err(_) => lines.push(t("android.no_server")),
    }
    let version = [("version", scrcpy::VERSION.to_string())];
    lines.push(tf(if scrcpy::SERVER.stored(dir).is_some() { "android.scrcpy_ready" } else { "android.scrcpy_later" }, &version));
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wireless_request_that_failed_is_an_error() {
        let connect = |answer: &str| wireless(answer.into(), "connected to", "android.connected");
        assert!(connect("connected to 192.0.2.1:5555").is_ok());
        assert!(connect("already connected to 192.0.2.1:5555").is_ok());
        assert!(connect("failed to connect to 192.0.2.1:5555").is_err());
        assert!(connect("cannot connect to 192.0.2.1:5555: Connection refused").is_err());
        let pair = |answer: &str| wireless(answer.into(), "Successfully paired", "android.paired");
        assert!(pair("Successfully paired to 192.0.2.1:37000 [guid=adb-x]").is_ok());
        assert!(pair("Failed: Wrong password or connection was dropped.").is_err());
    }

    #[test]
    fn adb_is_not_installed_without_accepting_the_terms() {
        let dir = tempfile::tempdir().unwrap();
        let args = ["setup".to_string(), "--install-adb".into()];
        assert!(run(dir.path(), &args).unwrap_err().to_string().contains(platform_tools::TERMS));
        assert!(std::fs::read_dir(dir.path()).unwrap().next().is_none());
    }
}
