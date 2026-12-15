//! Files metadata requests and replies on the authenticated workspace connection.

use crate::{wire_enum, wire_struct, wire_values};

pub const CHANNEL: &str = "file-manager";
pub const MAX_BYTES: usize = 64 * 1024;
pub const JS_MAX: u64 = (1 << 53) - 1;

wire_values! {
    pub enum FileKind {
        "folder" => Folder,
        "file" => File,
        "link" => Link,
        "special" => Special,
    }
}

wire_struct! {
    pub struct FileEntry {
        "name" name: String,
        "kind" kind: FileKind,
        "size" size: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        "modified" modified: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "created" created: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "mode" mode: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "owner" owner: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "attributes" attributes: Option<Vec<String>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "target" target: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "opens" opens: Option<bool>,
    }
}


wire_values! {
    pub enum Preview {
        "image" => Image,
        "text" => Text,
        "pdf" => Pdf,
        "video" => Video,
        "audio" => Audio,
    }
}

wire_values! {
    pub enum SortBy {
        "name" => Name,
        "size" => Size,
        "modified" => Modified,
    }
}

wire_values! {
    pub enum SortDirection {
        "asc" => Asc,
        "desc" => Desc,
    }
}

wire_values! {
    pub enum VolumeKind {
        "local" => Local,
        "removable" => Removable,
        "network" => Network,
        "optical" => Optical,
    }
}

wire_values! {
    pub enum PlaceKind {
        "home" => Home,
        "desktop" => Desktop,
        "downloads" => Downloads,
        "documents" => Documents,
        "drive" => Drive,
    }
}

wire_values! {
    pub enum NeighborDirection {
        "previous" => Previous,
        "next" => Next,
    }
}

wire_values! {
    pub enum ContentPurpose {
        "preview" => Preview,
        "thumbnail" => Thumbnail,
        "edit" => Edit,
        "relay" => Relay,
    }
}

wire_values! {
    pub enum JobState {
        "queued" => Queued,
        "running" => Running,
        "conflict" => Conflict,
        "cancelling" => Cancelling,
        "done" => Done,
        "partial" => Partial,
        "cancelled" => Cancelled,
        "failed" => Failed,
    }
}

wire_values! {
    pub enum SearchStop {
        "time" => Time,
        "entries" => Entries,
        "results" => Results,
        "unreadable" => Unreadable,
    }
}

wire_values! {
    pub enum Error {
        "not_found" => NotFound,
        "no_directory" => NoDirectory,
        "denied" => Denied,
        "exists" => Exists,
        "not_empty" => NotEmpty,
        "invalid_name" => InvalidName,
        "invalid_path" => InvalidPath,
        "busy" => Busy,
        "in_use" => InUse,
        "io" => Io,
        "not_regular" => NotRegular,
        "changed" => Changed,
        "size" => Size,
        "limit" => Limit,
        "protocol" => Protocol,
        "cancelled" => Cancelled,
        "integrity" => Integrity,
        "expired" => Expired,
        "unconfirmed" => Unconfirmed,
        "stale" => Stale,
        "unsupported" => Unsupported,
        "trash_unavailable" => TrashUnavailable,
        "no_space" => NoSpace,
        "unsafe_archive" => UnsafeArchive,
        "not_utf8" => NotUtf8,
    }
}

impl From<crate::file_transfer::Error> for Error {
    /// A transfer's failure as a file job reports it: every transfer error is a file error.
    fn from(error: crate::file_transfer::Error) -> Self {
        use crate::file_transfer::Error as T;
        match error {
            T::NotFound => Self::NotFound, T::Denied => Self::Denied, T::Exists => Self::Exists,
            T::InvalidName => Self::InvalidName, T::InvalidPath => Self::InvalidPath, T::Busy => Self::Busy,
            T::Io => Self::Io, T::NotRegular => Self::NotRegular, T::Changed => Self::Changed, T::Size => Self::Size,
            T::Limit => Self::Limit, T::Protocol => Self::Protocol, T::Cancelled => Self::Cancelled,
            T::Integrity => Self::Integrity, T::Expired => Self::Expired, T::Unconfirmed => Self::Unconfirmed,
        }
    }
}

wire_struct! {
    pub struct FileDir {
        "path" path: Vec<String>,
        "stamp" stamp: String,
    }
}

wire_struct! {
    pub struct FileRef {
        "dir" dir: FileDir,
        "entry" entry: String,
        "stamp" stamp: String,
    }
}

wire_struct! {
    pub struct FileRow {
        "entry" entry: FileEntry,
        "stamp" stamp: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        "preview" preview: Option<Preview>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "open_default" open_default: Option<bool>,
    }
}

