//! One Android device as a `Platform` (docs/devices.md, Android): its screen comes from a
//! scrcpy-server capture session, already H.264, so it bypasses the host's encoder; input goes
//! to the same session's control socket (`input`); stills come from `screencap`, which needs no
//! session. Who may act follows the host's one rule (`platform::obeyed`): the desk holder, and
//! AI sessions for input.
//!
//! The capture session starts for a viewer (`video_start`) or for input, and stops when neither
//! has needed it for `IDLE`, so a phone nobody uses encodes nothing.

use std::path::PathBuf;
use std::sync::mpsc::{RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use adb::scrcpy::{self, ControlMessage, CopyKey, DeviceMessage, Event, Options};
use adb::Device;

use super::input::Input;
use crate::display::DisplayInfo;
use crate::platform::{obeyed, take, Bytes, Call, Constraints, Forward, PlatformEvent};
use crate::video::{jpeg, Still, SNAPSHOT_QUALITY};

/// A capture session no viewer and no input used for this long stops.
const IDLE: Duration = Duration::from_secs(60);
/// How long input waits for a session that is starting to tell its size.
const START_WAIT: Duration = Duration::from_secs(8);
/// What scrcpy may spend; it takes no change of rate while it runs.
const BITRATE: u32 = 8_000_000;
/// How long the device gets to take input in before an AI client is told it is done.
const SETTLE: Duration = Duration::from_millis(250);

pub(super) struct Screen {
    device: Device,
    /// Where scrcpy-server is kept on this host (`scrcpy::SERVER`).
    cache: PathBuf,
    display: DisplayInfo,
    events: Sender<PlatformEvent>,
    state: Arc<(Mutex<State>, Condvar)>,
}

#[derive(Default)]
struct State {
    owner: Option<String>,
    ai: Vec<String>,
    input: Input,
    capture: Option<Arc<scrcpy::Session>>,
    /// The viewer's session and capture generation while it watches: frames are stamped with it.
    watching: Option<(String, u32)>,
    /// The longer side the viewer takes, for the next session.
    max_size: u16,
    last_used: Option<Instant>,
    /// The device's clipboard as it last sent it, and the last clipboard change it confirmed.
    clipboard: Option<String>,
    acked: u64,
}

impl Screen {
    pub fn new(device: Device, cache: PathBuf, display: DisplayInfo, events: Sender<PlatformEvent>) -> Screen {
        Screen { device, cache, display, events, state: Arc::default() }
    }

    /// The running capture session, started when there is none. None when it cannot start.
    fn capture(&self, state: &mut State) -> Option<Arc<scrcpy::Session>> {
        state.last_used = Some(Instant::now());
        if let Some(session) = &state.capture {
            return Some(session.clone());
        }
        let server = scrcpy::SERVER.fetch(&self.cache).map_err(|e| eprintln!("scrcpy-server unavailable: {e:#}")).ok()?;
        let options = Options { max_size: state.max_size, video_bit_rate: BITRATE, ..Options::default() };
        let session = Arc::new(scrcpy::Session::start(&self.device, &server, &options).map_err(|e| eprintln!("device capture did not start: {e:#}")).ok()?);
        state.capture = Some(session.clone());
        let (shared, events, pumped) = (self.state.clone(), self.events.clone(), session.clone());
        std::thread::Builder::new().name("android-capture".into()).spawn(move || pump(&pumped, &shared, &events)).ok()?;
        Some(session)
    }

    /// Sends input once the session knows its size, waiting a little for one that is starting.
    fn send_input(&self, make: impl FnOnce(&mut Input) -> Vec<ControlMessage>) {
        let (lock, ready) = &*self.state;
        let mut state = lock.lock().unwrap();
        let Some(session) = self.capture(&mut state) else { return };
        let deadline = Instant::now() + START_WAIT;
        while !state.input.ready() && Instant::now() < deadline {
            state = ready.wait_timeout(state, deadline.saturating_duration_since(Instant::now())).unwrap().0;
        }
        for message in make(&mut state.input) {
            let _ = session.send(&message);
        }
    }

    fn start_video(&self, session: String, generation: u32, view: Constraints) {
        let (lock, _) = &*self.state;
        let mut state = lock.lock().unwrap();
        let wanted = longer_side(view);
        if state.max_size != wanted {
            // A session encodes at the size it started with.
            state.capture = None;
            state.max_size = wanted;
        }
        state.watching = Some((session.clone(), generation));
        let stamp = |event| PlatformEvent::CaptureUpdate { session: session.clone(), generation, event: Box::new(event) };
        let _ = self.events.send(stamp(PlatformEvent::Capturing { list: vec![self.display.clone()], current: self.display.clone() }));
        match self.capture(&mut state) {
            // Its next size and key frame reach the viewer through the pump.
            Some(capture) if state.input.ready() => { let _ = capture.request_keyframe(); }
            Some(_) => {}
            None => { let _ = self.events.send(stamp(PlatformEvent::CaptureAvailable(false))); }
        }
    }

    /// Waits until `done` holds of the state, at most `START_WAIT`; whether it did.
    fn wait_for(&self, done: impl Fn(&State) -> bool) -> bool {
        let (lock, changed) = &*self.state;
        let deadline = Instant::now() + START_WAIT;
        let mut state = lock.lock().unwrap();
        while !done(&state) {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            state = changed.wait_timeout(state, left).unwrap().0;
        }
        true
    }

    /// Types text where the focus is; whether the device took it.
    pub fn type_text(&self, text: &str) -> bool {
        self.send_input(|i| i.text(text));
        self.state.0.lock().unwrap().input.ready()
    }

    /// Selects what the focused field holds, then types `text` over it.
    pub fn replace_text(&self, text: &str) -> bool {
        self.send_input(|i| [i.key("ControlLeft", true), i.key("KeyA", true), i.key("KeyA", false), i.key("ControlLeft", false)].concat());
        self.type_text(text)
    }

    /// The device's clipboard text; None when it holds no text or did not answer.
    pub fn clipboard(&self) -> Option<String> {
        self.state.0.lock().unwrap().clipboard = None;
        let asked = self.send_control(ControlMessage::GetClipboard(CopyKey::None));
        if !asked || !self.wait_for(|s| s.clipboard.is_some()) {
            return None;
        }
        self.state.0.lock().unwrap().clipboard.clone().filter(|t| !t.is_empty())
    }

    /// Sets the device's clipboard; whether it confirmed.
    pub fn set_clipboard(&self, text: &str) -> bool {
        let sequence = { let s = self.state.0.lock().unwrap(); s.acked + 1 };
        self.send_control(ControlMessage::SetClipboard { sequence, text: text.to_string(), paste: false })
            && self.wait_for(|s| s.acked >= sequence)
    }

    /// Sends one message on a running (or newly started) capture session.
    fn send_control(&self, message: ControlMessage) -> bool {
        let mut state = self.state.0.lock().unwrap();
        self.capture(&mut state).is_some_and(|session| session.send(&message).is_ok())
    }

    /// The screen's size as the device reports it.
    pub fn size(&self) -> (i32, i32) {
        (self.display.w, self.display.h)
    }

    /// A still of the screen at most `max` wide, as JPEG.
    fn snapshot(&self, id: String, max: u32) {
        let (device, events, display) = (self.device.clone(), self.events.clone(), self.display.id.clone());
        std::thread::spawn(move || {
            let event = match still(&device, max).as_ref().and_then(|s: &Still| Some((jpeg(s, SNAPSHOT_QUALITY)?, s.w, s.h))) {
                Some((jpeg, w, h)) => PlatformEvent::Snapshot { id, display, jpeg: Bytes(jpeg), w: w as u32, h: h as u32 },
                None => PlatformEvent::SnapshotFailed { id },
            };
            let _ = events.send(event);
        });
    }
}

/// The screen now, box-filtered to at most `max` wide.
pub(super) fn still(device: &Device, max: u32) -> Option<Still> {
    let f = device.frame().ok()?;
    let bgra: Vec<u8> = f.rgba.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0], 255]).collect();
    crate::video::bgra::still_of(&bgra, f.width, f.height, max as usize)
}

