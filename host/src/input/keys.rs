//! Every key a browser names (`KeyboardEvent.code`), with its native code on each platform:
//! Windows PC set-1 scan codes (0xE0xx = extended), macOS HIToolbox virtual key codes and Android
//! key codes. A phone's own keys have the codes keyboards have for them: Back is BrowserBack, Home
//! BrowserHome, recent apps LaunchApp1.
//! Values follow Chromium's `dom_code_data.inc` (the USB HID usage table as browsers see it).
//! Keys follow the physical position, so the host's own layout and input method still apply.
//!
//! The table is plain data on purpose: every column is checked by unit tests on every
//! platform, and character resolution searches it in order (main block before the keypad).

/// No native key on that platform.
pub const NO: u16 = 0xffff;

/// One key: its browser name, Windows scan code, macOS virtual key code and Android key code.
#[derive(Debug, PartialEq, Eq)]
pub struct Key {
    pub code: &'static str,
    pub win: u16,
    pub mac: u16,
    pub android: u16,
}

const fn k(code: &'static str, win: u16, mac: u16, android: u16) -> Key {
    Key { code, win, mac, android }
}

/// Row order matters for character resolution: the first key that types a character wins.
pub static KEYS: &[Key] = &[
    // Letters.
    k("KeyA", 0x1e, 0x00, 29), k("KeyB", 0x30, 0x0b, 30), k("KeyC", 0x2e, 0x08, 31), k("KeyD", 0x20, 0x02, 32),
    k("KeyE", 0x12, 0x0e, 33), k("KeyF", 0x21, 0x03, 34), k("KeyG", 0x22, 0x05, 35), k("KeyH", 0x23, 0x04, 36),
    k("KeyI", 0x17, 0x22, 37), k("KeyJ", 0x24, 0x26, 38), k("KeyK", 0x25, 0x28, 39), k("KeyL", 0x26, 0x25, 40),
    k("KeyM", 0x32, 0x2e, 41), k("KeyN", 0x31, 0x2d, 42), k("KeyO", 0x18, 0x1f, 43), k("KeyP", 0x19, 0x23, 44),
    k("KeyQ", 0x10, 0x0c, 45), k("KeyR", 0x13, 0x0f, 46), k("KeyS", 0x1f, 0x01, 47), k("KeyT", 0x14, 0x11, 48),
    k("KeyU", 0x16, 0x20, 49), k("KeyV", 0x2f, 0x09, 50), k("KeyW", 0x11, 0x0d, 51), k("KeyX", 0x2d, 0x07, 52),
    k("KeyY", 0x15, 0x10, 53), k("KeyZ", 0x2c, 0x06, 54),
    // Digits.
    k("Digit1", 0x02, 0x12, 8), k("Digit2", 0x03, 0x13, 9), k("Digit3", 0x04, 0x14, 10), k("Digit4", 0x05, 0x15, 11),
    k("Digit5", 0x06, 0x17, 12), k("Digit6", 0x07, 0x16, 13), k("Digit7", 0x08, 0x1a, 14), k("Digit8", 0x09, 0x1c, 15),
    k("Digit9", 0x0a, 0x19, 16), k("Digit0", 0x0b, 0x1d, 7),
    // Punctuation and the international keys of ISO, JIS and ABNT keyboards.
    k("Minus", 0x0c, 0x1b, 69), k("Equal", 0x0d, 0x18, 70), k("BracketLeft", 0x1a, 0x21, 71),
    k("BracketRight", 0x1b, 0x1e, 72), k("Backslash", 0x2b, 0x2a, 73), k("Semicolon", 0x27, 0x29, 74),
    k("Quote", 0x28, 0x27, 75), k("Backquote", 0x29, 0x32, 68), k("Comma", 0x33, 0x2b, 55),
    k("Period", 0x34, 0x2f, 56), k("Slash", 0x35, 0x2c, 76), k("IntlBackslash", 0x56, 0x0a, 73),
    k("IntlRo", 0x73, 0x5e, 217), k("IntlYen", 0x7d, 0x5d, 216),
    // Editing and whitespace.
    k("Space", 0x39, 0x31, 62), k("Enter", 0x1c, 0x24, 66), k("Tab", 0x0f, 0x30, 61), k("Backspace", 0x0e, 0x33, 67),
    k("Escape", 0x01, 0x35, 111),
    // Modifiers and locks.
    k("ShiftLeft", 0x2a, 0x38, 59), k("ShiftRight", 0x36, 0x3c, 60), k("ControlLeft", 0x1d, 0x3b, 113),
    k("ControlRight", 0xe01d, 0x3e, 114), k("AltLeft", 0x38, 0x3a, 57), k("AltRight", 0xe038, 0x3d, 58),
    k("MetaLeft", 0xe05b, 0x37, 117), k("MetaRight", 0xe05c, 0x36, 118), k("CapsLock", 0x3a, 0x39, 115),
    k("Fn", NO, 0x3f, 119), k("ContextMenu", 0xe05d, 0x6e, 82),
    // Function keys. A PC keyboard on a Mac reports PrintScreen, ScrollLock and Pause as F13–F15.
    k("F1", 0x3b, 0x7a, 131), k("F2", 0x3c, 0x78, 132), k("F3", 0x3d, 0x63, 133), k("F4", 0x3e, 0x76, 134),
    k("F5", 0x3f, 0x60, 135), k("F6", 0x40, 0x61, 136), k("F7", 0x41, 0x62, 137), k("F8", 0x42, 0x64, 138),
    k("F9", 0x43, 0x65, 139), k("F10", 0x44, 0x6d, 140), k("F11", 0x57, 0x67, 141), k("F12", 0x58, 0x6f, 142),
    k("F13", 0x64, 0x69, NO), k("F14", 0x65, 0x6b, NO), k("F15", 0x66, 0x71, NO), k("F16", 0x67, 0x6a, NO),
    k("F17", 0x68, 0x40, NO), k("F18", 0x69, 0x4f, NO), k("F19", 0x6a, 0x50, NO), k("F20", 0x6b, 0x5a, NO),
    k("F21", 0x6c, NO, NO), k("F22", 0x6d, NO, NO), k("F23", 0x6e, NO, NO), k("F24", 0x76, NO, NO),
    k("PrintScreen", 0xe037, 0x69, 120), k("ScrollLock", 0x46, 0x6b, 116), k("Pause", 0x45, 0x71, 121),
    // Navigation. Mac keyboards have Help where PC ones have Insert.
    k("Insert", 0xe052, 0x72, 124), k("Help", 0xe03b, 0x72, NO), k("Delete", 0xe053, 0x75, 112),
    k("Home", 0xe047, 0x73, 122), k("End", 0xe04f, 0x77, 123), k("PageUp", 0xe049, 0x74, 92),
    k("PageDown", 0xe051, 0x79, 93), k("ArrowUp", 0xe048, 0x7e, 19), k("ArrowDown", 0xe050, 0x7d, 20),
    k("ArrowLeft", 0xe04b, 0x7b, 21), k("ArrowRight", 0xe04d, 0x7c, 22),
    // Keypad. A Mac keypad has Clear where a PC one has Num Lock.
    k("NumLock", 0xe045, 0x47, 143), k("NumpadClear", NO, 0x47, 28), k("Numpad0", 0x52, 0x52, 144),
    k("Numpad1", 0x4f, 0x53, 145), k("Numpad2", 0x50, 0x54, 146), k("Numpad3", 0x51, 0x55, 147),
    k("Numpad4", 0x4b, 0x56, 148), k("Numpad5", 0x4c, 0x57, 149), k("Numpad6", 0x4d, 0x58, 150),
    k("Numpad7", 0x47, 0x59, 151), k("Numpad8", 0x48, 0x5b, 152), k("Numpad9", 0x49, 0x5c, 153),
    k("NumpadDecimal", 0x53, 0x41, 158), k("NumpadDivide", 0xe035, 0x4b, 154),
    k("NumpadMultiply", 0x37, 0x43, 155), k("NumpadSubtract", 0x4a, 0x4e, 156), k("NumpadAdd", 0x4e, 0x45, 157),
    k("NumpadEnter", 0xe01c, 0x4c, 160), k("NumpadEqual", 0x59, 0x51, 161), k("NumpadComma", 0x7e, 0x5f, 159),
    // Input method keys (Japanese, Korean).
    k("KanaMode", 0x70, 0x68, 215), k("Lang1", 0x72, 0x68, 218), k("Lang2", 0x71, 0x66, 212),
    // (Lang5 shares its scan code with F24 and is left out.)
    k("Lang3", 0x78, NO, NO), k("Lang4", 0x77, NO, NO),
    k("Convert", 0x79, NO, 214), k("NonConvert", 0x7b, NO, 213),
    // Media, volume and browser keys.
    k("AudioVolumeMute", 0xe020, 0x4a, 164), k("AudioVolumeDown", 0xe02e, 0x49, 25),
    k("AudioVolumeUp", 0xe030, 0x48, 24), k("MediaTrackNext", 0xe019, NO, 87),
    k("MediaTrackPrevious", 0xe010, NO, 88), k("MediaStop", 0xe024, NO, 86),
    k("MediaPlayPause", 0xe022, NO, 85), k("MediaSelect", 0xe06d, NO, 209), k("Eject", 0xe02c, NO, 129),
    k("LaunchMail", 0xe06c, NO, 65), k("LaunchApp1", 0xe06b, NO, 187), k("LaunchApp2", 0xe021, NO, 210),
    k("BrowserSearch", 0xe065, NO, 84), k("BrowserHome", 0xe032, NO, 3), k("BrowserBack", 0xe06a, NO, 4),
    k("BrowserForward", 0xe069, NO, 125), k("BrowserStop", 0xe068, NO, NO),
    k("BrowserRefresh", 0xe067, NO, NO), k("BrowserFavorites", 0xe066, NO, NO),
    // Editing keys of some keyboards, and power.
    k("Undo", 0xe008, NO, NO), k("Paste", 0xe00a, NO, 279), k("Cut", 0xe017, NO, 277), k("Copy", 0xe018, NO, 278),
    k("Power", 0xe05e, NO, 26), k("Sleep", 0xe05f, NO, 223), k("WakeUp", 0xe063, NO, 224),
];

