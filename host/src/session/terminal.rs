//! A terminal attachment to the host's PTY.

use std::collections::VecDeque;
use std::fmt;
use std::io;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::Context;
use wire::terminal::{DetachReason, ReplayEncoding, Terminal as Msg, TerminalError, FRAME, INPUT_WINDOW, OUTPUT_WINDOW, REPLAY_HISTORY};

use crate::i18n::t;
use wire::control::Control;
use wire::types::Reason;
use registry::{AttachError, AttachmentId, Closed, Lease, OpenMode, Release, Selection, Shell};
use replay::History;

pub mod registry;
pub(crate) mod groups;
#[cfg(desktop_host)]
pub(crate) mod local;
pub(crate) mod osc;
mod program_status;
mod reopen;
mod replay;
#[cfg(windows)]
pub(crate) mod runtime;
mod status_loader;
mod status_rules;
use super::credit::Credit;

const HIGH: usize = 64 * 1024;
pub(super) const LOW: usize = 16 * 1024;

type Notify = Arc<dyn Fn() + Send + Sync>;

pub(super) trait Port {
    /// Returns false if the transport did not accept the frame.
    fn write(&mut self, binary: bool, data: &[u8]) -> anyhow::Result<bool>;
    fn buffered(&mut self) -> usize;
}

#[cfg(test)]
pub(super) struct FakePort {
    pub buffered: usize,
    pub result: Result<bool, io::ErrorKind>,
    pub writes: Vec<(bool, Vec<u8>)>,
}

#[cfg(test)]
impl Default for FakePort {
    fn default() -> Self {
        Self { buffered: 0, result: Ok(true), writes: Vec::new() }
    }
}

#[cfg(test)]
impl Port for FakePort {
    fn write(&mut self, binary: bool, data: &[u8]) -> anyhow::Result<bool> {
        self.writes.push((binary, data.to_vec()));
        Ok(self.result.map_err(io::Error::from)?)
    }

    fn buffered(&mut self) -> usize {
        self.buffered
    }
}

#[derive(Debug)]
pub(super) enum PumpError {
    Terminal(anyhow::Error),
    Transport(anyhow::Error),
}

// Shell::output passes through send errors alongside PTY errors.
#[derive(Debug)]
struct PortWrite(anyhow::Error);

impl fmt::Display for PortWrite {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0, f)
    }
}

impl std::error::Error for PortWrite {}

#[derive(Default)]
struct OutputCredit {
    paused: bool,
    window: Credit,
}

impl OutputCredit {
    fn capacity(&mut self, buffered: usize) -> usize {
        self.paused = if self.paused { buffered >= LOW } else { buffered >= HIGH };
        if self.paused { 0 } else { FRAME.min(HIGH - buffered).min(self.window.available(OUTPUT_WINDOW)) }
    }

    fn acknowledge(&mut self, bytes: usize) -> bool {
        self.window.acknowledge(bytes)
    }
}

#[derive(Default)]
struct Input {
    queued: VecDeque<Vec<u8>>,
    written: usize,
    credit: Credit,
}

impl Input {
    fn receive(&mut self, bytes: Vec<u8>) -> bool {
        if bytes.is_empty() { return true; }
        if !self.credit.take(bytes.len(), INPUT_WINDOW) { return false; }
        self.queued.push_back(bytes);
        true
    }

    fn write(&mut self, pty: &mut (impl io::Write + ?Sized), offset: &mut usize) -> io::Result<bool> {
        if let Some(bytes) = self.queued.front() {
            match pty.write(&bytes[*offset..]) {
                Ok(n) => {
                    *offset += n;
                    self.written += n;
                    if *offset == bytes.len() {
                        self.queued.pop_front();
                        *offset = 0;
                    }
                    return Ok(n > 0 && !self.queued.is_empty());
                }
                Err(e) if retry(&e) => {}
                Err(e) => return Err(e),
            }
        }
        Ok(false)
    }

