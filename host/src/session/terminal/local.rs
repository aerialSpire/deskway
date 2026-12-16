//! The terminal driver for local streams. I/O and the renderer run on the other end of
//! a bounded connection, so the driver never blocks on a write under the registry lock.

use std::collections::VecDeque;
use std::io::{self, ErrorKind};
use std::time::Instant;
use std::sync::{mpsc::{self, SyncSender}, Arc, Condvar, Mutex};

use wire::control::Control;
use wire::terminal::{PaneEvent, PaneRequest, Terminal as Msg};

use super::{registry::{Lease, LocalTerminals, Selection, ShellReply}, Port, PumpError, Terminal};

#[derive(Clone, Default)]
pub(crate) struct LocalSlot(Arc<Mutex<Option<LocalTerminals>>>);

impl LocalSlot {
    pub fn publish(&self, terminals: Option<LocalTerminals>) {
        *self.0.lock().unwrap() = terminals;
    }

    pub fn get(&self) -> Option<LocalTerminals> {
        self.0.lock().unwrap().clone()
    }
}

pub(crate) struct Frame {
    pub binary: bool,
    pub bytes: Vec<u8>,
}

const QUEUE_FRAMES: usize = 32;

#[derive(Default)]
struct Queue {
    frames: VecDeque<Frame>,
    bytes: usize,
}

#[derive(Default)]
struct Queues {
    incoming: [Queue; 2],
    closed: bool,
}

struct Link {
    queues: Mutex<Queues>,
    changed: Condvar,
    driver: Option<SyncSender<()>>,
}

pub(crate) struct Connection {
    link: Arc<Link>,
    side: usize,
}

impl Connection {
    fn pair(driver: Option<SyncSender<()>>) -> (Self, Self) {
        let link = Arc::new(Link { queues: Mutex::default(), changed: Condvar::new(), driver });
        (Self { link: link.clone(), side: 0 }, Self { link, side: 1 })
    }

    pub fn cancel(&self) {
        let mut queues = self.link.queues.lock().unwrap();
        *queues = Queues { closed: true, ..Queues::default() };
        self.changed();
        self.wake_driver();
    }

    pub fn finish(&self) {
        self.link.queues.lock().unwrap().closed = true;
        self.changed();
        self.wake_driver();
    }

    fn discard_output(&self) {
        let mut queues = self.link.queues.lock().unwrap();
        let output = &mut queues.incoming[1 - self.side];
        output.frames.retain(|frame| !frame.binary);
        output.bytes = output.frames.iter().map(|frame| frame.bytes.len()).sum();
        self.changed();
    }

    fn closed(&self) -> bool {
        self.link.queues.lock().unwrap().closed
    }

    fn changed(&self) {
        self.link.changed.notify_all();
    }

    fn wake_driver(&self) {
        if let Some(driver) = &self.link.driver {
            let _ = driver.try_send(());
        }
    }

    fn send_with(&self, frame: Frame, wait: bool) -> io::Result<bool> {
        let mut queues = self.link.queues.lock().unwrap();
        loop {
            if queues.closed { return Err(ErrorKind::BrokenPipe.into()); }
            if frame.bytes.len() > wire::terminal::FRAME {
                return Err(io::Error::new(ErrorKind::InvalidInput, "frame too large"));
            }
            let to = &mut queues.incoming[1 - self.side];
            if to.frames.len() < QUEUE_FRAMES {
                to.bytes += frame.bytes.len();
                to.frames.push_back(frame);
                self.changed();
                if self.side == 1 { self.wake_driver(); }
                return Ok(true);
            }
            if !wait { return Ok(false); }
            queues = self.link.changed.wait(queues).unwrap();
        }
    }

    /// Ignore late window input while the window drains the driver's final frames.
    pub fn send(&self, frame: Frame) -> io::Result<()> {
        match self.send_with(frame, false) {
            Ok(true) => Ok(()),
            Ok(false) => Err(ErrorKind::WouldBlock.into()),
            Err(e) if e.kind() == ErrorKind::BrokenPipe => Ok(()),
            Err(e) => Err(e),
        }
    }

    #[cfg(windows)]
    pub fn send_wait(&self, frame: Frame) -> io::Result<()> {
        self.send_with(frame, true).map(|_| ())
    }

    fn receive_with(&self, wait: bool) -> Option<Frame> {
        let mut queues = self.link.queues.lock().unwrap();
        loop {
            let from = &mut queues.incoming[self.side];
            if let Some(frame) = from.frames.pop_front() {
                from.bytes -= frame.bytes.len();
                self.changed();
                if self.side == 1 { self.wake_driver(); }
                return Some(frame);
            }
            if queues.closed || !wait { return None; }
            queues = self.link.changed.wait(queues).unwrap();
        }
    }

    pub fn receive(&self) -> Option<Frame> {
        self.receive_with(true)
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.finish();
    }
}

