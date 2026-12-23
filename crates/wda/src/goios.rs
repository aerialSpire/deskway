//! go-ios (MIT, https://github.com/danielpaulus/go-ios) as an on-demand tool for real devices on
//! Windows and Linux, where there is no Xcode: it starts an already installed and signed
//! WebDriverAgent (`ios runwda`) and, for iOS 17 and later, the tunnel that needs
//! (`ios tunnel start --userspace`).
//!
//! Port forwarding is `usbmux::Forward`, not `ios forward`: go-ios listens on all interfaces
//! (0.0.0.0), which would offer the unauthenticated WebDriverAgent to the whole network.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::artifact::{self, Artifact};
use crate::error::{Error, Result};
use crate::process::{self, Service};
use crate::xcodebuild::{self, Ports, Target, WdaRun};
use crate::InstalledApp;

const TOOL: &str = "go-ios";

/// go-ios v1.3.2 (2026-08-11). The mac archive holds one universal binary, the Linux archive one
/// per architecture.
pub const GO_IOS_MAC: Artifact = Artifact {
    name: "go-ios-1.3.2-mac.zip",
    url: "https://github.com/danielpaulus/go-ios/releases/download/v1.3.2/go-ios-mac.zip",
    sha256: "100f225bfdd039081bcbdaf45029df3e67032673f3e0ca1fa3c050898c230c57",
    license: "MIT",
};
pub const GO_IOS_LINUX: Artifact = Artifact {
    name: "go-ios-1.3.2-linux.zip",
    url: "https://github.com/danielpaulus/go-ios/releases/download/v1.3.2/go-ios-linux.zip",
    sha256: "a55fdb4c507391c0548252e01d1deb6ae3c7fd99cfbce842c6f80569cc125604",
    license: "MIT",
};
pub const GO_IOS_WINDOWS: Artifact = Artifact {
    name: "go-ios-1.3.2-win.zip",
    url: "https://github.com/danielpaulus/go-ios/releases/download/v1.3.2/go-ios-win.zip",
    sha256: "939c6bcaafed183a92afb9f79cc11b1f935fa6389bfc94d3902e3f52c4dff3fe",
    license: "MIT",
};

/// The archive and the binary inside it for the platform this runs on.
fn for_this_platform() -> Result<(&'static Artifact, &'static str)> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", _) => Ok((&GO_IOS_MAC, "ios")),
        ("windows", "x86_64") => Ok((&GO_IOS_WINDOWS, "ios.exe")),
        ("linux", "x86_64") => Ok((&GO_IOS_LINUX, "ios-amd64")),
        ("linux", "aarch64") => Ok((&GO_IOS_LINUX, "ios-arm64")),
        (os, arch) => Err(Error::Unsupported(format!("go-ios has no build for {os} {arch}"))),
    }
}

/// The port go-ios's tunnel agent reports tunnels on, on 127.0.0.1.
pub const TUNNEL_INFO_PORT: u16 = 28100;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct GoIosDevice {
    #[serde(rename = "Udid")]
    pub udid: String,
    #[serde(rename = "ProductType", default)]
    pub product_type: String,
    #[serde(rename = "ProductVersion", default)]
    pub os_version: String,
    #[serde(rename = "ConnectionType", default)]
    pub connection: String,
}

/// `ios apps --list`: one app a line, `<bundle id> <name> <version>`.
pub fn parse_apps(text: &[u8]) -> Result<Vec<InstalledApp>> {
    Ok(String::from_utf8_lossy(text)
        .lines()
        .filter_map(|l| {
            let mut words = l.split_whitespace();
            let id = words.next()?.to_string();
            let rest: Vec<&str> = words.collect();
            // The last word is the version; what is between is the name.
            let name = if rest.len() > 1 { rest[..rest.len() - 1].join(" ") } else { id.clone() };
            Some(InstalledApp { bundle_id: id, name })
        })
        .collect())
}

pub fn parse_list(json: &[u8]) -> Result<Vec<GoIosDevice>> {
    #[derive(Deserialize)]
    struct List {
        #[serde(rename = "deviceList")]
        devices: Vec<GoIosDevice>,
    }
    serde_json::from_slice::<List>(json).map(|l| l.devices).map_err(|e| Error::Protocol(format!("go-ios list: {e}")))
}

/// The tunnels go-ios's agent reports, as `GET /tunnels` returns them.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct GoIosTunnel {
    pub udid: String,
    pub address: String,
    #[serde(rename = "rsdPort")]
    pub rsd_port: u16,
    #[serde(rename = "userspaceTun", default)]
    pub userspace: bool,
}

pub fn parse_tunnels(json: &[u8]) -> Result<Vec<GoIosTunnel>> {
    serde_json::from_slice(json).map_err(|e| Error::Protocol(format!("go-ios tunnels: {e}")))
}

pub struct GoIos {
    binary: PathBuf,
}

impl GoIos {
    /// go-ios fetched, checked and unpacked under `dir` (once).
    pub fn install(dir: &Path) -> Result<Self> {
        let (artifact, name) = for_this_platform()?;
        let unpacked = dir.join(artifact.name.trim_end_matches(".zip"));
        let binary = unpacked.join(name);
        if !binary.is_file() {
            let archive = artifact::fetch(artifact, dir)?;
            artifact::unpack_zip(&archive, &unpacked)?;
        }
        Ok(Self { binary })
    }

    /// go-ios as `install` left it under `dir`; `None` when it is not there (nothing is fetched).
    pub fn installed(dir: &Path) -> Option<Self> {
        let (artifact, name) = for_this_platform().ok()?;
        let binary = dir.join(artifact.name.trim_end_matches(".zip")).join(name);
        binary.is_file().then_some(Self { binary })
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(&self.binary);
        cmd.args(args);
        cmd
    }

