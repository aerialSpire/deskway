//! Running Apple's and go-ios's command-line tools: one-shot commands with a deadline, and
//! long-running services whose output is watched for a line.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::error::{Error, Result};
use crate::problem::Problem;

/// Ends commands that take long before they are done: those given it run until `stop`.
#[derive(Default)]
pub struct Stops(AtomicU64);

impl Stops {
    /// Ends every command running with this now; later ones run.
    pub fn stop(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

/// How often a command that can be stopped looks whether it was.
const LOOK: Duration = Duration::from_millis(100);

/// Runs `cmd` to the end within `timeout` and returns its standard output. A failure carries
/// both streams and the known problem they name.
pub(crate) fn run(tool: &'static str, cmd: &mut Command, timeout: Duration) -> Result<Vec<u8>> {
    run_until(tool, cmd, timeout, &Stops::default())
}

/// `run` that `stops` ends early.
pub(crate) fn run_until(tool: &'static str, cmd: &mut Command, timeout: Duration, stops: &Stops) -> Result<Vec<u8>> {
    let (began, deadline) = (stops.0.load(Ordering::SeqCst), Instant::now() + timeout);
    let mut child = spawn(tool, cmd)?;
    let out = drain(child.stdout.take().expect("piped"));
    let err = drain(child.stderr.take().expect("piped"));
    // Both pipes close when the process exits, so their readers finishing is the exit signal.
    let (done_tx, done_rx) = mpsc::channel();
    let joined = thread::spawn(move || {
        let both = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
        let _ = done_tx.send(());
        both
    });
    while done_rx.recv_timeout(LOOK.min(deadline.saturating_duration_since(Instant::now()))).is_err() {
        let stopped = stops.0.load(Ordering::SeqCst) != began;
        if stopped || Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(if stopped { Error::Stopped } else { Error::Timeout(tool) });
        }
    }
    let status = child.wait()?;
    let (stdout, stderr) = joined.join().unwrap_or_default();
    if status.success() {
        return Ok(stdout);
    }
    let output = format!("{}{}", String::from_utf8_lossy(&stderr), String::from_utf8_lossy(&stdout));
    Err(Error::ToolFailed { tool, status: status.code(), problem: Problem::find(&output), output })
}

fn spawn(tool: &'static str, cmd: &mut Command) -> Result<Child> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => Error::ToolMissing(tool),
        _ => Error::Io(e),
    })
}

/// How much of a command's output is kept: the newest. Only a busy simulator's log is longer.
const KEPT_BYTES: usize = 16 << 20;

fn drain(mut r: impl Read + Send + 'static) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let (mut kept, mut part) = (Vec::new(), vec![0; 64 << 10]);
        loop {
            match r.read(&mut part) {
                Ok(n) if n > 0 => kept.extend_from_slice(&part[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                _ => break,
            }
            if kept.len() > 2 * KEPT_BYTES {
                kept.drain(..kept.len() - KEPT_BYTES);
            }
        }
        kept.drain(..kept.len().saturating_sub(KEPT_BYTES));
        kept
    })
}

/// How many output lines a service keeps for diagnosis. Older ones are dropped, so a service
/// that runs for days holds a fixed amount of memory.
const KEPT_LINES: usize = 400;

#[derive(Default)]
struct Log {
    lines: VecDeque<String>,
    /// Lines ever received; the first kept line has number `total - lines.len()`.
    total: u64,
    /// Output streams that reached their end.
    ended: u8,
}

#[derive(Default)]
struct Shared {
    log: Mutex<Log>,
    changed: Condvar,
}

/// A long-running tool (xcodebuild running WebDriverAgent, a go-ios tunnel). It is stopped
/// when dropped.
pub struct Service {
    tool: &'static str,
    child: Child,
    shared: Arc<Shared>,
    /// The number of the next line `wait_for` reads.
    cursor: u64,
}

impl Service {
    pub(crate) fn start(tool: &'static str, cmd: &mut Command) -> Result<Self> {
        let mut child = spawn(tool, cmd)?;
        let shared = Arc::new(Shared::default());
        watch(child.stdout.take().expect("piped"), shared.clone());
        watch(child.stderr.take().expect("piped"), shared.clone());
        Ok(Self { tool, child, shared, cursor: 0 })
    }

