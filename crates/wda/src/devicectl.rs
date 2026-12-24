//! Real iPhones and iPads seen by macOS, through `xcrun devicectl` (Xcode 15 and later).

use std::process::Command;
use std::time::Duration;

use serde_json::Value;

use crate::error::{Error, Result};
use crate::problem::Problem;
use crate::process::{self, Stops};
use crate::InstalledApp;

const TOOL: &str = "xcrun devicectl";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pairing {
    Paired,
    Unpaired,
    Other(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeveloperMode {
    Enabled,
    Disabled,
    /// Not reported, e.g. a device that is not connected now.
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Connection {
    Usb,
    /// Over the network. This crate reaches devices over USB only.
    Network,
    /// Known to this Mac but not connected now.
    None,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppleDevice {
    /// The device's private key; never sent off the host.
    pub udid: String,
    /// CoreDevice's own identifier, which `devicectl` commands take.
    pub identifier: String,
    pub name: String,
    /// iPhone, iPad
    pub kind: String,
    pub pairing: Pairing,
    pub developer_mode: DeveloperMode,
    pub connection: Connection,
}

impl AppleDevice {
    /// The first reason the device cannot run WebDriverAgent yet.
    pub fn problem(&self) -> Option<Problem> {
        if self.pairing != Pairing::Paired {
            Some(Problem::NotPaired)
        } else if self.developer_mode == DeveloperMode::Disabled {
            Some(Problem::DeveloperModeOff)
        } else {
            None
        }
    }
}

pub fn parse_devices(json: &[u8]) -> Result<Vec<AppleDevice>> {
    let v: Value = serde_json::from_slice(json).map_err(|e| Error::Protocol(format!("devicectl JSON: {e}")))?;
    if let Some(outcome) = v.pointer("/info/outcome").and_then(Value::as_str) {
        if outcome != "success" {
            return Err(Error::Protocol(format!("devicectl outcome {outcome}")));
        }
    }
    let devices = v.pointer("/result/devices").and_then(Value::as_array).ok_or_else(|| Error::Protocol("devicectl JSON without result.devices".into()))?;
    Ok(devices.iter().filter_map(device).collect())
}

fn device(d: &Value) -> Option<AppleDevice> {
    let s = |p: &str| d.pointer(p).and_then(Value::as_str).map(str::to_string);
    // Xcode 27 lists simulators here too; `simctl` is what knows and drives them.
    if s("/hardwareProperties/reality").as_deref() == Some("simulated") {
        return None;
    }
    Some(AppleDevice {
        udid: s("/hardwareProperties/udid")?,
        identifier: s("/identifier")?,
        name: s("/deviceProperties/name").unwrap_or_default(),
        kind: s("/hardwareProperties/deviceType").unwrap_or_default(),
        pairing: match s("/connectionProperties/pairingState").as_deref() {
            Some("paired") => Pairing::Paired,
            Some("unpaired") | None => Pairing::Unpaired,
            Some(other) => Pairing::Other(other.to_string()),
        },
        developer_mode: match s("/deviceProperties/developerModeStatus").as_deref() {
            Some("enabled") => DeveloperMode::Enabled,
            Some("disabled") => DeveloperMode::Disabled,
            _ => DeveloperMode::Unknown,
        },
        connection: match s("/connectionProperties/transportType").as_deref() {
            Some("wired") => Connection::Usb,
            Some("localNetwork") => Connection::Network,
            _ => Connection::None,
        },
    })
}

/// Runs devicectl with `args` and returns the JSON it writes (devicectl writes JSON only to a file).
fn devicectl_json(args: &[&str], timeout: Duration) -> Result<Vec<u8>> {
    devicectl_until(args, timeout, &Stops::default())
}

fn devicectl_until(args: &[&str], timeout: Duration, stops: &Stops) -> Result<Vec<u8>> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("out.json");
    let mut cmd = Command::new("xcrun");
    cmd.arg("devicectl").args(args).arg("--json-output").arg(&path);
    process::run_until(TOOL, &mut cmd, timeout, stops)?;
    Ok(std::fs::read(&path)?)
}

/// The devices this Mac knows, connected or not.
pub fn devices() -> Result<Vec<AppleDevice>> {
    parse_devices(&devicectl_json(&["list", "devices"], Duration::from_secs(60))?)
}

/// Installs the app (`.app` or `.ipa`) on the device CoreDevice calls `identifier`.
pub fn install(identifier: &str, app: &std::path::Path, stops: &Stops) -> Result<()> {
    let app = app.to_str().ok_or_else(|| Error::Unsupported("app path is not UTF-8".into()))?;
    devicectl_until(&["device", "install", "app", "--device", identifier, app], Duration::from_secs(600), stops).map(drop)
}

pub fn uninstall(identifier: &str, bundle_id: &str) -> Result<()> {
    devicectl_json(&["device", "uninstall", "app", "--device", identifier, bundle_id], Duration::from_secs(120)).map(drop)
}

/// The apps installed on the device.
pub fn apps(identifier: &str) -> Result<Vec<InstalledApp>> {
    parse_apps(&devicectl_json(&["device", "info", "apps", "--device", identifier], Duration::from_secs(60))?)
}

pub fn parse_apps(json: &[u8]) -> Result<Vec<InstalledApp>> {
    let v: Value = serde_json::from_slice(json).map_err(|e| Error::Protocol(format!("devicectl JSON: {e}")))?;
    let apps = v.pointer("/result/apps").and_then(Value::as_array).ok_or_else(|| Error::Protocol("devicectl JSON without result.apps".into()))?;
    Ok(apps
        .iter()
        .filter_map(|a| {
            let id = a.get("bundleIdentifier")?.as_str()?;
            Some(InstalledApp { bundle_id: id.to_string(), name: a.get("name").and_then(Value::as_str).unwrap_or(id).to_string() })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn real_devices_parse_with_pairing_mode_and_connection() {
        let d = parse_devices(include_bytes!("../tests/fixtures/devicectl-devices.json")).unwrap();
        assert_eq!(d.len(), 3);
        let phone = &d[0];
        assert_eq!(
            (phone.udid.as_str(), phone.kind.as_str(), &phone.pairing, phone.developer_mode, phone.connection),
            ("00008110-001A2B3C4D5E801E", "iPhone", &Pairing::Paired, DeveloperMode::Enabled, Connection::Usb)
        );
        assert_eq!(phone.problem(), None);

        let ipad = &d[1];
        assert_eq!((ipad.connection, ipad.developer_mode, ipad.problem()), (Connection::Network, DeveloperMode::Disabled, Some(Problem::DeveloperModeOff)));

        let new = &d[2];
        assert_eq!((new.connection, new.problem()), (Connection::Usb, Some(Problem::NotPaired)));
    }

    #[test]
    fn installed_apps_parse() {
        let apps = parse_apps(br#"{"info": {"outcome": "success"}, "result": {"apps": [{"bundleIdentifier": "com.example.App", "name": "App", "version": "1.0", "removable": true}, {"bundleIdentifier": "com.example.Nameless"}]}}"#).unwrap();
        assert_eq!(apps, [InstalledApp { bundle_id: "com.example.App".into(), name: "App".into() }, InstalledApp { bundle_id: "com.example.Nameless".into(), name: "com.example.Nameless".into() }]);
    }

    #[test]
    fn a_failed_listing_is_an_error() {
        assert!(parse_devices(br#"{"info": {"outcome": "failed"}, "error": {}}"#).is_err());
    }
}