impl Port for Connection {
    fn write(&mut self, binary: bool, data: &[u8]) -> anyhow::Result<bool> {
        Ok(self.send_with(Frame { binary, bytes: data.into() }, false)?)
    }

    fn buffered(&mut self) -> usize {
        self.link.queues.lock().unwrap().incoming[1 - self.side].bytes
    }
}

#[cfg(windows)]
pub(crate) fn connection_pair() -> (Connection, Connection) {
    Connection::pair(None)
}

pub(crate) fn control(lease: Option<Lease>, request: Control, reply: impl FnOnce(String) + Send + 'static) -> io::Result<()> {
    std::thread::Builder::new().name("terminal-control".into()).spawn(move || {
        reply(control_reply(lease, request));
    }).inspect_err(|error| eprintln!("start terminal control: {error}"))?;
    Ok(())
}

fn control_reply(lease: Option<Lease>, request: Control) -> String {
    let change = match request {
        Control::Shells {} => None,
        Control::SetShell { seq, id } => Some((seq, id)),
        Control::TerminalGroup { seq, op } => {
            let ok = lease.is_some_and(|lease| lease.edit_group(op));
            return serde_json::to_string(&Control::TerminalGroupResult { seq, ok }).expect("group result serializes");
        }
        _ => return ShellReply::failed(None).into_json(),
    };
    let Some(lease) = lease else { return ShellReply::failed(change.map(|(seq, _)| seq)).into_json(); };
    let reply = lease.shell_reply(change);
    lease.publish_shell_reply(&reply, str::to_owned)
}