    /// Reads output lines until `find` returns a value. Fails when the process ends first (with
    /// the problem its output names) or after `timeout`.
    pub(crate) fn wait_for<T>(&mut self, timeout: Duration, mut find: impl FnMut(&str) -> Option<T>) -> Result<T> {
        let deadline = Instant::now() + timeout;
        let mut log = self.shared.log.lock().unwrap();
        loop {
            let first = log.total - log.lines.len() as u64;
            let start = self.cursor.max(first);
            for (i, line) in log.lines.iter().enumerate().skip((start - first) as usize) {
                self.cursor = first + i as u64 + 1;
                if let Some(found) = find(line) {
                    return Ok(found);
                }
            }
            self.cursor = log.total;
            if log.ended == 2 {
                let output: Vec<&str> = log.lines.iter().map(String::as_str).collect();
                let output = output.join("\n");
                drop(log);
                let status = self.child.wait().ok().and_then(|s| s.code());
                return Err(Error::ToolFailed { tool: self.tool, status, problem: Problem::find(&output), output });
            }
            let now = Instant::now();
            if now >= deadline {
                return Err(Error::Timeout(self.tool));
            }
            log = self.shared.changed.wait_timeout(log, deadline - now).unwrap().0;
        }
    }

    /// Whether the process still runs.
    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn watch(r: impl Read + Send + 'static, shared: Arc<Shared>) {
    thread::spawn(move || {
        for line in BufReader::new(r).split(b'\n') {
            let Ok(line) = line else { break };
            let line = String::from_utf8_lossy(&line).trim_end_matches('\r').to_string();
            let mut log = shared.log.lock().unwrap();
            if log.lines.len() == KEPT_LINES {
                log.lines.pop_front();
            }
            log.lines.push_back(line);
            log.total += 1;
            shared.changed.notify_all();
        }
        shared.log.lock().unwrap().ended += 1;
        shared.changed.notify_all();
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::exclusive;

    /// A shell command line for the platform the tests run on.
    fn shell(script: &str) -> Command {
        if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.args(["/C", script]);
            c
        } else {
            let mut c = Command::new("sh");
            c.args(["-c", script]);
            c
        }
    }

    #[test]
    fn the_newest_of_a_long_output_is_kept() {
        let long = std::io::repeat(b'a').take(3 * KEPT_BYTES as u64).chain(&b"end"[..]);
        let kept = drain(long).join().unwrap();
        assert_eq!((kept.len(), &kept[kept.len() - 4..]), (KEPT_BYTES, &b"aend"[..]));
        assert_eq!(drain(&b"short"[..]).join().unwrap(), b"short");
    }

    #[test]
    fn run_returns_output_or_a_typed_failure() {
        let _exclusive = exclusive();
        assert_eq!(String::from_utf8(run("echo", &mut shell("echo hello"), Duration::from_secs(10)).unwrap()).unwrap().trim(), "hello");
        let err = run("fails", &mut shell("echo Developer Mode disabled 1>&2 && exit 3"), Duration::from_secs(10)).unwrap_err();
        match err {
            Error::ToolFailed { tool, status, problem, .. } => {
                assert_eq!((tool, status, problem), ("fails", Some(3), Some(Problem::DeveloperModeOff)));
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(run("missing", &mut Command::new("deskway-no-such-tool"), Duration::from_secs(5)), Err(Error::ToolMissing("missing"))));
    }

    #[test]
    fn run_ends_a_command_past_its_deadline_or_when_it_is_stopped() {
        let _exclusive = exclusive();
        // Started directly, not through a shell, so the process stopped is the one that waits.
        let mut slow = if cfg!(windows) { Command::new("ping") } else { Command::new("sleep") };
        slow.args(if cfg!(windows) { &["-n", "30", "127.0.0.1"][..] } else { &["30"][..] });
        let started = Instant::now();
        assert!(matches!(run("slow", &mut slow, Duration::from_millis(300)), Err(Error::Timeout("slow"))));
        let stops = Stops::default();
        stops.stop();
        thread::scope(|scope| {
            let stopped = scope.spawn(|| run_until("slow", &mut slow, Duration::from_secs(30), &stops));
            thread::sleep(Duration::from_millis(300));
            assert!(!stopped.is_finished(), "an earlier stop does not count");
            stops.stop();
            assert!(matches!(stopped.join().unwrap(), Err(Error::Stopped)));
        });
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn a_service_is_watched_for_a_line_and_its_end_is_diagnosed() {
        let _exclusive = exclusive();
        let mut s = Service::start("svc", &mut shell("echo starting && echo serving on 8100 && echo after")).unwrap();
        let port = s.wait_for(Duration::from_secs(10), |l| l.trim().strip_prefix("serving on ").map(str::to_string)).unwrap();
        assert_eq!(port, "8100");
        let err = s.wait_for(Duration::from_secs(10), |l| (l == "never").then_some(())).unwrap_err();
        assert!(matches!(err, Error::ToolFailed { tool: "svc", .. }), "{err:?}");

        let mut locked = Service::start("svc", &mut shell("echo The device is passcode protected")).unwrap();
        assert_eq!(locked.wait_for(Duration::from_secs(10), |_| None::<()>).unwrap_err().problem(), Some(Problem::DeviceLocked));
    }
}
