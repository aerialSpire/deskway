//! The Deskway Shell (`deskway-host desktop shell`): the desktop's Dock, its search for apps and
//! windows, and the plain background. A program of its own on the desktop, started and watched
//! by the supervisor. It follows Openbox through the windows' protocol (`windows`).
//!
//! It acts on events alone: once Openbox has the Dock, nothing wakes it while the desktop is
//! still. What a window shows is its background, which the server repaints by itself (`paint`).

mod dock;
mod font;
mod icons;
mod list;
mod paint;

use std::collections::HashMap;
use std::process::Command;
use std::time::Duration;

use anyhow::{Context, Result};
use x11rb::connection::Connection;
use x11rb::properties::{WmSizeHints, WmSizeHintsSpecification};
use x11rb::protocol::xproto::{
    AtomEnum, ButtonPressEvent, ChangeWindowAttributesAux, ConfigureWindowAux, ConnectionExt as _, CreateWindowAux, EventMask, GrabMode, GrabStatus, KeyPressEvent, ModMask, PropMode, StackMode, Window, WindowClass,
};
use x11rb::protocol::Event;
use x11rb::wrapper::ConnectionExt as _;

use super::entries::{self, Entry};
use super::keymap::{char_of, Keymap};
use super::processes;
use super::windows::{Rect, Windows, SHELL_CLASS};
use super::x11::{self, Display};
use crate::i18n::{self, t};
use dock::{App, Click, Layout};
use font::Fonts;
use list::{Act, List};
use paint::{Canvas, Image, ACCENT, FAINT, HOVER, INK, LINE, PRESSED, QUIET, SCREEN};

const TEXT: f32 = 14.0;
const SMALL: f32 = 12.0;
/// Corners: the Dock's and a list's, and a chosen row's.
const PANEL: f32 = 10.0;
const CONTROL: f32 = 6.0;
const ROW: i32 = 40;
const ROW_ICON: i32 = 24;
/// The space around a list's rows.
const EDGE: i32 = 6;
/// The search's line for what is typed.
const FIELD: i32 = 48;
const SEARCH_WIDTH: i32 = 560;
const SEARCH_ROWS: i32 = 9;
const MENU_WIDTH: (i32, i32) = (160, 360);

/// How long Openbox has to take the Dock before it is asked again.
const ASK_AGAIN: Duration = Duration::from_millis(100);

/// The keys the lists take.
mod key {
    pub const BACKSPACE: u32 = 0xff08;
    pub const TAB: u32 = 0xff09;
    pub const ENTER: u32 = 0xff0d;
    pub const ESCAPE: u32 = 0xff1b;
    pub const UP: u32 = 0xff52;
    pub const DOWN: u32 = 0xff54;
    pub const PAGE_UP: u32 = 0xff55;
    pub const PAGE_DOWN: u32 = 0xff56;
    pub const KEYPAD_ENTER: u32 = 0xff8d;
}

/// A list open over the desktop; it has the keyboard and the pointer until it closes.
struct Popup {
    window: Window,
    at: Rect,
    /// What was typed, in the search; the menu has none.
    query: Option<String>,
    list: List,
}

impl Popup {
    /// Where the rows begin.
    fn top(&self) -> i32 {
        EDGE + if self.query.is_some() { FIELD } else { 0 }
    }

    /// The row at a place in the window.
    fn row(&self, x: i32, y: i32) -> Option<usize> {
        let place = usize::try_from((y - self.top()).div_euclid(ROW)).ok()?;
        self.list.at(place).filter(|_| (0..self.at.w).contains(&x))
    }

    fn holds(&self, x: i32, y: i32) -> bool {
        (0..self.at.w).contains(&x) && (0..self.at.h).contains(&y)
    }
}

/// Whose picture an icon is.
#[derive(Clone, PartialEq, Eq, Hash)]
enum Source {
    /// An icon's name, or its file.
    Named(String),
    /// The windows of a class.
    Class(String),
}

