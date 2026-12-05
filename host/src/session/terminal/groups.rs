//! Terminal group membership and settings.

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use wire::types::{GroupColor, GroupKind, TerminalGroup};

const MAX_GROUPS: usize = 32;
const MAX_RULES: usize = 64;
pub(super) const OTHER: &str = "other";

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct GroupSettings {
    custom: Vec<Custom>,
    #[serde(deserialize_with = "workspace_rules")]
    workspaces: BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Custom {
    id: String,
    name: String,
    color: GroupColor,
    directory: Option<String>,
}

fn workspace_rules<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<BTreeMap<String, String>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum GroupId {
        Id(String),
        Legacy { group: String },
    }
    let rules = BTreeMap::<String, GroupId>::deserialize(deserializer)?;
    Ok(rules.into_iter().map(|(workspace, rule)| {
        let group = match rule {
            GroupId::Id(group) | GroupId::Legacy { group } => group,
        };
        (workspace, group)
    }).collect())
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum Assignment {
    #[default]
    Inherit,
    Except(String),
    Custom(String),
}

#[derive(Clone)]
pub(super) struct Workspace {
    pub id: String,
    pub root: PathBuf,
}

impl Workspace {
    pub(super) fn new(root: PathBuf) -> Self {
        let path = root.to_string_lossy();
        let key = if cfg!(windows) { path.to_lowercase() } else { path.into_owned() };
        let digest = wire::crypto::sha256(key.as_bytes());
        Self { id: format!("ws:{}", wire::crypto::hex(&digest[..16])), root }
    }

    fn name(&self) -> String {
        self.root.file_name().unwrap_or(self.root.as_os_str()).to_string_lossy().into_owned()
    }
}

pub(crate) fn repository_root(directory: &Path, has_git: impl Fn(&Path) -> io::Result<bool>) -> io::Result<Option<PathBuf>> {
    if directory.is_absolute() {
        for root in directory.ancestors() {
            if has_git(&root.join(".git"))? { return Ok(Some(root.to_owned())); }
        }
    }
    Ok(None)
}

pub(super) enum Change {
    Saved,
    Delete(String),
    Terminal(u64, Assignment),
}

impl GroupSettings {
    fn custom(&self, id: &str) -> Option<&Custom> {
        self.custom.iter().find(|group| group.id == id)
    }

    pub(super) fn group<'a>(&'a self, assignment: &'a Assignment, workspace: Option<&'a Workspace>) -> &'a str {
        if let Assignment::Custom(id) = assignment {
            if self.custom(id).is_some() { return id; }
        }
        if let Some(workspace) = workspace {
            if !matches!(assignment, Assignment::Except(id) if *id == workspace.id) {
                if let Some(group) = self.workspaces.get(&workspace.id).filter(|group| self.custom(group).is_some()) {
                    return group;
                }
            }
            return &workspace.id;
        }
        OTHER
    }

    pub(super) fn start(&self, id: &str, workspace: Option<&Workspace>) -> Option<(Option<PathBuf>, Assignment)> {
        if let Some(group) = self.custom(id) {
            Some((group.directory.as_deref().map(PathBuf::from), Assignment::Custom(id.to_owned())))
        } else if let Some(workspace) = workspace {
            Some((Some(workspace.root.clone()), Assignment::Except(workspace.id.clone())))
        } else {
            None
        }
    }

    pub(super) fn create(&mut self, name: &str, color: GroupColor, directory: Option<String>,
        terminal: Option<u64>, new_id: impl FnOnce() -> String,
    ) -> Option<Change> {
        let name = group_name(name)?;
        if self.custom.len() >= MAX_GROUPS { return None; }
        let id = new_id();
        self.custom.push(Custom { id: id.clone(), name, color, directory: directory.filter(|path| !path.is_empty()) });
        Some(terminal.map_or(Change::Saved, |terminal| Change::Terminal(terminal, Assignment::Custom(id))))
    }

    pub(super) fn update(&mut self, id: &str, name: Option<String>, color: Option<GroupColor>, directory: Option<String>) -> Option<Change> {
        let group = self.custom.iter_mut().find(|group| group.id == id)?;
        if let Some(name) = name { group.name = group_name(&name)?; }
        if let Some(color) = color { group.color = color; }
        if let Some(path) = directory { group.directory = (!path.is_empty()).then_some(path); }
        Some(Change::Saved)
    }

    pub(super) fn delete(&mut self, id: String) -> Option<Change> {
        let index = self.custom.iter().position(|group| group.id == id)?;
        self.custom.remove(index);
        self.workspaces.retain(|_, group| *group != id);
        Some(Change::Delete(id))
    }

    pub(super) fn assign(&mut self, id: String, terminal: Option<u64>, workspace: Option<&Workspace>) -> Option<Change> {
        self.custom(&id)?;
        if let Some(terminal) = terminal { return Some(Change::Terminal(terminal, Assignment::Custom(id))); }
        let workspace = workspace?;
        if self.workspaces.len() >= MAX_RULES && !self.workspaces.contains_key(&workspace.id) { return None; }
        self.workspaces.insert(workspace.id.clone(), id);
        Some(Change::Saved)
    }

    pub(super) fn unassign(&self, terminal: u64, workspace: Option<&Workspace>) -> Change {
        let assignment = match workspace {
            Some(workspace) if self.group(&Assignment::Inherit, Some(workspace)) != workspace.id => {
                Assignment::Except(workspace.id.clone())
            }
            _ => Assignment::Inherit,
        };
        Change::Terminal(terminal, assignment)
    }

    pub(super) fn definitions<'a>(&self, workspaces: impl Iterator<Item = &'a Workspace>, local: bool) -> Vec<TerminalGroup> {
        let mut groups: Vec<_> = self.custom.iter().map(|group| TerminalGroup {
            id: group.id.clone(), name: group.name.clone(), kind: GroupKind::Custom,
            color: Some(group.color), directory: group.directory.clone(),
        }).collect();
        let mut seen = BTreeSet::new();
        let workspaces: Vec<_> = workspaces.filter(|workspace| seen.insert(&workspace.id)).collect();
        let names: Vec<_> = workspaces.iter().map(|workspace| workspace.name()).collect();
        let mut definitions: Vec<_> = workspaces.iter().zip(&names).map(|(workspace, name)| {
            let mut display = name.clone();
            let peers: Vec<_> = workspaces.iter().zip(&names).filter_map(|(other, candidate)| {
                let same_name = if cfg!(windows) { candidate.eq_ignore_ascii_case(name) } else { candidate == name };
                (same_name && workspace.id != other.id).then_some(&other.root)
            }).collect();
            if !peers.is_empty() {
                let depth = workspace.root.components().count().saturating_sub(1);
                let tail = (2..=depth).map(|depth| (depth, parent_tail(&workspace.root, depth)))
                    .find(|(depth, tail)| peers.iter().all(|other| *tail != parent_tail(other, *depth)))
                    .map_or_else(|| parent_tail(&workspace.root, depth), |(_, tail)| tail);
                display.push_str(" — ");
                display.push_str(&tail.to_string_lossy().replace('\\', "/"));
            }
            TerminalGroup { id: workspace.id.clone(), name: display, kind: GroupKind::Workspace,
                color: None, directory: local.then(|| workspace.root.to_string_lossy().into_owned()) }
        }).collect();
        definitions.sort_by_cached_key(|group| (group.name.to_lowercase(), group.name.clone(), group.id.clone()));
        groups.extend(definitions);
        groups.push(TerminalGroup { id: OTHER.into(), name: "Other".into(), kind: GroupKind::Other, color: None, directory: None });
        groups
    }
}

