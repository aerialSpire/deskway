//! This phone as a [`Platform`]: a session's calls become bridge messages to the app, and what
//! the app reports becomes [`PlatformEvent`]s. Which session's acts are carried out is decided
//! as on every platform ([`obeyed`]); the app carries out whatever it is sent.
//!
//! A touch screen has no pointer of its own: the primary button pressed, moved and released is
//! one finger; the secondary and middle buttons are Back and Home, as for devices reached over
//! ADB (`devices::android::input`). The person's hand and the AI clients' each have a pointer,
//! fingers and modifiers of their own; the phone has one screen, so the app is told every finger
//! down now, whoever's it is. The app has no sound, clipboard or file channel through this path.

use std::sync::mpsc::Sender;
use std::sync::Mutex;

use wire::types::TouchPoint;

use super::bridge::{AppMessage, Failure, Finger, HostMessage};
use crate::devices::android::input::{meta_state, modifier, shortcut_key};
use crate::display::DisplayInfo;
use crate::input::keys;
use crate::platform::{obeyed, take, AiHand, Bytes, Call, Constraints, Desk, Forward, Hand, PlatformEvent};
use crate::video::annexb;
use crate::video::size::{self, Encoding, Level};

/// The one display, as sessions name it.
const SCREEN: &str = "screen";
/// The longer side of a device-list preview.
const THUMB_MAX: u32 = 480;

/// Android keycodes of the phone's own keys the middle and secondary buttons press.
const KEYCODE_HOME: u32 = 3;
const KEYCODE_BACK: u32 = 4;
/// A key Android does not have: the app says that nothing took it.
const KEYCODE_UNKNOWN: u32 = 0;
/// Android's meta state of Caps Lock.
const CAPS_LOCK_ON: u32 = 0x10_0000;

/// The finger a hand's pointer is, on the bridge: after the ids its own fingers may have (0..=255).
const POINTER_FINGER: u32 = 256;
/// The AI clients' fingers come after all of the person's.
const AI_FINGERS: u32 = 512;

pub struct Device {
    out: Sender<HostMessage>,
    events: Sender<PlatformEvent>,
    /// The highest level the phone's encoder has.
    encoder: Level,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// The screen in pixels as the app last reported it (0 until it has).
    screen: (u32, u32),
    locked: Option<bool>,
    owner: Option<String>,
    ai: AiHand,
    /// The session and generation frames go to, while video runs.
    capture: Option<(String, u32)>,
    view: Constraints,
    /// What the app encodes at, while video runs.
    encoding: Option<Encoding>,
    bitrate: u32,
    behind: bool,
    /// After a start or a keyframe request, frames are dropped until one a viewer can start at.
    awaiting_key: bool,
    person: Held,
    ai_held: Held,
    /// Stills asked for under these ids: an AI client's, or the next device-list preview.
    snapshots: Vec<String>,
    thumbnail: Option<String>,
    thumbnails_asked: u64,
}

/// What one hand does: where its pointer is, 0..1 each way, and whether it touches; its fingers;
/// the modifiers it holds, as Android meta state.
#[derive(Default)]
struct Held {
    x: f64,
    y: f64,
    down: bool,
    fingers: Vec<TouchPoint>,
    meta: u32,
}

impl Held {
    /// The fingers this hand has on the screen, under the bridge's ids from `first` on.
    fn touching(&self, first: u32) -> impl Iterator<Item = Finger> + '_ {
        let pointer = self.down.then_some(Finger { id: first + POINTER_FINGER, x: self.x, y: self.y });
        self.fingers.iter().map(move |p| Finger { id: first + u32::from(p.id), x: p.x, y: p.y }).chain(pointer)
    }

    /// Lifts everything held (Caps Lock is a state, not held); whether a finger was down.
    fn lift(&mut self) -> bool {
        self.meta &= CAPS_LOCK_ON;
        let touching = self.down || !self.fingers.is_empty();
        self.down = false;
        self.fingers.clear();
        touching
    }
}

