//! This phone as a [`Platform`]: a session's calls become bridge messages to the app, and what
//! the app reports becomes [`PlatformEvent`]s. Which session's acts are carried out is decided
//! as on every platform ([`obeyed`]); the app carries out whatever it is sent.
//!
//! A touch screen has no pointer of its own: the primary button pressed, moved and released is
//! one touch; the secondary and middle buttons are Back and Home, as other Android remote tools
//! map them. The app has no lock, sound, clipboard or file channel through this path.

use std::sync::mpsc::Sender;
use std::sync::Mutex;

use super::annexb;
use super::bridge::{AppMessage, Failure, HostMessage, NavAction, TouchAction};
use crate::display::DisplayInfo;
use crate::platform::{obeyed, take, Bytes, Call, Constraints, Forward, Hand, PlatformEvent};

/// The one display, as sessions name it.
const SCREEN: &str = "screen";
/// The longer side of a device-list preview.
const THUMB_MAX: u32 = 480;

pub struct Device {
    out: Sender<HostMessage>,
    events: Sender<PlatformEvent>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    owner: Option<String>,
    ai: Vec<String>,
    /// The session and generation frames go to, while video runs.
    capture: Option<(String, u32)>,
    view: Constraints,
    bitrate: u32,
    /// After a start or a keyframe request, frames are dropped until one a viewer can start at.
    awaiting_key: bool,
    person: Pointer,
    ai_pointer: Pointer,
    /// Stills asked for under these ids: an AI client's, or the next device-list preview.
    snapshots: Vec<String>,
    thumbnail: Option<String>,
    thumbnails_asked: u64,
}

/// One hand's pointer on the screen, 0..1 each way, and whether it touches.
#[derive(Default, Clone, Copy)]
struct Pointer {
    x: f64,
    y: f64,
    down: bool,
}

impl Pointer {
    fn touch(&self, action: TouchAction) -> HostMessage {
        HostMessage::Touch { action, x: self.x, y: self.y }
    }
}

impl State {
    fn pointer(&mut self, hand: Hand) -> &mut Pointer {
        match hand {
            Hand::Person => &mut self.person,
            Hand::Ai => &mut self.ai_pointer,
        }
    }

    fn video_start(&self) -> HostMessage {
        let (max_w, max_h) = if self.view.max_w > 0 { (self.view.max_w, self.view.max_h) } else { (self.view.w, self.view.h) };
        HostMessage::VideoStart { max_w, max_h, fps: self.view.fps, bitrate: self.bitrate }
    }
}

impl Device {
    pub fn new(out: Sender<HostMessage>, events: Sender<PlatformEvent>) -> Device {
        Device { out, events, state: Mutex::new(State::default()) }
    }

    fn send(&self, message: HostMessage) {
        let _ = self.out.send(message);
    }

    /// Lifts a touch still down, so a session that ends or loses the phone leaves nothing held.
    fn release(&self, pointer: &mut Pointer) {
        if std::mem::take(&mut pointer.down) {
            self.send(pointer.touch(TouchAction::Up));
        }
    }

    fn stop_video(&self, s: &mut State) {
        s.capture = None;
        self.send(HostMessage::VideoStop);
    }