    fn acknowledge(&mut self, send: impl FnOnce(usize) -> anyhow::Result<bool>) -> anyhow::Result<bool> {
        if self.written == 0 || !send(self.written)? {
            return Ok(false);
        }
        self.credit.acknowledge(self.written);
        self.written = 0;
        Ok(true)
    }
}

struct Replay {
    // The complete compressed stream, or the terminal state prefix of a raw replay.
    head: Vec<u8>,
    encoding: Option<ReplayEncoding>,
    offset: usize,
    len: usize,
    sent: usize,
}

impl Replay {
    fn new(history: &History, gzip: bool, limit: Option<usize>) -> Self {
        let (head, offset) = history.start(limit.unwrap_or(REPLAY_HISTORY));
        let len = head.len() + history.bytes.len() - offset;
        if let Some(bytes) = (gzip && len > 0).then(|| replay::gzip(history.parts(&head, offset)).ok()).flatten().filter(|bytes| bytes.len() < len) {
            return Self { len: bytes.len(), head: bytes, encoding: Some(ReplayEncoding::Gzip), offset, sent: 0 };
        }
        Self { head, encoding: None, offset, len, sent: 0 }
    }
}

struct Stream {
    size: (u16, u16),
    replay: Option<Replay>,
    input: Input,
    output: Vec<u8>,
    credit: OutputCredit,
    close_on_exit: bool,
}

impl Stream {
    fn new(rows: u16, cols: u16, replay: Option<Replay>) -> Self {
        Self { size: (rows, cols), replay, input: Input::default(), output: Vec::new(), credit: OutputCredit::default(), close_on_exit: false }
    }

    fn resize(&mut self, shell: &mut Shell, rows: u16, cols: u16) -> io::Result<()> {
        self.size = (rows, cols);
        if self.replay.is_none() {
            shell.pty.resize(rows, cols)?;
        }
        Ok(())
    }

    fn pump(&mut self, shell: &mut Shell, buffered: usize, mut send: impl FnMut(bool, &[u8]) -> anyhow::Result<bool>) -> anyhow::Result<(bool, Option<i32>)> {
        let replied = shell.write_replies().context("write PTY colour reply")?;
        let capacity = self.credit.capacity(buffered);
        if let Some(replay) = &mut self.replay {
            if replay.sent < replay.len {
                let chunk = if replay.encoding.is_some() {
                    &replay.head[replay.sent..(replay.sent + capacity).min(replay.len)]
                } else {
                    self.output.clear();
                    self.output.extend(shell.replay.parts(&replay.head, replay.offset).into_iter().flatten().skip(replay.sent).take(capacity));
                    self.output.as_slice()
                };
                let sent = !chunk.is_empty() && send(true, chunk)?;
                if sent {
                    replay.sent += chunk.len();
                    self.credit.window.take(chunk.len(), OUTPUT_WINDOW);
                }
                return Ok((sent || replied, None));
            }
            // Refresh the foreground program only after the emulator consumed the replay.
            if self.credit.window.outstanding() != 0 {
                return Ok((replied, None));
            }
            if let Err(e) = shell.pty.redraw(self.size.0, self.size.1) {
                eprintln!("{}: {e}", t("terminal.redraw_failed"));
            }
            self.replay = None;
        }
        // At most one slice of output and one write per pass, even with a busy PTY.
        let (sent, exit) = shell.output(capacity, |data| send(true, data))?;
        self.credit.window.take(sent, OUTPUT_WINDOW);
        if exit.is_some() { return Ok((false, exit)); }
        let writing = !shell.reply_pending() && self.input.write(&mut *shell.pty, &mut shell.typed).context("write PTY")?;
        let acked = self.input.acknowledge(|bytes| {
            send(false, &serde_json::to_vec(&Msg::Ack { bytes })?)
        })?;
        Ok((sent > 0 || replied || writing || acked, exit))
    }
}

fn retry(e: &io::Error) -> bool {
    matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted)
}

