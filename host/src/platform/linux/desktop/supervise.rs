//! The desktop's life: Xvfb, then its session bus, Openbox, the Deskway Shell and the input
//! method, started on request and watched by one thread. None of them can take the host down.
//! Xvfb ending ends the session's programs, and the session starts again after a growing pause;
//! another program ending is started again by itself, with the windows left as they are.
//!
//! Nothing here waits for the supervisor but a caller that asks to (`open`): a request is
//! queued, and the encoder's download has a thread of its own, so a stop, an AI Stop and the
//! host's end are never held up by it.
//!
//! The running display is published here (and only here) for the capture, input, clipboard and
//! window connections, which open on their own threads.

use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};

use super::auth;
use super::control;
use super::processes::{self, Ending, Env};
use super::resolution::{self, Follow};
use super::session::Paths;
use super::setup;
use super::x11::{Display, Endpoint};
use crate::platform::linux::openh264;
use crate::platform::Call;

/// A run at least this long counts as a success: the next failure waits the shortest pause.
const STABLE: Duration = Duration::from_secs(60);
const FIRST_PAUSE: Duration = Duration::from_secs(1);
const LONGEST_PAUSE: Duration = Duration::from_secs(60);
/// How long the session bus may take to listen.
const BUS_READY: Duration = Duration::from_secs(5);
/// How often the processes are looked at while the desktop runs.
const TICK: Duration = Duration::from_millis(250);

/// What a person can set: the screen size, and whether it follows the desk holder's viewport.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Config {
    pub size: (u32, u32),
    pub adaptive: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config { size: resolution::DEFAULT, adaptive: false }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Status {
    /// These packages must be installed first (`scripts/install-linux-desktop.sh`), or
    /// Cisco's H.264 encoder could not be downloaded (`codec`: why). Nothing retries by itself:
    /// the next `start`, or the next use of the screen after a pause, tries again.
    NeedsSetup { missing: Vec<String>, codec: Option<String> },
    Stopped,
    Starting,
    Running { display: u32, size: (u32, u32) },
    /// The desktop ended or would not start; it starts again after a pause.
    Restarting { failures: u32, reason: String },
}

/// The session running now: its display, and what its programs are started with.
static PUBLISHED: Mutex<Option<(Endpoint, Env)>> = Mutex::new(None);
type Watcher = (u64, Box<dyn Fn() + Send>);
static WATCHERS: Mutex<Vec<Watcher>> = Mutex::new(Vec::new());

/// The display running now, if any.
pub(super) fn endpoint() -> Option<Endpoint> {
    PUBLISHED.lock().unwrap().as_ref().map(|(endpoint, _)| endpoint.clone())
}

/// What a program is started with on the desktop running now, if any.
pub(in crate::platform::linux) fn env() -> Option<Env> {
    PUBLISHED.lock().unwrap().as_ref().map(|(_, env)| env.clone())
}

/// The display came, went or changed size: the watchers are told (`DisplayWatch`).
fn displays_changed() {
    for (_, f) in WATCHERS.lock().unwrap().iter() {
        f();
    }
}

fn publish(session: Option<(Endpoint, Env)>) {
    *PUBLISHED.lock().unwrap() = session;
    displays_changed();
}

/// The platform's notice that displays changed, as the capture loop takes it: the virtual
/// display started, stopped or changed size.
pub struct DisplayWatch(u64);

impl DisplayWatch {
    pub fn start(f: impl Fn() + Send + 'static) -> DisplayWatch {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        WATCHERS.lock().unwrap().push((id, Box::new(f)));
        DisplayWatch(id)
    }
}

impl Drop for DisplayWatch {
    fn drop(&mut self) {
        WATCHERS.lock().unwrap().retain(|(id, _)| *id != self.0);
    }
}

/// Pauses between attempts: doubling from a second to a minute, from a second again after a
/// run that lasted.
#[derive(Default)]
struct Backoff {
    failures: u32,
}

impl Backoff {
    /// The pause before the next attempt, after one that ran for `ran`.
    fn failed(&mut self, ran: Duration) -> Duration {
        if ran >= STABLE {
            self.failures = 0;
        }
        self.failures += 1;
        FIRST_PAUSE.saturating_mul(1 << (self.failures - 1).min(6)).min(LONGEST_PAUSE)
    }
}