fn parent_tail(root: &Path, depth: usize) -> PathBuf {
    root.parent().into_iter().flat_map(Path::components).rev().take(depth)
        .collect::<Vec<_>>().into_iter().rev().collect()
}

fn group_name(name: &str) -> Option<String> {
    let name = name.trim();
    ((1..=40).contains(&name.chars().count()) && !name.chars().any(char::is_control)).then(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn path(text: &str) -> PathBuf {
        #[cfg(windows)]
        return PathBuf::from(format!("C:{text}"));
        #[cfg(not(windows))]
        PathBuf::from(text)
    }

    #[test]
    fn membership_order_naming_and_settings_round_trip() {
        let mut settings = GroupSettings::default();
        let a = Workspace::new(path("/work/a/app"));
        let b = Workspace::new(path("/work/b/app"));
        for (id, name) in [("first", "  Zeta  "), ("second", "Alpha")] {
            assert!(matches!(settings.create(name, GroupColor::Blue, None, None, || id.into()), Some(Change::Saved)));
        }
        assert!(matches!(settings.assign("first".into(), None, Some(&a)), Some(Change::Saved)));
        assert!(matches!(settings.unassign(1, Some(&b)), Change::Terminal(1, Assignment::Inherit)));
        assert!(matches!(settings.unassign(1, None), Change::Terminal(1, Assignment::Inherit)));
        assert!(matches!(settings.assign("second".into(), None, Some(&b)), Some(Change::Saved)));
        let encoded = serde_json::to_value(&settings).unwrap();
        assert_eq!(encoded["workspaces"], serde_json::json!({ (&a.id): "first", (&b.id): "second" }));
        let decoded: GroupSettings = serde_json::from_value(encoded.clone()).unwrap();
        assert_eq!(decoded, settings);
        let mut legacy = encoded;
        legacy["workspaces"][&a.id] = serde_json::json!({ "group": "first", "root": a.root });
        assert_eq!(serde_json::from_value::<GroupSettings>(legacy).unwrap(), settings);
        let Change::Terminal(1, unassigned) = decoded.unassign(1, Some(&a)) else { panic!("expected terminal assignment") };
        for (assignment, workspace, group) in [
            (Assignment::Custom("second".into()), Some(&a), "second"), (Assignment::Inherit, Some(&a), "first"),
            (unassigned.clone(), Some(&a), a.id.as_str()),
            (unassigned, Some(&b), "second"), (Assignment::Inherit, None, OTHER),
        ] { assert_eq!(decoded.group(&assignment, workspace), group); }
        let definitions = decoded.definitions([&b, &a, &b].into_iter(), false);
        assert_eq!(definitions.iter().map(|group| group.name.as_str()).collect::<Vec<_>>(),
            ["Zeta", "Alpha", "app — work/a", "app — work/b", "Other"]);
        assert!(definitions.iter().all(|group| group.directory.is_none()));
        let (directory, assignment) = decoded.start(&b.id, Some(&b)).unwrap();
        assert_eq!(directory, Some(b.root.clone()));
        assert_eq!(decoded.group(&assignment, Some(&b)), b.id);
        assert_eq!(decoded.group(&assignment, Some(&a)), "first");
        assert!(matches!(settings.delete("first".into()), Some(Change::Delete(_))));
        assert_eq!(settings.group(&Assignment::Inherit, Some(&a)), a.id);
    }

    #[test]
    fn names_and_persistent_counts_are_bounded() {
        let mut settings = GroupSettings::default();
        for name in ["  ".to_owned(), "🐈".repeat(41), "line\nbreak".into()] {
            assert!(settings.create(&name, GroupColor::Amber, None, None, || "bad".into()).is_none());
        }
        for i in 0..=MAX_GROUPS {
            assert_eq!(settings.create("Build", GroupColor::Amber, None, None, || i.to_string()).is_some(), i < MAX_GROUPS);
        }
        for i in 0..=MAX_RULES {
            let workspace = Workspace::new(path(&format!("/workspace/{i}")));
            assert_eq!(settings.assign("0".into(), None, Some(&workspace)).is_some(), i < MAX_RULES);
        }
    }
}
