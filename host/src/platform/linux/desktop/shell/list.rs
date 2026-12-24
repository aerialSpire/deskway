//! The rows the Shell opens over the desktop: the search's (open windows, then apps) and an
//! app's menu. Which one is chosen and what of them shows; the Shell draws them and does what
//! they say.

use super::dock::App;
use crate::i18n::t;
use crate::platform::linux::desktop::entries::Entry;

/// What choosing a row does.
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    Launch(Entry),
    Activate(u32),
    Minimize(Vec<u32>),
    Close(Vec<u32>),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub text: String,
    /// Said beside it, quietly: the app a window belongs to.
    pub note: String,
    /// The app whose picture it has.
    pub app: Option<App>,
    /// Parted from the row above by a line.
    pub apart: bool,
    pub act: Act,
}

impl Row {
    fn new(text: impl Into<String>, act: Act) -> Row {
        Row { text: text.into(), note: String::new(), app: None, apart: false, act }
    }
}

/// What the search shows for `query`: the open windows and the apps it finds, all of them for
/// an empty one.
pub fn search(query: &str, open: &[App], entries: &[Entry]) -> Vec<Row> {
    let query = query.to_lowercase();
    let mut rows = Vec::new();
    for app in open {
        let by_app = app.entry.as_ref().is_some_and(|e| e.matches(&query));
        for w in &app.windows {
            let text = format!("{}\n{}", w.title, app.name).to_lowercase();
            if by_app || query.split_whitespace().all(|word| text.contains(word)) {
                rows.push(Row { note: app.name.clone(), app: Some(app.clone()), ..Row::new(&w.title, Act::Activate(w.id)) });
            }
        }
    }
    let windows = rows.len();
    rows.extend(entries.iter().filter(|e| e.matches(&query)).map(|e| {
        let app = App { entry: Some(e.clone()), name: e.name.clone(), windows: Vec::new() };
        Row { app: Some(app), ..Row::new(&e.name, Act::Launch(e.clone())) }
    }));
    if windows > 0 {
        if let Some(first) = rows.get_mut(windows) {
            first.apart = true;
        }
    }
    rows
}

/// An app's menu: its windows, another one, and what is done to all of them.
pub fn menu(app: &App) -> Vec<Row> {
    let mut rows: Vec<Row> = app.windows.iter().map(|w| Row::new(&w.title, Act::Activate(w.id))).collect();
    let windows = rows.len();
    rows.extend(app.entry.iter().map(|e| Row::new(t("desktop.shell_new_window"), Act::Launch(e.clone()))));
    let shown: Vec<u32> = app.windows.iter().filter(|w| !w.minimized).map(|w| w.id).collect();
    if !shown.is_empty() {
        rows.push(Row::new(t("desktop.shell_minimize"), Act::Minimize(shown)));
    }
    if windows > 0 {
        rows.push(Row::new(t("desktop.shell_close"), Act::Close(app.windows.iter().map(|w| w.id).collect())));
        rows[windows].apart = true;
    }
    rows
}

/// Rows, the chosen one, and the part of them that shows.
#[derive(Default)]
pub struct List {
    pub rows: Vec<Row>,
    pub chosen: Option<usize>,
    /// The first row that shows, and how many do.
    pub first: usize,
    pub page: usize,
}

impl List {
    pub fn new(rows: Vec<Row>, page: usize, chosen: Option<usize>) -> List {
        List { chosen: chosen.filter(|&i| i < rows.len()), rows, first: 0, page }
    }

    /// Chooses the row `by` further on, and shows it.
    pub fn step(&mut self, by: isize) {
        let Some(last) = self.rows.len().checked_sub(1) else { return };
        let next = match self.chosen {
            Some(at) => at.saturating_add_signed(by).min(last),
            None => if by < 0 { last } else { 0 },
        };
        self.chosen = Some(next);
        self.first = self.first.clamp((next + 1).saturating_sub(self.page), next);
    }

    /// Moves what shows by `by` rows.
    pub fn scroll(&mut self, by: isize) {
        self.first = self.first.saturating_add_signed(by).min(self.rows.len().saturating_sub(self.page));
    }

    /// The row in the place `place` from the top.
    pub fn at(&self, place: usize) -> Option<usize> {
        Some(self.first + place).filter(|&i| place < self.page && i < self.rows.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::dock::{self, tests::{entry, window}};

    fn texts(rows: &[Row]) -> Vec<&str> {
        rows.iter().map(|r| r.text.as_str()).collect()
    }

    #[test]
    fn the_search_finds_open_windows_before_apps() {
        let entries = [entry("editor"), entry("terminal")];
        let open = dock::apps(&entries, &[window(1, "terminal"), window(2, "other")]);
        assert_eq!(texts(&search("", &open, &entries)), ["window 1", "window 2", "EDITOR", "TERMINAL"]);
        let found = search("Term", &open, &entries);
        assert_eq!(texts(&found), ["window 1", "TERMINAL"]);
        assert!(found[1].apart && !found[0].apart);
        assert_eq!(texts(&search("window 2", &open, &entries)), ["window 2"]);
        assert!(search("nothing", &open, &entries).is_empty());
    }

    #[test]
    fn a_menu_offers_what_its_app_can_do() {
        let app = |entry: Option<Entry>, windows| App { entry, name: "a".into(), windows };
        let acts = |app: &App| menu(app).into_iter().map(|r| r.act).collect::<Vec<_>>();
        let e = entry("a");
        assert_eq!(acts(&app(Some(e.clone()), vec![])), [Act::Launch(e.clone())]);
        let mut second = window(2, "a");
        second.minimized = true;
        assert_eq!(acts(&app(Some(e.clone()), vec![window(1, "a"), second.clone()])), [Act::Activate(1), Act::Activate(2), Act::Launch(e), Act::Minimize(vec![1]), Act::Close(vec![1, 2])]);
        assert_eq!(acts(&app(None, vec![second])), [Act::Activate(2), Act::Close(vec![2])]);
    }

    #[test]
    fn the_chosen_row_always_shows() {
        let rows = |n: usize| (0..n).map(|i| Row::new(i.to_string(), Act::Activate(i as u32))).collect::<Vec<_>>();
        let mut l = List::new(rows(10), 4, Some(0));
        for (by, chosen, first) in [(1, 1, 0), (3, 4, 1), (100, 9, 6), (-1, 8, 6), (-4, 4, 4), (-100, 0, 0)] {
            l.step(by);
            assert_eq!((l.chosen, l.first), (Some(chosen), first), "{by}");
        }
        l.scroll(3);
        assert_eq!((l.first, l.at(0), l.at(4)), (3, Some(3), None));
        l.scroll(100);
        assert_eq!((l.first, l.chosen), (6, Some(0)), "scrolling chooses nothing");
        let mut empty = List::new(rows(0), 4, Some(0));
        empty.step(1);
        empty.scroll(-1);
        assert_eq!((empty.chosen, empty.at(0)), (None, None));
    }
}
