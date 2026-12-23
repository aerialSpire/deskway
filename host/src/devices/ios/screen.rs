//! One iPhone, iPad or simulator as a `Platform`: its screen goes through the host's own video
//! pipeline (`capture`), input becomes WebDriverAgent actions (`input`), stills are
//! WebDriverAgent screenshots. Who may act follows the host's one rule (`platform::obeyed`):
//! the desk holder, and AI sessions for input.

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::capture::IosCapture;
use super::input::{scaled, Action, Input};
use super::link::{Connection, Hold};
use crate::display::DisplayInfo;
use crate::platform::{obeyed, take, Bytes, Call, Forward, PlatformEvent};
use crate::video::{self, jpeg, SNAPSHOT_QUALITY};

#[cfg(target_os = "linux")]
type Encoder = crate::platform::encoder::Encoder;
#[cfg(not(target_os = "linux"))]
type Encoder = crate::platform::NativeEncoder;

/// How long input waits for a WebDriverAgent that is starting. A simulator's first start
/// builds WebDriverAgent, which takes minutes; input sent meanwhile waits for it.
const INPUT_WAIT: Duration = Duration::from_secs(300);
/// How long a still waits for it: an AI client's screenshot waits 15 s at most.
const STILL_WAIT: Duration = Duration::from_secs(14);
/// How long the device gets to take input in before an AI client is told it is done.
const SETTLE: Duration = Duration::from_millis(250);

enum Work {
    Act(Action),
    Done(String),
}

#[derive(Default)]
struct State {
    owner: Option<String>,
    ai: Vec<String>,
    input: Input,
    /// Keeps WebDriverAgent running while a viewer watches.
    watching: Option<Hold>,
}

pub(super) struct Screen {
    id: String,
    conn: Arc<Connection>,
    events: Sender<PlatformEvent>,
    video: Mutex<Sender<video::Command>>,
    work: Mutex<Sender<Work>>,
    state: Mutex<State>,
}

impl Screen {
    pub fn new(id: String, conn: Arc<Connection>, events: Sender<PlatformEvent>) -> Screen {
        let (to_relay, from_video) = channel();
        let video = video::spawn::<IosCapture, Encoder>(to_relay, crate::input::AppliedInput::default());
        let (relayed, own_id) = (events.clone(), id.clone());
        std::thread::Builder::new().name("ios-video".into()).spawn(move || relay(from_video, &relayed, &own_id)).expect("spawn the iOS video relay");
        let (work, todo) = channel();
        let (worker_conn, worker_events) = (conn.clone(), events.clone());
        std::thread::Builder::new().name("ios-input".into()).spawn(move || carry_out(todo, &worker_conn, &worker_events)).expect("spawn the iOS input worker");
        Screen { id, conn, events, video: Mutex::new(video), work: Mutex::new(work), state: Mutex::default() }
    }

    fn video(&self, command: video::Command) {
        let _ = self.video.lock().unwrap().send(command);
    }

    fn act(&self, actions: Vec<Action>) {
        let work = self.work.lock().unwrap();
        for a in actions {
            let _ = work.send(Work::Act(a));
        }
    }

    /// A still of the screen at most `max` wide, as JPEG.
    fn snapshot(&self, id: String, max: u32) {
        let (conn, events) = (self.conn.clone(), self.events.clone());
        std::thread::spawn(move || {
            let still = conn.get(STILL_WAIT).ok().and_then(|link| link.session.screenshot().ok()).and_then(|png| super::png_still(&png, max as usize));
            let event = match still.as_ref().and_then(|s| Some((jpeg(s, SNAPSHOT_QUALITY)?, s.w, s.h))) {
                Some((jpeg, w, h)) => PlatformEvent::Snapshot { id, display: "0".into(), jpeg: Bytes(jpeg), w: w as u32, h: h as u32 },
                None => PlatformEvent::SnapshotFailed { id },
            };
            let _ = events.send(event);
        });
    }

    /// Types text where the focus is, through the same queue as the rest of the input.
    pub fn type_text(&self, text: &str) {
        let actions = self.state.lock().unwrap().input.text(text);
        self.act(actions);
    }
}

/// Carries out input in order; says an `input_done` only when everything before it was done.
fn carry_out(todo: Receiver<Work>, conn: &Arc<Connection>, events: &Sender<PlatformEvent>) {
    let mut failed = false;
    for work in todo {
        match work {
            Work::Act(action) => {
                let done = conn.get(INPUT_WAIT).map_err(anyhow::Error::msg).and_then(|link| {
                    let s = &link.session;
                    match action {
                        Action::Touch(fingers) => {
                            // In points of the screen as it is turned now.
                            let size = s.window_size()?;
                            s.touch(&scaled(&fingers, size.width, size.height))?;
                        }
                        Action::Type(text) => s.type_text(&text)?,
                        Action::Press(button) => s.press(button)?,
                    }
                    Ok(())
                });
                if let Err(e) = done {
                    eprintln!("iOS input not carried out: {e:#}");
                    failed = true;
                }
            }
            Work::Done(id) => {
                if !std::mem::take(&mut failed) {
                    std::thread::sleep(SETTLE);
                    let _ = events.send(PlatformEvent::InputDone { id });
                }
            }
        }
    }
}

