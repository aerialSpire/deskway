//! What the Dock shows and where: the pinned apps, then the others with open windows.

use crate::platform::linux::desktop::entries::Entry;
use crate::platform::linux::desktop::windows::{Managed, Rect};

/// The apps kept in the Dock, one of each row: the first that is installed. A terminal, files, a
/// browser, an editor.
const PINNED: [&[&str]; 4] = [
    &["lxterminal", "debian-xterm"],
    &["pcmanfm", "thunar", "org.gnome.Nautilus"],
    &["firefox-esr", "firefox", "chromium", "google-chrome"],
    &["org.xfce.mousepad", "mousepad", "org.gnome.gedit"],
];

/// The Dock's height, the gap under it, and the space at its ends.
pub const HEIGHT: i32 = 52;
pub const GAP: i32 = 6;
const PADDING: i32 = 6;
/// An item's width where there is room, and at least: smaller ones are hard to hit.
const ITEM: i32 = 46;
const ITEM_LEAST: i32 = 34;

/// One app in the Dock.
#[derive(Clone, Debug, PartialEq)]
pub struct App {
    /// The installed app, when the windows' class names one.
    pub entry: Option<Entry>,
    pub name: String,
    pub windows: Vec<Managed>,
}

impl App {
    pub fn focused(&self) -> bool {
        self.windows.iter().any(|w| w.focused && !w.minimized)
    }

    /// Names it for as long as it is in the Dock.
    pub fn key(&self) -> String {
        match &self.entry {
            Some(entry) => entry.id.clone(),
            None => self.windows.first().map(|w| w.class.1.clone()).unwrap_or_default(),
        }
    }
}

/// The apps to show: the pinned ones, then the running ones in the order they were opened.
pub fn apps(entries: &[Entry], windows: &[Managed]) -> Vec<App> {
    let app = |entry: &Entry| App { entry: Some(entry.clone()), name: entry.name.clone(), windows: Vec::new() };
    let mut apps: Vec<App> = PINNED.iter().filter_map(|ids| ids.iter().find_map(|id| entries.iter().find(|e| e.id == *id))).map(app).collect();
    for w in windows.iter().filter(|w| !w.hidden_from_dock) {
        let owned = |a: &App| match (&a.entry, a.windows.first()) {
            (Some(entry), _) => entry.owns(&w.class),
            (None, Some(first)) => first.class == w.class,
            (None, None) => false,
        };
        let at = apps.iter().position(owned).unwrap_or_else(|| {
            let name = if w.class.1.is_empty() { &w.title } else { &w.class.1 };
            apps.push(entries.iter().find(|e| e.owns(&w.class)).map_or_else(|| App { entry: None, name: name.clone(), windows: Vec::new() }, app));
            apps.len() - 1
        });
        apps[at].windows.push(w.clone());
    }
    apps
}

/// Where the Dock is, and its items in it: the button for all apps, then the apps.
#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    pub dock: Rect,
    pub item: i32,
    /// How many apps fit; the search finds the rest.
    pub shown: usize,
}

impl Layout {
    pub fn new(screen: (i32, i32), apps: usize) -> Layout {
        let room = screen.0 - 2 * GAP - 2 * PADDING;
        let item = (room / (apps as i32 + 1)).clamp(ITEM_LEAST, ITEM);
        let shown = apps.min((room / item - 1).max(0) as usize);
        let w = (shown as i32 + 1) * item + 2 * PADDING;
        Layout { dock: Rect { x: (screen.0 - w) / 2, y: screen.1 - HEIGHT - GAP, w, h: HEIGHT }, item, shown }
    }

    /// The item at `index` (0: all apps), in the Dock.
    pub fn at(&self, index: usize) -> Rect {
        Rect { x: PADDING + index as i32 * self.item, y: 0, w: self.item, h: HEIGHT }
    }

    pub fn hit(&self, x: i32, y: i32) -> Option<usize> {
        let index = usize::try_from((x - PADDING).div_euclid(self.item)).ok()?;
        ((0..HEIGHT).contains(&y) && index <= self.shown).then_some(index)
    }
}

/// What a click on an app does.
#[derive(Debug, PartialEq)]
pub enum Click {
    Launch,
    Activate(u32),
    Minimize(u32),
    /// Several windows: the menu lists them.
    Choose,
}

pub fn click(app: &App) -> Click {
    match &app.windows[..] {
        [] => Click::Launch,
        [w] if w.focused && !w.minimized => Click::Minimize(w.id),
        [w] => Click::Activate(w.id),
        _ => Click::Choose,
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub fn entry(id: &str) -> Entry {
        Entry::called(id)
    }

    /// A window of the class the app `class` owns.
    pub fn window(id: u32, class: &str) -> Managed {
        Managed { id, class: (class.into(), class.into()), title: format!("window {id}"), ..Managed::default() }
    }

    #[test]
    fn pinned_apps_come_first_and_windows_join_their_app() {
        let entries = [entry("chromium"), entry("firefox-esr"), entry("gimp"), entry("lxterminal")];
        let hidden = Managed { hidden_from_dock: true, ..window(6, "panel") };
        let windows = [window(1, "own-tool"), window(2, "Gimp"), window(3, "lxterminal"), window(4, "own-tool"), window(5, "lxterminal"), hidden];
        let shown: Vec<(String, Vec<u32>)> = apps(&entries, &windows).iter().map(|a| (a.name.clone(), a.windows.iter().map(|w| w.id).collect())).collect();
        assert_eq!(shown, [
            ("LXTERMINAL".into(), vec![3, 5]), ("FIREFOX-ESR".into(), vec![]),
            ("own-tool".into(), vec![1, 4]), ("GIMP".into(), vec![2]),
        ]);
    }

    #[test]
    fn the_dock_is_centred_and_fits_every_screen() {
        for screen in [(1920, 1080), (1280, 720), (720, 1280), (640, 480)] {
            for apps in [0, 4, 12, 60] {
                let l = Layout::new(screen, apps);
                let left = l.dock.x;
                let right = screen.0 - left - l.dock.w;
                assert!(left >= GAP && (left - right).abs() <= 1 && l.dock.y + l.dock.h + GAP == screen.1, "{screen:?} {apps}: {l:?}");
                assert!(l.item >= ITEM_LEAST && l.shown <= apps);
                assert_eq!(l.shown == apps, (apps as i32 + 1) * ITEM_LEAST <= screen.0 - 24, "{screen:?} {apps}");
                let last = l.at(l.shown);
                assert_eq!(l.hit(last.x + 1, 1), Some(l.shown));
                assert_eq!((l.hit(last.x + last.w, 1), l.hit(0, 1), l.hit(last.x, HEIGHT)), (None, None, None));
            }
        }
    }

    #[test]
    fn a_click_opens_shows_or_minimizes() {
        let app = |windows: &[Managed]| App { entry: None, name: String::new(), windows: windows.to_vec() };
        let front = Managed { focused: true, ..window(1, "a") };
        assert_eq!(click(&app(&[])), Click::Launch);
        assert_eq!(click(&app(&[window(1, "a")])), Click::Activate(1));
        assert_eq!(click(&app(std::slice::from_ref(&front))), Click::Minimize(1));
        assert_eq!(click(&app(&[Managed { minimized: true, ..front.clone() }])), Click::Activate(1));
        assert_eq!(click(&app(&[front, window(2, "a")])), Click::Choose);
    }
}
