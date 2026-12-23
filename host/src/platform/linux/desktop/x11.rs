//! Connections to the virtual display: over its Unix socket with its cookie, by x11rb's own
//! protocol code, so nothing links libX11 or libxcb.

use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::time::Duration;

use anyhow::{Context, Result};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{Atom, ConnectionExt as _, Window};
use x11rb::rust_connection::{DefaultStream, RustConnection};

use super::auth::{self, Cookie};
use crate::video::NoDisplay;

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

/// A connection with what every user of it needs: the screen's root window.
pub struct Display {
    pub conn: RustConnection,
    pub root: Window,
    /// The display it is connected to, to notice a restarted desktop.
    pub endpoint: Endpoint,
}

impl Display {
    pub fn connect(endpoint: &Endpoint) -> Result<Display> {
        let stream = UnixStream::connect(endpoint.socket()).with_context(|| format!("connect to {}", endpoint.socket().display()))?;
        let (stream, _) = DefaultStream::from_unix_stream(stream)?;
        let conn = RustConnection::connect_to_stream_with_auth_info(stream, 0, auth::NAME.to_vec(), endpoint.cookie.to_vec()).context("X11 handshake")?;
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
        let mut fd = libc::pollfd { fd: self.conn.stream().as_raw_fd(), events: libc::POLLIN, revents: 0 };
        let ms = timeout.as_millis().min(i32::MAX as u128) as i32;
        // One valid pollfd, owned here, for the length of the call.
        let n = unsafe { libc::poll(&mut fd, 1, ms) };
        if n < 0 {
            let e = std::io::Error::last_os_error();
            return if e.kind() == std::io::ErrorKind::Interrupted { Ok(false) } else { Err(e) };
        }
        Ok(n > 0)
    }
}
