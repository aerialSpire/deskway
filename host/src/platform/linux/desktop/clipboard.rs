//! The desktop's clipboard (the CLIPBOARD selection), text only, as the shared clipboard
//! (`crate::clipboard::Native`) uses it.
//!
//! Owning a selection in X means answering every program that pastes from it, so a thread of
//! its own holds a small window and what it serves: text put there by this host, or the
//! browser's announced copy, whose text is asked of the browser (`ClipboardRender`) only when a
//! program pastes, and handed over when it comes (X lets the answer wait). XFixes reports
//! another program copying; while sharing is on its text is announced to the browser. The
//! thread is connected only while it shares or serves something, and sleeps otherwise.
//! Pictures, HTML and files are not offered: a copy of only those is reported unsupported.

use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use x11rb::connection::{Connection, RequestConnection};
use x11rb::protocol::xfixes::{ConnectionExt as _, SelectionEventMask};
use x11rb::protocol::xproto::{
    Atom, AtomEnum, ConnectionExt as _, CreateWindowAux, EventMask, GetPropertyReply, PropMode, Property, SelectionNotifyEvent, SelectionRequestEvent, Window, WindowClass,
    SELECTION_NOTIFY_EVENT,
};
use x11rb::protocol::Event;
use x11rb::wrapper::ConnectionExt as _;
use wire::types::{ClipboardError, FormatKind};

use super::supervise::DisplayWatch;
use super::x11::Display;
use crate::clipboard::{self, Data, Format, PendingRender, Read, INLINE_MAX, RENDER_DEADLINE};
use crate::platform::PlatformEvent;
use crate::video::NoDisplay;

/// How long a program that owns the clipboard has to hand its text over, or its next part.
const READ_TIMEOUT: Duration = Duration::from_secs(2);
/// How often the thread looks for requests and expired renders between operations.
const POLL: Duration = Duration::from_millis(50);
/// A copied text larger than this is not read.
const TEXT_MAX: usize = 64 << 20;

enum Op {
    Share(bool),
    Announce(u64, Vec<Format>),
    Provide { id: String, gen: u64, format: FormatKind, data: Option<Data>, reply: Sender<bool> },
    Get(Sender<Result<Option<String>>>),
    Set(String, Sender<Result<()>>),
    /// The desktop came or went.
    Desktop,
}

/// The clipboard of the desktop running now.
pub struct Clipboard {
    ops: Sender<Op>,
    _desktop: DisplayWatch,
}

impl Clipboard {
    /// Its thread; changes and render requests go to `events`.
    pub fn start(events: Sender<PlatformEvent>) -> Clipboard {
        let (ops, rx) = channel();
        std::thread::Builder::new().name("virtual desktop clipboard".into()).spawn(move || serve(rx, events)).expect("spawn the clipboard thread");
        let to_thread = ops.clone();
        let desktop = DisplayWatch::start(move || {
            let _ = to_thread.send(Op::Desktop);
        });
        Clipboard { ops, _desktop: desktop }
    }

    fn ask<T>(&self, op: impl FnOnce(Sender<T>) -> Op) -> Result<T> {
        let (tx, rx) = channel();
        self.ops.send(op(tx)).ok().context("the clipboard thread ended")?;
        rx.recv().context("the clipboard thread ended")
    }

    /// The clipboard's text; `None` when it holds none.
    pub fn text(&self) -> Result<Option<String>> {
        self.ask(Op::Get)?
    }

    /// Puts `text` on the clipboard, held until a program copies something else.
    pub fn set_text(&self, text: String) -> Result<()> {
        self.ask(|reply| Op::Set(text, reply))?
    }
}

impl clipboard::Native for Clipboard {
    fn share(&self, on: bool) {
        let _ = self.ops.send(Op::Share(on));
    }

    fn announce(&self, gen: u64, formats: Vec<Format>) {
        let _ = self.ops.send(Op::Announce(gen, formats));
    }

