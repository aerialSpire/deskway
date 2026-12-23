//! One running scrcpy-server: pushed and started over the shell, its video and control sockets
//! reached through the device's transport (`localabstract:scrcpy_<scid>`), one reader thread per
//! socket and one for the server's own output. Everything arrives as [`Event`]s on one channel.

use std::fs::File;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpStream};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};

use super::control::{read_device_message, ControlMessage, DeviceMessage};
use super::video::{read_codec, read_packet, AccessUnit, Assembler, Output};
use super::{server_command, socket_name, Options, REMOTE_PATH};
use crate::server::Device;
use crate::shell::{ShellEvent, ShellProcess, Stopper};

/// How long the server has to start listening.
const START_TIMEOUT: Duration = Duration::from_secs(15);
const RETRY_EVERY: Duration = Duration::from_millis(100);
/// The server writes the dummy byte as soon as it accepts the connection.
const DUMMY_TIMEOUT: Duration = Duration::from_secs(3);
/// When the video ends, the server's exit status (with its output) is a better reason than "the
/// socket closed", so it gets this long to arrive.
const EXIT_GRACE: Duration = Duration::from_secs(1);
/// How much of the server's output is kept for the reason it ended.
const OUTPUT_TAIL: usize = 4096;

#[derive(Debug)]
pub enum Event {
    /// A capture session started at this size (first, and after a rotation or a reset). Touch
    /// positions refer to it; the next video unit is a key frame.
    Size { width: u32, height: u32 },
    Video(AccessUnit),
    Device(DeviceMessage),
    /// The session is over; sent once, last.
    Ended(End),
}

#[derive(Debug, PartialEq, Eq)]
pub enum End {
    /// The server process ended, with its last output.
    ServerExited { status: u8, output: String },
    /// The connection to the device was lost (unplugged, adb restarted).
    Disconnected,
    /// The server sent something this client does not understand.
    Failed(String),
}

/// Sends `Ended` once, whichever reader gets there first.
#[derive(Clone)]
struct Events {
    tx: Sender<Event>,
    ended: Arc<AtomicBool>,
}

impl Events {
    /// False once nobody listens.
    fn send(&self, event: Event) -> bool {
        self.tx.send(event).is_ok()
    }

    fn end(&self, end: End) {
        if !self.ended.swap(true, Ordering::SeqCst) {
            let _ = self.tx.send(Event::Ended(end));
        }
    }
}

/// The last bytes of the server's output.
#[derive(Default)]
struct Tail(Vec<u8>);

impl Tail {
    fn push(&mut self, data: &[u8]) {
        self.0.extend_from_slice(data);
        let excess = self.0.len().saturating_sub(OUTPUT_TAIL);
        self.0.drain(..excess);
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.0).trim().to_string()
    }
}

pub struct Session {
    control: Mutex<TcpStream>,
    /// One reader takes the events; the session itself may be shared between threads.
    events: Mutex<Receiver<Event>>,
    sockets: Vec<TcpStream>,
    server: Stopper,
    threads: Vec<JoinHandle<()>>,
}

impl Session {
    /// Pushes `server` (from [`super::ensure_server`]), starts it and connects. To restart after
    /// [`Event::Ended`], start a new session.
    pub fn start(device: &Device, server: &Path, options: &Options) -> Result<Session> {
        let mut jar = File::open(server).with_context(|| format!("could not open {}", server.display()))?;
        device.push(&mut jar, REMOTE_PATH, 0o644).context("pushing scrcpy-server")?;
        let mut scid = [0u8; 4];
        getrandom::getrandom(&mut scid)?;
        let scid = u32::from_be_bytes(scid) & 0x7fff_ffff;

        let (tx, events) = channel();
        let events_out = Events { tx, ended: Arc::new(AtomicBool::new(false)) };
        let shell = device.spawn_shell(&server_command(scid, options))?;
        let server = shell.stopper()?;
        let tail = Arc::new(Mutex::new(Tail::default()));
        let (exited_tx, exited) = channel();
        let mut threads = vec![spawn("scrcpy-server", {
            let (events, tail) = (events_out.clone(), tail.clone());
            move || watch_server(shell, &tail, &events, exited_tx)
        })?];

        let connected = connect(device, &socket_name(scid), &exited, &tail);
        let (video, control) = match connected {
            Ok(sockets) => sockets,
            Err(e) => {
                server.stop();
                for thread in threads {
                    let _ = thread.join();
                }
                return Err(e);
            }
        };
        let sockets = vec![video.try_clone()?, control.try_clone()?];
        let control_reader = control.try_clone()?;
        threads.push(spawn("scrcpy-video", {
            let events = events_out.clone();
            move || read_video(video, &events, &exited)
        })?);
        threads.push(spawn("scrcpy-control", move || read_control(control_reader, &events_out))?);
        Ok(Session { control: Mutex::new(control), events: Mutex::new(events), sockets, server, threads })
    }

