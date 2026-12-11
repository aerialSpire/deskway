//! Streaming OSC recognition shared by replay and interactive PTY output.

use std::collections::{BTreeMap, VecDeque};
use std::fmt::Write;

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
struct Boundary {
    escape: Escape,
    utf8: u8,
    c1: bool,
    params: Vec<u32>,
    sgr: Vec<Parameter>,
    rendition: Rendition,
    modes: VecDeque<(u32, bool)>,
    alternate_screen: bool,
}

impl Boundary {
    fn ground(&self) -> bool {
        self.utf8 == 0 && self.escape == Escape::Ground
    }

    fn advance(&mut self, byte: u8) {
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
            (_, 0x9b) | (Esc | OscAfterEsc, b'[') => {
                self.sgr.clear();
                Csi
            }
            (_, 0x9d) | (Esc | OscAfterEsc, b']') => Osc,
            (_, 0x90 | 0x98 | 0x9e | 0x9f) | (Esc, b'P' | b'X' | b'^' | b'_') => String,
            (Esc, 0x20..=0x2f) => Intermediate,
            (Esc | OscAfterEsc, b'c') => {
                self.modes.clear();
                self.rendition = Rendition::default();
                self.alternate_screen = false;
                Ground
            }
            (Csi, b'?') if self.sgr.is_empty() => {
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
                    if matches!(mode, 47 | 1047 | 1049) {
                        self.alternate_screen = byte == b'h';
                    }
                    self.modes.retain(|&(number, _)| number != mode);
                    if self.modes.len() == MODE_LIMIT {
                        self.modes.pop_front();
                    }
                    self.modes.push_back((mode, byte == b'h'));
                }
                Ground
            }
            (Csi, b'0'..=b';') => {
                if self.sgr.is_empty() { self.sgr.push(Parameter::default()); }
                if byte == b';' {
                    if self.sgr.len() <= SGR_LIMIT { self.sgr.push(Parameter::default()); }
                } else if self.sgr.len() <= SGR_LIMIT {
                    self.sgr.last_mut().unwrap().push(byte);
                }
                Csi
            }
            (Csi, b'm') => {
                self.rendition.apply(&self.sgr[..self.sgr.len().min(SGR_LIMIT)]);
                Ground
            }
            (Csi | CsiPrivate, 0x20..=0x3f) => CsiOther,
            (Esc | OscAfterEsc | Intermediate, 0x30..=0x7e) | (Csi | CsiPrivate | CsiOther, 0x40..=0x7e) => Ground,
            _ => return,
        };
    }
}

// The emulator retains at most 32 CSI parameters. Only five subparameters of a
// single parameter can affect rendition.
const SGR_LIMIT: usize = 32;

#[derive(Clone, Default)]
struct Parameter {
    main: u32,
    sub: [u32; 5],
    count: usize,
}

impl Parameter {
    fn push(&mut self, byte: u8) {
        if byte == b':' {
            self.count = (self.count + 1).min(self.sub.len() + 1);
        } else if self.count <= self.sub.len() {
            let value = if self.count == 0 { &mut self.main } else { &mut self.sub[self.count - 1] };
            *value = value.saturating_mul(10).saturating_add(u32::from(byte - b'0'));
        }
    }

    fn sub(&self) -> &[u32] { &self.sub[..self.count.min(self.sub.len())] }
}

#[derive(Clone, Copy)]
enum Ink {
    Ansi(u8),
    Indexed(u8),
    Rgb(Rgb),
}

impl Ink {
    fn read(first: &Parameter, params: &mut std::slice::Iter<'_, Parameter>) -> Option<Self> {
        let mut parts = [0; 6];
        let mut skip = 0;
        let mut i = 0;
        let mut param = first;
        loop {
            parts[i + skip] = param.main;
            if !param.sub().is_empty() {
                for (sub, &value) in param.sub().iter().enumerate() {
                    if parts[1] == 5 { skip = 1; }
                    let Some(to) = parts.get_mut(i + sub + 1 + skip) else { break };
                    *to = value;
                }
                break;
            }
            if parts[1] == 5 && i + skip >= 2 || parts[1] == 2 && i + skip >= 5 { break; }
            if parts[1] != 0 { skip = 1; }
            i += 1;
            if i + skip >= parts.len() { break; }
            let Some(next) = params.next() else { break };
            param = next;
        }
        match parts[1] {
            5 => Some(Self::Indexed(parts[3] as u8)),
            2 => Some(Self::Rgb([parts[3] as u8, parts[4] as u8, parts[5] as u8])),
            _ => None,
        }
    }
}

