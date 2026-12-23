//! One running scrcpy-server: pushed and started over the shell, its video and control sockets
//! reached through the device's transport (`localabstract:scrcpy_<scid>`), one reader thread per
//! socket and one for the server's own output. Everything they read is an [`Event`] for one sink.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};

use super::control::{read_device_message, ControlMessage, DeviceMessage};
use super::video::{read_codec, read_packet, AccessUnit, Assembler, Output};
use super::{server_command, socket_name, Options};
use crate::quote::quote;
use crate::server::Device;
use crate::shell::{ShellEvent, ShellProcess};
use crate::stream::{Limit, Stopper, Stream};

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

/// Where a session's events go; false once nobody listens.
type Sink = dyn Fn(Event) -> bool + Send + Sync;

/// Sends `Ended` once, whichever reader gets there first, and nothing after it.
#[derive(Clone)]
struct Events {
    sink: Arc<Sink>,
    ended: Arc<AtomicBool>,
}

impl Events {
    fn new(sink: Arc<Sink>) -> Events {
        Events { sink, ended: Arc::default() }
    }

    fn send(&self, event: Event) -> bool {
        !self.ended.load(Ordering::SeqCst) && (self.sink)(event)
    }

    fn end(&self, end: End) {
        if !self.ended.swap(true, Ordering::SeqCst) {
            (self.sink)(Event::Ended(end));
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
    control: Mutex<Stream>,
    /// Closed first when the session is dropped, which ends the readers.
    connections: Vec<Stopper>,
    threads: Vec<JoinHandle<()>>,
}

/// Puts the server in `file` on the device under a name of its own, since each server removes
/// its file as it starts; where it is.
pub(super) fn push(device: &Device, file: &Path) -> Result<String> {
    let mut jar = File::open(file).context("could not open scrcpy-server")?;
    let mut name = [0u8; 8];
    getrandom::getrandom(&mut name)?;
    let remote = format!("/data/local/tmp/deskway-scrcpy-{:016x}.jar", u64::from_be_bytes(name));
    device.push(&mut jar, &remote, 0o644).context("sending scrcpy-server to the device")?;
    Ok(remote)
}

impl Session {
    /// Pushes `server` (from [`super::SERVER`]), starts it and connects, which takes a moment.
    /// Its events go to `sink`, the first ones before this returns. To restart after
    /// [`Event::Ended`], start a new session.
    pub fn start(device: &Device, server: &Path, options: &Options, sink: impl Fn(Event) -> bool + Send + Sync + 'static) -> Result<Session> {
        let remote = push(device, server)?;
        Self::run(device, &remote, options, Arc::new(sink)).inspect_err(|_| {
            // A server that did not start left its file.
            let _ = device.shell(&format!("rm -f {}", quote(&remote)));
        })
    }

    fn run(device: &Device, remote: &str, options: &Options, sink: Arc<Sink>) -> Result<Session> {
        let mut scid = [0u8; 4];
        getrandom::getrandom(&mut scid)?;
        let scid = u32::from_be_bytes(scid) & 0x7fff_ffff;

        let events_out = Events::new(sink);
        let shell = device.spawn_shell(&server_command(remote, scid, options), None)?;
        let server = shell.stopper()?;
        let tail = Arc::new(Mutex::new(Tail::default()));
        let (exited_tx, exited) = channel();
        let mut threads = vec![spawn("scrcpy-server", {
            let (events, tail) = (events_out.clone(), tail.clone());
            move || watch_server(shell, &tail, &events, exited_tx)
        })?];

        let (video, control) = match connect(device, &socket_name(scid), options.video, &exited, &tail) {
            Ok(sockets) => sockets,
            Err(e) => {
                server.stop();
                for thread in threads {
                    let _ = thread.join();
                }
                return Err(e);
            }
        };
        let mut connections = vec![control.stopper()?];
        let control_reader = control.try_clone()?;
        if let Some(video) = video {
            connections.push(video.stopper()?);
            let events = events_out.clone();
            threads.push(spawn("scrcpy-video", move || read_video(video, &events, &exited))?);
        }
        connections.push(server);
        threads.push(spawn("scrcpy-control", move || read_control(control_reader, &events_out))?);
        Ok(Session { control: Mutex::new(control), connections, threads })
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
        for connection in &self.connections {
            connection.stop();
        }
        for thread in self.threads.drain(..) {
            let _ = thread.join();
        }
    }
}

fn spawn(name: &str, f: impl FnOnce() + Send + 'static) -> Result<JoinHandle<()>> {
    Ok(thread::Builder::new().name(name.into()).spawn(f)?)
}

/// Connects the video socket, if there is to be one, then the control socket. The server listens
/// only once it has started, so the first connection is retried until the dummy byte shows it
/// reached the server.
fn connect(device: &Device, name: &str, video: bool, exited: &Receiver<()>, tail: &Mutex<Tail>) -> Result<(Option<Stream>, Stream)> {
    let deadline = Instant::now() + START_TIMEOUT;
    let mut first = loop {
        match exited.recv_timeout(RETRY_EVERY) {
            Err(RecvTimeoutError::Timeout) => {}
            _ => bail!("scrcpy-server stopped while starting: {}", tail.lock().unwrap().text()),
        }
        if Instant::now() > deadline {
            bail!("scrcpy-server did not start listening: {}", tail.lock().unwrap().text());
        }
        let Ok(mut stream) = device.local_abstract(name, Limit::Total(DUMMY_TIMEOUT)) else { continue };
        let mut dummy = [0u8; 1];
        if matches!(stream.read(&mut dummy), Ok(1)) {
            break stream;
        }
    };
    if !video {
        first.limit(Limit::Quiet);
        return Ok((None, first));
    }
    let control = device.local_abstract(name, Limit::Quiet).context("connecting the scrcpy control socket")?;
    // The codec id follows once the encoder is configured.
    first.limit(Limit::Total(START_TIMEOUT));
    read_codec(&mut first)?;
    first.limit(Limit::Quiet);
    Ok((Some(first), control))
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

fn read_video(mut video: Stream, events: &Events, exited: &Receiver<()>) {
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

fn read_control(mut control: Stream, events: &Events) {
    loop {
        match read_device_message(&mut control) {
            Ok(Some(message)) => {
                if !events.send(Event::Device(message)) {
                    return;
                }
            }
            // The server's watcher or the video reader reports the end of the session.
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
    fn the_end_is_sent_once_and_last() {
        let (tx, rx) = channel();
        let events = Events::new(Arc::new(move |event| tx.send(event).is_ok()));
        assert!(events.send(Event::Size { width: 1, height: 2 }));
        events.clone().end(End::Disconnected);
        events.end(End::Failed("later".into()));
        assert!(!events.send(Event::Size { width: 1, height: 2 }));
        let seen: Vec<Event> = rx.try_iter().collect();
        assert!(matches!(seen[..], [Event::Size { .. }, Event::Ended(End::Disconnected)]), "{seen:?}");
    }
}