    fn provide(&self, id: &str, gen: u64, format: FormatKind, data: Option<Data>) -> bool {
        self.ask(|reply| Op::Provide { id: id.to_string(), gen, format, data, reply }).unwrap_or(false)
    }

    fn read(&self, kind: FormatKind, _: Option<u32>) -> Result<Read, ClipboardError> {
        if kind != FormatKind::Text {
            return Err(ClipboardError::Unsupported);
        }
        match self.text() {
            Ok(Some(text)) => Ok(Read::text(FormatKind::Text, text)),
            Ok(None) => Err(ClipboardError::Gone),
            Err(e) => {
                eprintln!("virtual desktop clipboard: {e:#}");
                Err(ClipboardError::Io)
            }
        }
    }

    fn put_image(&self, _: &[u8]) -> bool {
        false
    }

    /// Received files as their paths, one per line: the clipboard here holds text only.
    fn put_files(&self, paths: &[PathBuf]) -> bool {
        self.set_text(clipboard::paths_text(paths)).is_ok()
    }
}

#[derive(Clone, Copy)]
struct Atoms {
    clipboard: Atom,
    utf8: Atom,
    targets: Atom,
    text: Atom,
    incr: Atom,
    property: Atom,
}

impl Atoms {
    fn is_text(&self, target: Atom) -> bool {
        [self.utf8, self.text, AtomEnum::STRING.into()].contains(&target)
    }
}

/// What this host serves while it owns the clipboard.
enum Held {
    Nothing,
    Text(String),
    /// The browser's copy of generation `gen`: its text is asked for when a program pastes.
    Browser(u64),
}

/// A program's paste waiting for the browser's text.
struct Waiting {
    render: PendingRender,
    request: SelectionRequestEvent,
}

/// A connection with the window that owns the clipboard, and what it holds.
struct Owner {
    d: Display,
    window: Window,
    atoms: Atoms,
    held: Held,
    waiting: Vec<Waiting>,
    /// Another program copied since the last look.
    copied: bool,
}

impl Owner {
    fn open() -> Result<Owner> {
        let d = Display::current()?;
        d.conn.xfixes_query_version(5, 0)?.reply()?;
        let window = d.conn.generate_id()?;
        d.conn.create_window(0, window, d.root, -1, -1, 1, 1, 0, WindowClass::INPUT_ONLY, 0, &CreateWindowAux::new().event_mask(EventMask::PROPERTY_CHANGE))?.check()?;
        let atoms = Atoms {
            clipboard: d.atom("CLIPBOARD")?,
            utf8: d.atom("UTF8_STRING")?,
            targets: d.atom("TARGETS")?,
            text: d.atom("TEXT")?,
            incr: d.atom("INCR")?,
            property: d.atom("DESKWAY_CLIPBOARD")?,
        };
        let mask = SelectionEventMask::SET_SELECTION_OWNER | SelectionEventMask::SELECTION_WINDOW_DESTROY | SelectionEventMask::SELECTION_CLIENT_CLOSE;
        d.conn.xfixes_select_selection_input(window, atoms.clipboard, mask)?.check()?;
        Ok(Owner { d, window, atoms, held: Held::Nothing, waiting: Vec::new(), copied: false })
    }

    /// Takes the clipboard to serve `held`.
    fn own(&mut self, held: Held) -> Result<()> {
        self.d.conn.set_selection_owner(self.window, self.atoms.clipboard, x11rb::CURRENT_TIME)?;
        if self.d.conn.get_selection_owner(self.atoms.clipboard)?.reply()?.owner != self.window {
            bail!("another program kept the clipboard");
        }
        self.cancel_waiting()?;
        self.held = held;
        Ok(())
    }

    /// Withdraws the browser's copy, leaving anyone else's alone.
    fn withdraw(&mut self) -> Result<()> {
        if matches!(self.held, Held::Browser(_)) {
            self.held = Held::Nothing;
            self.d.conn.set_selection_owner(x11rb::NONE, self.atoms.clipboard, x11rb::CURRENT_TIME)?;
        }
        self.cancel_waiting()
    }

