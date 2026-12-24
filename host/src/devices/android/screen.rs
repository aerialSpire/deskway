//! One Android device as a `Platform` (docs/devices.md, Android): its screen comes from a
//! scrcpy-server capture session, already H.264, so it bypasses the host's encoder; input goes
//! to the same session's control socket (`input`), and so does the clipboard a browser shares
//! (`clipboard`); stills come from `screencap`, which needs no session. Who may act follows the
//! host's one rule (`platform::obeyed`): the desk holder, and AI sessions for input.
//!
//! One worker thread per device carries everything out in order. It waits for nothing but its
//! channel: sessions start on threads of their own and tell it, so neither the caller nor a
//! viewer who stops waits for a phone that hangs. Input that needs a session still starting, or
//! the device's word that a paste reached its clipboard, waits in a queue.
//!
//! The capture session starts for a viewer (`video_start`) or for input, and stops when neither
//! has needed it for `IDLE`, so a phone nobody uses encodes nothing.

use std::collections::VecDeque;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use adb::scrcpy::{self, ControlMessage, DeviceMessage, Event, Options};
use adb::Device;

use super::capture::{Capture, Ended, Plan};
use super::clipboard::Shared;
use super::input::{delete, select_all, typed, Input, Sent};
use super::ScrcpyServer;
use crate::display::DisplayInfo;
use crate::platform::{obeyed, take, AiHand, Bytes, Call, Constraints, Forward, Hand, PlatformEvent};
use crate::video::{jpeg, Still, SNAPSHOT_QUALITY};

/// A capture session no viewer and no input used for this long stops.
const IDLE: Duration = Duration::from_secs(60);
/// How long input waits for a session that is starting; then it is too old to be meant.
const START_WAIT: Duration = Duration::from_secs(10);
/// How long the device has to confirm its clipboard, and an app then to take the paste in.
const PASTE_WAIT: Duration = Duration::from_secs(3);
const PASTE_SETTLE: Duration = Duration::from_millis(100);
/// How long the device gets to take input in before an AI client is told it is done.
const SETTLE: Duration = Duration::from_millis(250);

/// The handle others have; the device's worker does the rest.
pub(super) struct Screen {
    work: Mutex<Sender<Work>>,
}

enum Work {
    Call(Call),
    /// Types over what the focused field holds; answers whether the device took it.
    Replace(String, Sender<bool>),
    /// The session with this number started, or did not.
    Started(u64, anyhow::Result<scrcpy::Session>),
    Event(u64, Event),
    Stop,
}

impl Screen {
    pub fn new(device: Device, scrcpy: ScrcpyServer, display: DisplayInfo, events: Sender<PlatformEvent>) -> Screen {
        let (work, todo) = channel();
        let worker = Worker::new(device, scrcpy, display, events, work.clone());
        std::thread::Builder::new().name("android-screen".into()).spawn(move || worker.run(todo)).expect("spawn the Android screen worker");
        Screen { work: Mutex::new(work) }
    }

    fn send(&self, work: Work) {
        let _ = self.work.lock().unwrap().send(work);
    }

    /// Types `text` over what the focused field holds, in order with all other input; whether
    /// the device took it. It is the AI session's that used the device last (`AiHand`), and not
    /// typed once that may no longer act. Text no key types goes over the device's clipboard and
    /// stays there.
    pub fn replace_text(&self, text: &str) -> bool {
        let (told, answer) = channel();
        self.send(Work::Replace(text.into(), told));
        answer.recv_timeout(START_WAIT + PASTE_WAIT).unwrap_or(false)
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        self.send(Work::Stop);
    }
}

impl Forward for Screen {
    fn forward(&self, call: Call) {
        self.send(Work::Call(call));
    }
}

/// The screen now, box-filtered to at most `max` wide.
pub(super) fn still(device: &Device, max: u32) -> Option<Still> {
    let f = device.frame().ok()?;
    let bgra: Vec<u8> = f.rgba.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0], 255]).collect();
    crate::video::bgra::still_of(&bgra, f.width, f.height, max as usize)
}

/// What waits its turn: for the session, or for what went before it.
enum Item {
    Call(Call),
    /// Lifts everything held.
    Release,
    Replace(String, Sender<bool>),
    /// Text for the device's clipboard, from the browser.
    Clipboard(String),
    /// Everything before it was carried out: tell whoever waits under this id.
    Done(String),
}

struct Queued {
    hand: Hand,
    item: Item,
    since: Instant,
}

/// What the queue waits for.
enum Pause {
    /// The device's word that a paste is on its clipboard.
    Paste { sequence: u64, until: Instant, hand: Hand, told: Option<Sender<bool>> },
    Until(Instant),
}

struct Worker {
    device: Device,
    scrcpy: ScrcpyServer,
    /// As the device is turned now.
    display: DisplayInfo,
    events: Sender<PlatformEvent>,
    work: Sender<Work>,

