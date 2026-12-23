//! The windows Openbox manages, over the window managers' protocol (EWMH): what is open, and
//! asking for one to be focused, minimized, maximized, moved or closed. The Shell's dock and the
//! AI tools (`platform::apps`) both go through here.
//!
//! A window's id is its X window. Its place is its frame's, title bar included.

use std::time::{Duration, Instant};

use anyhow::Result;
use x11rb::protocol::res::{ClientIdMask, ClientIdSpec, ConnectionExt as _};
use x11rb::protocol::xproto::{Atom, AtomEnum, ClientMessageEvent, ConnectionExt as _, EventMask, GetPropertyReply, Window};

use super::x11::Display;
use crate::workspace::apps::{Place, WindowAction};

x11rb::atom_manager! {
    /// The names this protocol uses.
    pub Atoms: AtomsCookie {
        UTF8_STRING,
        WM_CHANGE_STATE,
        _NET_ACTIVE_WINDOW,
        _NET_CLIENT_LIST,
        _NET_CLOSE_WINDOW,
        _NET_FRAME_EXTENTS,
        _NET_MOVERESIZE_WINDOW,
        _NET_WM_ICON,
        _NET_WM_NAME,
        _NET_WM_STATE,
        _NET_WM_STATE_HIDDEN,
        _NET_WM_STATE_MAXIMIZED_HORZ,
        _NET_WM_STATE_MAXIMIZED_VERT,
        _NET_WM_STATE_SKIP_TASKBAR,
        _NET_WM_STRUT_PARTIAL,
        _NET_WM_WINDOW_TYPE,
        _NET_WM_WINDOW_TYPE_DOCK,
        _NET_WORKAREA,
    }
}

/// A rectangle on the screen.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// A window Openbox manages.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Managed {
    pub id: Window,
    pub title: String,
    /// `WM_CLASS`: the instance and the class, which name its application.
    pub class: (String, String),
    /// Its process (0: not one of this computer).
    pub pid: u32,
    /// Its frame, title bar included.
    pub frame: Rect,
    /// Where the program draws: the frame without its decoration.
    pub client: Rect,
    pub minimized: bool,
    pub maximized: bool,
    pub focused: bool,
    /// It asks to be left out of docks.
    pub hidden_from_dock: bool,
}

/// The class of the Dock's own window.
pub const SHELL_CLASS: &str = "deskway-shell";

/// How long the window manager may take to carry a request out.
const SETTLE: Duration = Duration::from_secs(1);
/// `_NET_WM_STATE`'s verbs, and the source every request here names: a program that acts for the
/// person, which the window manager obeys without question.
const REMOVE: u32 = 0;
const ADD: u32 = 1;
const FOR_THE_PERSON: u32 = 2;
/// ICCCM's IconicState.
const ICONIC: u32 = 3;

/// The windows' protocol on one connection.
pub struct Windows<'a> {
    pub d: &'a Display,
    pub atoms: Atoms,
}

