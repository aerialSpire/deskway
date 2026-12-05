//! Streaming OSC recognition shared by replay and interactive PTY output.

use std::collections::VecDeque;

const MODE_LIMIT: usize = 64;

#[derive(Clone, Default, PartialEq)]
enum Escape {
    #[default]
    Ground,
    Esc,
    Intermediate,
    Csi,
    CsiPrivate,
    CsiOther,
    Osc,
    OscAfterEsc,
    String,
}

#[derive(Clone, Default)]
pub(super) struct Boundary {
    escape: Escape,
    utf8: u8,
    c1: bool,
    params: Vec<u32>,
    pub(super) modes: VecDeque<(u32, bool)>,
}

impl Boundary {
    pub(super) fn ground(&self) -> bool {
        self.utf8 == 0 && self.escape == Escape::Ground
    }

    pub(super) fn advance(&mut self, byte: u8) {
        if (0x80..=0xbf).contains(&byte) {
            if self.utf8 != 0 {
                self.utf8 -= 1;
                if self.c1 && byte < 0xa0 {
                    self.control(byte);
                }
            }
            return;
        }
        self.c1 = byte == 0xc2;
        self.utf8 = match byte {
            0xc2..=0xdf => 1,
            0xe0..=0xef => 2,
            0xf0..=0xf4 => 3,
            _ => 0,
        };
        if byte < 0x80 {
            self.control(byte);
        }
    }

    // Track the ground transitions of the VT parser. Strings include OSC, DCS, SOS, PM
    // and APC. ST can be ESC backslash or the UTF-8 encoding of the C1 control.
    fn control(&mut self, byte: u8) {
        use Escape::*;
        self.escape = match (&self.escape, byte) {
            (Osc, 0x1b) => OscAfterEsc,
            (OscAfterEsc, b'\\') => Ground,
            (_, 0x1b) => Esc,
            (_, 0x18 | 0x1a | 0x80..=0x8f | 0x91..=0x97 | 0x99 | 0x9a | 0x9c)
            | (Osc, 0x07) => Ground,
            (_, 0x9b) | (Esc | OscAfterEsc, b'[') => Csi,
            (_, 0x9d) | (Esc | OscAfterEsc, b']') => Osc,
            (_, 0x90 | 0x98 | 0x9e | 0x9f) | (Esc, b'P' | b'X' | b'^' | b'_') => String,
            (Esc, 0x20..=0x2f) => Intermediate,
            (Esc, b'c') => {
                self.modes.clear();
                Ground
            }
            (Csi, b'?') => {
                self.params.clear();
                self.params.push(0);
                CsiPrivate
            }
            (CsiPrivate, b'0'..=b'9') => {
                let param = self.params.last_mut().unwrap();
                *param = param.saturating_mul(10).saturating_add(u32::from(byte - b'0'));
                CsiPrivate
            }
            (CsiPrivate, b';') if self.params.len() < MODE_LIMIT => {
                self.params.push(0);
                CsiPrivate
            }
            (CsiPrivate, b'h' | b'l') => {
                // Keep the latest setting in order: different numbers can control the
                // same emulator state, such as the mouse reporting protocol.
                for &mode in &self.params {
                    self.modes.retain(|&(number, _)| number != mode);
                    if self.modes.len() == MODE_LIMIT {
                        self.modes.pop_front();
                    }
                    self.modes.push_back((mode, byte == b'h'));
                }
                Ground
            }
            (Csi | CsiPrivate, 0x20..=0x3f) => CsiOther,
            (Esc | OscAfterEsc | Intermediate, 0x30..=0x7e) | (Csi | CsiPrivate | CsiOther, 0x40..=0x7e) => Ground,
            _ => return,
        };
    }
}

pub(crate) const OSC_LIMIT: usize = 4096;

/// The same VT boundaries used for replay, with a bounded OSC payload.
/// Strict framing is used for Windows directory tracking. Presentation keeps its historical framing.
#[derive(Default)]
pub(crate) struct Scanner<const STRICT: bool> {
    parser: Boundary,
    osc: Vec<u8>,
    invalid: bool,
}

pub(super) enum Signal<'a> {
    Bell,
    Osc(&'a str),
}

impl<const STRICT: bool> Scanner<STRICT> {
    pub(crate) fn append(&mut self, bytes: &[u8], mut osc: impl FnMut(&str)) -> bool {
        let mut bell = false;
        self.scan(bytes, |signal| match signal {
            Signal::Bell => bell = true,
            Signal::Osc(text) => osc(text),
        });
        bell
    }