    /// Devices connected over USB or the network, as go-ios sees them through usbmuxd.
    pub fn list(&self) -> Result<Vec<GoIosDevice>> {
        parse_list(&process::run(TOOL, &mut self.command(&["list", "--details"]), Duration::from_secs(30))?)
    }

    /// The user apps installed on the device `udid`.
    pub fn apps(&self, udid: &str) -> Result<Vec<InstalledApp>> {
        parse_apps(&process::run(TOOL, &mut self.command(&["apps", "--list", &format!("--udid={udid}")]), Duration::from_secs(60))?)
    }

    pub fn install_app(&self, udid: &str, app: &Path) -> Result<()> {
        let app = app.to_str().ok_or_else(|| Error::Unsupported("app path is not UTF-8".into()))?;
        process::run(TOOL, &mut self.command(&["install", &format!("--path={app}"), &format!("--udid={udid}")]), Duration::from_secs(600)).map(drop)
    }

    pub fn uninstall_app(&self, udid: &str, bundle_id: &str) -> Result<()> {
        process::run(TOOL, &mut self.command(&["uninstall", bundle_id, &format!("--udid={udid}")]), Duration::from_secs(120)).map(drop)
    }

    /// Starts go-ios's userspace tunnel for an iOS 17+ device and waits until it is up. The pair
    /// record go-ios creates is kept in `records`. Runs for as long as the returned service lives.
    pub fn start_tunnel(&self, udid: &str, records: &Path, timeout: Duration) -> Result<Service> {
        let records = records.to_str().ok_or_else(|| Error::Unsupported("pair record path is not UTF-8".into()))?;
        let mut cmd = self.command(&["tunnel", "start", "--userspace", &format!("--udid={udid}"), &format!("--pair-record-path={records}"), &format!("--tunnel-info-port={TUNNEL_INFO_PORT}")]);
        let mut service = Service::start(TOOL, &mut cmd)?;
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(2)).build();
        let deadline = Instant::now() + timeout;
        loop {
            let up = agent
                .get(&format!("http://127.0.0.1:{TUNNEL_INFO_PORT}/tunnels"))
                .call()
                .ok()
                .and_then(|r| r.into_string().ok())
                .and_then(|body| parse_tunnels(body.as_bytes()).ok())
                .is_some_and(|tunnels| tunnels.iter().any(|t| crate::same_udid(&t.udid, udid)));
            if up {
                return Ok(service);
            }
            if !service.is_running() {
                // Reads to the end of the output, which gives the typed failure.
                return Err(service.wait_for(Duration::from_secs(1), |_| None::<()>).unwrap_err());
            }
            if Instant::now() >= deadline {
                return Err(Error::Timeout("the go-ios tunnel"));
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    /// Starts WebDriverAgent that is already installed on the device (built and signed on a Mac
    /// with the same signing) and waits until it serves.
    pub fn run_wda(&self, target: &Target, ports: Ports) -> Result<WdaRun> {
        let Target::Device { udid, signing, .. } = target else {
            return Err(Error::Unsupported("go-ios runs WebDriverAgent on real devices; simulators use xcodebuild".into()));
        };
        let runner = format!("{}.xctrunner", signing.runner_bundle_id());
        let mut args = vec!["runwda".to_string(), format!("--bundleid={runner}"), format!("--testrunnerbundleid={runner}"), "--xctestconfig=WebDriverAgentRunner.xctest".into(), format!("--udid={udid}")];
        args.extend(xcodebuild::wda_env(target, ports).into_iter().map(|(k, v)| format!("--env={k}={v}")));
        let mut cmd = Command::new(&self.binary);
        cmd.args(&args);
        let mut service = Service::start(TOOL, &mut cmd)?;
        let server_url = service.wait_for(Duration::from_secs(180), |line| xcodebuild::server_url(line).map(str::to_string))?;
        Ok(WdaRun { service, server_url, ports })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_supported_platform_has_a_pinned_build() {
        let (artifact, binary) = for_this_platform().unwrap();
        assert!(artifact.url.starts_with("https://github.com/danielpaulus/go-ios/releases/download/v1.3.2/"));
        assert_eq!(artifact.sha256.len(), 64);
        assert!(!binary.is_empty());
    }

    #[test]
    fn the_device_list_and_tunnels_parse() {
        let devices = parse_list(br#"{"deviceList":[{"Udid":"00008110-001A2B3C4D5E801E","ProductName":"iPhone OS","ProductType":"iPhone14,2","ProductVersion":"17.4.1","ConnectionType":"USB"}]}"#).unwrap();
        assert_eq!(devices, [GoIosDevice { udid: "00008110-001A2B3C4D5E801E".into(), product_type: "iPhone14,2".into(), os_version: "17.4.1".into(), connection: "USB".into() }]);
        let tunnels = parse_tunnels(br#"[{"address":"fd2e:96b4:ab1b::1","rsdPort":58783,"udid":"00008110-001A2B3C4D5E801E","userspaceTun":true,"userspaceTunPort":60105}]"#).unwrap();
        assert_eq!(tunnels[0].rsd_port, 58783);
        assert!(tunnels[0].userspace);
        let apps = parse_apps(b"com.example.App My App 1.2\ncom.example.Bare\n").unwrap();
        assert_eq!(apps, [InstalledApp { bundle_id: "com.example.App".into(), name: "My App".into() }, InstalledApp { bundle_id: "com.example.Bare".into(), name: "com.example.Bare".into() }]);
    }
}
