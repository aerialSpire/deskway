//! The computer a session controls, behind one interface.
//!
//! [`Platform`] is what a session asks of the computer; [`PlatformEvent`] is what the computer
//! reports back. [`Local`] carries it out in this process (the macOS app, the Windows agent);
//! [`Remote`] forwards it over the agent pipe (the Windows network service); on Android,
//! `android::Device` forwards it to the app over its bridge. Every method is
//! declared once, in the list below, which also makes its [`Call`] variant and the proxy's
//! forwarding: a new capability is one line here, one event, and its `Local` side.
//!
//! A session acts on the computer only while it holds it (docs/session-lifecycle.md,
//! "Authority"). The session that started video last holds it; every act of a session (`held`
//! below) carries the session's id, and `Local` obeys it only from the session holding the
//! computer, so an ended or replaced session's last acts never reach its successor, however
//! late they arrive.

use std::sync::mpsc::Sender;

use serde::{Deserialize, Serialize};
use wire::types::{ClipboardError, FormatKind, Item, Labels, Locks, Mods, TouchPoint};

use crate::display::DisplayInfo;

mod features;
pub(crate) use features::DeskParams;
pub use features::{WorkspaceSession, DesktopFeatures, Features, WorkspaceState};
mod router;
pub(crate) use router::Router;
pub(crate) mod pty;
pub(crate) mod shells;
// Linux and macOS name their volumes' kinds; tests cover it everywhere.
#[cfg(any(unix, test))]
pub(crate) mod volume;
pub use pty::Pty;

#[cfg(all(test, desktop_host))]
pub const TEST_DESKTOP: DesktopFeatures = DESKTOP;

#[cfg(all(test, any(target_os = "linux", target_os = "android")))]
pub const TEST_DESKTOP: DesktopFeatures = DesktopFeatures {
    // Desktop-independent signaling tests use a stand-in for the session thread.
    caps: |_| vec![wire::caps::DESK.into()],
    ai_awake: |_| {},
    tools: None,
    form: None,
};

#[cfg(desktop_host)]
pub const DESKTOP: DesktopFeatures = DesktopFeatures { caps: crate::session::desk::caps, ai_awake: crate::power::ai_active, tools: None, form: None };

#[cfg(desktop_host)]
pub use crate::power::prevent_sleep;

#[cfg(desktop_host)]
use crate::power::session as keep_awake;
// The Linux virtual desktop's pieces are in `linux::desk`; the Android app has its own platform.
#[cfg(any(desktop_host, target_os = "linux"))]
mod local;
#[cfg(any(desktop_host, target_os = "linux"))]
pub use local::Local;

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub use unix::without_echo;
#[cfg(unix)]
pub(crate) use unix::lock_file;

#[cfg(any(target_os = "macos", test))]
mod lock_wait;

// Android runs the Linux host's core; its own part is the bridge to the app (tested everywhere).
#[cfg(any(target_os = "linux", target_os = "android"))]
mod linux;
#[cfg(any(target_os = "linux", target_os = "android"))]
pub use linux::*;
#[cfg(any(target_os = "android", test))]
pub mod android;

/// The OS power state relevant to the keep-awake setting.
#[cfg(desktop_host)]
#[derive(Clone, Copy, Debug)]
pub enum PowerState {
    External,
    Battery(u8),
}

/// A window rectangle `[x, y, width, height]` in the platform's own units: physical pixels from the
/// top left on Windows, points from the bottom left on macOS.
#[cfg(desktop_host)]
pub type WindowFrame = [f64; 4];

/// A screen a window can be placed on: `key` names it while connected, `id` across reconnections,
/// and a saved frame must fit `restorable_bounds` to be restored there.
#[cfg(desktop_host)]
pub struct WindowScreen {
    pub key: String,
    pub id: String,
    pub restorable_bounds: WindowFrame,
}

#[cfg(windows)]
pub mod remote;
#[cfg(windows)]
pub use remote::Remote;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use self::windows::*;

