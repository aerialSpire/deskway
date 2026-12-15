//! The browser PTY's ordered output and exit, and bounded input to its native writer.

use std::io::{self, Write};
#[cfg(windows)]
use std::io::Read;
#[cfg(windows)]
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::Arc;
#[cfg(windows)]
use std::thread;
#[cfg(windows)]
use std::time::{Duration, Instant};

use wire::terminal::{FRAME, OUTPUT_WINDOW};

mod programs;
pub use programs::{ProgramSample, ProgramSource};

pub(crate) const OUTPUT_FRAMES: usize = OUTPUT_WINDOW / FRAME;

#[derive(Debug)]
pub(crate) enum PtyEvent {
    Bytes(Vec<u8>, Option<String>),
    #[cfg(windows)]
    History(Vec<u8>, Option<String>, u64, u64),
    Exit(i32),
    Error(io::Error),
}

pub struct PtyEvents {
    pub(crate) output: Box<dyn FnMut(PtyEvent) -> bool + Send>,
    pub(crate) writable: Arc<dyn Fn() + Send + Sync>,
}

#[cfg(test)]
pub(crate) fn test_events() -> (PtyEvents, std::sync::mpsc::Receiver<PtyEvent>) {
    let (tx, rx) = std::sync::mpsc::channel();
    (PtyEvents { output: Box::new(move |event| tx.send(event).is_ok()), writable: Arc::new(|| {}) }, rx)
}

#[cfg(windows)]
impl PtyEvents {
    /// Owns the blocking reader. Report the status after the last bytes, even if the
    /// process waiter finished before the browser had room for all the output.
    pub(crate) fn read(mut self, mut reader: impl Read, mut directory: impl FnMut(&[u8]) -> Option<String>, status: impl FnOnce() -> io::Result<i32>) {
        let mut bytes = [0; FRAME];
        let result = loop {
            match reader.read(&mut bytes) {
                Ok(0) => break status(),
                Ok(len) => if !(self.output)(PtyEvent::Bytes(bytes[..len].to_vec(), directory(&bytes[..len]))) { return; },
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => break Err(e),
            }
        };
        (self.output)(match result {
            Ok(code) => PtyEvent::Exit(code),
            Err(e) => PtyEvent::Error(e),
        });
    }
}

/// A live PTY with nonblocking input and cleanup on drop.
pub trait Pty: Write + Send {
    fn write_reply(&mut self, bytes: &[u8]) -> io::Result<usize> { self.write(bytes) }
    fn shell_choice(&self) -> Option<&wire::types::ShellChoice> { None }
    fn directory_use(&self) -> Option<Arc<super::shells::DirectoryUse>> { None }
    fn program_source(&self) -> Option<ProgramSource> { Some(ProgramSource::Empty) }
    fn listen(&mut self, events: PtyEvents) -> io::Result<()>;
    fn consumed(&mut self) {}
    #[cfg(windows)]
    fn metadata(&self, _record: crate::session::terminal::runtime::Record) -> crate::session::terminal::runtime::Save {
        Box::new(|_| Ok(()))
    }
    #[cfg(windows)]
    fn runtime_id(&self) -> Option<u64> { None }
    #[cfg(desktop_host)]
    fn set_workspace_unlock(&mut self, _unlocked: bool) {}
    fn set_attached(&mut self, _attached: bool) {}
    fn resize(&mut self, rows: u16, cols: u16) -> io::Result<()>;
    /// Apply the size and notify the foreground program even if the size is unchanged.
    fn redraw(&mut self, rows: u16, cols: u16) -> io::Result<()>;
    /// End the shell and its jobs. Returns false if the shell was already exiting.
    fn terminate(&mut self) -> io::Result<bool>;
}

#[cfg(windows)]
pub(crate) struct PtyInput(SyncSender<InputFrame>);

#[cfg(windows)]
struct InputFrame {
    bytes: Vec<u8>,
    confirmation: Option<(Instant, SyncSender<io::Result<()>>)>,
}

