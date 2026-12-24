//! Which iPhones, iPads and simulators this host can reach, and why not when it cannot. On a
//! Mac with Xcode: booted simulators (`simctl`) and devices macOS knows (`devicectl`). On
//! Windows and Linux: devices go-ios sees, only once the person installed go-ios
//! (`deskway-host ios setup --go-ios`). Only USB connections are used.

use std::path::Path;

use wda::devicectl::{AppleDevice, Connection};
use wda::goios::GoIosDevice;
use wda::simctl::{SimState, Simulator};
use wda::Problem;
use wire::types::Problem as State;

use super::config::Config;

/// How the host reaches a device.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Kind {
    Simulator,
    /// A device on this Mac, by CoreDevice's identifier (what `devicectl` takes).
    MacDevice { identifier: String },
    /// A device on Windows or Linux through go-ios; iOS 17 and later need its tunnel.
    GoIos { tunnel: bool },
}

/// A device as discovery found it. `key` is its UDID, which stays on the host.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Found {
    pub key: String,
    pub name: String,
    pub tablet: bool,
    pub kind: Kind,
    /// Why it cannot be used now, and the problem behind it when one is known.
    pub problem: Option<(State, Option<Problem>)>,
}

impl Found {
    pub fn simulator(&self) -> bool {
        self.kind == Kind::Simulator
    }
}

/// Booted simulators; the others cannot be driven until they boot.
pub fn simulators(list: &[Simulator]) -> Vec<Found> {
    list.iter()
        .filter(|s| s.available && s.state == SimState::Booted)
        .map(|s| Found {
            key: s.udid.clone(),
            name: s.name.clone(),
            tablet: s.device_type.as_deref().is_some_and(|t| t.contains("iPad")),
            kind: Kind::Simulator,
            problem: None,
        })
        .collect()
}

/// Devices macOS knows: used over USB once paired, in Developer Mode, with signing set up.
pub fn mac_devices(list: &[AppleDevice], cfg: &Config) -> Vec<Found> {
    list.iter()
        .map(|d| {
            let problem = match (d.connection, d.problem()) {
                (Connection::Usb, Some(Problem::NotPaired)) => Some((State::Unauthorized, Some(Problem::NotPaired))),
                (Connection::Usb, Some(p)) => Some((State::NeedsSetup, Some(p))),
                (Connection::Usb, None) if cfg.signing().is_none() => Some((State::NeedsSetup, Some(Problem::NoTeam))),
                (Connection::Usb, None) => None,
                (Connection::Network | Connection::None, _) => Some((State::Offline, None)),
            };
            Found { key: d.udid.clone(), name: d.name.clone(), tablet: d.kind == "iPad", kind: Kind::MacDevice { identifier: d.identifier.clone() }, problem }
        })
        .collect()
}

/// Devices go-ios sees: used over USB once a bundle id prefix says which WebDriverAgent to start.
pub fn goios_devices(list: &[GoIosDevice], cfg: &Config) -> Vec<Found> {
    list.iter()
        .map(|d| {
            let major: u32 = d.os_version.split('.').next().and_then(|m| m.parse().ok()).unwrap_or(0);
            let problem = if !d.connection.eq_ignore_ascii_case("usb") {
                Some((State::Offline, None))
            } else if !cfg.has_prefix() {
                Some((State::NeedsSetup, Some(Problem::NoTeam)))
            } else {
                None
            };
            let tablet = d.product_type.starts_with("iPad");
            Found {
                key: d.udid.clone(),
                name: if tablet { "iPad".into() } else { "iPhone".into() },
                tablet,
                kind: Kind::GoIos { tunnel: major >= 17 },
                problem,
            }
        })
        .collect()
}

/// What the host can reach now, and why discovery itself failed when it did (no Xcode, no
/// usbmuxd).
pub struct Discovery {
    pub found: Vec<Found>,
    pub problem: Option<Problem>,
}

pub fn discover(dir: &Path, cfg: &Config) -> Discovery {
    let mut found = Vec::new();
    let mut problem = None;
    if cfg!(target_os = "macos") {
        match wda::simctl::devices() {
            Ok(list) => found.extend(simulators(&list)),
            Err(e) => problem = Some(e.problem().unwrap_or(Problem::NoXcode)),
        }
        // devicectl comes with Xcode 15; an older Xcode still has simulators.
        if let Ok(list) = wda::devicectl::devices() {
            found.extend(mac_devices(&list, cfg));
        }
    } else if let Some(go_ios) = wda::goios::GoIos::installed(&super::config::work_dir(dir)) {
        match go_ios.list() {
            Ok(list) => found.extend(goios_devices(&list, cfg)),
            Err(e) => problem = Some(e.problem().unwrap_or(Problem::NoUsbmuxd)),
        }
    }
    Discovery { found, problem }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIMCTL: &[u8] = include_bytes!("../../../../crates/wda/tests/fixtures/simctl-devices.json");
    const DEVICECTL: &[u8] = include_bytes!("../../../../crates/wda/tests/fixtures/devicectl-devices.json");

    fn signed() -> Config {
        Config { team_id: Some("ABCDE12345".into()), bundle_prefix: Some("com.example.deskway".into()), ..Config::default() }
    }

    #[test]
    fn only_booted_simulators_are_found() {
        let found = simulators(&wda::simctl::parse_devices(SIMCTL).unwrap());
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].name.as_str(), found[0].tablet, &found[0].kind, &found[0].problem), ("iPhone 15", false, &Kind::Simulator, &None));
    }

    /// devicectl's fixture: a paired USB iPhone, an iPad on the network with Developer Mode off,
    /// an unpaired USB iPhone.
    #[test]
    fn devices_are_usable_over_usb_once_paired_and_set_up() {
        let list = wda::devicectl::parse_devices(DEVICECTL).unwrap();
        let states = |cfg: &Config| mac_devices(&list, cfg).into_iter().map(|f| f.problem).collect::<Vec<_>>();
        assert_eq!(states(&signed()), [None, Some((State::Offline, None)), Some((State::Unauthorized, Some(Problem::NotPaired)))]);
        assert_eq!(states(&Config::default())[0], Some((State::NeedsSetup, Some(Problem::NoTeam))));
        let found = mac_devices(&list, &signed());
        assert!(found[1].tablet && !found[0].tablet);
        assert_eq!(found[0].kind, Kind::MacDevice { identifier: "2E6B1A40-7C1D-4E55-9B1F-0D3C2A1B4F6E".into() });
    }

    #[test]
    fn go_ios_devices_need_usb_and_a_prefix() {
        let list = wda::goios::parse_list(br#"{"deviceList":[
            {"Udid":"00008110-001A2B3C4D5E801E","ProductType":"iPhone14,2","ProductVersion":"17.4.1","ConnectionType":"USB"},
            {"Udid":"00008103-000A1B2C3D4E001E","ProductType":"iPad13,4","ProductVersion":"16.7","ConnectionType":"Network"}]}"#).unwrap();
        let found = goios_devices(&list, &signed());
        assert_eq!((&found[0].kind, &found[0].problem, found[0].tablet), (&Kind::GoIos { tunnel: true }, &None, false));
        assert_eq!((&found[1].kind, &found[1].problem, found[1].tablet), (&Kind::GoIos { tunnel: false }, &Some((State::Offline, None)), true));
        assert_eq!(goios_devices(&list, &Config::default())[0].problem, Some((State::NeedsSetup, Some(Problem::NoTeam))));
    }
}