    fn cancel_waiting(&mut self) -> Result<()> {
        for w in std::mem::take(&mut self.waiting) {
            self.answer(&w.request, None)?;
        }
        Ok(())
    }

    fn get(&mut self) -> Result<Option<String>> {
        let a = self.atoms;
        // The server's word, not a SelectionClear that may still be on its way.
        let owner = self.d.conn.get_selection_owner(a.clipboard)?.reply()?.owner;
        if owner == self.window {
            return Ok(match &self.held {
                Held::Text(text) => Some(text.clone()),
                Held::Nothing | Held::Browser(_) => None,
            });
        }
        if owner == x11rb::NONE {
            return Ok(None);
        }
        self.d.conn.convert_selection(self.window, a.clipboard, a.utf8, a.property, x11rb::CURRENT_TIME)?;
        self.d.conn.flush()?;
        let window = self.window;
        let Event::SelectionNotify(e) = self.wait_for(|e| matches!(e, Event::SelectionNotify(e) if e.requestor == window))? else { unreachable!("asked for") };
        if e.property == x11rb::NONE {
            return Ok(None);
        }
        let whole = self.take_property()?;
        let mut text = Vec::new();
        if whole.type_ != a.incr {
            text = whole.value;
        } else {
            // Too large for one property: it comes in parts, each written once the last was
            // taken, and an empty one ends it.
            loop {
                self.d.conn.flush()?;
                self.wait_for(|e| matches!(e, Event::PropertyNotify(e) if e.window == window && e.atom == a.property && e.state == Property::NEW_VALUE))?;
                let part = self.take_property()?.value;
                if part.is_empty() {
                    break;
                }
                text.extend_from_slice(&part);
                if text.len() > TEXT_MAX {
                    bail!("the copied text is larger than {} MB", TEXT_MAX >> 20);
                }
            }
        }
        Ok(Some(String::from_utf8_lossy(&text).into_owned()))
    }

    /// What a program wrote for us, taken off the window (which asks for the next part).
    fn take_property(&self) -> Result<GetPropertyReply> {
        Ok(self.d.conn.get_property(true, self.window, self.atoms.property, AtomEnum::ANY, 0, u32::MAX / 4)?.reply()?)
    }

    /// The next event `wanted` takes, handling the others meanwhile.
    fn wait_for(&mut self, wanted: impl Fn(&Event) -> bool) -> Result<Event> {
        let until = Instant::now() + READ_TIMEOUT;
        loop {
            match self.d.conn.poll_for_event()? {
                Some(e) if wanted(&e) => return Ok(e),
                Some(e) => self.event(e, None)?,
                None => {
                    let left = until.saturating_duration_since(Instant::now());
                    if left.is_zero() {
                        bail!("the program holding the clipboard did not answer");
                    }
                    self.d.wait_readable(left.min(POLL))?;
                }
            }
        }
    }

    /// Answers a program pasting from us (asking the browser for its copy's text through
    /// `events`), lets go when another program copies, and notes that it did.
    fn event(&mut self, e: Event, events: Option<&Sender<PlatformEvent>>) -> Result<()> {
        match e {
            Event::SelectionClear(e) if e.selection == self.atoms.clipboard => {
                self.held = Held::Nothing;
                self.cancel_waiting()?;
            }
            Event::SelectionRequest(r) if r.selection == self.atoms.clipboard => match (&self.held, events) {
                (Held::Browser(gen), Some(events)) if self.atoms.is_text(r.target) => {
                    let render = PendingRender::new(*gen, FormatKind::Text, Instant::now() + RENDER_DEADLINE);
                    let _ = events.send(PlatformEvent::ClipboardRender { gen: *gen, format: FormatKind::Text, id: render.id.clone() });
                    self.waiting.push(Waiting { render, request: r });
                }
                (Held::Text(text), _) if self.atoms.is_text(r.target) => {
                    let text = text.clone();
                    self.answer(&r, Some(&text))?;
                }
                _ => self.answer(&r, None)?,
            },
            Event::SelectionRequest(r) => self.answer(&r, None)?,
            Event::XfixesSelectionNotify(e) if e.owner != self.window && e.owner != x11rb::NONE => self.copied = true,
            _ => {}
        }
        Ok(())
    }

