//! The host's input calls (`Platform`: a pointer at a place 0..1 each way, buttons, the wheel,
//! keys by `KeyboardEvent.code`, text) as scrcpy control messages. A pure state machine: what it
//! returns is sent as is. A browser and an AI client use the same input, so one state per device.
//!
//! The primary button is a finger: down, moves while held, up. The secondary button is Back and
//! the middle one Home, as scrcpy does. A phone has no hover, so a pointer moving with nothing
//! held sends nothing.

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

    fn position(&self) -> Option<Position> {
        let (w, h) = self.size?;
        let place = |v: f64, max: u16| ((v.clamp(0.0, 1.0) * f64::from(max)).round() as i32).min(i32::from(max) - 1).max(0);
        Some(Position { x: place(self.at.0, w), y: place(self.at.1, h), width: w, height: h })
    }

    fn touch(&self, action: TouchAction) -> Option<ControlMessage> {
        let pressure = if action == TouchAction::Up { 0.0 } else { 1.0 };
        Some(ControlMessage::InjectTouch { action, pointer_id: FINGER, position: self.position()?, pressure, action_button: 0, buttons: 0 })
    }

    pub fn moved(&mut self, x: f64, y: f64) -> Vec<ControlMessage> {
        self.at = (x, y);
        if self.pressed { self.touch(TouchAction::Move).into_iter().collect() } else { Vec::new() }
    }

    pub fn button(&mut self, button: u8, down: bool) -> Vec<ControlMessage> {
        match button {
            0 if down != self.pressed => {
                let message = self.touch(if down { TouchAction::Down } else { TouchAction::Up });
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
        let Some(position) = self.position() else { return Vec::new() };
        let notches = |d: f64| (-d / 100.0).clamp(-16.0, 16.0) as f32;
        vec![ControlMessage::InjectScroll { position, horizontal: notches(dx), vertical: notches(dy), buttons: 0 }]
    }

    pub fn key(&mut self, code: &str, down: bool) -> Vec<ControlMessage> {
        if let Some(bit) = modifier(code) {
            self.meta = if down { self.meta | bit } else { self.meta & !bit };
        }
        match android_key(code) {
            Some(key) => keycode(key, down, self.meta),
            None => Vec::new(),
        }
    }

    pub fn text(&self, text: &str) -> Vec<ControlMessage> {
        ControlMessage::text(text)
    }

    /// Lifts the finger and every modifier.
    pub fn release_all(&mut self) -> Vec<ControlMessage> {
        let mut out = Vec::new();
        if self.pressed {
            out.extend(self.touch(TouchAction::Up));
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

/// The Android key for a `KeyboardEvent.code`. Phones' own keys use the codes keyboards have for
/// them: BrowserBack, BrowserHome, LaunchApp1 (recent apps), Power and the volume keys. The
/// Android app host (`platform::android`) uses the same names.
pub(crate) fn android_key(code: &str) -> Option<Keycode> {
    let k = match code {
        "BrowserBack" => Keycode::BACK,
        "BrowserHome" => Keycode::HOME,
        "LaunchApp1" => Keycode::APP_SWITCH,
        "Power" => Keycode::POWER,
        "AudioVolumeUp" => Keycode::VOLUME_UP,
        "AudioVolumeDown" => Keycode::VOLUME_DOWN,
        "AudioVolumeMute" => Keycode::VOLUME_MUTE,
        "Enter" | "NumpadEnter" => Keycode::ENTER,
        "Backspace" => Keycode::DEL,
        "Delete" => Keycode::FORWARD_DEL,
        "Tab" => Keycode::TAB,
        "Escape" => Keycode::ESCAPE,
        "Space" => Keycode::SPACE,
        "ArrowUp" => Keycode::DPAD_UP,
        "ArrowDown" => Keycode::DPAD_DOWN,
        "ArrowLeft" => Keycode::DPAD_LEFT,
        "ArrowRight" => Keycode::DPAD_RIGHT,
        "Home" => Keycode::MOVE_HOME,
        "End" => Keycode::MOVE_END,
        "PageUp" => Keycode::PAGE_UP,
        "PageDown" => Keycode::PAGE_DOWN,
        "ContextMenu" => Keycode::MENU,
        "ShiftLeft" => Keycode(59),
        "ShiftRight" => Keycode(60),
        "ControlLeft" => Keycode(113),
        "ControlRight" => Keycode(114),
        "AltLeft" => Keycode(57),
        "AltRight" => Keycode(58),
        "MetaLeft" => Keycode(117),
        "MetaRight" => Keycode(118),
        other => return letter_or_digit(other),
    };
    Some(k)
}

/// KeyA..KeyZ are Android keycodes 29..54, Digit0..Digit9 are 7..16.
fn letter_or_digit(code: &str) -> Option<Keycode> {
    let one = |s: &str| (s.len() == 1).then(|| s.as_bytes()[0]);
    if let Some(c) = code.strip_prefix("Key").and_then(one).filter(u8::is_ascii_uppercase) {
        return Some(Keycode(29 + u32::from(c - b'A')));
    }
    code.strip_prefix("Digit").and_then(one).filter(u8::is_ascii_digit).map(|c| Keycode(7 + u32::from(c - b'0')))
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
    fn keys_become_android_keys_with_modifiers_held() {
        let mut input = Input::default();
        let code = |m: &[ControlMessage]| match m {
            [ControlMessage::InjectKeycode { keycode, meta_state, action, .. }] => Some((keycode.0, *meta_state, *action)),
            _ => None,
        };
        for (name, want) in [("BrowserBack", 4), ("BrowserHome", 3), ("LaunchApp1", 187), ("Enter", 66), ("KeyA", 29), ("KeyZ", 54), ("Digit0", 7), ("Digit9", 16), ("ArrowLeft", 21)] {
            assert_eq!(code(&input.key(name, true)).map(|c| c.0), Some(want), "{name}");
        }
        assert!(input.key("F13", true).is_empty() && input.key("Keya", true).is_empty() && input.key("KeyAB", true).is_empty());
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
