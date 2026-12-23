//! WebDriverAgent running for one device: started when someone opens the device or an AI calls it,
//! started again when it breaks while it is used, and stopped after it has not been used for a
//! while or when the device goes away. Starts that fail wait longer each time before the next one.
//!
//! A simulator's WebDriverAgent is built once and runs on the Mac's loopback. A device on a Mac
//! is built and signed with the person's team, a device on Windows or Linux is started through
//! go-ios (installed and signed beforehand); both are reached through a loopback USB forward.
//!
//! WebDriverAgent asks nobody who they are. Both its servers listen on loopback only
//! (`wda::xcodebuild`), as do the forwards, so nothing on a network reaches them; but while one
//! runs, any program and any user on this computer can drive the device through it. That is why
//! it stops soon after it was last used. A simulator's ports are picked just before
//! WebDriverAgent takes them: if another program takes one first, WebDriverAgent does not start,
//! and the next use picks others.

use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use wda::client::{Screen, Session, Wda};
use wda::usbmux::{Forward, Usbmux};
use wda::xcodebuild::{self, Ports, Target};
use wda::{Error, Problem, WdaCode};

use super::config::{self, Config};
use super::discover::Kind;

/// What MJPEG WebDriverAgent sends: smooth enough to use, half the pixels of the screen.
const STREAM: wda::mjpeg::MjpegSettings = wda::mjpeg::MjpegSettings { framerate: 30, quality: 60, scaling_percent: 50 };
/// How long a started WebDriverAgent may take to answer.
const READY: Duration = Duration::from_secs(60);
/// After a failure the next start waits this long, twice as long after each further one.
const FIRST_PAUSE: Duration = Duration::from_secs(15);
const LONGEST_PAUSE: Duration = Duration::from_secs(300);
/// WebDriverAgent that breaks sooner than this after its start counts as one that did not start.
const STEADY: Duration = Duration::from_secs(60);

/// Whether what a link runs on (xcodebuild or go-ios, the tunnel) still runs. It owns them:
/// dropping it stops them.
pub(super) type Running = Box<dyn FnMut() -> bool + Send>;

/// One running WebDriverAgent and how to reach it. Dropping it stops all of it.
pub(super) struct Link {
    pub session: Session,
    /// The screen upright, in points, and the pixels a point has.
    pub screen: Screen,
    pub mjpeg_url: String,
    /// The device whose screen this Mac can capture over USB, by its UDID.
    pub usb: Option<String>,
    running: Mutex<Running>,
    since: Instant,
}

impl Link {
    /// A session with the WebDriverAgent at `wda_url`, once it answers.
    pub fn open(running: Running, wda_url: &str, mjpeg_url: String, usb: Option<String>) -> wda::Result<Link> {
        let wda = Wda::new(wda_url);
        wda.wait_ready(READY)?;
        let session = wda.create_session()?;
        let mut screen = session.screen()?;
        if screen.size.width > screen.size.height {
            std::mem::swap(&mut screen.size.width, &mut screen.size.height);
        }
        session.configure_mjpeg(&STREAM)?;
        Ok(Link { session, screen, mjpeg_url, usb, running: Mutex::new(running), since: Instant::now() })
    }

    /// The upright screen in pixels.
    pub fn pixels(&self) -> (u32, u32) {
        let px = |points: f64| (points * self.screen.scale).round() as u32;
        (px(self.screen.size.width), px(self.screen.size.height))
    }
}

/// What starting a device's WebDriverAgent needs.
pub(super) struct Start {
    /// The device's id: its build is kept under it.
    pub id: String,
    pub udid: String,
    pub kind: Kind,
    /// The host's folder: the setup is read from it at each start.
    pub dir: PathBuf,
    /// Simulators share one build, made by the first start.
    pub sim_built: Arc<Mutex<bool>>,
}

