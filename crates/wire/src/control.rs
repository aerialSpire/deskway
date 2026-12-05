//! `control`: the reliable, ordered data channel ("input").

use super::types::{Display, Format, FormatKind, GroupColor, GroupOp, Labels, Locks, Mods, ClipboardError, Reason, ShellChoice, TerminalGroup, TerminalPresentation};
use super::{wire_enum, wire_struct, wire_values};

wire_struct! {
    pub struct TerminalSendFile {
        "path" path: String,
        "name" name: String,
        "size" size: u64,
    }
}

wire_values! {
    pub enum CaptureState { "no-display" => NoDisplay, "ready" => Ready }
}

wire_values! {
    pub enum DesktopVideoState {
        "paused" => Paused, "starting" => Starting, "ready" => Ready, "no-display" => NoDisplay,
    }
}

wire_values! {
    pub enum SendState { "ok" => Ok, "congested" => Congested }
}

wire_values! {
    pub enum Owner { "host" => Host, "browser" => Browser }
}

wire_values! {
    pub enum WorkspaceRefusal { "locked" => Locked, "no_user_session" => NoUserSession, "view_only" => ViewOnly }
}

wire_values! {
    pub enum UnlockResult { "ok" => Ok, "wrong" => Wrong, "wait" => Wait, "unavailable" => Unavailable }
}

#[derive(Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(transparent)]
pub struct Password(String);

impl Password {
    pub fn expose(&self) -> &str { &self.0 }
}

impl std::fmt::Debug for Password {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("[redacted]")
    }
}

impl Drop for Password {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.0.zeroize();
    }
}

wire_enum! {
    /// Every message on the control channel, both directions.
    pub enum Control (tag "t") {
        "hello" => Hello { "version" version: u32, "caps" caps: Vec<String> },
        "end" => End {
            "reason" reason: Reason,
            #[serde(skip_serializing_if = "Option::is_none")]
            "by" by: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "same" same: Option<bool>,
        },
        "k" => Key { "c" code: String, "d" down: bool },
        "kc" => Char { "ch" ch: String, "mods" mods: Mods },
        "x" => Text { "v" text: String },
        "sync" => Sync { "locks" locks: Locks, "mods" mods: Mods },
        "b" => Button { "b" button: u8, "d" down: bool, "x" x: f64, "y" y: f64 },
        "w" => Wheel { "dx" dx: f64, "dy" dy: f64 },
        "lc" => LocalCursor { "on" on: bool },
        "view" => View { "w" w: u32, "h" h: u32, "maxW" max_w: u32, "maxH" max_h: u32, "fps" fps: u32 },
        "display" => ChooseDisplay { "v" id: String },
        "capture-keyframe" => CaptureKeyframe {},
        "displays" => Displays { "list" list: Vec<Display>, "cur" cur: String },
        "workspace-access" => WorkspaceAccess {
            #[serde(skip_serializing_if = "Option::is_none")]
            "reason" reason: Option<WorkspaceRefusal>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "account" account: Option<String>,
        },
        "workspace-unlock" => WorkspaceUnlock { "password" password: Password },
        "workspace-unlock-result" => WorkspaceUnlockResult {
            "result" result: UnlockResult,
            #[serde(skip_serializing_if = "Option::is_none")]
            "tries" tries: Option<u8>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "seconds" seconds: Option<u32>,
        },
        "desktop-video" => DesktopVideo { "seq" seq: u32, "show" show: bool },
        "desktop-video-state" => DesktopVideoState { "seq" seq: u32, "state" state: DesktopVideoState },
        "send-rate" => SendRate { "state" state: SendState, "estimate" estimate: u32 },
        "reprobe" => Reprobe {},
        "open-terminal-url" => OpenTerminalUrl { "seq" seq: u32, "id" id: u64, "url" url: String },
        "open-terminal-url-result" => OpenTerminalUrlResult { "seq" seq: u32, "ok" ok: bool },
        "shells" => Shells {},
        "shell-settings" => ShellSettings {
            "shells" shells: Vec<ShellChoice>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "current" current: Option<ShellChoice>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "directory" directory: Option<String>,
        },
        "set-shell" => SetShell { "seq" seq: u32, "id" id: String },
        "set-shell-result" => SetShellResult { "seq" seq: u32, "ok" ok: bool },
        "terminal-list" => TerminalList { "rev" rev: u64, "more" more: bool, "terminals" terminals: Vec<TerminalPresentation>, "groups" groups: Vec<TerminalGroup> },
        "terminal-group" => TerminalGroup {
            "seq" seq: u32, "op" op: GroupOp,
            #[serde(skip_serializing_if = "Option::is_none")]
            "id" id: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "name" name: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "color" color: Option<GroupColor>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "directory" directory: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "terminal" terminal: Option<u64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "workspace" workspace: Option<String>,
        },
        "terminal-group-result" => TerminalGroupResult { "seq" seq: u32, "ok" ok: bool },
        "terminal-send-offer" => TerminalSendOffer { "id" id: u64, "files" files: Vec<TerminalSendFile> },
        "end-terminal" => EndTerminal { "id" id: u64 },
        "end-terminal-result" => EndTerminalResult { "id" id: u64, "ok" ok: bool },
        "capture" => Capture { "v" state: CaptureState },
        "desk" => Desk { "v" name: String },
        "cs" => CursorShape { "w" w: u32, "h" h: u32, "hx" hx: u32, "hy" hy: u32, "d" rgba: String },
        "layout" => Layout { "name" name: String, "labels" labels: Labels, "shift" shift: Labels },
        "clipshare" => ClipShare { "on" on: bool },
        "audio" => Audio { "on" on: bool },
        "cb" => Clipboard {
            #[serde(skip_serializing_if = "Option::is_none")]
            "gen" gen: Option<u64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "owner" owner: Option<Owner>,
            "formats" formats: Vec<Format>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "text" text: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "id" id: Option<String>,
        },
        "cbreq" => ClipboardRequest {
            "gen" gen: u64,
            "format" format: FormatKind,
            "id" id: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "i" i: Option<u32>,
        },
        "cbdata" => ClipboardData {
            "gen" gen: u64,
            "format" format: FormatKind,
            "id" id: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            "text" text: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "html" html: Option<String>,
            #[serde(skip_serializing_if = "Option::is_none")]
            "size" size: Option<u64>,
        },
        "cberr" => ClipboardFailed { "gen" gen: u64, "id" id: String, "why" why: ClipboardError },
    }
}
