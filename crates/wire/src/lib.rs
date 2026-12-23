//! Wire types for the channels Deskway's Rust programs speak with the server and with each
//! other, as defined in `proto/messages.json`, the strings either side signs (`challenge`), and
//! the primitives those need (`crypto`).
//!
//! Nothing here is generated: the types are written by hand and the contract tests
//! (`tests.rs`) check them against the definition, both ways, so neither can drift.
//! Each enum is declared through `wire_enum!`, which also produces the table of wire names the
//! tests compare; the table cannot disagree with the enum because both come from one list.
//! Those tables, and the readers of the definition and of `proto/vectors.json` (`contract`),
//! are built for this crate's tests and, with the `contract` feature, for the contract tests of
//! the crates that build on it (the host checks its agent pipe against them).

pub mod challenge;
pub mod client;
pub mod control;
pub mod crypto;
pub mod file;
pub mod file_content;
pub mod file_manager;
pub mod inspect;
pub mod file_transfer;
pub mod host_key;
pub mod mcp;
pub mod moves;
pub mod signal;
pub mod terminal;
pub mod tools;
pub mod types;

#[cfg(any(test, feature = "contract"))]
pub mod contract;
#[cfg(test)]
mod tests;

/// The protocol version this build speaks. Version 1 is everything before `hello` existed.
pub const PROTOCOL_VERSION: u32 = 18;

/// Number of data-only sessions a host can admit.
pub const MAX_WORKSPACES: usize = 16;
/// AI device sessions a host can admit, including those still connecting.
pub const MAX_AI_SESSIONS: usize = 8;

/// Shared maximum frame size for terminal and file data.
pub const DATA_CHUNK: usize = 16 * 1024;

/// Clipboard text and HTML up to this size travel inline; larger data goes on the file channel.
pub const CLIPBOARD_INLINE: usize = 48 * 1024;

/// Round trips below each bound show 4, 3 and 2 of 4 bars; slower ones show 1.
pub const LATENCY_BARS_MS: [u64; 3] = [100, 180, 260];

/// Capability names. A capability exists only while some peer of the current protocol may
/// leave it out (docs/protocol.md, "Versions and capabilities").
pub mod caps {
    /// The host takes input; a view-only host leaves it out.
    pub const INPUT: &str = "input";
    /// The host has a desktop: the picture, displays and input desktop.
    pub const DESK: &str = "desk";
    /// The desk's clipboard can be shared with the browser that controls it.
    pub const CLIPBOARD: &str = "clipboard";
    /// The desk takes files and pictures sent to it; a view-only host leaves it out.
    pub const FILES: &str = "files";
    /// The desk takes several fingers at once (a phone or tablet).
    pub const TOUCH: &str = "touch";
    /// The host sends its sound (its setting).
    pub const AUDIO: &str = "audio";
    /// Both sides support interactive shell settings on the live control link.
    pub const SHELLS: &str = "shells";
    /// Both sides support gzip terminal replay on the live control link.
    pub const REPLAY_GZIP: &str = "replay-gzip";
    /// The host can open directories and select entries in its system file browser.
    pub const FILE_BROWSER: &str = "file-browser";
    /// The host offers the browser workspace: terminals and files.
    pub const WORKSPACE: &str = "workspace";
    /// The browser may ask for the device's apps, elements, log and notifications (`inspect`).
    pub const INSPECT: &str = "inspect";
    /// The host reports load when asked.
    pub const VITALS: &str = "vitals";
    /// The host starts its bandwidth estimate afresh when asked.
    pub const REPROBE: &str = "reprobe";
    #[cfg(any(test, feature = "contract"))]
    pub const ALL: &[&str] = &[INPUT, DESK, CLIPBOARD, FILES, TOUCH, AUDIO, WORKSPACE, SHELLS, REPLAY_GZIP, FILE_BROWSER, VITALS, INSPECT, REPROBE];

}

/// Declares one channel's messages as an internally tagged serde enum and its table of
/// `(type, fields)` wire names. Optional fields are `Option` with
/// `#[serde(skip_serializing_if = "Option::is_none")]`, so absent stays absent on the wire.
macro_rules! wire_enum {
    (
        $(#[$meta:meta])*
        pub enum $name:ident (tag $tag:tt) {
            $(
                $(#[$vmeta:meta])*
                $wire:literal => $variant:ident { $( $(#[$fmeta:meta])* $fwire:literal $field:ident : $fty:ty ),* $(,)? }
            ),* $(,)?
        }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
        #[serde(tag = $tag)]
        pub enum $name {
            $(
                $(#[$vmeta])*
                #[serde(rename = $wire)]
                $variant { $( $(#[$fmeta])* #[serde(rename = $fwire)] $field: $fty ),* }
            ),*
        }

        #[cfg(any(test, feature = "contract"))]
        impl $name {
            /// Every message of this enum: its type and its field names, as on the wire.
            pub const TYPES: &'static [(&'static str, &'static [&'static str])] = &[ $( ($wire, &[ $($fwire),* ]) ),* ];

            /// The discriminator value of this message.
            pub fn kind(&self) -> &'static str {
                match self { $( Self::$variant { .. } => $wire ),* }
            }
        }
    };
}

/// Declares a struct used inside messages, with its wire field names for the contract tests.
macro_rules! wire_struct {
    (
        $(#[$meta:meta])*
        pub struct $name:ident { $( $(#[$fmeta:meta])* $fwire:literal $field:ident : $fty:ty ),* $(,)? }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
        pub struct $name { $( $(#[$fmeta])* #[serde(rename = $fwire)] pub $field: $fty ),* }

        #[cfg(any(test, feature = "contract"))]
        impl $name {
            pub const FIELDS: &'static [&'static str] = &[ $($fwire),* ];
        }
    };
}

/// Declares a string enum (a field restricted to a set of values).
macro_rules! wire_values {
    (
        $(#[$meta:meta])*
        pub enum $name:ident { $( $wire:literal => $variant:ident ),* $(,)? }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
        pub enum $name { $( #[serde(rename = $wire)] $variant ),* }

        impl $name {
            /// The value as the wire writes it.
            pub fn as_str(self) -> &'static str {
                match self { $( Self::$variant => $wire ),* }
            }
        }

        #[cfg(any(test, feature = "contract"))]
        impl $name {
            pub const VALUES: &'static [&'static str] = &[ $($wire),* ];
        }
    };
}

pub(crate) use {wire_enum, wire_struct, wire_values};