impl Start {
    pub fn run(&self) -> wda::Result<Link> {
        let cfg = Config::load(&self.dir);
        let work = config::work_dir(&self.dir);
        match &self.kind {
            Kind::Simulator => {
                let project = xcodebuild::source(&work)?;
                let derived = work.join("derived-simulator");
                let target = Target::Simulator { udid: self.udid.clone() };
                {
                    let mut built = self.sim_built.lock().unwrap();
                    if !*built {
                        xcodebuild::build(&project, &target, &derived)?;
                        *built = true;
                    }
                }
                let ports = Ports { wda: free_port()?, mjpeg: free_port()? };
                let mut run = xcodebuild::run(&project, &target, &derived, ports)?;
                let url = |p: u16| format!("http://127.0.0.1:{p}");
                Link::open(Box::new(move || run.is_running()), &url(ports.wda), url(ports.mjpeg), None)
            }
            Kind::MacDevice { .. } => {
                let signing = cfg.signing().ok_or(Error::Problem(Problem::NoTeam))?;
                let project = xcodebuild::source(&work)?;
                let derived = work.join(format!("derived-{}", self.id));
                let target = Target::Device { udid: self.udid.clone(), signing };
                xcodebuild::build(&project, &target, &derived)?;
                let mut run = xcodebuild::run(&project, &target, &derived, Ports::default())?;
                self.over_usb(move || run.is_running(), Some(self.udid.clone()))
            }
            Kind::GoIos { tunnel } => {
                let go_ios = wda::goios::GoIos::installed(&work).ok_or(Error::ToolMissing("go-ios"))?;
                let bundle_prefix = cfg.bundle_prefix.ok_or(Error::Problem(Problem::NoTeam))?;
                let mut tunnel = if *tunnel { Some(go_ios.start_tunnel(&self.udid, &work.join("pair-records"), READY)?) } else { None };
                // go-ios starts what is installed; the team only matters for building it.
                let signing = xcodebuild::Signing { team_id: String::new(), bundle_prefix };
                let mut run = go_ios.run_wda(&Target::Device { udid: self.udid.clone(), signing }, Ports::default())?;
                self.over_usb(move || run.is_running() && tunnel.as_mut().is_none_or(|t| t.is_running()), None)
            }
        }
    }

    /// A link through loopback forwards to WebDriverAgent's two ports on a USB device.
    fn over_usb(&self, mut running: impl FnMut() -> bool + Send + 'static, usb: Option<String>) -> wda::Result<Link> {
        let ports = Ports::default();
        let wda = Forward::start(Usbmux::system(), &self.udid, ports.wda, 0)?;
        let mjpeg = Forward::start(Usbmux::system(), &self.udid, ports.mjpeg, 0)?;
        let (wda_url, mjpeg_url) = (wda.url(), mjpeg.url());
        let forwards = (wda, mjpeg);
        let running = move || {
            let _kept = &forwards;
            running()
        };
        Link::open(Box::new(running), &wda_url, mjpeg_url, usb)
    }
}

/// A loopback port free now, for a simulator's WebDriverAgent (it shares the Mac's ports).
fn free_port() -> std::io::Result<u16> {
    Ok(std::net::TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port())
}

/// Why something asked of a device was not done.
#[derive(Debug, Clone)]
pub(super) enum Failure {
    /// WebDriverAgent is still starting.
    Starting,
    /// WebDriverAgent did not start or broke, or the device went away (None).
    Down(Option<Arc<Error>>),
    /// WebDriverAgent answered that it could not do it.
    Refused(Arc<Error>),
}

struct Failed {
    why: Arc<Error>,
    at: Instant,
    pause: Duration,
}

impl Failed {
    fn waiting(&self) -> bool {
        self.at.elapsed() < self.pause
    }
}

#[derive(Default)]
struct State {
    link: Option<Arc<Link>>,
    starting: bool,
    /// Counts stops: a start that a stop overtook is thrown away.
    stops: u64,
    failed: Option<Failed>,
    /// The upright screen in pixels, from the last link: it stays known after the link stops.
    pixels: Option<(u32, u32)>,
    /// Users that keep the link up while they live (a viewer).
    holds: usize,
    last_used: Option<Instant>,
}

