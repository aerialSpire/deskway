//! `deskway-host android status|setup`: what this host needs to reach Android devices over ADB,
//! what it finds, and fetching scrcpy-server ahead of the first screen.

use std::path::Path;

use adb::{find_adb, scrcpy, Adb, DeviceState};
use anyhow::{bail, Result};

use crate::i18n::{t, tf};

/// Runs `args` (after `android`) with scrcpy-server kept in `cache`; the lines to print.
pub fn run(cache: &Path, args: &[String]) -> Result<Vec<String>> {
    match args.first().map(String::as_str) {
        Some("status") => Ok(status(cache)),
        Some("setup") => {
            scrcpy::ensure_server(cache)?;
            Ok(vec![tf("android.scrcpy_saved", &[("version", scrcpy::VERSION.into())])])
        }
        _ => bail!(t("android.usage")),
    }
}

fn status(cache: &Path) -> Vec<String> {
    let mut lines = vec![match find_adb(None) {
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
    lines.push(if scrcpy::is_cached(cache) { tf("android.scrcpy_ready", &version) } else { tf("android.scrcpy_later", &version) });
    lines
}
