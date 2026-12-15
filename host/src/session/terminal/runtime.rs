//! Windows user runtime. The live PTY never belongs to an IPC connection.
//! Each connection gets a disposable subscription and a bounded replay.
use std::collections::BTreeMap;
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, mpsc::{sync_channel, SyncSender}};
use serde::{Deserialize, Serialize};
use crate::platform::{Pty, pty::{PtyEvent, PtyEvents, ProgramSource, OUTPUT_FRAMES}, shells::OpenedPty};
use crate::terminal_send::Token;
use super::{groups::Assignment, replay::History};

// Positions are in the original PTY stream, before OSC filtering or replay trimming.
#[derive(Clone, Copy, Default, Serialize, Deserialize)]
pub(crate) struct ReadMarks {
    pub seen: u64,
    pub cleared: u64,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Record {
    #[serde(default)]
    pub read: ReadMarks,
    pub id: u64,
    pub number: u64,
    pub since: u64,
    pub joined: u64,
    pub name: Option<String>,
    pub device: Option<String>,
    pub assignment: Assignment,
    pub holder_rev: u64,
}

pub(crate) type Save = Box<dyn FnOnce(bool) -> io::Result<()> + Send>;

pub(crate) struct Recovered {
    pub epoch: String,
    pub last_id: u64,
    pub shells: Vec<(Record, Token, OpenedPty)>,
}

pub(crate) type Recover = Arc<dyn Fn(u64, bool) -> io::Result<Recovered> + Send + Sync>;

#[derive(Default)]
struct Stream {
    history: History,
    bytes: u64,
    wall: u64,
    directory: Option<String>,
    ended: bool,
    generation: u64,
    sink: Option<SyncSender<PtyEvent>>,
    writable: Option<Arc<dyn Fn() + Send + Sync>>,
}

struct Console {
    id: u64,
    record: Mutex<Option<Record>>,
    pty: Mutex<Box<dyn Pty>>,
    stream: Arc<Mutex<Stream>>,
    token: Token,
    directory: PathBuf,
    shell: Option<wire::types::ShellChoice>,
}

struct Subscription {
    read: ReadMarks,
    console: Arc<Console>,
    generation: u64,
}

impl Console {
    fn subscribe(self: &Arc<Self>, read: ReadMarks) -> OpenedPty {
        let pty = Subscription { read, console: self.clone(), generation: 0 };
        OpenedPty { pty: Box::new(pty), directory: self.directory.clone() }
    }
}

struct State {
    next: u64,
    consoles: BTreeMap<u64, Arc<Console>>,
    retiring: bool,
}

pub(crate) struct Runtime {
    pub epoch: String,
    state: Mutex<State>,
}

impl Runtime {
    pub fn new() -> Self {
        Self {
            epoch: wire::crypto::hex(&wire::crypto::random::<16>()),
            state: Mutex::new(State { next: 0, consoles: BTreeMap::new(), retiring: false }),
        }
    }

    pub fn maintenance(&self, update: bool) -> bool {
        let mut state = self.state.lock().unwrap();
        state.consoles.retain(|_, c| !c.stream.lock().unwrap().ended);
        state.retiring |= update && state.consoles.is_empty();
        state.retiring
    }

    pub fn open(&self, token: Token, start: impl FnOnce() -> io::Result<OpenedPty>) -> io::Result<OpenedPty> {
        let mut state = self.state.lock().unwrap();
        if state.retiring { return Err(io::ErrorKind::WouldBlock.into()); }
        let OpenedPty { mut pty, directory } = start()?;
        let stream = Arc::new(Mutex::new(Stream::default()));
        let output = stream.clone();
        let writable = stream.clone();
        pty.listen(PtyEvents {
            output: Box::new(move |event| {
                let sink = {
                    let mut stream = output.lock().unwrap();
                    match &event {
                        PtyEvent::Bytes(bytes, cwd) => {
                            stream.bytes += bytes.len() as u64;
                            stream.wall = super::registry::unix_seconds(std::time::SystemTime::now());
                            stream.history.append(bytes);
                            if cwd.is_some() { stream.directory.clone_from(cwd); }
                        }
                        _ => stream.ended = true,
                    }
                    stream.sink.clone()
                };
                // Never hold the history lock across flow control. A disconnected
                // subscriber only loses its subscription, not the console reader.
                if let Some(sink) = sink { let _ = sink.send(event); }
                true
            }),
            writable: Arc::new(move || {
                let notify = writable.lock().unwrap().writable.clone();
                if let Some(notify) = notify { notify(); }
            }),
        })?;
        state.next += 1;
        let id = state.next;
        let console = Arc::new(Console {
            shell: pty.shell_choice().cloned(), pty: Mutex::new(pty), stream,
            id, token, directory, record: Mutex::new(None),
        });
        state.consoles.insert(id, console.clone());
        Ok(console.subscribe(ReadMarks::default()))
    }

