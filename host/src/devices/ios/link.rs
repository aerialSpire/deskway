//! WebDriverAgent running for one device, started when the device is first used and stopped
//! after it has not been used for a while or when the device goes away.
//!
//! A simulator's WebDriverAgent is built once and runs on the Mac's loopback. A device on a Mac
//! is built and signed with the person's team, a device on Windows or Linux is started through
//! go-ios (installed and signed beforehand); both are reached through a loopback USB forward.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use wda::client::{Screen, Session, Wda};
use wda::usbmux::{Forward, Usbmux};
use wda::xcodebuild::{self, Ports, Target, WdaRun};

use super::config::{self, Config};
use super::discover::Kind;

/// What MJPEG WebDriverAgent sends: smooth enough to use, half the pixels of the screen.
const STREAM: wda::mjpeg::MjpegSettings = wda::mjpeg::MjpegSettings { framerate: Some(30), quality: Some(60), scaling_percent: Some(50) };
/// How long a started WebDriverAgent may take to answer.
const READY: Duration = Duration::from_secs(60);

/// One running WebDriverAgent and what reaches it. Dropping it stops all of it.
pub(super) struct Link {
    pub session: Session,
    /// The screen in points, and the pixels a point has.
    pub screen: Screen,
    stop: Arc<AtomicBool>,
    _run: WdaRun,
    _forwards: Vec<Forward>,
    _tunnel: Option<wda::Service>,
}

