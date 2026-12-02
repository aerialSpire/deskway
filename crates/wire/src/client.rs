//! `signaling.browser`: a browser's or AI client's WebSocket to the server.
//!
//! The AI client reads and writes these. The computer list, approvals, audit pages and the
//! controller of a `bye` stay JSON: the AI client passes them on or ignores them.

use serde_json::Value;

use super::types::{AnswerAuth, IceCandidate, IceServer, OfferAuth, Reason, View};
use super::{wire_enum, wire_values};

wire_values! {
    /// Whether the host behind a session is connected to the server.
    pub enum HostPresence { "online" => Online, "away" => Away }
}

wire_enum! {
    /// Every message between a browser or AI client and the server, both directions.
    pub enum Client (tag "type") {
        "hello" => Hello {
            "version" version: u32,
            "caps" caps: Vec<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "build" build: Option<String>,
        },
        "devices" => Devices { "devices" devices: Vec<Value> },
        "password-changed" => PasswordChanged {},
        "approvals" => Approvals { "approvals" approvals: Vec<Value> },
        "ice" => Ice {
            #[serde(skip_serializing_if = "Option::is_none")]
            "ice" ice: Option<Vec<IceServer>>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "session" session: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "epoch" epoch: Option<u32>,
        },
        "watch" => Watch { "on" on: bool },
        "locate" => Locate { "where" place: Vec<String> },
        "auditreq" => AuditRequest { "device" device: String, "query" query: Value },
        "audit" => Audit { "device" device: String, "page" page: Value },
        "thumb" => Thumb {
            "device" device: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "screen" screen: Option<String>,
            "data" data: String,
        },
        "challenge" => Challenge { "session" session: String, "device" device: String },
        "nonce" => Nonce {
            "session" session: String,
            "nonce" nonce: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "user" user: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "login_id" login: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "auth" auth: Option<Value>,
        },
        "offer" => Offer {
            "session" session: String,
            "device" device: String,
            "epoch" epoch: u32,
            "sdp" sdp: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "mode" mode: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "view" view: Option<View>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "display" display: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "force" force: Option<bool>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "auth" auth: Option<OfferAuth>,
        },
        "answer" => Answer { "session" session: String, "epoch" epoch: u32, "sdp" sdp: String, "auth" auth: AnswerAuth },
        "restart" => Restart { "session" session: String, "epoch" epoch: u32, "sdp" sdp: String },
        "candidate" => Candidate { "session" session: String, "candidate" candidate: IceCandidate },
        "attach" => Attach { "session" session: String, "device" device: String },
        "attached" => Attached { "session" session: String, "host" host: HostPresence },
        "presence" => Presence { "session" session: String, "host" host: HostPresence },
        "bye" => Bye {
            "session" session: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "host_ended" host_ended: Option<bool>,
            "reason" reason: Reason,
            #[serde(skip_serializing_if = "Option::is_none")]
            "by" by: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "same" same: Option<bool>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "controller" controller: Option<Value>,
        },
    }
}

impl Client {
    /// The session a message is about, if any.
    pub fn session(&self) -> Option<&str> {
        match self {
            Self::Ice { session, .. } => session.as_deref(),
            Self::Challenge { session, .. } | Self::Nonce { session, .. } | Self::Offer { session, .. }
            | Self::Answer { session, .. } | Self::Restart { session, .. } | Self::Candidate { session, .. }
            | Self::Attach { session, .. } | Self::Attached { session, .. } | Self::Presence { session, .. }
            | Self::Bye { session, .. } => Some(session),
            _ => None,
        }
    }

    /// A session's end, for `reason`.
    pub fn bye(session: String, reason: Reason) -> Self {
        Self::Bye { session, host_ended: None, reason, by: None, same: None, controller: None }
    }
}
