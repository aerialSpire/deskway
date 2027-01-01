//! Structs and value sets shared by several messages (`types` in `proto/messages.json`).

use std::collections::BTreeMap;

use super::{wire_enum, wire_struct, wire_values};

wire_struct! {
    /// A display attached to the host, in physical pixels of its virtual desktop.
    pub struct Display {
        "id" id: String,
        "x" x: i32,
        "y" y: i32,
        "w" w: i32,
        "h" h: i32,
        "primary" primary: bool,
    }
}

wire_struct! {
    /// Viewer constraints, carried with a desk request (the control message `view` has the same fields).
    pub struct View {
        "w" w: u32,
        "h" h: u32,
        "maxW" max_w: u32,
        "maxH" max_h: u32,
        "fps" fps: u32,
    }
}

wire_struct! {
    /// The browser's RTCIceServer dictionary.
    pub struct IceServer {
        "urls" urls: Vec<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "username" username: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "credential" credential: Option<String>,
    }
}

wire_struct! {
    /// RTCIceCandidateInit.
    pub struct IceCandidate {
        "candidate" candidate: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        "sdpMid" sdp_mid: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "sdpMLineIndex" sdp_m_line_index: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "usernameFragment" username_fragment: Option<String>,
    }
}

wire_struct! {
    /// Hardware reported once per host startup.
    pub struct Machine {
        "cpu" cpu: String,
        "cores" cores: u32,
        "threads" threads: u32,
        "memory" memory: u64,
    }
}

wire_struct! {
    pub struct Usage {
        "used" used: u64,
        "total" total: u64,
    }
}

wire_struct! {
    pub struct DiskUsage {
        "name" name: String,
        "used" used: u64,
        "total" total: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        "system" system: Option<bool>,
    }
}

wire_values! {
    pub enum AuthKind { "host-mac" => HostMac, "ai-v3" => AiV3 }
}

wire_struct! {
    /// Proof over the password epoch, session context and exact offer SDP hash.
    pub struct OfferAuth {
        "k" k: AuthKind,
        "nonce" nonce: String,
        "key_epoch" key_epoch: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        "page" page: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "mac" mac: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "ai_id" ai_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "grant" grant: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "sig" sig: Option<String>,
    }
}

wire_values! {
    /// Why a session ended or was refused: the one list, shared by signaling `bye` and the
    /// control channel's `end`.
    pub enum Reason {
        "left" => Left, "taken" => Taken, "ended" => Ended, "failed" => Failed,
        "gone" => Gone, "offline" => Offline, "auth" => Auth, "sync_pending" => SyncPending,
        "forbidden" => Forbidden, "permissions" => Permissions, "no_desktop" => NoDesktop,
        "no_terminal" => NoTerminal, "locked" => Locked, "no_user_session" => NoUserSession,
        "panel_unavailable" => PanelUnavailable, "user_changed" => UserChanged, "view_only" => ViewOnly,
        "denied" => Denied, "full" => Full,
        "ai_off" => AiOff, "idle" => Idle, "remote_off" => RemoteOff, "browser_off" => BrowserOff,
    }
}

wire_struct! {
    /// A workspace session or the established browser holding the desk.
    pub struct Holder {
        "session" session: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        "cred" cred: Option<String>,
        "name" name: String,
        "user" user: String,
        "established" established: bool,
        /// Unix seconds: since when it holds the computer.
        #[serde(skip_serializing_if = "Option::is_none")]
        "since" since: Option<u64>,
        /// An AI session a person paused.
        #[serde(skip_serializing_if = "Option::is_none")]
        "paused" paused: Option<bool>,
    }
}

wire_struct! {
    /// The host's signature over offer and answer (`deskway-answer-v1`).
    pub struct AnswerAuth {
        "sig" sig: String,
        "hk" hk: String,
    }
}