impl State {
    fn held(&mut self, hand: Hand) -> &mut Held {
        match hand {
            Hand::Person => &mut self.person,
            Hand::Ai => &mut self.ai_held,
        }
    }
}

/// The one display of a screen of `w`×`h` pixels.
fn display(w: u32, h: u32) -> DisplayInfo {
    DisplayInfo { id: SCREEN.into(), x: 0, y: 0, w: w as i32, h: h as i32, primary: true }
}

impl Device {
    /// `encoder_level`: the `level_idc` the app reported for its encoder (an unknown one counts as
    /// level 3.1, which every Android encoder has).
    pub fn new(out: Sender<HostMessage>, events: Sender<PlatformEvent>, encoder_level: u8) -> Device {
        let encoder = Level::from_idc(encoder_level).or(Level::from_idc(31)).expect("level 3.1 exists");
        Device { out, events, encoder, state: Mutex::new(State::default()) }
    }

    /// Has the app encode the screen for the viewer's constraints, at the size every platform
    /// chooses (`video::size`). Video that runs at just that already goes on: each start costs
    /// the phone a new encoder.
    fn encode(&self, s: &mut State) {
        let e = size::choose((s.screen.0 as usize, s.screen.1 as usize), &s.view, self.encoder);
        if s.encoding.replace(e) == Some(e) {
            return;
        }
        s.awaiting_key = true;
        self.send(HostMessage::VideoStart { w: e.w as u32, h: e.h as u32, fps: e.fps, level: e.level.idc, bitrate: s.bitrate.min(e.max_bitrate), behind: s.behind });
    }

    /// The screen's size changed (or became known): sessions see the display; video that runs is
    /// encoded afresh for it.
    pub fn screen(&self, w: u32, h: u32) {
        let mut s = self.state.lock().unwrap();
        if s.screen == (w, h) {
            return;
        }
        s.screen = (w, h);
        let _ = self.events.send(PlatformEvent::DisplaysChanged(vec![display(w, h)]));
        if s.capture.is_some() {
            self.encode(&mut s);
        }
    }

    fn send(&self, message: HostMessage) {
        let _ = self.out.send(message);
    }

    /// The phone locked or unlocked: AI clients read it in `device_info`.
    pub fn locked(&self, locked: bool) {
        if self.state.lock().unwrap().locked.replace(locked) != Some(locked) {
            let _ = self.events.send(PlatformEvent::Desktop(if locked { Desk::Winlogon } else { Desk::Default }));
        }
    }

    /// Tells the app every finger down now, after `hand` changed its own.
    fn send_fingers(&self, s: &State, hand: Hand) {
        let fingers = s.person.touching(0).chain(s.ai_held.touching(AI_FINGERS)).collect();
        self.send(HostMessage::Touch { ai: hand == Hand::Ai, fingers });
    }

    /// Lifts what a hand still holds, so a session that ends or loses the phone leaves nothing
    /// held.
    fn release(&self, s: &mut State, hand: Hand) {
        if s.held(hand).lift() {
            self.send_fingers(s, hand);
        }
    }

    fn stop_video(&self, s: &mut State) {
        s.capture = None;
        s.encoding = None;
        self.send(HostMessage::VideoStop);
    }

