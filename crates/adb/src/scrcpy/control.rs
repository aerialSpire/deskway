//! The control socket of the pinned scrcpy version: control messages to the device (one type
//! byte, then big-endian fields) and device messages back (the device clipboard). Layouts follow
//! `app/src/control_msg.c` and `app/src/device_msg.c` of that version and are tested against
//! its own test vectors.

use std::io::{self, Read};

use anyhow::{bail, ensure, Result};

const TYPE_INJECT_KEYCODE: u8 = 0;
const TYPE_INJECT_TEXT: u8 = 1;
const TYPE_INJECT_TOUCH_EVENT: u8 = 2;
const TYPE_INJECT_SCROLL_EVENT: u8 = 3;
const TYPE_BACK_OR_SCREEN_ON: u8 = 4;
const TYPE_EXPAND_NOTIFICATION_PANEL: u8 = 5;
const TYPE_EXPAND_SETTINGS_PANEL: u8 = 6;
const TYPE_COLLAPSE_PANELS: u8 = 7;
const TYPE_GET_CLIPBOARD: u8 = 8;
const TYPE_SET_CLIPBOARD: u8 = 9;
const TYPE_SET_DISPLAY_POWER: u8 = 10;
const TYPE_ROTATE_DEVICE: u8 = 11;
const TYPE_RESET_VIDEO: u8 = 17;

const MESSAGE_MAX: usize = 1 << 18;
/// The server reads at most this many bytes of text per inject-text message.
pub const INJECT_TEXT_MAX: usize = 300;
/// type, sequence, paste flag, length.
pub const CLIPBOARD_TEXT_MAX: usize = MESSAGE_MAX - 14;

/// Android `KeyEvent` key codes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Keycode(pub u32);

impl Keycode {
    pub const HOME: Keycode = Keycode(3);
    pub const BACK: Keycode = Keycode(4);
    pub const DPAD_UP: Keycode = Keycode(19);
    pub const DPAD_DOWN: Keycode = Keycode(20);
    pub const DPAD_LEFT: Keycode = Keycode(21);
    pub const DPAD_RIGHT: Keycode = Keycode(22);
    pub const VOLUME_UP: Keycode = Keycode(24);
    pub const VOLUME_DOWN: Keycode = Keycode(25);
    pub const POWER: Keycode = Keycode(26);
    pub const TAB: Keycode = Keycode(61);
    pub const SPACE: Keycode = Keycode(62);
    pub const ENTER: Keycode = Keycode(66);
    /// Backspace.
    pub const DEL: Keycode = Keycode(67);
    pub const MENU: Keycode = Keycode(82);
    pub const PAGE_UP: Keycode = Keycode(92);
    pub const PAGE_DOWN: Keycode = Keycode(93);
    pub const ESCAPE: Keycode = Keycode(111);
    /// Delete.
    pub const FORWARD_DEL: Keycode = Keycode(112);
    pub const MOVE_HOME: Keycode = Keycode(122);
    pub const MOVE_END: Keycode = Keycode(123);
    pub const VOLUME_MUTE: Keycode = Keycode(164);
    /// Recent apps.
    pub const APP_SWITCH: Keycode = Keycode(187);
    pub const SLEEP: Keycode = Keycode(223);
    pub const WAKEUP: Keycode = Keycode(224);
}

/// Android `KeyEvent` meta state bits.
pub mod meta {
    pub const SHIFT_ON: u32 = 0x1;
    pub const ALT_ON: u32 = 0x2;
    pub const CTRL_ON: u32 = 0x1000;
    pub const META_ON: u32 = 0x10000;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyAction {
    Down = 0,
    Up = 1,
}

/// The touch actions scrcpy takes; the server turns a second finger's `Down`/`Up` into Android's
/// pointer-down/up itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TouchAction {
    Down = 0,
    Up = 1,
    Move = 2,
    Cancel = 3,
}

/// The pointer id of a mouse; fingers use any other id, stable from down to up.
pub const POINTER_MOUSE: u64 = u64::MAX;
/// A finger when there is only ever one.
pub const POINTER_FINGER: u64 = u64::MAX - 1;
/// `AMOTION_EVENT_BUTTON_PRIMARY`.
pub const BUTTON_PRIMARY: u32 = 1;

