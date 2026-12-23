//! Input into the virtual display through XTEST.
//!
//! Keys go by position: a browser code's PC scan code (the `win` column of `input::keys`) is
//! the Linux key code the kernel gives that key (`evdev`), which Xvfb's evdev keymap turns
//! into X key code + 8, so the desktop's own layout and input method apply. Text is typed with
//! the keys of the current keymap when it has the character, and otherwise through a spare key
//! code mapped to the character for the moment (as xdotool does): spare codes are taken in
//! turn and left mapped until the input ends, so a program still reading an earlier keystroke
//! never sees its key change under it.

use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::time::{Duration, Instant};

use anyhow::Result;
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{
    self, Atom, AtomEnum, ChangeWindowAttributesAux, ConnectionExt as _, EventMask, KeyButMask, Keycode, Keysym,
};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::protocol::Event;

use super::x11::Display;
use crate::input::{Backend, IndicatorPassthrough, Key, KeyState, Lock, Typed};
use crate::input::keys::NO;
use wire::types::Mods;

/// The Linux key code (`input-event-codes.h`) of a PC set-1 scan code (0xE0xx: extended), as
/// the kernel translates a PC keyboard's keys.
fn evdev(scan: u16) -> Option<u16> {
    Some(match scan {
        // Windows names Pause 0x45, which the kernel reads as Num Lock (0xE045 below).
        0x45 => 119,
        // The main block, the function keys to F12 and the keypad read the same.
        0x01..=0x58 => scan,
        0x59 => 117, // NumpadEqual
        0x64..=0x6e => scan - 0x64 + 183, // F13–F23
        0x76 => 194, // F24
        0x70 => 93,  // KanaMode
        0x71 => 123, // Lang2 (Hanja)
        0x72 => 122, // Lang1 (Hangeul)
        0x73 => 89,  // IntlRo
        0x77 => 91,  // Lang4 (Hiragana)
        0x78 => 90,  // Lang3 (Katakana)
        0x79 => 92,  // Convert
        0x7b => 94,  // NonConvert
        0x7d => 124, // IntlYen
        0x7e => 121, // NumpadComma
        0xe01c => 96,
        0xe01d => 97,
        0xe035 => 98,
        0xe037 => 99,
        0xe038 => 100,
        0xe047 => 102,
        0xe048 => 103,
        0xe049 => 104,
        0xe04b => 105,
        0xe04d => 106,
        0xe04f => 107,
        0xe050 => 108,
        0xe051 => 109,
        0xe052 => 110,
        0xe053 => 111,
        0xe045 => 69,  // NumLock (0x45 alone is Pause)
        0xe05b => 125,
        0xe05c => 126,
        0xe05d => 127, // ContextMenu (KEY_COMPOSE)
        0xe03b => 138, // Help
        0xe020 => 113,
        0xe02e => 114,
        0xe030 => 115,
        0xe019 => 163,
        0xe010 => 165,
        0xe024 => 166,
        0xe022 => 164,
        0xe06d => 226, // MediaSelect (KEY_MEDIA)
        0xe02c => 161, // Eject
        0xe06c => 155, // LaunchMail
        0xe06b => 157, // LaunchApp1 (KEY_COMPUTER)
        0xe021 => 140, // LaunchApp2 (KEY_CALC)
        0xe065 => 217,
        0xe032 => 172,
        0xe06a => 158,
        0xe069 => 159,
        0xe068 => 128,
        0xe067 => 173,
        0xe066 => 156,
        0xe008 => 131,
        0xe00a => 135,
        0xe017 => 137,
        0xe018 => 133,
        0xe05e => 116,
        0xe05f => 142,
        0xe063 => 143,
        _ => return None,
    })
}

/// The X key code of a key, in an evdev keymap.
fn keycode(key: &Key) -> Option<Keycode> {
    if key.win == NO {
        return None;
    }
    u8::try_from(evdev(key.win)? + 8).ok()
}