    /// Takes what the app reports that concerns sessions; gives back anything else. Requests of
    /// the workspace were answered before (`Requests::answer`), so a failure that is not a
    /// still's is of input.
    pub fn receive(&self, message: AppMessage) -> Option<AppMessage> {
        let mut s = self.state.lock().unwrap();
        let update = |s: &State, event: PlatformEvent| {
            if let Some((session, generation)) = &s.capture {
                let _ = self.events.send(PlatformEvent::CaptureUpdate { session: session.clone(), generation: *generation, event: Box::new(event) });
            }
        };
        match message {
            AppMessage::Capture { w, h } => {
                let screen = display(s.screen.0, s.screen.1);
                update(&s, PlatformEvent::Capturing { list: vec![screen.clone()], current: screen });
                let max_bitrate = size::choose((w as usize, h as usize), &Constraints::default(), self.encoder).max_bitrate;
                update(&s, PlatformEvent::EncodedSize { w, h, max_bitrate });
                update(&s, PlatformEvent::CaptureAvailable(true));
            }
            AppMessage::CaptureEnded => update(&s, PlatformEvent::CaptureAvailable(false)),
            AppMessage::Frame { data, .. } => {
                if s.awaiting_key && !annexb::starts_stream(&data.0) {
                    return None;
                }
                s.awaiting_key = false;
                update(&s, PlatformEvent::Frame(Bytes(data.0)));
            }
            AppMessage::Snapshot { id, w, h, jpeg } => {
                if s.thumbnail.as_ref() == Some(&id) {
                    s.thumbnail = None;
                    let _ = self.events.send(PlatformEvent::Thumbnail { display: SCREEN.into(), jpeg: Bytes(jpeg.0) });
                } else if take_id(&mut s.snapshots, &id) {
                    let _ = self.events.send(PlatformEvent::Snapshot { id, display: SCREEN.into(), jpeg: Bytes(jpeg.0), w, h });
                }
            }
            AppMessage::Failed { id, why } => {
                if s.thumbnail.as_ref() == Some(&id) {
                    s.thumbnail = None;
                } else if take_id(&mut s.snapshots, &id) {
                    if why == Failure::Protected {
                        eprintln!("snapshot {id}: the screen shows protected content");
                    }
                    let _ = self.events.send(PlatformEvent::SnapshotFailed { id });
                } else {
                    let _ = self.events.send(PlatformEvent::InputFailed { id });
                }
            }
            AppMessage::Done { id } => {
                let _ = self.events.send(PlatformEvent::InputDone { id });
            }
            other => return Some(other),
        }
        None
    }
}

/// Whether `id` was awaited; it no longer is.
fn take_id(ids: &mut Vec<String>, id: &str) -> bool {
    let before = ids.len();
    ids.retain(|i| i != id);
    ids.len() != before
}