/// The key a browser code names, if any.
pub fn find(code: &str) -> Option<&'static Key> {
    KEYS.iter().find(|k| k.code == code)
}

/// The Android key a browser code names, if Android has it.
pub fn android(code: &str) -> Option<u32> {
    find(code).filter(|k| k.android != NO).map(|k| u32::from(k.android))
}

/// What a key types on a US layout, for devices that take characters and not keys (iOS). None for
/// a key that types nothing.
pub fn typed(code: &str, shift: bool) -> Option<char> {
    if let Some(letter) = code.strip_prefix("Key").and_then(|c| c.chars().next()) {
        return find(code).map(|_| if shift { letter } else { letter.to_ascii_lowercase() });
    }
    let (plain, shifted) = match code {
        "Digit1" => ('1', '!'), "Digit2" => ('2', '@'), "Digit3" => ('3', '#'), "Digit4" => ('4', '$'),
        "Digit5" => ('5', '%'), "Digit6" => ('6', '^'), "Digit7" => ('7', '&'), "Digit8" => ('8', '*'),
        "Digit9" => ('9', '('), "Digit0" => ('0', ')'), "Minus" => ('-', '_'), "Equal" => ('=', '+'),
        "BracketLeft" => ('[', '{'), "BracketRight" => (']', '}'), "Backslash" | "IntlBackslash" => ('\\', '|'),
        "Semicolon" => (';', ':'), "Quote" => ('\'', '"'), "Backquote" => ('`', '~'), "Comma" => (',', '<'),
        "Period" => ('.', '>'), "Slash" => ('/', '?'), "Space" => (' ', ' '),
        "NumpadDecimal" => ('.', '.'), "NumpadDivide" => ('/', '/'), "NumpadMultiply" => ('*', '*'),
        "NumpadSubtract" => ('-', '-'), "NumpadAdd" => ('+', '+'), "NumpadEqual" => ('=', '='), "NumpadComma" => (',', ','),
        _ => {
            let digit = code.strip_prefix("Numpad").and_then(|n| n.chars().next()).filter(char::is_ascii_digit)?;
            (digit, digit)
        }
    };
    Some(if shift { shifted } else { plain })
}

