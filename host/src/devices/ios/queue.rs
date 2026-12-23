//! A device's input waiting to be carried out, in order and bounded: WebDriverAgent plays one
//! gesture at a time and a gesture takes as long as it took to make, so input can pile up. What
//! only adds up is merged (turns of the wheel, text), what does not fit is left out, and what a
//! session left behind goes with it.

use std::collections::{BTreeSet, VecDeque};
use std::sync::{Condvar, Mutex};

use super::input::Action;

#[derive(Debug, PartialEq)]
pub(super) enum Work {
    Act(Action),
    /// Tell the session, under this id, that everything before it was done.
    Done(String),
}

/// More than this many gestures and keys behind is no longer what anyone wants done.
const MOST: usize = 64;
/// Text is merged up to this many bytes.
const TEXT: usize = 1000;

#[derive(Default)]
struct State {
    todo: VecDeque<(String, Work)>,
    /// The session whose work is carried out now, until its session is cleared.
    running: Option<String>,
    /// Sessions with something not done since they last asked.
    failed: BTreeSet<String>,
    closed: bool,
}

#[derive(Default)]
pub(super) struct Queue {
    state: Mutex<State>,
    added: Condvar,
}

impl Queue {
    pub fn push(&self, session: &str, work: Work) {
        let mut s = self.state.lock().unwrap();
        let work = match (s.todo.back_mut().filter(|(last, _)| last == session), work) {
            (Some((_, Work::Act(Action::Scroll { by, .. }))), Work::Act(Action::Scroll { by: more, .. })) => {
                (by.x, by.y) = (by.x + more.x, by.y + more.y);
                return;
            }
            (Some((_, Work::Act(Action::Type(text)))), Work::Act(Action::Type(more))) if text.len() + more.len() <= TEXT => {
                text.push_str(&more);
                return;
            }
            (_, work) => work,
        };
        if s.todo.len() >= MOST {
            s.failed.insert(session.to_string());
            return;
        }
        s.todo.push_back((session.to_string(), work));
        self.added.notify_one();
    }

    /// The next work, waiting for it; None once the queue is closed.
    pub fn next(&self) -> Option<(String, Work)> {
        let mut s = self.state.lock().unwrap();
        s.running = None;
        loop {
            if s.closed {
                return None;
            }
            if let Some((session, work)) = s.todo.pop_front() {
                s.running = Some(session.clone());
                return Some((session, work));
            }
            s = self.added.wait(s).unwrap();
        }
    }

    /// Whether what `next` gave last is still wanted.
    pub fn wanted(&self) -> bool {
        let s = self.state.lock().unwrap();
        s.running.is_some() && !s.closed
    }

    /// Forgets everything of `session`, and what is under way ends as soon as it can.
    pub fn clear(&self, session: &str) {
        let mut s = self.state.lock().unwrap();
        s.todo.retain(|(of, _)| of != session);
        s.failed.remove(session);
        s.running.take_if(|of| of == session);
    }

    /// Something of `session` was not done.
    pub fn fail(&self, session: &str) {
        self.state.lock().unwrap().failed.insert(session.to_string());
    }

    /// Nothing `session` asked for until now will be done, which is not what `clear` says: it is
    /// still there and is not told that it was.
    pub fn give_up(&self, session: &str) {
        let mut s = self.state.lock().unwrap();
        s.todo.retain(|(of, work)| of != session || matches!(work, Work::Done(_)));
        s.failed.insert(session.to_string());
    }

    /// Whether everything `session` asked for since the last call was done.
    pub fn done(&self, session: &str) -> bool {
        !self.state.lock().unwrap().failed.remove(session)
    }

    pub fn close(&self) {
        self.state.lock().unwrap().closed = true;
        self.added.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use wda::client::Button;
    use wda::Point;

    use super::*;

    fn scroll(y: f64) -> Work {
        Work::Act(Action::Scroll { at: Point { x: 0.5, y: 0.5 }, by: Point { x: 0.0, y } })
    }

    fn text(t: &str) -> Work {
        Work::Act(Action::Type(t.into()))
    }

    fn home() -> Work {
        Work::Act(Action::Press(Button::Home))
    }

    #[test]
    fn what_adds_up_is_merged_within_one_session() {
        let long = "x".repeat(TEXT);
        let q = Queue::default();
        for (session, work) in [("a", scroll(0.25)), ("a", scroll(0.5)), ("b", scroll(1.0)), ("a", text("h")), ("a", text("i")), ("a", home()), ("a", text("j")), ("a", text(&long))] {
            q.push(session, work);
        }
        for want in [("a", scroll(0.75)), ("b", scroll(1.0)), ("a", text("hi")), ("a", home()), ("a", text("j")), ("a", text(&long))] {
            assert_eq!(q.next(), Some((want.0.to_string(), want.1)));
        }
    }

    #[test]
    fn a_full_queue_leaves_the_rest_out_and_does_not_confirm_it() {
        let q = Queue::default();
        for _ in 0..MOST {
            q.push("a", home());
        }
        q.push("b", home());
        assert_eq!((q.done("a"), q.done("b"), q.done("b")), (true, false, true), "said once");
        q.clear("a");
        q.push("b", home());
        assert_eq!(q.next(), Some(("b".into(), home())));
    }

    #[test]
    fn what_waits_goes_when_its_session_leaves_or_the_device_is_away() {
        let q = Queue::default();
        for session in ["a", "a", "b"] {
            q.push(session, home());
        }
        q.next();
        assert!(q.wanted());
        q.clear("b");
        assert!(q.wanted(), "another session's work goes on");
        q.clear("a");
        assert!(!q.wanted());
        q.push("b", Work::Done("1".into()));
        assert_eq!(q.next(), Some(("b".into(), Work::Done("1".into()))));
        for work in [home(), Work::Done("2".into()), home()] {
            q.push("b", work);
        }
        q.give_up("b");
        assert_eq!(q.next(), Some(("b".into(), Work::Done("2".into()))));
        assert!(!q.done("b"), "it hears that nothing was done");
        q.close();
        assert_eq!(q.next(), None);
    }
}
