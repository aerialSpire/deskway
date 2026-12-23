//! Starting and ending the desktop's processes: Xvfb, the session's own programs, and the
//! programs an AI client opens there.

use std::fs::File;
use std::io::Read;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use anyhow::{ensure, Context, Result};

use super::resolution;
use super::session::{self, Paths};
use super::setup;
use super::x11;

/// How long Xvfb may take to say which display it took.
const XVFB_READY: Duration = Duration::from_secs(10);
/// How long a program is given to end after SIGTERM before its group is killed.
const END_GRACE: Duration = Duration::from_secs(2);
/// The log is started afresh when it has grown past this.
const LOG_MAX: u64 = 1 << 20;

/// The Deskway Shell, which is this program (`deskway-host desktop shell`).
pub const SHELL: &str = "deskway-host";
pub const BUS: &str = "dbus-daemon";

/// What the session's programs are started with.
#[derive(Clone, Debug)]
pub struct Env {
    display: u32,
    pub paths: Paths,
    input_method: bool,
}

impl Env {
    pub fn new(display: u32, paths: Paths) -> Env {
        Env { display, paths, input_method: setup::find(setup::INPUT_METHOD.0).is_some() }
    }

    /// The session's own programs in the order they start: the bus first, which the others
    /// look for, and the input method when it is installed.
    pub fn helpers(&self) -> impl Iterator<Item = &'static str> {
        [BUS, "openbox", SHELL].into_iter().chain(self.input_method.then_some(setup::INPUT_METHOD.0))
    }

    /// A program of the session, to start with its environment, from the home folder, with the
    /// signals the host blocks unblocked.
    pub fn command(&self, program: impl AsRef<std::ffi::OsStr>) -> Command {
        let mut c = super::super::programs::prepare_child(Command::new(program));
        let (set, unset) = session::environment(self.display, &self.paths, self.input_method);
        c.envs(set).current_dir(home(&self.paths.dir));
        for k in unset {
            c.env_remove(k);
        }
        c
    }

    /// Starts one of `helpers`.
    pub fn spawn(&self, name: &str) -> Result<Child> {
        let paths = &self.paths;
        let mut c = match name {
            SHELL => self.command(own_program()),
            _ => self.command(name),
        };
        match name {
            BUS => {
                let _ = std::fs::remove_file(&paths.bus);
                c.args(["--session", "--nofork", "--nopidfile", "--nosyslog"]).arg(format!("--address=unix:path={}", paths.bus.display()))
            }
            "openbox" => {
                let dirs = std::iter::once(paths.data.clone()).chain(session::data_dirs());
                c.arg("--config-file").arg(&paths.openbox).env("XDG_DATA_DIRS", std::env::join_paths(dirs)?)
            }
            SHELL => c.arg0(SHELL).args(["desktop", "shell"]),
            // Its own settings, in the desktop's folder.
            "fcitx5" => c.arg("--replace").env("XDG_CONFIG_HOME", &paths.fcitx5),
            _ => unreachable!("not a program of the desktop: {name}"),
        };
        watched(&mut c, &paths.dir)?;
        c.spawn().with_context(|| format!("start {name}"))
    }
}

/// This program, also after an update replaced its file.
fn own_program() -> PathBuf {
    #[cfg(test)]
    {
        // A test binary is not the host: the desktop's tests name the host they built.
        return std::env::var_os("DESKWAY_TEST_HOST").expect("DESKWAY_TEST_HOST names the deskway-host the desktop starts its Shell from").into();
    }
    #[cfg(not(test))]
    PathBuf::from("/proc/self/exe")
}

fn home(otherwise: &Path) -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_dir()).unwrap_or_else(|| otherwise.to_path_buf())
}

/// The log file the desktop's programs write to, started afresh when large.
fn log(dir: &Path) -> Result<File> {
    let path = dir.join("desktop.log");
    let fresh = std::fs::metadata(&path).is_ok_and(|m| m.len() > LOG_MAX);
    std::fs::OpenOptions::new().create(true).append(!fresh).write(true).truncate(fresh).open(&path).with_context(|| format!("open {}", path.display()))
}

/// Makes `c` one of the programs the supervisor looks after: its own process group (so ending
/// it ends what it started), its output in the log, ended by the kernel if the supervisor's
/// thread goes.
fn watched(c: &mut Command, dir: &Path) -> Result<()> {
    let out = log(dir)?;
    c.stdin(Stdio::null()).stdout(out.try_clone()?).stderr(out);
    // Only async-signal-safe calls, in the child before exec.
    unsafe {
        c.pre_exec(|| {
            if libc::setsid() < 0 || libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    Ok(())
}

/// Starts a program that outlives whoever started it, in a session of its own and without
/// output, and reaps it when it ends. Returns its process id.
pub fn launch(mut c: Command) -> std::io::Result<u32> {
    c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    // Only setsid, in the child before exec.
    unsafe {
        c.pre_exec(|| if libc::setsid() < 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) });
    }
    let mut child = c.spawn()?;
    let pid = child.id();
    std::thread::spawn(move || child.wait());
    Ok(pid)
}

/// Starts Xvfb on a free display, without TCP, at the largest size so RandR can set any size up
/// to it. Returns once it accepts clients (`-displayfd`). It keeps its abstract socket, also
/// open only with the cookie: by that it notices a server that took the display meanwhile.
pub fn start_xvfb(paths: &Paths) -> Result<(Child, u32)> {
    let mut fds = [0; 2];
    // Both ends close on exec; the child clears that on its write end alone.
    ensure!(unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_CLOEXEC) } == 0, "pipe: {}", std::io::Error::last_os_error());
    let (read, write) = unsafe { (OwnedFd::from_raw_fd(fds[0]), OwnedFd::from_raw_fd(fds[1])) };
    let write_fd = write.as_raw_fd();
    let mut c = super::super::programs::prepare_child(Command::new("Xvfb"));
    watched(&mut c, &paths.dir)?;
    let (w, h) = resolution::MAX;
    c.arg(format!(":{}", x11::free_display())).arg("-displayfd").arg(write_fd.to_string())
        .args(["-screen", "0", &format!("{w}x{h}x24"), "-nolisten", "tcp", "-noreset", "-dpi", "96", "-auth"])
        .arg(&paths.xauthority);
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
            Err(e.context("Xvfb did not start; run deskway-host desktop diagnose for its log"))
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
pub fn end(mut child: Child) {
    let pid = child.id() as libc::pid_t;
    // The program leads its own group (`watched`).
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

/// A program started for a session that is not running yet: ended if the start fails.
pub struct Ending(Option<Child>);

impl Ending {
    pub fn new(child: Child) -> Ending {
        Ending(Some(child))
    }

    pub fn keep(mut self) -> Child {
        self.0.take().expect("kept once")
    }
}

impl Drop for Ending {
    fn drop(&mut self) {
        if let Some(child) = self.0.take() {
            end(child);
        }
    }
}
