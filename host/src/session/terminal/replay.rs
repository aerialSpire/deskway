//! Recent output, trimmed only at UTF-8 and terminal parser boundaries.

use std::collections::VecDeque;
use std::fmt::Write;
use std::io;

use flate2::{Compression, write::GzEncoder};
use wire::terminal::REPLAY_HISTORY as LIMIT;

use super::osc::{Boundary, Scanner, file_directory};

pub(super) fn gzip(parts: [&[u8]; 3]) -> io::Result<Vec<u8>> {
    use io::Write;
    let mut gzip = GzEncoder::new(Vec::new(), Compression::fast());
    for part in parts {
        gzip.write_all(part)?;
    }
    gzip.finish()
}

#[derive(Default)]
pub(super) struct History {
    pub(super) bytes: VecDeque<u8>,
    pub(super) dropped: bool,
    head: Boundary,
}

impl History {
    pub(super) fn parts<'a>(&'a self, prefix: &'a [u8]) -> [&'a [u8]; 3] {
        let (first, second) = self.bytes.as_slices();
        [prefix, first, second]
    }

    pub(super) fn mode_prefix(&self) -> Vec<u8> {
        let mut prefix = String::new();
        for &(mode, set) in &self.head.modes {
            let final_byte = if set { 'h' } else { 'l' };
            write!(prefix, "\x1b[?{mode}{final_byte}").unwrap();
        }
        prefix.into_bytes()
    }

    pub(super) fn append(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            if self.bytes.len() == LIMIT {
                self.head.advance(self.bytes.pop_front().unwrap());
                self.dropped = true;
            }
            while !self.head.ground() && !self.bytes.is_empty() {
                self.head.advance(self.bytes.pop_front().unwrap());
            }
            if self.head.ground() {
                self.bytes.push_back(byte);
            } else {
                // A sequence can be longer than the whole buffer.
                self.head.advance(byte);
            }
        }
    }
}


const TITLE_LIMIT: usize = 256;
/// Presentation scans only newly consumed PTY bytes, at the same parser boundaries as replay.
#[derive(Default)]
pub(super) struct Presentation {
    parser: Scanner<false>,
    pub title: Option<String>,
    pub cwd: Option<String>,
    pub last_output: Option<u64>,
    pub serial: u64,
    pub bell: bool,
}

impl Presentation {
    pub fn append(&mut self, bytes: &[u8], wall: u64) {
        self.last_output = Some(wall);
        self.serial = self.serial.wrapping_add(1);
        self.bell |= self.parser.append(bytes, |osc| {
            let Some((kind, text)) = osc.split_once(';') else { return };
            match kind {
                "0" | "2" => {
                    let end = text.floor_char_boundary(TITLE_LIMIT.min(text.len()));
                    self.title = (end > 0).then(|| text[..end].to_owned());
                }
                "7" if cfg!(not(windows)) => {
                    if let Some((_, path)) = file_directory(text) { self.cwd = Some(path); }
                }
                _ => {}
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presentation_scans_a_live_stream_across_output_boundaries() {
        let mut presentation = Presentation::default();
        for part in [b"\x1b]2;task".as_slice(), b" title\x1b", b"\\", b"\x1b]7;file:///Work/a%20b\x07"] {
            presentation.append(part, 10);
        }
        assert_eq!(presentation.title.as_deref(), Some("task title"));
        assert_eq!(presentation.cwd.as_deref(), cfg!(not(windows)).then_some("/Work/a b"));
        assert!(!presentation.bell);
        presentation.append(b"\x07", 11);
        assert!(presentation.bell);
        assert_eq!(presentation.last_output, Some(11));
        presentation.append(b"\x1b]2;invalid\x00title\x07", 12);
        assert_eq!(presentation.title.as_deref(), Some("task title"));

        for (report, cwd) in [
            ("7;file://remote name/C:relative", "C:relative"),
            ("7;file:///Work/a b#c", "/Work/a b#c"),
            ("7;file:///Work/old framing\x1b \\", "/Work/old framing"),
            ("7;file:///Work/%0A", "/Work/old framing"),
            (r"9;9;C:\Work", "/Work/old framing"),
        ].into_iter().filter(|_| cfg!(not(windows))) {
            presentation.append(format!("\x1b]{report}\x07").as_bytes(), 13);
            assert_eq!(presentation.cwd.as_deref(), Some(cwd), "{report}");
        }
    }

    #[test]
    fn overflow_keeps_whole_characters_and_sequences() {
        for prefix in [
            &b"x"[..], "é".as_bytes(), "😀".as_bytes(), b"\x1b[12;40H", b"\x1b(B",
            b"\x1b]2;title\x07", b"\x1b]2;title\x1b\\", b"\x1bP1$qtext\x1b\\",
            "\u{009b}31m".as_bytes(), "\u{009d}0;title\u{009c}".as_bytes(),
        ] {
            let mut replay = History::default();
            let tail = vec![b'x'; LIMIT + 1 - prefix.len()];
            for byte in prefix {
                replay.append(&[*byte]);
            }
            replay.append(&tail[..tail.len() - 1]);
            assert_eq!(replay.bytes.len(), LIMIT);
            assert!(!replay.dropped);
            replay.append(&tail[tail.len() - 1..]);
            assert!(replay.dropped, "{prefix:?}");
            assert!(replay.bytes.iter().copied().eq(tail), "{prefix:?}");
        }
    }

    #[test]
    fn a_string_longer_than_the_buffer_is_discarded_through_its_terminator() {
        let mut replay = History::default();
        replay.append(b"\x1b]2;");
        replay.append(&vec![b'x'; LIMIT * 2]);
        assert!(replay.dropped);
        assert!(replay.bytes.is_empty());
        replay.append(b"\x1b");
        replay.append(b"\\prompt");
        assert!(replay.bytes.iter().copied().eq(*b"prompt"));
    }

    #[test]
    fn replay_restores_private_modes_at_its_start() {
        for (discarded, retained, prefix) in [
            ("\x1b[?2004h", "", "\x1b[?2004h"),
            ("\x1b[?2004h\x1b[?2004l", "", "\x1b[?2004l"),
            ("old", "\x1b[?2004h", ""),
            ("\x1b[?1;1049;1002h\x1b[?25l", "\x1b[?1049l", "\x1b[?1h\x1b[?1049h\x1b[?1002h\x1b[?25l"),
            ("\x1b[?1003h\x1b[?1002h\x1b[?1003l", "", "\x1b[?1002h\x1b[?1003l"),
            ("\u{009b}?2004h\x1b[?25\x18\x1b]text[?1h\x07", "", "\x1b[?2004h"),
            ("\x1b[?2004h\x1bc", "", ""),
        ] {
            let mut replay = History::default();
            replay.append(discarded.as_bytes());
            replay.append(&vec![b'x'; LIMIT - retained.len()]);
            replay.append(retained.as_bytes());
            assert!(replay.dropped);
            assert_eq!(replay.mode_prefix(), prefix.as_bytes(), "{discarded:?}");
            assert!(replay.bytes.range(LIMIT - retained.len()..).copied().eq(retained.bytes()));
        }
    }
}
