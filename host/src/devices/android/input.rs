//! The host's input calls (`Platform`: a pointer at a place 0..1 each way, buttons, the wheel,
//! keys by `KeyboardEvent.code`, text) as scrcpy control messages. A pure state machine: what it
//! returns is sent as is. The person and AI clients each have their own (`Hand`), with fingers and
//! modifiers of their own, so neither lifts what the other holds.
//!
//! The primary button is a finger: down, moves while held, up. The secondary button is Back and
//! the middle one Home, as scrcpy does. A phone has no hover, so a pointer moving with nothing
//! held sends nothing. Fingers (`touch`) are fingers of their own beside the pointer's.

use wire::types::{Mods, TouchPoint};

use crate::input::keys;
use crate::input::touches::{Change, Fingers};
use crate::platform::{Call, Hand};
use adb::scrcpy::{meta, ControlMessage, KeyAction, Keycode, Position, TouchAction, POINTER_FINGER};

/// What a device is sent for one call.
#[derive(Debug, PartialEq)]
pub(super) enum Sent {
    Messages(Vec<ControlMessage>),
    /// Text no key of the device types: put on its clipboard and pasted.
    Paste(String),
}

pub(super) struct Input {
    /// The pointer id of the one finger the pointer drives, and of the first touching one.
    pointer: u64,
    first: u64,
    /// The screen's size as the current capture session has it: positions must use it.
    size: Option<(u16, u16)>,
    /// The latest pointer place, 0..1 each way.
    at: (f64, f64),
    /// The finger is down.
    pressed: bool,
    fingers: Fingers,
    /// Modifier keys held, as Android meta state.
    meta: u32,
}

impl Input {
    pub fn new(hand: Hand) -> Input {
        let (pointer, first) = match hand {
            Hand::Person => (POINTER_FINGER, 0),
            Hand::Ai => (POINTER_FINGER - 1, 256),
        };
        Input { pointer, first, size: None, at: (0.0, 0.0), pressed: false, fingers: Fingers::default(), meta: 0 }
    }

    /// The capture has this size now. A finger held across a change is lifted; the same size
    /// again (the encoder restarted for a key frame) changes nothing.
    pub fn resized(&mut self, width: u32, height: u32) -> Vec<ControlMessage> {
        let size = Some((width.min(u16::MAX as u32) as u16, height.min(u16::MAX as u32) as u16));
        if self.size == size {
            return Vec::new();
        }
        let lift = self.release_all();
        self.size = size;
        lift
    }

    /// The session is gone, and with it everything held: the server lifts it as it ends.
    pub fn ended(&mut self) {
        *self = Input { size: None, pressed: false, fingers: Fingers::default(), meta: 0, ..*self };
    }

    /// What `call` sends; nothing for a call that is no input of a phone's.
    pub fn carry_out(&mut self, call: Call) -> Sent {
        Sent::Messages(match call {
            Call::MouseMove { x, y, .. } => self.moved(x, y),
            Call::MouseButton { button, down, .. } => self.button(button, down),
            Call::Wheel { dx, dy, .. } => self.wheel(dx, dy),
            Call::Touch { points, .. } => self.touch(points),
            Call::Key { code, down, .. } => self.key(&code, down),
            Call::Char { ch, mods, .. } if mods.ctrl || mods.alt || mods.meta => shortcut(&ch, mods),
            Call::Char { ch: text, .. } | Call::Text { text, .. } => return typed(text),
            _ => Vec::new(),
        })
    }

    /// Whether positions can be sent: a capture session told its size.
    pub fn ready(&self) -> bool {
        self.size.is_some()
    }

    fn position(&self, (x, y): (f64, f64)) -> Option<Position> {
        let (w, h) = self.size?;
        let place = |v: f64, max: u16| ((v.clamp(0.0, 1.0) * f64::from(max)).round() as i32).min(i32::from(max) - 1).max(0);
        Some(Position { x: place(x, w), y: place(y, h), width: w, height: h })
    }

    fn finger(&self, pointer_id: u64, action: TouchAction, at: (f64, f64)) -> Option<ControlMessage> {
        let pressure = if action == TouchAction::Up { 0.0 } else { 1.0 };
        Some(ControlMessage::InjectTouch { action, pointer_id, position: self.position(at)?, pressure, action_button: 0, buttons: 0 })
    }