#[cfg(windows)]
impl PtyInput {
    pub(crate) fn start(mut write: impl FnMut(&[u8]) -> io::Result<()> + Send + 'static, writable: Arc<dyn Fn() + Send + Sync>) -> io::Result<Self> {
        let (tx, rx) = sync_channel::<InputFrame>(1);
        thread::Builder::new().name("pty-input".into()).spawn(move || {
            for InputFrame { bytes, confirmation } in rx {
                writable();
                if let Some((_, done)) = confirmation.as_ref().filter(|(deadline, _)| Instant::now() >= *deadline) {
                    let _ = done.send(Err(io::ErrorKind::TimedOut.into()));
                    continue;
                }
                let result = write(&bytes);
                let failed = result.is_err();
                if let Some((_, done)) = confirmation {
                    let _ = done.send(result);
                }
                if failed {
                    break;
                }
            }
        })?;
        Ok(Self(tx))
    }

    pub(crate) fn write(&self, bytes: &[u8]) -> io::Result<usize> {
        let len = bytes.len().min(FRAME);
        self.0.try_send(InputFrame { bytes: bytes[..len].to_vec(), confirmation: None }).map_err(|error| match error {
            TrySendError::Full(_) => io::ErrorKind::WouldBlock,
            TrySendError::Disconnected(_) => io::ErrorKind::BrokenPipe,
        })?;
        Ok(len)
    }

    /// Wait for queue space and each native write within one request deadline.
    pub(crate) fn write_confirmed(&self, bytes: &[u8], deadline: Instant) -> io::Result<()> {
        for bytes in bytes.chunks(FRAME) {
            let (done, result) = sync_channel(1);
            let mut frame = InputFrame { bytes: bytes.to_vec(), confirmation: Some((deadline, done)) };
            loop {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return Err(io::ErrorKind::TimedOut.into());
                }
                match self.0.try_send(frame) {
                    Ok(()) => break,
                    Err(TrySendError::Full(pending)) => {
                        frame = pending;
                        thread::sleep(remaining.min(Duration::from_millis(5)));
                    }
                    Err(TrySendError::Disconnected(_)) => return Err(io::ErrorKind::BrokenPipe.into()),
                }
            }
            result.recv_timeout(deadline.saturating_duration_since(Instant::now())).map_err(|error| match error {
                RecvTimeoutError::Timeout => io::ErrorKind::TimedOut,
                RecvTimeoutError::Disconnected => io::ErrorKind::BrokenPipe,
            })??;
        }
        Ok(())
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_confirmed_write_reports_failure_of_its_last_frame() {
        let input = PtyInput::start(|bytes| {
            if bytes == b"y" {
                return Err(io::Error::new(io::ErrorKind::BrokenPipe, "terminal closed"));
            }
            assert_eq!(bytes.len(), FRAME);
            Ok(())
        }, Arc::new(|| {})).unwrap();
        let mut bytes = vec![b'x'; FRAME];
        bytes.push(b'y');
        let error = input.write_confirmed(&bytes, Instant::now() + Duration::from_secs(2)).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::BrokenPipe);
        assert_eq!(error.to_string(), "terminal closed");
    }

    #[test]
    fn a_confirmed_write_times_out_while_the_native_write_is_blocked() {
        let (release, blocked) = sync_channel::<()>(1);
        let input = PtyInput::start(move |_| {
            let _ = blocked.recv();
            Ok(())
        }, Arc::new(|| {})).unwrap();
        let start = Instant::now();
        let error = input.write_confirmed(b"input", start + Duration::from_millis(50)).unwrap_err();
        drop(release);
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn a_confirmed_write_waits_for_a_full_queue_to_drain() {
        let timeout = Duration::from_secs(2);
        let (started, writing) = sync_channel(1);
        let (release, blocked) = sync_channel(1);
        let input = PtyInput::start(move |bytes| {
            if bytes == b"stall" {
                started.send(()).unwrap();
                let _ = blocked.recv();
            } else {
                assert_eq!(bytes, b"retry");
            }
            Ok(())
        }, Arc::new(|| {})).unwrap();
        input.write(b"stall").unwrap();
        writing.recv_timeout(timeout).unwrap();
        let error = input.write_confirmed(b"expired", Instant::now() + Duration::from_millis(50)).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);

        let (done, result) = sync_channel(1);
        thread::spawn(move || done.send(input.write_confirmed(b"retry", Instant::now() + timeout)).unwrap());
        let early = result.recv_timeout(Duration::from_millis(50));
        release.send(()).unwrap();
        assert!(matches!(early, Err(RecvTimeoutError::Timeout)), "{early:?}");
        result.recv_timeout(timeout).unwrap().unwrap();
    }
}