// A new terminal goes into a group or starts in a folder, not both; returning to one takes neither.
fn placed(target: Selection, group: Option<String>, dir: Option<String>) -> Option<Selection> {
    match (group, dir) {
        (Some(group), None) if target == Selection::New => Some(Selection::Group(group)),
        (None, Some(dir)) if target == Selection::New => Some(Selection::In(dir.into())),
        (None, None) => Some(target),
        _ => None,
    }
}

fn selection(id: Option<u64>, new: Option<bool>, intent: (Option<bool>, Option<bool>, Option<u64>)) -> Option<Selection> {
    match (id, new, intent) {
        (Some(id), None, (None | Some(false), None, None)) => Some(Selection::Id { id, mode: OpenMode::Return }),
        (Some(id), None, (Some(true), None | Some(false), None)) => Some(Selection::Id { id, mode: OpenMode::Choose }),
        (Some(id), None, (Some(true), Some(true), None)) => Some(Selection::Id { id, mode: OpenMode::Force }),
        (Some(id), None, (Some(true), None, Some(revision))) => Some(Selection::Id { id, mode: OpenMode::Earlier(revision) }),
        (None, Some(true), (None, None, None)) => Some(Selection::New),
        _ => None,
    }
}

pub struct Terminal {
    lease: Lease,
    notify: Notify,
    /// A browser confirms the release before its channel closes; the local pane does not.
    release_receipt: bool,
    replay_gzip: bool,
    attachment: Option<AttachmentId>,
    stream: Option<Stream>,
    reply: Option<Msg>,
    done: bool,
}

impl Terminal {
    pub fn new(lease: Lease, notify: impl Fn() + Send + Sync + 'static) -> Self {
        Self { lease, notify: Arc::new(notify), release_receipt: false, replay_gzip: false, attachment: None, stream: None, reply: None, done: false }
    }

    pub(super) fn negotiate(&mut self, release_receipt: bool, replay_gzip: bool) {
        self.release_receipt = release_receipt;
        self.replay_gzip = replay_gzip;
    }

    fn finish(&mut self, reply: Option<Msg>) {
        self.stream = None;
        self.reply = reply;
        self.done = true;
    }

    fn detach(&self, why: Release) {
        if let Some(key) = &self.attachment { self.lease.detach(key, why); }
    }

    fn check_revocation(&mut self) -> bool {
        let Some(reason) = self.attachment.as_ref().and_then(AttachmentId::revoked) else { return false };
        // The receiver needs the terminal ID before it can report the loss.
        if !matches!(self.reply, Some(Msg::Opened { .. })) {
            self.attachment = None;
            let reply = if reason == Reason::Taken {
                Msg::Detached { reason: DetachReason::Taken }
            } else {
                Msg::Error { why: TerminalError::Io, holder: None }
            };
            self.finish(Some(reply));
        }
        true
    }

    fn error(&mut self, why: TerminalError) {
        self.detach(Release::Protocol);
        if !self.check_revocation() {
            self.finish(Some(Msg::Error { why, holder: None }));
        }
    }

    fn refuse_open(&mut self) {
        eprintln!("terminal open refused: terminal ended or is held by another device");
        self.finish(Some(Msg::Error { why: TerminalError::Open, holder: None }));
    }

    fn open(&mut self, rows: u16, cols: u16, target: Selection, replay_limit: Option<usize>) {
        let result = self.lease.attach(target, rows, cols, self.notify.clone(), self.replay_gzip, replay_limit);
        match result {
            Ok(Some(registry::Attachment { key, number, replay })) => {
                let truncated = replay.as_ref().is_some_and(|replay| replay.offset > 0);
                self.reply = Some(Msg::Opened {
                    id: Some(key.terminal), number,
                    replay: replay.as_ref().map(|replay| replay.len),
                    encoding: replay.as_ref().and_then(|replay| replay.encoding),
                    truncated: truncated.then_some(true),
                    holder_rev: truncated.then_some(key.holder_rev),
                });
                self.attachment = Some(key);
                self.stream = Some(Stream::new(rows, cols, replay));
            }
            Ok(None) => self.refuse_open(),
            Err(AttachError::Typing(holder)) => self.finish(Some(Msg::Error { why: TerminalError::Typing, holder: Some(holder) })),
            Err(AttachError::Start(e)) => {
                eprintln!("terminal start failed: {e:#}");
                self.error(TerminalError::Start);
            }
        }
    }