#[derive(Clone, Default)]
struct Rendition {
    flags: u64,
    underline: u8,
    ink: [Option<Ink>; 3],
}

impl Rendition {
    fn apply(&mut self, params: &[Parameter]) {
        if params.is_empty() { *self = Self::default(); }
        let mut params = params.iter();
        while let Some(param) = params.next() {
            match param.main {
                0 => *self = Self::default(),
                flag @ (1 | 2 | 3 | 5 | 7 | 8 | 9 | 53) => self.flags |= 1 << flag,
                4 => self.underline = param.sub().first().copied().filter(|style| *style <= 5).unwrap_or(1) as u8,
                21 => self.underline = 2,
                22 => self.flags &= !((1 << 1) | (1 << 2)),
                23 => self.flags &= !(1 << 3),
                24 => self.underline = 0,
                25 => self.flags &= !(1 << 5),
                27 => self.flags &= !(1 << 7),
                28 => self.flags &= !(1 << 8),
                29 => self.flags &= !(1 << 9),
                30..=37 | 90..=97 => self.ink[0] = Some(Ink::Ansi(param.main as u8)),
                40..=47 | 100..=107 => self.ink[1] = Some(Ink::Ansi(param.main as u8)),
                38 | 48 | 58 => {
                    if let Some(ink) = Ink::read(param, &mut params) {
                        self.ink[((param.main - 38) / 10) as usize] = Some(ink);
                    }
                }
                39 | 49 | 59 => self.ink[((param.main - 39) / 10) as usize] = None,
                55 => self.flags &= !(1 << 53),
                _ => {}
            }
        }
    }

    fn prefix(&self, prefix: &mut String) {
        let start = prefix.len();
        prefix.push_str("\x1b[0");
        for flag in [1, 2, 3, 5, 7, 8, 9, 53] {
            if self.flags & (1 << flag) != 0 { write!(prefix, ";{flag}").unwrap(); }
        }
        if self.underline != 0 { write!(prefix, ";4:{}", self.underline).unwrap(); }
        for (code, ink) in [38, 48, 58].into_iter().zip(self.ink) {
            match ink {
                Some(Ink::Ansi(n)) => write!(prefix, ";{n}").unwrap(),
                Some(Ink::Indexed(n)) => write!(prefix, ";{code};5;{n}").unwrap(),
                Some(Ink::Rgb([r, g, b])) => write!(prefix, ";{code};2;{r};{g};{b}").unwrap(),
                None => {}
            }
        }
        if prefix.len() == start + 3 { prefix.truncate(start); } else { prefix.push('m'); }
    }
}

pub(crate) const OSC_LIMIT: usize = 4096;

/// The same VT boundaries used for replay, with a bounded OSC payload.
/// Strict framing is used for Windows directory tracking. Presentation keeps its historical framing.
#[derive(Clone, Default)]
pub(crate) struct Scanner<const STRICT: bool> {
    parser: Boundary,
    osc: Vec<u8>,
    invalid: bool,
    palette: Palette,
}

pub(crate) enum Signal<T> {
    Bell,
    Osc(T),
}

impl<const STRICT: bool> Scanner<STRICT> {
    #[cfg(any(windows, test))]
    pub(crate) fn scan(&mut self, bytes: &[u8], mut signal: impl FnMut(Signal<&str>)) {
        for &byte in bytes {
            self.step(byte, |event, _, _| signal(event));
        }
    }

    fn step(&mut self, byte: u8, mut signal: impl FnMut(Signal<&str>, &Palette, &str)) {
        use Escape::*;
        if self.parser.ground() && byte == 7 { signal(Signal::Bell, &self.palette, ""); }
        let in_osc = self.parser.escape == Osc;
        let was_after_escape = self.parser.escape == OscAfterEsc;
        let c1 = self.parser.c1 && self.parser.utf8 == 1;
        let started = (c1 && byte == 0x9d)
            || matches!(self.parser.escape, Esc | OscAfterEsc) && byte == b']';
        let terminator = match byte {
            7 if in_osc => "\x07",
            0x9c if in_osc && c1 => "\u{009c}",
            b'\\' if was_after_escape => "\x1b\\",
            _ => "",
        };
        if matches!(self.parser.escape, Esc | OscAfterEsc) && byte == b'c' { self.palette = Palette::default(); }
        self.parser.advance(byte);
        if !terminator.is_empty() {
            if terminator == "\u{009c}" { self.osc.pop(); }
            if !self.invalid && self.osc.len() <= OSC_LIMIT {
                if let Ok(text) = std::str::from_utf8(&self.osc) {
                    if !text.chars().any(char::is_control) {
                        self.palette.observe(text);
                        signal(Signal::Osc(text), &self.palette, terminator);
                    }
                }
            }
        } else if started {
            self.osc.clear();
            self.invalid = false;
        } else if was_after_escape && (STRICT || self.osc.starts_with(b"7799;") || Palette::command_bytes(&self.osc)) {
            self.invalid = true;
        } else if in_osc && self.parser.escape == Osc {
            let capacity = OSC_LIMIT + usize::from(STRICT || byte == 0xc2);
            if self.osc.len() >= capacity || byte < 0x20 || byte == 0x7f {
                self.invalid = true;
            } else if !self.invalid {
                self.osc.push(byte);
            }
        }
    }
}

