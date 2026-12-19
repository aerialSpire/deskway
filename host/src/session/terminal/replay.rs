//! Recent output, trimmed only at UTF-8 and terminal parser boundaries.

use std::collections::VecDeque;
use std::io;

use flate2::{Compression, write::GzEncoder};
use wire::terminal::REPLAY_HISTORY as LIMIT;

use wire::types::TerminalNotice;

use super::osc::{Scanner, Signal};
use super::status_rules::{RuleEvent, StatusTracker};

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
    head: Scanner<false>,
    /// Bytes appended in all, so offsets into the output stay valid as old bytes go.
    total: u64,
}

impl History {
    pub(super) fn parts<'a>(&'a self, prefix: &'a [u8], offset: usize) -> [&'a [u8]; 3] {
        let (first, second) = self.bytes.as_slices();
        [prefix, &first[offset.min(first.len())..], &second[offset.saturating_sub(first.len())..]]
    }

    pub(super) fn start(&self, limit: usize) -> (Vec<u8>, usize) {
        let requested_offset = self.bytes.len().saturating_sub(limit);
        if requested_offset == 0 {
            return (self.head.prefix(), 0);
        }
        let mut boundary = self.head.clone();
        let mut offset = 0;
        let mut sequence_start = 0;
        let mut alternate_entry = 0;
        let mut alternate = boundary.alternate_screen();
        for &byte in &self.bytes {
            if sequence_start == offset && offset >= requested_offset { break; }
            boundary.advance(byte);
            offset += 1;
            if boundary.ground() {
                if !alternate && boundary.alternate_screen() { alternate_entry = sequence_start; }
                alternate = boundary.alternate_screen();
                sequence_start = offset;
            }
        }
        if alternate {
            // Replay the entry and initial paint. Offset zero also covers entries already evicted.
            offset = alternate_entry;
            boundary = self.head.clone();
            for &byte in self.bytes.iter().take(offset) { boundary.advance(byte); }
        }
        (boundary.prefix(), offset)
    }

    /// Where the next byte appended will be.
    pub(super) fn total(&self) -> u64 { self.total }

    /// At most `most` bytes kept from offset `from` on: (the bytes, where the next read starts,
    /// whether bytes before what is returned are gone).
    pub(super) fn since(&self, from: u64, most: usize) -> (Vec<u8>, u64, bool) {
        let start = self.total - self.bytes.len() as u64;
        let at = (from.clamp(start, self.total) - start) as usize;
        let end = (at + most).min(self.bytes.len());
        (self.bytes.range(at..end).copied().collect(), start + end as u64, from < start)
    }

    pub(super) fn append(&mut self, bytes: &[u8]) {
        self.total += bytes.len() as u64;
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
/// Presentation follows output as the attachment consumes it.
#[derive(Default)]
pub(super) struct Presentation {
    pub title: Option<String>,
    pub last_output: Option<u64>,
    pub serial: u64,
    pub bell: bool,
    pub notice: Option<TerminalNotice>,
}

impl Presentation {
    pub fn clear_alerts(&mut self) -> bool {
        if !self.bell && self.notice.is_none() { return false; }
        self.bell = false;
        self.notice = None;
        true
    }

    pub fn append(&mut self, signals: impl IntoIterator<Item = Signal<String>>, wall: u64,
        status: &mut StatusTracker, mut offer: impl FnMut(&str),
    ) {
        self.last_output = Some(wall);
        self.serial = self.serial.wrapping_add(1);
        for signal in signals {
            let event;
            match signal {
                Signal::Reset => {
                    status.reset();
                    self.title = None;
                    self.clear_alerts();
                    continue;
                }
                Signal::Bell => {
                    self.bell = true;
                    event = RuleEvent::Bell;
                }
                Signal::Osc(osc) => {
                    let Some((kind, text)) = osc.split_once(';') else { continue };
                    match kind {
                        "7501" => {
                            status.report(text);
                            continue;
                        }
                        "133" => {
                            status.end_program();
                            continue;
                        }
                        "0" | "2" => {
                            event = RuleEvent::Title;
                            let end = text.floor_char_boundary(TITLE_LIMIT.min(text.len()));
                            self.title = (end > 0).then(|| text[..end].to_owned());
                        }
                        "9" if !matches!(text.split(';').next(), Some("9" | "4")) => {
                            let Some(notice) = notice(text, wall) else { continue };
                            self.notice = Some(notice);
                            event = RuleEvent::Notice;
                        }
                        "777" => {
                            let Some((title, body)) = text.strip_prefix("notify;").and_then(|text| text.split_once(';')) else { continue };
                            let text = [title.trim(), body.trim()].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(": ");
                            let Some(notice) = notice(&text, wall) else { continue };
                            self.notice = Some(notice);
                            event = RuleEvent::Notice;
                        }
                        "7799" => {
                            offer(&osc);
                            continue;
                        }
                        _ => continue,
                    }
                }
            }
            status.observe(self, event);
        }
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
    use super::super::osc::OutputScanner;

    fn present(scanner: &mut OutputScanner, presentation: &mut Presentation, bytes: &[u8], wall: u64, offer: impl FnMut(&str)) {
        let output = scanner.scan(bytes, &mut String::new());
        presentation.append(output.signals.into_iter().map(|(_, signal)| signal), wall, &mut StatusTracker::default(), offer);
    }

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
                let mut scanner = OutputScanner::default();
                present(&mut scanner, &mut presentation, &input[..split], 42, |_| {});
                present(&mut scanner, &mut presentation, &input[split..], 42, |_| {});
                assert_eq!(presentation.notice.as_ref().map(|notice| (notice.text.as_str(), notice.at)), expected.map(|text| (text, 42)));
                assert!(!presentation.bell);
                present(&mut scanner, &mut presentation, b"\x07", 43, |_| {});
                assert!(presentation.bell && presentation.clear_alerts());
                assert!(presentation.notice.is_none() && !presentation.bell);
            }
        }
    }

    #[test]
    fn program_reports_survive_every_split_and_override_titles_until_cleared() {
        use wire::types::{ProgressReason, ProgressState};
        let input = concat!("\x1b]7501;?\x1b\\", "\x1b]7501;state=blocked:app=codex:kind=permission\x1b\\",
            "\x1b]2;\u{280b} task\x07").as_bytes();
        for split in 0..=input.len() {
            let mut scanner = OutputScanner::default();
            let mut presentation = Presentation::default();
            let mut status = StatusTracker::new(super::super::status_loader::load(None).into());
            status.update_programs(&["codex".into()], &presentation);
            let mut replies = String::new();
            let mut feed = |bytes: &[u8]| {
                let output = scanner.scan(bytes, &mut replies);
                presentation.append(output.signals.into_iter().map(|(_, s)| s), 1, &mut status, |_| {});
                status.progress().map(|p| (p.state, p.reason, p.unread))
            };
            feed(&input[..split]);
            assert_eq!(feed(&input[split..]), Some((ProgressState::Waiting, Some(ProgressReason::Permission), false)));
            assert_eq!(feed(b"\x1b]7501;state=idle\x07\x1b]2;[ ! ] Action Required\x07"), None);
            assert_eq!(feed(b"\x1b]7501;state=clear\x07\x1b]2;[ . ] Action Required\x07"),
                Some((ProgressState::Waiting, None, false)));
            assert_eq!(feed(b"\x1b]7501;state=error\x07\x1b]133;A\x07"),
                Some((ProgressState::Done, Some(ProgressReason::Error), true)));
            assert_eq!(feed(b"\x1bc"), None);
            assert_eq!(replies, "\x1b]7501;?\x1b\\");
        }
    }

    #[test]
    fn private_file_offer_can_span_output_chunks() {
        let token = [22; 16];
        let path = if cfg!(windows) { "C:/fixture.txt" } else { "/fixture.txt" };
        let sequence = crate::terminal_send::encode(&wire::crypto::hex(&token), vec![path.into()]).unwrap();
        let mut presentation = Presentation::default();
        let mut scanner = OutputScanner::default();
        let mut offers = crate::terminal_send::PendingOffers::new(token);
        for byte in sequence.bytes() {
            present(&mut scanner, &mut presentation, &[byte], 1, |raw| offers.observe(raw));
        }
        assert_eq!(offers.pop(), Some(vec![path.into()]));
        let bad = sequence.replacen("send;", "send;\x1bX", 1);
        present(&mut scanner, &mut presentation, bad.as_bytes(), 2, |raw| offers.observe(raw));
        assert!(offers.pop().is_none());
    }

    #[test]
    fn presentation_scans_a_live_stream_across_output_boundaries() {
        let mut presentation = Presentation::default();
        let mut scanner = OutputScanner::default();
        for part in [b"\x1b]2;task".as_slice(), b" title\x1b", b"\\"] {
            present(&mut scanner, &mut presentation, part, 10, |_| {});
        }
        assert_eq!(presentation.title.as_deref(), Some("task title"));
        assert!(!presentation.bell);
        present(&mut scanner, &mut presentation, b"\x07", 11, |_| {});
        assert!(presentation.bell);
        assert_eq!(presentation.last_output, Some(11));
        present(&mut scanner, &mut presentation, b"\x1b]2;invalid\x00title\x07", 12, |_| {});
        assert_eq!(presentation.title.as_deref(), Some("task title"));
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
    fn limited_replay_starts_at_a_whole_sequence_and_restores_state() {
        for (sequence, sgr) in [("中", ""), ("\x1b[31m", "\x1b[0;31m"), ("\x1b]2;title\x07", "")] {
            let history = format!("earlier\x1b[?2004h{sequence}latest");
            let mut replay = History::default();
            replay.append(history.as_bytes());
            let (prefix, offset) = replay.start(b"latest".len() + 1);
            assert_eq!(replay.parts(&prefix, offset).concat(), format!("\x1b[?2004h{sgr}latest").as_bytes());
            assert_eq!(replay.bytes.len(), history.len());
        }
    }

    #[test]
    fn replay_prefix_restores_rendition_and_palette_after_a_cut_or_eviction() {
        for (discarded, prefix) in [
            ("\x1b[1;2;3;4:3;5;7;8;9;53;31;104m", "\x1b[0;1;2;3;5;7;8;9;53;4:3;31;104m"),
            ("\x1b[1;3;4;7;38;2;240;0;7;48:5:27;58:2::16:32:48m\x1b[22;23;27;39m",
                "\x1b[0;4:1;48;5;27;58;2;16;32;48m"),
            ("\x1b[1;31m\x1b[m\x1b[2m\x1b[0m", ""),
            ("\x1b[1;4;31;47;58;5;120m\x1b[22;24;39;49;59m", ""),
            ("\x1b]4;1;#abcdef;2;rgb:1/2/f\x1b\\\x1b]10;#112233;#444444;#778899\x07",
                "\x1b]4;1;#abcdef;2;#1122ff\x07\x1b]10;#112233\x07\x1b]11;#444444\x07\x1b]12;#778899\x07"),
            ("\x1b]4;1;#abcdef;2;#2200ff\x07\x1b]104;1\x07\x1b]10;#112233;#444444;#778899\x07\x1b]111\x07\x1b]112;\x1b\\",
                "\x1b]4;2;#2200ff\x07\x1b]10;#112233\x07"),
            ("\x1b]4;1;#abcdef\x07\x1b]104\x07\x1b]10;#112233\x07\x1b]110\x07", ""),
            ("\x1b[1;32m\x1b]4;3;#abcdef\x07\x1b]12;#112233\x07\x1bc", ""),
        ] {
            let mut replay = History::default();
            replay.append(discarded.as_bytes());
            replay.append(b"paint");
            assert_eq!(replay.start(5), (prefix.as_bytes().to_vec(), discarded.len()), "{discarded:?}");
            replay.append(&vec![b'x'; LIMIT - 5]);
            assert_eq!(replay.start(LIMIT), (prefix.as_bytes().to_vec(), 0), "{discarded:?}");
        }
    }

    #[test]
    fn replay_from_every_cut_has_the_same_state_as_the_full_stream() {
        let stream = b"first\x1b[31mred\x1b]4;1;#112233\x07palette\x1b[4:3;48:2::10:20:30mstyle\x1b]11;#010203\x1b\\color\x1b[0mplain\x1b]104\x07reset";
        let mut replay = History::default();
        replay.append(stream);
        for cut in 0..=stream.len() {
            let (prefix, offset) = replay.start(stream.len() - cut);
            let mut restored = Scanner::<false>::default();
            restored.scan(&prefix, |_| {});
            let mut full = Scanner::<false>::default();
            full.scan(&stream[..offset], |_| {});
            assert_eq!(restored.prefix(), full.prefix(), "cut {cut}, offset {offset}");
            for &byte in &stream[offset..] {
                full.advance(byte);
                restored.advance(byte);
                assert_eq!(restored.prefix(), full.prefix(), "cut {cut}, offset {offset}");
            }
        }
    }

    #[test]
    fn notification_titles_do_not_hide_a_programs_wait_or_confirm_ambiguous_output() {
        use wire::types::{ProgressReason, ProgressState};
        let mut scanner = OutputScanner::default();
        let mut presentation = Presentation::default();
        let mut status = StatusTracker::new(super::super::status_loader::load(None).into());
        status.update_programs(&["codex".into()], &presentation);
        let mut feed = |bytes: &[u8]| {
            let output = scanner.scan(bytes, &mut String::new());
            presentation.append(output.signals.into_iter().map(|(_, s)| s), 1, &mut status, |_| {});
            status.progress().map(|p| (p.state, p.reason))
        };
        assert_eq!(feed(b"\x1b]777;notify;Codex;Agent turn complete\x07"), None);
        assert_eq!(feed(b"\x1b]777;notify;Codex;Question: choose\x07"),
            Some((ProgressState::Waiting, Some(ProgressReason::Question))));
        let working = "\x1b]2;\u{280b} task\x07".as_bytes();
        feed(working);
        assert_eq!(feed(b"\x1b]777;notify;Codex;Agent turn complete\x07"), Some((ProgressState::Done, None)));
        assert_eq!(feed(b"\x07"), Some((ProgressState::Done, None)));
        feed(working);
        assert_eq!(feed(b"\x1b]777;notify;Codex;Approval requested: test\x07"),
            Some((ProgressState::Waiting, Some(ProgressReason::Permission))));
    }

    #[test]
    fn the_full_terminal_state_prefix_fits_the_replay_budget() {
        use std::fmt::Write;
        let mut settings = String::from("\x1b]4");
        for index in 0..=255 { write!(settings, ";{index};#012345").unwrap(); }
        settings.push_str("\x07\x1b]10;#123456;#234567;#345678\x07");
        for mode in u32::MAX - 63..=u32::MAX { write!(settings, "\x1b[?{mode}h").unwrap(); }
        settings.push_str("\x1b[1;2;3;4:5;5;7;8;9;53;38;2;255;255;255;48;2;255;255;255;58;2;255;255;255m");
        let mut replay = History::default();
        replay.append(settings.as_bytes());
        replay.append(&vec![b'x'; LIMIT]);
        let (prefix, offset) = replay.start(LIMIT);
        assert_eq!(offset, 0);
        assert!(prefix.len() > 1024);
        assert!(prefix.len() + LIMIT <= wire::terminal::REPLAY_MAX);
    }

    #[test]
    fn limited_replay_preserves_the_alternate_screen_paint() {
        const BUDGET: usize = 80 * 1024;
        let normal = b"earlier\x1b[?2004h\x1b[?47hprevious paint\x1b[?1047l";
        let paint = b"\x1b[?1;1049h\x1b[1;1Hinitial paint";
        let updates = b"\x1b[2;1Hworking".repeat(BUDGET / b"\x1b[2;1Hworking".len() + 1);
        let mut replay = History::default();
        replay.append(normal);
        replay.append(paint);
        replay.append(&updates);
        let (prefix, offset) = replay.start(BUDGET);
        assert_eq!(offset, normal.len());
        assert_eq!(replay.parts(&prefix, offset).concat(),
            [b"\x1b[?2004h\x1b[?47h\x1b[?1047l".as_slice(), paint, &updates].concat());

        replay.append(&vec![b'x'; LIMIT - updates.len()]);
        assert_eq!(replay.start(BUDGET).1, 0);

        replay.append(b"\x1b[?1049l");
        replay.append(&vec![b'y'; BUDGET]);
        let (_, offset) = replay.start(BUDGET);
        assert_eq!(replay.bytes.len() - offset, BUDGET);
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