    pub fn events(&self) -> std::sync::MutexGuard<'_, Receiver<Event>> {
        self.events.lock().unwrap()
    }

    pub fn send(&self, message: &ControlMessage) -> Result<()> {
        let bytes = message.encode()?;
        self.control.lock().unwrap().write_all(&bytes).context("the scrcpy control socket closed")
    }

    /// A key frame (with a new [`Event::Size`] before it) as soon as the device can encode one.
    pub fn request_keyframe(&self) -> Result<()> {
        self.send(&ControlMessage::ResetVideo)
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        for socket in &self.sockets {
            let _ = socket.shutdown(Shutdown::Both);
        }
        self.server.stop();
        for thread in self.threads.drain(..) {
            let _ = thread.join();
        }
    }
}

fn spawn(name: &str, f: impl FnOnce() + Send + 'static) -> Result<JoinHandle<()>> {
    Ok(thread::Builder::new().name(name.into()).spawn(f)?)
}

/// Connects the video socket, then the control socket. The server listens only once it has
/// started, so the first connection is retried until the dummy byte shows it reached the server.
fn connect(device: &Device, name: &str, exited: &Receiver<()>, tail: &Mutex<Tail>) -> Result<(TcpStream, TcpStream)> {
    let deadline = Instant::now() + START_TIMEOUT;
    let mut video = loop {
        match exited.recv_timeout(RETRY_EVERY) {
            Err(RecvTimeoutError::Timeout) => {}
            _ => bail!("scrcpy-server stopped while starting: {}", tail.lock().unwrap().text()),
        }
        if Instant::now() > deadline {
            bail!("scrcpy-server did not start listening: {}", tail.lock().unwrap().text());
        }
        let Ok(mut stream) = device.local_abstract(name) else { continue };
        stream.set_read_timeout(Some(DUMMY_TIMEOUT))?;
        let mut dummy = [0u8; 1];
        if matches!(stream.read(&mut dummy), Ok(1)) {
            break stream;
        }
    };
    let control = device.local_abstract(name).context("connecting the scrcpy control socket")?;
    // The codec id follows once the encoder is configured.
    video.set_read_timeout(Some(START_TIMEOUT))?;
    read_codec(&mut video)?;
    video.set_read_timeout(None)?;
    control.set_read_timeout(None)?;
    control.set_nodelay(true)?;
    Ok((video, control))
}

fn watch_server(mut shell: ShellProcess, tail: &Mutex<Tail>, events: &Events, exited: Sender<()>) {
    let end = loop {
        match shell.next_event() {
            Ok(ShellEvent::Stdout(data) | ShellEvent::Stderr(data)) => tail.lock().unwrap().push(&data),
            Ok(ShellEvent::Exit(status)) => break End::ServerExited { status, output: tail.lock().unwrap().text() },
            Err(_) => break End::Disconnected,
        }
    };
    events.end(end);
    let _ = exited.send(());
}

fn read_video(mut video: TcpStream, events: &Events, exited: &Receiver<()>) {
    let mut assembler = Assembler::default();
    let failure = loop {
        match read_packet(&mut video) {
            Ok(Some(packet)) => {
                let event = match assembler.push(packet) {
                    Some(Output::Size { width, height }) => Event::Size { width, height },
                    Some(Output::Unit(unit)) => Event::Video(unit),
                    None => continue,
                };
                if !events.send(event) {
                    return;
                }
            }
            Ok(None) => break None,
            Err(e) => break Some(e),
        }
    };
    match failure {
        // A closed socket: the server's exit or the lost device explains it better.
        None => {
            let _ = exited.recv_timeout(EXIT_GRACE);
            events.end(End::Disconnected);
        }
        Some(e) => events.end(End::Failed(format!("{e:#}"))),
    }
}

fn read_control(mut control: TcpStream, events: &Events) {
    loop {
        match read_device_message(&mut control) {
            Ok(Some(message)) => {
                if !events.send(Event::Device(message)) {
                    return;
                }
            }
            // The video reader reports the end of the session.
            Ok(None) => return,
            Err(e) => return events.end(End::Failed(format!("{e:#}"))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_output_tail_keeps_the_last_bytes() {
        let mut tail = Tail::default();
        tail.push(&vec![b'a'; OUTPUT_TAIL]);
        tail.push(b"\nERROR: boom\n");
        assert_eq!(tail.0.len(), OUTPUT_TAIL);
        assert!(tail.text().ends_with("ERROR: boom"));
    }

    #[test]
    fn only_the_first_end_is_sent() {
        let (tx, rx) = channel();
        let events = Events { tx, ended: Arc::new(AtomicBool::new(false)) };
        events.clone().end(End::Disconnected);
        events.end(End::Failed("later".into()));
        assert!(matches!(rx.try_recv(), Ok(Event::Ended(End::Disconnected))));
        assert!(rx.try_recv().is_err());
    }
}
