//! The desktop's clipboard (the CLIPBOARD selection), text only, for the AI tools and the
//! browser's paste. Owning a selection in X means answering every program that pastes from
//! it, so a thread of its own holds a small window and the text while it is the owner.

use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{
    Atom, AtomEnum, ConnectionExt as _, CreateWindowAux, EventMask, PropMode, SelectionNotifyEvent, SelectionRequestEvent, Window, WindowClass,
    SELECTION_NOTIFY_EVENT,
};
use x11rb::protocol::Event;
use x11rb::wrapper::ConnectionExt as _;

use super::x11::Display;
use crate::video::NoDisplay;

/// How long a program that owns the clipboard has to hand its text over.
const READ_TIMEOUT: Duration = Duration::from_secs(2);
/// How often the thread looks for requests while it waits for programs.
const POLL: Duration = Duration::from_millis(50);

enum Op {
    Get(Sender<Result<Option<String>>>),
    Set(String, Sender<Result<()>>),
}

/// The clipboard of the desktop running now.
pub struct Clipboard {
    ops: Sender<Op>,
}

impl Clipboard {
    pub fn new() -> Clipboard {
        let (ops, rx) = channel();
        std::thread::Builder::new().name("virtual desktop clipboard".into()).spawn(move || serve(rx)).expect("spawn the clipboard thread");
        Clipboard { ops }
    }

    /// The clipboard's text; `None` when it holds none.
    pub fn text(&self) -> Result<Option<String>> {
        let (tx, rx) = channel();
        self.ops.send(Op::Get(tx)).ok().context("the clipboard thread ended")?;
        rx.recv().context("the clipboard thread ended")?
    }

    /// Puts `text` on the clipboard, held until a program copies something else.
    pub fn set_text(&self, text: String) -> Result<()> {
        let (tx, rx) = channel();
        self.ops.send(Op::Set(text, tx)).ok().context("the clipboard thread ended")?;
        rx.recv().context("the clipboard thread ended")?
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

/// A connection with the window that owns the clipboard, and the text it holds.
struct Owner {
    d: Display,
    window: Window,
    atoms: Atoms,
    text: Option<String>,
}

impl Owner {
    fn open() -> Result<Owner> {
        let d = Display::current()?;
        let window = d.conn.generate_id()?;
        d.conn.create_window(0, window, d.root, -1, -1, 1, 1, 0, WindowClass::INPUT_ONLY, 0, &CreateWindowAux::new())?.check()?;
        let atoms = Atoms {
            clipboard: d.atom("CLIPBOARD")?,
            utf8: d.atom("UTF8_STRING")?,
            targets: d.atom("TARGETS")?,
            text: d.atom("TEXT")?,
            incr: d.atom("INCR")?,
            property: d.atom("DESKWAY_CLIPBOARD")?,
        };
        Ok(Owner { d, window, atoms, text: None })
    }

    fn set(&mut self, text: String) -> Result<()> {
        self.d.conn.set_selection_owner(self.window, self.atoms.clipboard, x11rb::CURRENT_TIME)?;
        let owner = self.d.conn.get_selection_owner(self.atoms.clipboard)?.reply()?.owner;
        if owner != self.window {
            bail!("another program kept the clipboard");
        }
        self.text = Some(text);
        Ok(())
    }

    fn get(&mut self) -> Result<Option<String>> {
        let a = self.atoms;
        // The server's word, not a SelectionClear that may still be on its way.
        let owner = self.d.conn.get_selection_owner(a.clipboard)?.reply()?.owner;
        if owner != self.window {
            self.text = None;
        }
        if let Some(text) = &self.text {
            return Ok(Some(text.clone()));
        }
        if owner == x11rb::NONE {
            return Ok(None);
        }
        self.d.conn.convert_selection(self.window, a.clipboard, a.utf8, a.property, x11rb::CURRENT_TIME)?;
        self.d.conn.flush()?;
        let until = Instant::now() + READ_TIMEOUT;
        loop {
            match self.d.conn.poll_for_event()? {
                Some(Event::SelectionNotify(e)) if e.requestor == self.window => {
                    if e.property == x11rb::NONE {
                        return Ok(None);
                    }
                    let reply = self.d.conn.get_property(true, self.window, a.property, AtomEnum::ANY, 0, u32::MAX / 4)?.reply()?;
                    if reply.type_ == a.incr {
                        bail!("the clipboard's text is too large to read at once");
                    }
                    return Ok(Some(String::from_utf8_lossy(&reply.value).into_owned()));
                }
                Some(e) => self.event(e)?,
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

    /// Answers a program pasting from us, and lets go when another program copies.
    fn event(&mut self, e: Event) -> Result<()> {
        match e {
            Event::SelectionClear(e) if e.selection == self.atoms.clipboard => self.text = None,
            Event::SelectionRequest(r) => self.answer(&r)?,
            _ => {}
        }
        Ok(())
    }

    fn answer(&self, r: &SelectionRequestEvent) -> Result<()> {
        let a = &self.atoms;
        // Old clients leave the property out: the target names it then.
        let property = if r.property == x11rb::NONE { r.target } else { r.property };
        let stored = match &self.text {
            Some(_) if r.selection == a.clipboard && r.target == a.targets => {
                let targets = [a.targets, a.utf8, a.text, AtomEnum::STRING.into()];
                self.d.conn.change_property32(PropMode::REPLACE, r.requestor, property, AtomEnum::ATOM, &targets)?;
                true
            }
            Some(text) if r.selection == a.clipboard && [a.utf8, a.text, AtomEnum::STRING.into()].contains(&r.target) => {
                let kind = if r.target == Atom::from(AtomEnum::STRING) { AtomEnum::STRING.into() } else { a.utf8 };
                self.d.conn.change_property8(PropMode::REPLACE, r.requestor, property, kind, text.as_bytes())?;
                true
            }
            _ => false,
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

/// The thread: connects to the desktop running now (again after it restarted), carries the
/// operations out and answers programs in between.
fn serve(ops: Receiver<Op>) {
    let mut owner: Option<Owner> = None;
    loop {
        if owner.as_ref().is_some_and(|o| !o.d.is_current()) {
            owner = None;
        }
        let op = match &owner {
            Some(_) => ops.recv_timeout(POLL),
            None => ops.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        let op = match op {
            Ok(op) => Some(op),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        if owner.is_none() {
            owner = Owner::open().map_err(|e| eprintln!("virtual desktop clipboard: {e:#}")).ok();
        }
        match (&mut owner, op) {
            (Some(o), Some(Op::Get(reply))) => drop(reply.send(o.get())),
            (Some(o), Some(Op::Set(text, reply))) => drop(reply.send(o.set(text))),
            (None, Some(Op::Get(reply))) => drop(reply.send(Err(NoDisplay.into()))),
            (None, Some(Op::Set(_, reply))) => drop(reply.send(Err(NoDisplay.into()))),
            (_, None) => {}
        }
        let pending = owner.as_mut().map(|o| -> Result<()> {
            while let Some(e) = o.d.conn.poll_for_event()? {
                o.event(e)?;
            }
            o.d.conn.flush()?;
            Ok(())
        });
        // A broken connection: the next operation connects again.
        if matches!(pending, Some(Err(_))) {
            owner = None;
        }
    }
}
