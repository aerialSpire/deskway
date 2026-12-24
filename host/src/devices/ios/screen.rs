//! One iPhone, iPad or simulator as a `Platform`: its pictures go through the host's own video
//! pipeline (`pictures`, fed by `capture`), input becomes WebDriverAgent actions (`input`) carried
//! out in order (`queue`), stills are WebDriverAgent screenshots. Who may act follows the host's
//! one rule (`platform::obeyed`): the desk holder, and AI sessions for input. Each hand has its
//! own held keys and fingers, and what a session still had waiting goes when it leaves.

use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use wda::client::TYPING_RATE;

use super::capture::{self, Watching};
use super::input::{placed, scrolling, Action, Input};
use super::link::{Connection, Failure, Link};
use super::pictures::Video;
use super::queue::{Queue, Work};
use crate::platform::{obeyed, take, AiHand, Bytes, Call, Forward, Hand, PlatformEvent};
use crate::video::{self, jpeg, SNAPSHOT_QUALITY};

/// How long input waits for a WebDriverAgent that is starting. Later than that it would surprise
/// whoever sent it, and an AI client has been told by then that it was not done.
const INPUT_WAIT: Duration = Duration::from_secs(4);
/// How long a still waits for it: an AI client's screenshot waits 15 s at most.
const STILL_WAIT: Duration = Duration::from_secs(14);
/// How long the device gets to take input in before an AI client is told it is done.
const SETTLE: Duration = Duration::from_millis(250);
/// Text is typed this many characters at a time, two seconds' worth, so that it can be stopped.
const TYPED_AT_ONCE: usize = 2 * TYPING_RATE as usize;

#[derive(Default)]
struct State {
    owner: Option<String>,
    ai: AiHand,
    person: Input,
    /// The AI sessions act one at a time (the MCP layer sees to it).
    agent: Input,
    /// Keeps WebDriverAgent running and its pictures coming while a viewer watches.
    watching: Option<Watching>,
}

pub(super) struct Screen {
    conn: Arc<Connection>,
    events: Sender<PlatformEvent>,
    video: Arc<Video>,
    queue: Arc<Queue>,
    state: Mutex<State>,
}

impl Drop for Screen {
    fn drop(&mut self) {
        self.queue.close();
    }
}

impl Screen {
    pub fn new(conn: Arc<Connection>, events: Sender<PlatformEvent>) -> Screen {
        let queue = Arc::new(Queue::default());
        let (todo, worker_conn, worker_events) = (queue.clone(), conn.clone(), events.clone());
        std::thread::Builder::new().name("ios-input".into()).spawn(move || carry_out(&todo, &worker_conn, &worker_events)).expect("spawn the iOS input worker");
        Screen { conn, video: Arc::new(Video::new(events.clone())), events, queue, state: Mutex::default() }
    }

    /// A still of the screen at most `max` wide, as JPEG.
    fn snapshot(&self, id: String, max: u32) {
        let (conn, events) = (self.conn.clone(), self.events.clone());
        std::thread::spawn(move || {
            let still = conn.with(STILL_WAIT, |link| link.session.screenshot()).ok().and_then(|png| super::png_still(&png, max as usize));
            let event = match still.as_ref().and_then(|s| Some((jpeg(s, SNAPSHOT_QUALITY)?, s.w, s.h))) {
                Some((jpeg, w, h)) => PlatformEvent::Snapshot { id, display: "0".into(), jpeg: Bytes(jpeg), w: w as u32, h: h as u32 },
                None => PlatformEvent::SnapshotFailed { id },
            };
            let _ = events.send(event);
        });
    }
}