wire_struct! {
    /// A browser terminal and its last attachment.
    pub struct TerminalStatus {
        "id" id: u64,
        "number" number: u64,
        "since" since: u64,
        "attached" attached: bool,
        "name" name: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        "cred" cred: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "left" left: Option<u64>,
        /// The last holder was the computer, even if it has since detached.
        #[serde(skip_serializing_if = "Option::is_none")]
        "here" here: Option<bool>,
        /// It needs someone: the server notifies the owner's browsers when this appears.
        #[serde(skip_serializing_if = "Option::is_none")]
        "attention" attention: Option<Attention>,
    }
}

wire_values! {
    pub enum Attention { "waiting" => Waiting, "done" => Done, "failed" => Failed }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ShellChoice {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct TerminalPresentation {
    pub group: String,
    pub workspace_group: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shell: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub program: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(flatten)]
    pub status: TerminalStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custom_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_output: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bell: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notice: Option<TerminalNotice>,
    #[serde(rename = "status", skip_serializing_if = "Option::is_none")]
    pub progress: Option<TerminalProgress>,
}

wire_values! {
    pub enum ProgressState { "working" => Working, "waiting" => Waiting, "done" => Done }
}

wire_values! {
    pub enum GroupKind { "custom" => Custom, "workspace" => Workspace }
}

wire_values! {
    pub enum GroupColor {
        "blue" => Blue, "teal" => Teal, "green" => Green, "amber" => Amber, "rose" => Rose, "violet" => Violet,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct TerminalGroup {
    pub id: String,
    pub name: String,
    pub kind: GroupKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<GroupColor>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct TerminalNotice {
    pub text: String,
    pub at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct TerminalProgress {
    pub state: ProgressState,
    pub plugin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<ProgressReason>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unread: bool,
}

impl TerminalProgress {
    /// What it asks of someone, as the browser's Needs attention counts it: a wait (or a question
    /// pending while it works) and a result nobody has seen.
    pub fn attention(&self) -> Option<Attention> {
        let error = self.reason == Some(ProgressReason::Error);
        match self.state {
            ProgressState::Waiting => Some(Attention::Waiting),
            ProgressState::Working if self.reason == Some(ProgressReason::Question) => Some(Attention::Waiting),
            ProgressState::Done if self.unread => Some(if error { Attention::Failed } else { Attention::Done }),
            _ => None,
        }
    }
}

wire_values! {
    pub enum ProgressReason { "permission" => Permission, "question" => Question, "auth" => Auth, "error" => Error }
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum GroupMember {
    Terminal {
        terminal: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        before: Option<u64>,
    },
    Workspace { workspace: String },
}

wire_enum! {
    pub enum TerminalGroupOp (tag "kind") {
        "create" => Create {
            "name" name: String, "color" color: GroupColor,
            #[serde(skip_serializing_if = "Option::is_none")]
            "directory" directory: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "terminal" terminal: Option<u64>,
        },
        "update" => Update {
            "id" id: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "name" name: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "color" color: Option<GroupColor>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "directory" directory: Option<String>,
        },
        "delete" => Delete { "id" id: String },
        "assign" => Assign {
            "id" id: String,
            #[serde(flatten)]
            "member" member: GroupMember,
        },
        "unassign" => Unassign { "terminal" terminal: u64 },
    }
}

wire_values! {
    /// What a controlling device is: a person's browser, or an AI client's `deskway`
    /// (docs/architecture.md, "Identity").
    pub enum Role { "browser" => Browser, "ai" => Ai }
}

wire_values! {
    /// What AI clients may do on a computer now, as the computer reports it: never allowed or
    /// off, allowed, or allowed but stopped at the computer until a newer switch.
    pub enum AiState { "off" => Off, "on" => On, "stopped" => Stopped }
}

wire_values! {
    /// What AI clients may do on a device while AI is on (docs/devices.md, Access): view the
    /// picture, screenshots and UI; basic adds input, gestures and starting apps; full is all.
    pub enum Level { "view" => View, "basic" => Basic, "full" => Full }
}

impl Level {
    /// Whether this level includes everything `needed` allows.
    pub fn allows(self, needed: Level) -> bool {
        self.min(needed) == needed
    }

    /// The level that allows less.
    pub fn min(self, other: Level) -> Level {
        let rank = |level| match level {
            Level::View => 0,
            Level::Basic => 1,
            Level::Full => 2,
        };
        if rank(self) < rank(other) { self } else { other }
    }
}

wire_values! {
    /// What a browser of the account does to one AI session.
    pub enum AiAction { "pause" => Pause, "resume" => Resume, "end" => End }
}

wire_values! {
    /// How a device is used through the other entry of its link (docs/devices.md, Linking).
    pub enum LinkUse { "free" => Free, "ai" => Ai, "held" => Held }
}

wire_values! {
    /// What kind of device a proxied device is.
    pub enum Form { "phone" => Phone, "tablet" => Tablet, "emulator" => Emulator, "simulator" => Simulator }
}

wire_values! {
    /// How a host proxies a device.
    pub enum Access { "adb" => Adb, "wda" => Wda }
}

wire_values! {
    /// Why a host cannot use a proxied device now.
    pub enum Problem {
        "unauthorized" => Unauthorized, "offline" => Offline, "needs_setup" => NeedsSetup, "failed" => Failed,
        // It gives no serial number of its own, or the same one as another connected device.
        "indistinct" => Indistinct,
    }
}

wire_values! {
    pub enum ProxiedOs { "android" => Android, "ios" => Ios, "ipados" => Ipados }
}

wire_struct! {
    /// A device the host proxies for its account besides itself (docs/devices.md).
    pub struct ProxiedDevice {
        "id" id: String,
        "name" name: String,
        "os" os: ProxiedOs,
        "form" form: Form,
        "access" access: Access,
        "online" online: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        "problem" problem: Option<Problem>,
        "caps" caps: Vec<String>,
        "tools" tools: Vec<String>,
        "displays" displays: Vec<Display>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "holder" holder: Option<Holder>,
    }
}

impl Default for Role {
    fn default() -> Role {
        Role::Browser
    }
}

wire_struct! {
    /// A part of a display.
    pub struct Area { "x" x: f64, "y" y: f64, "w" w: f64, "h" h: f64 }
}

wire_struct! {
    /// One finger on the picture.
    pub struct TouchPoint {
        "i" id: u8,
        "x" x: f64,
        "y" y: f64,
    }
}

wire_struct! {
    /// Modifier state, as `getModifierState` reports it.
    pub struct Mods {
        "shift" shift: bool,
        "ctrl" ctrl: bool,
        "alt" alt: bool,
        "meta" meta: bool,
    }
}

wire_struct! {
    /// Toggle key state.
    pub struct Locks {
        "caps" caps: bool,
        "num" num: bool,
        "scroll" scroll: bool,
    }
}

wire_struct! {
    /// A file: name and size.
    pub struct Item {
        "n" n: String,
        "s" s: u64,
    }
}

wire_values! {
    /// Clipboard format kinds (RDP CLIPRDR model).
    pub enum FormatKind { "text" => Text, "html" => Html, "image" => Image, "files" => Files }
}

wire_struct! {
    /// One clipboard format.
    pub struct Format {
        "kind" kind: FormatKind,
        #[serde(skip_serializing_if = "Option::is_none")]
        "size" size: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "w" w: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "h" h: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        "items" items: Option<Vec<Item>>,
    }
}

wire_values! {
    pub enum TransferKind { "files" => Files, "image" => Image, "text" => Text, "html" => Html }
}

wire_values! {
    /// Why a transfer failed (file channel `err`, IPC `FilesFailed`).
    pub enum TransferError {
        "big" => Big, "locked" => Locked, "io" => Io, "gone" => Gone,
        "unsupported" => Unsupported, "timeout" => Timeout, "size" => Size, "image" => Image,
    }
}

wire_values! {
    /// Why a clipboard request was not answered (`cberr`, IPC `ClipboardFailed`).
    pub enum ClipboardError {
        "cancelled" => Cancelled, "gone" => Gone, "denied" => Denied,
        "big" => Big, "unsupported" => Unsupported, "io" => Io,
    }
}

/// Key labels of a layout: `KeyboardEvent.code` -> label.
pub type Labels = BTreeMap<String, String>;