    /// Takes what the app reports that concerns sessions; gives back anything else.
    pub fn receive(&self, message: AppMessage) -> Option<AppMessage> {
        let mut s = self.state.lock().unwrap();
        let update = |s: &State, event: PlatformEvent| {
            if let Some((session, generation)) = &s.capture {
                let _ = self.events.send(PlatformEvent::CaptureUpdate { session: session.clone(), generation: *generation, event: Box::new(event) });
            }
        };
        match message {
            AppMessage::Capture { w, h } => {
                let screen = DisplayInfo { id: SCREEN.into(), x: 0, y: 0, w: w as i32, h: h as i32, primary: true };
                update(&s, PlatformEvent::Capturing { list: vec![screen.clone()], current: screen });
                update(&s, PlatformEvent::EncodedSize { w, h, max_bitrate: s.bitrate });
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
                    return Some(AppMessage::Failed { id, why });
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

/// What a key pressed means on the phone: a navigation, an editing key, or nothing.
fn key(code: &str) -> Option<HostMessage> {
    let nav = |action| Some(HostMessage::Nav { action });
    match code {
        "BrowserBack" => nav(NavAction::Back),
        "BrowserHome" => nav(NavAction::Home),
        "Enter" | "NumpadEnter" | "Backspace" | "Delete" | "Tab" | "Escape" | "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End" | "PageUp" | "PageDown" => {
            Some(HostMessage::Key { code: code.into() })
        }
        _ => None,
    }
}

impl Forward for Device {
    fn forward(&self, call: Call) {
        let mut s = self.state.lock().unwrap();
        let Some(hand) = obeyed(s.owner.as_deref(), &s.ai, &call) else {
            if let Call::InputDone { id, .. } = call {
                // An ended session still gets its answer once what it sent is carried out.
                self.send(HostMessage::Done { id });
            }
            return;
        };
        match call {
            Call::DeskClaim { session } => {
                if take(&mut s.owner, session) {
                    self.release(&mut s.person);
                    self.stop_video(&mut s);
                }
            }
            Call::VideoStart { session, generation, view, bitrate, .. } => {
                if s.owner.as_deref() == Some(session.as_str()) {
                    s.capture = Some((session, generation));
                    s.view = view;
                    s.bitrate = bitrate;
                    s.awaiting_key = true;
                    self.send(s.video_start());
                }
            }
            Call::VideoPause { .. } => self.stop_video(&mut s),
            Call::VideoStop { .. } => {
                s.owner = None;
                self.release(&mut s.person);
                self.stop_video(&mut s);
            }
            Call::Keyframe { .. } => {
                s.awaiting_key = true;
                self.send(HostMessage::Keyframe);
            }
            Call::Bitrate { bps, .. } => {
                s.bitrate = bps;
                self.send(HostMessage::Bitrate { bps });
            }
            Call::ViewConstraints { w, h, max_w, max_h, fps, level, .. } => {
                s.view = Constraints { w, h, max_w, max_h, fps, level };
                if s.capture.is_some() {
                    s.awaiting_key = true;
                    self.send(s.video_start());
                }
            }
            Call::Thumbnails { on } => {
                if on && s.thumbnail.is_none() {
                    s.thumbnails_asked += 1;
                    let id = format!("thumbnail-{}", s.thumbnails_asked);
                    s.thumbnail = Some(id.clone());
                    self.send(HostMessage::Snapshot { id, max: THUMB_MAX });
                }
            }
            Call::Snapshot { id, max, .. } => {
                s.snapshots.push(id.clone());
                self.send(HostMessage::Snapshot { id, max });
            }
            Call::AiSessions { sessions } => {
                if s.ai.iter().any(|id| !sessions.contains(id)) {
                    self.release(&mut s.ai_pointer);
                }
                s.ai = sessions;
            }

            Call::MouseMove { x, y, .. } => {
                let pointer = s.pointer(hand);
                (pointer.x, pointer.y) = (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
                if pointer.down {
                    self.send(pointer.touch(TouchAction::Move));
                }
            }
            Call::MouseButton { button, down, .. } => match button {
                0 => {
                    let pointer = s.pointer(hand);
                    if pointer.down != down {
                        pointer.down = down;
                        self.send(pointer.touch(if down { TouchAction::Down } else { TouchAction::Up }));
                    }
                }
                1 if down => self.send(HostMessage::Nav { action: NavAction::Home }),
                2 if down => self.send(HostMessage::Nav { action: NavAction::Back }),
                _ => {}
            },
            Call::Wheel { dx, dy, .. } => {
                let pointer = *s.pointer(hand);
                self.send(HostMessage::Scroll { x: pointer.x, y: pointer.y, dx, dy });
            }
            Call::Key { code, down: true, .. } => {
                if let Some(message) = key(&code) {
                    self.send(message);
                }
            }
            Call::Char { ch, mods, .. } => {
                // A shortcut (Ctrl+C …) has no meaning on the phone; a character is typed.
                if !(mods.ctrl || mods.meta || mods.alt) {
                    self.send(HostMessage::Text { text: ch });
                }
            }
            Call::Text { text, .. } => self.send(HostMessage::Text { text }),
            Call::ReleaseAll { .. } => self.release(s.pointer(hand)),
            Call::InputDone { id, .. } => self.send(HostMessage::Done { id }),
            Call::Language { code } => crate::i18n::set(code.as_deref()),
            Call::ClipboardRead { gen, id, .. } => {
                let _ = self.events.send(PlatformEvent::ClipboardFailed { gen, id, why: wire::types::ClipboardError::Unsupported });
            }
            Call::ClipboardAnnounce { gen, .. } => {
                let _ = self.events.send(PlatformEvent::ClipboardAnnounced { gen, why: Some(wire::types::ClipboardError::Unsupported) });
            }

            // A key's release, relative motion, the drawn pointer, display choice and modifier
            // state have nothing to act on with touch; the rest is not offered on the phone.
            Call::Key { .. } | Call::MouseMoveBy { .. } | Call::LocalCursor { .. } | Call::ChooseDisplay { .. } | Call::PointerDisplay { .. } | Call::SyncKeys { .. }
            | Call::NetworkBehind { .. } | Call::Audio { .. } | Call::ClipboardShare { .. } | Call::ClipboardProvide { .. } | Call::FileMessage { .. } | Call::FileData { .. }
            | Call::AutoLock { .. } | Call::AutoStart { .. } | Call::SyncServerRoot {} => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::Platform;
    use std::sync::mpsc::{channel, Receiver};
    use wire::types::Mods;

    fn device() -> (Device, Receiver<HostMessage>, Receiver<PlatformEvent>) {
        let (out, sent) = channel();
        let (events, reported) = channel();
        (Device::new(out, events), sent, reported)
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
        assert_eq!(sent.try_recv().unwrap(), HostMessage::VideoStart { max_w: 1920, max_h: 1080, fps: 30, bitrate: 2_000_000 });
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
    }

    #[test]
    fn the_primary_button_is_one_touch_and_the_others_navigate() {
        let (d, sent, _) = device();
        d.desk_claim("s1".into());
        d.mouse_move("s1", 0.25, 1.5, 1);
        d.mouse_button("s1", 0, true);
        d.mouse_move("s1", 0.5, 0.5, 2);
        d.mouse_button("s1", 0, false);
        d.mouse_button("s1", 2, true);
        d.mouse_button("s1", 2, false);
        d.mouse_button("s1", 1, true);
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            HostMessage::Touch { action: TouchAction::Down, x: 0.25, y: 1.0 },
            HostMessage::Touch { action: TouchAction::Move, x: 0.5, y: 0.5 },
            HostMessage::Touch { action: TouchAction::Up, x: 0.5, y: 0.5 },
            HostMessage::Nav { action: NavAction::Back },
            HostMessage::Nav { action: NavAction::Home },
        ]);
    }

    #[test]
    fn a_touch_held_when_the_session_ends_is_lifted() {
        let (d, sent, _) = device();
        d.desk_claim("s1".into());
        d.mouse_button("s1", 0, true);
        d.video_stop("s1");
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            HostMessage::Touch { action: TouchAction::Down, x: 0.0, y: 0.0 },
            HostMessage::Touch { action: TouchAction::Up, x: 0.0, y: 0.0 },
            HostMessage::VideoStop,
        ]);
        d.mouse_button("s1", 0, true);
        assert!(sent.try_recv().is_err(), "the ended session no longer acts");
    }

    #[test]
    fn the_ai_clients_session_types_and_touches_but_does_not_take_video() {
        let (d, sent, reported) = device();
        d.desk_claim("person".into());
        d.ai_sessions(vec!["ai".into()]);
        d.text("ai", "你好".into());
        d.char_key("ai", "c".into(), Mods { shift: false, ctrl: true, alt: false, meta: false });
        d.key("ai", "Enter".into(), true);
        d.key("ai", "KeyA".into(), true);
        d.key("ai", "BrowserBack".into(), true);
        d.keyframe("ai");
        d.input_done("ai", "d1".into());
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            HostMessage::Text { text: "你好".into() },
            HostMessage::Key { code: "Enter".into() },
            HostMessage::Nav { action: NavAction::Back },
            HostMessage::Done { id: "d1".into() },
        ]);
        assert!(d.receive(AppMessage::Done { id: "d1".into() }).is_none());
        assert_eq!(reported.try_recv().unwrap(), PlatformEvent::InputDone { id: "d1".into() });
    }

    #[test]
    fn stills_answer_the_one_that_asked_and_previews_go_to_the_device_list() {
        let (d, sent, reported) = device();
        let jpeg = || super::super::bridge::Base64(vec![0xff, 0xd8]);
        d.snapshot("a1".into(), None, 800);
        d.thumbnails(true);
        d.thumbnails(true);
        assert_eq!(sent.try_iter().collect::<Vec<_>>(), [
            HostMessage::Snapshot { id: "a1".into(), max: 800 },
            HostMessage::Snapshot { id: "thumbnail-1".into(), max: THUMB_MAX },
        ], "one preview at a time");
        d.receive(AppMessage::Snapshot { id: "thumbnail-1".into(), w: 216, h: 480, jpeg: jpeg() });
        d.receive(AppMessage::Failed { id: "a1".into(), why: Failure::Protected });
        assert_eq!(reported.try_iter().collect::<Vec<_>>(), [
            PlatformEvent::Thumbnail { display: SCREEN.into(), jpeg: Bytes(vec![0xff, 0xd8]) },
            PlatformEvent::SnapshotFailed { id: "a1".into() },
        ]);
        let other = AppMessage::Failed { id: "t1".into(), why: Failure::Unavailable };
        assert_eq!(d.receive(other.clone()), Some(other), "another request's failure is not a still's");
    }
}