    pub fn recover(&self) -> Recovered {
        let state = self.state.lock().unwrap();
        let shells = state.consoles.iter().filter_map(|(&id, c)| {
            let stream = c.stream.lock().unwrap();
            if stream.ended || stream.generation == 0 { return None; }
            // A disconnect between CreateProcess and the registry acknowledgement
            // must not leave a live process unreachable.
            let record = c.record.lock().unwrap().clone().unwrap_or(Record {
                read: ReadMarks::default(), id, number: id, since: 0, joined: id, name: None, device: None,
                assignment: Assignment::Inherit, holder_rev: 0,
            });
            let opened = c.subscribe(record.read);
            Some((record, c.token, opened))
        }).collect();
        Recovered { epoch: self.epoch.clone(), last_id: state.next, shells }
    }
}

impl Write for Subscription {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> { self.console.pty.lock().unwrap().write(bytes) }
    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

impl Pty for Subscription {
    fn metadata(&self, record: Record) -> Save {
        let console = self.console.clone();
        Box::new(move |_| {
            if record.id != console.id { return Err(io::ErrorKind::InvalidData.into()); }
            *console.record.lock().unwrap() = Some(record);
            Ok(())
        })
    }
    fn runtime_id(&self) -> Option<u64> { Some(self.console.id) }
    fn shell_choice(&self) -> Option<&wire::types::ShellChoice> { self.console.shell.as_ref() }
    fn set_workspace_unlock(&mut self, unlocked: bool) { self.console.pty.lock().unwrap().set_workspace_unlock(unlocked); }
    fn program_source(&self) -> Option<ProgramSource> { self.console.pty.lock().unwrap().program_source() }
    fn resize(&mut self, rows: u16, cols: u16) -> io::Result<()> { self.console.pty.lock().unwrap().resize(rows, cols) }
    fn redraw(&mut self, rows: u16, cols: u16) -> io::Result<()> { self.console.pty.lock().unwrap().redraw(rows, cols) }
    fn terminate(&mut self) -> io::Result<bool> {
        let stopped = self.console.pty.lock().unwrap().terminate()?;
        if stopped { self.console.stream.lock().unwrap().ended = true; }
        Ok(stopped)
    }

    fn listen(&mut self, mut events: PtyEvents) -> io::Result<()> {
        let (tx, rx) = sync_channel(OUTPUT_FRAMES);
        let mut stream = self.console.stream.lock().unwrap();
        if stream.ended { return Err(io::ErrorKind::BrokenPipe.into()); }
        let (prefix, offset) = stream.history.start(wire::terminal::REPLAY_HISTORY);
        let history = stream.history.parts(&prefix, offset).concat();
        let cwd = stream.directory.clone();
        let (total, wall) = (stream.bytes, stream.wall);
        let read = self.read;
        let writable = events.writable.clone();
        std::thread::Builder::new().name("terminal-subscription".into()).spawn(move || {
            // Keep acknowledgements between the old output and any later events,
            // even when replay combines several native reads into a single frame.
            let mut rest = history.as_slice();
            while !rest.is_empty() {
                let mut len = rest.len().min(wire::terminal::FRAME);
                for mark in [read.seen, read.cleared] {
                    let tail = total.saturating_sub(mark);
                    if mark > 0 && tail < rest.len() as u64 {
                        len = len.min(rest.len() - tail as usize);
                    }
                }
                let (chunk, next) = rest.split_at(len);
                let end = total.saturating_sub(next.len() as u64);
                if !(events.output)(PtyEvent::History(chunk.to_vec(), cwd.clone(), end, wall)) { return; }
                rest = next;
            }
            for event in rx {
                if !(events.output)(event) { break; }
            }
        })?;
        stream.generation += 1;
        self.generation = stream.generation;
        stream.writable = Some(writable);
        stream.sink = Some(tx);
        Ok(())
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let mut stream = self.console.stream.lock().unwrap();
        // An open rejected before the first listener must not leave a hidden shell.
        if stream.generation == 0 && !stream.ended {
            stream.ended = true;
            drop(stream);
            let _ = self.console.pty.lock().unwrap().terminate();
        } else if stream.generation == self.generation {
            stream.sink = None;
            stream.writable = None;
        }
    }
}
