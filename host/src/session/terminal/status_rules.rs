//! Declarative rules over terminal signals. Rule evaluation performs no I/O.

use serde::Deserialize;
use std::path::Path;
use std::sync::Arc;
use wire::types::{ProgressReason, ProgressState, TerminalProgress};

use super::program_status::Records;
use super::replay::Presentation;

const LIMIT: usize = 32;

#[derive(Default)]
pub(super) struct Rules(Vec<Rule>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Rule {
    version: u32,
    id: String,
    name: String,
    detect: Detection,
    states: Vec<State>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Detection {
    process: Vec<String>,
    version_dir: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    when: Condition,
    state: RuleState,
    after: Option<RuleState>,
    reason: Option<ProgressReason>,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum RuleState {
    Working,
    Waiting,
    Done,
    Error,
    Idle,
}

impl RuleState {
    fn progress(self) -> Option<ProgressState> {
        match self {
            Self::Working => Some(ProgressState::Working),
            Self::Waiting => Some(ProgressState::Waiting),
            Self::Done | Self::Error => Some(ProgressState::Done),
            Self::Idle => None,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Condition {
    title: Option<Matcher>,
    notice: Option<Matcher>,
    bell: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
enum Matcher {
    PrefixAny(Vec<String>),
    PrefixNone(Vec<String>),
    ContainsAny(Vec<String>),
    EqualsAny(Vec<String>),
}

#[derive(Clone, Copy)]
pub(super) struct Signals<'a> {
    pub title: Option<&'a str>,
    pub notice: Option<(u64, &'a str)>,
    pub bell: bool,
}

impl Matcher {
    fn valid(&self) -> bool {
        let (Self::PrefixAny(values) | Self::PrefixNone(values) | Self::ContainsAny(values) | Self::EqualsAny(values)) = self;
        (1..=LIMIT).contains(&values.len()) && values.iter().all(|value| {
            (1..=64).contains(&value.chars().count()) && !value.chars().any(char::is_control)
        })
    }

    fn matches(&self, text: Option<&str>) -> bool {
        text.is_some_and(|text| match self {
            Self::PrefixAny(values) => values.iter().any(|value| text.starts_with(value)),
            Self::PrefixNone(values) => !values.iter().any(|value| text.starts_with(value)),
            Self::ContainsAny(values) => values.iter().any(|value| text.contains(value)),
            Self::EqualsAny(values) => values.iter().any(|value| text == value),
        })
    }
}

impl Condition {
    fn valid(&self) -> bool {
        (self.title.is_some() || self.notice.is_some() || self.bell.is_some())
            && self.title.as_ref().is_none_or(Matcher::valid)
            && self.notice.as_ref().is_none_or(|matcher| !matches!(matcher, Matcher::PrefixNone(_)) && matcher.valid())
    }

    fn matches(&self, signals: Signals<'_>) -> bool {
        self.title.as_ref().is_none_or(|matcher| matcher.matches(signals.title))
            && self.notice.as_ref().is_none_or(|matcher| matcher.matches(signals.notice.map(|(_, text)| text)))
            && self.bell.is_none_or(|bell| signals.bell == bell)
    }
}

impl Rule {
    pub fn parse(json: &str) -> Result<Self, String> {
        let mut rule: Self = serde_json::from_str(json).map_err(|error| error.to_string())?;
        if rule.version != 1 { return Err("unsupported version".into()); }
        if !(1..=64).contains(&rule.id.len()) || !rule.id.bytes().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'-') {
            return Err("invalid id".into());
        }
        if !(1..=64).contains(&rule.name.trim().chars().count()) || rule.name.chars().any(char::is_control) {
            return Err("invalid display name".into());
        }
        rule.name = rule.name.trim().to_owned();
        if rule.detect.version_dir.as_ref().is_some_and(|dir| {
            dir.len() > 128 || dir.split('/').any(|s| s.is_empty() || matches!(s, "." | "..")
                || s.contains(['\\', ':']) || s.chars().any(char::is_control))
        }) {
            return Err("invalid version directory".into());
        }
        if rule.detect.process.len() > LIMIT || rule.detect.process.iter().any(|name| {
            !(1..=64).contains(&name.chars().count()) || name.contains(['/', '\\']) || name.chars().any(char::is_control)
        }) || rule.states.len() > LIMIT || !rule.states.iter().all(|state| state.when.valid()
            && state.reason.is_none_or(|reason| state.state == RuleState::Waiting && reason != ProgressReason::Error)) {
            return Err("invalid condition or rule count".into());
        }
        for name in &mut rule.detect.process { *name = name.to_lowercase(); }
        Ok(rule)
    }
}

impl Rules {
    fn display_report(&self, mut progress: TerminalProgress, title: Option<&str>) -> TerminalProgress {
        if let Some(rule) = self.0.iter().find(|rule| rule.id == progress.plugin) {
            // Codex reports blocking prompts explicitly. Async questions keep the task
            // working and animate the action title until the last answer is submitted.
            if rule.id == "codex" && progress.state == ProgressState::Working {
                let signals = Signals { title, notice: None, bell: false };
                if rule.states.iter().any(|s| s.state == RuleState::Waiting && s.after.is_none() &&
                    s.when.title.is_some() && s.when.bell.is_none() && s.when.matches(signals)) {
                    progress.reason = Some(ProgressReason::Question);
                }
            }
            progress.plugin.clone_from(&rule.name);
        }
        progress
    }

    pub fn insert(&mut self, mut rule: Rule) {
        if let Some(existing) = self.0.iter_mut().find(|existing| existing.id == rule.id) {
            // Older overrides know only the process name, including for versioned installs.
            if rule.detect.version_dir.is_none() && rule.detect.process.iter().any(|p| existing.detect.process.contains(p)) {
                rule.detect.version_dir = existing.detect.version_dir.take();
            }
            *existing = rule;
        } else {
            self.0.push(rule);
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum RuleEvent { Title, Notice, Bell, Acknowledged }

#[derive(Default)]
pub(super) struct StatusTracker {
    rules: Arc<Rules>,
    tracker: Tracker,
    reports: Records,
    retained: Option<TerminalProgress>,
    notice_serial: u64,
}

impl StatusTracker {
    pub fn new(rules: Arc<Rules>) -> Self { Self { rules, ..Self::default() } }

    pub fn progress(&self) -> Option<TerminalProgress> {
        self.progress_with_title(None)
    }

    pub fn progress_with_title(&self, title: Option<&str>) -> Option<TerminalProgress> {
        if self.reports.active() {
            return self.reports.progress(self.program()).map(|p| self.rules.display_report(p, title));
        }
        self.tracker.progress(&self.rules).or_else(|| self.retained.clone())
    }

    pub fn program(&self) -> Option<&str> {
        self.tracker.active.map(|index| self.rules.0[index].id.as_str())
    }

    pub fn is_active(&self) -> bool { self.tracker.is_active() }

    pub fn report(&mut self, body: &str) {
        if self.reports.apply(body) {
            self.tracker.reset();
            self.retained = None;
        }
    }

    pub fn reset(&mut self) {
        self.reports = Records::default();
        self.retained = None;
        self.tracker.reset();
    }

    pub fn end_program(&mut self) {
        let result = self.reports.unread_root(self.program()).map(|p| self.rules.display_report(p, None))
            .or_else(|| self.progress().filter(|p| p.unread));
        self.reset();
        self.retained = result;
    }

    pub fn acknowledge(&mut self) -> bool {
        if self.reports.active() { return self.reports.acknowledge(); }
        self.retained.take().is_some() || std::mem::take(&mut self.tracker.unread)
    }

    fn signals<'a>(&self, presentation: &'a Presentation) -> Signals<'a> {
        Signals {
            title: presentation.title.as_deref(),
            notice: presentation.notice.as_ref().map(|notice| (self.notice_serial, notice.text.as_str())),
            bell: presentation.bell,
        }
    }

    pub fn update_programs(&mut self, programs: &[String], presentation: &Presentation) -> bool {
        let previous = self.tracker.active;
        let signals = self.signals(presentation);
        let next = self.tracker.detect(&self.rules, programs);
        if next == previous { return false; }
        if previous.is_some() { self.end_program(); }
        self.tracker.active = next;
        if !self.reports.active() { self.observe_rule(signals, RuleEvent::Title); }
        true
    }

    pub fn observe(&mut self, presentation: &Presentation, event: RuleEvent) {
        if event == RuleEvent::Notice { self.notice_serial = self.notice_serial.wrapping_add(1); }
        if self.reports.active() { return; }
        self.observe_rule(self.signals(presentation), event);
    }

    fn observe_rule(&mut self, signals: Signals<'_>, event: RuleEvent) {
        self.tracker.observe(&self.rules, signals, event);
        if self.tracker.state.and_then(RuleState::progress).is_some() {
            self.retained = None;
        }
    }
}

#[derive(Default)]
struct Tracker {
    active: Option<usize>,
    state: Option<RuleState>,
    observed_notice: Option<u64>,
    reason: Option<ProgressReason>,
    unread: bool,
}

impl Tracker {
    fn reset(&mut self) {
        self.state = None;
        self.reason = None;
        self.unread = false;
    }

    pub fn is_active(&self) -> bool { self.active.is_some() }

    fn detect(&self, rules: &Rules, programs: &[String]) -> Option<usize> {
        let stems: Vec<_> = programs.iter().filter_map(|name| Path::new(name).file_stem()?.to_str())
            .map(str::to_lowercase).collect();
        let detects = |rule: &Rule| !rule.detect.process.is_empty() && (
            rule.detect.process.iter().any(|name| stems.contains(name)) ||
            rule.detect.version_dir.as_ref().is_some_and(|dir| programs.iter().any(|name| {
                Path::new(name).parent().is_some_and(|parent| parent.ends_with(dir))
            }))
        );
        if self.active.is_some_and(|index| detects(&rules.0[index])) { return self.active; }

        rules.0.iter().position(detects)
    }

    fn observe(&mut self, rules: &Rules, mut signals: Signals<'_>, event: RuleEvent) {
        let Some(active) = self.active else { return };
        if let Some((serial, _)) = signals.notice {
            if self.observed_notice == Some(serial) {
                signals.notice = None;
            } else {
                self.observed_notice = Some(serial);
            }
        }
        // A stale spinner cannot resume work on its own. A new notice or bell can
        // still use the title as context for a combined condition.
        let stale_title = event != RuleEvent::Title &&
            matches!(self.state, Some(RuleState::Waiting | RuleState::Done | RuleState::Error));
        if let Some(state) = rules.0[active].states.iter().find(|state| {
            if stale_title && state.when.title.is_some() && state.when.notice.is_none() &&
                !(event == RuleEvent::Bell && state.when.bell.is_some()) { return false; }
            state.after.is_none_or(|previous| Some(previous) == self.state) && state.when.matches(signals)
        }) {
            if self.state != Some(state.state) {
                self.unread = matches!(state.state, RuleState::Done | RuleState::Error);
                self.reason = if state.state == RuleState::Error { Some(ProgressReason::Error) } else { state.reason };
            } else if state.reason.is_some() {
                // Keep a specific reason across generic frames of the same animated title.
                self.reason = state.reason;
            }
            self.state = Some(state.state);
        }
    }

    pub fn progress(&self, rules: &Rules) -> Option<TerminalProgress> {
        Some(TerminalProgress { state: self.state?.progress()?, plugin: rules.0[self.active?].name.clone(), reason: self.reason, unread: self.unread })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn example() -> Value {
        json!({ "version": 1, "id": "build", "name": "Builder", "detect": { "process": ["Builder", "alternate"] }, "states": [
            { "when": { "notice": { "contains_any": ["approval"] }, "bell": true }, "state": "waiting" },
            { "when": { "title": { "prefix_any": ["Running "] } }, "state": "working" },
            { "when": { "title": { "prefix_none": ["Running "] } }, "after": "working", "state": "done" },
        ] })
    }

    #[test]
    fn follows_the_process_and_evaluates_ordered_state_transitions() {
        use ProgressState::*;
        let mut rules = Rules::default();
        rules.insert(Rule::parse(&example().to_string()).unwrap());
        let mut status = StatusTracker::new(rules.into());
        for (programs, title, notice, bell, active, expected) in [
            (&["other.exe"][..], Some("Running app"), Some("approval"), true, false, None),
            (&["node.exe", "BUILDER.Exe"], Some("app"), None, false, true, None),
            (&["BUILDER.Exe"], Some("Running app"), None, false, true, Some(Working)),
            (&["Builder"], None, None, false, true, Some(Working)),
            (&["Builder"], Some("app"), None, false, true, Some(Done)),
            (&["ALTERNATE"], Some("Renamed tab"), None, false, true, Some(Done)),
            (&["alternate"], Some("Running app"), Some("approval"), true, true, Some(Waiting)),
            (&["alternate"], Some("app"), None, false, true, Some(Waiting)),
            (&["other.exe"], Some("Running app"), None, false, false, None),
        ] {
            let view = Presentation {
                title: title.map(str::to_owned), bell,
                notice: notice.map(|text| wire::types::TerminalNotice { text: text.into(), at: 1 }),
                ..Presentation::default()
            };
            let programs = programs.iter().map(|name| name.to_string()).collect::<Vec<_>>();
            status.update_programs(&programs, &view);
            status.observe(&view, if notice.is_some() { RuleEvent::Notice } else { RuleEvent::Title });
            assert_eq!(status.is_active(), active);
            assert_eq!(status.progress(), expected.map(|state| TerminalProgress { state, plugin: "Builder".into(), reason: None, unread: state == Done }));
        }
    }

    #[test]
    fn validates_bounds_and_replaces_rules_by_id() {
        for (field, value) in [
            ("version", json!(2)), ("id", json!("../../rule")), ("name", json!(" ")),
            ("detect", json!([{"title": { "prefix_any": ["old schema"] }}])),
            ("detect", json!({"process": ["bin/app"]})),
            ("detect", json!({"process": ["app"], "version_dir": "../versions"})),
            ("detect", json!({"process": ["x".repeat(65)]})),
            ("detect", json!({"process": vec!["x"; 33]})),
            ("states", json!([{ "when": { "title": { "prefix_none": [] } }, "state": "done" }])),
            ("states", json!([{ "when": { "notice": { "prefix_none": ["approval"] } }, "state": "done" }])),
            ("states", json!([{ "when": { "bell": true }, "state": "unknown" }])),
        ] {
            let mut rule = example();
            rule[field] = value;
            assert!(Rule::parse(&rule.to_string()).is_err(), "{rule}");
        }
        let mut rules = Rules::default();
        let mut replacement = example();
        replacement["name"] = json!("Replacement");
        for rule in [example(), replacement] { rules.insert(Rule::parse(&rule.to_string()).unwrap()); }
        assert_eq!(rules.0.len(), 1);
        assert_eq!(rules.0[0].name, "Replacement");
    }

    #[test]
    fn claude_rules_follow_captured_titles_and_notices_once() {
        use ProgressState::*;
        let rules = super::super::status_loader::load(None);
        let mut status = StatusTracker::new(rules.into());
        let idle = "\u{2733} Claude Code";
        let working = "\u{25d0} Reply with OK";
        let mut view = Presentation { title: Some(idle.into()), ..Presentation::default() };
        status.update_programs(&["claude.exe".into()], &view);
        assert!(status.progress().is_none());
        let permission = "Claude needs your permission";
        for (title, notice, state) in [
            (working, None, Working),
            (idle, None, Done),
            (idle, Some(permission), Waiting),
            (working, None, Working),
            (idle, None, Done),
            (idle, None, Done),
            (idle, Some("Claude is waiting for your input"), Waiting),
        ] {
            view.title = Some(title.into());
            if let Some(text) = notice {
                view.notice = Some(wire::types::TerminalNotice { text: text.into(), at: 1 });
                status.observe(&view, RuleEvent::Notice);
            } else {
                status.observe(&view, RuleEvent::Title);
            }
            let progress = status.progress().unwrap();
            assert_eq!(progress.plugin, "Claude Code");
            assert_eq!(progress.state, state);
            assert_eq!(progress.unread, state == Done);
            assert_eq!(progress.reason, (state == Waiting).then_some(if notice == Some(permission) {
                ProgressReason::Permission
            } else {
                ProgressReason::Question
            }));
        }
    }

    #[test]
    fn permission_survives_both_title_orders_and_acknowledgement() {
        use wire::types::TerminalNotice;
        for early in [false, true] {
            let mut status = StatusTracker::new(super::super::status_loader::load(None).into());
            let mut view = Presentation { title: Some("\u{25d0} Working".into()), ..Presentation::default() };
            status.update_programs(&["claude".into()], &view);
            if !early {
                view.title = Some("\u{2733} Claude Code".into());
                status.observe(&view, RuleEvent::Title);
            }
            view.notice = Some(TerminalNotice { text: "Claude needs your permission".into(), at: 1 });
            status.observe(&view, RuleEvent::Notice);
            view.clear_alerts();
            status.observe(&view, RuleEvent::Acknowledged);
            assert_eq!(status.progress().unwrap().reason, Some(ProgressReason::Permission));
            view.title = Some("\u{2733} Claude Code".into());
            status.observe(&view, RuleEvent::Title);
            assert_eq!(status.progress().unwrap().state, ProgressState::Waiting);
            view.title = Some("\u{25d1} Working".into());
            status.observe(&view, RuleEvent::Title);
            assert_eq!(status.progress().unwrap().state, ProgressState::Working);
            view.title = Some("Unrelated title".into());
            status.observe(&view, RuleEvent::Title);
            assert!(status.progress().is_none());
        }
    }

    #[test]
    fn a_child_approval_does_not_consume_a_hidden_root_failure() {
        for exit in [false, true] {
            let mut status = StatusTracker::default();
            status.report("id=child:state=blocked:kind=permission");
            status.report("state=error:app=codex");
            assert_eq!(status.progress().unwrap().state, ProgressState::Waiting);
            assert!(!status.acknowledge());
            if exit { status.end_program(); } else { status.report("id=child:state=clear"); }
            let result = status.progress().unwrap();
            assert_eq!(result.reason, Some(ProgressReason::Error));
            assert!(result.unread && status.acknowledge());
        }
    }

    #[test]
    fn plugin_metadata_drives_versioned_detection_and_report_labels() {
        let mut rule = example();
        rule["detect"]["version_dir"] = json!("builder/versions");
        let mut rules = Rules::default();
        rules.insert(Rule::parse(&rule.to_string()).unwrap());
        let mut replacement = example();
        replacement["states"] = json!([
            { "when": { "title": { "equals_any": ["Build"] }, "notice": { "equals_any": ["Authorize"] } }, "state": "waiting" },
            { "when": { "bell": true }, "state": "error" },
        ]);
        rules.insert(Rule::parse(&replacement.to_string()).unwrap());
        let mut status = StatusTracker::new(rules.into());
        let view = Presentation { bell: true, ..Presentation::default() };
        for name in ["2.1.326", "/other/versions/2.1.326", "/notbuilder/versions/2.1.326"] {
            assert!(!status.update_programs(&[name.into()], &view));
        }
        status.report("state=done:app=previous");
        status.end_program();
        assert!(status.update_programs(&["/opt/builder/versions/2.1.326".into()], &view));
        assert_eq!(status.progress().unwrap().reason, Some(ProgressReason::Error));
        assert!(status.acknowledge());
        assert!(!status.progress().unwrap().unread);
        let view = Presentation { title: Some("Build".into()),
            notice: Some(wire::types::TerminalNotice { text: "Authorize".into(), at: 1 }), ..Presentation::default() };
        status.observe(&view, RuleEvent::Notice);
        assert_eq!(status.progress().unwrap().state, ProgressState::Waiting);
        status.update_programs(&[], &view);
        status.report("state=done:app=build");
        assert_eq!(status.progress().unwrap().plugin, "Builder");
        assert_eq!(status.program(), None);
    }

    #[test]
    fn results_survive_exit_until_seen_or_replaced() {
        let mut status = StatusTracker::new(super::super::status_loader::load(None).into());
        let view = Presentation::default();
        status.report("state=done:app=codex");
        status.update_programs(&["codex".into()], &view);
        assert!(status.progress().unwrap().unread);
        assert!(status.acknowledge());
        status.report("state=done:app=codex");
        assert!(!status.progress().unwrap().unread);
        status.report("state=working");
        status.report("state=error");
        status.update_programs(&[], &view);
        assert_eq!(status.progress().unwrap().reason, Some(ProgressReason::Error));
        assert!(status.acknowledge());
        assert!(status.progress().is_none());
        status.report("state=done");
        status.end_program();
        status.update_programs(&["codex".into()], &Presentation { title: Some("\u{280b} task".into()), ..view });
        assert_eq!(status.progress().unwrap().state, ProgressState::Working);
    }

    #[test]
    fn async_question_uses_the_live_title_without_overriding_reports() {
        let mut status = StatusTracker::new(super::super::status_loader::load(None).into());
        let title = "[ ! ] Action Required | repo";
        status.report("state=working:app=codex");
        for frame in [title, "[ . ] Action Required | repo"] {
            let progress = status.progress_with_title(Some(frame)).unwrap();
            assert_eq!((progress.state, progress.reason), (ProgressState::Working, Some(ProgressReason::Question)));
            status.acknowledge();
        }
        status.report("state=blocked:kind=permission:app=codex");
        assert_eq!(status.progress_with_title(Some(title)).unwrap().reason, Some(ProgressReason::Permission));
        status.report("state=working:app=other");
        assert_eq!(status.progress_with_title(Some(title)).unwrap().reason, None);
        status.report("state=working:app=codex");
        assert_eq!(status.progress_with_title(Some("repo")).unwrap().reason, None);
    }

    #[test]
    fn codex_clears_working_when_the_approval_title_returns() {
        let rules = super::super::status_loader::load(None);
        let mut status = StatusTracker::new(rules.into());
        let mut view = Presentation { title: Some("capture-folder".into()), ..Presentation::default() };
        status.update_programs(&["CODEX.EXE".into()], &view);
        // With no explicit approval title, the ordinary title alone proves neither
        // completion nor a wait. Both animated approval frames indicate a wait.
        for (title, expected) in [
            ("<folder>", None),
            ("\u{2838} <folder>", Some(ProgressState::Working)),
            ("\u{280b} <folder>", Some(ProgressState::Working)),
            ("<folder>", None),
            ("\u{280b} <folder>", Some(ProgressState::Working)),
            ("[ ! ] Action Required | <folder>", Some(ProgressState::Waiting)),
            ("[ . ] Action Required | <folder>", Some(ProgressState::Waiting)),
            ("<folder>", None),
            ("\u{2839} Reply with OK. | <folder>", Some(ProgressState::Working)),
            ("Reply with OK. | <folder>", None),
            ("Reply with OK | <folder>", None),
            ("\u{283c} Reply with OK | <folder>", Some(ProgressState::Working)),
            ("\u{2839} Reply with OK | <folder>", Some(ProgressState::Working)),
            ("Reply with OK | <folder>", None),
            ("Reply with OK | <folder>", None),
        ] {
            view.title = Some(title.into());
            status.observe(&view, RuleEvent::Title);
            assert_eq!(status.progress(), expected.map(|state| TerminalProgress { state, plugin: "Codex".into(), reason: None, unread: false }));
        }
    }
}
