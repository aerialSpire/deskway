//! The host's input calls (`Platform`: a pointer at a place 0..1 each way, buttons, the wheel,
//! keys by `KeyboardEvent.code`, text) as scrcpy control messages. A pure state machine: what it
//! returns is sent as is. A browser and an AI client use the same input, so one state per device.
//!
//! The primary button is a finger: down, moves while held, up. The secondary button is Back and
//! the middle one Home, as scrcpy does. A phone has no hover, so a pointer moving with nothing
//! held sends nothing. Fingers (`touch`) are fingers of their own beside the pointer's.

use wire::types::TouchPoint;

use crate::input::keys;
use crate::input::touches::{Change, Fingers};
use adb::scrcpy::{meta, ControlMessage, KeyAction, Keycode, Position, TouchAction, POINTER_FINGER};

/// The pointer id of the one finger the pointer drives.
const FINGER: u64 = POINTER_FINGER;

#[derive(Default)]
pub(super) struct Input {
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
    /// A new capture session started at this size. A finger held across it is lifted.
    pub fn resized(&mut self, width: u32, height: u32) -> Vec<ControlMessage> {
        let lift = self.release_all();
        self.size = Some((width.min(u16::MAX as u32) as u16, height.min(u16::MAX as u32) as u16));
        lift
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
        self.finger(FINGER, action, self.at)
    }

    /// Every finger on the screen now.
    pub fn touch(&mut self, points: Vec<TouchPoint>) -> Vec<ControlMessage> {
        if !self.ready() {
            return Vec::new();
        }
        let changes = self.fingers.take(points);
        let action = |change| match change {
            Change::Down => TouchAction::Down,
            Change::Move => TouchAction::Move,
            Change::Up => TouchAction::Up,
        };
        changes.into_iter().filter_map(|(change, p)| self.finger(u64::from(p.id), action(change), (p.x, p.y))).collect()
    }

    pub fn moved(&mut self, x: f64, y: f64) -> Vec<ControlMessage> {
        self.at = (x, y);
        if self.pressed { self.press(TouchAction::Move).into_iter().collect() } else { Vec::new() }
    }

    pub fn button(&mut self, button: u8, down: bool) -> Vec<ControlMessage> {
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
    pub fn wheel(&self, dx: f64, dy: f64) -> Vec<ControlMessage> {
        let Some(position) = self.position(self.at) else { return Vec::new() };
        let notches = |d: f64| (-d / 100.0).clamp(-16.0, 16.0) as f32;
        vec![ControlMessage::InjectScroll { position, horizontal: notches(dx), vertical: notches(dy), buttons: 0 }]
    }

    pub fn key(&mut self, code: &str, down: bool) -> Vec<ControlMessage> {
        if let Some(bit) = modifier(code) {
            self.meta = if down { self.meta | bit } else { self.meta & !bit };
        }
        match keys::android(code) {
            Some(key) => keycode(Keycode(key), down, self.meta),
            None => Vec::new(),
        }
    }

    pub fn text(&self, text: &str) -> Vec<ControlMessage> {
        ControlMessage::text(text)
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
        let mut input = Input::default();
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
        let mut input = Input::default();
        assert!(input.touch(vec![at(0, 0.5, 0.5)]).is_empty(), "no size yet");
        input.resized(1000, 2000);
        assert_eq!(ids(input.touch(vec![at(0, 0.4, 0.5), at(1, 0.6, 0.5)])), [(0, TouchAction::Down, 400), (1, TouchAction::Down, 600)]);
        assert_eq!(ids(input.touch(vec![at(0, 0.2, 0.5), at(1, 0.6, 0.5)])), [(0, TouchAction::Move, 200)]);
        assert_eq!(ids(input.release_all()), [(0, TouchAction::Up, 200), (1, TouchAction::Up, 600)]);
    }

    #[test]
    fn keys_become_android_keys_with_modifiers_held() {
        let mut input = Input::default();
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
        let mut input = Input::default();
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
}
