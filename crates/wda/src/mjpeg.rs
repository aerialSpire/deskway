//! WebDriverAgent's MJPEG screen stream (`multipart/x-mixed-replace`, port 9100 by default).
//!
//! The parser takes bytes as they arrive and returns whole JPEG frames. It accepts the boundary
//! as WDA writes it (`boundary=--BoundaryString`, parts delimited by `--BoundaryString`) and as
//! RFC 2046 writes it (delimiter `--` + boundary), finds it on its own when the header is
//! missing, and reads parts with or without `Content-Length`.

use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::error::{Error, Result};
use crate::frame::Latest;

/// WDA's own default port for the stream.
pub const DEFAULT_PORT: u16 = 9100;

/// A frame larger than this is not a screen picture; the stream is refused.
const MAX_FRAME: usize = 32 << 20;
/// Part headers longer than this are not headers.
const MAX_HEADERS: usize = 8 << 10;

/// The stream settings WDA keeps per session (`POST /session/:id/appium/settings`).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct MjpegSettings {
    /// Frames per second, 1 to 60 (`mjpegServerFramerate`).
    pub framerate: Option<u32>,
    /// JPEG quality, 1 to 100 (`mjpegServerScreenshotQuality`).
    pub quality: Option<u8>,
    /// Size of the frames in percent of the screen, 1 to 100 (`mjpegScalingFactor`).
    pub scaling_percent: Option<u8>,
}

impl MjpegSettings {
    pub(crate) fn body(&self) -> Value {
        let mut s = Map::new();
        if let Some(v) = self.framerate {
            s.insert("mjpegServerFramerate".into(), json!(v.clamp(1, 60)));
        }
        if let Some(v) = self.quality {
            s.insert("mjpegServerScreenshotQuality".into(), json!(v.clamp(1, 100)));
        }
        if let Some(v) = self.scaling_percent {
            s.insert("mjpegScalingFactor".into(), json!(v.clamp(1, 100)));
        }
        json!({ "settings": s })
    }
}

#[derive(Debug)]
enum State {
    /// Looking for a delimiter line.
    Delimiter,
    /// Reading part headers up to the blank line.
    Headers { length: Option<usize> },
    /// Reading a part body, of known length or up to the next delimiter.
    Body { length: Option<usize> },
}

#[derive(Debug)]
pub struct MjpegParser {
    /// The boundary parameter; `None` until it is known.
    boundary: Option<Vec<u8>>,
    buf: Vec<u8>,
    state: State,
    /// How far an unsized body has been searched for a delimiter.
    searched: usize,
}

impl MjpegParser {
    /// A parser for a response with this `Content-Type`.
    pub fn new(content_type: Option<&str>) -> Self {
        let boundary = content_type.and_then(boundary_of).map(|b| b.into_bytes());
        Self { boundary, buf: Vec::new(), state: State::Delimiter, searched: 0 }
    }

    /// Adds received bytes and returns the JPEG frames they complete, oldest first.
    pub fn push(&mut self, data: &[u8]) -> Result<Vec<Vec<u8>>> {
        self.buf.extend_from_slice(data);
        let mut frames = Vec::new();
        while let Some(frame) = self.step()? {
            if let Some(frame) = frame {
                frames.push(frame);
            }
        }
        Ok(frames)
    }

    /// Advances one state. `None` means more bytes are needed; `Some(None)` a step that
    /// produced no frame.
    fn step(&mut self) -> Result<Option<Option<Vec<u8>>>> {
        match self.state {
            State::Delimiter => {
                let Some((line, used)) = next_line(&self.buf) else {
                    if self.buf.len() > MAX_FRAME {
                        return Err(Error::Protocol("no MJPEG boundary found".into()));
                    }
                    return Ok(None);
                };
                let mut found = self.is_delimiter(line);
                if !found && self.boundary.is_none() && line.len() > 2 && line.starts_with(b"--") {
                    // No boundary was announced: the first delimiter-looking line names it.
                    self.boundary = Some(line.to_vec());
                    found = true;
                }
                if found {
                    self.state = State::Headers { length: None };
                }
                self.buf.drain(..used);
                Ok(Some(None))
            }
            State::Headers { length } => {
                let Some((line, used)) = next_line(&self.buf) else {
                    if self.buf.len() > MAX_HEADERS {
                        return Err(Error::Protocol("MJPEG part headers too long".into()));
                    }
                    return Ok(None);
                };
                if line.is_empty() {
                    self.state = State::Body { length };
                    self.searched = 0;
                } else if let Some(n) = content_length(line)? {
                    self.state = State::Headers { length: Some(n) };
                }
                self.buf.drain(..used);
                Ok(Some(None))
            }
            State::Body { length: Some(n) } => {
                if self.buf.len() < n {
                    return Ok(None);
                }
                let body: Vec<u8> = self.buf.drain(..n).collect();
                self.state = State::Delimiter;
                Ok(Some(jpeg(body)))
            }
            State::Body { length: None } => {
                let Some(end) = self.find_delimiter() else {
                    if self.buf.len() > MAX_FRAME {
                        return Err(Error::Protocol("MJPEG frame without an end".into()));
                    }
                    // A delimiter may start in the last few bytes; search them again next time.
                    self.searched = self.buf.len().saturating_sub(self.delimiter_len() + 2);
                    return Ok(None);
                };
                let mut body: Vec<u8> = self.buf.drain(..end).collect();
                while matches!(body.last(), Some(b'\r' | b'\n')) {
                    body.pop();
                }
                self.state = State::Delimiter;
                Ok(Some(jpeg(body)))
            }
        }
    }