/// Carries out input in order; says an `input_done` only when everything its session sent before
/// it was done.
fn carry_out(queue: &Queue, conn: &Arc<Connection>, events: &Sender<PlatformEvent>) {
    while let Some((session, work)) = queue.next() {
        match work {
            Work::Act(action) => {
                let Err(failure) = conn.with(INPUT_WAIT, |link| perform(link, &action, queue)) else { continue };
                // What the device was asked to type may be in the error: it is not logged.
                match failure {
                    Failure::Refused(e) => {
                        eprintln!("iOS input not carried out: {}", e.says());
                        queue.fail(&session);
                    }
                    // Nor will the rest be: it would only come out later, all at once.
                    Failure::Starting | Failure::Down(_) => queue.give_up(&session),
                }
            }
            Work::Done(id) => {
                let _ = events.send(if queue.done(&session) {
                    std::thread::sleep(SETTLE);
                    PlatformEvent::InputDone { id }
                } else {
                    PlatformEvent::InputFailed { id }
                });
            }
        }
    }
}

fn perform(link: &Link, action: &Action, queue: &Queue) -> wda::Result<()> {
    let s = &link.session;
    let touch = |fingers: &[wda::Finger]| {
        let surface = s.surface(link.screen.size)?;
        s.touch(&placed(fingers, surface.size), &surface)
    };
    match action {
        Action::Touch(fingers) => touch(fingers),
        Action::Scroll { at, by } => touch(&[scrolling(*at, *by)]),
        Action::Type(text) => {
            let text: Vec<char> = text.chars().collect();
            for part in text.chunks(TYPED_AT_ONCE) {
                if queue.wanted() {
                    s.type_text(&part.iter().collect::<String>())?;
                }
            }
            Ok(())
        }
        Action::Press(button) => s.press(*button),
        Action::Key(press) => s.press_key(press),
    }
}