impl Scanner<false> {
    pub(super) fn ground(&self) -> bool { self.parser.ground() }
    pub(super) fn alternate_screen(&self) -> bool { self.parser.alternate_screen }
    pub(super) fn advance(&mut self, byte: u8) { self.step(byte, |_, _, _| {}); }

    pub(super) fn prefix(&self) -> Vec<u8> {
        let mut prefix = String::new();
        for &(mode, set) in &self.parser.modes {
            let final_byte = if set { 'h' } else { 'l' };
            write!(prefix, "\x1b[?{mode}{final_byte}").unwrap();
        }
        self.palette.prefix(&mut prefix);
        self.parser.rendition.prefix(&mut prefix);
        prefix.into_bytes()
    }
}

type Rgb = [u8; 3];
const TERMINAL_SCREEN: Rgb = [0x0e, 0x11, 0x16];
const DARK_INK: Rgb = [0xff, 0xff, 0xff];
const DEFAULT_COLORS: [Rgb; 3] = [DARK_INK, TERMINAL_SCREEN, DARK_INK];

#[derive(Clone, Default)]
struct Palette {
    indexed: BTreeMap<u8, Rgb>,
    special: [Option<Rgb>; 3],
}

impl Palette {
    fn command_bytes(body: &[u8]) -> bool {
        [b"10;".as_slice(), b"11;", b"12;"].iter().any(|code| code.starts_with(body) || body.starts_with(code))
    }

    fn special_index(code: &str) -> Option<usize> {
        match code { "10" => Some(0), "11" => Some(1), "12" => Some(2), _ => None }
    }

    fn prefix(&self, prefix: &mut String) {
        if !self.indexed.is_empty() {
            prefix.push_str("\x1b]4");
            for (&index, &[r, g, b]) in &self.indexed {
                write!(prefix, ";{index};#{r:02x}{g:02x}{b:02x}").unwrap();
            }
            prefix.push('\x07');
        }
        for (code, color) in [10, 11, 12].into_iter().zip(self.special) {
            if let Some([r, g, b]) = color {
                write!(prefix, "\x1b]{code};#{r:02x}{g:02x}{b:02x}\x07").unwrap();
            }
        }
    }

    fn observe(&mut self, osc: &str) {
        let (code, body) = osc.split_once(';').unwrap_or((osc, ""));
        if let Some(index) = Self::special_index(code) {
            for (slot, value) in self.special[index..].iter_mut().zip(body.split(';')) {
                if let Some(color) = color(value) { *slot = Some(color); }
            }
            return;
        }
        match code {
            "4" => {
                let mut parts = body.split(';');
                while let (Some(index), Some(value)) = (parts.next(), parts.next()) {
                    if let (Some(index), Some(color)) = (palette_index(index), color(value)) {
                        self.indexed.insert(index, color);
                    }
                }
            }
            "104" if body.is_empty() => self.indexed.clear(),
            "104" => {
                for index in body.split(';').filter_map(palette_index) { self.indexed.remove(&index); }
            }
            "110" => self.special[0] = None,
            "111" => self.special[1] = None,
            "112" => self.special[2] = None,
            _ => {}
        }
    }
}

fn palette_index(text: &str) -> Option<u8> {
    (!text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit())).then(|| text.parse().ok()).flatten()
}