impl Forward for Device {
    fn forward(&self, call: Call) {
        let mut state = self.state.lock().unwrap();
        let s = &mut *state;
        let Some(hand) = obeyed(s.owner.as_deref(), &mut s.ai, &call, &self.events) else { return };
        let ai = hand == Hand::Ai;
        match call {
            Call::DeskClaim { session } => {
                if take(&mut s.owner, session) {
                    self.release(s, Hand::Person);
                    self.stop_video(s);
                }
            }
            Call::VideoStart { session, generation, view, bitrate, behind, .. } => {
                if s.owner.as_deref() == Some(session.as_str()) {
                    s.capture = Some((session, generation));
                    s.view = view;
                    s.bitrate = bitrate;
                    s.behind = behind;
                    s.encoding = None;
                    self.encode(s);
                }
            }
            Call::VideoPause { .. } => self.stop_video(s),
            Call::VideoStop { .. } => {
                s.owner = None;
                self.release(s, Hand::Person);
                self.stop_video(s);
            }
            Call::Keyframe { .. } => {
                s.awaiting_key = true;
                self.send(HostMessage::Keyframe);
            }
            Call::Bitrate { bps, .. } => {
                s.bitrate = bps;
                self.send(HostMessage::Bitrate { bps });
            }
            Call::NetworkBehind { behind, .. } => {
                s.behind = behind;
                self.send(HostMessage::NetworkBehind { behind });
            }
            Call::ViewConstraints { w, h, max_w, max_h, fps, level, .. } => {
                s.view = Constraints { w, h, max_w, max_h, fps, level };
                if s.capture.is_some() {
                    self.encode(s);
                }
            }
            Call::Thumbnails { on } => {
                if on && s.thumbnail.is_none() {
                    s.thumbnails_asked += 1;
                    let id = format!("thumbnail-{}", s.thumbnails_asked);
                    s.thumbnail = Some(id.clone());
                    // A preview is no reason to light the phone.
                    self.send(HostMessage::Snapshot { id, max: THUMB_MAX, wake: false });
                }
            }
            Call::Snapshot { id, max, .. } => {
                s.snapshots.push(id.clone());
                self.send(HostMessage::Snapshot { id, max, wake: true });
            }
            Call::AiSessions { sessions } => {
                if s.ai.allow(sessions, &self.events).is_some() {
                    self.release(s, Hand::Ai);
                    // The app keeps what failed for the next `Done`: that is not the next client's.
                    self.send(HostMessage::Done { ai: true, id: "released".into() });
                }
            }

            Call::MouseMove { x, y, .. } => {
                let held = s.held(hand);
                (held.x, held.y) = (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
                if held.down {
                    self.send_fingers(s, hand);
                }
            }
            Call::MouseButton { button, down, .. } => match button {
                0 => {
                    if std::mem::replace(&mut s.held(hand).down, down) != down {
                        self.send_fingers(s, hand);
                    }
                }
                1 if down => self.send(HostMessage::Key { ai, code: KEYCODE_HOME, meta: 0 }),
                2 if down => self.send(HostMessage::Key { ai, code: KEYCODE_BACK, meta: 0 }),
                _ => {}
            },
            Call::Touch { points, .. } => {
                s.held(hand).fingers = points;
                self.send_fingers(s, hand);
            }
            Call::Wheel { dx, dy, .. } => {
                let held = s.held(hand);
                self.send(HostMessage::Scroll { ai, x: held.x, y: held.y, dx, dy });
            }
            Call::Key { code, down, .. } => {
                let held = s.held(hand);
                if let Some(bit) = modifier(&code) {
                    held.meta = if down { held.meta | bit } else { held.meta & !bit };
                } else if down {
                    // The app presses and releases it: one press per key down.
                    let code = keys::android(&code).unwrap_or(KEYCODE_UNKNOWN);
                    self.send(HostMessage::Key { ai, code, meta: held.meta });
                }
            }
            Call::SyncKeys { locks, mods, .. } => {
                s.held(hand).meta = meta_state(&mods) | if locks.caps { CAPS_LOCK_ON } else { 0 };
            }
            Call::Char { ch, mods, .. } => {
                // With Ctrl, Alt or Meta it is a shortcut, which is a key; else it is typed.
                if !(mods.ctrl || mods.alt || mods.meta) {
                    self.send(HostMessage::Text { ai, text: ch });
                } else {
                    let (code, meta) = shortcut_key(&ch, &mods).unwrap_or((KEYCODE_UNKNOWN, 0));
                    self.send(HostMessage::Key { ai, code, meta });
                }
            }
            Call::Text { text, .. } => self.send(HostMessage::Text { ai, text }),
            Call::ReleaseAll { .. } => self.release(s, hand),
            Call::InputDone { id, .. } => self.send(HostMessage::Done { ai, id }),
            Call::Language { code } => crate::i18n::set(code.as_deref()),
            Call::ClipboardRead { gen, id, .. } => {
                let _ = self.events.send(PlatformEvent::ClipboardFailed { gen, id, why: wire::types::ClipboardError::Unsupported });
            }
            Call::ClipboardAnnounce { gen, .. } => {
                let _ = self.events.send(PlatformEvent::ClipboardAnnounced { gen, why: Some(wire::types::ClipboardError::Unsupported) });
            }

            // Relative motion, the drawn pointer and display choice have nothing to act on with
            // touch; the rest is not offered on the phone.
            Call::MouseMoveBy { .. } | Call::LocalCursor { .. } | Call::ChooseDisplay { .. } | Call::PointerDisplay { .. }
            | Call::Audio { .. } | Call::ClipboardShare { .. } | Call::ClipboardProvide { .. } | Call::FileMessage { .. } | Call::FileData { .. }
            | Call::AutoLock { .. } | Call::AutoStart { .. } | Call::SyncServerRoot {} => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::Platform;
    use adb::scrcpy::meta;
    use std::sync::mpsc::{channel, Receiver};
    use wire::types::{Locks, Mods};

    fn device() -> (Device, Receiver<HostMessage>, Receiver<PlatformEvent>) {
        let (out, sent) = channel();
        let (events, reported) = channel();
        let device = Device::new(out, events, 42);
        device.screen(1080, 2400);
        let _ = reported.try_recv();
        (device, sent, reported)
    }

    fn view() -> Constraints {
        Constraints { w: 1280, h: 720, max_w: 1920, max_h: 1080, fps: 30, level: 41 }
    }

    const IDR: &[u8] = &[0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x68, 2, 0, 0, 1, 0x65, 3];
    const P: &[u8] = &[0, 0, 0, 1, 0x41, 4];

    fn frame(data: &[u8]) -> AppMessage {
        AppMessage::Frame { key: false, data: super::super::bridge::Base64(data.to_vec()) }
    }

    fn frames(reported: &Receiver<PlatformEvent>) -> Vec<Vec<u8>> {
        reported.try_iter().filter_map(|e| match e {
            PlatformEvent::CaptureUpdate { event, .. } => match *event {
                PlatformEvent::Frame(Bytes(data)) => Some(data),
                _ => None,
            },
            _ => None,
        }).collect()
    }

    #[test]
    fn video_starts_for_the_holder_and_delivers_from_a_complete_key_frame() {
        let (d, sent, reported) = device();
        d.video_start("s1".into(), 1, view(), None, 2_000_000, false);
        assert!(sent.try_recv().is_err(), "nobody holds the phone yet");
        d.desk_claim("s1".into());
        d.video_start("s1".into(), 1, view(), None, 2_000_000, false);
        // The portrait screen fitted into the 1280×720 viewport, as `video::size` chooses.
        assert!(matches!(sent.try_recv().unwrap(), HostMessage::VideoStart { w: 324, h: 720, fps: 30, level: 30, bitrate, behind: false } if bitrate <= 2_000_000));
        for data in [P, IDR, P] {
            assert!(d.receive(frame(data)).is_none());
        }
        assert_eq!(frames(&reported), [IDR.to_vec(), P.to_vec()], "the frame before the first key frame is dropped");
        d.keyframe("s1");
        assert_eq!(sent.try_recv().unwrap(), HostMessage::Keyframe);
        for data in [P, IDR] {
            d.receive(frame(data));
        }
        assert_eq!(frames(&reported), [IDR.to_vec()], "frames wait for the key frame asked for");
        // A browser says its view again once the picture is open.
        let Constraints { w, h, max_w, max_h, fps, level } = view();
        d.view_constraints("s1", w, h, max_w, max_h, fps, level);
        assert!(sent.try_recv().is_err(), "the encoder goes on for the same view");
        d.receive(frame(P));
        assert_eq!(frames(&reported), [P.to_vec()]);
        d.view_constraints("s1", w, 2 * h, max_w, max_h, fps, level);
        assert!(matches!(sent.try_recv().unwrap(), HostMessage::VideoStart { h, .. } if h > 720), "another view is encoded afresh");
        d.view_constraints("s1", w, h, max_w, max_h, fps, level);
        assert!(matches!(sent.try_recv().unwrap(), HostMessage::VideoStart { h: 720, .. }));
        d.network_behind("s1", true);
        assert_eq!(sent.try_recv().unwrap(), HostMessage::NetworkBehind { behind: true });
        d.screen(2400, 1080);
        assert_eq!(reported.try_recv().unwrap(), PlatformEvent::DisplaysChanged(vec![display(2400, 1080)]));
        assert!(matches!(sent.try_recv().unwrap(), HostMessage::VideoStart { w: 1280, h: 576, behind: true, .. }), "turned: encoded afresh, still waiting for the network");
    }

    fn touch(ai: bool, fingers: &[(u32, f64, f64)]) -> HostMessage {
        HostMessage::Touch { ai, fingers: fingers.iter().map(|&(id, x, y)| Finger { id, x, y }).collect() }
    }

    fn mods(ctrl: bool) -> Mods {
        Mods { shift: false, ctrl, alt: false, meta: false }
    }

    #[test]
    fn the_primary_button_is_one_finger_and_the_others_navigate() {
        let (d, sent, _) = device();
        d.desk_claim("s1".into());
        d.mouse_move("s1", 0.25, 1.5, 1);
        d.mouse_button("s1", 0, true);
        d.mouse_button("s1", 0, true);
        d.mouse_move("s1", 0.5, 0.5, 2);
        d.mouse_button("s1", 0, false);
        d.mouse_button("s1", 2, true);
        d.mouse_button("s1", 2, false);
        d.mouse_button("s1", 1, true);
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            touch(false, &[(256, 0.25, 1.0)]),
            touch(false, &[(256, 0.5, 0.5)]),
            touch(false, &[]),
            HostMessage::Key { ai: false, code: KEYCODE_BACK, meta: 0 },
            HostMessage::Key { ai: false, code: KEYCODE_HOME, meta: 0 },
        ]);
    }

    /// Each hand keeps its own fingers and modifiers, and what a session that ends or is
    /// replaced still holds is let go.
    #[test]
    fn hands_do_not_mix_and_nothing_outlives_its_session() {
        let (d, sent, _) = device();
        let at = |id, x| TouchPoint { id, x, y: 0.5 };
        let key = |d: &Device, session: &str| {
            d.key(session, "KeyC".into(), true);
            sent.try_iter().filter_map(|m| match m { HostMessage::Key { ai, meta, .. } => Some((ai, meta)), _ => None }).last()
        };
        d.desk_claim("s1".into());
        d.ai_sessions(vec!["ai".into()]);
        d.touch("s1", vec![at(0, 0.2), at(1, 0.8)]);
        d.mouse_button("ai", 0, true);
        d.touch("s1", vec![at(1, 0.7)]);
        d.release_all("ai");
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            touch(false, &[(0, 0.2, 0.5), (1, 0.8, 0.5)]),
            touch(true, &[(0, 0.2, 0.5), (1, 0.8, 0.5), (768, 0.0, 0.0)]),
            touch(false, &[(1, 0.7, 0.5), (768, 0.0, 0.0)]),
            touch(true, &[(1, 0.7, 0.5)]),
        ]);

