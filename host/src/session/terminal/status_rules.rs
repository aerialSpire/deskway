//! Declarative rules over terminal signals. Rule evaluation performs no I/O.

use serde::Deserialize;
use std::path::Path;
use std::sync::Arc;
use wire::types::{ProgressState, TerminalNotice, TerminalProgress};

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
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    when: Condition,
    state: RuleState,
    after: Option<RuleState>,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum RuleState {
    Working,
    Waiting,
    Done,
    Idle,
}

impl RuleState {
    fn progress(self) -> Option<ProgressState> {
        match self {
            Self::Working => Some(ProgressState::Working),
            Self::Waiting => Some(ProgressState::Waiting),
            Self::Done => Some(ProgressState::Done),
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
        if rule.detect.process.len() > LIMIT || rule.detect.process.iter().any(|name| {
            !(1..=64).contains(&name.chars().count()) || name.contains(['/', '\\']) || name.chars().any(char::is_control)
        }) || rule.states.len() > LIMIT || !rule.states.iter().all(|state| state.when.valid()) {
            return Err("invalid condition or rule count".into());
        }
        for name in &mut rule.detect.process { *name = name.to_lowercase(); }
        Ok(rule)
    }
}

impl Rules {
    pub fn insert(&mut self, rule: Rule) {
        if let Some(existing) = self.0.iter_mut().find(|existing| existing.id == rule.id) {
            *existing = rule;
        } else {
            self.0.push(rule);
        }
    }
}

pub(super) struct StatusTracker {
    rules: Arc<Rules>,
    tracker: Tracker,
    notice_serial: u64,
}

impl StatusTracker {
    pub fn new(rules: Arc<Rules>) -> Self {
        Self { rules, tracker: Tracker::default(), notice_serial: 0 }
    }

    pub fn progress(&self) -> Option<TerminalProgress> { self.tracker.progress(&self.rules) }
    pub fn program(&self) -> Option<&str> {
        self.tracker.active.map(|index| self.rules.0[index].id.as_str())
    }
    pub fn is_active(&self) -> bool { self.tracker.is_active() }

    pub fn update_programs(&mut self, programs: &[String], presentation: &Presentation) -> bool {
        self.tracker.update_programs(&self.rules, programs, Signals {
            title: presentation.title.as_deref(),
            notice: presentation.notice.as_ref().map(|notice| (self.notice_serial, notice.text.as_str())),
            bell: presentation.bell,
        })
    }

    pub fn observe(&mut self, title: Option<&str>, notice: Option<&TerminalNotice>, bell: bool, new_notice: bool) {
        if new_notice { self.notice_serial = self.notice_serial.wrapping_add(1); }
        let notice = notice.map(|notice| (self.notice_serial, notice.text.as_str()));
        self.tracker.observe(&self.rules, Signals { title, notice, bell });
    }
}

#[derive(Default)]
struct Tracker {
    active: Option<usize>,
    state: Option<RuleState>,
    observed_notice: Option<u64>,
}

impl Tracker {
    pub fn is_active(&self) -> bool { self.active.is_some() }

    pub fn update_programs(&mut self, rules: &Rules, programs: &[String], signals: Signals<'_>) -> bool {
        let stems: Vec<_> = programs.iter().filter_map(|name| Path::new(name).file_stem()?.to_str())
            .map(str::to_lowercase).collect();
        let detects = |rule: &Rule| rule.detect.process.iter().any(|name| stems.contains(name));
        if self.active.is_some_and(|index| detects(&rules.0[index])) { return false; }

        let previous = (self.active, self.state);
        self.active = rules.0.iter().position(detects);
        self.state = None;
        self.observe(rules, signals);
        previous != (self.active, self.state)
    }

    pub fn observe(&mut self, rules: &Rules, mut signals: Signals<'_>) {
        let Some(active) = self.active else { return };
        if let Some((serial, _)) = signals.notice {
            if self.observed_notice == Some(serial) {
                signals.notice = None;
            } else {
                self.observed_notice = Some(serial);
            }
        }
        if let Some(state) = rules.0[active].states.iter().find(|state| {
            state.after.is_none_or(|previous| Some(previous) == self.state) && state.when.matches(signals)
        }) {
            self.state = Some(state.state);
        }
    }

    pub fn progress(&self, rules: &Rules) -> Option<TerminalProgress> {
        Some(TerminalProgress { state: self.state?.progress()?, plugin: rules.0[self.active?].name.clone() })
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
        let mut tracker = Tracker::default();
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
            let signals = Signals { title, notice: notice.map(|text| (0, text)), bell };
            tracker.update_programs(&rules, &programs.iter().map(|name| name.to_string()).collect::<Vec<_>>(), signals);
            tracker.observe(&rules, signals);
            assert_eq!(tracker.is_active(), active);
            assert_eq!(tracker.progress(&rules), expected.map(|state| TerminalProgress { state, plugin: "Builder".into() }));
        }
    }

    #[test]
    fn validates_bounds_and_replaces_rules_by_id() {
        for (field, value) in [
            ("version", json!(2)), ("id", json!("../../rule")), ("name", json!(" ")),
            ("detect", json!([{"title": { "prefix_any": ["old schema"] }}])),
            ("detect", json!({"process": ["bin/app"]})),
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
        let mut tracker = Tracker::default();
        let idle = Signals { title: Some("\u{2733} Claude Code"), notice: None, bell: false };
        tracker.update_programs(&rules, &["claude.exe".into()], idle);
        assert!(tracker.progress(&rules).is_none());
        let working = Signals { title: Some("\u{25d0} Reply with OK"), ..idle };
        let permission = Some((1, "Claude needs your permission"));
        for (signals, state) in [
            (working, Working),
            (idle, Done),
            (Signals { notice: permission, ..idle }, Waiting),
            (Signals { notice: permission, ..working }, Working),
            (Signals { notice: permission, ..idle }, Done),
            (Signals { notice: permission, ..idle }, Done),
            (Signals { notice: Some((2, "Claude is waiting for your input")), ..idle }, Waiting),
        ] {
            tracker.observe(&rules, signals);
            assert_eq!(tracker.progress(&rules), Some(TerminalProgress { state, plugin: "Claude Code".into() }));
        }
    }

    #[test]
    fn codex_clears_working_when_the_approval_title_returns() {
        let rules = super::super::status_loader::load(None);
        let mut tracker = Tracker::default();
        let idle = Signals { title: Some("capture-folder"), notice: None, bell: false };
        tracker.update_programs(&rules, &["CODEX.EXE".into()], idle);
        // The reply and the command request both stop spinning. During the
        // approval hold the regular title remains, without a notice or bell.
        for (title, expected) in [
            ("<folder>", None),
            ("\u{2838} <folder>", Some(ProgressState::Working)),
            ("\u{280b} <folder>", Some(ProgressState::Working)),
            ("<folder>", None),
            ("\u{2839} Reply with OK. | <folder>", Some(ProgressState::Working)),
            ("Reply with OK. | <folder>", None),
            ("Reply with OK | <folder>", None),
            ("\u{283c} Reply with OK | <folder>", Some(ProgressState::Working)),
            ("\u{2839} Reply with OK | <folder>", Some(ProgressState::Working)),
            ("Reply with OK | <folder>", None),
            ("Reply with OK | <folder>", None),
        ] {
            tracker.observe(&rules, Signals { title: Some(title), ..idle });
            assert_eq!(tracker.progress(&rules), expected.map(|state| TerminalProgress { state, plugin: "Codex".into() }));
        }
    }
}