    owner: Option<String>,
    ai: AiHand,
    /// The viewer's session and capture generation while it watches: its events carry them.
    watching: Option<(String, u32)>,
    /// What the viewer was told last: the encoded size and ceiling, and whether there is a picture.
    told_size: Option<(u32, u32, u32)>,
    told_available: bool,

    capture: Capture,
    /// Sessions are numbered as they start, so an old one's last events are told apart.
    session: Option<(u64, scrcpy::Session)>,
    /// The session being started, and what it already said.
    starting: Option<(u64, Plan, Vec<Event>)>,
    sessions: u64,
    last_used: Instant,

    person: Input,
    ai_hand: Input,
    queue: VecDeque<Queued>,
    pause: Option<Pause>,
    /// Hands with input that was not carried out since they were last told: not said done.
    failed: Vec<Hand>,
    settling: Vec<(Instant, String)>,
    shared: Shared,
    sequence: u64,
}

impl Worker {
    fn new(device: Device, scrcpy: ScrcpyServer, display: DisplayInfo, events: Sender<PlatformEvent>, work: Sender<Work>) -> Worker {
        Worker {
            capture: Capture::new((display.w.max(1) as u32, display.h.max(1) as u32)),
            device, scrcpy, display, events, work,
            owner: None, ai: AiHand::default(), watching: None, told_size: None, told_available: true,
            session: None, starting: None, sessions: 0, last_used: Instant::now(),
            person: Input::new(Hand::Person), ai_hand: Input::new(Hand::Ai),
            queue: VecDeque::new(), pause: None, failed: Vec::new(), settling: Vec::new(),
            shared: Shared::default(), sequence: 0,
        }
    }

