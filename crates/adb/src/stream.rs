//! A connection to one service of a device, with a limit on how long the device may take: a phone
//! that hangs answers nothing and closes nothing, so a read without one would wait forever.

use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How long a command that answers and ends may take unless its caller knows better.
pub const COMMAND_TIME: Duration = Duration::from_secs(30);
/// How long a transfer may stand still.
pub(crate) const TRANSFER_STALL: Duration = Duration::from_secs(30);
/// A device that is there takes what it is sent at once; a write waits no longer than this.
const WRITE_STALL: Duration = Duration::from_secs(10);

/// How long a device may take over one service.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Limit {
    /// All of it, from now.
    Total(Duration),
    /// Each read and write: a transfer lasts as long as its size needs.
    Stall(Duration),
    /// Reads wait as long as it takes: a stream that says nothing while nothing changes.
    Quiet,
}

/// Its clones and stoppers share one socket. A duplicate made with `TcpStream::try_clone` after a
/// `connect_timeout` can say on Windows that it is not connected, and then ends nothing.
pub struct Stream {
    tcp: Arc<TcpStream>,
    limit: Limit,
    opened: Instant,
}

impl Stream {
    pub(crate) fn new(tcp: TcpStream, limit: Limit) -> Stream {
        Stream { tcp: Arc::new(tcp), limit, opened: Instant::now() }
    }

    pub(crate) fn limit(&mut self, limit: Limit) {
        self.limit = limit;
        self.opened = Instant::now();
    }

    pub(crate) fn share(&self) -> Stream {
        Stream { tcp: self.tcp.clone(), limit: self.limit, opened: self.opened }
    }

    /// Ends the connection from another thread.
    pub fn stopper(&self) -> Stopper {
        Stopper(self.tcp.clone())
    }

    /// The longest the next read may wait; an error once all the time is used.
    fn patience(&self) -> io::Result<Option<Duration>> {
        match self.limit {
            Limit::Total(all) => all.checked_sub(self.opened.elapsed()).filter(|left| !left.is_zero()).map(Some).ok_or_else(late),
            Limit::Stall(each) => Ok(Some(each)),
            Limit::Quiet => Ok(None),
        }
    }
}

fn late() -> io::Error {
    io::Error::new(io::ErrorKind::TimedOut, "the device did not answer in time")
}

/// Windows reports a timeout as `TimedOut`, Unix as `WouldBlock`.
fn timed(result: io::Result<usize>) -> io::Result<usize> {
    result.map_err(|e| if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) { late() } else { e })
}

/// Whether `e` is a device that did not answer within its limit.
pub fn timed_out(e: &anyhow::Error) -> bool {
    e.downcast_ref::<io::Error>().is_some_and(|e| e.kind() == io::ErrorKind::TimedOut)
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.tcp.set_read_timeout(self.patience()?)?;
        timed((&*self.tcp).read(buf))
    }
}

impl Write for Stream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let patience = self.patience()?.unwrap_or(WRITE_STALL);
        self.tcp.set_write_timeout(Some(patience))?;
        timed((&*self.tcp).write(buf))
    }

    fn flush(&mut self) -> io::Result<()> {
        (&*self.tcp).flush()
    }
}

/// Ends a [`Stream`] from any thread; a device closes what ran behind it.
pub struct Stopper(Arc<TcpStream>);

impl Stopper {
    pub fn stop(&self) {
        let _ = self.0.shutdown(Shutdown::Both);
    }
}