impl State {
    fn fail(&mut self, why: Arc<Error>) {
        let pause = self.failed.as_ref().map_or(FIRST_PAUSE, |f| (f.pause * 2).min(LONGEST_PAUSE));
        self.failed = Some(Failed { why, at: Instant::now(), pause });
    }
}

/// A device's WebDriverAgent, shared by its screen and workspace.
pub(super) struct Connection {
    start: Box<dyn Fn() -> wda::Result<Link> + Send + Sync>,
    /// Held during a start, so that one overtaken by a stop ends before the next begins.
    turn: Mutex<()>,
    state: Mutex<State>,
    changed: Condvar,
    /// Called when a start ends, either way: what the host reports may change.
    notify: Arc<dyn Fn() + Send + Sync>,
}

/// Keeps a connection from idling out while it lives.
pub(super) struct Hold(Arc<Connection>);

impl Drop for Hold {
    fn drop(&mut self) {
        let mut s = self.0.state.lock().unwrap();
        s.holds -= 1;
        s.last_used = Some(Instant::now());
    }
}

impl Connection {
    pub fn new(start: impl Fn() -> wda::Result<Link> + Send + Sync + 'static, notify: Arc<dyn Fn() + Send + Sync>) -> Arc<Connection> {
        Arc::new(Connection { start: Box::new(start), turn: Mutex::default(), state: Mutex::default(), changed: Condvar::new(), notify })
    }

    /// The running link, starting it when there is none and waiting up to `wait` for it. Within
    /// the pause after a failed start this says why that one failed.
    pub fn get(self: &Arc<Self>, wait: Duration) -> Result<Arc<Link>, Failure> {
        let deadline = Instant::now() + wait;
        let mut s = self.state.lock().unwrap();
        s.last_used = Some(Instant::now());
        if s.link.is_none() && !s.starting {
            if let Some(f) = s.failed.as_ref().filter(|f| f.waiting()) {
                return Err(Failure::Down(Some(f.why.clone())));
            }
            s.starting = true;
            let (me, stops) = (self.clone(), s.stops);
            std::thread::Builder::new().name("ios-wda".into()).spawn(move || me.run_start(stops)).expect("spawn the WebDriverAgent start");
        }
        let stops = s.stops;
        loop {
            if s.stops != stops {
                return Err(Failure::Down(None));
            }
            if let Some(link) = &s.link {
                return Ok(link.clone());
            }
            if !s.starting {
                return Err(Failure::Down(s.failed.as_ref().map(|f| f.why.clone())));
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(Failure::Starting);
            }
            s = self.changed.wait_timeout(s, left).unwrap().0;
        }
    }

    /// Does `work` with the running link, as `get` finds it. When it turns out to be broken it is
    /// stopped, so that the next use starts another.
    pub fn with<T>(self: &Arc<Self>, wait: Duration, work: impl FnOnce(&Link) -> wda::Result<T>) -> Result<T, Failure> {
        let link = self.get(wait)?;
        work(&link).map_err(|e| {
            let e = Arc::new(e);
            if matches!(*e, Error::Transport(_) | Error::Wda { code: WdaCode::InvalidSession, .. }) {
                self.broke(&link, e.clone());
                return Failure::Down(Some(e));
            }
            Failure::Refused(e)
        })
    }

    fn run_start(&self, stops: u64) {
        let _turn = self.turn.lock().unwrap();
        if self.state.lock().unwrap().stops != stops {
            return;
        }
        let result = (self.start)();
        {
            let mut s = self.state.lock().unwrap();
            if s.stops != stops {
                return;
            }
            s.starting = false;
            match result {
                Ok(link) => {
                    s.pixels = Some(link.pixels());
                    s.link = Some(Arc::new(link));
                    s.last_used = Some(Instant::now());
                }
                Err(e) => {
                    eprintln!("iOS device: WebDriverAgent did not start: {e}");
                    s.fail(Arc::new(e));
                }
            }
            self.changed.notify_all();
        }
        (self.notify)();
    }