wire_struct! {
    pub struct FileSort {
        "by" by: SortBy,
        "direction" direction: SortDirection,
    }
}

wire_struct! {
    pub struct FileVolume {
        "label" label: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        "free" free: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "total" total: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "name" name: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "system" system: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "kind" kind: Option<VolumeKind>,
    }
}

wire_struct! {
    pub struct FilePlace {
        "kind" kind: PlaceKind,
        "path" path: Vec<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "volume" volume: Option<FileVolume>,
    }
}

wire_struct! {
    pub struct SearchHit {
        "dir" dir: FileDir,
        "row" row: FileRow,
    }
}

wire_struct! {
    pub struct FileCounts {
        "items" items: u64,
        "bytes" bytes: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        "items_total" items_total: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "bytes_total" bytes_total: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "checked" checked: Option<u64>,
        "skipped" skipped: u64,
        "failed" failed: u64,
    }
}

wire_values! {
    pub enum Choice {
        "replace" => Replace,
        "merge" => Merge,
        "keep_both" => KeepBoth,
        "skip" => Skip,
    }
}

wire_values! {
    pub enum DeleteMode {
        "trash" => Trash,
        "permanent" => Permanent,
    }
}

wire_values! {
    pub enum ItemKind {
        "file" => File,
        "folder" => Folder,
    }
}

wire_struct! {
    pub struct FileHint {
        "entry" entry: FileRef,
        "trash" trash: bool,
        "open_default" open_default: bool,
    }
}

wire_struct! {
    pub struct TreeItem {
        "entry" entry: FileRef,
        "relative" relative: Vec<String>,
        "kind" kind: ItemKind,
        #[serde(skip_serializing_if = "Option::is_none")]
        "size" size: Option<u64>,
    }
}

wire_struct! {
    pub struct FileConflict {
        "seq" seq: u32,
        "name" name: String,
        "incoming" incoming: ItemKind,
        "existing" existing: ItemKind,
        #[serde(skip_serializing_if = "Option::is_none")]
        "size" size: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "modified_ms" modified_ms: Option<i64>,
        "changed" changed: bool,
        "choices" choices: Vec<Choice>,
    }
}

wire_struct! {
    pub struct FileIssue {
        #[serde(skip_serializing_if = "Option::is_none")]
        "entry" entry: Option<FileRef>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "name" name: Option<String>,
        "why" why: Error,
    }
}

wire_enum! {
    pub enum JobOp (tag "kind") {
        "copy" => Copy { "entries" entries: Vec<FileRef>, "target" target: FileDir },
        "move" => Move { "entries" entries: Vec<FileRef>, "target" target: FileDir },
        "delete" => Delete { "entries" entries: Vec<FileRef>, "mode" mode: DeleteMode },
        "zip" => Zip { "entries" entries: Vec<FileRef>, "target" target: FileDir, "name" name: String },
        "extract" => Extract {
            "entry" entry: FileRef,
            "revision" revision: String,
            "target" target: FileDir,
            #[serde(skip_serializing_if = "Option::is_none")]
            "new_folder" new_folder: Option<String>,
        },
        "tree" => Tree { "entries" entries: Vec<FileRef> },
        "search" => Search {
            "dir" dir: FileDir,
            "query" query: String,
            "hidden" hidden: bool,
        },
    }
}

wire_enum! {
    pub enum Request (tag "t") {
        "list" => List {
        "r" r: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        "path" path: Option<Vec<String>>,
        "sort" sort: FileSort,
        "hidden" hidden: bool,
        "folders_only" folders_only: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        "cursor" cursor: Option<String>,
        },
        "places" => Places {
        "r" r: u32,
        },
        "resolve_dir" => ResolveDir {
        "r" r: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        "text" text: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "dir" dir: Option<FileDir>,
        },
        "resolve-terminal-path" => ResolveTerminalPath { "r" r: u32, "id" id: u64, "text" text: String },
        "image_cache" => ImageCache {
        "r" r: u32,
        },
        "mkdir" => Mkdir {
        "r" r: u32,
        "dir" dir: FileDir,
        "name" name: String,
        },
        "ensure_dir" => EnsureDir {
        "r" r: u32,
        "dir" dir: FileDir,
        "parts" parts: Vec<String>,
        },
        "rename" => Rename {
        "r" r: u32,
        "entry" entry: FileRef,
        "name" name: String,
        },
        "open_folder" => OpenFolder { "r" r: u32, "dir" dir: FileDir },
        "reveal_entry" => RevealEntry { "r" r: u32, "entry" entry: FileRef },
        "open_default" => OpenDefault {
        "r" r: u32,
        "entry" entry: FileRef,
        },
        "inspect" => Inspect { "r" r: u32, "entries" entries: Vec<FileRef> },
        "archive_info" => ArchiveInfo { "r" r: u32, "entry" entry: FileRef },
        "neighbor" => Neighbor {
        "r" r: u32,
        "entry" entry: FileRef,
        "sort" sort: FileSort,
        "hidden" hidden: bool,
        "direction" direction: NeighborDirection,
        },
        "content_open" => ContentOpen {
        "r" r: u32,
        "entry" entry: FileRef,
        "purpose" purpose: ContentPurpose,
        },
        "content_close" => ContentClose {
        "r" r: u32,
        "handle" handle: String,
        },
        "job_start" => JobStart {
        "r" r: u32,
        "op" op: JobOp,
        },
        "job_next" => JobNext {
        "r" r: u32,
        "job" job: u32,
        },
        "job_answer" => JobAnswer {
            "r" r: u32, "job" job: u32, "seq" seq: u32, "choice" choice: Choice,
            #[serde(skip_serializing_if = "Option::is_none")]
            "rest" rest: Option<bool>,
        },
        "job_cancel" => JobCancel {
        "r" r: u32,
        "job" job: u32,
        },
    }
}