/// The longer side a session should encode for a viewer: what it shows, within what scrcpy and
/// browsers handle well.
fn longer_side(view: Constraints) -> u16 {
    let wanted = view.w.max(view.h).max(view.max_w.min(view.max_h.max(view.max_w)));
    (wanted.clamp(720, 1920) / 8 * 8) as u16
}

/// Carries one capture session's events until it ends or idles out.
fn pump(session: &scrcpy::Session, shared: &(Mutex<State>, Condvar), events: &Sender<PlatformEvent>) {
    let (lock, ready) = shared;
    let current = |state: &State| state.capture.as_ref().is_some_and(|c| std::ptr::eq(c.as_ref(), session));
    loop {
        let event = session.events().recv_timeout(Duration::from_secs(1));
        let mut state = lock.lock().unwrap();
        if !current(&state) {
            return;
        }
        let stamp = |state: &State, event: PlatformEvent| {
            if let Some((session, generation)) = &state.watching {
                let _ = events.send(PlatformEvent::CaptureUpdate { session: session.clone(), generation: *generation, event: Box::new(event) });
            }
        };
        match event {
            Ok(Event::Size { width, height }) => {
                for message in state.input.resized(width, height) {
                    let _ = session.send(&message);
                }
                ready.notify_all();
                stamp(&state, PlatformEvent::EncodedSize { w: width, h: height, max_bitrate: BITRATE });
                stamp(&state, PlatformEvent::CaptureAvailable(true));
            }
            Ok(Event::Video(unit)) => stamp(&state, PlatformEvent::Frame(Bytes(unit.data))),
            Ok(Event::Device(DeviceMessage::Clipboard(text))) => {
                state.clipboard = Some(text);
                ready.notify_all();
            }
            Ok(Event::Device(DeviceMessage::AckClipboard(sequence))) => {
                state.acked = sequence;
                ready.notify_all();
            }
            Ok(Event::Ended(_)) | Err(RecvTimeoutError::Disconnected) => {
                // It starts again for the next viewer or input.
                state.capture = None;
                state.input = Input::default();
                stamp(&state, PlatformEvent::CaptureAvailable(false));
                return;
            }
            Err(RecvTimeoutError::Timeout) => {}
        }
        let idle = state.watching.is_none() && state.last_used.is_none_or(|t| t.elapsed() > IDLE);
        if idle {
            state.capture = None;
            state.input = Input::default();
            return;
        }
    }
}