    pub(super) fn message(&mut self, active: bool, binary: bool, bytes: Vec<u8>) {
        if self.check_revocation() || self.done {
            return;
        }
        if bytes.len() > FRAME {
            self.error(TerminalError::Protocol);
            return;
        }
        if binary {
            if let (Some(stream), Some(key)) = (&mut self.stream, &self.attachment) {
                let typed = !bytes.is_empty();
                if !stream.input.receive(bytes) {
                    self.error(TerminalError::Protocol);
                } else if typed {
                    self.lease.record_input(key, Instant::now());
                }
            }
            return;
        }
        match serde_json::from_slice(&bytes) {
            Ok(Msg::Open { rows, cols, id, new, take, force, holder_rev, group, dir, replay_limit })
                if active && rows > 0 && cols > 0 && self.stream.is_none()
                    && replay_limit.is_none_or(|limit| (1..=REPLAY_HISTORY).contains(&limit)) => {
                match selection(id, new, (take, force, holder_rev)).and_then(|target| placed(target, group, dir)) {
                    Some(target) => self.open(rows, cols, target, replay_limit),
                    None => self.error(TerminalError::Protocol),
                }
            }
            Ok(Msg::Resize { rows, cols }) if rows > 0 && cols > 0 => {
                if let (Some(stream), Some(key)) = (&mut self.stream, &self.attachment) {
                    if let Some(Err(e)) = self.lease.with_shell(key, |shell, _| {
                        let result = stream.resize(shell, rows, cols);
                        let closed = result.is_err().then_some(Closed::Io);
                        (result, closed)
                    }) {
                        eprintln!("{}: {e}", t("terminal.io"));
                        self.error(TerminalError::Io);
                    }
                }
            }
            Ok(Msg::Ack { bytes }) => {
                if let Some(stream) = &mut self.stream {
                    if !stream.credit.acknowledge(bytes) {
                        self.error(TerminalError::Protocol);
                    }
                }
            }
            Ok(Msg::Close {}) => {
                self.detach(Release::Explicit(Reason::Left));
                if !self.check_revocation() {
                    self.finish(self.release_receipt.then_some(Msg::Released {}));
                }
            }
            Ok(Msg::Terminate {}) if active => match self.attachment.as_ref().and_then(|key| self.lease.terminate(key)) {
                Some(Ok(true)) => self.finish(Some(Msg::Closed {})),
                Some(Ok(false)) => {} // The stream will drain the shell's output and send exit.
                Some(Err(e)) => {
                    eprintln!("terminal close failed: {e:#}");
                    self.reply = Some(Msg::Error { why: TerminalError::Close, holder: None });
                }
                None => self.error(TerminalError::Protocol),
            },
            _ => self.error(TerminalError::Protocol),
        }
    }

    pub(super) fn id(&self) -> Option<u64> {
        self.attachment.as_ref().filter(|key| key.revoked().is_none()).map(|key| key.terminal)
    }

    pub(super) fn terminated(&mut self, terminated: bool) {
        if terminated {
            self.finish(Some(Msg::Closed {}));
        } else if let Some(stream) = &mut self.stream {
            // The process has already exited. Drain its output before closing.
            stream.close_on_exit = true;
        }
    }

