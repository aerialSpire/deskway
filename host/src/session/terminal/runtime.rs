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

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Record {
    pub id: u64,
    pub number: u64,
    pub since: u64,
    pub joined: u64,
    pub name: Option<String>,
    pub device: Option<String>,
    pub assignment: Assignment,
    pub holder_rev: u64,
}

pub(crate) struct Recovered {
    pub epoch: String,
    pub last_id: u64,
    pub shells: Vec<(Record, Token, OpenedPty)>,
}

pub(crate) type Recover = Arc<dyn Fn(u64, bool) -> io::Result<Recovered> + Send + Sync>;

#[derive(Default)]
struct Stream {
    history: History,
    directory: Option<String>,
    ended: bool,
    generation: u64,
    sink: Option<SyncSender<PtyEvent>>,
    writable: Option<Arc<dyn Fn() + Send + Sync>>,
}

struct Console {
    pty: Mutex<Box<dyn Pty>>,
    stream: Arc<Mutex<Stream>>,
    record: Mutex<Option<Record>>,
    token: Token,
    directory: PathBuf,
    shell: Option<wire::types::ShellChoice>,
}

struct Subscription {
    console: Arc<Console>,
    generation: u64,
}

impl Console {
    fn subscribe(self: &Arc<Self>) -> OpenedPty {
        let pty = Subscription { console: self.clone(), generation: 0 };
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
        let console = Arc::new(Console {
            shell: pty.shell_choice().cloned(), pty: Mutex::new(pty), stream,
            record: Mutex::new(None), token, directory,
        });
        state.next += 1;
        let key = state.next;
        state.consoles.insert(key, console.clone());
        Ok(console.subscribe())
    }

    pub fn recover(&self) -> Recovered {
        let state = self.state.lock().unwrap();
        let shells = state.consoles.iter().filter_map(|(&id, c)| {
            if c.stream.lock().unwrap().ended { return None; }
            // A disconnect between CreateProcess and the registry acknowledgement
            // must not leave a live process unreachable.
            let record = c.record.lock().unwrap().clone().unwrap_or(Record {
                id, number: id, since: 0, joined: id, name: None, device: None,
                assignment: Assignment::Inherit, holder_rev: 0,
            });
            Some((record, c.token, c.subscribe()))
        }).collect();
        Recovered { epoch: self.epoch.clone(), last_id: state.next, shells }
    }
}

impl Write for Subscription {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> { self.console.pty.lock().unwrap().write(bytes) }
    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

impl Pty for Subscription {
    fn remember(&mut self, record: Record) -> io::Result<()> {
        *self.console.record.lock().unwrap() = Some(record);
        Ok(())
    }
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
        let writable = events.writable.clone();
        std::thread::Builder::new().name("terminal-subscription".into()).spawn(move || {
            for chunk in history.chunks(wire::terminal::FRAME) {
                if !(events.output)(PtyEvent::History(chunk.to_vec(), cwd.clone())) { return; }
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
        if stream.generation == self.generation {
            stream.sink = None;
            stream.writable = None;
        }
    }
}
