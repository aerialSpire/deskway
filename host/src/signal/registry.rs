//! Session identities, single-use offer nonces, and the desktop seat.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use wire::types::Holder;

/// How long an issued nonce stays valid (docs/protocol.md, "Connecting").
pub const NONCE_VALID: Duration = Duration::from_secs(60);
/// Nonces kept at most: a flood of challenges cannot grow memory.
const MAX_NONCES: usize = 64;

/// The single-use connect nonces, per session id.
#[derive(Default)]
pub struct Nonces {
    issued: HashMap<String, (String, Instant)>,
}

impl Nonces {
    /// The nonce of `session`: the one issued before while it is unused and valid (the
    /// challenge is idempotent: an offer signed with it still works however often the browser
    /// asks again), else a new one.
    pub fn issue(&mut self, session: &str, now: Instant) -> String {
        self.issued.retain(|_, (_, at)| now.duration_since(*at) < NONCE_VALID);
        if let Some((n, _)) = self.issued.get(session) {
            return n.clone();
        }
        if self.issued.len() >= MAX_NONCES {
            if let Some(oldest) = self.issued.iter().min_by_key(|(_, (_, at))| *at).map(|(k, _)| k.clone()) {
                self.issued.remove(&oldest);
            }
        }
        let n = wire::challenge::new_nonce();
        self.issued.insert(session.to_string(), (n.clone(), now));
        n
    }

    /// Uses up the nonce of `session`: true only if it is `nonce` and still valid. Any attempt
    /// consumes it, so it cannot be tried twice.
    pub fn take(&mut self, session: &str, nonce: &str, now: Instant) -> bool {
        match self.issued.remove(session) {
            Some((n, at)) => !nonce.is_empty() && n == nonce && now.duration_since(at) < NONCE_VALID,
            None => false,
        }
    }

    /// Uses up the nonce of `session` for an offer that carries none it could check.
    pub fn discard(&mut self, session: &str) {
        self.issued.remove(session);
    }
}

/// The session holding the computer and who it is.
#[derive(Clone)]
pub struct Entry<T> {
    pub id: String,
    /// The controller's device name, as this host verified it.
    pub name: String,
    /// The controller's account, as the server gave it.
    pub user: String,
    /// The device in control (its credential id).
    pub controller: String,
    /// Unix seconds: when it was admitted.
    pub since: u64,
    /// The browser page it belongs to (its handle in the offer); empty for an AI client.
    pub page: String,
    pub handle: T,
}

/// The session that holds the computer, and whether it is established yet.
pub(super) struct Current<T> {
    pub(super) entry: Entry<T>,
    pub(super) established: bool,
    pub(super) terminal: bool,
    pub(super) files: bool,
    /// The other end is known to run on this very computer.
    pub(super) here: bool,
}

impl<T> Current<T> {
    pub(super) fn holder(&self) -> Holder {
        let e = &self.entry;
        Holder { session: e.id.clone(), cred: Some(e.controller.clone()), name: e.name.clone(), user: e.user.clone(), established: self.established, since: Some(e.since), paused: None }
    }
}

const RECENT_INPUT: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, Default)]
pub(crate) struct DeskActivity(Arc<Mutex<Option<Instant>>>);

impl DeskActivity {
    pub fn record(&self, now: Instant) { *self.0.lock().unwrap() = Some(now); }

    pub fn clear(&self) { *self.0.lock().unwrap() = None; }

    pub fn recent(&self, now: Instant) -> bool {
        self.0.lock().unwrap().is_some_and(|at| now.saturating_duration_since(at) < RECENT_INPUT)
    }
}

/// A desk lease belongs to an established browser session.
pub struct Registry<T> {
    current: Option<Current<T>>,
    activity: DeskActivity,
    recovering: bool,
    held: bool,
}

impl<T> Default for Registry<T> {
    fn default() -> Self {
        Self { current: None, activity: DeskActivity::default(), recovering: false, held: false }
    }
}

impl<T> Registry<T> {
    pub fn conflict(&self, id: &str, force: bool, now: Instant) -> Option<Holder> {
        if force || self.get(id).is_some() || !(self.recovering || self.activity.recent(now)) {
            return None;
        }
        self.holder()
    }

    pub fn start(&mut self, entry: Entry<T>) -> DeskActivity {
        if self.get(&entry.id).is_none() {
            self.current = Some(Current { entry, established: true, terminal: false, files: false, here: false });
            self.activity = DeskActivity::default();
            self.recovering = false;
        }
        self.held = false;
        self.activity.clone()
    }