        d.key("s1", "ControlLeft".into(), true);
        assert_eq!((key(&d, "ai"), key(&d, "s1")), (Some((true, 0)), Some((false, meta::CTRL_ON))));
        d.sync_keys("s1", Locks { caps: true, num: false, scroll: false }, mods(false));
        assert_eq!(key(&d, "s1"), Some((false, CAPS_LOCK_ON)), "a key let go elsewhere");
        d.key("ai", "ShiftLeft".into(), true);
        d.ai_sessions(vec!["ai2".into()]);
        assert_eq!(key(&d, "ai2"), Some((true, 0)));

        d.key("s1", "ShiftLeft".into(), true);
        d.desk_claim("s2".into());
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [touch(false, &[]), HostMessage::VideoStop], "the finger s1 left down");
        assert_eq!(key(&d, "s2"), Some((false, CAPS_LOCK_ON)));
        d.mouse_button("s2", 0, true);
        d.video_stop("s2");
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [touch(false, &[(256, 0.0, 0.0)]), touch(false, &[]), HostMessage::VideoStop]);
        d.mouse_button("s2", 0, true);
        assert!(sent.try_recv().is_err(), "the ended session no longer acts");
    }

    #[test]
    fn characters_are_typed_and_shortcuts_pressed() {
        let (d, sent, _) = device();
        d.desk_claim("s1".into());
        for (ch, ctrl, want) in [
            ("c", false, HostMessage::Text { ai: false, text: "c".into() }),
            ("你", false, HostMessage::Text { ai: false, text: "你".into() }),
            ("C", true, HostMessage::Key { ai: false, code: 31, meta: meta::CTRL_ON }),
            ("/", true, HostMessage::Key { ai: false, code: 76, meta: meta::CTRL_ON }),
            ("你", true, HostMessage::Key { ai: false, code: KEYCODE_UNKNOWN, meta: 0 }),
        ] {
            d.char_key("s1", ch.into(), mods(ctrl));
            assert_eq!(sent.try_recv().unwrap(), want, "{ch} {ctrl}");
        }
    }

    #[test]
    fn the_ai_clients_session_types_and_touches_but_does_not_take_video() {
        let (d, sent, reported) = device();
        d.desk_claim("person".into());
        d.ai_sessions(vec!["ai".into()]);
        d.text("ai", "你好".into());
        d.key("ai", "Enter".into(), true);
        d.key("ai", "Enter".into(), false);
        d.key("ai", "ControlLeft".into(), true);
        d.key("ai", "KeyC".into(), true);
        d.key("ai", "ControlLeft".into(), false);
        d.key("ai", "F13".into(), true);
        d.key("ai", "LaunchApp1".into(), true);
        d.keyframe("ai");
        d.input_done("ai", "d1".into());
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            HostMessage::Text { ai: true, text: "你好".into() },
            HostMessage::Key { ai: true, code: 66, meta: 0 },
            HostMessage::Key { ai: true, code: 31, meta: meta::CTRL_ON },
            HostMessage::Key { ai: true, code: KEYCODE_UNKNOWN, meta: 0 },
            HostMessage::Key { ai: true, code: 187, meta: 0 },
            HostMessage::Done { ai: true, id: "d1".into() },
        ], "F13, which Android does not have, is left to the app to fail");
        assert!(d.receive(AppMessage::Done { id: "d1".into() }).is_none());
        assert_eq!(reported.try_recv().unwrap(), PlatformEvent::InputDone { id: "d1".into() });
        assert!(d.receive(AppMessage::Failed { id: "d2".into(), why: Failure::Failed }).is_none());
        assert_eq!(reported.try_recv().unwrap(), PlatformEvent::InputFailed { id: "d2".into() });

        // Its session ends with a finger down: the app lifts it, and forgets what of it failed.
        d.touch("ai", vec![wire::types::TouchPoint { id: 0, x: 0.5, y: 0.5 }]);
        d.ai_sessions(Vec::new());
        assert!(matches!(&sent.try_iter().collect::<Vec<_>>()[..], [HostMessage::Touch { .. }, HostMessage::Touch { fingers, .. }, HostMessage::Done { ai: true, .. }] if fingers.is_empty()));
    }

    #[test]
    fn the_lock_screen_is_reported_as_it_comes_and_goes() {
        let (d, _, reported) = device();
        for locked in [false, true, true, false] {
            d.locked(locked);
        }
        assert_eq!(reported.try_iter().collect::<Vec<_>>(), [Desk::Default, Desk::Winlogon, Desk::Default].map(PlatformEvent::Desktop));
    }

    #[test]
    fn stills_answer_the_one_that_asked_and_previews_go_to_the_device_list() {
        let (d, sent, reported) = device();
        let jpeg = || super::super::bridge::Base64(vec![0xff, 0xd8]);
        d.snapshot("a1".into(), None, 800);
        d.thumbnails(true);
        d.thumbnails(true);
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            HostMessage::Snapshot { id: "a1".into(), max: 800, wake: true },
            HostMessage::Snapshot { id: "thumbnail-1".into(), max: THUMB_MAX, wake: false },
        ], "one preview at a time");
        d.receive(AppMessage::Snapshot { id: "thumbnail-1".into(), w: 216, h: 480, jpeg: jpeg() });
        d.receive(AppMessage::Failed { id: "a1".into(), why: Failure::Protected });
        assert_eq!(reported.try_iter().collect::<Vec<_>>(), [
            PlatformEvent::Thumbnail { display: SCREEN.into(), jpeg: Bytes(vec![0xff, 0xd8]) },
            PlatformEvent::SnapshotFailed { id: "a1".into() },
        ]);
    }
}