wire_enum! {
    pub enum Reply (tag "t") {
        "listing" => Listing {
        "r" r: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        "dir" dir: Option<FileDir>,
        "rows" rows: Vec<FileRow>,
        "roots" roots: bool,
        "count" count: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        "volume" volume: Option<FileVolume>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "cursor" cursor: Option<String>,
        },
        "places" => Places {
        "r" r: u32,
        "items" items: Vec<FilePlace>,
        },
        "directory" => Directory {
        "r" r: u32,
        "dir" dir: FileDir,
        #[serde(skip_serializing_if = "Option::is_none")]
        "absolute" absolute: Option<String>,
        },
        "resolved-terminal-path" => ResolvedTerminalPath {
        "r" r: u32,
        "path" path: String,
        "kind" kind: FileKind,
        "size" size: u64,
        "dir" dir: FileDir,
        #[serde(skip_serializing_if = "Option::is_none")]
        "row" row: Option<FileRow>,
        },
        "image_cache_dir" => ImageCacheDir {
        "r" r: u32,
        "dir" dir: FileDir,
        "absolute" absolute: String,
        },
        "ok" => Ok {
        "r" r: u32,
        },
        "inspected" => Inspected { "r" r: u32, "items" items: Vec<FileHint> },
        "archive_info" => ArchiveInfo { "r" r: u32, "revision" revision: String, "items" items: u64, "bytes" bytes: u64 },
        "neighbor_result" => NeighborResult {
        "r" r: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        "row" row: Option<FileRow>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "index" index: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "total" total: Option<u64>,
        },
        "content" => Content {
        "r" r: u32,
        "handle" handle: String,
        "revision" revision: String,
        "size" size: u64,
        "mime" mime: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        "preview" preview: Option<Preview>,
        },
        "job_started" => JobStarted {
        "r" r: u32,
        "job" job: u32,
        },
        "job_update" => JobUpdate {
        "r" r: u32,
        "job" job: u32,
        "state" state: JobState,
        "counts" counts: FileCounts,
        #[serde(skip_serializing_if = "Option::is_none")]
        "hits" hits: Option<Vec<SearchHit>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "tree" tree: Option<Vec<TreeItem>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "conflict" conflict: Option<FileConflict>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "issues" issues: Option<Vec<FileIssue>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "stop" stop: Option<SearchStop>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "why" why: Option<Error>,
        },
        "error" => Error {
        "r" r: u32,
        "why" why: Error,
        },
    }
}

impl Request {
    pub fn id(&self) -> u32 {
        match self {
            Self::List { r, .. }
            | Self::Places { r, .. }
            | Self::ResolveDir { r, .. }
            | Self::ResolveTerminalPath { r, .. }
            | Self::ImageCache { r }
            | Self::Mkdir { r, .. }
            | Self::EnsureDir { r, .. }
            | Self::Rename { r, .. }
            | Self::OpenFolder { r, .. }
            | Self::RevealEntry { r, .. }
            | Self::OpenDefault { r, .. }
            | Self::Inspect { r, .. }
            | Self::ArchiveInfo { r, .. }
            | Self::JobAnswer { r, .. }
            | Self::Neighbor { r, .. }
            | Self::ContentOpen { r, .. }
            | Self::ContentClose { r, .. }
            | Self::JobStart { r, .. }
            | Self::JobNext { r, .. }
            | Self::JobCancel { r, .. } => *r,
        }
    }
}
