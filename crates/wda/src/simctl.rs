//! iOS simulators through `xcrun simctl` (macOS with Xcode). Lists are read from simctl's JSON
//! output (`-j`). Erasing and deleting a simulator take a `Confirm` made for that simulator.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::Deserialize;

use crate::error::{Error, Result};
use crate::process::{self, Stops};
use crate::InstalledApp;

const TOOL: &str = "xcrun simctl";
/// Most simctl commands answer in seconds; installing a large app takes longer.
const TIMEOUT: Duration = Duration::from_secs(120);
/// A simulator that does not show its screen by then is booting or stuck.
const SCREENSHOT_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Runtime {
    pub identifier: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(rename = "isAvailable", default)]
    pub available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct DeviceType {
    pub identifier: String,
    pub name: String,
    #[serde(rename = "productFamily", default)]
    pub product_family: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SimState {
    Shutdown,
    Booting,
    Booted,
    ShuttingDown,
    Creating,
    Other(String),
}

impl<'de> Deserialize<'de> for SimState {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        Ok(match String::deserialize(d)?.as_str() {
            "Shutdown" => Self::Shutdown,
            "Booting" => Self::Booting,
            "Booted" => Self::Booted,
            "Shutting Down" => Self::ShuttingDown,
            "Creating" => Self::Creating,
            other => Self::Other(other.to_string()),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Simulator {
    /// The simulator's private key; never sent off the host.
    pub udid: String,
    pub name: String,
    pub state: SimState,
    #[serde(rename = "deviceTypeIdentifier", default)]
    pub device_type: Option<String>,
    #[serde(rename = "isAvailable", default)]
    pub available: bool,
    /// The runtime identifier simctl groups the simulator under.
    #[serde(skip)]
    pub runtime: String,
}

/// Leave to erase or delete one simulator; made on purpose for that simulator and used once.
#[derive(Debug)]
pub struct Confirm {
    udid: String,
}

impl Confirm {
    /// The caller has decided that the simulator `udid` and all its data may be destroyed.
    pub fn destroying(udid: &str) -> Self {
        Self { udid: udid.to_string() }
    }
}

pub fn parse_runtimes(json: &[u8]) -> Result<Vec<Runtime>> {
    #[derive(Deserialize)]
    struct List {
        runtimes: Vec<Runtime>,
    }
    Ok(parse::<List>(json)?.runtimes)
}

pub fn parse_device_types(json: &[u8]) -> Result<Vec<DeviceType>> {
    #[derive(Deserialize)]
    struct List {
        devicetypes: Vec<DeviceType>,
    }
    Ok(parse::<List>(json)?.devicetypes)
}

pub fn parse_devices(json: &[u8]) -> Result<Vec<Simulator>> {
    #[derive(Deserialize)]
    struct List {
        devices: std::collections::BTreeMap<String, Vec<Simulator>>,
    }
    Ok(parse::<List>(json)?
        .devices
        .into_iter()
        .flat_map(|(runtime, sims)| sims.into_iter().map(move |s| Simulator { runtime: runtime.clone(), ..s }))
        .collect())
}

fn parse<T: serde::de::DeserializeOwned>(json: &[u8]) -> Result<T> {
    serde_json::from_slice(json).map_err(|e| Error::Protocol(format!("simctl JSON: {e}")))
}

fn simctl(args: &[&str], timeout: Duration) -> Result<Vec<u8>> {
    simctl_until(args, timeout, &Stops::default())
}

fn simctl_until(args: &[&str], timeout: Duration, stops: &Stops) -> Result<Vec<u8>> {
    process::run_until(TOOL, Command::new("xcrun").arg("simctl").args(args), timeout, stops)
}

fn simctl_text(args: &[&str]) -> Result<String> {
    Ok(String::from_utf8_lossy(&simctl(args, TIMEOUT)?).trim().to_string())
}

pub fn runtimes() -> Result<Vec<Runtime>> {
    parse_runtimes(&simctl(&["list", "runtimes", "-j"], TIMEOUT)?)
}

pub fn device_types() -> Result<Vec<DeviceType>> {
    parse_device_types(&simctl(&["list", "devicetypes", "-j"], TIMEOUT)?)
}

pub fn devices() -> Result<Vec<Simulator>> {
    parse_devices(&simctl(&["list", "devices", "-j"], TIMEOUT)?)
}

/// Creates a simulator and returns its UDID.
pub fn create(name: &str, device_type: &str, runtime: &str) -> Result<String> {
    let udid = simctl_text(&["create", name, device_type, runtime])?;
    if udid.is_empty() {
        return Err(Error::Protocol("simctl create printed no UDID".into()));
    }
    Ok(udid)
}

/// Boots the simulator if needed and waits until it has finished booting.
pub fn boot(udid: &str, timeout: Duration) -> Result<()> {
    simctl(&["bootstatus", udid, "-b"], timeout).map(drop)
}

pub fn shutdown(udid: &str) -> Result<()> {
    match simctl(&["shutdown", udid], TIMEOUT) {
        // simctl refuses to shut down a simulator that is not running; the wanted state holds.
        Err(Error::ToolFailed { output, .. }) if output.contains("current state: Shutdown") => Ok(()),
        other => other.map(drop),
    }
}

/// Resets the simulator's content and settings. It must be shut down.
pub fn erase(confirm: Confirm) -> Result<()> {
    simctl(&["erase", &confirm.udid], TIMEOUT).map(drop)
}

pub fn delete(confirm: Confirm) -> Result<()> {
    simctl(&["delete", &confirm.udid], TIMEOUT).map(drop)
}

pub fn install(udid: &str, app: &Path, stops: &Stops) -> Result<()> {
    let app = app.to_str().ok_or_else(|| Error::Unsupported("app path is not UTF-8".into()))?;
    simctl_until(&["install", udid, app], Duration::from_secs(600), stops).map(drop)
}

pub fn uninstall(udid: &str, bundle_id: &str) -> Result<()> {
    simctl(&["uninstall", udid, bundle_id], TIMEOUT).map(drop)
}

/// The apps installed on the simulator, system apps included.
pub fn apps(udid: &str) -> Result<Vec<InstalledApp>> {
    // simctl prints an old-style property list; plutil turns it into JSON.
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("apps.plist");
    std::fs::write(&path, simctl(&["listapps", udid], TIMEOUT)?)?;
    let json = process::run("plutil", Command::new("plutil").args(["-convert", "json", "-o", "-"]).arg(&path), TIMEOUT)?;
    parse_apps(&json)
}

/// `listapps` as JSON: an object of bundle ids to their Info.plist keys.
pub fn parse_apps(json: &[u8]) -> Result<Vec<InstalledApp>> {
    let v: serde_json::Value = parse(json)?;
    let apps = v.as_object().ok_or_else(|| Error::Protocol("listapps is not an object".into()))?;
    Ok(apps
        .iter()
        .map(|(id, info)| {
            let name = ["CFBundleDisplayName", "CFBundleName"].iter().find_map(|k| info.get(*k).and_then(|n| n.as_str())).unwrap_or(id);
            InstalledApp { bundle_id: id.clone(), name: name.to_string() }
        })
        .collect())
}

/// The folder on this Mac that holds an installed app's data on the simulator (its Documents,
/// Library and tmp).
pub fn data_container(udid: &str, bundle_id: &str) -> Result<PathBuf> {
    let path = PathBuf::from(simctl_text(&["get_app_container", udid, bundle_id, "data"])?);
    if !path.is_absolute() {
        return Err(Error::Protocol("simctl named no app container".into()));
    }
    Ok(path)
}

/// The newest `lines` lines of the simulator's system log from the last few minutes.
pub fn log_tail(udid: &str, lines: usize, stops: &Stops) -> Result<Vec<String>> {
    let out = simctl_until(&["spawn", udid, "log", "show", "--last", "5m", "--style", "compact"], TIMEOUT, stops)?;
    let text = String::from_utf8_lossy(&out);
    let all: Vec<&str> = text.lines().collect();
    Ok(all[all.len().saturating_sub(lines)..].iter().map(|l| l.to_string()).collect())
}

/// A PNG of the simulator's screen.
pub fn screenshot(udid: &str) -> Result<Vec<u8>> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("screen.png");
    let target = path.to_str().ok_or_else(|| Error::Unsupported("temp path is not UTF-8".into()))?;
    simctl(&["io", udid, "screenshot", "--type=png", target], SCREENSHOT_TIMEOUT)?;
    Ok(std::fs::read(&path)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtimes_and_device_types_parse() {
        let r = parse_runtimes(include_bytes!("../tests/fixtures/simctl-runtimes.json")).unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!((r[0].identifier.as_str(), r[0].version.as_str(), r[0].platform.as_deref(), r[0].available), ("com.apple.CoreSimulator.SimRuntime.iOS-17-5", "17.5", Some("iOS"), true));
        let t = parse_device_types(include_bytes!("../tests/fixtures/simctl-devicetypes.json")).unwrap();
        assert_eq!(t.iter().map(|t| (t.name.as_str(), t.product_family.as_deref())).collect::<Vec<_>>(), [("iPhone 15", Some("iPhone")), ("iPad Pro 11-inch (M4)", Some("iPad"))]);
    }

    #[test]
    fn devices_carry_their_runtime_and_state() {
        let d = parse_devices(include_bytes!("../tests/fixtures/simctl-devices.json")).unwrap();
        let summary: Vec<(&str, &SimState, bool, &str)> = d.iter().map(|s| (s.name.as_str(), &s.state, s.available, s.runtime.as_str())).collect();
        assert_eq!(
            summary,
            [
                ("iPhone 14", &SimState::ShuttingDown, false, "com.apple.CoreSimulator.SimRuntime.iOS-16-4"),
                ("iPhone 15", &SimState::Booted, true, "com.apple.CoreSimulator.SimRuntime.iOS-17-5"),
                ("iPad Pro 11-inch (M4)", &SimState::Shutdown, true, "com.apple.CoreSimulator.SimRuntime.iOS-17-5"),
            ]
        );
        assert_eq!(d[1].device_type.as_deref(), Some("com.apple.CoreSimulator.SimDeviceType.iPhone-15"));
    }

    #[test]
    fn installed_apps_are_named_by_their_display_name() {
        let apps = parse_apps(br#"{"com.apple.Preferences": {"CFBundleDisplayName": "Settings", "CFBundleName": "Preferences", "ApplicationType": "System"}, "com.example.App": {"CFBundleName": "App"}, "com.example.Bare": {}}"#).unwrap();
        let names: Vec<(&str, &str)> = apps.iter().map(|a| (a.bundle_id.as_str(), a.name.as_str())).collect();
        assert_eq!(names, [("com.apple.Preferences", "Settings"), ("com.example.App", "App"), ("com.example.Bare", "com.example.Bare")]);
    }

    #[test]
    fn simctl_is_reported_missing_off_macos() {
        if cfg!(target_os = "macos") {
            return;
        }
        assert!(matches!(devices(), Err(Error::ToolMissing(TOOL))));
    }
}