    /// Whether `line` delimits parts (or closes the last one).
    fn is_delimiter(&self, line: &[u8]) -> bool {
        let Some(b) = self.boundary.as_deref() else { return false };
        let line = line.strip_suffix(b"--").filter(|l| l.ends_with(b)).unwrap_or(line);
        line.strip_prefix(b"--") == Some(b) || (b.starts_with(b"--") && line == b)
    }

    /// The longest form of the delimiter.
    fn delimiter_len(&self) -> usize {
        self.boundary.as_ref().map_or(0, |b| b.len() + 2)
    }

    /// Where the line break before the next delimiter starts, in an unsized body.
    fn find_delimiter(&self) -> Option<usize> {
        let b = self.boundary.as_deref()?;
        let mut i = self.searched;
        while let Some(pos) = self.buf[i..].iter().position(|&c| c == b'\n') {
            let at = i + pos;
            let rest = &self.buf[at + 1..];
            if starts_with_delimiter(rest, b) {
                return Some(at);
            }
            i = at + 1;
        }
        None
    }
}

/// Whether `data` starts with a delimiter for boundary `b`: `--` + `b` as RFC 2046 has it, or
/// `b` alone when it already starts with `--`, as WDA writes it.
fn starts_with_delimiter(data: &[u8], b: &[u8]) -> bool {
    data.strip_prefix(b"--").is_some_and(|r| r.starts_with(b)) || (b.starts_with(b"--") && data.starts_with(b))
}

/// A part's body if it is a JPEG picture; other parts are skipped.
fn jpeg(body: Vec<u8>) -> Option<Vec<u8>> {
    body.starts_with(&[0xFF, 0xD8]).then_some(body)
}

/// The value of a `Content-Length` header line, `None` for other headers.
fn content_length(line: &[u8]) -> Result<Option<usize>> {
    let header = String::from_utf8_lossy(line);
    let Some((name, value)) = header.split_once(':') else { return Ok(None) };
    if !name.trim().eq_ignore_ascii_case("content-length") {
        return Ok(None);
    }
    let n = value.trim().parse::<usize>().map_err(|_| Error::Protocol(format!("bad Content-Length: {value}")))?;
    if n > MAX_FRAME {
        return Err(Error::Protocol(format!("MJPEG frame of {n} bytes")));
    }
    Ok(Some(n))
}

/// The first line of `buf` without its line break, and the bytes it uses with the break.
fn next_line(buf: &[u8]) -> Option<(&[u8], usize)> {
    let end = buf.iter().position(|&c| c == b'\n')?;
    let line = &buf[..end];
    Some((line.strip_suffix(b"\r").unwrap_or(line), end + 1))
}

/// The `boundary` parameter of a `Content-Type`, unquoted.
fn boundary_of(content_type: &str) -> Option<String> {
    content_type.split(';').skip(1).find_map(|p| {
        let (k, v) = p.split_once('=')?;
        k.trim().eq_ignore_ascii_case("boundary").then(|| v.trim().trim_matches('"').to_string())
    }).filter(|b| !b.is_empty())
}

/// How long the stream may be silent. WDA sends frames even when nothing changes, and backs
/// off to at most 10 s between attempts while it cannot take screenshots.
const SILENCE: Duration = Duration::from_secs(30);

/// A connected MJPEG stream read on its own thread. Only the newest frame is kept, so a slow
/// reader skips frames instead of falling behind.
pub struct MjpegStream {
    latest: Arc<Latest<Vec<u8>>>,
    stop: Arc<AtomicBool>,
}