/// A point in the video frame, with the frame size it refers to. The server drops events whose
/// size is not the current frame size (a rotation in between).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Position {
    pub x: i32,
    pub y: i32,
    pub width: u16,
    pub height: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CopyKey {
    None = 0,
    Copy = 1,
    Cut = 2,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ControlMessage {
    InjectKeycode { action: KeyAction, keycode: Keycode, repeat: u32, meta_state: u32 },
    /// At most [`INJECT_TEXT_MAX`] bytes; see [`ControlMessage::text`].
    InjectText(String),
    /// `pressure` from 0 to 1; buttons are for a mouse (0 for fingers).
    InjectTouch { action: TouchAction, pointer_id: u64, position: Position, pressure: f32, action_button: u32, buttons: u32 },
    /// Scroll amounts from -16 to 16.
    InjectScroll { position: Position, horizontal: f32, vertical: f32, buttons: u32 },
    /// Back, or switches the screen on when it is off.
    BackOrScreenOn(KeyAction),
    ExpandNotificationPanel,
    ExpandSettingsPanel,
    CollapsePanels,
    /// Asks for the device clipboard (after pressing copy or cut, if given); it comes back as
    /// [`DeviceMessage::Clipboard`].
    GetClipboard(CopyKey),
    /// Sets the device clipboard, then pastes it if `paste`; acknowledged with `sequence`
    /// (unless 0) as [`DeviceMessage::AckClipboard`].
    SetClipboard { sequence: u64, text: String, paste: bool },
    SetDisplayPower(bool),
    RotateDevice,
    /// Restarts capture: a new session packet, new SPS/PPS and a key frame follow.
    ResetVideo,
}

impl ControlMessage {
    /// Text typed as several messages when it is longer than one may carry, split between
    /// characters.
    pub fn text(text: &str) -> Vec<ControlMessage> {
        let mut messages = Vec::new();
        let mut rest = text;
        while !rest.is_empty() {
            let mut end = rest.len().min(INJECT_TEXT_MAX);
            while !rest.is_char_boundary(end) {
                end -= 1;
            }
            messages.push(ControlMessage::InjectText(rest[..end].to_string()));
            rest = &rest[end..];
        }
        messages
    }

    pub fn encode(&self) -> Result<Vec<u8>> {
        let mut b = Vec::with_capacity(32);
        match self {
            ControlMessage::InjectKeycode { action, keycode, repeat, meta_state } => {
                b.push(TYPE_INJECT_KEYCODE);
                b.push(*action as u8);
                b.extend(keycode.0.to_be_bytes());
                b.extend(repeat.to_be_bytes());
                b.extend(meta_state.to_be_bytes());
            }
            ControlMessage::InjectText(text) => {
                ensure!(text.len() <= INJECT_TEXT_MAX, "inject text over {INJECT_TEXT_MAX} bytes");
                b.push(TYPE_INJECT_TEXT);
                put_string(&mut b, text);
            }
            ControlMessage::InjectTouch { action, pointer_id, position, pressure, action_button, buttons } => {
                b.push(TYPE_INJECT_TOUCH_EVENT);
                b.push(*action as u8);
                b.extend(pointer_id.to_be_bytes());
                put_position(&mut b, position);
                b.extend(u16_fixed(*pressure).to_be_bytes());
                b.extend(action_button.to_be_bytes());
                b.extend(buttons.to_be_bytes());
            }
            ControlMessage::InjectScroll { position, horizontal, vertical, buttons } => {
                b.push(TYPE_INJECT_SCROLL_EVENT);
                put_position(&mut b, position);
                b.extend(i16_fixed(horizontal / 16.0).to_be_bytes());
                b.extend(i16_fixed(vertical / 16.0).to_be_bytes());
                b.extend(buttons.to_be_bytes());
            }
            ControlMessage::BackOrScreenOn(action) => b.extend([TYPE_BACK_OR_SCREEN_ON, *action as u8]),
            ControlMessage::ExpandNotificationPanel => b.push(TYPE_EXPAND_NOTIFICATION_PANEL),
            ControlMessage::ExpandSettingsPanel => b.push(TYPE_EXPAND_SETTINGS_PANEL),
            ControlMessage::CollapsePanels => b.push(TYPE_COLLAPSE_PANELS),
            ControlMessage::GetClipboard(key) => b.extend([TYPE_GET_CLIPBOARD, *key as u8]),
            ControlMessage::SetClipboard { sequence, text, paste } => {
                ensure!(text.len() <= CLIPBOARD_TEXT_MAX, "clipboard text over {CLIPBOARD_TEXT_MAX} bytes");
                b.push(TYPE_SET_CLIPBOARD);
                b.extend(sequence.to_be_bytes());
                b.push(*paste as u8);
                put_string(&mut b, text);
            }
            ControlMessage::SetDisplayPower(on) => b.extend([TYPE_SET_DISPLAY_POWER, *on as u8]),
            ControlMessage::RotateDevice => b.push(TYPE_ROTATE_DEVICE),
            ControlMessage::ResetVideo => b.push(TYPE_RESET_VIDEO),
        }
        Ok(b)
    }
}

fn put_string(b: &mut Vec<u8>, text: &str) {
    b.extend((text.len() as u32).to_be_bytes());
    b.extend(text.as_bytes());
}

fn put_position(b: &mut Vec<u8>, p: &Position) {
    b.extend(p.x.to_be_bytes());
    b.extend(p.y.to_be_bytes());
    b.extend(p.width.to_be_bytes());
    b.extend(p.height.to_be_bytes());
}

/// `sc_float_to_u16fp`: 0..1 as a 16-bit fixed-point fraction, 1 as 0xffff.
fn u16_fixed(value: f32) -> u16 {
    ((value.clamp(0.0, 1.0) * 65536.0) as u32).min(0xffff) as u16
}

/// `sc_float_to_i16fp`: -1..1 as a signed 16-bit fixed-point fraction, 1 as 0x7fff.
fn i16_fixed(value: f32) -> i16 {
    ((value.clamp(-1.0, 1.0) * 32768.0) as i32).min(0x7fff) as i16
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DeviceMessage {
    /// The device clipboard: asked for, or changed on the device.
    Clipboard(String),
    /// A [`ControlMessage::SetClipboard`] was applied.
    AckClipboard(u64),
}

const DEVICE_MSG_CLIPBOARD: u8 = 0;
const DEVICE_MSG_ACK_CLIPBOARD: u8 = 1;

/// The next device message, or `None` when the socket ends between messages.
pub(crate) fn read_device_message(r: &mut impl Read) -> Result<Option<DeviceMessage>> {
    let mut kind = [0u8; 1];
    match r.read_exact(&mut kind) {
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        result => result?,
    }
    match kind[0] {
        DEVICE_MSG_CLIPBOARD => {
            let mut length = [0u8; 4];
            r.read_exact(&mut length)?;
            let length = u32::from_be_bytes(length) as usize;
            ensure!(length <= MESSAGE_MAX - 5, "clipboard message of {length} bytes");
            let mut text = vec![0u8; length];
            r.read_exact(&mut text)?;
            Ok(Some(DeviceMessage::Clipboard(String::from_utf8_lossy(&text).into_owned())))
        }
        DEVICE_MSG_ACK_CLIPBOARD => {
            let mut sequence = [0u8; 8];
            r.read_exact(&mut sequence)?;
            Ok(Some(DeviceMessage::AckClipboard(u64::from_be_bytes(sequence))))
        }
        // UHID output only follows UHID devices, which this client never creates.
        other => bail!("unexpected device message type {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(message: ControlMessage) -> Vec<u8> {
        message.encode().unwrap()
    }

    const POSITION: Position = Position { x: 100, y: 200, width: 1080, height: 1920 };

    // The vectors below are app/tests/test_control_msg_serialize.c of scrcpy v5.2.

    #[test]
    fn inject_keycode() {
        let message = ControlMessage::InjectKeycode {
            action: KeyAction::Up,
            keycode: Keycode::ENTER,
            repeat: 5,
            meta_state: meta::SHIFT_ON | 0x40, // AMETA_SHIFT_LEFT_ON
        };
        assert_eq!(bytes(message), [0x00, 0x01, 0x00, 0x00, 0x00, 0x42, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00, 0x00, 0x41]);
    }

    #[test]
    fn inject_text() {
        let expected = [&[0x01, 0x00, 0x00, 0x00, 0x0d][..], b"hello, world!"].concat();
        assert_eq!(bytes(ControlMessage::InjectText("hello, world!".into())), expected);

        let long = "a".repeat(INJECT_TEXT_MAX);
        let expected = [&[0x01, 0x00, 0x00, 0x01, 0x2c][..], long.as_bytes()].concat();
        assert_eq!(bytes(ControlMessage::InjectText(long.clone())), expected);
        assert!(ControlMessage::InjectText(format!("{long}a")).encode().is_err());
    }

    #[test]
    fn long_text_is_split_between_characters() {
        let text = format!("{}é{}", "a".repeat(299), "b".repeat(10));
        let parts = ControlMessage::text(&text);
        let lengths: Vec<_> = parts
            .iter()
            .map(|m| match m {
                ControlMessage::InjectText(t) => t.len(),
                _ => unreachable!(),
            })
            .collect();
        assert_eq!(lengths, [299, 12], "the two-byte é moves to the next message");
        assert!(ControlMessage::text("").is_empty());
    }

    #[test]
    fn inject_touch_event() {
        let message = ControlMessage::InjectTouch {
            action: TouchAction::Down,
            pointer_id: 0x1234_5678_8765_4321,
            position: POSITION,
            pressure: 1.0,
            action_button: BUTTON_PRIMARY,
            buttons: BUTTON_PRIMARY,
        };
        assert_eq!(
            bytes(message),
            [
                0x02, 0x00, 0x12, 0x34, 0x56, 0x78, 0x87, 0x65, 0x43, 0x21, 0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0xc8, 0x04,
                0x38, 0x07, 0x80, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            ]
        );
    }

    #[test]
    fn touch_actions_and_pressure() {
        let touch = |action, pressure| ControlMessage::InjectTouch {
            action,
            pointer_id: 7,
            position: POSITION,
            pressure,
            action_button: 0,
            buttons: 0,
        };
        let encoded = bytes(touch(TouchAction::Move, 0.5));
        assert_eq!((encoded[1], &encoded[22..24]), (2, &[0x80, 0x00][..]));
        let encoded = bytes(touch(TouchAction::Up, 0.0));
        assert_eq!((encoded[1], &encoded[22..24]), (1, &[0x00, 0x00][..]));
        assert_eq!(bytes(touch(TouchAction::Cancel, 2.0))[1..2], [3]);
        assert_eq!(u16_fixed(2.0), 0xffff, "pressure is clamped");
    }

    #[test]
    fn inject_scroll_event() {
        let message = ControlMessage::InjectScroll {
            position: Position { x: 260, y: 1026, width: 1080, height: 1920 },
            horizontal: 16.0,
            vertical: -16.0,
            buttons: 1,
        };
        assert_eq!(
            bytes(message),
            [0x03, 0x00, 0x00, 0x01, 0x04, 0x00, 0x00, 0x04, 0x02, 0x04, 0x38, 0x07, 0x80, 0x7f, 0xff, 0x80, 0x00, 0x00, 0x00, 0x00, 0x01]
        );
        assert_eq!(i16_fixed(40.0 / 16.0), 0x7fff, "scroll is clamped");
        assert_eq!(i16_fixed(0.5), 0x4000);
    }

    #[test]
    fn messages_without_or_with_one_byte() {
        for (message, expected) in [
            (ControlMessage::BackOrScreenOn(KeyAction::Up), vec![0x04, 0x01]),
            (ControlMessage::ExpandNotificationPanel, vec![0x05]),
            (ControlMessage::ExpandSettingsPanel, vec![0x06]),
            (ControlMessage::CollapsePanels, vec![0x07]),
            (ControlMessage::GetClipboard(CopyKey::Copy), vec![0x08, 0x01]),
            (ControlMessage::SetDisplayPower(true), vec![0x0a, 0x01]),
            (ControlMessage::RotateDevice, vec![0x0b]),
            (ControlMessage::ResetVideo, vec![0x11]),
        ] {
            assert_eq!(bytes(message.clone()), expected, "{message:?}");
        }
    }

    #[test]
    fn set_clipboard() {
        let message = ControlMessage::SetClipboard { sequence: 0x0102_0304_0506_0708, text: "hello, world!".into(), paste: true };
        let expected = [&[0x09, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x01, 0x00, 0x00, 0x00, 0x0d][..], b"hello, world!"].concat();
        assert_eq!(bytes(message), expected);

        let longest = ControlMessage::SetClipboard { sequence: 1, text: "a".repeat(CLIPBOARD_TEXT_MAX), paste: false };
        let encoded = bytes(longest);
        assert_eq!(encoded.len(), MESSAGE_MAX);
        assert_eq!(encoded[9..14], [0x00, 0x00, 0x03, 0xff, 0xf2]);
        let too_long = ControlMessage::SetClipboard { sequence: 1, text: "a".repeat(CLIPBOARD_TEXT_MAX + 1), paste: false };
        assert!(too_long.encode().is_err());
    }

    // app/tests/test_device_msg_deserialize.c of scrcpy v5.2.

    #[test]
    fn device_messages() {
        let mut stream = &[
            0x00, 0x00, 0x00, 0x00, 0x03, b'A', b'B', b'C', // clipboard "ABC"
            0x01, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, // ack 0x0102030405060708
        ][..];
        assert_eq!(read_device_message(&mut stream).unwrap(), Some(DeviceMessage::Clipboard("ABC".into())));
        assert_eq!(read_device_message(&mut stream).unwrap(), Some(DeviceMessage::AckClipboard(0x0102_0304_0506_0708)));
        assert_eq!(read_device_message(&mut stream).unwrap(), None);
        assert!(read_device_message(&mut &[0x00, 0x00, 0x00, 0x00, 0x03, b'A'][..]).is_err(), "cut short");
        assert!(read_device_message(&mut &[0x02, 0, 1, 0, 0][..]).is_err(), "UHID output is never expected");
    }
}