struct Shell<'a> {
    d: &'a Display,
    windows: Windows<'a>,
    fonts: Fonts,
    keymap: Keymap,
    screen: (i32, i32),
    entries: Vec<Entry>,
    apps: Vec<App>,
    layout: Layout,
    pictures: HashMap<(Source, i32), Option<Image>>,
    /// The windows whose changes are heard.
    heard: Vec<Window>,
    dock: Window,
    shown: Option<Canvas>,
    tip: Window,
    /// The item under the pointer.
    pointed: Option<usize>,
    /// The app started last, until a window of it opens.
    starting: Option<String>,
    popup: Option<Popup>,
    /// Openbox has the Dock. It starts beside the Shell and forgets what is asked of it until
    /// it has: it is asked again.
    managed: bool,
    /// The windows have changed since they were read.
    stale: bool,
}

pub fn run() -> Result<()> {
    let d = Display::connect(&x11::from_env()?)?;
    let mut shell = Shell::new(&d)?;
    loop {
        shell.settle()?;
        d.conn.flush()?;
        // The display going away is an error here, and ends the Shell.
        let mut next = d.conn.poll_for_event()?;
        if next.is_none() {
            shell.stale = !d.wait_readable(if shell.managed { Duration::MAX } else { ASK_AGAIN })?;
            next = d.conn.poll_for_event()?;
        }
        while let Some(event) = next {
            shell.event(event)?;
            next = d.conn.poll_for_event()?;
        }
    }
}