    /// The browser's text for a waiting paste; true when one took it.
    fn provide(&mut self, id: &str, gen: u64, format: FormatKind, data: Option<Data>) -> Result<bool> {
        let Some(i) = self.waiting.iter_mut().position(|w| w.render.provide(id, gen, format, data.clone())) else { return Ok(false) };
        let w = self.waiting.remove(i);
        let text = match w.render.answer.flatten() {
            Some(Data::Text(text)) => Some(text),
            _ => None,
        };
        self.answer(&w.request, text.as_deref())?;
        Ok(true)
    }

    /// Pastes the browser did not answer in time get nothing.
    fn expire(&mut self) -> Result<()> {
        let now = Instant::now();
        let (late, live): (Vec<_>, Vec<_>) = std::mem::take(&mut self.waiting).into_iter().partition(|w| now >= w.render.deadline);
        self.waiting = live;
        for w in late {
            self.answer(&w.request, None)?;
        }
        Ok(())
    }

    /// Answers a paste: the targets this clipboard offers, its text, or nothing.
    fn answer(&self, r: &SelectionRequestEvent, text: Option<&str>) -> Result<()> {
        let a = &self.atoms;
        // Old clients leave the property out: the target names it then.
        let property = if r.property == x11rb::NONE { r.target } else { r.property };
        // One request carries it (16 MB on Xvfb): a longer text is refused, as by a program
        // that has none.
        let text = text.filter(|t| t.len() + 64 <= self.d.conn.maximum_request_bytes());
        let stored = if r.target == a.targets && !matches!(self.held, Held::Nothing) {
            let targets = [a.targets, a.utf8, a.text, AtomEnum::STRING.into()];
            self.d.conn.change_property32(PropMode::REPLACE, r.requestor, property, AtomEnum::ATOM, &targets)?;
            true
        } else if let Some(text) = text {
            let kind = if r.target == Atom::from(AtomEnum::STRING) { AtomEnum::STRING.into() } else { a.utf8 };
            self.d.conn.change_property8(PropMode::REPLACE, r.requestor, property, kind, text.as_bytes())?;
            true
        } else {
            false
        };
        let notify = SelectionNotifyEvent {
            response_type: SELECTION_NOTIFY_EVENT,
            sequence: 0,
            time: r.time,
            requestor: r.requestor,
            selection: r.selection,
            target: r.target,
            property: if stored { property } else { x11rb::NONE },
        };
        self.d.conn.send_event(false, r.requestor, EventMask::NO_EVENT, notify)?;
        self.d.conn.flush()?;
        Ok(())
    }
}

/// A program's copy, as the browser hears of it: its text, inline when small.
fn changed(text: String) -> PlatformEvent {
    let format = Format { size: Some(text.len() as u64), ..Format::of(FormatKind::Text) };
    PlatformEvent::ClipboardChanged { formats: vec![format], text: Some(text).filter(|t| t.len() <= INLINE_MAX) }
}

/// Whether the browser's copy can be served here: only text can.
fn announce_refusal(sharing: bool, formats: &[Format]) -> Option<ClipboardError> {
    if !sharing {
        Some(ClipboardError::Denied)
    } else if !formats.iter().any(|f| f.kind == FormatKind::Text) {
        Some(ClipboardError::Unsupported)
    } else {
        None
    }
}

