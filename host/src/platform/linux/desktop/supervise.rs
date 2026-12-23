//! The desktop's processes: Xvfb, then its session bus, Openbox, the dock and the input method,
//! started on request and watched by one thread. None of them can take the host down. Xvfb
//! ending ends the session's programs, and the session starts again after a growing pause;
//! another program ending is started again by itself, with the windows left as they are.
//!
//! The running display is published here (and only here) for the capture, input and clipboard
//! connections, which open on their own threads.

use std::ffi::OsString;
use std::fs::File;
use std::io::Read;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};

use super::resolution::{self, Follow};
use super::shell;
use super::setup;
use super::x11::{Display, Endpoint};
use super::auth;
use super::control;
use crate::platform::linux::openh264;

/// A run at least this long counts as a success: the next failure waits the shortest pause.
const STABLE: Duration = Duration::from_secs(60);
const FIRST_PAUSE: Duration = Duration::from_secs(1);
const LONGEST_PAUSE: Duration = Duration::from_secs(60);
/// How long Xvfb may take to say which display it took.
const XVFB_READY: Duration = Duration::from_secs(10);
/// How long a program is given to end after SIGTERM before its group is killed.
const END_GRACE: Duration = Duration::from_secs(2);
/// How often the processes are looked at while the desktop runs.
const TICK: Duration = Duration::from_millis(250);
/// The log is started afresh when it has grown past this.
const LOG_MAX: u64 = 1 << 20;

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
    /// the next `start` tries again.
    NeedsSetup { missing: Vec<String>, codec: Option<String> },
    Stopped,
    Starting,
    Running { display: u32, size: (u32, u32) },
    /// The desktop ended or would not start; it starts again after a pause.
    Restarting { failures: u32, reason: String },
}

static PUBLISHED: Mutex<Option<Endpoint>> = Mutex::new(None);
type Watcher = (u64, Box<dyn Fn() + Send>);
static WATCHERS: Mutex<Vec<Watcher>> = Mutex::new(Vec::new());

/// The display running now, if any.
pub(super) fn endpoint() -> Option<Endpoint> {
    PUBLISHED.lock().unwrap().clone()
}

/// The display came, went or changed size: the watchers are told (`DisplayWatch`).
fn displays_changed() {
    for (_, f) in WATCHERS.lock().unwrap().iter() {
        f();
    }
}

