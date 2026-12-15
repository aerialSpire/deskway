//! OSC 7501 records belong to the PTY, including when no controller is attached.

use base64::{engine::general_purpose::{STANDARD, STANDARD_NO_PAD}, Engine};
use wire::types::{ProgressReason, ProgressState, TerminalProgress};

#[derive(Default)]
pub(super) struct Records(Vec<Record>);

struct Record {
    id: String,
    app: Option<String>,
    state: Option<ProgressState>,
    reason: Option<ProgressReason>,
    unread: bool,
    idle_after_result: bool,
}

fn segment(value: &str) -> bool {
    (1..=32).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.+-".contains(&b))
}

// Validate even fields we don't display. A malformed report must not replace a live record.
fn valid_text(value: &str, limit: usize) -> bool {
    if value.len() > limit.div_ceil(3) * 4 { return false; }
    let engine = if value.ends_with('=') { STANDARD } else { STANDARD_NO_PAD };
    engine.decode(value).is_ok_and(|bytes| bytes.len() <= limit &&
        std::str::from_utf8(&bytes).is_ok_and(|text| !text.chars().any(char::is_control)))
}

impl Records {
    // Return whether this report supersedes any rule-derived state.
    pub fn apply(&mut self, body: &str) -> bool {
        let mut id = None;
        let mut app = None;
        let mut state = "";
        let mut kind = "";
        for pair in body.split(':') {
            let Some((key, value)) = pair.split_once('=') else { continue };
            let (key, value) = (key.trim(), value.trim());
            if key.len() > 16 { return false; }
            match key {
                "id" if value.len() <= 128 && value.split('/').count() <= 8 && value.split('/').all(segment) => id = Some(value),
                "state" if segment(value) => state = value,
                "kind" if segment(value) => kind = value,
                "app" if segment(value) => app = Some(value),
                "title" if valid_text(value, 192) => {}
                "msg" if valid_text(value, 2048) => {}
                "id" | "state" | "kind" | "app" | "title" | "msg" => return false,
                _ => {}
            }
        }
        let id = id.unwrap_or_default();
        let authoritative = id.is_empty() || self.active();
        let (state, reason) = match state {
            "clear" => {
                self.0.retain(|r| !id.is_empty() && r.id != id &&
                    !r.id.strip_prefix(id).is_some_and(|suffix| suffix.starts_with('/')));
                return authoritative;
            }
            "idle" => (None, None),
            "working" => (Some(ProgressState::Working), None),
            "blocked" => (Some(ProgressState::Waiting), match kind {
                "permission" => Some(ProgressReason::Permission),
                "question" => Some(ProgressReason::Question),
                "auth" => Some(ProgressReason::Auth),
                _ => None,
            }),
            "done" => (Some(ProgressState::Done), None),
            "error" => (Some(ProgressState::Done), Some(ProgressReason::Error)),
            _ => return false,
        };
        let mut unread = state == Some(ProgressState::Done);
        if let Some(index) = self.0.iter().position(|r| r.id == id) {
            let old = self.0.remove(index);
            let same_app = app.is_none() || old.app.is_none() || old.app.as_deref() == app;
            // An idle frame may arrive before any controller sees the result.
            if same_app && id.is_empty() && state.is_none() && old.unread {
                self.0.push(Record { idle_after_result: true, ..old });
                return true;
            }
            if same_app && old.state == state && old.reason == reason { unread = old.unread; }
        } else if self.0.len() == 256 {
            // Never evict the root. Idle children cannot displace active work or approvals.
            let victim = self.0.iter().enumerate().filter(|(_, r)| !r.id.is_empty())
                .min_by_key(|(_, r)| match r.state {
                    Some(ProgressState::Waiting) => 2,
                    Some(ProgressState::Working) => 1,
                    _ => 0,
                }).unwrap();
            if !id.is_empty() && (victim.1.state == Some(ProgressState::Waiting)
                || (victim.1.state == Some(ProgressState::Working) && state != Some(ProgressState::Waiting))) {
                return false;
            }
            self.0.remove(victim.0);
        }
        self.0.push(Record { id: id.into(), app: app.map(str::to_owned), state, reason, unread, idle_after_result: false });
        authoritative || self.active()
    }

    pub fn acknowledge(&mut self) -> bool {
        if self.current().is_some_and(|record| !record.id.is_empty()) { return false; }
        if let Some(record) = self.0.iter_mut().find(|r| r.id.is_empty()) {
            if record.idle_after_result { record.state = None; record.reason = None; }
            return std::mem::take(&mut record.unread);
        }
        false
    }

