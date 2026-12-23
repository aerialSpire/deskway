//! The connection to the app: the abstract local socket it listens on, named in
//! [`SOCKET_ENV`] by the app when it starts this program. Only the app's own user may be at the
//! other end; the app checks the same of this side.

use std::io::{BufReader, Write};
use std::os::android::net::SocketAddrExt;
use std::os::fd::AsRawFd;
use std::os::unix::net::{SocketAddr, UnixStream};
use std::sync::mpsc::{channel, Receiver, Sender};

use anyhow::{bail, ensure, Context, Result};

use wire::types::Form;

use super::bridge::{self, AppMessage, HostMessage};

pub const SOCKET_ENV: &str = "DESKWAY_BRIDGE";

pub struct Link {
    pub out: Sender<HostMessage>,
    /// Ends when the app closes the bridge.
    pub incoming: Receiver<AppMessage>,
    pub model: String,
    pub sdk: u32,
    /// Whether this is a phone or a tablet.
    pub form: Form,
    /// The highest H.264 level_idc the phone's encoder has.
    pub level: u8,
}

/// Connects to the app and exchanges greetings.
pub fn connect() -> Result<Link> {
    let name = std::env::var(SOCKET_ENV).with_context(|| format!("{SOCKET_ENV} is not set: this program is started by the Deskway app"))?;
    let stream = UnixStream::connect_addr(&SocketAddr::from_abstract_name(name.as_bytes())?).context("connect to the app")?;
    ensure!(peer_uid(&stream)? == unsafe { libc::getuid() }, "the bridge is not the app's");
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    writer.write_all(&bridge::encode(&HostMessage::Hello { v: bridge::VERSION }))?;
    let (model, sdk, form, level) = match bridge::read(&mut reader)? {
        Some(AppMessage::Hello { v, model, sdk, form, level }) if v == bridge::VERSION => (model, sdk, form, level),
        Some(AppMessage::Hello { v, .. }) => bail!("the app speaks bridge version {v}, this host {}", bridge::VERSION),
        other => bail!("the app did not greet: {other:?}"),
    };

    let (out, to_app) = channel::<HostMessage>();
    std::thread::Builder::new().name("bridge-out".into()).spawn(move || {
        for message in to_app {
            if let Err(e) = writer.write_all(&bridge::encode(&message)) {
                eprintln!("bridge: {e}");
                break;
            }
        }
    })?;
    let (from_app, incoming) = channel();
    std::thread::Builder::new().name("bridge-in".into()).spawn(move || loop {
        match bridge::read(&mut reader) {
            Ok(Some(message)) => {
                if from_app.send(message).is_err() {
                    break;
                }
            }
            Ok(None) => break,
            Err(e) => {
                eprintln!("bridge: {e}");
                break;
            }
        }
    })?;
    Ok(Link { out, incoming, model, sdk, form, level })
}

fn peer_uid(stream: &UnixStream) -> Result<libc::uid_t> {
    let mut cred = libc::ucred { pid: 0, uid: 0, gid: 0 };
    let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    // SO_PEERCRED fills a ucred of the given size for a connected local socket.
    let r = unsafe { libc::getsockopt(stream.as_raw_fd(), libc::SOL_SOCKET, libc::SO_PEERCRED, (&raw mut cred).cast(), &mut len) };
    ensure!(r == 0, std::io::Error::last_os_error());
    Ok(cred.uid)
}