/// The modifier keys by state they set, left first (the one pressed when a state is wanted).
pub const SHIFT: [&str; 2] = ["ShiftLeft", "ShiftRight"];
pub const CONTROL: [&str; 2] = ["ControlLeft", "ControlRight"];
pub const ALT: [&str; 2] = ["AltLeft", "AltRight"];
pub const META: [&str; 2] = ["MetaLeft", "MetaRight"];

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn codes_are_unique_and_every_key_exists_somewhere() {
        let mut seen = HashSet::new();
        for key in KEYS {
            assert!(seen.insert(key.code), "{} twice", key.code);
            assert!(key.win != NO || key.mac != NO, "{} has no native key", key.code);
        }
    }

    #[test]
    fn windows_scan_codes_are_distinct_set_1_codes() {
        let mut seen = HashSet::new();
        for key in KEYS.iter().filter(|k| k.win != NO) {
            assert!(key.win & 0xff != 0 && (key.win >> 8 == 0 || key.win >> 8 == 0xe0), "{}: {:#x}", key.code, key.win);
            assert!(seen.insert(key.win), "{}: scan code {:#x} twice", key.code, key.win);
        }
    }

    #[test]
    fn mac_virtual_keys_are_within_the_hitoolbox_range() {
        for key in KEYS.iter().filter(|k| k.mac != NO) {
            assert!(key.mac <= 0x7f, "{}: {:#x}", key.code, key.mac);
        }
        // Keys that share a Mac key by design (Help/Insert, Clear/NumLock, the Kana keys, the
        // PC keys a Mac reads as F13–F15).
        let shared: HashSet<&str> = ["Help", "Insert", "NumLock", "NumpadClear", "KanaMode", "Lang1", "F13", "PrintScreen", "F14", "ScrollLock", "F15", "Pause"].into();
        let mut seen = std::collections::HashMap::new();
        for key in KEYS.iter().filter(|k| k.mac != NO && !shared.contains(k.code)) {
            assert!(seen.insert(key.mac, key.code).is_none(), "{}: mac key {:#x} twice", key.code, key.mac);
        }
    }

    /// Android's own `KeyEvent` constants; those two keys share there: the ISO key beside Shift
    /// types what Backslash does.
    #[test]
    fn android_key_codes_are_distinct_and_known() {
        let mut seen = HashSet::new();
        for key in KEYS.iter().filter(|k| k.android != NO && k.code != "IntlBackslash") {
            assert!(seen.insert(key.android), "{}: Android key {} twice", key.code, key.android);
        }
        for (code, android) in [
            ("BrowserBack", 4), ("BrowserHome", 3), ("LaunchApp1", 187), ("KeyA", 29), ("KeyZ", 54), ("Digit0", 7), ("Digit9", 16),
            ("Semicolon", 74), ("Slash", 76), ("Numpad0", 144), ("Numpad9", 153), ("NumpadEnter", 160), ("F1", 131), ("F12", 142),
            ("ArrowLeft", 21), ("Backspace", 67), ("Delete", 112), ("ShiftRight", 60), ("AudioVolumeMute", 164), ("F13", NO),
        ] {
            assert_eq!(find(code).unwrap().android, android, "{code}");
        }
    }

    #[test]
    fn a_us_layout_types_what_its_keys_show() {
        for (code, plain, shifted) in [
            ("KeyA", 'a', 'A'), ("Digit2", '2', '@'), ("Semicolon", ';', ':'), ("Backslash", '\\', '|'), ("Numpad7", '7', '7'), ("NumpadAdd", '+', '+'), ("Space", ' ', ' '),
        ] {
            assert_eq!((typed(code, false), typed(code, true)), (Some(plain), Some(shifted)), "{code}");
        }
        for code in ["ArrowLeft", "F5", "Enter", "ShiftLeft", "KeyAB", "Keya", "NumpadEnter", "NumpadClear", "Unidentified"] {
            assert_eq!(typed(code, false), None, "{code}");
        }
    }

    #[test]
    fn known_keys_map_as_chromium_does() {
        for (code, win, mac) in [
            ("KeyA", 0x1e, 0x00), ("Digit9", 0x0a, 0x19), ("IntlBackslash", 0x56, 0x0a),
            ("IntlYen", 0x7d, 0x5d), ("IntlRo", 0x73, 0x5e), ("Lang1", 0x72, 0x68),
            ("Lang2", 0x71, 0x66), ("NumpadEnter", 0xe01c, 0x4c), ("NumpadEqual", 0x59, 0x51),
            ("NumpadComma", 0x7e, 0x5f), ("F13", 0x64, 0x69), ("F24", 0x76, NO),
            ("F20", 0x6b, 0x5a), ("Pause", 0x45, 0x71), ("PrintScreen", 0xe037, 0x69),
            ("NumLock", 0xe045, 0x47), ("ArrowUp", 0xe048, 0x7e), ("Delete", 0xe053, 0x75),
            ("ControlLeft", 0x1d, 0x3b), ("MetaLeft", 0xe05b, 0x37), ("AltRight", 0xe038, 0x3d),
            ("AudioVolumeUp", 0xe030, 0x48), ("MediaPlayPause", 0xe022, NO),
            ("BrowserBack", 0xe06a, NO), ("Convert", 0x79, NO), ("KanaMode", 0x70, 0x68),
        ] {
            let key = find(code).unwrap_or_else(|| panic!("{code} missing"));
            assert_eq!((key.win, key.mac), (win, mac), "{code}");
        }
        assert!(find("Unidentified").is_none());
    }

    #[test]
    fn control_and_command_keep_their_own_keys() {
        // Keys pass through as positions: Ctrl is Control and Meta is Win/Command everywhere.
        assert_eq!(find("ControlLeft").unwrap().mac, 0x3b);
        assert_eq!(find("MetaLeft").unwrap().mac, 0x37);
        assert_eq!(find("MetaLeft").unwrap().win, 0xe05b);
    }
}
