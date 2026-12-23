//! What a person's browser asks about one device beside its picture: its apps, windows, elements,
//! log and notifications (docs/protocol.md, `inspect`).

use crate::wire_enum;

pub const CHANNEL: &str = "inspect";
/// The longest request, and the longest part of an answer.
pub const MAX_BYTES: usize = 48 * 1024;

wire_enum! {
    pub enum Request (tag "t") {
        /// `op`: a request of the host's workspace, as the tool of its name takes it.
        "ask" => Ask { "r" r: u32, "op" op: serde_json::Value },
    }
}

wire_enum! {
    pub enum Reply (tag "t") {
        /// A part of the answer to `r`: the parts together, until one without `more`, are JSON
        /// with `result`, or `error` (`code`, `message`, `next`).
        "answer" => Answer { "r" r: u32, "part" part: String, "more" more: bool },
    }
}