    pub(super) fn pump(&mut self, port: &mut impl Port) -> Result<bool, PumpError> {
        self.check_revocation();
        if let Some(reply) = &self.reply {
            let bytes = serde_json::to_vec(reply).map_err(|e| PumpError::Terminal(e.into()))?;
            if !port.write(false, &bytes).map_err(PumpError::Transport)? {
                return Ok(false);
            }
            self.reply = None;
            self.check_revocation();
            if self.stream.is_none() {
                return Ok(true);
            }
        }
        let buffered = port.buffered();
        let (Some(stream), Some(key)) = (&mut self.stream, &self.attachment) else { return Ok(false) };
        let Some(result) = self.lease.with_shell(key, |shell, accessible| {
            let result = stream.pump(shell, buffered, |binary, data| {
                if binary && !accessible() { return Ok(false); }
                Ok(port.write(binary, data).map_err(PortWrite)?)
            }).map_err(|e| match e.downcast::<PortWrite>() {
                Ok(PortWrite(e)) => PumpError::Transport(e),
                Err(e) => PumpError::Terminal(e),
            });
            let closed = match &result {
                Ok((_, exit)) => exit.map(Closed::Exit),
                Err(PumpError::Terminal(_)) => Some(Closed::Io),
                Err(PumpError::Transport(_)) => None,
            };
            (result, closed)
        }) else { return Ok(false) };
        let (progress, exit) = result?;
        if let Some(code) = exit {
            let reply = if stream.close_on_exit { Msg::Closed {} } else { Msg::Exit { code } };
            self.finish(Some(reply));
        }
        Ok(progress || exit.is_some())
    }

    pub(super) fn pump_failed(&mut self, failure: PumpError) {
        let error = match failure {
            PumpError::Terminal(error) | PumpError::Transport(error) => error,
        };
        eprintln!("{}: {error:#}", t("terminal.io"));
        self.detach(self.loss_cause(Instant::now()));
        self.finish(Some(Msg::Error { why: TerminalError::Io, holder: None }));
    }

    #[cfg(desktop_host)]
    fn finished(&self) -> bool {
        self.done && self.reply.is_none()
    }

    pub(super) fn discard_reply(&mut self) {
        self.reply = None;
    }