fn publish(endpoint: Option<Endpoint>) {
    *PUBLISHED.lock().unwrap() = endpoint;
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

enum Op {
    Start,
    Stop,
    Restart,
    Resize((u32, u32), Sender<Result<()>>),
    Adaptive(bool),
    Viewport(u32, u32),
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
        let mut supervisor = Supervisor::new(dir.clone(), config, status.clone());
        let thread = std::thread::Builder::new().name("virtual desktop".into()).spawn(move || supervisor.run(rx)).expect("spawn the virtual desktop's supervisor");
        VirtualDesktop { ops, status, dir, thread: Some(thread) }
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    /// Starts the desktop, or reports in `status` which packages it needs.
    pub fn start(&self) {
        let _ = self.ops.send(Op::Start);
    }

    pub fn stop(&self) {
        let _ = self.ops.send(Op::Stop);
    }

    pub fn restart(&self) {
        let _ = self.ops.send(Op::Restart);
    }

    /// Sets the screen size: now if the desktop runs, and for its next start. Ends following
    /// the viewport.
    pub fn set_resolution(&self, w: u32, h: u32) -> Result<()> {
        let (tx, rx) = channel();
        let _ = self.ops.send(Op::Resize((w, h), tx));
        rx.recv().context("the virtual desktop's supervisor ended")?
    }

    /// Whether the screen follows the desk holder's viewport.
    pub fn set_adaptive(&self, on: bool) {
        let _ = self.ops.send(Op::Adaptive(on));
    }

    /// The viewport of the session holding the desk, in device pixels. Only the holder's may
    /// be passed, so several viewers never pull the size each their own way.
    pub fn viewport(&self, w: u32, h: u32) {
        let _ = self.ops.send(Op::Viewport(w, h));
    }

    pub fn diagnose(&self) -> control::Diagnosis {
        control::diagnose(&self.dir, Some(self.status()))
    }

    /// Takes what the `desktop` command saved (`control`): the settings, and a start, stop or
    /// restart asked for.
    pub fn apply_saved(&self) {
        let config = control::load_config(&self.dir);
        self.set_adaptive(config.adaptive);
        if !config.adaptive {
            if let Err(e) = self.set_resolution(config.size.0, config.size.1) {
                eprintln!("virtual desktop: {e:#}");
            }
        }
        match control::take_request(&self.dir) {
            Some(control::Request::Start) => self.start(),
            Some(control::Request::Stop) => self.stop(),
            Some(control::Request::Restart) => self.restart(),
            None => {}
        }
    }

    /// What a session asks of the computer that needs the screen starts the desktop: a desk
    /// claimed, a screenshot, input, or the device list's preview (a computer shows its screen
    /// there; once started, the desktop keeps running). `call` was obeyed (`platform::local`),
    /// so a view it carries is the desk holder's, which the screen follows when that is on.
    pub fn follow(&self, call: &crate::platform::Call, owner: Option<&str>) {
        use crate::platform::Call;
        let wanted = call.is_input() || matches!(call, Call::DeskClaim { .. } | Call::VideoStart { .. } | Call::Snapshot { .. } | Call::Thumbnails { on: true });
        if wanted && !matches!(self.status(), Status::Running { .. } | Status::Starting) {
            self.start();
        }
        match call {
            Call::ViewConstraints { w, h, .. } => self.viewport(*w, *h),
            Call::VideoStart { session, view, .. } if owner == Some(session.as_str()) => self.viewport(view.w, view.h),
            _ => {}
        }
    }

    /// Whether a desk session can be taken now: the desktop's packages are still installed.
    /// A stopped desktop starts when the desk is claimed, so it can.
    pub fn can_host(&self) -> bool {
        !matches!(self.status(), Status::NeedsSetup { ref missing, .. } if !missing.is_empty())
    }
}

impl Drop for VirtualDesktop {
    fn drop(&mut self) {
        let _ = self.ops.send(Op::Stop);
        // The supervisor ends with the channel, after stopping everything.
        let (closed, _) = channel();
        self.ops = closed;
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
    session: Option<Session>,
    /// Asked to run: a desktop that ends starts again.
    wanted: bool,
    backoff: Backoff,
    retry_at: Option<Instant>,
    follow: Follow,
    /// Counts status changes, so the `desktop` command sees a change it waits for.
    serial: u64,
}

impl Supervisor {
    fn new(dir: PathBuf, config: Config, status: Arc<Mutex<Status>>) -> Supervisor {
        Supervisor { dir, config, status, session: None, wanted: false, backoff: Backoff::default(), retry_at: None, follow: Follow::default(), serial: 0 }
    }

    /// The status, here and in the state file the `desktop` command reads.
    fn set_status(&mut self, status: Status) {
        self.serial += 1;
        if let Err(e) = control::write_state(&self.dir, &control::State { serial: self.serial, status: status.clone() }) {
            eprintln!("virtual desktop: cannot record its state: {e:#}");
        }
        *self.status.lock().unwrap() = status;
    }

    fn run(&mut self, ops: Receiver<Op>) {
        self.set_status(Status::Stopped);
        loop {
            let deadline = [self.retry_at, self.session.as_ref().map(|_| Instant::now() + TICK), self.follow.due_at().filter(|_| self.config.adaptive)]
                .into_iter()
                .flatten()
                .min();
            let op = match deadline {
                Some(at) => ops.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => ops.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            match op {
                Ok(op) => self.op(op),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            self.tick();
        }
        self.end_session();
    }

    fn op(&mut self, op: Op) {
        match op {
            Op::Start => {
                self.wanted = true;
                if self.session.is_none() {
                    self.retry_at = Some(Instant::now());
                }
            }
            Op::Stop => {
                self.wanted = false;
                self.retry_at = None;
                self.end_session();
                self.set_status(Status::Stopped);
            }
            Op::Restart => {
                self.end_session();
                self.wanted = true;
                self.backoff = Backoff::default();
                self.retry_at = Some(Instant::now());
            }
            Op::Resize(size, reply) => {
                let result = self.resize(size);
                if result.is_ok() {
                    self.config = Config { size, adaptive: false };
                    self.follow = Follow::default();
                }
                let _ = reply.send(result);
            }
            Op::Adaptive(on) => self.config.adaptive = on,
            Op::Viewport(w, h) => self.follow.viewport(w, h, Instant::now()),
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
        } else if self.wanted && self.retry_at.is_some_and(|at| Instant::now() >= at) {
            self.retry_at = None;
            self.start();
        }
    }

    fn watch_session(&mut self) {
        let now = Instant::now();
        let Some(session) = &mut self.session else { return };
        if let Ok(Some(exit)) = session.xvfb.try_wait() {
            let ran = session.started.elapsed();
            self.end_session();
            self.failed(format!("Xvfb ended ({exit})"), ran);
            return;
        }
        for h in &mut session.helpers {
            if let Some(Ok(Some(exit))) = h.child.as_mut().map(Child::try_wait) {
                let pause = h.backoff.failed(h.started.elapsed());
                eprintln!("virtual desktop: {} ended ({exit}); starting it again in {pause:?}", h.name);
                h.child = None;
                h.retry_at = Some(now + pause);
            }
            if h.retry_at.is_some_and(|at| now >= at) {
                h.retry_at = None;
                h.started = now;
                match spawn_helper(h.name, &session.env) {
                    Ok(child) => h.child = Some(child),
                    Err(e) => {
                        eprintln!("virtual desktop: cannot start {}: {e:#}", h.name);
                        h.retry_at = Some(now + h.backoff.failed(Duration::ZERO));
                    }
                }
            }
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

    fn start(&mut self) {
        let missing = setup::missing(|p| setup::find(p).is_some());
        if !missing.is_empty() {
            self.wanted = false;
            self.set_status(Status::NeedsSetup { missing: missing.into_iter().map(String::from).collect(), codec: None });
            return;
        }
        if let Err(e) = control::private_dir(&self.dir) {
            return self.failed(format!("{e:#}"), Duration::ZERO);
        }
        // Downloaded from Cisco on the first start, checked on every start.
        if let Err(e) = openh264::install(&codec_dir(&self.dir)) {
            eprintln!("virtual desktop: {e:#}");
            self.wanted = false;
            self.set_status(Status::NeedsSetup { missing: Vec::new(), codec: Some(format!("{e:#}")) });
            return;
        }
        self.set_status(Status::Starting);
        let started = Instant::now();
        match self.start_session() {
            Ok(session) => {
                let (display, size) = (session.display.endpoint.display, self.config.size);
                eprintln!("virtual desktop: running on :{display} at {}x{}", size.0, size.1);
                publish(Some(session.display.endpoint.clone()));
                self.session = Some(session);
                self.set_status(Status::Running { display, size });
            }
            Err(e) => self.failed(format!("{e:#}"), started.elapsed()),
        }
    }

    fn failed(&mut self, reason: String, ran: Duration) {
        let pause = self.backoff.failed(ran);
        eprintln!("virtual desktop: {reason}; starting again in {pause:?}");
        self.retry_at = Some(Instant::now() + pause);
        self.set_status(Status::Restarting { failures: self.backoff.failures, reason });
    }

    fn start_session(&mut self) -> Result<Session> {
        let files = shell::write(&self.dir)?;
        let cookie = auth::new_cookie()?;
        auth::write(&self.dir.join("Xauthority"), &cookie)?;
        let (xvfb, display) = start_xvfb(&self.dir)?;
        let xvfb = Ending(Some(xvfb));
        let endpoint = Endpoint { display, cookie };
        let display = Display::connect(&endpoint)?;
        if self.config.size != resolution::MAX {
            resolution::set(&display, self.config.size)?;
        }
        let input_method = setup::find(setup::INPUT_METHOD.0).is_some();
        let env = Env::new(endpoint.display, &files, input_method, &self.dir);
        // The bus comes first: the other programs look for it as they start.
        let bus = Ending(Some(spawn_helper("dbus-daemon", &env)?));
        let until = Instant::now() + Duration::from_secs(5);
        while !bus_socket(&self.dir).exists() {
            ensure!(Instant::now() < until, "the session bus did not start");
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut helpers = vec![Helper { name: "dbus-daemon", child: bus.take(), started: Instant::now(), backoff: Backoff::default(), retry_at: None }];
        let names = ["openbox", "tint2"].into_iter().chain(input_method.then_some(setup::INPUT_METHOD.0));
        for name in names {
            let (child, retry_at) = match spawn_helper(name, &env) {
                Ok(child) => (Some(child), None),
                Err(e) => {
                    eprintln!("virtual desktop: cannot start {name}: {e:#}");
                    (None, Some(Instant::now() + FIRST_PAUSE))
                }
            };
            helpers.push(Helper { name, child, started: Instant::now(), backoff: Backoff::default(), retry_at });
        }
        Ok(Session { xvfb: xvfb.take().expect("Xvfb runs"), started: Instant::now(), display, helpers, env })
    }

    /// Ends the session's programs, then Xvfb, and withdraws the display.
    fn end_session(&mut self) {
        let Some(session) = self.session.take() else { return };
        publish(None);
        for h in session.helpers.into_iter().rev() {
            if let Some(child) = h.child {
                end(child);
            }
        }
        end(session.xvfb);
    }
}

/// A program started for a session that is not running yet: ended if the start fails.
struct Ending(Option<Child>);

impl Ending {
    fn take(mut self) -> Option<Child> {
        self.0.take()
    }
}

impl Drop for Ending {
    fn drop(&mut self) {
        if let Some(child) = self.0.take() {
            end(child);
        }
    }
}

/// Where Cisco's library is kept: beside the desktop's other files, the host user's alone.
pub(super) fn codec_dir(dir: &Path) -> PathBuf {
    dir.join("openh264")
}

fn bus_socket(dir: &Path) -> PathBuf {
    dir.join("bus")
}

/// What the session's programs are started with.
struct Env {
    vars: Vec<(&'static str, OsString)>,
    unset: [&'static str; 2],
    dir: PathBuf,
    openbox: PathBuf,
    tint2: PathBuf,
    fcitx5: PathBuf,
}

impl Env {
    fn new(display: u32, files: &shell::Files, input_method: bool, dir: &Path) -> Env {
        let (vars, unset) = shell::environment(display, &dir.join("Xauthority"), &bus_socket(dir), input_method);
        Env { vars, unset, dir: dir.to_path_buf(), openbox: files.openbox.clone(), tint2: files.tint2.clone(), fcitx5: files.fcitx5.clone() }
    }
}

/// The log file the desktop's programs write to, started afresh when large.
fn log(dir: &Path) -> Result<File> {
    let path = dir.join("desktop.log");
    let fresh = std::fs::metadata(&path).is_ok_and(|m| m.len() > LOG_MAX);
    let file = std::fs::OpenOptions::new().create(true).append(!fresh).write(true).truncate(fresh).open(&path).with_context(|| format!("open {}", path.display()))?;
    Ok(file)
}

/// A program of the desktop: its own process group (so ending it ends what it started), the
/// signals the host blocks unblocked, ended by the kernel if the supervisor thread goes.
fn command(program: &str, dir: &Path) -> Result<Command> {
    let mut c = super::super::programs::prepare_child(Command::new(program));
    let out = log(dir)?;
    c.stdin(Stdio::null()).stdout(out.try_clone()?).stderr(out).current_dir(std::env::var_os("HOME").map_or_else(|| dir.to_path_buf(), PathBuf::from));
    // Only async-signal-safe calls, in the child before exec.
    unsafe {
        c.pre_exec(|| {
            if libc::setsid() < 0 || libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    Ok(c)
}

fn spawn_helper(name: &str, env: &Env) -> Result<Child> {
    let mut c = command(name, &env.dir)?;
    match name {
        "dbus-daemon" => c.args(["--session", "--nofork", "--nopidfile", "--nosyslog"]).arg(format!("--address=unix:path={}", bus_socket(&env.dir).display())),
        "openbox" => c.arg("--config-file").arg(&env.openbox),
        "tint2" => c.arg("-c").arg(&env.tint2),
        // Its own settings, in the desktop's folder.
        "fcitx5" => c.arg("--replace").env("XDG_CONFIG_HOME", &env.fcitx5),
        _ => unreachable!("not a program of the desktop: {name}"),
    };
    for (k, v) in &env.vars {
        c.env(k, v);
    }
    for k in env.unset {
        c.env_remove(k);
    }
    if name == "dbus-daemon" {
        let _ = std::fs::remove_file(bus_socket(&env.dir));
    }
    c.spawn().with_context(|| format!("start {name}"))
}

/// Starts Xvfb on a display it picks itself (`-displayfd`), listening on its Unix socket only,
/// at the largest size so RandR can set any size up to it. Returns once it accepts clients.
fn start_xvfb(dir: &Path) -> Result<(Child, u32)> {
    let mut fds = [0; 2];
    // Both ends close on exec; the child clears that on its write end alone.
    ensure!(unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_CLOEXEC) } == 0, "pipe: {}", std::io::Error::last_os_error());
    let (read, write) = unsafe { (OwnedFd::from_raw_fd(fds[0]), OwnedFd::from_raw_fd(fds[1])) };
    let write_fd = write.as_raw_fd();
    let mut c = command("Xvfb", dir)?;
    let (w, h) = resolution::MAX;
    c.arg("-displayfd").arg(write_fd.to_string())
        .args(["-screen", "0", &format!("{w}x{h}x24"), "-nolisten", "tcp", "-nolisten", "local", "-noreset", "-dpi", "96", "-auth"])
        .arg(dir.join("Xauthority"));
    // Only fcntl, in the child before exec.
    unsafe {
        c.pre_exec(move || {
            if libc::fcntl(write_fd, libc::F_SETFD, 0) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = c.spawn().context("start Xvfb")?;
    drop(write);
    match read_display(read, XVFB_READY) {
        Ok(n) => Ok((child, n)),
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            Err(e.context(format!("Xvfb did not start; see {}", dir.join("desktop.log").display())))
        }
    }
}

/// The display number Xvfb writes once it accepts clients, ended by a newline.
fn read_display(fd: OwnedFd, timeout: Duration) -> Result<u32> {
    let mut file = File::from(fd);
    let until = Instant::now() + timeout;
    let mut text = Vec::new();
    loop {
        let left = until.saturating_duration_since(Instant::now());
        ensure!(!left.is_zero(), "no display after {timeout:?}");
        let mut p = libc::pollfd { fd: file.as_raw_fd(), events: libc::POLLIN, revents: 0 };
        // One valid pollfd for the length of the call.
        if unsafe { libc::poll(&mut p, 1, left.as_millis() as i32) } <= 0 {
            continue;
        }
        let mut buf = [0u8; 16];
        let n = file.read(&mut buf)?;
        ensure!(n > 0, "Xvfb ended before taking a display");
        text.extend_from_slice(&buf[..n]);
        if let Some(line) = text.split(|&b| b == b'\n').next().filter(|_| text.contains(&b'\n')) {
            return std::str::from_utf8(line)?.trim().parse().context("Xvfb's display number");
        }
    }
}

/// Asks a program and its group to end, then kills the group if it has not.
fn end(mut child: Child) {
    let pid = child.id() as libc::pid_t;
    // The program leads its own group (`command`).
    unsafe { libc::kill(-pid, libc::SIGTERM) };
    let until = Instant::now() + END_GRACE;
    while Instant::now() < until {
        if let Ok(Some(_)) = child.try_wait() {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    super::super::kill_tree(pid as u32);
    let _ = child.wait();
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