/// The keysym that types `c`: Latin-1 as itself, a few keys by name, anything else as a
/// Unicode keysym.
fn keysym_of(c: char) -> Keysym {
    match c {
        '\n' | '\r' => 0xff0d,
        '\t' => 0xff09,
        '\u{8}' => 0xff08,
        ' '..='~' | '\u{a0}'..='\u{ff}' => c as u32,
        _ => 0x0100_0000 | c as u32,
    }
}

/// What a keysym types, for the layouts' labels and for finding a character's key.
fn char_of(ks: Keysym) -> Option<char> {
    match ks {
        0x20..=0x7e | 0xa0..=0xff => char::from_u32(ks),
        0x20ac => Some('€'),
        0x0100_0100..=0x0110_ffff => char::from_u32(ks & 0x00ff_ffff),
        _ => None,
    }
}

/// Dead keys (accents for the next character), `XK_dead_grave` to `XK_dead_greek`.
fn dead(ks: Keysym) -> bool {
    (0xfe50..=0xfe8c).contains(&ks)
}

/// The core keyboard mapping: the keysyms of each key code, by column (plain, Shift, …).
struct Keymap {
    min: Keycode,
    per: usize,
    syms: Vec<Keysym>,
}

impl Keymap {
    fn load(d: &Display) -> Result<Keymap> {
        let setup = d.conn.setup();
        let (min, max) = (setup.min_keycode, setup.max_keycode);
        let r = d.conn.get_keyboard_mapping(min, max - min + 1)?.reply()?;
        Ok(Keymap { min, per: usize::from(r.keysyms_per_keycode), syms: r.keysyms })
    }

    fn sym(&self, code: Keycode, column: usize) -> Keysym {
        if column >= self.per || code < self.min {
            return 0;
        }
        self.syms.get(usize::from(code - self.min) * self.per + column).copied().unwrap_or(0)
    }

    fn codes(&self) -> impl DoubleEndedIterator<Item = Keycode> + '_ {
        (0..self.syms.len() / self.per.max(1)).map(|i| self.min + i as u8)
    }

    /// The key and column (0 plain, 1 Shift) that type `ks`, lowest key code first.
    fn find(&self, ks: Keysym) -> Option<(Keycode, usize)> {
        let wanted = char_of(ks);
        let same = |s: Keysym| s == ks || (wanted.is_some() && char_of(s) == wanted);
        self.codes().find_map(|code| (0..self.per.min(2)).find(|&col| same(self.sym(code, col))).map(|col| (code, col)))
    }

    /// Key codes with no keysym at all, highest first: room for characters the layout lacks.
    fn spare(&self, n: usize) -> Vec<Keycode> {
        self.codes().rev().filter(|&code| (0..self.per).all(|col| self.sym(code, col) == 0)).take(n).collect()
    }

    fn set(&mut self, code: Keycode, syms: &[Keysym]) {
        let at = usize::from(code - self.min) * self.per;
        self.syms[at..at + self.per].copy_from_slice(syms);
    }

    /// Identifies the layout, leaving out the spare codes typing borrows.
    fn id(&self, names: &[u8], spare: &[Keycode]) -> u64 {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        names.hash(&mut h);
        for code in self.codes().filter(|c| !spare.contains(c)) {
            (0..self.per).for_each(|col| self.sym(code, col).hash(&mut h));
        }
        h.finish()
    }
}

/// How many spare key codes typing takes turns with.
const SPARE: usize = 8;
/// A spare code mapped again this soon after its last keystroke waits out the rest: the
/// program may not have read that keystroke yet.
const REUSE_AFTER: Duration = Duration::from_millis(50);

struct Session {
    d: Display,
    size: (u16, u16),
    keymap: Keymap,
    spare: Vec<Keycode>,
    /// The spare codes mapped for typing, and when each was last pressed.
    borrowed: HashMap<Keycode, (Keysym, Instant)>,
    turn: usize,
    rules: Atom,
}

