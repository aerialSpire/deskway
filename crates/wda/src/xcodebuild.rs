//! Building and running WebDriverAgent with `xcodebuild` on the user's Mac: `build-for-testing`
//! once, then `test-without-building` keeps WDA running for as long as the process lives.
//! Real devices are signed with the user's own team and bundle id prefix; simulators need no
//! signing.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use artifact::Artifact;

use crate::error::{Error, Result};
use crate::process::{self, Service};

const TOOL: &str = "xcodebuild";
/// A first build compiles all of WDA; on a slow Mac that takes many minutes.
const BUILD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// From launch to WDA's server line. The first launch on a device installs the runner.
const START_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// The user's signing for real devices.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signing {
    /// The Apple development team ID (10 characters), from Xcode > Settings > Accounts.
    pub team_id: String,
    /// A reverse-DNS prefix of the user's own, e.g. `com.example.deskway`. Free accounts cannot
    /// sign WDA's default `com.facebook` id.
    pub bundle_prefix: String,
}

impl Signing {
    pub(crate) fn runner_bundle_id(&self) -> String {
        format!("{}.WebDriverAgentRunner", self.bundle_prefix)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    Simulator { udid: String },
    /// `loopback_only` binds WDA to the device's loopback interface, so it can be reached only
    /// through a USB forward and not over the device's Wi-Fi. A CoreDevice tunnel needs it off.
    Device { udid: String, signing: Signing, loopback_only: bool },
}

/// The ports WDA listens on, on the device (a simulator shares the Mac's).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ports {
    pub wda: u16,
    pub mjpeg: u16,
}

impl Default for Ports {
    fn default() -> Self {
        Self { wda: crate::client::DEFAULT_PORT, mjpeg: crate::mjpeg::DEFAULT_PORT }
    }
}

fn common_args(action: &str, project: &Path, target: &Target, derived_data: &Path) -> Vec<String> {
    let destination = match target {
        Target::Simulator { udid } => format!("platform=iOS Simulator,id={udid}"),
        Target::Device { udid, .. } => format!("id={udid}"),
    };
    let mut args: Vec<String> = vec![
        action.into(),
        "-project".into(),
        project.join("WebDriverAgent.xcodeproj").display().to_string(),
        "-scheme".into(),
        "WebDriverAgentRunner".into(),
        "-destination".into(),
        destination,
        "-derivedDataPath".into(),
        derived_data.display().to_string(),
    ];
    if let Target::Device { signing, .. } = target {
        args.extend([
            "-allowProvisioningUpdates".into(),
            "-allowProvisioningDeviceRegistration".into(),
            format!("DEVELOPMENT_TEAM={}", signing.team_id),
            "CODE_SIGN_STYLE=Automatic".into(),
            "CODE_SIGN_IDENTITY=Apple Development".into(),
            format!("PRODUCT_BUNDLE_IDENTIFIER={}", signing.runner_bundle_id()),
        ]);
    }
    args
}

/// The environment WDA reads at launch: its ports, its bundle id and the interface it binds.
pub(crate) fn wda_env(target: &Target, ports: Ports) -> Vec<(String, String)> {
    let mut env = vec![("USE_PORT".to_string(), ports.wda.to_string()), ("MJPEG_SERVER_PORT".to_string(), ports.mjpeg.to_string())];
    match target {
        // A simulator shares the Mac's network: without this WDA would listen on the Mac's LAN.
        Target::Simulator { .. } => env.push(("USE_IP".into(), "127.0.0.1".into())),
        Target::Device { signing, loopback_only, .. } => {
            env.push(("WDA_PRODUCT_BUNDLE_IDENTIFIER".into(), signing.runner_bundle_id()));
            if *loopback_only {
                env.push(("USE_IP".into(), "127.0.0.1".into()));
            }
        }
    }
    env
}

/// `wda_env` for xcodebuild: the scheme expands `$(USE_PORT)` and the others from xcodebuild's
/// environment, and the `TEST_RUNNER_` copies reach the runner directly.
fn run_env(target: &Target, ports: Ports) -> Vec<(String, String)> {
    let mut env = wda_env(target, ports);
    let prefixed: Vec<(String, String)> = env.iter().map(|(k, v)| (format!("TEST_RUNNER_{k}"), v.clone())).collect();
    env.extend(prefixed);
    env
}

/// appium/WebDriverAgent v16.15.3 (2026-10-16, BSD-3-Clause), the source archive GitHub generates
/// for the tag.
const WDA_SOURCE: Artifact = Artifact {
    name: "WebDriverAgent-16.15.3.zip",
    url: "https://github.com/appium/WebDriverAgent/archive/refs/tags/v16.15.3.zip",
    sha256: "df5683539fe4f051756408fb2468c8e960ede5e55eb01dd4be1e86961e48afab",
};

/// The folder that holds `WebDriverAgent.xcodeproj`, its source fetched into `dir` first unless it
/// is there.
pub fn source(dir: &Path) -> Result<PathBuf> {
    let project = WDA_SOURCE.unpack(dir)?.join("WebDriverAgent-16.15.3");
    if !project.join("WebDriverAgent.xcodeproj").is_dir() {
        return Err(Error::Protocol(format!("{} has no WebDriverAgent.xcodeproj", WDA_SOURCE.name)));
    }
    Ok(project)
}

