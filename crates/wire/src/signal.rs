//! `signaling.host`: the host's WebSocket to the server.

use std::collections::HashMap;

use super::types::{AiState, AnswerAuth, DiskUsage, Display, Holder, IceCandidate, IceServer, KeptTerminal, Machine, OfferAuth, Reason, TerminalStatus, Usage, View};
use super::wire_enum;

wire_enum! {
    /// Every message between host and server, both directions.
    pub enum Signal (tag "type") {
        "hello" => Hello {
            "version" version: u32,
            "caps" caps: Vec<String>,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            "tools" tools: Option<Vec<String>>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "app" app: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "machine" machine: Option<Machine>,
        },
        "status" => Status {
            "displays" displays: Vec<Display>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "holder" holder: Option<Holder>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "ai_session" ai: Option<Holder>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "ai_state" ai_state: Option<AiState>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "ai_resume" ai_resume: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "ai_refused" ai_refused: Option<i64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "kept_terminal" kept_terminal: Option<KeptTerminal>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "terminals" terminals: Option<Vec<TerminalStatus>>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "workspace_access" workspace_access: Option<Reason>,
        },
        "thumbs" => Thumbs {
            "on" on: bool,
            #[serde(skip_serializing_if = "Option::is_none")]
            "vitals" vitals: Option<bool>,
        },
        "vitals" => Vitals {
            "cpu" cpu: f64,
            "memory" memory: Usage,
            "disks" disks: Vec<DiskUsage>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "rtt" rtt: Option<u64>,
        },
        "thumb" => Thumb { "screen" screen: String, "data" data: String },
        "key-state" => KeyState {},
        "host-authority" => HostAuthority {
            "status" status: String,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            "epoch" epoch: Option<u64>,
            #[serde(default, skip_serializing_if = "Vec::is_empty")]
            "logins" logins: Vec<String>,
            #[serde(default, skip_serializing_if = "Vec::is_empty")]
            "grants" grants: Vec<String>,
        },
        "host-removed" => HostRemoved {},
        "host-revocation" => HostRevocation {
            #[serde(default, skip_serializing_if = "Vec::is_empty")]
            "logins" logins: Vec<String>,
            #[serde(default, skip_serializing_if = "Vec::is_empty")]
            "grants" grants: Vec<String>,
            #[serde(default, skip_serializing_if = "std::ops::Not::not")]
            "reset" reset: bool,
        },
        "account" => Account { "user" user: String, "display" display: String },
        "locate" => Locate { "probe" probe: String, "where" place: Vec<String> },
        "here" => Here { "probe" probe: String },
        "relay-list" => RelayList { "probe" probe: String, "relays" relays: HashMap<String, String> },
        "relay-rtts" => RelayRtts { "probe" probe: String, "rtts" rtts: HashMap<String, u32> },
        "auditreq" => AuditRequest { "probe" probe: String, "query" query: serde_json::Value },
        "audit" => Audit { "probe" probe: String, "page" page: serde_json::Value },
        "challenge" => Challenge { "session" session: String },
        "nonce" => Nonce { "session" session: String, "nonce" nonce: String },
        "offer" => Offer {
            "session" session: String,
            "epoch" epoch: u32,
            "sdp" sdp: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "mode" mode: Option<String>,
            "ice" ice: Vec<IceServer>,
            "view" view: View,
            #[serde(skip_serializing_if = "Option::is_none")]
            "display" display: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "force" force: Option<bool>,
            "user" user: String,
            "login_id" login: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "from" from: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "auth" auth: Option<OfferAuth>,
        },
        "answer" => Answer { "session" session: String, "epoch" epoch: u32, "sdp" sdp: String, "auth" auth: AnswerAuth },
        "restart" => Restart {
            "login_id" login: String,
            "session" session: String, "epoch" epoch: u32, "sdp" sdp: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "ice" ice: Option<Vec<IceServer>>,
        },
        "candidate" => Candidate { "session" session: String, "candidate" candidate: IceCandidate },
        "bye" => Bye {
            "session" session: String,
            "reason" reason: Reason,
            #[serde(skip_serializing_if = "Option::is_none")]
            "by" by: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "same" same: Option<bool>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "holder" holder: Option<Holder>,
        },
    }
}

impl Signal {
    /// A plain `bye` with only its reason.
    pub fn bye(session: &str, reason: Reason) -> Signal {
        Signal::Bye { session: session.to_string(), reason, by: None, same: None, holder: None }
    }
}