    fn broke(&self, link: &Arc<Link>, why: Arc<Error>) {
        let mut s = self.state.lock().unwrap();
        if !s.link.as_ref().is_some_and(|l| Arc::ptr_eq(l, link)) {
            return;
        }
        eprintln!("iOS device: WebDriverAgent stopped: {why}");
        if link.since.elapsed() < STEADY {
            s.fail(why);
        } else {
            s.failed = None;
        }
        drop_aside(s.link.take());
    }

    /// Lets the next use start at once, whatever failed before: a person opens the device.
    pub fn retry(&self) {
        self.state.lock().unwrap().failed = None;
    }

    /// The running link, if there is one; never starts it.
    pub fn current(&self) -> Option<Arc<Link>> {
        self.state.lock().unwrap().link.clone()
    }

    pub fn hold(self: &Arc<Self>) -> Hold {
        self.state.lock().unwrap().holds += 1;
        Hold(self.clone())
    }

    /// The upright screen's size in pixels, once a link told it.
    pub fn pixels(&self) -> Option<(u32, u32)> {
        self.state.lock().unwrap().pixels
    }

    /// Whether the last start failed and the next one waits, with nobody watching: a viewer is
    /// told by its own session, which goes on trying.
    pub fn failing(&self) -> bool {
        let s = self.state.lock().unwrap();
        s.link.is_none() && s.holds == 0 && s.failed.as_ref().is_some_and(Failed::waiting)
    }

    /// Stops a link whose programs ended, and one that nothing holds and nobody used for `idle`.
    pub fn check(&self, idle: Duration) {
        let Some(link) = self.current() else { return };
        if !(link.running.lock().unwrap())() {
            return self.broke(&link, Arc::new(Error::Transport("its program ended".into())));
        }
        let mut s = self.state.lock().unwrap();
        if s.holds == 0 && s.last_used.is_none_or(|t| t.elapsed() > idle) {
            s.failed = None;
            drop_aside(s.link.take());
        }
    }

    /// The device went away: stops the link, or the start under way as soon as it ends.
    pub fn stop(&self) {
        let mut s = self.state.lock().unwrap();
        s.stops += 1;
        s.starting = false;
        s.failed = None;
        drop_aside(s.link.take());
        self.changed.notify_all();
    }
}

/// Stopping its programs takes a moment, which no caller waits for.
fn drop_aside(link: Option<Arc<Link>>) {
    if let Some(link) = link {
        std::thread::spawn(move || drop(link));
    }
}

#[cfg(test)]
mod tests {
    use super::super::fake::Fake;
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const SOON: Duration = Duration::from_secs(10);

    /// A connection whose starts give what `start` does, and how often it was started and told.
    fn connection(start: impl Fn(usize) -> wda::Result<Link> + Send + Sync + 'static) -> (Arc<Connection>, Arc<[AtomicUsize; 2]>) {
        let counts = Arc::new([AtomicUsize::new(0), AtomicUsize::new(0)]);
        let (starts, told) = (counts.clone(), counts.clone());
        let conn = Connection::new(move || start(starts[0].fetch_add(1, Ordering::SeqCst)), Arc::new(move || { told[1].fetch_add(1, Ordering::SeqCst); }));
        (conn, counts)
    }

    fn no_team(_: usize) -> wda::Result<Link> {
        Err(Error::Problem(Problem::NoTeam))
    }