    // A child can block the user, but finishing a child never completes the parent.
    fn current(&self) -> Option<&Record> {
        self.0.iter().rev().find(|r| r.state == Some(ProgressState::Waiting))
            .or_else(|| self.0.iter().rev().find(|r| r.state == Some(ProgressState::Working)))
            .or_else(|| self.0.iter().find(|r| r.id.is_empty()))
    }

    pub fn active(&self) -> bool { self.current().is_some() }

    fn app<'a>(&'a self, record: &'a Record) -> Option<&'a str> {
        let mut path = record.id.as_str();
        loop {
            if let Some(app) = self.0.iter().find(|r| r.id == path).and_then(|r| r.app.as_deref()) {
                return Some(app);
            }
            if path.is_empty() { return None; }
            path = path.rsplit_once('/').map_or("", |(parent, _)| parent);
        }
    }

    pub fn progress(&self, fallback: Option<&str>) -> Option<TerminalProgress> {
        self.display(self.current()?, fallback)
    }

    pub fn unread_root(&self, fallback: Option<&str>) -> Option<TerminalProgress> {
        self.display(self.0.iter().find(|r| r.id.is_empty() && r.unread)?, fallback)
    }

    fn display(&self, record: &Record, fallback: Option<&str>) -> Option<TerminalProgress> {
        let state = record.state?;
        let plugin = self.app(record).or(fallback).unwrap_or("Terminal");
        Some(TerminalProgress { state, plugin: plugin.into(), reason: record.reason, unread: record.unread })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn child_blocks_inherit_the_app_and_clear_by_subtree() {
        let mut records = Records::default();
        records.apply("state=working:app=codex");
        records.apply("id=a:state=idle:app=worker");
        records.apply("id=a/b:state=blocked:kind=auth");
        let blocked = records.progress(None).unwrap();
        assert_eq!(blocked.plugin, "worker");
        assert_eq!(blocked.reason, Some(ProgressReason::Auth));
        records.apply("id=ab:state=blocked:kind=question");
        records.apply("state=clear:id=a");
        assert_eq!(records.progress(None).unwrap().reason, Some(ProgressReason::Question));
        records.apply("state=done:id=ab");
        assert_eq!(records.progress(None).unwrap().state, ProgressState::Working);
        records.apply("state=clear");
        assert!(!records.active());
    }

    #[test]
    fn idle_preserves_only_unread_results_until_seen_or_superseded() {
        for result in ["done", "error"] {
            let mut records = Records::default();
            records.apply(&format!("state={result}:app=build"));
            records.apply("state=idle");
            records.apply("state=idle");
            assert!(records.progress(None).unwrap().unread);
            assert!(records.acknowledge());
            assert!(records.progress(None).is_none());
            records.apply("state=done");
            records.apply("state=idle");
            records.apply("state=working");
            records.apply("state=idle");
            assert!(records.progress(None).is_none());
        }
    }

    #[test]
    fn invalid_records_do_not_displace_the_root() {
        let mut records = Records::default();
        records.apply("state=idle:state=working:extra=1:msg=SGk");
        for body in ["state=future", "state=clear:id=", "state=clear:id=a//b",
            "state=clear:id=a b", "state=done:title=AA==", "state=done:msg=x",
            "state=clear:title=!!!", "state=done:msg=!!!", "state=done:msg=x:msg=SGk",
            "state=done:msg=/w==", "state=done:id=a/b/c/d/e/f/g/h/i",
            &format!("state=done:msg={}", "A".repeat(2733))] {
            assert!(!records.apply(body), "{body}");
            assert_eq!(records.progress(None).unwrap().state, ProgressState::Working);
        }
    }

    #[test]
    fn idle_children_cannot_evict_the_root_or_an_approval() {
        let mut records = Records::default();
        records.apply("state=blocked:kind=permission");
        records.apply("id=child:state=blocked:kind=auth");
        for n in 0..300 { records.apply(&format!("id={n}:state=idle")); }
        assert_eq!(records.0.len(), 256);
        assert_eq!(records.progress(None).unwrap().reason, Some(ProgressReason::Auth));
        records.apply("id=child:state=clear");
        assert_eq!(records.progress(None).unwrap().reason, Some(ProgressReason::Permission));
    }
}
