//! Connections to the virtual display: over its Unix socket with its cookie, by x11rb's own
//! protocol code, so nothing links libX11 or libxcb.

use std::io::{Error, ErrorKind, IoSlice};
use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{Atom, ConnectionExt as _, Window};
use x11rb::rust_connection::{DefaultStream, PollMode, RustConnection, Stream};
use x11rb::utils::RawFdContainer;

use super::auth::{self, Cookie};
use crate::video::NoDisplay;

/// How long the server may take to answer. One that is stopped, or that a hung program has
/// grabbed, answers nothing; whoever waited for it goes on (the supervisor, to end it).
const ANSWER: Duration = Duration::from_secs(10);

/// A running virtual display: where it listens and what it accepts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Endpoint {
    pub display: u32,
    pub cookie: Cookie,
}

impl Endpoint {
    /// The server's socket. Xvfb listens on nothing else (`-nolisten tcp -nolisten local`).
    pub fn socket(&self) -> PathBuf {
        PathBuf::from(format!("/tmp/.X11-unix/X{}", self.display))
    }
}

/// The desktop a program of its session runs on, from its environment (`DISPLAY`,
/// `XAUTHORITY`).
pub fn from_env() -> Result<Endpoint> {
    let display = std::env::var("DISPLAY").ok().and_then(|d| d.strip_prefix(':')?.parse().ok()).context("DISPLAY names no local display")?;
    let file = std::env::var_os("XAUTHORITY").context("XAUTHORITY is not set")?;
    Ok(Endpoint { display, cookie: auth::read(file.as_ref())? })
}

/// The server's socket, whose waits end after [`ANSWER`] with an error.
pub struct Socket(DefaultStream);

impl Socket {
    /// Waits until the socket is ready for `events` or `timeout` passed.
    fn ready(&self, events: libc::c_short, timeout: Duration) -> std::io::Result<bool> {
        let since = Instant::now();
        loop {
            let mut fd = libc::pollfd { fd: self.0.as_raw_fd(), events, revents: 0 };
            let ms = timeout.saturating_sub(since.elapsed()).as_millis().min(i32::MAX as u128) as i32;
            // One valid pollfd, owned here, for the length of the call.
            match unsafe { libc::poll(&mut fd, 1, ms) } {
                0 => return Ok(false),
                1.. => return Ok(true),
                _ => match Error::last_os_error() {
                    e if e.kind() == ErrorKind::Interrupted => {}
                    e => return Err(e),
                },
            }
        }
    }
}

impl Stream for Socket {
    fn poll(&self, mode: PollMode) -> std::io::Result<()> {
        let events = if mode.readable() { libc::POLLIN } else { 0 } | if mode.writable() { libc::POLLOUT } else { 0 };
        if self.ready(events, ANSWER)? { Ok(()) } else { Err(Error::new(ErrorKind::TimedOut, "the virtual display does not answer")) }
    }

    fn read(&self, buf: &mut [u8], fds: &mut Vec<RawFdContainer>) -> std::io::Result<usize> {
        self.0.read(buf, fds)
    }

    fn write(&self, buf: &[u8], fds: &mut Vec<RawFdContainer>) -> std::io::Result<usize> {
        self.0.write(buf, fds)
    }

    fn write_vectored(&self, bufs: &[IoSlice<'_>], fds: &mut Vec<RawFdContainer>) -> std::io::Result<usize> {
        self.0.write_vectored(bufs, fds)
    }
}

/// A connection with what every user of it needs: the screen's root window.
pub struct Display {
    pub conn: RustConnection<Socket>,
    pub root: Window,
    /// The display it is connected to, to notice a restarted desktop.
    pub endpoint: Endpoint,
}

impl Display {
    pub fn connect(endpoint: &Endpoint) -> Result<Display> {
        let stream = UnixStream::connect(endpoint.socket()).with_context(|| format!("connect to {}", endpoint.socket().display()))?;
        let (stream, _) = DefaultStream::from_unix_stream(stream)?;
        let conn = RustConnection::connect_to_stream_with_auth_info(Socket(stream), 0, auth::NAME.to_vec(), endpoint.cookie.to_vec()).context("X11 handshake")?;
        let root = conn.setup().roots[0].root;
        Ok(Display { conn, root, endpoint: endpoint.clone() })
    }

    /// A connection to the desktop running now; [`NoDisplay`] when none runs.
    pub fn current() -> Result<Display> {
        let endpoint = super::supervise::endpoint().ok_or(NoDisplay)?;
        Display::connect(&endpoint)
    }

    /// Whether the desktop this connection belongs to still runs.
    pub fn is_current(&self) -> bool {
        super::supervise::endpoint().as_ref() == Some(&self.endpoint)
    }

    pub fn atom(&self, name: &str) -> Result<Atom> {
        Ok(self.conn.intern_atom(false, name.as_bytes())?.reply()?.atom)
    }

    /// The root window's size: the screen as it is now, after any resolution change.
    pub fn size(&self) -> Result<(u16, u16)> {
        let g = self.conn.get_geometry(self.root)?.reply()?;
        Ok((g.width, g.height))
    }

    /// Waits until the server has sent something or `timeout` passed. Events already read
    /// are not waited for: take them with `poll_for_event` first.
    pub fn wait_readable(&self, timeout: Duration) -> std::io::Result<bool> {
        self.conn.stream().ready(libc::POLLIN, timeout)
    }
}
