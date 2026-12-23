//! The bridge to the Android app that runs this host: one JSON object per line over a local
//! socket, its type in `t`. The app's side is android/app/src/main/kotlin/com/deskway/host/
//! bridge/Messages.kt; both change together, [`VERSION`] says which they speak, and
//! android/bridge-contract.json holds the lines both sides are tested against.

use std::io::{self, BufRead};

use base64::Engine;
use serde::{Deserialize, Serialize};

pub const VERSION: u32 = 1;

/// The longest line accepted: a key frame at the highest bitrate, in base64, fits many times.
const MAX_LINE: u64 = 16 << 20;

/// What this host asks of the app.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum HostMessage {
    Hello { v: u32 },
    /// Whether this host reaches its server, and why not when it does not.
    Status {
        online: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        problem: Option<String>,
    },
    /// Start encoding the screen within `max_w`×`max_h` (0: unbounded).
    VideoStart { max_w: u32, max_h: u32, fps: u32, bitrate: u32 },
    VideoStop,
    Keyframe,
    Bitrate { bps: u32 },
    /// One still at most `max` pixels on its longer side, answered `Snapshot` or `Failed`.
    Snapshot { id: String, max: u32 },
    /// One step of a touch at a position on the screen, 0..1 each way.
    Touch { action: TouchAction, x: f64, y: f64 },
    Scroll { x: f64, y: f64, dx: f64, dy: f64 },
    Text { text: String },
    /// An editing key by its `KeyboardEvent.code`.
    Key { code: String },
    Nav { action: NavAction },
    /// Answered `Done` once everything sent before has been carried out.
    Done { id: String },
    Tree { id: String },
    Apps { id: String },
    Launch { id: String, package: String },
    Notifications { id: String },
    Reply { id: String, key: String, text: String },
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TouchAction {
    Down,
    Move,
    Up,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NavAction {
    Back,
    Home,
    Recents,
    Notifications,
}

/// Why a request under an id was not answered.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Failure {
    /// The permission it needs is not granted.
    Unavailable,
    /// The screen shows protected content (FLAG_SECURE) or the lock screen.
    Protected,
    Failed,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct UiNode {
    pub depth: u32,
    pub class: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub desc: Option<String>,
    /// Left, top, right, bottom in screen pixels.
    pub bounds: [i32; 4],
    pub clickable: bool,
    pub editable: bool,
    pub focused: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct AppEntry {
    pub package: String,
    pub label: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct NotificationEntry {
    pub key: String,
    pub package: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// When it was posted, milliseconds since the epoch.
    pub time: i64,
    pub replyable: bool,
}

/// What the app tells this host.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum AppMessage {
    Hello { v: u32, model: String, sdk: u32 },
    /// The permissions in effect now.
    State { accessibility: bool, projection: bool, notifications: bool },
    /// The encoder runs at this size.
    Capture { w: u32, h: u32 },
    /// Screen projection ended (stopped by the person or revoked): no more frames.
    CaptureEnded,
    /// One H.264 access unit, Annex B; a key frame carries SPS and PPS first.
    Frame { key: bool, data: Base64 },
    Snapshot { id: String, w: u32, h: u32, jpeg: Base64 },
    Failed { id: String, why: Failure },
    Done { id: String },
    Tree { id: String, nodes: Vec<UiNode> },
    Apps { id: String, apps: Vec<AppEntry> },
    Notifications { id: String, list: Vec<NotificationEntry> },
    /// The person stopped the host.
    Stop,
}

/// Binary data, in base64 on the bridge.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Base64(pub Vec<u8>);

impl Serialize for Base64 {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&base64::engine::general_purpose::STANDARD.encode(&self.0))
    }
}

impl<'de> Deserialize<'de> for Base64 {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = String::deserialize(d)?;
        base64::engine::general_purpose::STANDARD.decode(text).map(Base64).map_err(serde::de::Error::custom)
    }
}

/// One message as a line, newline included.
pub fn encode(message: &HostMessage) -> Vec<u8> {
    let mut line = serde_json::to_vec(message).expect("bridge messages serialize");
    line.push(b'\n');
    line
}

/// The next message; `None` at the end of the stream.
pub fn read(reader: &mut impl BufRead) -> io::Result<Option<AppMessage>> {
    let mut line = Vec::new();
    let read = io::Read::take(&mut *reader, MAX_LINE + 1).read_until(b'\n', &mut line)?;
    if read == 0 {
        return Ok(None);
    }
    if line.last() != Some(&b'\n') {
        let why = if read as u64 > MAX_LINE { "bridge line too long" } else { "bridge closed mid-line" };
        return Err(io::Error::new(io::ErrorKind::InvalidData, why));
    }
    serde_json::from_slice(&line).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The lines both sides are tested against.
    fn contract() -> serde_json::Value {
        serde_json::from_str(include_str!("../../../../android/bridge-contract.json")).unwrap()
    }

    fn lines(side: &str) -> Vec<serde_json::Value> {
        contract()[side].as_array().unwrap().clone()
    }

    #[test]
    fn every_contract_line_reads_and_writes_back_unchanged() {
        for line in lines("host") {
            let message: HostMessage = serde_json::from_value(line.clone()).unwrap();
            assert_eq!(serde_json::to_value(&message).unwrap(), line);
        }
        for line in lines("app") {
            let message: AppMessage = serde_json::from_value(line.clone()).unwrap();
            assert_eq!(serde_json::to_value(&message).unwrap(), line);
        }
    }

    #[test]
    fn the_contract_covers_every_message() {
        let types = |side: &str| lines(side).iter().map(|l| l["t"].as_str().unwrap().to_string()).collect::<std::collections::BTreeSet<_>>();
        assert_eq!(types("host").len(), 18, "one line per host message");
        assert_eq!(types("app").len(), 12, "one line per app message");
        for side in ["host", "app"] {
            let hello = lines(side).into_iter().find(|l| l["t"] == "hello").unwrap();
            assert_eq!(hello["v"], VERSION, "the contract is of this version");
        }
    }

    #[test]
    fn reads_lines_until_the_end_and_refuses_bad_ones() {
        let frame = AppMessage::Frame { key: true, data: Base64(vec![0, 0, 0, 1, 0x67]) };
        let mut input = serde_json::to_vec(&frame).unwrap();
        input.extend_from_slice(b"\n{\"t\":\"stop\"}\n");
        let mut reader = io::Cursor::new(input);
        assert_eq!(read(&mut reader).unwrap(), Some(frame));
        assert_eq!(read(&mut reader).unwrap(), Some(AppMessage::Stop));
        assert_eq!(read(&mut reader).unwrap(), None);

        for bad in [&b"{\"t\":\"nope\"}\n"[..], b"{\"t\":\"frame\",\"key\":true,\"data\":\"***\"}\n", b"{\"t\":\"stop\"}"] {
            assert_eq!(read(&mut io::Cursor::new(bad)).unwrap_err().kind(), io::ErrorKind::InvalidData, "{}", String::from_utf8_lossy(bad));
        }
    }

    #[test]
    fn encodes_one_line_per_message() {
        assert_eq!(encode(&HostMessage::VideoStop), b"{\"t\":\"video_stop\"}\n");
        assert_eq!(encode(&HostMessage::Status { online: true, problem: None }), b"{\"t\":\"status\",\"online\":true}\n");
    }
}