impl MjpegStream {
    /// Connects to a loopback stream such as `http://127.0.0.1:9100`.
    pub fn open(url: &str) -> Result<Self> {
        let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).timeout_read(SILENCE).build();
        let response = agent.get(url).call().map_err(|e| Error::Transport(e.to_string()))?;
        let mut parser = MjpegParser::new(response.header("content-type"));
        let mut reader = response.into_reader();
        let latest = Arc::new(Latest::default());
        let stop = Arc::new(AtomicBool::new(false));
        let (l, s) = (latest.clone(), stop.clone());
        thread::spawn(move || {
            let mut chunk = vec![0u8; 64 << 10];
            let reason = loop {
                if s.load(Ordering::Relaxed) {
                    return;
                }
                let n = match reader.read(&mut chunk) {
                    Ok(0) => break "the MJPEG stream ended".to_string(),
                    Ok(n) => n,
                    Err(e) => break format!("the MJPEG stream broke: {e}"),
                };
                match parser.push(&chunk[..n]) {
                    Ok(frames) => {
                        if let Some(frame) = frames.into_iter().last() {
                            l.put(frame);
                        }
                    }
                    Err(e) => break e.to_string(),
                }
            };
            l.end(reason);
        });
        Ok(Self { latest, stop })
    }

    /// The newest frame not returned before, waiting up to `timeout`; `None` if none came.
    pub fn next_frame(&self, timeout: Duration) -> Result<Option<Vec<u8>>> {
        self.latest.take(timeout)
    }
}

impl Drop for MjpegStream {
    fn drop(&mut self) {
        // The reader thread sees this after its current read, at the latest after `SILENCE`.
        self.stop.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &[u8] = &[0xFF, 0xD8, 1, 2, 3, 0xFF, 0xD9];
    const B: &[u8] = &[0xFF, 0xD8, b'\n', b'-', b'-', 9, 0xFF, 0xD9];

    fn part(delim: &str, body: &[u8], length: bool) -> Vec<u8> {
        let mut p = format!("{delim}\r\nContent-type: image/jpeg\r\n").into_bytes();
        if length {
            p.extend(format!("Content-Length: {}\r\n", body.len()).bytes());
        }
        p.extend(b"\r\n");
        p.extend(body);
        p.extend(b"\r\n\r\n");
        p
    }

    /// Feeds `stream` in pieces of `size` bytes and collects the frames.
    fn feed(parser: &mut MjpegParser, stream: &[u8], size: usize) -> Vec<Vec<u8>> {
        stream.chunks(size).flat_map(|c| parser.push(c).unwrap()).collect()
    }

    #[test]
    fn frames_come_out_whatever_the_boundary_form_length_and_read_size() {
        let cases: &[(Option<&str>, &str, bool)] = &[
            // WDA: the boundary parameter already carries the dashes.
            (Some("multipart/x-mixed-replace; boundary=--BoundaryString"), "--BoundaryString", true),
            (Some("multipart/x-mixed-replace; boundary=--BoundaryString"), "--BoundaryString", false),
            // RFC 2046, quoted.
            (Some("multipart/x-mixed-replace;boundary=\"frame\""), "--frame", true),
            (Some("multipart/x-mixed-replace; boundary=frame"), "--frame", false),
            // No header: the first delimiter line names the boundary.
            (None, "--myboundary", true),
            (None, "--myboundary", false),
        ];
        for &(ct, delim, length) in cases {
            let mut stream = b"preamble\r\n".to_vec();
            for body in [A, B, A] {
                stream.extend(part(delim, body, length));
            }
            stream.extend(format!("{delim}\r\n").bytes());
            for size in [1, 2, 3, 7, 64, stream.len()] {
                let frames = feed(&mut MjpegParser::new(ct), &stream, size);
                assert_eq!(frames, [A, B, A], "{ct:?} {delim} length={length} size={size}");
            }
        }
    }

    #[test]
    fn a_bare_rfc_boundary_inside_a_body_does_not_end_it() {
        let body: &[u8] = &[0xFF, 0xD8, b'\n', b'f', b'r', b'a', b'm', b'e', 0xFF, 0xD9];
        let mut stream = part("--frame", body, false);
        stream.extend(b"--frame\r\n");
        assert_eq!(MjpegParser::new(Some("multipart/x-mixed-replace; boundary=frame")).push(&stream).unwrap(), [body]);
    }

    #[test]
    fn non_jpeg_parts_are_skipped_and_oversized_frames_refused() {
        let mut stream = b"--b\r\nContent-Type: text/plain\r\nContent-Length: 2\r\n\r\nhi\r\n".to_vec();
        stream.extend(part("--b", A, true));
        assert_eq!(MjpegParser::new(Some("multipart/x-mixed-replace; boundary=b")).push(&stream).unwrap(), [A]);

        let huge = format!("--b\r\nContent-Length: {}\r\n\r\n", MAX_FRAME + 1);
        assert!(MjpegParser::new(Some("multipart/x-mixed-replace; boundary=b")).push(huge.as_bytes()).is_err());
        assert!(MjpegParser::new(Some("x; boundary=b")).push(b"--b\r\nContent-Length: nope\r\n\r\n").is_err());
    }

    #[test]
    fn settings_are_clamped_into_wda_names() {
        let s = MjpegSettings { framerate: Some(120), quality: Some(0), scaling_percent: Some(50) };
        assert_eq!(s.body(), json!({"settings": {"mjpegServerFramerate": 60, "mjpegServerScreenshotQuality": 1, "mjpegScalingFactor": 50}}));
        assert_eq!(MjpegSettings::default().body(), json!({"settings": {}}));
    }
}