    #[cfg(desktop_host)]
    pub(super) fn open_url_guard(&self, id: u64) -> Option<impl Fn() -> bool + Send + 'static> {
        let key = self.attachment.as_ref().filter(|key| key.terminal == id)?.clone();
        let lease = self.lease.clone();
        Some(move || lease.is_admitted() && lease.with_shell(&key, |_, _| ((), None)).is_some())
    }

    pub(super) fn poll_send_offers(&self, cx: &mut super::Cx) -> Option<Instant> {
        let key = self.attachment.as_ref()?;
        let mut channel = cx.rtc.channel(cx.control()?)?;
        self.lease.with_shell(key, |shell, _| {
            while let Some(paths) = shell.offers.front() {
                let offer = Control::TerminalSendOffer { id: key.terminal, paths: paths.to_vec() };
                let bytes = serde_json::to_vec(&offer).expect("terminal send offer serializes");
                if !channel.write(false, &bytes).unwrap_or(false) {
                    return (Some(Instant::now() + Duration::from_millis(10)), None);
                }
                shell.offers.pop();
            }
            (None, None)
        }).flatten()
    }

    pub(super) fn loss_cause(&self, at: Instant) -> Release {
        if self.release_receipt { Release::Lost(at) } else { Release::Explicit(Reason::Failed) }
    }

    pub(super) fn transport_closed(&mut self, lost_at: Instant) {
        self.detach(self.loss_cause(lost_at));
        self.attachment = None;
        self.stream = None;
        self.reply = None;
        self.done = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_terminal_goes_into_a_group_or_starts_in_a_folder_but_not_both() {
        let returning = || Selection::Id { id: 3, mode: OpenMode::Return };
        for (target, group, dir, placed_as) in [
            (Selection::New, None, None, Some(Selection::New)),
            (Selection::New, Some("g"), None, Some(Selection::Group("g".into()))),
            (Selection::New, None, Some("/srv/app"), Some(Selection::In("/srv/app".into()))),
            (Selection::New, Some("g"), Some("/srv/app"), None),
            (returning(), None, Some("/srv/app"), None),
            (returning(), Some("g"), None, None),
            (returning(), None, None, Some(returning())),
        ] {
            assert_eq!(placed(target, group.map(str::to_owned), dir.map(str::to_owned)), placed_as);
        }
    }

    #[test]
    fn refused_and_failed_start_have_distinct_error_replies() {
        let (updates, _) = crate::wake::Waker::default().channel();
        let registry = registry::Registry::new(|_, _| Err(std::io::Error::other("test PTY start failure")), updates);
        let desk = registry.admit("session".into(), "Browser".into(), "device".into());
        for (target, expected) in [(Selection::Id { id: 99, mode: OpenMode::Return }, TerminalError::Open),
            (Selection::New, TerminalError::Start)] {
            let mut terminal = Terminal::new(desk.clone(), || {});
            terminal.open(24, 80, target, None);
            assert!(matches!(terminal.reply, Some(Msg::Error { why, holder: None }) if why == expected));
        }
    }

    #[test]
    fn open_selections_accept_only_consistent_fields() {
        let returning = |mode| Some(Selection::Id { id: 7, mode });
        for (id, new, take, expected) in [
            (None, None, None, None),
            (Some(7), None, None, returning(OpenMode::Return)),
            (None, Some(true), None, Some(Selection::New)),
            (None, Some(false), None, None),
            (Some(7), Some(true), None, None),
            (Some(7), Some(false), None, None),
            (Some(7), None, Some(true), returning(OpenMode::Choose)),
            (Some(7), None, Some(false), returning(OpenMode::Return)),
            (None, None, Some(true), None),
            (Some(7), Some(true), Some(true), None),
        ] {
            assert_eq!(selection(id, new, (take, None, None)), expected);
        }
        assert_eq!(selection(Some(7), None, (Some(true), None, Some(3))), returning(OpenMode::Earlier(3)));
        assert_eq!(selection(Some(7), None, (Some(true), Some(true), None)), returning(OpenMode::Force));
        assert_eq!(selection(Some(7), None, (None, Some(true), None)), None);
        assert_eq!(selection(Some(7), None, (Some(true), Some(true), Some(3))), None);
    }

    #[test]
    fn input_credit_returns_only_after_a_pty_write_and_a_sent_ack() {
        let mut input = Input::default();
        for _ in 0..INPUT_WINDOW / FRAME {
            assert!(input.receive(vec![3; FRAME]));
        }
        assert!(!input.receive(vec![4]));
        assert!(!input.acknowledge(|_| panic!("no input was written")).unwrap());

        let mut short = [0; 7];
        let mut offset = 0;
        input.write(&mut short.as_mut_slice(), &mut offset).unwrap();
        assert_eq!(short, [3; 7]);
        assert!(!input.acknowledge(|bytes| { assert_eq!(bytes, 7); Ok(false) }).unwrap());
        assert!(!input.receive(vec![4]));

        assert!(input.acknowledge(|bytes| { assert_eq!(bytes, 7); Ok(true) }).unwrap());
        assert!(!input.acknowledge(|_| panic!("credit already returned")).unwrap());
        assert!(!input.receive(vec![4; 8]));
        assert!(input.receive(vec![4; 7]));
        let mut rest = Vec::new();
        while !input.queued.is_empty() {
            input.write(&mut rest, &mut offset).unwrap();
        }
        assert_eq!(rest.len(), INPUT_WINDOW);
        assert!(rest[..INPUT_WINDOW - 7].iter().all(|&byte| byte == 3));
        assert_eq!(rest[INPUT_WINDOW - 7..], [4; 7]);
    }

    #[test]
    fn output_uses_buffer_hysteresis_and_emulator_credit() {
        let mut flow = OutputCredit::default();
        for (buffered, expected) in [(0, FRAME), (HIGH - 1, 1), (HIGH, 0), (LOW, 0), (LOW - 1, FRAME)] {
            assert_eq!(flow.capacity(buffered), expected);
        }
        assert!(flow.window.take(OUTPUT_WINDOW, OUTPUT_WINDOW));
        assert_eq!(flow.capacity(0), 0);
        for invalid in [0, OUTPUT_WINDOW + 1] {
            assert!(!flow.acknowledge(invalid));
            assert_eq!(flow.window.outstanding(), OUTPUT_WINDOW);
        }
        assert!(flow.acknowledge(7));
        assert_eq!(flow.capacity(0), 7);
    }
}