    fn run(mut self, todo: Receiver<Work>) {
        loop {
            let work = match self.wake() {
                Some(at) => todo.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => todo.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            match work {
                Ok(Work::Stop) | Err(RecvTimeoutError::Disconnected) => return,
                Ok(work) => self.take(work),
                Err(RecvTimeoutError::Timeout) => {}
            }
            self.advance(Instant::now());
        }
    }

    /// When there is something to do by time alone.
    fn wake(&self) -> Option<Instant> {
        let capture = self.watching.as_ref().and_then(|_| self.capture.wake(self.starting.is_some()));
        let queued = self.queue.front().map(|q| q.since + START_WAIT);
        let pause = self.pause.as_ref().map(|p| match p {
            Pause::Paste { until, .. } | Pause::Until(until) => *until,
        });
        let settled = self.settling.iter().map(|(at, _)| *at).min();
        let idle = self.session.as_ref().filter(|_| self.watching.is_none()).map(|_| self.last_used + IDLE);
        [capture, queued, pause, settled, idle].into_iter().flatten().min()
    }

    fn take(&mut self, work: Work) {
        let now = Instant::now();
        match work {
            Work::Call(call) => {
                if let Some(hand) = obeyed(self.owner.as_deref(), &mut self.ai, &call, &self.events) {
                    self.call(call, hand, now);
                }
            }
            Work::Replace(text, told) if self.ai.in_use() => self.enqueue(Hand::Ai, Item::Replace(text, told), now),
            // The session was stopped before it came to that.
            Work::Replace(_, told) => {
                let _ = told.send(false);
            }
            Work::Started(number, session) => self.started(number, session, now),
            Work::Event(number, event) => {
                if self.session.as_ref().is_some_and(|(current, _)| *current == number) {
                    self.event(event, now);
                } else if let Some((_, _, early)) = self.starting.as_mut().filter(|(starting, ..)| *starting == number) {
                    early.push(event);
                }
            }
            Work::Stop => {}
        }
    }

    /// What is due: sessions, queued input, and the answers that waited.
    fn advance(&mut self, now: Instant) {
        self.drain(now);
        let start = if self.watching.is_some() { self.capture.start_due(now) } else { !self.queue.is_empty() && self.session.is_none() };
        if start && self.starting.is_none() {
            self.start();
        }
        if self.watching.is_none() && self.queue.is_empty() && self.pause.is_none() && now >= self.last_used + IDLE && self.session.is_some() {
            self.end_session();
            self.capture.stopped();
        }
        if self.watching.is_some() && self.capture.key_due(now) {
            if let Some((_, session)) = &self.session {
                let _ = session.request_keyframe();
            }
        }
        let events = &self.events;
        self.settling.retain(|(at, id)| {
            let waits = *at > now;
            if !waits {
                let _ = events.send(PlatformEvent::InputDone { id: id.clone() });
            }
            waits
        });
    }

    // ---- sessions ----

    fn start(&mut self) {
        self.sessions += 1;
        let (number, plan) = (self.sessions, self.capture.plan());
        let options = Options { max_size: plan.max_size, video_bit_rate: plan.rate, max_fps: plan.fps, clipboard_autosync: true, ..Options::default() };
        let (device, server, work) = (self.device.clone(), self.scrcpy.clone(), self.work.clone());
        self.starting = Some((number, plan, Vec::new()));
        let begun = std::thread::Builder::new().name("android-start".into()).spawn(move || {
            let events = work.clone();
            let session = server()
                .and_then(|server| scrcpy::Session::start(&device, &server, &options, move |event| events.send(Work::Event(number, event)).is_ok()));
            // A worker that is gone drops the session with the message.
            let _ = work.send(Work::Started(number, session));
        });
        if let Err(e) = begun {
            let _ = self.work.send(Work::Started(number, Err(e.into())));
        }
    }

    fn started(&mut self, number: u64, session: anyhow::Result<scrcpy::Session>, now: Instant) {
        let Some((_, plan, early)) = self.starting.take_if(|(starting, ..)| *starting == number) else { return };
        match session {
            Ok(session) => {
                self.end_session();
                self.session = Some((number, session));
                self.capture.started(plan, now);
                self.last_used = now;
                for event in early {
                    // One of them may be its end.
                    if self.session.is_some() {
                        self.event(event, now);
                    }
                }
            }
            Err(e) => {
                eprintln!("Android capture did not start: {e:#}");
                if self.session.is_some() {
                    self.capture.not_replaced(now);
                } else {
                    self.ended(now);
                }
            }
        }
    }

    /// Lifts what is held and ends the session.
    fn end_session(&mut self) {
        if let Some((_, session)) = self.session.take() {
            for message in self.person.release_all().into_iter().chain(self.ai_hand.release_all()) {
                let _ = session.send(&message);
            }
        }
        self.person.ended();
        self.ai_hand.ended();
        self.paste_ended(false);
    }

    /// There is no session.
    fn ended(&mut self, now: Instant) {
        if self.watching.is_none() {
            self.capture.stopped();
            // Nobody waits for another try.
            while let Some(queued) = self.queue.pop_front() {
                self.fail(queued);
            }
        } else if self.capture.ended(now) == Ended::Unavailable && self.told_available {
            self.told_available = false;
            self.stamp(PlatformEvent::CaptureAvailable(false));
        }
    }

    fn event(&mut self, event: Event, now: Instant) {
        match event {
            Event::Size { width, height } => self.sized(width, height, now),
            Event::Video(unit) => {
                if self.watching.is_some() && self.capture.passes(unit.key) {
                    if !std::mem::replace(&mut self.told_available, true) {
                        self.stamp(PlatformEvent::CaptureAvailable(true));
                    }
                    self.stamp(PlatformEvent::Frame(Bytes(unit.data)));
                }
            }
            Event::Device(DeviceMessage::Clipboard(text)) => {
                if let Some(event) = self.shared.changed(text) {
                    let _ = self.events.send(event);
                }
            }
            Event::Device(DeviceMessage::AckClipboard(acked)) => {
                if matches!(self.pause, Some(Pause::Paste { sequence, .. }) if sequence == acked) {
                    self.paste_ended(true);
                    self.pause = Some(Pause::Until(now + PASTE_SETTLE));
                }
            }
            Event::Ended(end) => {
                eprintln!("Android capture ended: {end:?}");
                self.end_session();
                self.ended(now);
            }
        }
    }

    /// The session's picture has this size now: another one when the phone was turned.
    fn sized(&mut self, width: u32, height: u32, now: Instant) {
        for hand in [Hand::Person, Hand::Ai] {
            let lift = self.hand(hand).resized(width, height);
            self.send(lift);
        }
        if (width > height) != (self.display.w > self.display.h) {
            (self.display.w, self.display.h) = (self.display.h, self.display.w);
            self.tell_display();
        }
        let size = (width, height, self.capture.ceiling());
        if self.told_size != Some(size) {
            self.told_size = Some(size);
            self.stamp(PlatformEvent::EncodedSize { w: width, h: height, max_bitrate: size.2 });
        }
        self.drain(now);
    }

    // ---- the viewer ----

    fn stamp(&self, event: PlatformEvent) {
        if let Some((session, generation)) = &self.watching {
            let _ = self.events.send(PlatformEvent::CaptureUpdate { session: session.clone(), generation: *generation, event: Box::new(event) });
        }
    }

    fn tell_display(&self) {
        self.stamp(PlatformEvent::Capturing { list: vec![self.display.clone()], current: self.display.clone() });
    }

    fn watch(&mut self, session: String, generation: u32, view: Constraints, rate: u32, behind: bool, now: Instant) {
        self.watching = Some((session, generation));
        (self.told_size, self.told_available) = (None, true);
        self.capture.watch(view, rate, behind, now);
        self.tell_display();
    }

    /// The desk holder no longer watches: nothing it held stays held.
    fn unwatch(&mut self, now: Instant) {
        self.watching = None;
        self.capture.unwatch();
        self.last_used = now;
        self.release(Hand::Person, now);
    }

    /// The desk holder is gone, or another took its place.
    fn leave(&mut self, now: Instant) {
        self.unwatch(now);
        self.shared.share(false);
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

    fn call(&mut self, call: Call, hand: Hand, now: Instant) {
        match call {
            Call::DeskClaim { session } => {
                if take(&mut self.owner, session) {
                    self.leave(now);
                }
            }
            Call::AiSessions { sessions } => {
                // Nothing it asked for is still carried out or held.
                if self.ai.allow(sessions, &self.events).is_some() {
                    self.forget(Hand::Ai);
                    // What was not done is not the next client's.
                    self.failed.retain(|h| *h != Hand::Ai);
                    self.release(Hand::Ai, now);
                }
            }
            Call::VideoStart { session, generation, view, bitrate, behind, .. } if self.owner.as_deref() == Some(session.as_str()) => {
                self.watch(session, generation, view, bitrate, behind, now);
            }
            Call::VideoPause { .. } => self.unwatch(now),
            Call::VideoStop { .. } => {
                self.owner = None;
                self.leave(now);
            }
            Call::Keyframe { .. } => self.capture.keyframe(),
            Call::Bitrate { bps, .. } => self.capture.rate(bps, now),
            Call::NetworkBehind { behind, .. } => self.capture.behind(behind),
            Call::ViewConstraints { w, h, max_w, max_h, fps, level, .. } => self.capture.view(Constraints { w, h, max_w, max_h, fps, level }, now),
            Call::ReleaseAll { .. } => self.release(hand, now),
            Call::InputDone { id, .. } => self.enqueue(hand, Item::Done(id), now),
            Call::Snapshot { id, max, .. } => self.snapshot(id, max),
            Call::ClipboardShare { on, .. } => self.shared.share(on),
            Call::ClipboardAnnounce { gen, formats, .. } => {
                for event in self.shared.announced(gen, &formats) {
                    let _ = self.events.send(event);
                }
            }
            Call::ClipboardProvide { gen, id, text, .. } => {
                if let Some(text) = self.shared.provided(gen, &id, text) {
                    self.enqueue(hand, Item::Clipboard(text), now);
                }
            }
            Call::ClipboardRead { gen, format, id, .. } => {
                let _ = self.events.send(self.shared.read(gen, format, id));
            }
            call if call.is_input() => self.enqueue(hand, Item::Call(call), now),
            // One display, no sound, no files, nothing of the computer's own.
            _ => {}
        }
    }

    // ---- input ----

    fn hand(&mut self, hand: Hand) -> &mut Input {
        match hand {
            Hand::Person => &mut self.person,
            Hand::Ai => &mut self.ai_hand,
        }
    }

    fn enqueue(&mut self, hand: Hand, item: Item, now: Instant) {
        self.queue.push_back(Queued { hand, item, since: now });
    }

    /// Lifts what `hand` holds, in order with its other input; what waits for a session that is
    /// not there yet is no longer meant.
    fn release(&mut self, hand: Hand, now: Instant) {
        if self.hand(hand).ready() {
            self.enqueue(hand, Item::Release, now);
        } else {
            self.forget(hand);
        }
    }

    /// Drops what `hand` still waits to do.
    fn forget(&mut self, hand: Hand) {
        let (dropped, kept): (VecDeque<_>, VecDeque<_>) = std::mem::take(&mut self.queue).into_iter().partition(|q| q.hand == hand);
        self.queue = kept;
        dropped.into_iter().for_each(|q| self.fail(q));
    }

    /// Carries out what waits, as far as it can be now.
    fn drain(&mut self, now: Instant) {
        match &self.pause {
            Some(Pause::Until(at)) if *at <= now => self.pause = None,
            Some(Pause::Paste { until, .. }) if *until <= now => self.paste_ended(false),
            _ => {}
        }
        while self.pause.is_none() {
            if !self.person.ready() {
                // Too long for it to be meant now.
                while self.queue.front().is_some_and(|q| now >= q.since + START_WAIT) {
                    let late = self.queue.pop_front().expect("just seen");
                    self.fail(late);
                }
                return;
            }
            let Some(Queued { hand, item, .. }) = self.queue.pop_front() else { return };
            self.last_used = now;
            match item {
                Item::Call(call) => {
                    let sent = self.hand(hand).carry_out(call);
                    self.type_in(hand, sent, None, now);
                }
                Item::Release => {
                    let lift = self.hand(hand).release_all();
                    self.send(lift);
                    self.failed.retain(|h| *h != hand);
                }
                Item::Replace(text, told) => {
                    self.send(select_all());
                    let sent = if text.is_empty() { Sent::Messages(delete()) } else { typed(text) };
                    self.type_in(hand, sent, Some(told), now);
                }
                Item::Clipboard(text) => {
                    self.sequence += 1;
                    let sequence = self.sequence;
                    self.send(vec![ControlMessage::SetClipboard { sequence, text, paste: false }]);
                }
                // Input that did not reach the device is never said done.
                Item::Done(id) => match self.failed.iter().position(|h| *h == hand) {
                    Some(i) => {
                        self.failed.remove(i);
                        let _ = self.events.send(PlatformEvent::InputFailed { id });
                    }
                    None => self.settling.push((now + SETTLE, id)),
                },
            }
        }
    }

    /// Sends what types something. What cannot be typed is pasted, and the rest waits until the
    /// device says it has it.
    fn type_in(&mut self, hand: Hand, sent: Sent, told: Option<Sender<bool>>, now: Instant) {
        match sent {
            Sent::Messages(messages) => {
                let done = self.send(messages);
                self.tell(hand, told, done);
            }
            Sent::Paste(text) => {
                self.sequence += 1;
                let sequence = self.sequence;
                self.pause = Some(Pause::Paste { sequence, until: now + PASTE_WAIT, hand, told });
                if !self.send(vec![ControlMessage::SetClipboard { sequence, text, paste: true }]) {
                    self.paste_ended(false);
                }
            }
        }
    }

    /// A paste reached the device, or did not.
    fn paste_ended(&mut self, done: bool) {
        let Some(Pause::Paste { hand, told, .. }) = self.pause.take_if(|p| matches!(p, Pause::Paste { .. })) else { return };
        self.tell(hand, told, done);
    }

    /// Whether the session took all of it.
    fn send(&self, messages: Vec<ControlMessage>) -> bool {
        messages.is_empty() || self.session.as_ref().is_some_and(|(_, session)| messages.iter().all(|m| session.send(m).is_ok()))
    }

    /// Input was carried out or not: said to who waits for it, else kept for the next
    /// `input_done` of its hand.
    fn tell(&mut self, hand: Hand, told: Option<Sender<bool>>, done: bool) {
        if let Some(told) = told {
            let _ = told.send(done);
        } else if !done && !self.failed.contains(&hand) {
            self.failed.push(hand);
        }
    }

    /// Drops input that cannot be carried out.
    fn fail(&mut self, queued: Queued) {
        match queued.item {
            Item::Done(_) => self.failed.retain(|h| *h != queued.hand),
            Item::Replace(_, told) => self.tell(queued.hand, Some(told), false),
            _ => self.tell(queued.hand, None, false),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::{Shutdown, TcpStream};
    use std::sync::Arc;

    use wire::types::{FormatKind, Mods};

    use super::super::fake::{Answer, Server};
    use super::*;
    use crate::platform::ClipFormat;

    const KEY: &[u8] = &[0, 0, 0, 1, 0x65, 0x88];
    const NEXT: &[u8] = &[0, 0, 0, 1, 0x41, 0x9a];

    /// A phone that runs scrcpy-server as the client sees it: what it is sent is noted, and it
    /// confirms pastes unless told not to.
    #[derive(Default)]
    struct Phone {
        size: (u32, u32),
        silent: bool,
        video: Option<TcpStream>,
        control: Option<TcpStream>,
        noted: Vec<String>,
        /// The options each session was started with.
        started: Vec<String>,
    }

    type Shared = Arc<Mutex<Phone>>;

    impl Phone {
        fn packet(&mut self, flags: u64, data: &[u8]) {
            let header = [&(flags << 61).to_be_bytes()[..], &(data.len() as u32).to_be_bytes(), data].concat();
            let _ = self.video.as_mut().expect("a session").write_all(&header);
        }

        /// The encoder begins: its size, its parameter sets and a key frame.
        fn encode(&mut self) {
            self.resize();
            self.packet(0b01, KEY);
        }

        fn resize(&mut self) {
            let (w, h) = self.size;
            let session = [&((1u64 << 63) | u64::from(w)).to_be_bytes()[..], &h.to_be_bytes()].concat();
            let _ = self.video.as_mut().expect("a session").write_all(&session);
            self.packet(0b10, &[0, 0, 0, 1, 0x67, 0x64, 0, 0, 0, 1, 0x68, 0xee]);
        }

        fn copied(&mut self, text: &str) {
            let message = [&[0u8][..], &(text.len() as u32).to_be_bytes(), text.as_bytes()].concat();
            self.control.as_mut().expect("a session").write_all(&message).unwrap();
        }

        fn die(&mut self) {
            for stream in [self.video.take(), self.control.take()].into_iter().flatten() {
                let _ = stream.shutdown(Shutdown::Both);
            }
        }
    }

    fn bytes<const N: usize>(r: &mut impl Read) -> Option<[u8; N]> {
        let mut b = [0u8; N];
        r.read_exact(&mut b).ok().map(|()| b)
    }

    fn text(r: &mut impl Read) -> Option<String> {
        let mut b = vec![0u8; u32::from_be_bytes(bytes(r)?) as usize];
        r.read_exact(&mut b).ok()?;
        String::from_utf8(b).ok()
    }

    /// Notes one control message and does what the server does for it.
    fn control(phone: &Shared, r: &mut TcpStream) -> Option<()> {
        let mut confirm = None;
        let note = match bytes::<1>(r)?[0] {
            0 => { let b = bytes::<13>(r)?; format!("key {} {}", b[4], if b[0] == 0 { "down" } else { "up" }) }
            1 => format!("text {}", text(r)?),
            2 => { let b = bytes::<31>(r)?; format!("finger {}", ["down", "up", "move"][usize::from(b[0])]) }
            9 => {
                let (sequence, paste) = (bytes::<8>(r)?, bytes::<1>(r)?[0] == 1);
                confirm = Some(sequence);
                format!("{} {}", if paste { "paste" } else { "set" }, text(r)?)
            }
            17 => "reset".into(),
            other => panic!("message {other}"),
        };
        let mut phone = phone.lock().unwrap();
        if note == "reset" {
            phone.encode();
        }
        phone.noted.push(note);
        match confirm.filter(|_| !phone.silent) {
            Some(sequence) => r.write_all(&[&[1u8][..], &sequence].concat()).ok(),
            None => Some(()),
        }
    }

    fn play(phone: Shared) -> impl Fn(&str) -> Answer + Send + Sync {
        move |service| {
            let phone = phone.clone();
            if let Some(line) = service.strip_prefix("shell,v2,raw:CLASSPATH=") {
                phone.lock().unwrap().started.push(line.into());
                return Answer::Hang;
            }
            if service == "sync:" {
                return Answer::Play(Arc::new(|mut stream| {
                    let mut last = [0u8; 4];
                    while &last != b"DONE" {
                        last.rotate_left(1);
                        last[3] = bytes::<1>(&mut stream).unwrap()[0];
                    }
                    let _ = bytes::<4>(&mut stream);
                    stream.write_all(b"OKAY\0\0\0\0").unwrap();
                    while bytes::<1>(&mut stream).is_some() {}
                }));
            }
            Answer::Play(Arc::new(move |mut stream| {
                // The first connection is the video, the second the control socket.
                let first = phone.lock().unwrap().video.is_none();
                if first {
                    stream.write_all(b"\0h264").unwrap();
                    phone.lock().unwrap().video = Some(stream);
                } else {
                    let mut phone_ = phone.lock().unwrap();
                    phone_.control = Some(stream.try_clone().unwrap());
                    phone_.encode();
                    drop(phone_);
                    while control(&phone, &mut stream).is_some() {}
                }
            }))
        }
    }

    struct Rig {
        phone: Shared,
        screen: Screen,
        events: Receiver<PlatformEvent>,
        _server: Server,
        _jar: tempfile::NamedTempFile,
    }

    const LONG: Duration = Duration::from_secs(20);

    fn s() -> String {
        "s".into()
    }

    impl Rig {
        fn new(device: impl Fn(&str) -> Answer + Send + Sync + 'static, phone: Shared) -> Rig {
            let server = Server::start();
            let id = server.plug("SECRET-SERIAL", "device", device);
            let jar = tempfile::NamedTempFile::new().unwrap();
            let path = jar.path().to_path_buf();
            let (tell, events) = channel();
            let display = DisplayInfo { id: "0".into(), x: 0, y: 0, w: 1080, h: 2400, primary: true };
            let screen = Screen::new(adb::Adb::new(server.port).device(adb::Target::TransportId(id)), Arc::new(move || Ok(path.clone())), display, tell);
            screen.forward(Call::DeskClaim { session: s() });
            Rig { phone, screen, events, _server: server, _jar: jar }
        }

        fn phone() -> Rig {
            let phone = Arc::new(Mutex::new(Phone { size: (1080, 2400), ..Phone::default() }));
            Rig::new(play(phone.clone()), phone)
        }

        fn watch(&self) {
            let view = Constraints { w: 1080, h: 2400, max_w: 3840, max_h: 2160, fps: 24, level: 51 };
            self.screen.forward(Call::VideoStart { session: s(), generation: 1, view, display: None, bitrate: 50_000_000, behind: false });
        }

        fn say(&self, text: &str) {
            self.screen.forward(Call::Text { session: s(), text: text.into() });
        }

        fn done(&self, id: &str) {
            self.screen.forward(Call::InputDone { session: s(), id: id.into() });
        }

        /// The next event `pick` takes, others dropped.
        fn until<T>(&self, what: &str, mut pick: impl FnMut(PlatformEvent) -> Option<T>) -> T {
            let deadline = Instant::now() + LONG;
            loop {
                let event = self.events.recv_timeout(deadline.saturating_duration_since(Instant::now())).unwrap_or_else(|_| panic!("no {what}"));
                let event = match event {
                    PlatformEvent::CaptureUpdate { event, .. } => *event,
                    other => other,
                };
                if let Some(found) = pick(event) {
                    return found;
                }
            }
        }

        fn picture(&self, what: &str) -> Vec<u8> {
            self.until(what, |e| match e {
                PlatformEvent::Frame(data) => Some(data.0),
                PlatformEvent::CaptureAvailable(false) => panic!("{what}: unavailable"),
                _ => None,
            })
        }

        fn noted(&self) -> Vec<String> {
            std::mem::take(&mut self.phone.lock().unwrap().noted)
        }
    }

    #[test]
    fn a_viewer_gets_pictures_it_can_decode_through_losses_turns_and_deaths() {
        let rig = Rig::phone();
        rig.watch();
        let size = |e| if let PlatformEvent::EncodedSize { w, h, .. } = e { Some((w, h)) } else { None };
        assert_eq!(rig.until("size", size), (1080, 2400));
        let key = |data: Vec<u8>| data.ends_with(KEY) && data.len() > KEY.len();
        assert!(key(rig.picture("the first picture")), "with its parameter sets");
        assert!(rig.phone.lock().unwrap().started[0].contains("max_size=2400"));
        rig.phone.lock().unwrap().packet(0, NEXT);
        assert_eq!(rig.picture("the next"), NEXT);

        // What the phone sends while the link is behind is dropped; then a key frame comes first.
        rig.screen.forward(Call::NetworkBehind { session: s(), behind: true });
        rig.screen.forward(Call::ClipboardRead { session: s(), gen: 1, format: FormatKind::Text, id: "in order".into(), i: None });
        rig.until("the worker", |e| matches!(e, PlatformEvent::ClipboardFailed { .. }).then_some(()));
        // Its size is told even then, which shows that all before it was taken. No key frame comes
        // with it: one that came late would do, and none would be asked for.
        { let mut phone = rig.phone.lock().unwrap(); phone.packet(0, NEXT); phone.size = (1072, 2400); phone.resize(); }
        assert_eq!(rig.until("size", size), (1072, 2400));
        rig.screen.forward(Call::NetworkBehind { session: s(), behind: false });
        assert!(key(rig.picture("after the link was behind")));
        assert_eq!(rig.noted(), ["reset"]);

        // Turned: the display and the size, then a key frame.
        { let mut phone = rig.phone.lock().unwrap(); phone.size = (2400, 1080); phone.encode(); }
        let turned = |e| if let PlatformEvent::Capturing { current, .. } = e { Some((current.w, current.h)) } else { None };
        assert_eq!(rig.until("the display", turned), (2400, 1080));
        assert_eq!(rig.until("size", size), (2400, 1080));
        assert!(key(rig.picture("the turned picture")));

        // The server dies: it is started again without a word to the viewer.
        rig.phone.lock().unwrap().die();
        assert!(key(rig.picture("a picture of the new session")));
        assert_eq!(rig.phone.lock().unwrap().started.len(), 2);
    }

    #[test]
    fn input_arrives_in_order_and_is_said_done_only_when_it_was() {
        let rig = Rig::phone();
        // Without a viewer, and before there is a session: what is released again is not meant,
        // and not said done.
        rig.say("dropped");
        rig.screen.forward(Call::ReleaseAll { session: s() });
        rig.done("dropped");
        rig.screen.forward(Call::MouseButton { session: s(), button: 0, down: true });
        rig.say("hi");
        rig.say("你好");
        rig.say("!");
        rig.screen.forward(Call::Char { session: s(), ch: "c".into(), mods: Mods { ctrl: true, shift: false, alt: false, meta: false } });
        rig.done("first");
        let answered = |e| if let PlatformEvent::InputDone { id } = e { Some(id) } else { None };
        assert_eq!(rig.until("answer", answered), "first");
        assert_eq!(rig.noted(), ["finger down", "text hi", "paste 你好", "text !", "key 31 down", "key 31 up"]);
        assert!(rig.phone.lock().unwrap().started[0].contains("max_fps=1'"), "nobody watches");

        rig.screen.forward(Call::ReleaseAll { session: s() });
        // An AI client's `ui_act` says who it is first; without that, or once that may not act, nothing is typed.
        assert!(!rig.screen.replace_text("nobody's"));
        rig.screen.forward(Call::AiSessions { sessions: vec!["ai".into()] });
        rig.screen.forward(Call::ReleaseAll { session: "ai".into() });
        assert!(rig.screen.replace_text("é"));
        assert_eq!(rig.noted(), ["finger up", "key 29 down", "key 29 up", "paste é"]);
        assert!(rig.screen.replace_text(""));
        // Keys are said done once sent; the phone reads them a moment later.
        let deadline = Instant::now() + LONG;
        while rig.phone.lock().unwrap().noted.len() < 4 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(rig.noted(), ["key 29 down", "key 29 up", "key 67 down", "key 67 up"]);

        // The phone does not confirm a paste: that is no success, and what follows goes on.
        rig.phone.lock().unwrap().silent = true;
        assert!(!rig.screen.replace_text("é"));
        rig.screen.forward(Call::ReleaseAll { session: s() });
        rig.say("ü");
        rig.done("failed");
        rig.say("after");
        rig.done("last");
        assert_eq!(rig.until("answer", answered), "last");

        // Another session's input is not carried out.
        rig.noted();
        rig.screen.forward(Call::Text { session: "other".into(), text: "no".into() });
        rig.screen.forward(Call::AiSessions { sessions: vec!["ai".into()] });
        rig.screen.forward(Call::Touch { session: "ai".into(), points: vec![wire::types::TouchPoint { id: 0, x: 0.5, y: 0.5 }] });
        rig.screen.forward(Call::Touch { session: "ai".into(), points: Vec::new() });
        rig.screen.forward(Call::InputDone { session: "ai".into(), id: "ai".into() });
        assert_eq!(rig.until("answer", answered), "ai");
        assert_eq!(rig.noted(), ["finger down", "finger up"]);

        // Paused, and going on before its call is over: the rest of that call is not carried out.
        for sessions in [Vec::new(), vec!["ai".into()]] {
            rig.screen.forward(Call::AiSessions { sessions });
        }
        assert!(!rig.screen.replace_text("not any more"));

        // An AI session that ends lets go of what it holds; what it still waited to do is dropped.
        rig.phone.lock().unwrap().silent = true;
        let ai = |text: &str| rig.screen.forward(Call::Text { session: "ai".into(), text: text.into() });
        rig.screen.forward(Call::Touch { session: "ai".into(), points: vec![wire::types::TouchPoint { id: 0, x: 0.5, y: 0.5 }] });
        ai("é");
        ai("dropped");
        rig.screen.forward(Call::AiSessions { sessions: Vec::new() });
        rig.say("the person's");
        rig.done("person");
        assert_eq!(rig.until("answer", answered), "person");
        assert_eq!(rig.noted(), ["finger down", "paste é", "finger up", "text the person's"]);
    }

    #[test]
    fn a_phone_that_hangs_holds_up_no_caller() {
        let rig = Rig::new(|_| Answer::Hang, Shared::default());
        let begun = Instant::now();
        rig.watch();
        rig.say("hi");
        rig.done("never");
        rig.screen.forward(Call::ReleaseAll { session: s() });
        rig.screen.forward(Call::VideoStop { session: s() });
        let events = rig.events;
        drop(rig.screen);
        assert!(begun.elapsed() < Duration::from_secs(1));
        let seen: Vec<_> = events.iter().filter(|e| !matches!(e, PlatformEvent::CaptureUpdate { .. })).collect();
        assert_eq!(seen, [], "the worker is gone, and said nothing was done");
    }

    #[test]
    fn a_browser_shares_the_text_on_the_clipboard() {
        let rig = Rig::phone();
        rig.watch();
        rig.picture("a picture");
        rig.phone.lock().unwrap().copied("not shared");
        // Confirmed on the same socket, so after it.
        rig.say("é");
        rig.done("copied");
        rig.until("answer", |e| matches!(e, PlatformEvent::InputDone { .. }).then_some(()));
        rig.noted();
        rig.screen.forward(Call::ClipboardShare { session: s(), on: true });
        rig.screen.forward(Call::ClipboardAnnounce { session: s(), gen: 1, formats: vec![ClipFormat::of(FormatKind::Text)] });
        let id = rig.until("a request for the text", |e| match e {
            PlatformEvent::ClipboardRender { gen: 1, id, .. } => Some(id),
            PlatformEvent::ClipboardChanged { .. } => panic!("it was copied before sharing began"),
            _ => None,
        });
        rig.screen.forward(Call::ClipboardProvide { session: s(), gen: 1, format: FormatKind::Text, id, text: Some("from the browser".into()), html: None });
        rig.done("set");
        rig.until("answer", |e| matches!(e, PlatformEvent::InputDone { .. }).then_some(()));
        assert_eq!(rig.noted(), ["set from the browser"]);
        rig.phone.lock().unwrap().copied("from the phone");
        let text = rig.until("the phone's text", |e| if let PlatformEvent::ClipboardChanged { text, .. } = e { text } else { None });
        assert_eq!(text, "from the phone");
        // Another viewer takes over: sharing begins anew with it.
        rig.screen.forward(Call::DeskClaim { session: "t".into() });
        rig.screen.forward(Call::ClipboardRead { session: "t".into(), gen: 2, format: FormatKind::Text, id: "r".into(), i: None });
        rig.until("a refusal", |e| matches!(e, PlatformEvent::ClipboardFailed { .. }).then_some(()));
    }
}
