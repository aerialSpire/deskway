//! Bounded content streams over the authenticated workspace connection.

use crate::file_transfer::Error;
use crate::wire_enum;

pub const CHANNEL: &str = crate::caps::FILE_CONTENT;

wire_enum! {
    pub enum Message (tag "t") {
        "zip_download" => ZipDownload { "id" id: u32, "entries" entries: Vec<crate::file_manager::FileRef> },
        "zip_progress" => ZipProgress { "id" id: u32, "counts" counts: crate::file_manager::FileCounts },
        "text_save" => TextSave {
            "id" id: u32, "handle" handle: String, "size" size: u64, "base" base: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "overwrite" overwrite: Option<String>,
        },
        "ready" => Ready { "id" id: u32, "size" size: u64, "offset" offset: u64 },
        "text_changed" => TextChanged { "id" id: u32, "revision" revision: String },
        "text_saved" => TextSaved { "id" id: u32, "offset" offset: u64, "revision" revision: String },
        "range" => Range { "id" id: u32, "handle" handle: String, "offset" offset: u64, "length" length: u64 },
        "stream_ready" => StreamReady {
            "id" id: u32,
            #[serde(skip_serializing_if = "Option::is_none")]
            "size" size: Option<u64>,
        },
        "start" => Start { "id" id: u32, "offset" offset: u64 },
        "ack" => Ack { "id" id: u32, "offset" offset: u64 },
        "finish" => Finish { "id" id: u32, "offset" offset: u64, "sha256" sha256: String },
        "done" => Done { "id" id: u32, "offset" offset: u64 },
        "cancel" => Cancel { "id" id: u32 },
        "timeout" => Timeout { "id" id: u32 },
        "error" => Error { "id" id: u32, "why" why: Error },
    }
}