/// The thread: connects to the desktop running now (again after it restarted), carries the
/// operations out and answers programs in between.
fn serve(ops: Receiver<Op>, events: Sender<PlatformEvent>) {
    let mut owner: Option<Owner> = None;
    let mut sharing = false;
    loop {
        if owner.as_ref().is_some_and(|o| !o.d.is_current()) {
            owner = None;
        }
        let next = if owner.is_some() { ops.recv_timeout(POLL) } else { ops.recv().map_err(|_| RecvTimeoutError::Disconnected) };
        let op = match next {
            Ok(op) => Some(op),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        // Connected while sharing (to hear of copies) or for an operation.
        if owner.is_none() && (sharing || op.is_some()) && super::supervise::endpoint().is_some() {
            owner = Owner::open().map_err(|e| eprintln!("virtual desktop clipboard: {e:#}")).ok();
        }
        let result = (|| -> Result<()> {
            match (op, owner.as_mut()) {
                (Some(Op::Share(on)), o) => {
                    sharing = on;
                    if let (false, Some(o)) = (on, o) {
                        o.withdraw()?;
                    }
                }
                (Some(Op::Announce(gen, formats)), o) => {
                    let why = match (announce_refusal(sharing, &formats), o) {
                        (Some(why), _) => Some(why),
                        (None, None) => Some(ClipboardError::Denied),
                        (None, Some(o)) => o.own(Held::Browser(gen)).err().map(|e| {
                            eprintln!("virtual desktop clipboard: {e:#}");
                            ClipboardError::Io
                        }),
                    };
                    let _ = events.send(PlatformEvent::ClipboardAnnounced { gen, why });
                }
                (Some(Op::Provide { id, gen, format, data, reply }), o) => {
                    let taken = match o {
                        Some(o) => o.provide(&id, gen, format, data)?,
                        None => false,
                    };
                    let _ = reply.send(taken);
                }
                (Some(Op::Get(reply)), Some(o)) => drop(reply.send(o.get())),
                (Some(Op::Set(text, reply)), Some(o)) => drop(reply.send(o.own(Held::Text(text)))),
                (Some(Op::Get(reply)), None) => drop(reply.send(Err(NoDisplay.into()))),
                (Some(Op::Set(_, reply)), None) => drop(reply.send(Err(NoDisplay.into()))),
                (Some(Op::Desktop) | None, _) => {}
            }
            let Some(o) = owner.as_mut() else { return Ok(()) };
            while let Some(e) = o.d.conn.poll_for_event()? {
                o.event(e, Some(&events))?;
            }
            o.expire()?;
            if std::mem::take(&mut o.copied) && sharing {
                if let Some(text) = o.get()? {
                    let _ = events.send(changed(text));
                }
            }
            o.d.conn.flush()?;
            Ok(())
        })();
        // A broken connection: the next operation connects again.
        if let Err(e) = result {
            eprintln!("virtual desktop clipboard: {e:#}");
            owner = None;
        }
        owner = owner.filter(|o| sharing || !matches!(o.held, Held::Nothing));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_text_is_served_and_only_while_sharing() {
        let text = [Format::of(FormatKind::Html), Format::of(FormatKind::Text)];
        assert_eq!(announce_refusal(true, &text), None);
        assert_eq!(announce_refusal(false, &text), Some(ClipboardError::Denied));
        assert_eq!(announce_refusal(true, &[Format::of(FormatKind::Image)]), Some(ClipboardError::Unsupported));
    }

    #[test]
    fn a_copy_is_announced_with_its_text_when_small() {
        let PlatformEvent::ClipboardChanged { formats, text } = changed("hi".into()) else { panic!() };
        assert_eq!((formats[0].kind, formats[0].size, text.as_deref()), (FormatKind::Text, Some(2), Some("hi")));
        let PlatformEvent::ClipboardChanged { text, .. } = changed("x".repeat(INLINE_MAX + 1)) else { panic!() };
        assert_eq!(text, None, "large text is read when pasted");
    }
}
