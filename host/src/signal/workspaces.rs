//! Admission of sessions that share a fixed number of slots. A connecting session uses one slot.

use wire::types::Holder;

use super::registry::{Current, Entry};

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Admit<'a> {
    Start,
    Replace(&'a str),
    Full,
}

pub(super) struct Slots<T, const MAX: usize>(Vec<Current<T>>);

impl<T, const MAX: usize> Default for Slots<T, MAX> {
    fn default() -> Self { Self(Vec::new()) }
}

impl<T, const MAX: usize> Slots<T, MAX> {
    pub fn admit(&self, login: &str, page: &str) -> Admit<'_> {
        if let Some(entry) = self.entries().find(|entry| entry.controller == login && entry.page == page) {
            Admit::Replace(&entry.id)
        } else if self.0.len() >= MAX {
            Admit::Full
        } else {
            Admit::Start
        }
    }

    pub fn start(&mut self, entry: Entry<T>) {
        self.0.push(Current { entry, established: false, terminal: false, files: false, here: false });
    }

    pub fn tools(&mut self, id: &str, terminal: bool, files: bool) -> bool {
        let Some(slot) = self.0.iter_mut().find(|c| c.entry.id == id) else { return false; };
        slot.terminal = terminal;
        slot.files = files;
        true
    }

    pub fn mark_here(&mut self, id: &str) -> bool {
        self.0.iter_mut().find(|c| c.entry.id == id).is_some_and(|c| !std::mem::replace(&mut c.here, true))
    }

    pub fn is_here(&self, id: &str) -> bool {
        self.0.iter().any(|c| c.entry.id == id && c.here)
    }

    pub fn active_tools(&self, desk: Option<&str>) -> Vec<super::ToolUse> {
        self.0.iter().filter(|c| c.established && (c.terminal || c.files)).map(|c| super::ToolUse {
            id: c.entry.id.clone(), name: c.entry.name.clone(), desktop: desk == Some(c.entry.id.as_str()),
            terminal: c.terminal, files: c.files, here: c.here,
        }).collect()
    }

    pub fn established(&mut self, id: &str) -> bool {
        self.0.iter_mut().find(|c| c.entry.id == id).is_some_and(|c| !std::mem::replace(&mut c.established, true))
    }

    pub fn ended(&mut self, id: &str) -> bool {
        if let Some(index) = self.0.iter().position(|c| c.entry.id == id) {
            self.0.remove(index);
            true
        } else {
            false
        }
    }

    pub fn get(&self, id: &str) -> Option<&Entry<T>> {
        self.entries().find(|entry| entry.id == id)
    }

    pub fn entries(&self) -> impl Iterator<Item = &Entry<T>> {
        self.0.iter().map(|c| &c.entry)
    }

    pub fn holders(&self) -> impl Iterator<Item = Holder> + '_ {
        self.0.iter().map(Current::holder)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admission_is_per_login_and_page_and_counts_connecting_sessions() {
        use wire::MAX_WORKSPACES;
        let mut sessions = Slots::<_, MAX_WORKSPACES>::default();
        for n in 0..MAX_WORKSPACES {
            let id = n.to_string();
            assert_eq!(sessions.admit("phone", &id), Admit::Start);
            sessions.start(Entry { id: id.clone(), page: id, controller: "phone".into(),
                name: "Phone".into(), user: "owner".into(), since: 1, handle: () });
        }
        assert!(sessions.established("0"));
        assert!(!sessions.established("0"));
        assert!(sessions.holders().next().unwrap().established);
        for (login, page, expected) in [
            ("phone", "0", Admit::Replace("0")),
            ("phone", "1", Admit::Replace("1")),
            ("phone", "another-page", Admit::Full),
            ("laptop", "0", Admit::Full),
        ] {
            assert_eq!(sessions.admit(login, page), expected);
        }
        assert!(sessions.ended("0"));
        assert!(!sessions.ended("0"));
        assert!(sessions.get("1").is_some());
        assert_eq!(sessions.admit("laptop", "0"), Admit::Start);
    }
}
