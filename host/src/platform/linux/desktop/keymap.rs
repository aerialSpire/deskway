//! The desktop's keyboard mapping: which key types what, for typing text (`input`) and for
//! reading keystrokes (the Shell).

use std::hash::{Hash, Hasher};

use anyhow::Result;
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{ConnectionExt as _, Keycode, Keysym};

use super::x11::Display;

/// The keysym that types `c`: Latin-1 as itself, a few keys by name, anything else as a
/// Unicode keysym.
pub fn keysym_of(c: char) -> Keysym {
    match c {
        '\n' | '\r' => 0xff0d,
        '\t' => 0xff09,
        '\u{8}' => 0xff08,
        ' '..='~' | '\u{a0}'..='\u{ff}' => c as u32,
        _ => 0x0100_0000 | c as u32,
    }
}

/// What a keysym types, for the layouts' labels and for finding a character's key.
pub fn char_of(ks: Keysym) -> Option<char> {
    match ks {
        0x20..=0x7e | 0xa0..=0xff => char::from_u32(ks),
        0x20ac => Some('€'),
        0x0100_0100..=0x0110_ffff => char::from_u32(ks & 0x00ff_ffff),
        _ => None,
    }
}

/// Dead keys (accents for the next character), `XK_dead_grave` to `XK_dead_greek`.
pub fn dead(ks: Keysym) -> bool {
    (0xfe50..=0xfe8c).contains(&ks)
}

/// The core keyboard mapping: the keysyms of each key code, by column (plain, Shift, …).
pub struct Keymap {
    min: Keycode,
    /// How many keysyms each key has.
    pub per: usize,
    syms: Vec<Keysym>,
}

impl Keymap {
    pub fn load(d: &Display) -> Result<Keymap> {
        let setup = d.conn.setup();
        let (min, max) = (setup.min_keycode, setup.max_keycode);
        let r = d.conn.get_keyboard_mapping(min, max - min + 1)?.reply()?;
        Ok(Keymap { min, per: usize::from(r.keysyms_per_keycode), syms: r.keysyms })
    }

    pub fn sym(&self, code: Keycode, column: usize) -> Keysym {
        if column >= self.per || code < self.min {
            return 0;
        }
        self.syms.get(usize::from(code - self.min) * self.per + column).copied().unwrap_or(0)
    }

    pub fn codes(&self) -> impl DoubleEndedIterator<Item = Keycode> + '_ {
        (0..self.syms.len() / self.per.max(1)).map(|i| self.min + i as u8)
    }

    /// The key and column (0 plain, 1 Shift) that type `ks`, lowest key code first.
    pub fn find(&self, ks: Keysym) -> Option<(Keycode, usize)> {
        let wanted = char_of(ks);
        let same = |s: Keysym| s == ks || (wanted.is_some() && char_of(s) == wanted);
        self.codes().find_map(|code| (0..self.per.min(2)).find(|&col| same(self.sym(code, col))).map(|col| (code, col)))
    }

    /// Key codes with no keysym at all, highest first: room for characters the layout lacks.
    pub fn spare(&self, n: usize) -> Vec<Keycode> {
        self.codes().rev().filter(|&code| (0..self.per).all(|col| self.sym(code, col) == 0)).take(n).collect()
    }

    pub fn set(&mut self, code: Keycode, syms: &[Keysym]) {
        let at = usize::from(code - self.min) * self.per;
        self.syms[at..at + self.per].copy_from_slice(syms);
    }

    /// Identifies the layout, leaving out the spare codes typing borrows.
    pub fn id(&self, names: &[u8], spare: &[Keycode]) -> u64 {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        names.hash(&mut h);
        for code in self.codes().filter(|c| !spare.contains(c)) {
            (0..self.per).for_each(|col| self.sym(code, col).hash(&mut h));
        }
        h.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