    /// The pointer's finger.
    fn press(&self, action: TouchAction) -> Option<ControlMessage> {
        self.finger(self.pointer, action, self.at)
    }

    /// Every finger on the screen now.
    fn touch(&mut self, points: Vec<TouchPoint>) -> Vec<ControlMessage> {
        if !self.ready() {
            return Vec::new();
        }
        let changes = self.fingers.take(points);
        let action = |change| match change {
            Change::Down => TouchAction::Down,
            Change::Move => TouchAction::Move,
            Change::Up => TouchAction::Up,
        };
        changes.into_iter().filter_map(|(change, p)| self.finger(self.first + u64::from(p.id), action(change), (p.x, p.y))).collect()
    }

    fn moved(&mut self, x: f64, y: f64) -> Vec<ControlMessage> {
        self.at = (x, y);
        if self.pressed { self.press(TouchAction::Move).into_iter().collect() } else { Vec::new() }
    }

    fn button(&mut self, button: u8, down: bool) -> Vec<ControlMessage> {
        match button {
            0 if down != self.pressed => {
                let message = self.press(if down { TouchAction::Down } else { TouchAction::Up });
                if message.is_some() {
                    self.pressed = down;
                }
                message.into_iter().collect()
            }
            0 => Vec::new(),
            1 => keycode(Keycode::HOME, down, self.meta),
            _ => vec![ControlMessage::BackOrScreenOn(if down { KeyAction::Down } else { KeyAction::Up })],
        }
    }

    /// Wheel deltas as a browser gives them, about 100 a notch; scrcpy takes -16..16 a message.
    fn wheel(&self, dx: f64, dy: f64) -> Vec<ControlMessage> {
        let Some(position) = self.position(self.at) else { return Vec::new() };
        let notches = |d: f64| (-d / 100.0).clamp(-16.0, 16.0) as f32;
        vec![ControlMessage::InjectScroll { position, horizontal: notches(dx), vertical: notches(dy), buttons: 0 }]
    }

    fn key(&mut self, code: &str, down: bool) -> Vec<ControlMessage> {
        if let Some(bit) = modifier(code) {
            self.meta = if down { self.meta | bit } else { self.meta & !bit };
        }
        match keys::android(code) {
            Some(key) => keycode(Keycode(key), down, self.meta),
            None => Vec::new(),
        }
    }

    /// Lifts every finger and modifier.
    pub fn release_all(&mut self) -> Vec<ControlMessage> {
        let mut out = self.touch(Vec::new());
        if self.pressed {
            out.extend(self.press(TouchAction::Up));
            self.pressed = false;
        }
        self.meta = 0;
        out
    }
}

/// Text as the device's keys type it (it has a US keyboard for what is injected), else pasted:
/// the device skips what no key types without a word.
pub(super) fn typed(text: String) -> Sent {
    let text = text.replace('\r', "");
    if text.chars().all(|c| matches!(c, ' '..='~' | '\n' | '\t')) {
        Sent::Messages(ControlMessage::text(&text))
    } else {
        Sent::Paste(text)
    }
}

/// The Android key that types `ch` on a US keyboard, and its meta state with `mods` held: what a
/// character with modifiers, a shortcut, presses. A letter's case says only that Caps Lock is on
/// or that a phone's keyboard capitalized it: Shift is in `mods`.
pub(crate) fn shortcut_key(ch: &str, mods: &Mods) -> Option<(u32, u32)> {
    let ch = ch.to_ascii_lowercase();
    let on = |shift| keys::KEYS.iter().find(|k| keys::typed(k.code, shift).is_some_and(|c| c.to_string() == ch)).map(|k| (k.code, shift));
    let (code, shift) = on(false).or_else(|| on(true))?;
    Some((keys::android(code)?, meta_state(mods) | if shift { meta::SHIFT_ON } else { 0 }))
}

/// The modifiers held, as Android meta state.
pub(crate) fn meta_state(mods: &Mods) -> u32 {
    [(mods.shift, meta::SHIFT_ON), (mods.ctrl, meta::CTRL_ON), (mods.alt, meta::ALT_ON), (mods.meta, meta::META_ON)]
        .into_iter().filter(|(held, _)| *held).fold(0, |all, (_, bit)| all | bit)
}

