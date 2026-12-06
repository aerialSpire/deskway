//! Delayed rendering waits for the answer to a single native paste until its deadline.

use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(windows)]
use std::sync::{Condvar, Mutex};
use std::time::Instant;

use super::Data;
use wire::types::FormatKind;

/// One request from the OS. Its id travels with the request and every response.
pub struct PendingRender {
    pub id: String,
    gen: u64,
    format: FormatKind,
    pub deadline: Instant,
    pub answer: Option<Option<Data>>,
}

impl PendingRender {
    pub fn new(gen: u64, format: FormatKind, deadline: Instant) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let id = format!("p{}", NEXT.fetch_add(1, Ordering::Relaxed));
        Self { id, gen, format, deadline, answer: None }
    }

    /// True once the live request has taken the data (or been answered with nothing).
    pub fn provide(&mut self, id: &str, gen: u64, format: FormatKind, data: Option<Data>) -> bool {
        if self.id != id || self.gen != gen || self.format != format || self.answer.is_some()
            || Instant::now() >= self.deadline || data.as_ref().is_some_and(|d| d.kind() != format)
        {
            return false;
        }
        self.answer = Some(data);
        true
    }
}

/// Windows waits on the clipboard owner thread. Answers and expiry share one lock.
#[cfg(windows)]
#[derive(Default)]
pub struct RenderWait {
    pending: Mutex<Option<PendingRender>>,
    ready: Condvar,
}

#[cfg(windows)]
impl RenderWait {
    pub fn wait(&self, gen: u64, format: FormatKind, deadline: Instant, request: impl FnOnce(String) -> bool) -> Option<Data> {
        let render = PendingRender::new(gen, format, deadline);
        let id = render.id.clone();
        *self.pending.lock().unwrap() = Some(render);
        let sent = request(id);
        let mut pending = self.pending.lock().unwrap();
        if sent {
            let left = deadline.saturating_duration_since(Instant::now());
            (pending, _) = self.ready.wait_timeout_while(pending, left, |p| {
                p.as_ref().is_some_and(|render| render.answer.is_none())
            }).unwrap();
        }
        pending.take().and_then(|render| render.answer.flatten())
    }

    pub fn provide(&self, id: &str, gen: u64, format: FormatKind, data: Option<Data>) -> bool {
        let mut pending = self.pending.lock().unwrap();
        let accepted = pending.as_mut().is_some_and(|render| render.provide(id, gen, format, data));
        if accepted { self.ready.notify_one(); }
        accepted
    }

    pub fn cancel(&self) {
        self.pending.lock().unwrap().take();
        self.ready.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn renders_accept_only_one_answer_for_the_live_request() {
        let mut expired = PendingRender::new(6, FormatKind::Image, Instant::now());
        let old = expired.id.clone();
        assert!(!expired.provide(&old, 6, FormatKind::Image, Some(Data::Image(vec![1]))));
        assert_eq!(expired.answer, None);

        let mut current = PendingRender::new(6, FormatKind::Image, Instant::now() + Duration::from_secs(5));
        let id = current.id.clone();
        assert_ne!(id, old);
        assert!(!current.provide(&old, 6, FormatKind::Image, None));
        assert!(!current.provide(&id, 5, FormatKind::Image, None));
        assert!(!current.provide(&id, 6, FormatKind::Text, None));
        assert!(!current.provide(&id, 6, FormatKind::Image, Some(Data::Text("wrong".into()))));
        assert!(current.provide(&id, 6, FormatKind::Image, Some(Data::Image(vec![2]))));
        assert!(!current.provide(&id, 6, FormatKind::Image, None));
        assert_eq!(current.answer, Some(Some(Data::Image(vec![2]))));
    }

    #[cfg(windows)]
    #[test]
    fn a_windows_wait_drops_expired_replies_and_delivers_accepted_replies() {
        let wait = RenderWait::default();
        assert_eq!(wait.wait(1, FormatKind::Text, Instant::now(), |id| {
            assert!(!wait.provide(&id, 1, FormatKind::Text, Some(Data::Text("late".into()))));
            true
        }), None);
        let deadline = Instant::now() + Duration::from_secs(5);
        assert_eq!(wait.wait(1, FormatKind::Text, deadline, |id| {
            wait.provide(&id, 1, FormatKind::Text, Some(Data::Text("current".into())))
        }), Some(Data::Text("current".into())));
        assert_eq!(wait.wait(1, FormatKind::Image, deadline, |_| { wait.cancel(); true }), None);
    }
}