    pub(super) fn scan(&mut self, bytes: &[u8], mut signal: impl FnMut(Signal<'_>)) {
        use Escape::*;
        // Tracking allows the lead byte of a C1 terminator after a full payload.
        let capacity = OSC_LIMIT + usize::from(STRICT);
        for &byte in bytes {
            if self.parser.ground() && byte == 7 { signal(Signal::Bell); }
            let in_osc = self.parser.escape == Osc;
            let was_after_escape = self.parser.escape == OscAfterEsc;
            let c1 = self.parser.c1 && self.parser.utf8 == 1;
            let c1_end = c1 && byte == 0x9c;
            let started = (c1 && byte == 0x9d)
                || matches!(self.parser.escape, Esc | OscAfterEsc) && byte == b']';
            let terminated = (in_osc && (byte == 7 || c1_end))
                || (self.parser.escape == OscAfterEsc && byte == b'\\');
            self.parser.advance(byte);
            if terminated {
                if c1_end { self.osc.pop(); }
                if !self.invalid && self.osc.len() <= OSC_LIMIT {
                    if let Ok(text) = std::str::from_utf8(&self.osc) {
                        if !text.chars().any(char::is_control) { signal(Signal::Osc(text)); }
                    }
                }
            } else if started {
                self.osc.clear();
                self.invalid = false;
            } else if was_after_escape && (STRICT || self.osc.starts_with(b"7799;")) {
                self.invalid = true;
            } else if in_osc && self.parser.escape == Osc {
                if self.osc.len() == capacity || byte < 0x20 || byte == 0x7f {
                    self.invalid = true;
                } else if !self.invalid {
                    self.osc.push(byte);
                }
            }
        }
    }
}

pub(super) fn file_directory(uri: &str) -> Option<(&str, String)> {
    let (host, path) = uri.strip_prefix("file://")?.split_once('/')?;
    let mut decoded = vec![b'/'];
    let mut bytes = path.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let high = char::from(bytes.next()?).to_digit(16)?;
            let low = char::from(bytes.next()?).to_digit(16)?;
            decoded.push((high * 16 + low) as u8);
        } else {
            decoded.push(byte);
        }
    }
    let mut path = String::from_utf8(decoded).ok()?;
    if path.chars().any(char::is_control) { return None; }
    if matches!(path.as_bytes(), [b'/', drive, b':', ..] if drive.is_ascii_alphabetic()) {
        path.remove(0);
    }
    Some((host, path))
}

#[cfg(any(windows, test))]
pub(crate) fn drive_directory(path: &str) -> bool {
    matches!(path.as_bytes(), [drive, b':', b'\\' | b'/', ..] if drive.is_ascii_alphabetic())
        && !path.chars().any(char::is_control)
}

#[cfg(any(windows, test))]
pub(crate) fn reported_directory(osc: &str, computer: Option<&str>) -> Option<String> {
    let path = if let Some(path) = osc.strip_prefix("9;9;") {
        path.to_owned()
    } else {
        let uri = osc.strip_prefix("7;")?;
        if uri.contains(['?', '#', '\\']) || uri.chars().any(char::is_whitespace) { return None; }
        let (host, path) = file_directory(uri)?;
        if !host.is_empty() && !host.eq_ignore_ascii_case("localhost")
            && !computer.is_some_and(|computer| host.eq_ignore_ascii_case(computer))
        {
            return None;
        }
        path
    };
    drive_directory(&path).then_some(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directory_reports_are_bounded_and_local() {
        let long = format!("\x1b]9;9;C:/{}\x07", "a".repeat(OSC_LIMIT));
        for (bytes, expected) in [
            (b"\x1b]7;file://HOST/C:/a%20b\x07".as_slice(), Some("C:/a b")),
            (b"\x1b]7;file://localhost/C:/a\x1b\\", Some("C:/a")),
            (b"\x1b]7;file:///C:/a\xc2\x9c", Some("C:/a")),
            (b"\x1b]9;9;C:\\Work\x1b\\", Some(r"C:\Work")),
            (b"\x1b]9;9;D:/Work\x07", Some("D:/Work")),
            (b"\x1b]7;file://remote/C:/a\x07", None),
            (b"\x1b]7;file:///C:/a%FF\x07", None),
            (b"\x1b]7;file:///C:/a%0A\x07", None),
            (b"\x1b]7;file:///C:/a%z2\x07", None),
            (b"\x1b]7;file:///C:/a#fragment\x07", None),
            (b"\x1b]7;file:///C:/unescaped space\x07", None),
            (b"\x1b]9;9;C:relative\x07", None),
            (b"\x1b]9;9;\\\\server\\share\x07", None),
            (b"\x1b]9;9;\\\\?\\C:\\Device\x07", None),
            (b"\x1b]9;9;C:/a\x1b \\", None),
            (b"\x1b]9;9;C:/a\xff\x07", None),
            (long.as_bytes(), None),
        ] {
            for split in 0..=bytes.len() {
                let mut scanner = Scanner::<true>::default();
                let mut directory = None;
                for part in [&bytes[..split], &bytes[split..]] {
                    scanner.append(part, |osc| directory = reported_directory(osc, Some("host")));
                }
                assert_eq!(directory.as_deref(), expected, "{:?}", String::from_utf8_lossy(bytes));
            }
        }
    }
}