fn shortcut(ch: &str, mods: Mods) -> Vec<ControlMessage> {
    let Some((key, state)) = shortcut_key(ch, &mods) else { return Vec::new() };
    [true, false].into_iter().flat_map(|down| keycode(Keycode(key), down, state)).collect()
}

/// Selects what the focused field holds.
pub(super) fn select_all() -> Vec<ControlMessage> {
    shortcut("a", Mods { ctrl: true, shift: false, alt: false, meta: false })
}

/// Deletes what is selected.
pub(super) fn delete() -> Vec<ControlMessage> {
    [true, false].into_iter().flat_map(|down| keycode(Keycode::DEL, down, 0)).collect()
}

fn keycode(keycode: Keycode, down: bool, meta_state: u32) -> Vec<ControlMessage> {
    vec![ControlMessage::InjectKeycode { action: if down { KeyAction::Down } else { KeyAction::Up }, keycode, repeat: 0, meta_state }]
}

pub(crate) fn modifier(code: &str) -> Option<u32> {
    Some(match code {
        "ShiftLeft" | "ShiftRight" => meta::SHIFT_ON,
        "ControlLeft" | "ControlRight" => meta::CTRL_ON,
        "AltLeft" | "AltRight" => meta::ALT_ON,
        "MetaLeft" | "MetaRight" => meta::META_ON,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(m: &ControlMessage) -> Option<(TouchAction, i32, i32)> {
        match m {
            ControlMessage::InjectTouch { action, position, .. } => Some((*action, position.x, position.y)),
            _ => None,
        }
    }

    #[test]
    fn the_primary_button_is_one_finger_at_the_capture_size() {
        let mut input = Input::new(Hand::Person);
        assert!(input.button(0, true).is_empty(), "no size yet: nothing to place a touch with");
        assert!(input.resized(1080, 2400).is_empty());
        input.moved(0.5, 0.25);
        assert!(input.moved(0.5, 0.25).is_empty(), "no hover on a phone");
        assert_eq!(input.button(0, true).iter().filter_map(touch).collect::<Vec<_>>(), [(TouchAction::Down, 540, 600)]);
        assert!(input.button(0, true).is_empty(), "already down");
        assert_eq!(input.moved(1.0, 1.0).iter().filter_map(touch).collect::<Vec<_>>(), [(TouchAction::Move, 1079, 2399)], "clamped inside");
        // A new capture size (a rotation) lifts the finger first.
        assert_eq!(input.resized(2400, 1080).iter().filter_map(touch).map(|t| t.0).collect::<Vec<_>>(), [TouchAction::Up]);
        assert!(input.button(0, false).is_empty(), "already lifted");
    }

    #[test]
    fn fingers_go_down_move_and_lift_beside_the_pointer() {
        let at = |id, x, y| TouchPoint { id, x, y };
        let ids = |m: Vec<ControlMessage>| m.iter().map(|m| match m {
            ControlMessage::InjectTouch { action, pointer_id, position, .. } => (*pointer_id, *action, position.x),
            other => panic!("{other:?}"),
        }).collect::<Vec<_>>();
        let mut input = Input::new(Hand::Person);
        assert!(input.touch(vec![at(0, 0.5, 0.5)]).is_empty(), "no size yet");
        input.resized(1000, 2000);
        assert_eq!(ids(input.touch(vec![at(0, 0.4, 0.5), at(1, 0.6, 0.5)])), [(0, TouchAction::Down, 400), (1, TouchAction::Down, 600)]);
        assert_eq!(ids(input.touch(vec![at(0, 0.2, 0.5), at(1, 0.6, 0.5)])), [(0, TouchAction::Move, 200)]);
        assert_eq!(ids(input.release_all()), [(0, TouchAction::Up, 200), (1, TouchAction::Up, 600)]);
    }

    #[test]
    fn keys_become_android_keys_with_modifiers_held() {
        let mut input = Input::new(Hand::Person);
        let code = |m: &[ControlMessage]| match m {
            [ControlMessage::InjectKeycode { keycode, meta_state, action, .. }] => Some((keycode.0, *meta_state, *action)),
            _ => None,
        };
        assert_eq!(code(&input.key("BrowserBack", true)), Some((4, 0, KeyAction::Down)));
        assert!(input.key("F13", true).is_empty(), "no such key on Android");
        input.key("ControlLeft", true);
        assert_eq!(code(&input.key("KeyC", true)), Some((31, meta::CTRL_ON, KeyAction::Down)));
        input.key("ControlLeft", false);
        assert_eq!(code(&input.key("KeyC", false)), Some((31, 0, KeyAction::Up)));
        assert!(matches!(input.button(2, true)[..], [ControlMessage::BackOrScreenOn(KeyAction::Down)]));
    }

    #[test]
    fn the_wheel_scrolls_in_notches_at_the_pointer() {
        let mut input = Input::new(Hand::Person);
        assert!(input.wheel(0.0, 100.0).is_empty());
        input.resized(100, 200);
        input.moved(0.5, 0.5);
        match &input.wheel(0.0, 300.0)[..] {
            [ControlMessage::InjectScroll { position, vertical, horizontal, .. }] => {
                assert_eq!((position.x, position.y, *vertical, *horizontal), (50, 100, -3.0, 0.0));
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(&input.wheel(0.0, 1e9)[..], [ControlMessage::InjectScroll { vertical, .. }] if *vertical == -16.0));
    }

    #[test]
    fn the_same_size_again_keeps_what_is_held() {
        let mut input = Input::new(Hand::Person);
        input.resized(1080, 2400);
        input.button(0, true);
        assert!(input.resized(1080, 2400).is_empty(), "a key frame in the middle of a drag");
        assert_eq!(input.moved(0.5, 0.5).len(), 1, "still down");
        input.ended();
        assert!(!input.ready() && input.button(0, false).is_empty());
    }

    #[test]
    fn the_person_and_an_ai_client_have_fingers_of_their_own() {
        let ids = |hand| {
            let mut input = Input::new(hand);
            input.resized(100, 100);
            let messages = [input.button(0, true), input.touch(vec![TouchPoint { id: 0, x: 0.0, y: 0.0 }, TouchPoint { id: 255, x: 0.0, y: 0.0 }])].concat();
            messages.iter().map(|m| if let ControlMessage::InjectTouch { pointer_id, .. } = m { *pointer_id } else { panic!("{m:?}") }).collect::<Vec<_>>()
        };
        let (person, ai) = (ids(Hand::Person), ids(Hand::Ai));
        assert!(person.len() == 3 && person.iter().all(|id| !ai.contains(id) && *id != adb::scrcpy::POINTER_MOUSE), "{person:?} {ai:?}");
    }

    /// (character or text, modifiers) -> keys with their meta state, typed text, or a paste
    #[test]
    fn characters_are_typed_pasted_or_shortcuts() {
        let session = || "s".to_string();
        let mods = |ctrl, alt, shift| Mods { ctrl, alt, shift, meta: false };
        let mut input = Input::new(Hand::Person);
        for (ch, m, want) in [
            ("c", mods(true, false, false), Some((31, meta::CTRL_ON))),
            ("C", mods(true, false, true), Some((31, meta::CTRL_ON | meta::SHIFT_ON))),
            ("+", mods(true, false, false), Some((157, meta::CTRL_ON))),
            ("?", mods(false, true, false), Some((76, meta::ALT_ON | meta::SHIFT_ON))),
            ("\u{434}", mods(true, false, false), None),
        ] {
            let sent = input.carry_out(Call::Char { session: session(), ch: ch.into(), mods: m.clone() });
            let key = |action| want.map(|(k, meta_state)| ControlMessage::InjectKeycode { action, keycode: Keycode(k), repeat: 0, meta_state });
            assert_eq!(sent, Sent::Messages([key(KeyAction::Down), key(KeyAction::Up)].into_iter().flatten().collect()), "{ch} {m:?}");
        }
        for (text, pasted) in [("a", false), ("A~ line\r\nnext\t", false), ("é", true), ("ok 你好 👋", true)] {
            let want = if pasted { Sent::Paste(text.into()) } else { Sent::Messages(ControlMessage::text(&text.replace('\r', ""))) };
            assert_eq!(input.carry_out(Call::Text { session: session(), text: text.into() }), want, "{text}");
            assert_eq!(input.carry_out(Call::Char { session: session(), ch: text.into(), mods: mods(false, false, true) }), want, "{text}");
        }
    }
}