impl Drop for Link {
    fn drop(&mut self) {
        // The screen reader ends and takes its feed out of the capture table.
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// A loopback port free now, for a simulator's WebDriverAgent (it shares the Mac's ports).
fn free_port() -> Result<u16> {
    Ok(std::net::TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port())
}

/// What starting a device's WebDriverAgent needs.
pub(super) struct Start {
    /// The device's id: its screen's feed is found under it.
    pub id: String,
    pub udid: String,
    pub kind: Kind,
    /// The host's folder: the setup is read from it at each start.
    pub dir: PathBuf,
    /// Simulators share one build, made by the first start.
    pub sim_built: Arc<Mutex<bool>>,
}

impl Start {
    fn run(&self) -> Result<Link> {
        let cfg = Config::load(&self.dir);
        let work = config::work_dir(&self.dir);
        let (run, wda_url, mjpeg_url, forwards, tunnel) = match &self.kind {
            Kind::Simulator => {
                let project = wda::artifact::wda_source(&work)?;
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
                let run = xcodebuild::run(&project, &target, &derived, ports)?;
                let url = |p: u16| format!("http://127.0.0.1:{p}");
                (run, url(ports.wda), url(ports.mjpeg), Vec::new(), None)
            }
            Kind::MacDevice { .. } => {
                let signing = cfg.signing().ok_or(wda::Error::Problem(wda::Problem::NoTeam))?;
                let project = wda::artifact::wda_source(&work)?;
                let derived = work.join(format!("derived-{}", self.id));
                let target = Target::Device { udid: self.udid.clone(), signing, loopback_only: true };
                xcodebuild::build(&project, &target, &derived)?;
                let run = xcodebuild::run(&project, &target, &derived, Ports::default())?;
                let (forwards, wda_url, mjpeg_url) = forward(&self.udid)?;
                (run, wda_url, mjpeg_url, forwards, None)
            }
            Kind::GoIos { tunnel } => {
                let go_ios = wda::goios::GoIos::installed(&work).context("go-ios is not installed: run deskway-host ios setup --go-ios")?;
                let bundle_prefix = cfg.bundle_prefix.clone().ok_or(wda::Error::Problem(wda::Problem::NoTeam))?;
                let tunnel = if *tunnel { Some(go_ios.start_tunnel(&self.udid, &work.join("pair-records"), READY)?) } else { None };
                // go-ios starts what is installed; the team only matters for building it.
                let signing = wda::xcodebuild::Signing { team_id: String::new(), bundle_prefix };
                let target = Target::Device { udid: self.udid.clone(), signing, loopback_only: true };
                let run = go_ios.run_wda(&target, Ports::default())?;
                let (forwards, wda_url, mjpeg_url) = forward(&self.udid)?;
                (run, wda_url, mjpeg_url, forwards, tunnel)
            }
        };
        let wda = Wda::new(&wda_url);
        wda.wait_ready(READY)?;
        let session = wda.create_session(None)?;
        let screen = session.screen()?;
        session.configure_mjpeg(&STREAM)?;
        let stop = Arc::new(AtomicBool::new(false));
        super::capture::start(&self.id, mjpeg_url, stop.clone());
        Ok(Link { session, screen, stop, _run: run, _forwards: forwards, _tunnel: tunnel })
    }
}

/// Loopback forwards to WebDriverAgent's two ports on a USB device.
fn forward(udid: &str) -> Result<(Vec<Forward>, String, String)> {
    let ports = Ports::default();
    let wda = Forward::start(Usbmux::system(), udid, ports.wda, 0)?;
    let mjpeg = Forward::start(Usbmux::system(), udid, ports.mjpeg, 0)?;
    let urls = (wda.url(), mjpeg.url());
    Ok((vec![wda, mjpeg], urls.0, urls.1))
}

#[derive(Default)]
struct State {
    link: Option<Arc<Link>>,
    starting: bool,
    /// Why the last start failed, until one succeeds.
    failure: Option<String>,
    failed_at: Option<Instant>,
    /// The screen in pixels, from the last link: it stays known after the link stops.
    pixels: Option<(u32, u32)>,
    /// Users that keep the link up while they live (a viewer).
    holds: usize,
    last_used: Option<Instant>,
}

/// A device's WebDriverAgent: started on first use, shared by its screen and workspace.
pub(super) struct Connection {
    start: Box<dyn Fn() -> Result<Link> + Send + Sync>,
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
    pub fn new(start: Box<dyn Fn() -> Result<Link> + Send + Sync>, notify: Arc<dyn Fn() + Send + Sync>) -> Arc<Connection> {
        Arc::new(Connection { start, state: Mutex::default(), changed: Condvar::new(), notify })
    }

    pub fn for_device(start: Start, notify: Arc<dyn Fn() + Send + Sync>) -> Arc<Connection> {
        Connection::new(Box::new(move || start.run()), notify)
    }

    /// The running link, starting it when there is none and waiting up to `wait` for it.
    pub fn get(self: &Arc<Self>, wait: Duration) -> Result<Arc<Link>, String> {
        let deadline = Instant::now() + wait;
        let mut s = self.state.lock().unwrap();
        s.last_used = Some(Instant::now());
        if s.link.is_none() && !s.starting {
            s.starting = true;
            s.failure = None;
            let me = self.clone();
            std::thread::Builder::new().name("ios-wda".into()).spawn(move || me.run_start()).expect("spawn the WebDriverAgent start");
        }
        loop {
            if let Some(link) = &s.link {
                return Ok(link.clone());
            }
            if !s.starting {
                return Err(s.failure.clone().unwrap_or_else(|| "WebDriverAgent did not start".into()));
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err("WebDriverAgent is still starting".into());
            }
            s = self.changed.wait_timeout(s, left).unwrap().0;
        }
    }

    fn run_start(&self) {
        let result = (self.start)();
        {
            let mut s = self.state.lock().unwrap();
            s.starting = false;
            match result {
                Ok(link) => {
                    let (w, h) = (link.screen.size.width * link.screen.scale, link.screen.size.height * link.screen.scale);
                    s.pixels = Some((w.round() as u32, h.round() as u32));
                    s.link = Some(Arc::new(link));
                    s.last_used = Some(Instant::now());
                }
                Err(e) => {
                    eprintln!("iOS device: WebDriverAgent did not start: {e:#}");
                    s.failure = Some(format!("{e:#}"));
                    s.failed_at = Some(Instant::now());
                }
            }
            self.changed.notify_all();
        }
        (self.notify)();
    }

    /// The running link, if there is one; never starts it.
    pub fn current(&self) -> Option<Arc<Link>> {
        self.state.lock().unwrap().link.clone()
    }

    pub fn hold(self: &Arc<Self>) -> Hold {
        self.state.lock().unwrap().holds += 1;
        Hold(self.clone())
    }

    /// The screen's size in pixels, once a link told it.
    pub fn pixels(&self) -> Option<(u32, u32)> {
        self.state.lock().unwrap().pixels
    }

    /// Whether the last start failed, and since when.
    pub fn failed_since(&self) -> Option<Instant> {
        let s = self.state.lock().unwrap();
        s.failed_at.filter(|_| s.failure.is_some())
    }

    pub fn starting(&self) -> bool {
        self.state.lock().unwrap().starting
    }

    /// Stops the link when nothing holds it and nobody used it for `idle`.
    pub fn stop_if_idle(&self, idle: Duration) {
        let mut s = self.state.lock().unwrap();
        if s.link.is_some() && s.holds == 0 && s.last_used.is_none_or(|t| t.elapsed() > idle) {
            s.link = None;
        }
    }

    pub fn stop(&self) {
        self.state.lock().unwrap().link = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn a_failed_start_is_kept_and_retried_on_the_next_use() {
        let tries = Arc::new(AtomicUsize::new(0));
        let notified = Arc::new(AtomicUsize::new(0));
        let (t, n) = (tries.clone(), notified.clone());
        let conn = Connection::new(
            Box::new(move || {
                t.fetch_add(1, Ordering::Relaxed);
                anyhow::bail!("no signing")
            }),
            Arc::new(move || {
                n.fetch_add(1, Ordering::Relaxed);
            }),
        );
        assert_eq!(conn.get(Duration::from_secs(5)).err().as_deref(), Some("no signing"));
        assert!(conn.failed_since().is_some() && conn.current().is_none() && !conn.starting());
        assert!(conn.get(Duration::from_secs(5)).is_err());
        assert_eq!((tries.load(Ordering::Relaxed), notified.load(Ordering::Relaxed)), (2, 2));
    }
}