fn color(text: &str) -> Option<Rgb> {
    let mut channels = [0; 3];
    if let Some(hex) = text.strip_prefix('#') {
        if !matches!(hex.len(), 3 | 6 | 9 | 12) || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
        let width = hex.len() / 3;
        for (i, channel) in channels.iter_mut().enumerate() {
            let n = u16::from_str_radix(&hex[i * width..(i + 1) * width], 16).ok()?;
            *channel = if width == 1 { (n << 4) as u8 } else { (n >> ((width - 2) * 4)) as u8 };
        }
    } else {
        let (kind, body) = text.split_once(':')?;
        if !kind.eq_ignore_ascii_case("rgb") { return None; }
        let mut parts = body.split('/');
        let width = parts.clone().next()?.len();
        if !(1..=4).contains(&width) { return None; }
        let max = (1u32 << (4 * width)) - 1;
        for channel in &mut channels {
            let part = parts.next()?;
            if part.len() != width || !part.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
            let n = u32::from_str_radix(part, 16).ok()?;
            *channel = ((n * 255 + max / 2) / max) as u8;
        }
        if parts.next().is_some() { return None; }
    }
    Some(channels)
}

#[derive(Default)]
pub(super) struct OutputScanner {
    scanner: Scanner<false>,
    tail: Vec<u8>,
}

#[derive(Default)]
pub(super) struct ScannedOutput {
    pub(super) bytes: Vec<u8>,
    pub(super) signals: VecDeque<(usize, Signal<String>)>,
}

impl OutputScanner {
    pub(super) fn scan(&mut self, input: &[u8], replies: &mut String) -> ScannedOutput {
        let mut output = ScannedOutput::default();
        let held = self.tail.len();
        self.tail.extend_from_slice(input);
        let raw = &self.tail;
        let mut copied = 0;
        for (pos, &byte) in input.iter().enumerate() {
            let end = held + pos + 1;
            self.scanner.step(byte, |signal, palette, terminator| {
                match signal {
                    Signal::Bell => output.signals.push_back((output.bytes.len() + end - copied, Signal::Bell)),
                    Signal::Osc(osc) => {
                        let (code, body) = osc.split_once(';').unwrap_or((osc, ""));
                        if let Some(index) = Palette::special_index(code) {
                            let width = osc.len() + terminator.len() + 2;
                            if end - copied < width { return; }
                            let start = end - width;
                            let opening = &raw[start..start + 2];
                            if !matches!(opening, b"\x1b]" | b"\xc2\x9d") || &raw[start + 2..end - terminator.len()] != osc.as_bytes() { return; }
                            let fields = body.split(';');
                            let queries = fields.clone().take(3 - index).any(|value| value == "?");
                            if !queries { return; }
                            output.bytes.extend_from_slice(&raw[copied..start]);
                            let only_queries = fields.clone().enumerate().all(|(slot, value)| slot < 3 - index && value == "?");
                            if !only_queries { output.bytes.extend_from_slice(&raw[start..start + 2 + code.len()]); }
                            for (slot, value) in fields.enumerate() {
                                if slot < 3 - index && value == "?" {
                                    let [r, g, b] = palette.special[index + slot].unwrap_or(DEFAULT_COLORS[index + slot]);
                                    let code = 10 + index + slot;
                                    write!(replies, "\x1b]{code};rgb:{:04x}/{:04x}/{:04x}{terminator}",
                                        u16::from(r) * 257, u16::from(g) * 257, u16::from(b) * 257).unwrap();
                                    if !only_queries { output.bytes.push(b';'); }
                                } else if !only_queries {
                                    output.bytes.push(b';');
                                    output.bytes.extend_from_slice(value.as_bytes());
                                }
                            }
                            if !only_queries { output.bytes.extend_from_slice(terminator.as_bytes()); }
                            copied = end;
                        } else if matches!(code, "0" | "2" | "7" | "9" | "777" | "7799") {
                            output.signals.push_back((output.bytes.len() + end - copied, Signal::Osc(osc.to_owned())));
                        }
                    }
                }
            });
        }
        // Only an unfinished colour query or its introducer can still be removed.
        let parser = &self.scanner.parser;
        let osc = &self.scanner.osc;
        let candidate = !self.scanner.invalid && Palette::command_bytes(osc);
        let keep = match parser.escape {
            Escape::Osc if candidate => osc.len() + 2,
            Escape::OscAfterEsc if candidate => osc.len() + 3,
            Escape::Esc | Escape::OscAfterEsc => 1,
            _ if parser.utf8 == 1 && parser.c1 => 1,
            _ => 0,
        }.min(raw.len() - copied);
        let end = raw.len() - keep;
        output.bytes.extend_from_slice(&raw[copied..end]);
        self.tail.drain(..end);
        output
    }

    pub(super) fn finish(&mut self) -> Vec<u8> { std::mem::take(&mut self.tail) }
}