impl Forward for Screen {
    fn forward(&self, call: Call) {
        let mut locked = self.state.lock().unwrap();
        let state = &mut *locked;
        let Some(hand) = obeyed(state.owner.as_deref(), &mut state.ai, &call) else {
            if let Call::InputDone { id, .. } = call {
                // The session ended or was paused part-way.
                let _ = self.events.send(PlatformEvent::InputFailed { id });
            }
            return;
        };
        let by = call.held_by().map(str::to_string).unwrap_or_default();
        let now = Instant::now();
        let input = match hand {
            Hand::Person => &mut state.person,
            Hand::Ai => &mut state.agent,
        };
        let action = match call {
            Call::MouseMove { x, y, .. } => {
                input.moved(x, y, now);
                None
            }
            Call::MouseButton { button, down, .. } => input.button(button, down, now),
            Call::Touch { points, .. } => input.touch(points, now),
            Call::Wheel { dx, dy, .. } => input.wheel(dx, dy),
            Call::Key { code, down, .. } => input.key(&code, down),
            Call::Char { ch, mods, .. } => input.char(&ch, &mods),
            Call::Text { text, .. } => input.text(&text),
            Call::SyncKeys { mods, .. } => {
                input.sync(&mods);
                None
            }
            Call::ReleaseAll { .. } => {
                input.release_all();
                if hand == Hand::Ai {
                    // Its client was told that this was not done.
                    self.queue.clear(&by);
                }
                None
            }
            Call::InputDone { id, .. } => return self.queue.push(&by, Work::Done(id)),
            Call::DeskClaim { session } => {
                let before = state.owner.clone();
                if take(&mut state.owner, session) {
                    state.person.release_all();
                    self.queue.clear(&before.unwrap_or_default());
                }
                None
            }
            Call::AiSessions { sessions } => {
                if let Some(gone) = state.ai.allow(sessions) {
                    self.queue.clear(&gone);
                    state.agent.release_all();
                }
                None
            }
            Call::VideoStart { session, generation, view, bitrate, behind, .. } if state.owner.as_deref() == Some(session.as_str()) => {
                self.conn.retry();
                if state.watching.is_none() {
                    state.watching = Some(capture::watch(&self.conn, &self.video));
                }
                self.video.start(view, (session, generation), bitrate, behind);
                None
            }
            Call::VideoPause { .. } | Call::VideoStop { .. } => {
                if matches!(call, Call::VideoStop { .. }) {
                    state.owner = None;
                }
                state.watching = None;
                state.person.release_all();
                self.queue.clear(&by);
                self.video.command(video::Command::Stop);
                None
            }
            Call::Keyframe { .. } => {
                self.video.command(video::Command::Keyframe);
                None
            }
            Call::NetworkBehind { behind, .. } => {
                self.video.command(video::Command::Behind(behind));
                None
            }
            Call::Bitrate { bps, .. } => {
                self.video.command(video::Command::Bitrate(bps));
                None
            }
            Call::ViewConstraints { w, h, max_w, max_h, fps, level, .. } => {
                self.video.command(video::Command::View(video::Constraints { w, h, max_w, max_h, fps, level }));
                None
            }
            Call::Snapshot { id, max, .. } => {
                self.snapshot(id, max);
                None
            }
            // One display, no sound, no files or clipboard sharing, nothing of the computer's own.
            _ => None,
        };
        if let Some(action) = action {
            self.queue.push(&by, Work::Act(action));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::{channel, Receiver};

    use serde_json::{json, Value};
    use wire::types::TouchPoint;

    use super::super::fake::Fake;
    use super::*;
    use crate::platform::Platform;

    /// A device's screen held by "person" and used by "ai", what it runs on and its events.
    fn screen() -> (Screen, Arc<Fake>, Receiver<PlatformEvent>) {
        let fake = Fake::start();
        let conn = {
            let fake = fake.clone();
            Connection::new(move || fake.link(), Arc::new(|| {}))
        };
        let (events, received) = channel();
        let screen = Screen::new(conn, events);
        screen.desk_claim("person".into());
        screen.ai_sessions(vec!["ai".into()]);
        (screen, fake, received)
    }

    /// What the device answers next to whoever asked under an id, within `wait`.
    fn answer(events: &Receiver<PlatformEvent>, wait: Duration) -> Option<PlatformEvent> {
        let deadline = Instant::now() + wait;
        std::iter::from_fn(|| events.recv_timeout(deadline.saturating_duration_since(Instant::now())).ok())
            .find(|e| matches!(e, PlatformEvent::InputDone { .. } | PlatformEvent::InputFailed { .. } | PlatformEvent::Snapshot { .. } | PlatformEvent::SnapshotFailed { .. }))
    }

    /// Whether the next answer says that what was sent before `id` is done.
    fn done(events: &Receiver<PlatformEvent>, id: &str) -> bool {
        answer(events, Duration::from_secs(10)) == Some(PlatformEvent::InputDone { id: id.into() })
    }

    /// Where the fingers of a touch request go down, and when.
    fn downs(actions: &Value) -> Vec<(f64, f64, u64)> {
        let finger = |f: &Value| {
            let steps = f["actions"].as_array().unwrap();
            let after = steps[0]["type"].as_str().filter(|t| *t == "pause").map_or(0, |_| steps[0]["duration"].as_u64().unwrap());
            let down = steps.iter().find(|s| s["type"] == "pointerMove").unwrap();
            (down["x"].as_f64().unwrap(), down["y"].as_f64().unwrap(), after)
        };
        actions["actions"].as_array().unwrap().iter().map(finger).collect()
    }

    #[test]
    fn fingers_reach_the_device_as_one_request_where_the_app_is() {
        let (screen, fake, events) = screen();
        // An app beside another one: WebDriverAgent takes places relative to it.
        {
            let mut device = fake.device.lock().unwrap();
            (device.app, device.landscape) = ([422, 0, 422, 390], true);
        }
        let at = |id: u8, x: f64| TouchPoint { id, x, y: 0.5 };
        screen.touch("person", vec![at(0, 0.75)]);
        std::thread::sleep(Duration::from_millis(30));
        screen.touch("person", vec![at(0, 0.75), at(1, 1.0)]);
        screen.touch("person", vec![]);
        screen.input_done("person", "1".into());
        assert!(done(&events, "1"));
        let acts = fake.acts(1);
        assert_eq!((acts.len(), acts[0].0.as_str()), (1, "/actions"));
        let [(x1, y1, 0), (x2, y2, later)] = downs(&acts[0].1)[..] else { panic!("{acts:?}") };
        assert_eq!((x1, y1, x2, y2), (211.0, 195.0, 422.0, 195.0));
        assert!(later >= 30, "the second finger came {later} ms later");
    }

    /// The `gesture` tool gives its fingers step by step, an empty list last.
    #[test]
    fn an_ai_gesture_is_played_with_its_own_timing() {
        let (screen, fake, events) = screen();
        for step in 0..=20 {
            let fingers = [0.4 - 0.01 * f64::from(step), 0.6 + 0.01 * f64::from(step)];
            screen.touch("ai", (0u8..).zip(fingers).map(|(id, x)| TouchPoint { id, x, y: 0.5 }).collect());
            std::thread::sleep(Duration::from_millis(16));
        }
        screen.touch("ai", vec![]);
        screen.input_done("ai", "1".into());
        assert!(done(&events, "1"));
        let acts = fake.acts(1);
        assert_eq!(acts.len(), 1);
        for (finger, end) in acts[0].1["actions"].as_array().unwrap().iter().zip([78.0, 312.0]) {
            let steps = finger["actions"].as_array().unwrap();
            assert_eq!(steps.iter().rev().find(|s| s["type"] == "pointerMove").unwrap()["x"], end);
            let ms: u64 = steps.iter().filter_map(|s| s["duration"].as_u64()).sum();
            assert!(ms >= 20 * 16, "{ms} ms");
        }
    }

    #[test]
    fn each_hand_keeps_its_own_keys_and_a_leaving_session_takes_its_input_with_it() {
        let (screen, fake, events) = screen();
        fake.device.lock().unwrap().typing = Duration::from_millis(300);
        let typed = |fake: &Fake, n: usize| fake.acts(n).iter().map(|(_, body)| body["value"].as_array().map_or(0, Vec::len)).collect::<Vec<_>>();

        screen.key("ai", "ShiftLeft".into(), true);
        screen.text("person", "x".repeat(TYPED_AT_ONCE * 3));
        screen.key("person", "KeyQ".into(), true);
        fake.acts(1);
        screen.desk_claim("other".into());
        screen.text("person", "too late".into());
        screen.key("other", "KeyQ".into(), true);
        screen.input_done("other", "1".into());
        assert!(done(&events, "1"));
        assert_eq!(typed(&fake, 2), [TYPED_AT_ONCE, 1], "the rest of the text went with the person");
        assert_eq!(fake.acts(2)[1].1["value"], json!(["q"]), "Shift is held by the AI only");

        screen.text("ai", "y".repeat(TYPED_AT_ONCE * 3));
        fake.acts(3);
        screen.input_done("ai", "2".into());
        screen.ai_sessions(vec![]);
        screen.text("ai", "too late".into());
        screen.text("other", "z".into());
        screen.input_done("other", "3".into());
        assert!(done(&events, "3"), "and what the AI session was waiting for is never said done");
        assert_eq!(typed(&fake, 4), [TYPED_AT_ONCE, 1, TYPED_AT_ONCE, 1]);
    }

    #[test]
    fn input_the_device_cannot_take_is_not_said_to_be_done() {
        let (events, received) = channel();
        let conn = Connection::new(|| Err(wda::Error::Problem(wda::Problem::NoTeam)), Arc::new(|| {}));
        let screen = Screen::new(conn, events);
        screen.ai_sessions(vec!["ai".into()]);
        screen.text("ai", "hello".into());
        screen.input_done("ai", "1".into());
        Platform::snapshot(&screen, "2".into(), None, 100);
        let mut failed: Vec<_> = (0..2).map(|_| answer(&received, Duration::from_secs(10)).unwrap()).collect();
        failed.sort_by_key(|e| matches!(e, PlatformEvent::SnapshotFailed { .. }));
        assert_eq!(failed, [PlatformEvent::InputFailed { id: "1".into() }, PlatformEvent::SnapshotFailed { id: "2".into() }]);
    }
}