impl<'a> Windows<'a> {
    pub fn new(d: &'a Display) -> Result<Windows<'a>> {
        Ok(Windows { d, atoms: Atoms::new(&d.conn)?.reply()? })
    }

    fn root_values(&self, property: Atom) -> Result<Vec<u32>> {
        let reply = self.d.conn.get_property(false, self.d.root, property, AtomEnum::ANY, 0, 4096)?.reply()?;
        Ok(values(&reply))
    }

    /// The windows' ids, the longest open first.
    pub fn ids(&self) -> Result<Vec<Window>> {
        self.root_values(self.atoms._NET_CLIENT_LIST)
    }

    pub fn active(&self) -> Result<Window> {
        Ok(self.root_values(self.atoms._NET_ACTIVE_WINDOW)?.first().copied().unwrap_or(x11rb::NONE))
    }

    /// Every window but the Dock, the longest open first. One that closes meanwhile is left out.
    pub fn list(&self) -> Result<Vec<Managed>> {
        let active = self.active()?;
        Ok(self.ids()?.into_iter().filter_map(|id| self.read(id, active).ok()).filter(|w| w.class.1 != SHELL_CLASS).collect())
    }

    fn read(&self, id: Window, active: Window) -> Result<Managed> {
        let (c, a) = (&self.d.conn, &self.atoms);
        let property = |name: Atom, longs: u32| c.get_property(false, id, name, AtomEnum::ANY, 0, longs);
        // Asked together, then read: one round trip for a window.
        let (name, old_name, class, state, extents) = (
            property(a._NET_WM_NAME, 1024)?,
            property(AtomEnum::WM_NAME.into(), 1024)?,
            property(AtomEnum::WM_CLASS.into(), 256)?,
            property(a._NET_WM_STATE, 64)?,
            property(a._NET_FRAME_EXTENTS, 4)?,
        );
        let (geometry, origin) = (c.get_geometry(id)?, c.translate_coordinates(id, self.d.root, 0, 0)?);
        let client = c.res_query_client_ids(&[ClientIdSpec { client: id, mask: ClientIdMask::LOCAL_CLIENT_PID }])?;

        let (geometry, origin) = (geometry.reply()?, origin.reply()?);
        let (name, old_name) = (name.reply()?, old_name.reply()?);
        let state = values(&state.reply()?);
        let has = |atom: Atom| state.contains(&atom);
        let pid = client.reply().ok().and_then(|r| r.ids.first()?.value.first().copied()).unwrap_or(0);
        let client = Rect { x: origin.dst_x.into(), y: origin.dst_y.into(), w: geometry.width.into(), h: geometry.height.into() };
        Ok(Managed {
            id,
            title: String::from_utf8_lossy(if name.value.is_empty() { &old_name.value } else { &name.value }).into_owned(),
            class: class_of(&class.reply()?.value),
            pid,
            frame: framed(client, &values(&extents.reply()?)),
            client,
            minimized: has(a._NET_WM_STATE_HIDDEN),
            maximized: has(a._NET_WM_STATE_MAXIMIZED_HORZ) && has(a._NET_WM_STATE_MAXIMIZED_VERT),
            focused: id == active,
            hidden_from_dock: has(a._NET_WM_STATE_SKIP_TASKBAR),
        })
    }

    /// Asks the window manager for something about `window`. It returns once the server has the
    /// request: one still unread when its connection closes is lost.
    fn request(&self, window: Window, kind: Atom, data: [u32; 5]) -> Result<()> {
        let message = ClientMessageEvent::new(32, window, kind, data);
        self.d.conn.send_event(false, self.d.root, EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY, message)?.check()?;
        Ok(())
    }

    /// Asks for a window to be brought to the front and given the keyboard; `time` is the event
    /// that asked, or 0.
    pub fn activate(&self, window: Window, time: u32) -> Result<()> {
        self.request(window, self.atoms._NET_ACTIVE_WINDOW, [FOR_THE_PERSON, time, 0, 0, 0])
    }

    pub fn minimize(&self, window: Window) -> Result<()> {
        self.request(window, self.atoms.WM_CHANGE_STATE, [ICONIC, 0, 0, 0, 0])
    }

    /// As its close button would: the program may ask about unsaved work.
    pub fn close(&self, window: Window) -> Result<()> {
        self.request(window, self.atoms._NET_CLOSE_WINDOW, [x11rb::CURRENT_TIME, FOR_THE_PERSON, 0, 0, 0])
    }

    fn maximize(&self, window: Window, verb: u32) -> Result<()> {
        let a = &self.atoms;
        self.request(window, a._NET_WM_STATE, [verb, a._NET_WM_STATE_MAXIMIZED_HORZ, a._NET_WM_STATE_MAXIMIZED_VERT, FOR_THE_PERSON, 0])
    }

    /// Does `action` to a window, and waits until the window manager has: an answer that says
    /// done is done, except for a close, which the program may ask about first.
    pub fn act(&self, window: &Managed, action: WindowAction, place: Option<Place>) -> Result<(), String> {
        let id = window.id;
        let failed = |e: anyhow::Error| format!("the virtual desktop did not take it: {e:#}");
        let now = |check: &dyn Fn(&Managed) -> bool| self.active().and_then(|active| self.read(id, active)).is_ok_and(|w| check(&w));
        let settle = |check: &dyn Fn(&Managed) -> bool| {
            let until = Instant::now() + SETTLE;
            loop {
                if now(check) {
                    return true;
                }
                if Instant::now() >= until {
                    return false;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        let done = match action {
            WindowAction::Focus => {
                self.activate(id, 0).map_err(failed)?;
                settle(&|w| w.focused && !w.minimized)
            }
            WindowAction::Minimize => {
                self.minimize(id).map_err(failed)?;
                settle(&|w| w.minimized)
            }
            WindowAction::Maximize => {
                if window.minimized {
                    self.activate(id, 0).map_err(failed)?;
                }
                self.maximize(id, ADD).map_err(failed)?;
                settle(&|w| w.maximized && !w.minimized)
            }
            WindowAction::Restore if window.minimized => {
                self.activate(id, 0).map_err(failed)?;
                settle(&|w| !w.minimized)
            }
            WindowAction::Restore => {
                self.maximize(id, REMOVE).map_err(failed)?;
                settle(&|w| !w.maximized)
            }
            WindowAction::Close => {
                self.close(id).map_err(failed)?;
                true
            }
            WindowAction::Move => {
                let place = place.ok_or("a move needs a place")?;
                if window.maximized {
                    self.maximize(id, REMOVE).map_err(failed)?;
                }
                self.request(id, self.atoms._NET_MOVERESIZE_WINDOW, move_request(window, place)).map_err(failed)?;
                let moved = |w: &Managed| (w.frame.x, w.frame.y) == (place.x, place.y);
                // Its own limits (a terminal's whole cells) may change the size asked for.
                settle(&|w| moved(w) && place.size.is_none_or(|size| size == (w.frame.w, w.frame.h))) || now(&moved)
            }
        };
        if done { Ok(()) } else { Err(format!("the window did not {}", word(action))) }
    }
}

fn word(action: WindowAction) -> &'static str {
    match action {
        WindowAction::Focus => "take the focus",
        WindowAction::Minimize => "minimize",
        WindowAction::Maximize => "maximize",
        WindowAction::Restore => "restore",
        WindowAction::Close => "close",
        WindowAction::Move => "move there",
    }
}

fn values(reply: &GetPropertyReply) -> Vec<u32> {
    reply.value32().map(Iterator::collect).unwrap_or_default()
}

/// `WM_CLASS`: two strings, each ended by a NUL.
fn class_of(value: &[u8]) -> (String, String) {
    let mut parts = value.split(|&b| b == 0).map(|p| String::from_utf8_lossy(p).into_owned());
    (parts.next().unwrap_or_default(), parts.next().unwrap_or_default())
}

/// The frame around `client`, given its `_NET_FRAME_EXTENTS` (left, right, top, bottom).
fn framed(client: Rect, extents: &[u32]) -> Rect {
    let &[left, right, top, bottom] = extents else { return client };
    let [left, right, top, bottom] = [left, right, top, bottom].map(|v| v as i32);
    Rect { x: client.x - left, y: client.y - top, w: client.w + left + right, h: client.h + top + bottom }
}

/// `_NET_MOVERESIZE_WINDOW`'s data: the frame's corner, and the size inside the frame.
fn move_request(window: &Managed, place: Place) -> [u32; 5] {
    const NORTH_WEST: u32 = 1;
    let mut flags = NORTH_WEST | 1 << 8 | 1 << 9 | FOR_THE_PERSON << 12;
    let (mut w, mut h) = (0, 0);
    if let Some((width, height)) = place.size {
        flags |= 1 << 10 | 1 << 11;
        w = (width - (window.frame.w - window.client.w)).max(1);
        h = (height - (window.frame.h - window.client.h)).max(1);
    }
    [flags, place.x as u32, place.y as u32, w as u32, h as u32]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_is_placed_by_its_frame() {
        let client = Rect { x: 11, y: 41, w: 400, h: 300 };
        let frame = framed(client, &[1, 1, 31, 1]);
        assert_eq!(frame, Rect { x: 10, y: 10, w: 402, h: 332 });
        assert_eq!(framed(client, &[]), client, "a window that draws its own frame");
        let window = Managed { client, frame, ..Managed::default() };
        assert_eq!(move_request(&window, Place { x: -5, y: 0, size: Some((502, 432)) }), [1 | 0xf00 | 2 << 12, -5i32 as u32, 0, 500, 400]);
        assert_eq!(move_request(&window, Place { x: 3, y: 4, size: None }), [1 | 0x300 | 2 << 12, 3, 4, 0, 0]);
    }

    #[test]
    fn the_class_is_two_strings() {
        assert_eq!(class_of(b"Navigator\0firefox-esr\0"), ("Navigator".into(), "firefox-esr".into()));
        assert_eq!(class_of(b""), Default::default());
    }
}