/// Compiles WDA for `target` into `derived_data`. `project` is the folder from [`source`].
pub fn build(project: &Path, target: &Target, derived_data: &Path) -> Result<()> {
    process::run(TOOL, Command::new("xcodebuild").args(common_args("build-for-testing", project, target, derived_data)), BUILD_TIMEOUT).map(drop)
}

/// WebDriverAgent running on a simulator or device. It stops when dropped.
pub struct WdaRun {
    pub(crate) service: Service,
    /// The URL WDA printed; for a device it names the device's own address.
    pub server_url: String,
    pub ports: Ports,
}

impl WdaRun {
    pub fn is_running(&mut self) -> bool {
        self.service.is_running()
    }

    /// The output lines kept so far, for diagnosis.
    pub fn recent_output(&self) -> Vec<String> {
        self.service.recent_output()
    }
}

/// Starts WDA built by `build` and waits until it serves.
pub fn run(project: &Path, target: &Target, derived_data: &Path, ports: Ports) -> Result<WdaRun> {
    let mut cmd = Command::new("xcodebuild");
    cmd.args(common_args("test-without-building", project, target, derived_data)).envs(run_env(target, ports));
    let mut service = Service::start(TOOL, &mut cmd)?;
    let server_url = service.wait_for(START_TIMEOUT, |line| server_url(line).map(str::to_string))?;
    Ok(WdaRun { service, server_url, ports })
}

/// The URL in WDA's `ServerURLHere->…<-ServerURLHere` line.
pub fn server_url(line: &str) -> Option<&str> {
    let start = line.find("ServerURLHere->")? + "ServerURLHere->".len();
    let len = line[start..].find("<-ServerURLHere")?;
    Some(&line[start..start + len]).filter(|u| !u.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::problem::Problem;

    fn device() -> Target {
        Target::Device { udid: "00008110-001A2B3C4D5E801E".into(), signing: Signing { team_id: "ABCDE12345".into(), bundle_prefix: "com.example.deskway".into() }, loopback_only: true }
    }

    #[test]
    fn device_builds_are_signed_with_the_users_team_and_prefix() {
        let args = common_args("build-for-testing", Path::new("/w/WebDriverAgent-16.15.3"), &device(), Path::new("/w/dd"));
        assert_eq!(&args[..7], ["build-for-testing", "-project", &Path::new("/w/WebDriverAgent-16.15.3").join("WebDriverAgent.xcodeproj").display().to_string(), "-scheme", "WebDriverAgentRunner", "-destination", "id=00008110-001A2B3C4D5E801E"]);
        for want in ["-allowProvisioningUpdates", "DEVELOPMENT_TEAM=ABCDE12345", "PRODUCT_BUNDLE_IDENTIFIER=com.example.deskway.WebDriverAgentRunner"] {
            assert!(args.iter().any(|a| a == want), "{want} missing from {args:?}");
        }
        let sim = common_args("test-without-building", Path::new("/w"), &Target::Simulator { udid: "SIM".into() }, Path::new("/dd"));
        assert!(sim.contains(&"platform=iOS Simulator,id=SIM".to_string()));
        assert!(!sim.iter().any(|a| a.starts_with("DEVELOPMENT_TEAM")), "simulators need no signing");
    }

    #[test]
    fn simulators_listen_on_loopback_only() {
        let env = run_env(&Target::Simulator { udid: "SIM".into() }, Ports { wda: 8101, mjpeg: 9101 });
        for (k, v) in [("USE_PORT", "8101"), ("MJPEG_SERVER_PORT", "9101"), ("USE_IP", "127.0.0.1"), ("TEST_RUNNER_USE_IP", "127.0.0.1")] {
            assert!(env.contains(&(k.to_string(), v.to_string())), "{k}={v} missing from {env:?}");
        }
        let open = run_env(&Target::Device { udid: "D".into(), signing: Signing { team_id: "T".into(), bundle_prefix: "p".into() }, loopback_only: false }, Ports::default());
        assert!(!open.iter().any(|(k, _)| k.ends_with("USE_IP")));
        assert!(open.contains(&("WDA_PRODUCT_BUNDLE_IDENTIFIER".into(), "p.WebDriverAgentRunner".into())));
    }

    #[test]
    fn the_server_line_and_failures_are_read_from_xcodebuild_output() {
        let log = include_str!("../tests/fixtures/xcodebuild-run.log");
        assert_eq!(log.lines().find_map(server_url), Some("http://192.168.1.23:8100"));
        assert_eq!(server_url("ServerURLHere-><-ServerURLHere"), None);
        let failed = include_str!("../tests/fixtures/xcodebuild-untrusted.log");
        assert_eq!(failed.lines().find_map(server_url), None);
        assert_eq!(Problem::find(failed), Some(Problem::WdaNotTrusted));
    }
}
