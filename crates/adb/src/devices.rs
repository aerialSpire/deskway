//! The device list (`host:devices-l`, `host:track-devices-l`) and how each device is attached.

use std::net::TcpStream;

use anyhow::Result;

use crate::server::{read_string, Target};

/// One device as the ADB server lists it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeviceInfo {
    /// What the server calls this connection: a USB device's serial number, an emulator's port
    /// (`emulator-5554`) or a wireless device's address. It names the way to a device, not the
    /// device ([`crate::Properties::identity`] does), and never leaves the host.
    pub key: String,
    pub state: DeviceState,
    pub link: Link,
    /// The server's id for this connection; a new one after every reconnection.
    pub transport_id: Option<u64>,
    pub model: Option<String>,
    pub product: Option<String>,
    pub device: Option<String>,
}

impl DeviceInfo {
    /// The device behind this connection and no later one: after it is gone every call fails,
    /// whatever then has the same name. By name only on a server too old to number connections.
    pub fn target(&self) -> Target {
        self.transport_id.map_or_else(|| Target::Serial(self.key.clone()), Target::TransportId)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DeviceState {
    /// Ready for use (adb: `device`).
    Online,
    /// Waiting for the person to allow this computer on the device.
    Unauthorized,
    Offline,
    Recovery,
    /// Any other state (`authorizing`, `connecting`, `sideload`, `bootloader`, `no permissions …`).
    Other(String),
}

/// How a device is attached.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Link {
    Usb,
    /// Wireless debugging or `adb connect` over TCP.
    Wireless,
    Emulator,
}

impl Link {
    pub fn of(serial: &str) -> Link {
        let numbered = |rest: &str| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit());
        if serial.strip_prefix("emulator-").is_some_and(numbered) {
            return Link::Emulator;
        }
        if serial.contains("._adb-tls-connect._tcp") || serial.contains("._adb._tcp") {
            return Link::Wireless;
        }
        match serial.rsplit_once(':') {
            Some((host, port)) if !host.is_empty() && numbered(port) => Link::Wireless,
            _ => Link::Usb,
        }
    }
}

const NO_SERIAL: &str = "(no serial number)";
const FIELDS: [&str; 5] = ["usb:", "product:", "model:", "device:", "transport_id:"];

/// Parses the long device list: `serial  state [usb:…] [product:…] [model:…] [device:…] transport_id:N`.
pub(crate) fn parse_devices(text: &str) -> Vec<DeviceInfo> {
    text.lines().filter_map(parse_line).collect()
}

fn parse_line(line: &str) -> Option<DeviceInfo> {
    let line = line.trim();
    let (key, rest) = match line.strip_prefix(NO_SERIAL) {
        Some(rest) => (NO_SERIAL, rest),
        None => line.split_once(char::is_whitespace)?,
    };
    let words: Vec<&str> = rest.split_whitespace().collect();
    // The state may have spaces ("no permissions (…)"); the fields after it never do.
    let first_field = words.iter().position(|w| FIELDS.iter().any(|f| w.starts_with(f))).unwrap_or(words.len());
    let state = words[..first_field].join(" ");
    let field = |name: &str| words[first_field..].iter().find_map(|w| w.strip_prefix(name)).map(str::to_string);
    Some(DeviceInfo {
        key: key.to_string(),
        state: match state.as_str() {
            "" => return None,
            "device" => DeviceState::Online,
            "unauthorized" => DeviceState::Unauthorized,
            "offline" => DeviceState::Offline,
            "recovery" => DeviceState::Recovery,
            _ => DeviceState::Other(state),
        },
        link: Link::of(key),
        transport_id: field("transport_id:").and_then(|id| id.parse().ok()),
        model: field("model:"),
        product: field("product:"),
        device: field("device:"),
    })
}

/// The whole device list, once now and again after every change. Ends when the server stops.
pub struct Tracker {
    stream: TcpStream,
    ended: bool,
}

impl Tracker {
    pub(crate) fn new(stream: TcpStream) -> Self {
        Self { stream, ended: false }
    }
}

impl Iterator for Tracker {
    type Item = Result<Vec<DeviceInfo>>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.ended {
            return None;
        }
        let list = read_string(&mut self.stream).map(|text| parse_devices(&text));
        self.ended = list.is_err();
        Some(list)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_long_list_is_parsed() {
        let text = "emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1\n\
                    R58M123ABC             unauthorized usb:1-4 transport_id:2\n\
                    192.168.1.20:5555      offline transport_id:3\n\
                    adb-R58M123ABC-x1Y2z3._adb-tls-connect._tcp device product:a52qxx model:SM_A525F device:a52q transport_id:4\n\
                    0123456789ABCDEF       no permissions (missing udev rules? user is in the plugdev group); see [http://developer.android.com/tools/device.html] usb:1-1 transport_id:5\n\
                    (no serial number)     recovery transport_id:6\n";
        let devices = parse_devices(text);
        assert_eq!(devices.len(), 6);
        assert_eq!(
            devices[0],
            DeviceInfo {
                key: "emulator-5554".into(),
                state: DeviceState::Online,
                link: Link::Emulator,
                transport_id: Some(1),
                model: Some("sdk_gphone64_x86_64".into()),
                product: Some("sdk_gphone64_x86_64".into()),
                device: Some("emu64xa".into()),
            }
        );
        let summary: Vec<_> = devices.iter().map(|d| (d.key.as_str(), d.state.clone(), d.link, d.transport_id)).collect();
        assert_eq!(
            summary[1..],
            [
                ("R58M123ABC", DeviceState::Unauthorized, Link::Usb, Some(2)),
                ("192.168.1.20:5555", DeviceState::Offline, Link::Wireless, Some(3)),
                ("adb-R58M123ABC-x1Y2z3._adb-tls-connect._tcp", DeviceState::Online, Link::Wireless, Some(4)),
                (
                    "0123456789ABCDEF",
                    DeviceState::Other(
                        "no permissions (missing udev rules? user is in the plugdev group); see [http://developer.android.com/tools/device.html]".into()
                    ),
                    Link::Usb,
                    Some(5)
                ),
                ("(no serial number)", DeviceState::Recovery, Link::Usb, Some(6)),
            ]
        );
        assert_eq!(devices[3].model.as_deref(), Some("SM_A525F"));
    }

    #[test]
    fn empty_and_broken_lines_are_skipped() {
        assert!(parse_devices("").is_empty());
        assert!(parse_devices("\n   \nlonely\n").is_empty());
    }

    #[test]
    fn links_follow_the_serial() {
        for (serial, link) in [
            ("emulator-5554", Link::Emulator),
            ("emulator-", Link::Usb),
            ("emulator-55a4", Link::Usb),
            ("10.0.2.2:5555", Link::Wireless),
            ("[fe80::1]:5555", Link::Wireless),
            ("localhost:5555", Link::Wireless),
            ("adb-XYZ._adb._tcp", Link::Wireless),
            ("R58M123ABC", Link::Usb),
            (":5555", Link::Usb),
            ("abc:", Link::Usb),
        ] {
            assert_eq!(Link::of(serial), link, "{serial}");
        }
    }
}