/// Answered once the desktop runs, or with why it does not.
type Opened = Sender<Result<(), String>>;

enum Op {
    /// A person asked for it: now, whatever pause a failure left.
    Start,
    /// A session or an AI client needs it: after that pause.
    Open(Option<Opened>),
    Stop,
    Restart,
    Configure(Config),
    Viewport(u32, u32),
    /// The encoder is installed, or why not.
    Codec(Result<()>),
    /// The desktop is dropped.
    End,
}

/// The virtual desktop: one per host process (it publishes the one display the capture,
/// input and clipboard use). Dropping it ends the desktop.
pub struct VirtualDesktop {
    ops: Sender<Op>,
    status: Arc<Mutex<Status>>,
    dir: PathBuf,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl VirtualDesktop {
    /// Its supervisor, idle until `start`. `dir` holds its configuration, authorization and
    /// log; the host user alone can read it.
    pub fn new(dir: PathBuf, config: Config) -> VirtualDesktop {
        let (ops, rx) = channel();
        let status = Arc::new(Mutex::new(Status::Stopped));
        let mut supervisor = Supervisor::new(dir.clone(), config, status.clone(), ops.clone());
        let thread = std::thread::Builder::new().name("virtual desktop".into()).spawn(move || supervisor.run(rx)).expect("spawn the virtual desktop's supervisor");
        VirtualDesktop { ops, status, dir, thread: Some(thread) }
    }

    fn send(&self, op: Op) {
        let _ = self.ops.send(op);
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    /// Starts the desktop, or reports in `status` which packages it needs.
    pub fn start(&self) {
        self.send(Op::Start);
    }

    pub fn stop(&self) {
        self.send(Op::Stop);
    }

    pub fn restart(&self) {
        self.send(Op::Restart);
    }

    /// Takes the settings: a size now if the desktop runs, and for its next start.
    pub fn configure(&self, config: Config) {
        self.send(Op::Configure(config));
    }

    /// Starts the desktop for a program an AI client opens, and waits until it runs, at most
    /// `timeout`; or says why it does not.
    pub fn open(&self, timeout: Duration) -> Result<(), String> {
        let (tx, rx) = channel();
        self.send(Op::Open(Some(tx)));
        rx.recv_timeout(timeout).unwrap_or_else(|_| Err("the virtual desktop is still starting".into()))
    }

    /// Takes what the `desktop` command saved (`control`): the settings, and a start, stop or
    /// restart asked for. It never waits: it runs on the thread that hears the host's signals.
    pub fn apply_saved(&self) {
        self.configure(control::load_config(&self.dir));
        match control::take_request(&self.dir) {
            Some(control::Request::Start) => self.start(),
            Some(control::Request::Stop) => self.stop(),
            Some(control::Request::Restart) => self.restart(),
            None => {}
        }
    }

    /// Starts the desktop when a call opens its screen (`opens`), and passes the desk holder's
    /// view on, which the screen follows when that is set: `call` was obeyed
    /// (`platform::local`), so several viewers never pull the size each their own way.
    pub fn follow(&self, call: &Call, owner: Option<&str>) {
        if opens(call, owner) && !matches!(self.status(), Status::Running { .. } | Status::Starting) {
            self.send(Op::Open(None));
        }
        match call {
            Call::ViewConstraints { w, h, .. } => self.send(Op::Viewport(*w, *h)),
            Call::VideoStart { session, view, .. } if owner == Some(session.as_str()) => self.send(Op::Viewport(view.w, view.h)),
            _ => {}
        }
    }

    /// Whether a desk session can be taken now: the desktop's packages are still installed.
    /// A stopped desktop starts when the desk is claimed, so it can.
    pub fn can_host(&self) -> bool {
        !matches!(self.status(), Status::NeedsSetup { ref missing, .. } if !missing.is_empty())
    }
}

/// Whether a call may start a stopped desktop: someone opens its screen, or an AI client acts
/// on it. A preview, a screenshot and the input of a page left open never undo `desktop stop`.
fn opens(call: &Call, owner: Option<&str>) -> bool {
    match call {
        Call::DeskClaim { .. } | Call::VideoStart { .. } => true,
        // What ends an input, not one.
        Call::ReleaseAll { .. } | Call::InputDone { .. } | Call::PointerDisplay { .. } => false,
        _ => call.is_input() && call.held_by() != owner,
    }
}

impl Drop for VirtualDesktop {
    fn drop(&mut self) {
        self.send(Op::End);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// One of the session's programs after Xvfb.
struct Helper {
    name: &'static str,
    child: Option<Child>,
    started: Instant,
    backoff: Backoff,
    /// Ended: started again then.
    retry_at: Option<Instant>,
}

impl Helper {
    fn start(name: &'static str, env: &Env) -> Helper {
        let mut helper = Helper { name, child: None, started: Instant::now(), backoff: Backoff::default(), retry_at: None };
        helper.spawn(env);
        helper
    }

    fn spawn(&mut self, env: &Env) {
        self.started = Instant::now();
        self.retry_at = None;
        match env.spawn(self.name) {
            Ok(child) => self.child = Some(child),
            Err(e) => {
                eprintln!("virtual desktop: {e:#}");
                self.retry_at = Some(Instant::now() + self.backoff.failed(Duration::ZERO));
            }
        }
    }

    /// Notices that it ended, and starts it again when its pause is over.
    fn watch(&mut self, env: &Env) {
        if let Some(Ok(Some(exit))) = self.child.as_mut().map(Child::try_wait) {
            let pause = self.backoff.failed(self.started.elapsed());
            eprintln!("virtual desktop: {} ended ({exit}); starting it again in {pause:?}", self.name);
            self.child = None;
            self.retry_at = Some(Instant::now() + pause);
        }
        if self.retry_at.is_some_and(|at| Instant::now() >= at) {
            self.spawn(env);
        }
    }
}

/// A running desktop.
struct Session {
    xvfb: Child,
    started: Instant,
    /// The supervisor's own connection, for resolution changes.
    display: Display,
    helpers: Vec<Helper>,
    env: Env,
}

struct Supervisor {
    dir: PathBuf,
    config: Config,
    status: Arc<Mutex<Status>>,
    ops: Sender<Op>,
    session: Option<Session>,
    /// Asked to run: a desktop that ends starts again.
    wanted: bool,
    backoff: Backoff,
    /// A failure's pause: nothing but a person's `start` starts the desktop before then.
    pause_until: Option<Instant>,
    /// The encoder is being installed, on a thread of its own.
    installing: bool,
    /// The encoder was installed and checked for the start that is due.
    codec: bool,
    /// Callers waiting for the desktop to run.
    waiting: Vec<Opened>,
    follow: Follow,
    /// Counts status changes, so the `desktop` command sees a change it waits for.
    serial: u64,
}

impl Supervisor {
    fn new(dir: PathBuf, config: Config, status: Arc<Mutex<Status>>, ops: Sender<Op>) -> Supervisor {
        Supervisor {
            dir, config, status, ops, session: None, wanted: false, backoff: Backoff::default(), pause_until: None,
            installing: false, codec: false, waiting: Vec::new(), follow: Follow::default(), serial: 0,
        }
    }

    /// The status, here and in the state file the `desktop` command reads; who waits for the
    /// desktop hears where it ended up.
    fn set_status(&mut self, status: Status) {
        self.serial += 1;
        if let Err(e) = control::write_state(&self.dir, &control::State { serial: self.serial, status: status.clone() }) {
            eprintln!("virtual desktop: cannot record its state: {e:#}");
        }
        if let Some(answer) = opened(&status) {
            for waiting in self.waiting.drain(..) {
                let _ = waiting.send(answer.clone());
            }
        }
        *self.status.lock().unwrap() = status;
    }

    fn run(&mut self, ops: Receiver<Op>) {
        self.set_status(Status::Stopped);
        loop {
            let deadline = [
                self.session.as_ref().map(|_| Instant::now() + TICK),
                self.follow.due_at().filter(|_| self.session.is_some() && self.config.adaptive),
                self.start_due(),
            ].into_iter().flatten().min();
            let op = match deadline {
                Some(at) => ops.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => ops.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            match op {
                Ok(Op::End) | Err(RecvTimeoutError::Disconnected) => break,
                Ok(op) => self.op(op),
                Err(RecvTimeoutError::Timeout) => {}
            }
            self.tick();
        }
        self.end_session();
    }

    /// When a start that is wanted is due.
    fn start_due(&self) -> Option<Instant> {
        (self.wanted && self.session.is_none() && !self.installing).then(|| self.pause_until.unwrap_or_else(Instant::now))
    }

    fn op(&mut self, op: Op) {
        match op {
            Op::Start => {
                self.wanted = true;
                self.pause_until = None;
            }
            Op::Open(reply) => {
                self.wanted = true;
                let status = self.status.lock().unwrap().clone();
                match (reply, opened(&status)) {
                    // Running, or a failure's pause is not over: what it is, now.
                    (Some(reply), Some(answer)) if self.session.is_some() || self.pause_until.is_some_and(|at| Instant::now() < at) => drop(reply.send(answer)),
                    (Some(reply), _) => self.waiting.push(reply),
                    (None, _) => {}
                }
            }
            Op::Stop => {
                self.wanted = false;
                self.pause_until = None;
                self.end_session();
                self.set_status(Status::Stopped);
            }
            Op::Restart => {
                self.end_session();
                self.wanted = true;
                self.pause_until = None;
                self.backoff = Backoff::default();
            }
            Op::Configure(config) => {
                // While following, the size is the viewport's; the saved one is only where it
                // starts from.
                let size = if config.adaptive { self.config.size } else { config.size };
                if let Err(e) = self.resize(size) {
                    eprintln!("virtual desktop: {e:#}");
                } else {
                    if !config.adaptive {
                        self.follow = Follow::default();
                    }
                    self.config = Config { size, ..config };
                }
            }
            Op::Viewport(w, h) => self.follow.viewport(w, h, Instant::now()),
            Op::Codec(result) => {
                self.installing = false;
                match result {
                    Ok(()) => self.codec = true,
                    // Stopped meanwhile: the next start tries again.
                    Err(_) if !self.wanted => {}
                    Err(e) => {
                        eprintln!("virtual desktop: {e:#}");
                        self.wanted = false;
                        self.pause_until = Some(Instant::now() + self.backoff.failed(Duration::ZERO));
                        self.set_status(Status::NeedsSetup { missing: Vec::new(), codec: Some(format!("{e:#}")) });
                    }
                }
            }
            Op::End => unreachable!("ends `run`"),
        }
    }

    fn resize(&mut self, size: (u32, u32)) -> Result<()> {
        ensure!(size == resolution::fit(size.0, size.1), "{}x{} is not a size the desktop takes (multiples of 8, {}x{} to {}x{})", size.0, size.1, resolution::MIN.0, resolution::MIN.1, resolution::MAX.0, resolution::MAX.1);
        let Some(session) = &self.session else { return Ok(()) };
        if matches!(*self.status.lock().unwrap(), Status::Running { size: now, .. } if now == size) {
            return Ok(());
        }
        resolution::set(&session.display, size)?;
        self.set_status(Status::Running { display: session.display.endpoint.display, size });
        displays_changed();
        Ok(())
    }

    /// Looks after the processes: a desktop that ended, a program that ended, a start that is
    /// due, a viewport that settled.
    fn tick(&mut self) {
        if self.session.is_some() {
            self.watch_session();
            if self.session.is_some() && self.config.adaptive {
                self.follow_viewport();
            }
        } else if self.start_due().is_some_and(|at| Instant::now() >= at) {
            self.start();
        }
    }

    fn watch_session(&mut self) {
        let Some(session) = &mut self.session else { return };
        if let Ok(Some(exit)) = session.xvfb.try_wait() {
            let ran = session.started.elapsed();
            self.end_session();
            self.failed(format!("Xvfb ended ({exit})"), ran);
            return;
        }
        for helper in &mut session.helpers {
            helper.watch(&session.env);
        }
    }

    fn follow_viewport(&mut self) {
        if let Some(size) = self.follow.take(Instant::now(), self.config.size) {
            match self.resize(size) {
                Ok(()) => self.config.size = size,
                Err(e) => eprintln!("virtual desktop: cannot follow the viewport to {}x{}: {e:#}", size.0, size.1),
            }
        }
    }

    /// A start that is due: the encoder first (downloaded from Cisco the first time, checked
    /// every time), then the session.
    fn start(&mut self) {
        self.pause_until = None;
        let missing = setup::missing(|p| setup::find(p).is_some());
        if !missing.is_empty() {
            self.wanted = false;
            self.set_status(Status::NeedsSetup { missing: missing.into_iter().map(String::from).collect(), codec: None });
            return;
        }
        if let Err(e) = control::private_dir(&self.dir) {
            return self.failed(format!("{e:#}"), Duration::ZERO);
        }
        if *self.status.lock().unwrap() != Status::Starting {
            self.set_status(Status::Starting);
        }
        if !std::mem::take(&mut self.codec) {
            self.installing = true;
            let (dir, ops) = (codec_dir(&self.dir), self.ops.clone());
            std::thread::spawn(move || ops.send(Op::Codec(openh264::install(&dir))));
            return;
        }
        let started = Instant::now();
        match self.start_session() {
            Ok(session) => {
                let (display, size) = (session.display.endpoint.display, self.config.size);
                eprintln!("virtual desktop: running on :{display} at {}x{}", size.0, size.1);
                publish(Some((session.display.endpoint.clone(), session.env.clone())));
                self.session = Some(session);
                self.set_status(Status::Running { display, size });
            }
            Err(e) => self.failed(format!("{e:#}"), started.elapsed()),
        }
    }

    fn failed(&mut self, reason: String, ran: Duration) {
        let pause = self.backoff.failed(ran);
        eprintln!("virtual desktop: {reason}; starting again in {pause:?}");
        self.pause_until = Some(Instant::now() + pause);
        self.set_status(Status::Restarting { failures: self.backoff.failures, reason });
    }

    fn start_session(&mut self) -> Result<Session> {
        let paths = Paths::new(&self.dir);
        paths.write()?;
        let cookie = auth::new_cookie()?;
        auth::write(&paths.xauthority, &cookie)?;
        let (xvfb, display) = processes::start_xvfb(&paths)?;
        let xvfb = Ending::new(xvfb);
        let display = Display::connect(&Endpoint { display, cookie })?;
        if self.config.size != resolution::MAX {
            resolution::set(&display, self.config.size)?;
        }
        let env = Env::new(display.endpoint.display, paths);
        let mut names = env.helpers();
        // The bus comes first: the other programs look for it as they start.
        let bus = Helper::start(names.next().expect("the bus"), &env);
        let until = Instant::now() + BUS_READY;
        while !env.paths.bus.exists() {
            if Instant::now() >= until {
                bus.child.into_iter().for_each(processes::end);
                anyhow::bail!("the session bus did not start");
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let helpers = std::iter::once(bus).chain(names.map(|name| Helper::start(name, &env))).collect();
        Ok(Session { xvfb: xvfb.keep(), started: Instant::now(), display, helpers, env })
    }

    /// Ends the session's programs, then Xvfb, and withdraws the display.
    fn end_session(&mut self) {
        let Some(session) = self.session.take() else { return };
        publish(None);
        session.helpers.into_iter().rev().filter_map(|h| h.child).for_each(processes::end);
        processes::end(session.xvfb);
        session.env.paths.clear_runtime();
    }
}

/// What a caller waiting for the desktop hears of a status: that it runs, why it does not, or
/// nothing yet.
fn opened(status: &Status) -> Option<Result<(), String>> {
    match status {
        Status::Running { .. } => Some(Ok(())),
        Status::Starting => None,
        Status::Stopped => Some(Err("the virtual desktop was stopped".into())),
        Status::NeedsSetup { codec: Some(why), .. } => Some(Err(format!("the virtual desktop cannot start: {why}"))),
        Status::NeedsSetup { missing, .. } => Some(Err(format!("the virtual desktop needs these packages: {}", missing.join(" ")))),
        Status::Restarting { reason, .. } => Some(Err(format!("the virtual desktop ended and starts again shortly: {reason}"))),
    }
}

/// Where Cisco's library is kept: beside the desktop's other files, the host user's alone.
pub(super) fn codec_dir(dir: &Path) -> PathBuf {
    dir.join("openh264")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pauses_double_to_a_minute_and_start_again_after_a_lasting_run() {
        let mut b = Backoff::default();
        let pauses: Vec<u64> = (0..9).map(|_| b.failed(Duration::from_secs(5)).as_secs()).collect();
        assert_eq!(pauses, [1, 2, 4, 8, 16, 32, 60, 60, 60]);
        assert_eq!(b.failed(STABLE).as_secs(), 1, "a run that lasted starts the pauses over");
    }

    #[test]
    fn only_opening_the_screen_or_an_ai_clients_input_starts_a_stopped_desktop() {
        let s = || "s".to_string();
        let key = Call::Key { session: s(), code: "KeyA".into(), down: true };
        let cases = [
            (Call::DeskClaim { session: s() }, Some("s"), true),
            (Call::VideoStart { session: s(), generation: 1, view: Default::default(), display: None, bitrate: 1, behind: false }, Some("s"), true),
            (key.clone(), None, true),
            (key.clone(), Some("person"), true),
            (key, Some("s"), false),
            (Call::ReleaseAll { session: s() }, None, false),
            (Call::InputDone { session: s(), id: "i".into() }, None, false),
            (Call::Thumbnails { on: true }, None, false),
            (Call::Snapshot { id: "i".into(), display: None, max: 320 }, None, false),
            (Call::ViewConstraints { session: s(), w: 1, h: 1, max_w: 0, max_h: 0, fps: 0, level: 0 }, Some("s"), false),
        ];
        for (call, owner, want) in cases {
            assert_eq!(opens(&call, owner), want, "{call:?} with {owner:?} at the desk");
        }
    }

    /// A supervisor with nothing running, as the thread would drive it.
    fn supervisor() -> (Supervisor, Receiver<Op>) {
        let dir = std::env::temp_dir().join(format!("deskway-supervise-{}-{:?}", std::process::id(), std::thread::current().id()));
        let (ops, rx) = channel();
        (Supervisor::new(dir, Config::default(), Arc::new(Mutex::new(Status::Stopped)), ops), rx)
    }

    #[test]
    fn a_failures_pause_holds_for_everyone_but_a_person() {
        let (mut s, _rx) = supervisor();
        s.wanted = true;
        s.failed("Xvfb ended".into(), Duration::ZERO);
        let pause = s.pause_until;
        assert!(pause.is_some() && s.start_due() == pause);
        let (tx, rx) = channel();
        s.op(Op::Open(Some(tx)));
        assert_eq!(s.start_due(), pause, "opening waits the pause out");
        assert!(rx.try_recv().unwrap().unwrap_err().contains("Xvfb ended"), "and says why at once");
        s.op(Op::Start);
        assert!(s.start_due().unwrap() <= Instant::now());
        s.op(Op::Stop);
        assert_eq!(s.start_due(), None);
        let _ = std::fs::remove_dir_all(&s.dir);
    }

    #[test]
    fn a_download_that_fails_waits_to_be_asked_again_and_a_stop_ends_the_wait() {
        let (mut s, _rx) = supervisor();
        let (tx, rx) = channel();
        s.op(Op::Open(Some(tx)));
        s.installing = true;
        assert_eq!(s.start_due(), None, "one download at a time");
        s.op(Op::Codec(Err(anyhow::anyhow!("offline"))));
        assert!(rx.try_recv().unwrap().unwrap_err().contains("offline"));
        assert!(matches!(*s.status.lock().unwrap(), Status::NeedsSetup { codec: Some(_), .. }));
        assert_eq!(s.start_due(), None, "nothing retries by itself");
        s.op(Op::Open(None));
        assert!(s.start_due().unwrap() > Instant::now(), "the next use tries again after the pause");
        // Stopped while it downloads: its end starts nothing and changes no status.
        s.installing = true;
        s.op(Op::Stop);
        s.op(Op::Codec(Ok(())));
        assert_eq!((s.start_due(), s.status.lock().unwrap().clone()), (None, Status::Stopped));
        let _ = std::fs::remove_dir_all(&s.dir);
    }

    #[test]
    fn watchers_hear_of_display_changes_until_dropped() {
        let heard = Arc::new(AtomicU64::new(0));
        let h = heard.clone();
        let watch = DisplayWatch::start(move || {
            h.fetch_add(1, Ordering::Relaxed);
        });
        displays_changed();
        drop(watch);
        displays_changed();
        assert_eq!(heard.load(Ordering::Relaxed), 1);
    }
}