    pub fn current(&self) -> Option<&Entry<T>> {
        self.current.as_ref().map(|c| &c.entry)
    }

    pub fn get(&self, id: &str) -> Option<&Entry<T>> {
        self.current().filter(|entry| entry.id == id)
    }

    pub fn path_changed(&mut self, id: &str, lost: bool) {
        if self.get(id).is_some() { self.recovering = lost; }
    }

    pub fn ended(&mut self, id: &str) -> bool {
        if self.get(id).is_none() { return false; }
        self.current = None;
        true
    }

    #[cfg(test)]
    pub fn activity(&self) -> DeskActivity { self.activity.clone() }

    pub fn holder(&self) -> Option<Holder> {
        self.current.as_ref().map(Current::holder)
    }

    pub fn hold(&mut self, id: &str) -> bool {
        self.get(id).is_some() && !std::mem::replace(&mut self.held, true)
    }

    pub fn controller(&self) -> Option<String> {
        self.current().filter(|_| !self.held).map(|entry| entry.name.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, device: &str) -> Entry<u32> {
        Entry { id: id.into(), name: format!("{device}-name"), user: format!("{device}-account"), controller: device.into(), since: 7, page: String::new(), handle: 0 }
    }

    #[test]
    fn a_nonce_works_once_for_its_session() {
        let t0 = Instant::now();
        let mut n = Nonces::default();
        let a = n.issue("s1", t0);
        assert_eq!(a.len(), 22);
        assert!(!n.take("s2", &a, t0), "another session's nonce");
        assert!(n.take("s1", &a, t0));
        assert!(!n.take("s1", &a, t0), "single use");
        // A wrong guess uses it up too.
        let b = n.issue("s1", t0);
        assert!(!n.take("s1", "guess", t0));
        assert!(!n.take("s1", &b, t0));
        assert!(!n.take("s9", "", t0), "never issued");
    }

    #[test]
    fn a_nonce_expires() {
        let t0 = Instant::now();
        let mut n = Nonces::default();
        let a = n.issue("s1", t0);
        assert!(!n.take("s1", &a, t0 + NONCE_VALID), "expired");
        let b = n.issue("s1", t0);
        assert!(n.take("s1", &b, t0 + NONCE_VALID - Duration::from_millis(1)));
    }

    #[test]
    fn asking_again_gives_the_same_nonce_until_it_is_used_or_expires() {
        let t0 = Instant::now();
        let mut n = Nonces::default();
        let a = n.issue("s1", t0);
        assert_eq!(n.issue("s1", t0 + Duration::from_secs(10)), a, "the challenge again: the same nonce");
        assert_ne!(n.issue("s2", t0), a, "another session's is its own");
        assert!(n.take("s1", &a, t0 + Duration::from_secs(20)), "an offer signed with the first still works");
        let b = n.issue("s1", t0 + Duration::from_secs(21));
        assert_ne!(b, a, "used: a new one");
        let c = n.issue("s1", t0 + Duration::from_secs(21) + NONCE_VALID);
        assert_ne!(c, b, "expired: a new one");
    }

    #[test]
    fn nonces_are_bounded() {
        let t0 = Instant::now();
        let mut n = Nonces::default();
        for i in 0..1000 {
            n.issue(&format!("s{i}"), t0 + Duration::from_millis(i));
        }
        assert!(n.issued.len() <= MAX_NONCES);
    }

    #[test]
    fn desk_handoffs_use_recent_input_and_respect_recovery() {
        let mut desk = Registry::default();
        let now = Instant::now();
        assert!(desk.conflict("a", false, now).is_none());
        let activity = desk.start(entry("a", "phone"));
        assert!(desk.conflict("b", false, now).is_none());
        activity.record(now);
        assert_eq!(desk.conflict("b", false, now).unwrap().name, "phone-name");
        assert!(desk.conflict("b", true, now).is_none());
        assert!(desk.conflict("a", false, now).is_none());
        let later = now + RECENT_INPUT;
        assert!(desk.conflict("b", false, later).is_none());
        desk.path_changed("a", true);
        assert!(desk.conflict("b", false, later).is_some());
        assert!(desk.conflict("b", true, later).is_none());
        desk.start(entry("b", "laptop"));
        assert!(!desk.ended("a"));
        assert_eq!(desk.controller().as_deref(), Some("laptop-name"));
        assert!(desk.ended("b"));
        assert!(desk.holder().is_none());
    }
}
