//! Recent output, trimmed only at UTF-8 and terminal parser boundaries.

use std::collections::VecDeque;
use std::fmt::Write;
use std::io;
use std::sync::Arc;

use flate2::{Compression, write::GzEncoder};
use wire::terminal::REPLAY_HISTORY as LIMIT;

use wire::types::{TerminalNotice, TerminalProgress};

use super::osc::{Boundary, Scanner, Signal, file_directory};
use super::status_rules::{Rules, Signals, Tracker};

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
    head: Boundary,
}

impl History {
    pub(super) fn parts<'a>(&'a self, prefix: &'a [u8], offset: usize) -> [&'a [u8]; 3] {
        let (first, second) = self.bytes.as_slices();
        [prefix, &first[offset.min(first.len())..], &second[offset.saturating_sub(first.len())..]]
    }

    pub(super) fn start(&self, limit: usize) -> (Vec<u8>, usize) {
        let requested_offset = self.bytes.len().saturating_sub(limit);
        if requested_offset == 0 {
            return (Self::mode_prefix(&self.head), 0);
        }
        let mut boundary = self.head.clone();
        let mut offset = 0;
        for &byte in &self.bytes {
            if offset >= requested_offset && boundary.ground() { break; }
            boundary.advance(byte);
            offset += 1;
        }
        (Self::mode_prefix(&boundary), offset)
    }

    fn mode_prefix(boundary: &Boundary) -> Vec<u8> {
        let mut prefix = String::new();
        for &(mode, set) in &boundary.modes {
            let final_byte = if set { 'h' } else { 'l' };
            write!(prefix, "\x1b[?{mode}{final_byte}").unwrap();
        }
        prefix.into_bytes()
    }

    pub(super) fn append(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            if self.bytes.len() == LIMIT {
                self.head.advance(self.bytes.pop_front().unwrap());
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
const NOTICE_LIMIT: usize = 512;
/// Presentation scans only newly consumed PTY bytes, at the same parser boundaries as replay.
#[derive(Default)]
pub(super) struct Presentation {
    parser: Scanner<false>,
    pub title: Option<String>,
    pub cwd: Option<String>,
    pub last_output: Option<u64>,
    pub serial: u64,
    pub bell: bool,
    pub notice: Option<TerminalNotice>,
    notice_serial: u64,
    rules: Arc<Rules>,
    tracker: Tracker,
    pub send_token: Option<crate::terminal_send::Token>,
    pub send_offers: VecDeque<Vec<String>>,
}

impl Presentation {
    pub fn with_rules(rules: Arc<Rules>) -> Self {
        Self { rules, ..Self::default() }
    }

    pub fn progress(&self) -> Option<TerminalProgress> {
        self.tracker.progress(&self.rules)
    }

    pub fn plugin_active(&self) -> bool { self.tracker.is_active() }

    pub fn update_programs(&mut self, programs: &[String]) -> bool {
        self.tracker.update_programs(&self.rules, programs, Signals {
            title: self.title.as_deref(), notice: self.notice.as_ref().map(|notice| (self.notice_serial, notice.text.as_str())), bell: self.bell,
        })
    }

    pub fn clear_alerts(&mut self) -> bool {
        if !self.bell && self.notice.is_none() { return false; }
        self.bell = false;
        self.notice = None;
        self.tracker.observe(&self.rules, Signals { title: self.title.as_deref(), notice: None, bell: false });
        true
    }

    pub fn append(&mut self, bytes: &[u8], wall: u64) {
        self.last_output = Some(wall);
        self.serial = self.serial.wrapping_add(1);
        self.parser.scan(bytes, |signal| {
            match signal {
                Signal::Bell => self.bell = true,
                Signal::Osc(osc) => {
                    let Some((kind, text)) = osc.split_once(';') else { return };
                    match kind {
                        "0" | "2" => {
                            let end = text.floor_char_boundary(TITLE_LIMIT.min(text.len()));
                            self.title = (end > 0).then(|| text[..end].to_owned());
                        }
                        "7" if cfg!(not(windows)) => {
                            if let Some((_, path)) = file_directory(text) { self.cwd = Some(path); }
                            return;
                        }
                        "9" if !matches!(text.split(';').next(), Some("9" | "4")) => {
                            if let Some(notice) = notice(text, wall) {
                                self.notice_serial = self.notice_serial.wrapping_add(1);
                                self.notice = Some(notice);
                            }
                        }
                        "777" => {
                            let Some((title, body)) = text.strip_prefix("notify;").and_then(|text| text.split_once(';')) else { return };
                            let text = [title.trim(), body.trim()].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(": ");
                            if let Some(notice) = notice(&text, wall) {
                                self.notice_serial = self.notice_serial.wrapping_add(1);
                                self.notice = Some(notice);
                            }
                        }
                        "7799" => {
                            if let Some(paths) = self.send_token.as_ref().and_then(|token| crate::terminal_send::decode(token, osc)) {
                                if self.send_offers.len() == crate::terminal_send::PENDING_OFFERS {
                                    self.send_offers.pop_front();
                                }
                                self.send_offers.push_back(paths);
                            }
                            return;
                        }
                        _ => return,
                    }
                }
            }
            self.tracker.observe(&self.rules, Signals {
                title: self.title.as_deref(), notice: self.notice.as_ref().map(|notice| (self.notice_serial, notice.text.as_str())), bell: self.bell,
            });
        });
    }
}

fn notice(text: &str, at: u64) -> Option<TerminalNotice> {
    let text = text.trim();
    let end = text.floor_char_boundary(NOTICE_LIMIT.min(text.len()));
    (end > 0).then(|| TerminalNotice { text: text[..end].to_owned(), at })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_sequences_and_bell_survive_every_output_split() {
        for (input, expected) in [
            ("\x1b]9;Ready\x07", Some("Ready")),
            ("\x1b]777;notify;Ready;Build finished\x1b\\", Some("Ready: Build finished")),
            ("\x1b]9;9;C:/Work\x07\x1b]9;4;1;20\x07", None),
            ("\x1b]777;other;Ready;Finished\x07", None),
        ] {
            let input = input.as_bytes();
            for split in 0..=input.len() {
                let mut presentation = Presentation::default();
                presentation.append(&input[..split], 42);
                presentation.append(&input[split..], 42);
                assert_eq!(presentation.notice.as_ref().map(|notice| (notice.text.as_str(), notice.at)), expected.map(|text| (text, 42)));
                assert!(!presentation.bell);
                presentation.append(b"\x07", 43);
                assert!(presentation.bell && presentation.clear_alerts());
                assert!(presentation.notice.is_none() && !presentation.bell);
            }
        }
    }

    #[test]
    fn private_file_offer_can_span_output_chunks() {
        let token = [22; 16];
        let path = if cfg!(windows) { "C:/fixture.txt" } else { "/fixture.txt" };
        let sequence = crate::terminal_send::encode(&wire::crypto::hex(&token), vec![path.into()]).unwrap();
        let mut presentation = Presentation { send_token: Some(token), ..Presentation::default() };
        for byte in sequence.bytes() {
            presentation.append(&[byte], 1);
        }
        assert_eq!(presentation.send_offers.pop_front(), Some(vec![path.into()]));
        let bad = sequence.replacen("send;", "send;\x1bX", 1);
        presentation.append(bad.as_bytes(), 2);
        assert!(presentation.send_offers.is_empty());
    }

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
            replay.append(&tail[tail.len() - 1..]);
            assert!(replay.bytes.iter().copied().eq(tail), "{prefix:?}");
        }
    }

    #[test]
    fn a_string_longer_than_the_buffer_is_discarded_through_its_terminator() {
        let mut replay = History::default();
        replay.append(b"\x1b]2;");
        replay.append(&vec![b'x'; LIMIT * 2]);
        assert!(replay.bytes.is_empty());
        replay.append(b"\x1b");
        replay.append(b"\\prompt");
        assert!(replay.bytes.iter().copied().eq(*b"prompt"));
    }

    #[test]
    fn limited_replay_starts_at_a_whole_sequence_and_restores_modes() {
        for sequence in ["中", "\x1b[31m", "\x1b]2;title\x07"] {
            let history = format!("earlier\x1b[?2004h{sequence}latest");
            let mut replay = History::default();
            replay.append(history.as_bytes());
            let (prefix, offset) = replay.start(b"latest".len() + 1);
            assert_eq!(replay.parts(&prefix, offset).concat(), b"\x1b[?2004hlatest");
            assert_eq!(replay.bytes.len(), history.len());
        }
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
            assert_eq!(replay.start(LIMIT).0, prefix.as_bytes(), "{discarded:?}");
            assert!(replay.bytes.range(LIMIT - retained.len()..).copied().eq(retained.bytes()));
        }
    }
}