fn file_directory(uri: &str) -> Option<(&str, String)> {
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
    let path = String::from_utf8(decoded).ok()?;
    if path.chars().any(char::is_control) { return None; }
    Some((host, path))
}

pub(crate) fn drive_directory(path: &str) -> bool {
    matches!(path.as_bytes(), [drive, b':', b'\\' | b'/', ..] if drive.is_ascii_alphabetic())
        && !path.chars().any(char::is_control)
}

pub(crate) fn reported_directory(osc: &str, computer: Option<&str>) -> Option<String> {
    directory_report(osc, computer, cfg!(windows))
}

fn directory_report(osc: &str, computer: Option<&str>, windows: bool) -> Option<String> {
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
        if windows { path.strip_prefix('/')?.to_owned() } else { return Some(path); }
    };
    (windows && drive_directory(&path)).then_some(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_query_colors_match_the_emulator_theme() {
        let css = include_str!("../../../../web/static/design.css");
        for (token, [r, g, b]) in [("--terminal-screen", TERMINAL_SCREEN), ("--dark-ink", DARK_INK)] {
            let (name, value) = css.lines().filter_map(|line| line.trim().split_once(':'))
                .find(|(name, _)| *name == token).unwrap();
            assert_eq!(value.trim().to_ascii_lowercase(), format!("#{r:02x}{g:02x}{b:02x};"), "{name}");
        }
    }

    #[test]
    fn color_queries_are_answered_and_removed_at_every_split() {
        for (input, visible, reply) in [
            ("a\x1b]10;?\x07b", "ab", "\x1b]10;rgb:ffff/ffff/ffff\x07"),
            ("\x1b]11;?\x1b\\", "", "\x1b]11;rgb:0e0e/1111/1616\x1b\\"),
            ("\u{009d}12;?\u{009c}", "", "\x1b]12;rgb:ffff/ffff/ffff\u{009c}"),
            ("\x1b]10;?;?\x07\x1b]12;?\x07", "", "\x1b]10;rgb:ffff/ffff/ffff\x07\x1b]11;rgb:0e0e/1111/1616\x07\x1b]12;rgb:ffff/ffff/ffff\x07"),
            ("\x1b]10;#102030;?;rgb:f/8/0\x07\x1b]10;?;?;?\x1b\\", "\x1b]10;#102030;;rgb:f/8/0\x07",
                "\x1b]11;rgb:0e0e/1111/1616\x07\x1b]10;rgb:1010/2020/3030\x1b\\\x1b]11;rgb:0e0e/1111/1616\x1b\\\x1b]12;rgb:ffff/8888/0000\x1b\\"),
            ("\x1b]11;#123\x07\x1b]11;?\x07\x1b]111\x07\x1b]11;?\x07", "\x1b]11;#123\x07\x1b]111\x07",
                "\x1b]11;rgb:1010/2020/3030\x07\x1b]11;rgb:0e0e/1111/1616\x07"),
            ("é\x1b]4;1;?\x07\x1b[6n\x1b[c\x1b]2;11;?\x07\x1b]10;?\x18\x1b]11;?",
             "é\x1b]4;1;?\x07\x1b[6n\x1b[c\x1b]2;11;?\x07\x1b]10;?\x18\x1b]11;?", ""),
        ] {
            let raw = input.as_bytes();
            for split in 0..=raw.len() {
                let mut scanner = OutputScanner::default();
                let mut replies = String::new();
                let output = [scanner.scan(&raw[..split], &mut replies).bytes,
                    scanner.scan(&raw[split..], &mut replies).bytes, scanner.finish()].concat();
                assert_eq!(output, visible.as_bytes(), "{input:?}, split {split}");
                assert_eq!(replies, reply, "{input:?}, split {split}");
            }
        }
    }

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
                    scanner.scan(part, |signal| if let Signal::Osc(osc) = signal { directory = directory_report(osc, Some("host"), true); });
                }
                assert_eq!(directory.as_deref(), expected, "{:?}", String::from_utf8_lossy(bytes));
            }
        }
        for (osc, expected) in [
            ("7;file://host/Work/a%20b", Some("/Work/a b")),
            ("7;file://localhost/Work", Some("/Work")),
            ("7;file:///Work", Some("/Work")),
            ("7;file://ssh-server/Work", None),
            ("7;file://host/Work/%00", None),
            ("9;9;/Work", None),
        ] { assert_eq!(directory_report(osc, Some("host"), false).as_deref(), expected, "{osc}"); }
    }
}