pub(crate) fn connect(lease: Lease) -> io::Result<Connection> {
    let (wake, ready) = mpsc::sync_channel(1);
    let (mut driver, client) = Connection::pair(Some(wake.clone()));
    std::thread::Builder::new().spawn(move || {
        let notify = Arc::new(move || { let _ = wake.try_send(()); });
        let mut terminal = Terminal::new(lease.clone(), {
            let notify = notify.clone();
            move || notify()
        });
        terminal.negotiate(false, false);

        let mut bound = None;
        let mut announced = false;
        let mut event = None;
        while !driver.closed() {
            if bound.is_some() && !lease.is_admitted() { driver.discard_output(); break; }

            if let Some(message) = &event {
                let bytes = serde_json::to_vec(message).expect("pane event serializes");
                match driver.write(false, &bytes) {
                    Ok(true) => { event = None; continue; }
                    Ok(false) => { if ready.recv().is_err() { break; } continue; }
                    Err(_) => break,
                }
            }

            let frame = driver.receive_with(false);
            let received = frame.is_some();
            if let Some(frame) = frame {
                let pane = (!frame.binary).then(|| serde_json::from_slice::<PaneRequest>(&frame.bytes).ok()).flatten();
                match (bound, pane) {
                    (None, Some(PaneRequest::Bind { id, rows, cols, group })) if rows > 0 && cols > 0 && lease.is_admitted() => {
                        if let Some(id) = id {
                            if group.is_some() { break; }
                            if lease.bind(id, notify.clone()) {
                                bound = Some(id);
                            } else {
                                terminal.refuse_open();
                            }
                        } else {
                            terminal.open(rows, cols, group.map_or(Selection::New, Selection::Group), None);
                            bound = terminal.attachment.as_ref().map(|key| key.terminal);
                        }
                        if let Some(id) = bound {
                            event = lease.pane_bound(id);
                            continue;
                        }
                    }
                    (Some(bound), Some(PaneRequest::TakePane { id, holder_rev, rows, cols }))
                        if bound == id && rows > 0 && cols > 0 => {
                        if terminal.stream.is_none() {
                            terminal.open(rows, cols, Selection::Id { id, mode: super::OpenMode::Confirmed(holder_rev) }, None);
                        }
                    }
                    (Some(bound), Some(PaneRequest::Rename { name })) => lease.rename(bound, &name),
                    (Some(bound), Some(PaneRequest::Focus)) => {
                        lease.seen(bound);
                        lease.pane_focus(bound, true);
                    }
                    (Some(bound), Some(PaneRequest::Blur)) => lease.pane_focus(bound, false),
                    (Some(bound), None) => {
                        let open = (!frame.binary).then(|| serde_json::from_slice::<Msg>(&frame.bytes).ok()).flatten();
                        if let Some(Msg::Open { id: Some(id), new: None, take, holder_rev: None, group: None, dir: None, replay_limit: None, .. }) = open {
                            if id != bound || (take != Some(true) && !announced) { break; }
                            if terminal.stream.is_none() {
                                terminal.message(true, false, frame.bytes);
                            }
                        } else if matches!(open, Some(Msg::Open { .. })) {
                            break;
                        } else {
                            terminal.message(true, frame.binary, frame.bytes);
                        }
                    }
                    _ => break,
                }
            }

            if bound.is_some_and(|id| lease.take_send_unavailable(id)) {
                event = Some(PaneEvent::SendUnavailable {});
                continue;
            }

            match terminal.pump(&mut driver) {
                Ok(_) if terminal.finished() => {
                    terminal.transport_closed(Instant::now());
                    if bound.is_none() { break; }
                    announced = false;
                    continue;
                }
                Ok(true) => continue,
                Ok(false) => {}
                Err(failure) => {
                    let broken = matches!(failure, PumpError::Transport(_));
                    terminal.pump_failed(failure);
                    if broken { break; }
                    continue;
                }
            }

            if let Some(id) = bound {
                if terminal.stream.is_none() {
                    match lease.pane_ready(id) {
                        Some(true) if !announced => {
                            announced = true;
                            event = Some(PaneEvent::AttachReady { id });
                            continue;
                        }
                        None => break,
                        _ => {}
                    }
                }
            }
            if !received && ready.recv().is_err() { break; }
        }
        if let Some(id) = bound { lease.unbind(id); }
        terminal.transport_closed(Instant::now());
    })?;
    Ok(client)
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::registry::{fake_pty, Registry};
    use crate::wake::Waker;
    use std::time::Duration;
    use wire::terminal::{DetachReason, Terminal as Msg};

    #[test]
    fn local_control_rejects_other_messages_and_reports_denied_shell_changes() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let lease = registry.local_handle().lease(crate::platform::WorkspaceState::READY.user.unwrap()).unwrap();
        for (lease, request, expected) in [
            (Some(lease), Control::Audio { on: true }, Control::ShellSettings { shells: Vec::new(), current: None, directory: None }),
            (None, Control::SetShell { seq: 3, id: "cmd".into() }, Control::SetShellResult { seq: 3, ok: false }),
        ] {
            let (send, reply) = mpsc::channel();
            control(lease, request, move |json| send.send(json).unwrap()).unwrap();
            let json = reply.recv_timeout(Duration::from_secs(5)).unwrap();
            assert_eq!(serde_json::from_str::<Control>(&json).unwrap(), expected);
        }
    }

    #[test]
    fn the_bound_pane_can_choose_a_terminal_after_a_typing_refusal() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let desk = registry.admit("session".into(), "Browser".into(), "device".into());
        let attachment = desk.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
        let id = attachment.key.terminal;
        let local = registry.local_handle();
        let user = local.user().unwrap();
        desk.record_input(&attachment.key, Instant::now());
        let pane = connect(local.lease(user).unwrap()).unwrap();
        let send = |message: serde_json::Value| {
            pane.send(Frame { binary: false, bytes: serde_json::to_vec(&message).unwrap() }).unwrap();
        };
        let receive = || {
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                if let Some(frame) = pane.receive_with(false) {
                    assert!(!frame.binary);
                    return serde_json::from_slice::<serde_json::Value>(&frame.bytes).unwrap();
                }
                assert!(!pane.closed() && Instant::now() < deadline, "expected a pane reply");
                std::thread::sleep(Duration::from_millis(1));
            }
        };

        send(serde_json::json!({"t": "bind", "id": id, "rows": 24, "cols": 80}));
        assert_eq!(receive(), serde_json::json!({"t": "bound", "id": id, "number": 1}));
        send(serde_json::json!({"t": "open", "id": id, "take": true, "rows": 24, "cols": 80}));
        assert_eq!(receive(), serde_json::json!({"t": "error", "why": "typing", "holder": "Browser"}));
        assert!(attachment.key.revoked().is_none());
        let rev = local.status(user).unwrap().1[0].holder_rev;
        let confirm = |holder_rev: u64| send(serde_json::json!({
            "t": "take-pane", "id": id, "holder_rev": holder_rev, "rows": 24, "cols": 80
        }));
        confirm(rev + 1);
        assert_eq!(receive()["why"], "open");
        assert!(attachment.key.revoked().is_none());
        confirm(rev);
        let opened = receive();
        assert_eq!(opened["t"], "opened");
        assert_eq!(opened["id"], id);
        assert_eq!(opened["number"], 1);
        assert!(!pane.closed());
    }

    #[test]
    fn a_late_ack_leaves_the_final_frame_for_the_window() {
        for message in [Msg::Exit { code: 17 }, Msg::Detached { reason: DetachReason::Taken }] {
            let (mut driver, client) = Connection::pair(None);
            let bytes = serde_json::to_vec(&message).unwrap();
            assert!(driver.write(false, &bytes).unwrap());
            drop(driver);

            let ack = serde_json::to_vec(&Msg::Ack { bytes: 1 }).unwrap();
            client.send(Frame { binary: false, bytes: ack }).unwrap();
            let final_frame = client.receive().unwrap();
            assert!(!final_frame.binary);
            assert_eq!(final_frame.bytes, bytes);
            assert!(client.receive().is_none());
        }
    }
}
