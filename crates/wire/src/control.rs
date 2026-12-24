//! `control`: the reliable, ordered data channel.

use super::types::{Area, Display, Format, FormatKind, Holder, Labels, Locks, Mods, ClipboardError, Reason, ShellChoice, TerminalGroup, TerminalGroupOp, TerminalPresentation, TouchPoint, View};
use super::{wire_enum, wire_values};

wire_values! {
    pub enum CaptureState { "no-display" => NoDisplay, "ready" => Ready }
}

wire_values! {
    pub enum DeskCloseReason { "held" => Held, "left" => Left, "taken" => Taken, "ended" => Ended }
}

wire_values! {
    pub enum DeskRefusal { "active" => Active, "no_desktop" => NoDesktop, "permissions" => Permissions, "no_user_session" => NoUserSession }
}

wire_values! {
    pub enum SendState { "ok" => Ok, "congested" => Congested }
}

wire_values! {
    pub enum RateStrategy { "standard" => Standard, "steady" => Steady, "loss" => Loss }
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
        "touch" => Touch { "points" points: Vec<TouchPoint> },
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
        "desk-open" => DeskOpen {
            #[serde(skip_serializing_if = "Option::is_none")] "display" display: Option<String>,
            "view" view: View,
            #[serde(skip_serializing_if = "Option::is_none")] "force" force: Option<bool>,
        },
        "files-view" => FilesView { "visible" visible: bool },
        "desk-close" => DeskClose {},
        "desk-opened" => DeskOpened {},
        "desk-closed" => DeskClosed { "reason" reason: DeskCloseReason,
            #[serde(skip_serializing_if = "Option::is_none")] "by" by: Option<String> },
        "desk-refused" => DeskRefused { "why" why: DeskRefusal,
            #[serde(skip_serializing_if = "Option::is_none")] "holder" holder: Option<Holder> },
        "ai-act" => AiAct {
            "display" display: String,
            #[serde(skip_serializing_if = "Option::is_none")] "points" points: Option<Vec<TouchPoint>>,
            #[serde(skip_serializing_if = "Option::is_none")] "area" area: Option<Area>,
            "ms" ms: u32,
        },
        "send-rate" => SendRate { "state" state: SendState, "estimate" estimate: u32 },
        "rate-strategy" => RateStrategy { "strategy" strategy: RateStrategy },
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
        "terminal-list" => TerminalList { "epoch" epoch: String, "rev" rev: u64, "more" more: bool, "terminals" terminals: Vec<TerminalPresentation>,
            #[serde(skip_serializing_if = "Option::is_none")] "removed" removed: Option<Vec<u64>>,
            #[serde(skip_serializing_if = "Option::is_none")] "order" order: Option<Vec<u64>>,
            #[serde(skip_serializing_if = "Option::is_none")] "groups" groups: Option<Vec<TerminalGroup>> },
        "terminal-group" => TerminalGroup { "seq" seq: u32, "op" op: TerminalGroupOp },
        "terminal-group-result" => TerminalGroupResult { "seq" seq: u32, "ok" ok: bool },
        "terminal-send-offer" => TerminalSendOffer { "id" id: u64, "paths" paths: Vec<String> },
        "terminal-rename" => TerminalRename { "id" id: u64, "name" name: String },
        "terminal-seen" => TerminalSeen { "id" id: u64 },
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