/// The video pipeline's events for this device's session: its one display, as "0", and no
/// other device's.
fn relay(from_video: Receiver<PlatformEvent>, events: &Sender<PlatformEvent>, id: &str) {
    for event in from_video {
        if let Some(event) = own(event, id) {
            let _ = events.send(event);
        }
    }
}

fn own(event: PlatformEvent, id: &str) -> Option<PlatformEvent> {
    let rename = |d: DisplayInfo| DisplayInfo { id: "0".into(), ..d };
    Some(match event {
        PlatformEvent::CaptureUpdate { session, generation, event } => PlatformEvent::CaptureUpdate { session, generation, event: Box::new(own(*event, id)?) },
        PlatformEvent::Capturing { current, .. } => {
            let current = rename(current);
            PlatformEvent::Capturing { list: vec![current.clone()], current }
        }
        PlatformEvent::DisplaysChanged(list) => PlatformEvent::DisplaysChanged(list.into_iter().filter(|d| d.id == id).map(rename).collect()),
        PlatformEvent::Thumbnail { display, jpeg } if display == id => PlatformEvent::Thumbnail { display: "0".into(), jpeg },
        PlatformEvent::Thumbnail { .. } => return None,
        PlatformEvent::Snapshot { id: asked, jpeg, w, h, .. } => PlatformEvent::Snapshot { id: asked, display: "0".into(), jpeg, w, h },
        other => other,
    })
}

impl Forward for Screen {
    fn forward(&self, call: Call) {
        let mut state = self.state.lock().unwrap();
        if obeyed(state.owner.as_deref(), &state.ai, &call).is_none() {
            return;
        }
        let now = Instant::now();
        match call {
            Call::DeskClaim { session } => {
                take(&mut state.owner, session);
            }
            Call::AiSessions { sessions } => state.ai = sessions,
            Call::VideoStart { session, generation, view, bitrate, behind, .. } if state.owner.as_deref() == Some(session.as_str()) => {
                state.watching = Some(self.conn.hold());
                // Starts WebDriverAgent in the background if it is not running; the capture
                // opens once it streams.
                let _ = self.conn.get(Duration::ZERO);
                self.video(video::Command::Start { view, display: Some(self.id.clone()), stamp: (session, generation), bitrate, behind });
            }
            Call::VideoPause { .. } => {
                state.watching = None;
                self.video(video::Command::Stop);
            }
            Call::VideoStop { .. } => {
                state.owner = None;
                state.watching = None;
                state.input.release_all();
                self.video(video::Command::Stop);
            }
            Call::Keyframe { .. } => self.video(video::Command::Keyframe),
            Call::NetworkBehind { behind, .. } => self.video(video::Command::Behind(behind)),
            Call::Bitrate { bps, .. } => self.video(video::Command::Bitrate(bps)),
            Call::ViewConstraints { w, h, max_w, max_h, fps, level, .. } => self.video(video::Command::View(video::Constraints { w, h, max_w, max_h, fps, level })),
            Call::MouseMove { x, y, .. } => state.input.moved(x, y, now),
            Call::MouseButton { button, down, .. } => {
                let actions = state.input.button(button, down, now);
                self.act(actions);
            }
            Call::Wheel { dx, dy, .. } => self.act(state.input.wheel(dx, dy)),
            Call::Key { code, down, .. } => {
                let actions = state.input.key(&code, down);
                self.act(actions);
            }
            Call::Char { ch, .. } => self.act(state.input.text(&ch)),
            Call::Text { text, .. } => self.act(state.input.text(&text)),
            Call::ReleaseAll { .. } => state.input.release_all(),
            Call::InputDone { id, .. } => {
                let _ = self.work.lock().unwrap().send(Work::Done(id));
            }
            Call::Snapshot { id, max, .. } => self.snapshot(id, max),
            // One display, no sound, no files or clipboard sharing, nothing of the computer's own.
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn display(id: &str) -> DisplayInfo {
        DisplayInfo { id: id.into(), x: 0, y: 0, w: 585, h: 1266, primary: true }
    }

    #[test]
    fn a_session_sees_only_its_devices_screen_as_display_0() {
        let capturing = PlatformEvent::CaptureUpdate {
            session: "s".into(),
            generation: 1,
            event: Box::new(PlatformEvent::Capturing { list: vec![display("other"), display("me")], current: display("me") }),
        };
        let PlatformEvent::CaptureUpdate { event, .. } = own(capturing, "me").unwrap() else { panic!() };
        assert_eq!(*event, PlatformEvent::Capturing { list: vec![display("0")], current: display("0") });
        assert_eq!(own(PlatformEvent::DisplaysChanged(vec![display("other"), display("me")]), "me"), Some(PlatformEvent::DisplaysChanged(vec![display("0")])));
        assert_eq!(own(PlatformEvent::Thumbnail { display: "other".into(), jpeg: Bytes(vec![1]) }, "me"), None);
        assert_eq!(own(PlatformEvent::Frame(Bytes(vec![0, 0, 0, 1])), "me"), Some(PlatformEvent::Frame(Bytes(vec![0, 0, 0, 1]))));
    }
}