impl Forward for Screen {
    fn forward(&self, call: Call) {
        {
            let state = self.state.0.lock().unwrap();
            if obeyed(state.owner.as_deref(), &state.ai, &call).is_none() {
                return;
            }
        }
        match call {
            Call::DeskClaim { session } => {
                let mut state = self.state.0.lock().unwrap();
                take(&mut state.owner, session);
            }
            Call::AiSessions { sessions } => self.state.0.lock().unwrap().ai = sessions,
            Call::VideoStart { session, generation, view, .. } => self.start_video(session, generation, view),
            Call::VideoStop { .. } | Call::VideoPause { .. } => {
                let mut state = self.state.0.lock().unwrap();
                state.watching = None;
                let lift = state.input.release_all();
                if let Some(session) = &state.capture {
                    for message in lift {
                        let _ = session.send(&message);
                    }
                }
            }
            Call::Keyframe { .. } => {
                if let Some(session) = &self.state.0.lock().unwrap().capture {
                    let _ = session.request_keyframe();
                }
            }
            Call::MouseMove { x, y, .. } => self.send_input(|i| i.moved(x, y)),
            Call::MouseButton { button, down, .. } => self.send_input(|i| i.button(button, down)),
            Call::Wheel { dx, dy, .. } => self.send_input(|i| i.wheel(dx, dy)),
            Call::Touch { points, .. } => self.send_input(|i| i.touch(points)),
            Call::Key { code, down, .. } => self.send_input(|i| i.key(&code, down)),
            Call::Char { ch, .. } => self.send_input(|i| i.text(&ch)),
            Call::Text { text, .. } => self.send_input(|i| i.text(&text)),
            Call::ReleaseAll { .. } => self.send_input(Input::release_all),
            Call::InputDone { id, .. } => {
                let ready = self.state.0.lock().unwrap().input.ready();
                // Input that could not be sent (the capture did not start) is never said done.
                if ready {
                    let events = self.events.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(SETTLE);
                        let _ = events.send(PlatformEvent::InputDone { id });
                    });
                }
            }
            Call::Snapshot { id, max, .. } => self.snapshot(id, max),
            // One display, no sound, no files or clipboard sharing, nothing of the computer's own.
            _ => {}
        }
    }
}
