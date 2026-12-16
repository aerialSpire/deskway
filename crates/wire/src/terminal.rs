//! The reliable ordered terminal channel. Binary messages carry PTY bytes, with optional gzip replay.

use crate::{wire_enum, wire_values};

pub const CHANNEL: &str = "terminal";
pub const FRAME: usize = crate::DATA_CHUNK;
pub const OUTPUT_WINDOW: usize = 128 * 1024;
pub const INPUT_WINDOW: usize = 64 * 1024;
pub const REPLAY_HISTORY: usize = 1024 * 1024;
/// The history plus room for the restored terminal state.
pub const REPLAY_MAX: usize = REPLAY_HISTORY + 4096;
/// JSON bytes for the working directory, leaving room for the rest of the list row.
pub const CWD_MAX: usize = FRAME / 2;

wire_values! {
    pub enum TerminalError {
        "open" => Open,
        "typing" => Typing,
        "start" => Start,
        "close" => Close,
        "io" => Io,
        "protocol" => Protocol,
    }
}

wire_values! {
    pub enum DetachReason {
        "taken" => Taken,
    }
}

wire_values! {
    pub enum ReplayEncoding {
        "gzip" => Gzip,
    }
}

wire_enum! {
    pub enum Terminal (tag "t") {
        "open" => Open {
            "rows" rows: u16, "cols" cols: u16,
            #[serde(skip_serializing_if = "Option::is_none")]
            "id" id: Option<u64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "new" new: Option<bool>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "take" take: Option<bool>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "force" force: Option<bool>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "holder_rev" holder_rev: Option<u64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "group" group: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "dir" dir: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "replay_limit" replay_limit: Option<usize>,
        },
        "opened" => Opened {
            #[serde(skip_serializing_if = "Option::is_none")]
            "id" id: Option<u64>,
            "number" number: u64,
            #[serde(skip_serializing_if = "Option::is_none")]
            "replay" replay: Option<usize>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "encoding" encoding: Option<ReplayEncoding>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "truncated" truncated: Option<bool>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "holder_rev" holder_rev: Option<u64>,
        },
        "resize" => Resize { "rows" rows: u16, "cols" cols: u16 },
        "ack" => Ack { "bytes" bytes: usize },
        "close" => Close {},
        "released" => Released {},
        "terminate" => Terminate {},
        "closed" => Closed {},
        "detached" => Detached { "reason" reason: DetachReason },
        "exit" => Exit { "code" code: i32 },
        "error" => Error {
            "why" why: TerminalError,
            #[serde(skip_serializing_if = "Option::is_none")]
            "holder" holder: Option<String>,
        },
    }
}

/// Requests on the authenticated panel-to-service pane link. After opening,
/// data and credit use the existing terminal frames on the same ordered link.
#[derive(Debug, serde::Deserialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum PaneRequest {
    Bind { id: Option<u64>, rows: u16, cols: u16, group: Option<String> },
    TakePane { id: u64, holder_rev: u64, rows: u16, cols: u16 },
    Rename { name: String },
    /// The pane has the person's focus: what it shows is seen, and nobody is notified about it.
    Focus,
    /// The pane or its window lost focus.
    Blur,
}

#[derive(Debug, serde::Serialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum PaneEvent {
    Bound { id: u64, number: u64, #[serde(skip_serializing_if = "Option::is_none")] shell: Option<String> },
    AttachReady { id: u64 },
    SendUnavailable {},
}