impl<'a> Shell<'a> {
    fn new(d: &'a Display) -> Result<Shell<'a>> {
        let c = &d.conn;
        let root = ChangeWindowAttributesAux::new().background_pixel(SCREEN & 0xff_ffff).event_mask(EventMask::PROPERTY_CHANGE | EventMask::STRUCTURE_NOTIFY);
        c.change_window_attributes(d.root, &root)?;
        c.clear_area(false, d.root, 0, 0, 0, 0)?;
        let size = d.size()?;
        let screen = (size.0.into(), size.1.into());
        let shell = Shell {
            windows: Windows::new(d)?,
            fonts: Fonts::load(i18n::current())?,
            keymap: Keymap::load(d)?,
            screen,
            entries: entries::installed(),
            apps: Vec::new(),
            layout: Layout::new(screen, 0),
            pictures: HashMap::new(),
            heard: Vec::new(),
            dock: c.generate_id()?,
            shown: None,
            tip: c.generate_id()?,
            pointed: None,
            starting: None,
            popup: None,
            managed: false,
            stale: true,
            d,
        };
        shell.create_windows()?;
        shell.grab_shortcut()?;
        Ok(shell)
    }

    /// The Dock's window, which Openbox keeps on top and other windows out of the way of; and
    /// the tip's, which it does not manage.
    fn create_windows(&self) -> Result<()> {
        let (c, a) = (&self.d.conn, &self.windows.atoms);
        let heard = EventMask::BUTTON_PRESS | EventMask::POINTER_MOTION | EventMask::LEAVE_WINDOW;
        for (window, attributes) in [(self.dock, CreateWindowAux::new().event_mask(heard)), (self.tip, CreateWindowAux::new().override_redirect(1))] {
            c.create_window(x11rb::COPY_FROM_PARENT as u8, window, self.d.root, 0, 0, 1, 1, 0, WindowClass::INPUT_OUTPUT, 0, &attributes)?;
        }
        let class = format!("{SHELL_CLASS}\0{SHELL_CLASS}\0");
        c.change_property8(PropMode::REPLACE, self.dock, AtomEnum::WM_CLASS, AtomEnum::STRING, class.as_bytes())?;
        c.change_property32(PropMode::REPLACE, self.dock, a._NET_WM_WINDOW_TYPE, AtomEnum::ATOM, &[a._NET_WM_WINDOW_TYPE_DOCK])?;
        // Openbox leaves a window where it was put only when told a person put it there.
        let placed = WmSizeHints { position: Some((WmSizeHintsSpecification::UserSpecified, 0, 0)), ..WmSizeHints::new() };
        placed.set_normal_hints(c, self.dock)?;
        Ok(())
    }

    /// Super+Space, also with Caps Lock and Num Lock on.
    fn grab_shortcut(&self) -> Result<()> {
        let Some((code, _)) = self.keymap.find(' ' as u32) else { return Ok(()) };
        for locks in [ModMask::from(0u16), ModMask::LOCK, ModMask::M2, ModMask::LOCK | ModMask::M2] {
            self.d.conn.grab_key(false, self.d.root, ModMask::M4 | locks, code, GrabMode::ASYNC, GrabMode::ASYNC)?;
        }
        Ok(())
    }

    /// Brings what shows up to date with the windows, if they changed.
    fn settle(&mut self) -> Result<()> {
        if !std::mem::take(&mut self.stale) {
            return Ok(());
        }
        // Changes are heard before the windows are read: none is missed.
        let ids = self.windows.ids()?;
        for &id in ids.iter().filter(|&&id| !self.heard.contains(&id) && id != self.dock) {
            self.d.conn.change_window_attributes(id, &ChangeWindowAttributesAux::new().event_mask(EventMask::PROPERTY_CHANGE))?;
        }
        self.managed = ids.contains(&self.dock);
        if !self.managed {
            self.shown = None;
        }
        self.heard = ids;
        self.apps = dock::apps(&self.entries, &self.windows.list()?);
        if self.apps.iter().any(|a| !a.windows.is_empty() && self.starting == Some(a.key())) {
            self.starting = None;
        }
        self.place_dock()?;
        if !self.managed {
            self.d.conn.map_window(self.dock)?;
        }
        if self.popup.as_ref().is_some_and(|p| p.query.is_some()) {
            self.fill_search()?;
        }
        Ok(())
    }

    fn place_dock(&mut self) -> Result<()> {
        let layout = Layout::new(self.screen, self.apps.len());
        if layout != self.layout || self.shown.is_none() {
            self.layout = layout;
            let (c, at) = (&self.d.conn, self.layout.dock);
            c.configure_window(self.dock, &ConfigureWindowAux::new().x(at.x).y(at.y).width(at.w as u32).height(at.h as u32))?;
            // The room it takes at the bottom of the screen, along its whole width.
            let mut strut = [0; 12];
            strut[3] = (at.h + 2 * dock::GAP) as u32;
            strut[11] = self.screen.0 as u32 - 1;
            c.change_property32(PropMode::REPLACE, self.dock, self.windows.atoms._NET_WM_STRUT_PARTIAL, AtomEnum::CARDINAL, &strut)?;
            self.shown = None;
        }
        self.draw_dock()
    }

    fn draw_dock(&mut self) -> Result<()> {
        let at = self.layout.dock;
        let mut canvas = Canvas::new(at.w, at.h, SCREEN);
        canvas.panel(PANEL);
        let size = (self.layout.item - 14).min(32);
        for index in 0..=self.layout.shown {
            let item = self.layout.at(index);
            let app = index.checked_sub(1).map(|i| self.apps[i].clone());
            let starting = app.as_ref().is_some_and(|a| self.starting == Some(a.key()));
            if starting || self.pointed == Some(index) {
                let around = Rect { x: item.x + 2, y: 5, w: item.w - 4, h: item.h - 10 };
                canvas.fill(around, CONTROL, if starting { PRESSED } else { HOVER });
            }
            let icon = Rect { x: item.x + (item.w - size) / 2, y: (item.h - size) / 2 - 1, w: size, h: size };
            let Some(app) = app else {
                icons::apps(&mut canvas, icon);
                canvas.fill(Rect { x: item.x + item.w - 1, y: 14, w: 1, h: item.h - 28 }, 0.0, LINE);
                continue;
            };
            self.draw_app(&mut canvas, icon, &app)?;
            // Under an open app, a dot; under the one in front, a bar.
            let (w, colour) = match (app.windows.is_empty(), app.focused()) {
                (true, _) => continue,
                (_, true) => (14, ACCENT),
                _ if app.windows.iter().all(|w| w.minimized) => (4, FAINT),
                _ => (4, INK),
            };
            canvas.fill(Rect { x: item.x + (item.w - w) / 2, y: item.h - 7, w, h: 3 }, 1.5, colour);
        }
        if self.shown.as_ref() != Some(&canvas) {
            canvas.show(self.d, self.dock, PANEL)?;
            self.shown = Some(canvas);
        }
        Ok(())
    }

    /// Draws an app's picture.
    fn draw_app(&mut self, canvas: &mut Canvas, at: Rect, app: &App) -> Result<()> {
        let source = match &app.entry {
            Some(entry) if !entry.icon.is_empty() => Source::Named(entry.icon.clone()),
            _ => Source::Class(app.key()),
        };
        let key = (source, at.w);
        if !self.pictures.contains_key(&key) {
            let size = at.w as usize;
            let named = if let Source::Named(name) = &key.0 { icons::named(name, size) } else { None };
            let picture = named.or_else(|| {
                let data = self.d.conn.get_property(false, app.windows.first()?.id, self.windows.atoms._NET_WM_ICON, AtomEnum::CARDINAL, 0, 1 << 20).ok()?.reply().ok()?;
                let data: Vec<u32> = data.value32()?.collect();
                icons::of_window(&data, size)
            });
            self.pictures.insert(key.clone(), picture);
        }
        match &self.pictures[&key] {
            Some(picture) => canvas.image(at.x, at.y, picture),
            None if app.entry.as_ref().is_some_and(|e| e.file_manager) => icons::folder(canvas, at),
            None => icons::letter(canvas, at, &app.name, &mut self.fonts),
        }
        Ok(())
    }

    fn event(&mut self, event: Event) -> Result<()> {
        let a = &self.windows.atoms;
        match event {
            Event::PropertyNotify(e) if e.window == self.d.root => self.stale |= [a._NET_CLIENT_LIST, a._NET_ACTIVE_WINDOW].contains(&e.atom),
            Event::PropertyNotify(e) if e.atom == a._NET_WM_ICON => {
                self.pictures.retain(|(source, _), _| matches!(source, Source::Named(_)));
                self.stale = true;
            }
            Event::PropertyNotify(e) => self.stale |= [a._NET_WM_NAME, a._NET_WM_STATE, AtomEnum::WM_NAME.into(), AtomEnum::WM_CLASS.into()].contains(&e.atom),
            Event::ConfigureNotify(e) if e.window == self.d.root && (i32::from(e.width), i32::from(e.height)) != self.screen => {
                self.screen = (e.width.into(), e.height.into());
                self.close_popup()?;
                self.point(None)?;
                self.place_dock()?;
            }
            Event::MappingNotify(_) => self.keymap = Keymap::load(self.d)?,
            Event::MotionNotify(e) if e.event == self.dock => {
                let item = self.layout.hit(e.event_x.into(), e.event_y.into());
                if item != self.pointed {
                    self.point(item)?;
                }
            }
            Event::LeaveNotify(e) if e.event == self.dock => self.point(None)?,
            Event::ButtonPress(e) if e.event == self.dock => self.press_dock(&e)?,
            Event::MotionNotify(e) => {
                let Some(popup) = &mut self.popup else { return Ok(()) };
                let row = popup.row(e.event_x.into(), e.event_y.into());
                if row.is_some() && row != popup.list.chosen {
                    popup.list.chosen = row;
                    self.draw_popup()?;
                }
            }
            Event::ButtonPress(e) => self.press_popup(&e)?,
            Event::KeyPress(e) => self.key(&e)?,
            _ => {}
        }
        Ok(())
    }

    /// The pointer came onto an item of the Dock, or left them: its name shows above it.
    fn point(&mut self, item: Option<usize>) -> Result<()> {
        self.pointed = item;
        self.draw_dock()?;
        let Some(item) = item.filter(|_| self.popup.is_none()) else {
            self.d.conn.unmap_window(self.tip)?;
            return Ok(());
        };
        let name = match item.checked_sub(1) {
            Some(i) => self.apps[i].name.clone(),
            None => t("desktop.shell_apps"),
        };
        let (w, h) = ((self.fonts.width(&name, SMALL) + 16).min(self.screen.0), 26);
        let mut canvas = Canvas::new(w, h, SCREEN);
        canvas.panel(CONTROL);
        self.fonts.draw(&mut canvas, 8, h / 2, w - 16, &name, SMALL, INK);
        let (c, at) = (&self.d.conn, self.above(item, w, h));
        c.configure_window(self.tip, &ConfigureWindowAux::new().x(at.x).y(at.y).width(w as u32).height(h as u32).stack_mode(StackMode::ABOVE))?;
        canvas.show(self.d, self.tip, CONTROL)?;
        c.map_window(self.tip)?;
        Ok(())
    }

    /// Where a box of this size goes above an item of the Dock.
    fn above(&self, item: usize, w: i32, h: i32) -> Rect {
        let (dock, item) = (self.layout.dock, self.layout.at(item));
        let x = dock.x + item.x + (item.w - w) / 2;
        Rect { x: x.clamp(0, (self.screen.0 - w).max(0)), y: (dock.y - dock::GAP - h).max(0), w, h }
    }

    fn press_dock(&mut self, e: &ButtonPressEvent) -> Result<()> {
        let item = self.layout.hit(e.event_x.into(), e.event_y.into());
        self.d.conn.unmap_window(self.tip)?;
        match (e.detail, item, item.and_then(|i| self.apps.get(i.checked_sub(1)?)).cloned()) {
            (1 | 3, Some(0), _) => self.open_search(e.time),
            (1, Some(item), Some(app)) => match (dock::click(&app), app.entry) {
                (Click::Launch, Some(entry)) => self.act(Act::Launch(entry), e.time),
                (Click::Launch, None) => Ok(()),
                (Click::Activate(id), _) => self.act(Act::Activate(id), e.time),
                (Click::Minimize(id), _) => self.act(Act::Minimize(vec![id]), e.time),
                (Click::Choose, _) => self.open_menu(item, e.time),
            },
            (3, Some(item), Some(_)) => self.open_menu(item, e.time),
            _ => Ok(()),
        }
    }

    fn open_menu(&mut self, item: usize, time: u32) -> Result<()> {
        let rows = list::menu(&self.apps[item - 1]);
        let widest = rows.iter().map(|r| self.fonts.width(&r.text, TEXT)).max().unwrap_or(0);
        let w = (widest + 2 * EDGE + 24).clamp(MENU_WIDTH.0, MENU_WIDTH.1.min(self.screen.0));
        let page = rows.len().min(((self.layout.dock.y - dock::GAP - 2 * EDGE) / ROW).max(1) as usize);
        let at = self.above(item, w, page as i32 * ROW + 2 * EDGE);
        self.open_popup(at, None, List::new(rows, page, None), time)
    }

    fn open_search(&mut self, time: u32) -> Result<()> {
        // Apps installed since are found too.
        self.entries = entries::installed();
        let w = SEARCH_WIDTH.min(self.screen.0 - 2 * dock::GAP);
        let y = (self.screen.1 / 8).min(120);
        let page = ((self.layout.dock.y - dock::GAP - y - FIELD - 2 * EDGE) / ROW).clamp(1, SEARCH_ROWS);
        let at = Rect { x: (self.screen.0 - w) / 2, y, w, h: FIELD + page * ROW + 2 * EDGE };
        self.open_popup(at, Some(String::new()), List { page: page as usize, ..List::default() }, time)?;
        self.fill_search()
    }

    /// Lists what the search finds for what is typed now.
    fn fill_search(&mut self) -> Result<()> {
        let Some(popup) = &mut self.popup else { return Ok(()) };
        let rows = list::search(popup.query.as_deref().unwrap_or_default(), &self.apps, &self.entries);
        // The chosen row stays while the windows' titles change under it.
        let same = popup.list.rows.len() == rows.len();
        let (chosen, first) = if same { (popup.list.chosen, popup.list.first) } else { (Some(0), 0) };
        popup.list = List { first, ..List::new(rows, popup.list.page, chosen) };
        self.draw_popup()
    }

    fn open_popup(&mut self, at: Rect, query: Option<String>, list: List, time: u32) -> Result<()> {
        self.close_popup()?;
        let c = &self.d.conn;
        let window = c.generate_id()?;
        let (pointer, keys) = (EventMask::BUTTON_PRESS | EventMask::POINTER_MOTION, EventMask::KEY_PRESS);
        c.create_window(x11rb::COPY_FROM_PARENT as u8, window, self.d.root, at.x as i16, at.y as i16, at.w as u16, at.h as u16, 0, WindowClass::INPUT_OUTPUT, 0, &CreateWindowAux::new().override_redirect(1).event_mask(pointer | keys))?;
        self.popup = Some(Popup { window, at, query, list });
        self.draw_popup()?;
        c.map_window(window)?;
        let pointer = c.grab_pointer(false, window, pointer, GrabMode::ASYNC, GrabMode::ASYNC, x11rb::NONE, x11rb::NONE, time)?.reply()?;
        let keyboard = c.grab_keyboard(false, window, time, GrabMode::ASYNC, GrabMode::ASYNC)?.reply()?;
        // Another program has a menu open: a list that could not be closed does not open.
        if pointer.status != GrabStatus::SUCCESS || keyboard.status != GrabStatus::SUCCESS {
            self.close_popup()?;
        }
        Ok(())
    }

    fn close_popup(&mut self) -> Result<()> {
        if let Some(popup) = self.popup.take() {
            let c = &self.d.conn;
            c.ungrab_keyboard(x11rb::CURRENT_TIME)?;
            c.ungrab_pointer(x11rb::CURRENT_TIME)?;
            c.destroy_window(popup.window)?;
        }
        Ok(())
    }

    fn draw_popup(&mut self) -> Result<()> {
        let Some(popup) = self.popup.take() else { return Ok(()) };
        let mut canvas = Canvas::new(popup.at.w, popup.at.h, SCREEN);
        canvas.panel(PANEL);
        if let Some(query) = &popup.query {
            self.draw_field(&mut canvas, query);
            if popup.list.rows.is_empty() {
                self.fonts.draw(&mut canvas, EDGE + 12, popup.top() + ROW / 2, popup.at.w, &t("desktop.shell_none"), TEXT, QUIET);
            }
        }
        for place in 0..popup.list.page {
            let Some(index) = popup.list.at(place) else { break };
            let at = Rect { x: EDGE, y: popup.top() + place as i32 * ROW, w: popup.at.w - 2 * EDGE, h: ROW };
            if popup.list.chosen == Some(index) {
                canvas.fill(Rect { y: at.y + 1, h: ROW - 2, ..at }, CONTROL, HOVER);
            }
            let row = &popup.list.rows[index];
            if row.apart && place > 0 {
                canvas.fill(Rect { x: at.x + 8, w: at.w - 16, h: 1, ..at }, 0.0, LINE);
            }
            self.draw_row(&mut canvas, at, row)?;
        }
        if popup.list.rows.len() > popup.list.page {
            // How far down the list is.
            let (all, page) = (popup.list.rows.len() as i32, popup.list.page as i32);
            let thumb = (page * ROW * page / all).max(24);
            let y = popup.top() + (page * ROW - thumb) * popup.list.first as i32 / (all - page);
            canvas.fill(Rect { x: popup.at.w - 5, y, w: 3, h: thumb }, 1.5, PRESSED);
        }
        canvas.show(self.d, popup.window, PANEL)?;
        self.popup = Some(popup);
        Ok(())
    }

    /// The line for what is typed in the search, with the caret after it.
    fn draw_field(&mut self, canvas: &mut Canvas, query: &str) {
        let (x, middle, most) = (EDGE + 12, FIELD / 2, canvas.w - 2 * EDGE - 24);
        let caret = if query.is_empty() {
            self.fonts.draw(canvas, x + 4, middle, most, &t("desktop.shell_search"), TEXT, FAINT);
            x
        } else {
            x + self.fonts.draw(canvas, x, middle, most, query, TEXT, INK) + 1
        };
        canvas.fill(Rect { x: caret, y: middle - 9, w: 1, h: 18 }, 0.0, ACCENT);
        canvas.fill(Rect { x: 1, y: FIELD, w: canvas.w - 2, h: 1 }, 0.0, LINE);
    }

    fn draw_row(&mut self, canvas: &mut Canvas, at: Rect, row: &list::Row) -> Result<()> {
        let middle = at.y + ROW / 2;
        let mut x = at.x + 12;
        if let Some(app) = &row.app {
            self.draw_app(canvas, Rect { x: at.x + 8, y: middle - ROW_ICON / 2, w: ROW_ICON, h: ROW_ICON }, app)?;
            x = at.x + 8 + ROW_ICON + 10;
        }
        let mut end = at.x + at.w - 12;
        if !row.note.is_empty() {
            // At most a third of the row: the title says more.
            let note = self.fonts.width(&row.note, SMALL).min(at.w / 3);
            self.fonts.draw(canvas, end - note, middle, note, &row.note, SMALL, FAINT);
            end -= note + 12;
        }
        self.fonts.draw(canvas, x, middle, end - x, &row.text, TEXT, INK);
        Ok(())
    }

    fn press_popup(&mut self, e: &ButtonPressEvent) -> Result<()> {
        let Some(popup) = &mut self.popup else { return Ok(()) };
        let (x, y) = (e.event_x.into(), e.event_y.into());
        match e.detail {
            4 | 5 => {
                popup.list.scroll(if e.detail == 4 { -3 } else { 3 });
                popup.list.chosen = popup.row(x, y).or(popup.list.chosen);
                self.draw_popup()
            }
            _ if !popup.holds(x, y) => self.close_popup(),
            1 => match popup.row(x, y) {
                Some(row) => self.choose(row, e.time),
                None => Ok(()),
            },
            _ => Ok(()),
        }
    }

    fn choose(&mut self, row: usize, time: u32) -> Result<()> {
        let act = self.popup.as_ref().and_then(|p| p.list.rows.get(row)).map(|r| r.act.clone());
        self.close_popup()?;
        act.map_or(Ok(()), |act| self.act(act, time))
    }

    fn act(&mut self, act: Act, time: u32) -> Result<()> {
        match act {
            Act::Activate(id) => self.windows.activate(id, time),
            Act::Minimize(ids) => ids.into_iter().try_for_each(|id| self.windows.minimize(id)),
            Act::Close(ids) => ids.into_iter().try_for_each(|id| self.windows.close(id)),
            Act::Launch(entry) => {
                let command = entry.command(&[]);
                let mut c = Command::new(&command[0]);
                c.args(&command[1..]);
                match processes::launch(c).with_context(|| format!("start {}", command[0])) {
                    Ok(_) => self.starting = Some(entry.id),
                    Err(e) => eprintln!("shell: {e:#}"),
                }
                self.draw_dock()
            }
        }
    }

    fn key(&mut self, e: &KeyPressEvent) -> Result<()> {
        let held = u16::from(e.state);
        let with = |mask: ModMask| held & u16::from(mask) != 0;
        let sym = match self.keymap.sym(e.detail, usize::from(with(ModMask::SHIFT))) {
            0 => self.keymap.sym(e.detail, 0),
            sym => sym,
        };
        let Some(popup) = &mut self.popup else {
            // Without Super it is no shortcut: it was typed to a list that has closed since.
            return if with(ModMask::M4) { self.open_search(e.time) } else { Ok(()) };
        };
        let page = popup.list.page as isize;
        match sym {
            // The shortcut again closes what it opened.
            _ if with(ModMask::M4) => return self.close_popup(),
            key::ESCAPE => return self.close_popup(),
            key::ENTER | key::KEYPAD_ENTER => return popup.list.chosen.map_or(Ok(()), |row| self.choose(row, e.time)),
            key::UP => popup.list.step(-1),
            key::DOWN | key::TAB => popup.list.step(1),
            key::PAGE_UP => popup.list.step(-page),
            key::PAGE_DOWN => popup.list.step(page),
            _ => {
                let Some(query) = &mut popup.query else { return Ok(()) };
                match char_of(sym) {
                    _ if sym == key::BACKSPACE => drop(query.pop()),
                    Some(c) if !with(ModMask::CONTROL | ModMask::M1) => query.push(c),
                    _ => return Ok(()),
                }
                // Another search: its first row.
                popup.list = List { page: popup.list.page, ..List::default() };
                return self.fill_search();
            }
        }
        self.draw_popup()
    }
}
