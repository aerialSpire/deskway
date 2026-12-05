//! Declarative rules over terminal signals. Rule evaluation performs no I/O.

use serde::Deserialize;
use wire::types::{ProgressState, TerminalProgress};

const LIMIT: usize = 32;

#[derive(Default)]
pub(super) struct Rules(Vec<Rule>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Rule {
    version: u32,
    id: String,
    name: String,
    detect: Vec<Condition>,
    states: Vec<State>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    when: Condition,
    state: ProgressState,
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
    ContainsAny(Vec<String>),
    EqualsAny(Vec<String>),
}

#[derive(Clone, Copy)]
pub(super) struct Signals<'a> {
    pub title: Option<&'a str>,
    pub notice: Option<&'a str>,
    pub bell: bool,
}

impl Matcher {
    fn valid(&self) -> bool {
        let (Self::PrefixAny(values) | Self::ContainsAny(values) | Self::EqualsAny(values)) = self;
        (1..=LIMIT).contains(&values.len()) && values.iter().all(|value| {
            (1..=64).contains(&value.chars().count()) && !value.chars().any(char::is_control)
        })
    }

    fn matches(&self, text: Option<&str>) -> bool {
        text.is_some_and(|text| match self {
            Self::PrefixAny(values) => values.iter().any(|value| text.starts_with(value)),
            Self::ContainsAny(values) => values.iter().any(|value| text.contains(value)),
            Self::EqualsAny(values) => values.iter().any(|value| text == value),
        })
    }
}

impl Condition {
    fn valid(&self) -> bool {
        (self.title.is_some() || self.notice.is_some() || self.bell.is_some())
            && self.title.as_ref().is_none_or(Matcher::valid)
            && self.notice.as_ref().is_none_or(Matcher::valid)
    }

    fn matches(&self, signals: Signals<'_>) -> bool {
        self.title.as_ref().is_none_or(|matcher| matcher.matches(signals.title))
            && self.notice.as_ref().is_none_or(|matcher| matcher.matches(signals.notice))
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
        if rule.detect.len() > LIMIT || rule.states.len() > LIMIT
            || !rule.detect.iter().all(Condition::valid) || !rule.states.iter().all(|state| state.when.valid()) {
            return Err("invalid condition or rule count".into());
        }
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

#[derive(Default)]
pub(super) struct Tracker {
    active: Option<usize>,
    state: Option<ProgressState>,
}

impl Tracker {
    pub fn observe(&mut self, rules: &Rules, signals: Signals<'_>, title_changed: bool) {
        let mut released = None;
        if let Some(active) = self.active {
            let rule = &rules.0[active];
            if title_changed && !rule.detect.iter().any(|condition| {
                condition.title.as_ref().is_some_and(|matcher| matcher.matches(signals.title))
            }) {
                self.active = None;
                self.state = None;
                released = Some(active);
            }
        }
        if self.active.is_none() {
            self.active = rules.0.iter().enumerate().find_map(|(index, rule)| {
                (Some(index) != released && rule.detect.iter().any(|condition| condition.matches(signals))).then_some(index)
            });
        }
        if let Some(state) = self.active.and_then(|index| rules.0[index].states.iter().find(|state| state.when.matches(signals))) {
            self.state = Some(state.state);
        }
    }

    pub fn progress(&self, rules: &Rules) -> Option<TerminalProgress> {
        Some(TerminalProgress { state: self.state?, plugin: rules.0[self.active?].name.clone() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn example() -> Value {
        json!({ "version": 1, "id": "build", "name": "Builder", "detect": [
            { "title": { "prefix_any": ["Build "] } },
        ], "states": [
            { "when": { "title": { "equals_any": ["Build running"] } }, "state": "working" },
            { "when": { "notice": { "contains_any": ["approval"] }, "bell": true }, "state": "waiting" },
            { "when": { "title": { "equals_any": ["Build complete"] } }, "state": "done" },
        ] })
    }

    #[test]
    fn evaluates_first_match_and_releases_when_detection_title_ends() {
        use ProgressState::*;
        let mut rules = Rules::default();
        rules.insert(Rule::parse(&example().to_string()).unwrap());
        let mut tracker = Tracker::default();
        for (title, notice, bell, title_changed, expected) in [
            ("Shell", Some("approval"), true, true, None),
            ("Build running", Some("approval"), true, true, Some(Working)),
            ("Build idle", Some("approval"), true, true, Some(Waiting)),
            ("Build idle", None, false, false, Some(Waiting)),
            ("Build complete", None, false, true, Some(Done)),
            ("shell", None, false, true, None),
            ("build running", None, false, true, None),
        ] {
            tracker.observe(&rules, Signals { title: Some(title), notice, bell }, title_changed);
            assert_eq!(tracker.progress(&rules), expected.map(|state| TerminalProgress { state, plugin: "Builder".into() }));
        }
    }

    #[test]
    fn validates_bounds_and_replaces_rules_by_id() {
        for (field, value) in [
            ("version", json!(2)), ("id", json!("../../rule")), ("name", json!(" ")),
            ("detect", json!([{}])), ("detect", json!([{ "notice": { "regex": [".*"] } }])),
            ("detect", json!([{ "title": { "prefix_any": ["x".repeat(65)] } }])),
            ("detect", json!([{ "title": { "prefix_any": vec!["x"; 33] } }])),
            ("states", json!([{ "when": { "bell": true }, "state": "idle" }])),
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
}