    #[test]
    fn failed_starts_wait_longer_each_time_unless_a_person_asks() {
        let (conn, counts) = connection(no_team);
        for pause in [15, 30, 60, 120, 240, 300, 300] {
            assert!(matches!(conn.get(SOON), Err(Failure::Down(Some(e))) if e.problem() == Some(Problem::NoTeam)));
            assert!(conn.failing() && conn.current().is_none());
            let started = counts[0].load(Ordering::SeqCst);
            assert!(conn.get(SOON).is_err());
            assert_eq!(counts[0].load(Ordering::SeqCst), started, "nothing starts within the pause");
            let mut s = conn.state.lock().unwrap();
            let failed = s.failed.as_mut().unwrap();
            assert_eq!(failed.pause, Duration::from_secs(pause));
            failed.at -= failed.pause;
        }
        assert!(!conn.failing(), "after the pause the device may be opened again");
        assert!(conn.get(SOON).is_err());
        conn.retry();
        let started = counts[0].load(Ordering::SeqCst);
        assert!(conn.get(SOON).is_err());
        assert_eq!(counts[0].load(Ordering::SeqCst), started + 1);
        let hold = conn.hold();
        assert!(!conn.failing(), "a viewer's session goes on");
        drop(hold);
        assert_eq!(conn.state.lock().unwrap().failed.as_ref().unwrap().pause, FIRST_PAUSE);
    }

    #[test]
    fn a_broken_link_is_replaced_and_an_idle_one_stops() {
        let fake = Fake::start();
        let (conn, counts) = {
            let fake = fake.clone();
            connection(move |_| fake.link())
        };
        let screen = conn.with(SOON, |link| Ok(link.pixels())).unwrap();
        assert_eq!((screen, conn.pixels()), ((1170, 2532), Some((1170, 2532))));
        assert!(matches!(conn.with(SOON, |_| Err::<(), _>(Error::Wda { code: WdaCode::InvalidArgument, message: String::new() })), Err(Failure::Refused(_))));
        assert!(conn.current().is_some(), "a refusal says nothing about the link");

        assert!(matches!(conn.with(SOON, |_| Err::<(), _>(Error::Transport("reset".into()))), Err(Failure::Down(Some(_)))));
        assert!(conn.current().is_none() && conn.failing(), "one that breaks at once counts as failed");
        conn.retry();
        conn.get(SOON).unwrap();
        fake.stop_program();
        conn.check(SOON);
        assert!(conn.current().is_none(), "its program ended");
        conn.retry();
        conn.get(SOON).unwrap();
        assert_eq!(counts[0].load(Ordering::SeqCst), 3);

        let hold = conn.hold();
        conn.check(Duration::ZERO);
        assert!(conn.current().is_some(), "a viewer holds it");
        drop(hold);
        std::thread::sleep(Duration::from_millis(5));
        conn.check(SOON);
        assert!(conn.current().is_some(), "used lately");
        conn.check(Duration::ZERO);
        assert!(conn.current().is_none());
        assert_eq!(conn.pixels(), Some((1170, 2532)), "the screen stays known");
    }

    #[test]
    fn a_stop_during_a_start_throws_its_result_away() {
        let fake = Fake::start();
        let gate = Arc::new(Mutex::new(()));
        let (conn, counts) = {
            let (fake, gate) = (fake.clone(), gate.clone());
            connection(move |_| {
                drop(gate.lock().unwrap());
                fake.link()
            })
        };
        let closed = gate.lock().unwrap();
        let waiting = { let conn = conn.clone(); std::thread::spawn(move || conn.get(SOON).err()) };
        while counts[0].load(Ordering::SeqCst) == 0 {
            std::thread::sleep(Duration::from_millis(5));
        }
        conn.stop();
        assert!(matches!(waiting.join().unwrap(), Some(Failure::Down(None))), "whoever waited is told");
        assert!(matches!(conn.get(Duration::from_millis(20)), Err(Failure::Starting)), "it waits for the first start to end");
        conn.stop();
        drop(closed);
        while counts[1].load(Ordering::SeqCst) == 0 {
            // Both overtaken starts end without a result; the next one gives the link.
            assert!(conn.get(SOON).is_ok(), "the device came back");
        }
        assert_eq!(counts[0].load(Ordering::SeqCst), 2, "the one overtaken before its turn never ran");
    }
}