#[cfg(all(target_os = "macos", any(target_arch = "aarch64", target_arch = "x86_64")))]
mod macos;
#[cfg(all(target_os = "macos", any(target_arch = "aarch64", target_arch = "x86_64")))]
pub use self::macos::*;

#[cfg(all(target_os = "macos", not(any(target_arch = "aarch64", target_arch = "x86_64"))))]
compile_error!("Deskway for macOS requires Apple silicon or 64-bit Intel");

/// The folder Files opens first and calls home: the person's own, or on a phone whose person allowed
/// it the storage its apps share.
pub fn files_home() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "android")]
    if let Some(shared) = android::shared_storage() { return Some(shared); }
    std::env::home_dir().filter(|home| home.is_absolute())
}

/// Whether Windows reserves this file name for a device (CON, NUL, COM1, LPT¹ …), whatever its
/// extension. Every system checks it, so names made here stay valid on Windows.
pub fn reserved_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().trim_end_matches(' ').to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|n| {
                matches!(n, "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
            })
        })
}

pub fn facts_name(name: &str) -> String {
    #[cfg(windows)]
    return name.to_string();
    #[cfg(not(windows))]
    crate::shown_name(name)
}

/// Declares the trait, the serialized form of each call, how a call is carried out on any
/// `Platform`, which calls set state a newly connected agent must be told again, and which are
/// a session's acts: those `held` take the acting session's id first.
macro_rules! platform {
    (
        held { $( $(#[$hdoc:meta])* fn $hname:ident($($harg:ident: $hty:ty),*) => $hvariant:ident $(, keep $hslot:ident)?; )* }
        free { $( $(#[$doc:meta])* fn $name:ident($($arg:ident: $ty:ty),*) => $variant:ident $(, keep $slot:ident $(for $replay_owner:ident)?)? $(, held $owner:ident)?; )* }
    ) => {
        pub trait Platform: Send + Sync {
            $( $(#[$hdoc])* fn $hname(&self, session: &str, $($harg: $hty),*); )*
            $( $(#[$doc])* fn $name(&self, $($arg: $ty),*); )*
        }

        /// One `Platform` method call, as it crosses the agent pipe.
        #[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
        pub enum Call {
            $( $hvariant { session: String, $($harg: $hty),* }, )*
            $( $variant { $($arg: $ty),* }, )*
        }

        impl Call {
            /// Carries the call out.
            #[cfg(any(windows, test))]
            pub fn apply(self, p: &dyn Platform) {
                match self {
                    $( Call::$hvariant { session, $($harg),* } => p.$hname(&session, $($harg),*), )*
                    $( Call::$variant { $($arg),* } => p.$name($($arg),*), )*
                }
            }

            /// Replay slot and its owner. The latest call per slot is replayed in order.
            #[cfg(any(windows, test))]
            pub fn replay(&self) -> (Option<&'static str>, Option<&str>) {
                match self {
                    $( Call::$hvariant { session, .. } => (None $(.or(Some(stringify!($hslot))))?, Some(session)), )*
                    $( Call::$variant { $($($replay_owner,)?)? .. } => (None $(.or(Some(stringify!($slot))))?, None $($(.or(Some($replay_owner.as_str())))?)?), )*
                }
            }

            /// The session whose act this is; None for what concerns the whole computer.
            pub fn held_by(&self) -> Option<&str> {
                match self {
                    $( Call::$hvariant { session, .. } => Some(session), )*
                    $( Call::$variant { $($owner,)? .. } => None $(.or(Some($owner.as_str())))?, )*
                }
            }
        }

        /// Forwards every method as its `Call`.
        pub trait Forward {
            fn forward(&self, call: Call);
        }

        impl<T: Forward + Send + Sync> Platform for T {
            $( fn $hname(&self, session: &str, $($harg: $hty),*) { self.forward(Call::$hvariant { session: session.to_string(), $($harg),* }) } )*
            $( fn $name(&self, $($arg: $ty),*) { self.forward(Call::$variant { $($arg),* }) } )*
        }
    };
}

platform! {
    held {
    // ---- video ----
    /// The session ended: capture stops, held input is released, a transfer half done is
    /// removed and the computer may sleep again.
    fn video_stop() => VideoStop, keep video_stop;
    /// Suspends capture while this controller retains the desk.
    fn video_pause() => VideoPause, keep video_pause;
    fn audio(on: bool) => Audio, keep audio;
    /// The viewer lost something and needs a keyframe.
    fn keyframe() => Keyframe;
    /// What video may spend, in bits per second (`desk::rate`).
    fn bitrate(bps: u32) => Bitrate;
    /// What this computer sends is queuing up (`desk::rate`): encoding waits until it drains,
    /// then encodes the screen as it is then.
    fn network_behind(behind: bool) => NetworkBehind;
    /// What the viewer accepts (`video::Constraints`; 0 = not known): the encoded size follows.
    fn view_constraints(w: u32, h: u32, max_w: u32, max_h: u32, fps: u32, level: u8) => ViewConstraints, keep view;
    /// The viewer draws the pointer itself: report it instead of drawing it into the video.
    fn local_cursor(on: bool) => LocalCursor, keep local_cursor;
    /// Captures this display (`DisplayInfo::id`) from now on.
    fn choose_display(id: String) => ChooseDisplay, keep display;

    // ---- input ----
    /// A position on the pointer display, 0..1 each way; `seq` is the browser's move sequence.
    fn mouse_move(x: f64, y: f64, seq: u64) => MouseMove;
    /// Relative motion in pixels (Pointer Lock), in the same sequence.
    fn mouse_move_by(dx: f64, dy: f64, seq: u64) => MouseMoveBy;
    fn mouse_button(button: u8, down: bool) => MouseButton;
    fn wheel(dx: f64, dy: f64) => Wheel;
    /// Every finger on a touch screen now (`input::touches`); empty when all are lifted.
    fn touch(points: Vec<TouchPoint>) => Touch;
    /// A key by its position (`KeyboardEvent.code`).
    fn key(code: String, down: bool) => Key;
    /// One character, typed with this computer's layout, with these modifiers held.
    fn char_key(ch: String, mods: Mods) => Char;
    fn text(text: String) => Text;
    /// Toggle keys and modifiers as the browser has them.
    fn sync_keys(locks: Locks, mods: Mods) => SyncKeys;
    /// The display that pointer positions refer to.
    fn pointer_display(display: DisplayInfo) => PointerDisplay;
    /// Lifts every key and button still held.
    fn release_all() => ReleaseAll;
    /// Answered `InputDone` under `id` once everything sent before it has been carried out, and
    /// the program in front has had a moment to take it in (an AI client's type and key).
    fn input_done(id: String) => InputDone;

    // ---- clipboard (see `clipboard`) ----
    /// Watch and serve the clipboard (sharing on and a session running) or not.
    fn clipboard_share(on: bool) => ClipboardShare, keep clipboard_share;
    /// The browser owns the clipboard: placeholders for its formats (delayed rendering).
    fn clipboard_announce(gen: u64, formats: Vec<ClipFormat>) => ClipboardAnnounce, keep clipboard_owner;
    /// Answers a `ClipboardRender`; neither text nor html: the paste gets nothing.
    fn clipboard_provide(gen: u64, format: FormatKind, id: String, text: Option<String>, html: Option<String>) => ClipboardProvide;
    /// Reads one format of this computer's clipboard for the browser (`i`: which file).
    fn clipboard_read(gen: u64, format: FormatKind, id: String, i: Option<u32>) => ClipboardRead;

    // ---- files ----
    /// A message on the browser's "file" channel (see `transfer`).
    fn file_message(text: String) => FileMessage;
    fn file_data(data: Bytes) => FileData;
    }

    free {
    fn desk_claim(session: String) => DeskClaim, keep desk_claim for session;
    /// Starts capture for the current desk holder on `display` (primary if unavailable or
    /// omitted) at the viewer's `view` constraints, in the send rate's state: what video may
    /// spend and whether encoding waits, until `bitrate` and `network_behind` say otherwise.
    fn video_start(session: String, generation: u32, view: Constraints, display: Option<String>, bitrate: u32, behind: bool) => VideoStart, keep video_start for session;
    /// One round of display previews, for the device list.
    fn thumbnails(on: bool) => Thumbnails, keep thumbnails;
    /// The AI client's session beside the person's (`None`: none): its input is carried out.
    fn ai_sessions(sessions: Vec<String>) => AiSessions, keep ai_sessions;
    /// One still of a display (`None`: the primary), at most `max` wide, for an AI client:
    /// answered `Snapshot` or `SnapshotFailed` under `id`.
    fn snapshot(id: String, display: Option<String>, max: u32) => Snapshot;

    // ---- desktop ----
    /// Lock by itself if the controlling side disappears during a session.
    fn auto_lock(on: bool) => AutoLock, keep auto_lock;

    // ---- system ----
    /// Start with the computer or not.
    fn autostart(on: bool) => AutoStart, keep autostart;
    /// The language of the notes shown at this computer: a catalog code, or None for the system's.
    fn language(code: Option<String>) => Language, keep language;
    /// Applies the enrollment's browser trust using the agent's protected certificate files.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn sync_server_root() => SyncServerRoot, keep server_root;
    }
}

impl Call {
    /// Input: the only acts an AI client's session may make on the computer, beside the
    /// person's. A call not named here is not, so a new one is the person's until said.
    pub fn is_input(&self) -> bool {
        matches!(
            self,
            Call::MouseMove { .. } | Call::MouseMoveBy { .. } | Call::MouseButton { .. } | Call::Wheel { .. } | Call::Touch { .. } | Call::Key { .. } | Call::Char { .. } | Call::Text { .. } | Call::PointerDisplay { .. } | Call::ReleaseAll { .. } | Call::InputDone { .. }
        )
    }
}

/// Who sends the input. The AI callers share one hand because the MCP layer serializes
/// their actions. Each hand keeps its held keys and buttons and its display.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Hand {
    Person,
    Ai,
}

/// Who holds the computer: `session` takes it; true if another one held it before.
pub(crate) fn take(owner: &mut Option<String>, session: String) -> bool {
    let replaced = owner.as_deref().is_some_and(|o| o != session);
    *owner = Some(session);
    replaced
}

/// The AI sessions whose input a platform carries out now, and which of them the hand they share
/// works for: MCP lets one act at a time.
#[derive(Default)]
pub(crate) struct AiHand {
    sessions: Vec<String>,
    acting: Option<Acting>,
    /// The session stopped part-way through a call: the rest of that call is refused too, up to
    /// its `InputDone`, also when the session may act again by then.
    cut: Option<String>,
}

/// The session whose input came last: what the hand holds, and still has to do, is its.
struct Acting {
    session: String,
    /// Input came since its last `InputDone`: a call of it is under way.
    midway: bool,
    /// The id of its last `InputDone`, when nothing came after.
    asked: Option<String>,
}

impl AiHand {
    /// From now on only `sessions` may act. Answers the one whose input ends by that, if any: the
    /// platform lets go of what the hand holds and drops what it still has to do. Its client is
    /// told here that not all was done.
    pub fn allow(&mut self, sessions: Vec<String>, events: &Sender<PlatformEvent>) -> Option<String> {
        self.sessions = sessions;
        let Acting { session, midway, asked } = self.acting.take_if(|a| !self.sessions.contains(&a.session))?;
        if midway {
            self.cut = Some(session.clone());
        }
        if let Some(id) = asked {
            // Nobody waits for it any more if it was answered.
            let _ = events.send(PlatformEvent::InputFailed { id });
        }
        Some(session)
    }

    /// Whether a session has the hand now: it had it for its last call and may still act.
    pub fn in_use(&self) -> bool {
        self.acting.is_some()
    }

    fn takes(&mut self, session: &str, call: &Call) -> bool {
        if self.cut.as_deref() == Some(session) {
            self.cut.take_if(|_| matches!(call, Call::InputDone { .. }));
            return false;
        }
        if !self.sessions.iter().any(|id| id == session) {
            return false;
        }
        if self.acting.as_ref().is_none_or(|a| a.session != session) {
            self.acting = Some(Acting { session: session.to_owned(), midway: false, asked: None });
        }
        let acting = self.acting.as_mut().expect("just set");
        match call {
            Call::InputDone { id, .. } => (acting.midway, acting.asked) = (false, Some(id.clone())),
            Call::ReleaseAll { .. } => {}
            _ => (acting.midway, acting.asked) = (true, None),
        }
        true
    }
}

/// Whose `call` it is (for every platform in this process: `Local`, proxied devices), when it is
/// carried out: a session's act only from the session holding the computer, or input from the AI
/// client's; what concerns the whole computer always (as the person's, which has no effect for
/// calls that are no one's). A session that asks whether its input was done, when it is not
/// obeyed, is told here that it was not.
pub(crate) fn obeyed(owner: Option<&str>, ai: &mut AiHand, call: &Call, events: &Sender<PlatformEvent>) -> Option<Hand> {
    match call.held_by() {
        None => return Some(Hand::Person),
        Some(s) if owner == Some(s) => return Some(Hand::Person),
        Some(s) if call.is_input() && ai.takes(s, call) => return Some(Hand::Ai),
        Some(_) => {}
    }
    if let Call::InputDone { id, .. } = call {
        let _ = events.send(PlatformEvent::InputFailed { id: id.clone() });
    }
    None
}

/// Answers the platform gives under an id (an AI client's screenshot), each to the one that
/// asked: it expects one before asking, and the router hands it over.
#[derive(Default)]
pub struct Replies(std::sync::Mutex<std::collections::HashMap<String, std::sync::mpsc::Sender<PlatformEvent>>>);

impl Replies {
    pub fn expect(&self, id: &str) -> std::sync::mpsc::Receiver<PlatformEvent> {
        let (tx, rx) = std::sync::mpsc::channel();
        self.0.lock().unwrap().insert(id.to_string(), tx);
        rx
    }

    pub fn forget(&self, id: &str) {
        self.0.lock().unwrap().remove(id);
    }

    /// Hands `e` to whoever expects it; gives it back when it is no answer anyone waits for.
    pub fn answer(&self, e: PlatformEvent) -> Option<PlatformEvent> {
        let id = match &e {
            PlatformEvent::Snapshot { id, .. } | PlatformEvent::SnapshotFailed { id }
            | PlatformEvent::InputDone { id } | PlatformEvent::InputFailed { id } => id.clone(),
            _ => return Some(e),
        };
        if let Some(tx) = self.0.lock().unwrap().remove(&id) {
            let _ = tx.send(e);
        }
        None
    }
}

/// One clipboard format, as it crosses the agent pipe. The same fields as the wire `Format`,
/// without its skipped fields (the pipe's encoding is not self-describing).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ClipFormat {
    pub kind: FormatKind,
    pub size: Option<u64>,
    pub w: Option<u32>,
    pub h: Option<u32>,
    pub items: Option<Vec<Item>>,
}

impl ClipFormat {
    pub fn of(kind: FormatKind) -> ClipFormat {
        ClipFormat { kind, size: None, w: None, h: None, items: None }
    }
}

/// What the viewer accepts. Zero means "not known".
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Constraints {
    /// Viewport, device pixels.
    pub w: u32,
    pub h: u32,
    /// Largest size the viewer decodes smoothly (MediaCapabilities), as a box.
    pub max_w: u32,
    pub max_h: u32,
    /// Frames a second the viewer takes: what it decodes smoothly at that size, or fewer when
    /// the person prefers a sharper picture to a smoother one.
    pub fps: u32,
    /// `level_idc` from the negotiated `profile-level-id`.
    pub level: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CursorShape {
    pub w: usize,
    pub h: usize,
    pub hx: i32,
    pub hy: i32,
    #[serde(with = "crate::platform::raw_bytes")]
    pub rgba: Vec<u8>,
}

/// A line for the person at this computer, beside "… is in control".
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct TransferNote {
    pub text: String,
    /// The folder the files went to, for an “Open folder” button.
    pub folder: Option<String>,
}

/// What the computer reports.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub enum PlatformEvent {
    /// One encoded H.264 access unit (Annex B).
    Frame(Bytes),
    CaptureUpdate { session: String, generation: u32, event: Box<PlatformEvent> },
    /// The display being captured, among all attached.
    Capturing { list: Vec<DisplayInfo>, current: DisplayInfo },
    /// A new encoder runs: its size, and the most that size can use (bits per second).
    EncodedSize { w: u32, h: u32, max_bitrate: u32 },
    /// False while no display can be captured (none attached); true again with the next frame.
    CaptureAvailable(bool),
    CursorShape(CursorShape),
    /// `seq`: the last pointer move applied when the position was read.
    CursorPosition { x: f64, y: f64, visible: bool, seq: u64 },
    /// The keyboard layout in use, with each key's label without and with Shift.
    LayoutChanged { name: String, labels: Labels, shift: Labels },
    /// A JPEG preview of one display.
    Thumbnail { display: String, jpeg: Bytes },
    /// The still asked for under `id`: JPEG, `w`×`h`, of `display`.
    Snapshot { id: String, display: String, jpeg: Bytes, w: u32, h: u32 },
    /// The still asked for under `id` could not be taken.
    SnapshotFailed { id: String },
    /// The input sent before `input_done(id)` has been carried out.
    InputDone { id: String },
    /// Not all of it could be.
    InputFailed { id: String },
    ServerRootSynced { error: Option<String> },
    /// Every display attached.
    DisplaysChanged(Vec<DisplayInfo>),
    /// The desktop that has input now.
    Desktop(Desk),
    /// For the browser's "file" channel.
    FileMessage(String),
    /// Bytes for the browser's "file" channel, after the `meta` they belong to.
    FileData(Bytes),
    /// Something was copied on this computer (never reported while sharing is off).
    ClipboardChanged { formats: Vec<ClipFormat>, text: Option<String> },
    /// The answer to `clipboard_announce`: the placeholders are in place (`why` None), or not.
    ClipboardAnnounced { gen: u64, why: Option<ClipboardError> },
    /// Something on this computer pastes from one of the browser's placeholders.
    ClipboardRender { gen: u64, format: FormatKind, id: String },
    /// Answers `clipboard_read`: inline, or `size` bytes that follow as `meta`, `FileData`, `fin`.
    ClipboardData { gen: u64, format: FormatKind, id: String, name: Option<String>, text: Option<String>, html: Option<String>, size: Option<u64> },
    /// A `clipboard_read` cannot be answered.
    ClipboardFailed { gen: u64, id: String, why: ClipboardError },
    /// A line for the person at this computer about a transfer.
    TransferNote(Option<TransferNote>),
    /// One 20 ms Opus frame, timestamped in 48 kHz samples since capture started.
    Audio { data: Bytes, pts: u64 },
}

/// What the person at the computer is looking at. Windows shows the lock screen, the sign-in
/// screen and UAC prompts on desktops of their own.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Desk {
    /// The signed-in user's desktop.
    Default,
    /// Lock screen, sign-in screen or Ctrl+Alt+Del screen.
    Winlogon,
    /// A UAC prompt or another secure desktop.
    Other,
}

impl Desk {
    pub fn as_str(self) -> &'static str {
        match self {
            Desk::Default => "default",
            Desk::Winlogon => "winlogon",
            Desk::Other => "other",
        }
    }
}

/// Sound as sessions send it: Opus at 48 kHz, which `PlatformEvent::Audio` counts its samples in.
pub const AUDIO_RATE: u32 = 48_000;
pub const AUDIO_BITRATE: u32 = 64_000;

/// How many samples at `AUDIO_RATE` a duration is.
pub fn audio_samples(duration: std::time::Duration) -> u64 {
    (duration.as_nanos() * u128::from(AUDIO_RATE) / 1_000_000_000) as u64
}

/// Binary data (video frames, file chunks): raw bytes on the agent pipe, never a list of numbers.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Bytes(pub Vec<u8>);

impl Serialize for Bytes {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        raw_bytes::serialize(&self.0, s)
    }
}

impl<'de> Deserialize<'de> for Bytes {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        raw_bytes::deserialize(d).map(Bytes)
    }
}

/// `#[serde(with = "crate::platform::raw_bytes")]` for byte fields: one byte string, not a
/// sequence of single bytes.
pub mod raw_bytes {
    use serde::de::{Error, SeqAccess, Visitor};
    use serde::{Deserializer, Serializer};

    pub fn serialize<S: Serializer>(data: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_bytes(data)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        struct Raw;
        impl<'de> Visitor<'de> for Raw {
            type Value = Vec<u8>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("bytes")
            }
            fn visit_bytes<E: Error>(self, v: &[u8]) -> Result<Vec<u8>, E> {
                Ok(v.to_vec())
            }
            fn visit_byte_buf<E: Error>(self, v: Vec<u8>) -> Result<Vec<u8>, E> {
                Ok(v)
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Vec<u8>, A::Error> {
                let mut out = Vec::with_capacity(seq.size_hint().unwrap_or(0).min(1 << 16));
                while let Some(b) = seq.next_element()? {
                    out.push(b);
                }
                Ok(out)
            }
        }
        d.deserialize_byte_buf(Raw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn windows_device_names_are_reserved_with_any_extension() {
        for (name, reserved) in [
            ("nul", true), ("CON.txt", true), ("con .txt", true), ("conin$", true), ("COM0", true),
            ("lpt9.log", true), ("CoM¹.txt", true), ("COM10", false), ("auxiliary", false), ("file", false),
        ] {
            assert_eq!(reserved_device_name(name), reserved, "{name:?}");
        }
    }

    /// The agent pipe carries `Call` and `PlatformEvent` (externally tagged, in the pipe's own
    /// encoding). The messages the definition lists for it are these, by name and fields.
    #[test]
    fn the_current_agent_pipe_messages_are_these_calls_and_events() {
        use std::collections::BTreeSet;
        let f = ClipFormat::of(FormatKind::Text);
        let mine: BTreeSet<(String, BTreeSet<String>)> = [
            serde_json::to_value(Call::Audio { session: "s1".into(), on: true }).unwrap(),
            serde_json::to_value(PlatformEvent::Audio { data: Bytes(vec![1, 2, 3]), pts: 960 }).unwrap(),
            serde_json::to_value(Call::VideoStart { session: "s1".into(), generation: 1, view: Constraints::default(), display: Some("A".into()), bitrate: 1, behind: false }).unwrap(),
            serde_json::to_value(Call::ViewConstraints { session: "s1".into(), w: 1, h: 1, max_w: 1, max_h: 1, fps: 1, level: 1 }).unwrap(),
            serde_json::to_value(Call::ClipboardShare { session: "s1".into(), on: true }).unwrap(),
            serde_json::to_value(Call::ClipboardAnnounce { session: "s1".into(), gen: 1, formats: vec![f.clone()] }).unwrap(),
            serde_json::to_value(Call::ClipboardProvide { session: "s1".into(), gen: 1, format: FormatKind::Text, id: "p1".into(), text: None, html: None }).unwrap(),
            serde_json::to_value(Call::ClipboardRead { session: "s1".into(), gen: 1, format: FormatKind::Text, id: "r".into(), i: None }).unwrap(),
            serde_json::to_value(PlatformEvent::EncodedSize { w: 1, h: 1, max_bitrate: 1 }).unwrap(),
            serde_json::to_value(PlatformEvent::ClipboardChanged { formats: vec![f], text: None }).unwrap(),
            serde_json::to_value(PlatformEvent::ClipboardAnnounced { gen: 1, why: None }).unwrap(),
            serde_json::to_value(PlatformEvent::ClipboardRender { gen: 1, format: FormatKind::Html, id: "p1".into() }).unwrap(),
            serde_json::to_value(PlatformEvent::ClipboardData { gen: 1, format: FormatKind::Text, id: "r".into(), name: None, text: None, html: None, size: None }).unwrap(),
            serde_json::to_value(PlatformEvent::ClipboardFailed { gen: 1, id: "r".into(), why: ClipboardError::Gone }).unwrap(),
        ]
        .into_iter()
        .map(|v| {
            let (name, body) = v.as_object().unwrap().iter().next().map(|(k, b)| (k.clone(), b.clone())).unwrap();
            (name, body.as_object().unwrap().keys().cloned().collect())
        })
        .collect();
        assert_eq!(mine, wire::contract::current("ipc"));
    }

    #[derive(Default)]
    struct Log(Mutex<Vec<Call>>);
    impl Forward for Log {
        fn forward(&self, call: Call) {
            self.0.lock().unwrap().push(call);
        }
    }

    #[test]
    fn every_method_is_one_call_and_back() {
        let log = Log::default();
        log.key("s1", "KeyA".into(), true);
        log.file_data("s1", Bytes(vec![0, 1, 255]));
        log.video_start("s1".into(), 1, Constraints::default(), None, 1, false);
        log.thumbnails(true);
        let calls = std::mem::take(&mut *log.0.lock().unwrap());
        assert_eq!(calls[0], Call::Key { session: "s1".into(), code: "KeyA".into(), down: true });
        assert_eq!(calls.iter().map(Call::held_by).collect::<Vec<_>>(), [Some("s1"), Some("s1"), None, None], "a session's acts carry it");
        // Carried out on another platform, the same calls arrive.
        let again = Log::default();
        for c in calls.clone() {
            c.apply(&again);
        }
        assert_eq!(*again.0.lock().unwrap(), calls);
    }

    #[test]
    fn clipboard_calls_cross_the_pipe_encoding() {
        // The pipe's encoding is not self-describing: optional fields must survive it.
        let opts = || bincode::DefaultOptions::new();
        use bincode::Options;
        let c = Call::ClipboardAnnounce { session: "s1".into(), gen: 7, formats: vec![ClipFormat { size: Some(3), ..ClipFormat::of(FormatKind::Image) }, ClipFormat::of(FormatKind::Text)] };
        let back: Call = opts().deserialize(&opts().serialize(&c).unwrap()).unwrap();
        assert_eq!(back, c);
        let e = PlatformEvent::ClipboardData { gen: 2, format: FormatKind::Files, id: "g".into(), name: Some("a.pdf".into()), text: None, html: None, size: Some(9) };
        let back: PlatformEvent = opts().deserialize(&opts().serialize(&e).unwrap()).unwrap();
        assert_eq!(back, e);
    }

    #[test]
    fn only_state_setting_calls_have_a_slot() {
        // Separate slots: a newer session's start and an older one's stop both replay, in order.
        assert_eq!(Call::VideoStart { session: "s".into(), generation: 1, view: Default::default(), display: None, bitrate: 1, behind: false }.replay(), (Some("video_start"), Some("s")));
        assert_eq!(Call::VideoStop { session: "s".into() }.replay(), (Some("video_stop"), Some("s")));
        assert_eq!(Call::AutoLock { on: true }.replay(), (Some("auto_lock"), None));
        assert_eq!(Call::Key { session: "s".into(), code: "KeyA".into(), down: true }.replay().0, None);
        assert_eq!(Call::Keyframe { session: "s".into() }.replay().0, None);
    }
}