impl Session {
    fn open() -> Result<Session> {
        let d = Display::current()?;
        d.conn.change_window_attributes(d.root, &ChangeWindowAttributesAux::new().event_mask(EventMask::STRUCTURE_NOTIFY))?.check()?;
        let size = d.size()?;
        let keymap = Keymap::load(&d)?;
        let spare = keymap.spare(SPARE);
        let rules = d.atom("_XKB_RULES_NAMES")?;
        Ok(Session { d, size, keymap, spare, borrowed: HashMap::new(), turn: 0, rules })
    }

    /// Takes what the server reported: a new size, a new keymap (another program's).
    fn events(&mut self) -> Result<()> {
        while let Some(e) = self.d.conn.poll_for_event()? {
            match e {
                Event::ConfigureNotify(e) if e.window == self.d.root => self.size = (e.width, e.height),
                Event::MappingNotify(e) if e.request == xproto::Mapping::KEYBOARD => {
                    let keymap = Keymap::load(&self.d)?;
                    // Our own spare codes changing is no new layout; another program's is.
                    let changed = keymap.id(&[], &self.spare) != self.keymap.id(&[], &self.spare);
                    self.keymap = keymap;
                    let km = &self.keymap;
                    self.borrowed.retain(|&code, &mut (ks, _)| km.sym(code, 0) == ks);
                    if changed {
                        self.spare = self.borrowed.keys().copied().chain(self.keymap.spare(SPARE)).take(SPARE).collect();
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn fake(&self, kind: u8, detail: u8, x: i16, y: i16) -> Result<()> {
        self.d.conn.xtest_fake_input(kind, detail, x11rb::CURRENT_TIME, self.d.root, x, y, 0)?;
        Ok(())
    }

    fn key(&self, code: Keycode, down: bool) -> Result<()> {
        self.fake(if down { xproto::KEY_PRESS_EVENT } else { xproto::KEY_RELEASE_EVENT }, code, 0, 0)
    }

    fn mask(&self) -> Result<KeyButMask> {
        Ok(self.d.conn.query_pointer(self.d.root)?.reply()?.mask)
    }

    fn type_char(&mut self, c: char, caps: bool) -> Result<()> {
        let ks = keysym_of(c);
        let (code, shift) = match self.keymap.find(ks) {
            // Caps Lock turns a letter's case, as Shift does.
            Some((code, col)) => (code, (col == 1) != (caps && c.to_lowercase().ne(c.to_uppercase()))),
            None => (self.borrow(ks)?, false),
        };
        let shift_key = self.keymap.find(0xffe1).map_or(50, |(code, _)| code);
        if shift {
            self.key(shift_key, true)?;
        }
        self.key(code, true)?;
        self.key(code, false)?;
        if shift {
            self.key(shift_key, false)?;
        }
        if let Some(entry) = self.borrowed.get_mut(&code) {
            entry.1 = Instant::now();
        }
        Ok(())
    }

    /// A spare key code mapped to `ks` (Shift or not), taken in turn.
    fn borrow(&mut self, ks: Keysym) -> Result<Keycode> {
        if let Some((&code, _)) = self.borrowed.iter().find(|(_, &(k, _))| k == ks) {
            return Ok(code);
        }
        anyhow::ensure!(!self.spare.is_empty(), "the keymap has no spare key code for {ks:#x}");
        let code = self.spare[self.turn % self.spare.len()];
        self.turn += 1;
        if let Some(&(_, last)) = self.borrowed.get(&code) {
            std::thread::sleep(REUSE_AFTER.saturating_sub(last.elapsed()));
        }
        let syms: Vec<Keysym> = (0..self.keymap.per).map(|col| if col < 2 { ks } else { 0 }).collect();
        self.d.conn.change_keyboard_mapping(1, code, self.keymap.per as u8, &syms)?;
        // The server has the mapping before the keystroke that uses it.
        self.d.conn.get_input_focus()?.reply()?;
        self.keymap.set(code, &syms);
        self.borrowed.insert(code, (ks, Instant::now()));
        Ok(code)
    }

    /// Gives the borrowed key codes back their emptiness.
    fn restore(&mut self) -> Result<()> {
        let empty = vec![0; self.keymap.per];
        for code in std::mem::take(&mut self.borrowed).into_keys() {
            self.d.conn.change_keyboard_mapping(1, code, self.keymap.per as u8, &empty)?;
            self.keymap.set(code, &empty);
        }
        self.d.conn.flush()?;
        Ok(())
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.restore();
    }
}

/// The XTEST injector. It connects to the desktop running at its first use, and again after
/// the desktop restarted; while none runs, input goes nowhere.
#[derive(Default)]
pub struct XTest {
    session: Option<Session>,
    /// Wheel motion not yet a whole notch.
    wheel: (f64, f64),
}

impl XTest {
    pub fn new() -> XTest {
        XTest::default()
    }

    /// Carries `f` out on the current desktop's connection, flushed. A failure drops the
    /// connection; the next input connects again.
    fn with<T>(&mut self, f: impl FnOnce(&mut Session) -> Result<T>) -> Option<T> {
        if self.session.as_ref().is_some_and(|s| !s.d.is_current()) {
            self.session = None;
        }
        if self.session.is_none() {
            self.session = Session::open().ok();
        }
        let s = self.session.as_mut()?;
        let result = s.events().and_then(|()| f(s)).and_then(|v| {
            s.d.conn.flush()?;
            Ok(v)
        });
        match result {
            Ok(v) => Some(v),
            Err(e) => {
                eprintln!("virtual desktop input: {e:#}");
                self.session = None;
                None
            }
        }
    }

    fn click(&mut self, button: u8, times: u32) {
        self.with(|s| {
            for _ in 0..times {
                s.fake(xproto::BUTTON_PRESS_EVENT, button, 0, 0)?;
                s.fake(xproto::BUTTON_RELEASE_EVENT, button, 0, 0)?;
            }
            Ok(())
        });
    }
}

/// A browser button (0 left, 1 middle, 2 right) as an X button.
fn x_button(b: u8) -> Option<u8> {
    [1, 2, 3].get(usize::from(b)).copied()
}

/// Whole notches in `acc` (a browser wheel notch is about 100), taken out of it.
fn notches(acc: &mut f64) -> i32 {
    let n = (*acc / 100.0).trunc();
    *acc -= n * 100.0;
    n as i32
}

impl Backend for XTest {
    fn mouse_move(&mut self, x: f64, y: f64) {
        self.with(|s| {
            let (w, h) = (f64::from(s.size.0.max(1) - 1), f64::from(s.size.1.max(1) - 1));
            s.fake(xproto::MOTION_NOTIFY_EVENT, 0, (x * w).round() as i16, (y * h).round() as i16)
        });
    }

    fn mouse_move_by(&mut self, dx: f64, dy: f64) {
        // Detail 1: relative to where the pointer is.
        self.with(|s| s.fake(xproto::MOTION_NOTIFY_EVENT, 1, dx.round() as i16, dy.round() as i16));
    }

    fn mouse_button(&mut self, button: u8, down: bool) {
        let Some(b) = x_button(button) else { return };
        self.with(|s| s.fake(if down { xproto::BUTTON_PRESS_EVENT } else { xproto::BUTTON_RELEASE_EVENT }, b, 0, 0));
    }

    fn wheel(&mut self, dx: f64, dy: f64) {
        // Buttons 4 and 5 scroll up and down, 6 and 7 left and right.
        self.wheel.0 += dx;
        self.wheel.1 += dy;
        let (x, y) = (notches(&mut self.wheel.0), notches(&mut self.wheel.1));
        if y != 0 {
            self.click(if y > 0 { 5 } else { 4 }, y.unsigned_abs());
        }
        if x != 0 {
            self.click(if x > 0 { 7 } else { 6 }, x.unsigned_abs());
        }
    }

    fn key(&mut self, key: &Key, down: bool, _repeat: bool) -> bool {
        let Some(code) = keycode(key) else { return false };
        // A held key repeats as presses without releases, as a keyboard's do.
        self.with(|s| s.key(code, down));
        true
    }

    fn text(&mut self, text: &str) {
        self.with(|s| {
            let caps = s.mask()?.contains(KeyButMask::LOCK);
            text.chars().try_for_each(|c| s.type_char(c, caps))
        });
    }

    fn key_state(&mut self) -> KeyState {
        let Some(m) = self.with(|s| s.mask()) else { return KeyState::default() };
        KeyState {
            caps: Some(m.contains(KeyButMask::LOCK)),
            num: Some(m.contains(KeyButMask::MOD2)),
            // X reports no Scroll Lock state in the modifier mask.
            scroll: None,
            mods: Some(Mods { shift: m.contains(KeyButMask::SHIFT), ctrl: m.contains(KeyButMask::CONTROL), alt: m.contains(KeyButMask::MOD1), meta: m.contains(KeyButMask::MOD4) }),
        }
    }

    fn set_lock(&mut self, lock: Lock, _on: bool) {
        // The injector asks only for a lock that differs: one press toggles it.
        let code = match lock {
            Lock::Caps => 58,
            Lock::Num => 69,
            Lock::Scroll => 70,
        } + 8;
        self.with(|s| {
            s.key(code, true)?;
            s.key(code, false)
        });
    }

    fn layout_id(&mut self) -> Option<u64> {
        self.with(|s| {
            let names = s.d.conn.get_property(false, s.d.root, s.rules, AtomEnum::STRING, 0, 256)?.reply()?.value;
            Ok(s.keymap.id(&names, &s.spare))
        })
    }

    /// The XKB layout (and variant) the server was given, such as `us` or `de(nodeadkeys)`.
    fn layout_name(&mut self) -> String {
        self.with(|s| Ok(s.d.conn.get_property(false, s.d.root, s.rules, AtomEnum::STRING, 0, 256)?.reply()?.value))
            .map(|names| layout_from_rules(&names))
            .unwrap_or_default()
    }

    /// Only the plain and Shift levels: X reaches its third level through AltGr's own key,
    /// which no modifier combination of the browser's names. Such characters are typed as text.
    fn translate(&mut self, key: &Key, mods: &Mods) -> Option<Typed> {
        if mods.ctrl || mods.alt || mods.meta {
            return None;
        }
        let code = keycode(key)?;
        let ks = self.with(|s| Ok(s.keymap.sym(code, usize::from(mods.shift))))?;
        if dead(ks) {
            return Some(Typed { text: String::new(), dead: true });
        }
        char_of(ks).map(|c| Typed { text: c.to_string(), dead: false })
    }

    fn indicator_passthrough(&self) -> Result<Option<IndicatorPassthrough>> {
        Ok(None)
    }
}

/// The layout from `_XKB_RULES_NAMES` (rules, model, layout, variant, options, each ended by
/// a NUL): the first layout, with its variant in parentheses.
fn layout_from_rules(names: &[u8]) -> String {
    let fields: Vec<&str> = names.split(|&b| b == 0).map(|f| std::str::from_utf8(f).unwrap_or_default()).collect();
    let layout = fields.get(2).and_then(|l| l.split(',').next()).unwrap_or_default();
    match fields.get(3).and_then(|v| v.split(',').next()).filter(|v| !v.is_empty()) {
        Some(variant) => format!("{layout}({variant})"),
        None => layout.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::input::keys::{self, KEYS};

    #[test]
    fn every_pc_key_has_its_own_linux_key_code() {
        let mut seen = HashMap::new();
        for key in KEYS.iter().filter(|k| k.win != NO) {
            let code = keycode(key).unwrap_or_else(|| panic!("{} has no Linux key code", key.code));
            assert!(code >= 9, "{}", key.code);
            if let Some(other) = seen.insert(code, key.code) {
                panic!("{} and {other} share X key code {code}", key.code);
            }
        }
    }

    #[test]
    fn keys_map_as_the_kernel_maps_a_pc_keyboard() {
        // X key code = evdev + 8.
        for (code, x) in [
            ("Escape", 9), ("KeyA", 38), ("KeyQ", 24), ("Digit1", 10), ("Enter", 36), ("Space", 65),
            ("ShiftLeft", 50), ("ControlRight", 105), ("AltRight", 108), ("MetaLeft", 133),
            ("ArrowLeft", 113), ("Delete", 119), ("NumLock", 77), ("Pause", 127), ("F12", 96),
            ("F13", 191), ("IntlBackslash", 94), ("NumpadEnter", 104), ("ContextMenu", 135),
        ] {
            assert_eq!(keycode(keys::find(code).unwrap()), Some(x), "{code}");
        }
        assert_eq!(keycode(keys::find("Fn").unwrap()), None, "no PC scan code");
    }

    #[test]
    fn characters_become_keysyms_and_back() {
        for (c, ks) in [('a', 0x61), ('~', 0x7e), ('é', 0xe9), ('\n', 0xff0d), ('\t', 0xff09), ('你', 0x0100_4f60), ('€', 0x0100_20ac)] {
            assert_eq!(keysym_of(c), ks, "{c:?}");
        }
        for (ks, c) in [(0x61, Some('a')), (0xe9, Some('é')), (0x20ac, Some('€')), (0x0100_4f60, Some('你')), (0xff0d, None), (0, None)] {
            assert_eq!(char_of(ks), c, "{ks:#x}");
        }
        assert!(dead(0xfe51) && !dead(0x61));
    }

    fn keymap() -> Keymap {
        // Codes 8..=12, two columns: a/A, shifted 1 is '!', 9 empty, Shift_L, € on a Unicode keysym.
        Keymap { min: 8, per: 2, syms: vec![0x61, 0x41, 0x31, 0x21, 0, 0, 0xffe1, 0, 0x0100_20ac, 0] }
    }

    #[test]
    fn a_character_is_found_on_its_key_and_level() {
        let k = keymap();
        assert_eq!(k.find(keysym_of('a')), Some((8, 0)));
        assert_eq!(k.find(keysym_of('A')), Some((8, 1)));
        assert_eq!(k.find(keysym_of('!')), Some((9, 1)));
        assert_eq!(k.find(0x20ac), Some((12, 0)), "the same character under another keysym");
        assert_eq!(k.find(keysym_of('你')), None);
        assert_eq!(k.spare(4), [10], "only codes with no keysym are spare");
    }

    #[test]
    fn the_layout_id_ignores_borrowed_codes() {
        let mut k = keymap();
        let before = k.id(b"evdev\0pc105\0us\0\0\0", &[10]);
        k.set(10, &[0x0100_4f60, 0x0100_4f60]);
        assert_eq!(k.id(b"evdev\0pc105\0us\0\0\0", &[10]), before);
        assert_ne!(k.id(b"evdev\0pc105\0de\0\0\0", &[10]), before, "another layout");
    }

    #[test]
    fn the_layout_name_comes_from_the_rules() {
        assert_eq!(layout_from_rules(b"evdev\0pc105\0us\0\0\0"), "us");
        assert_eq!(layout_from_rules(b"evdev\0pc105\0de,us\0nodeadkeys,\0grp:alt_shift_toggle\0"), "de(nodeadkeys)");
        assert_eq!(layout_from_rules(b""), "");
    }

    #[test]
    fn wheel_motion_becomes_whole_notches_and_keeps_the_rest() {
        let mut acc = 0.0;
        acc += 250.0;
        assert_eq!(notches(&mut acc), 2);
        acc += -60.0;
        assert_eq!(notches(&mut acc), 0, "50 left, minus 60");
        acc += -95.0;
        assert_eq!(notches(&mut acc), -1);
        assert!((acc - -5.0).abs() < 1e-9);
        assert_eq!((x_button(0), x_button(2), x_button(3)), (Some(1), Some(3), None));
    }
}
