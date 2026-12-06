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
    workspaces: BTreeMap<String, String>,
    order: BTreeMap<String, Vec<u64>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Custom {
    id: String,
    name: String,
    color: GroupColor,
    directory: Option<String>,
}


#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum Assignment {
    #[default]
    Inherit,
    Except(String),
    Custom(String),
    Ungrouped,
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
        if *assignment == Assignment::Ungrouped { return OTHER; }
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
        self.order.remove(&id);
        Some(Change::Delete(id))
    }

    pub(super) fn assign_workspace(&mut self, id: String, workspace: &Workspace) -> Option<Change> {
        self.custom(&id)?;
        if self.workspaces.len() >= MAX_RULES && !self.workspaces.contains_key(&workspace.id) { return None; }
        self.workspaces.insert(workspace.id.clone(), id);
        Some(Change::Saved)
    }

    pub(super) fn assign_terminal(&self, id: String, terminal: u64, current: &Assignment, workspace: Option<&Workspace>) -> Option<Change> {
        let assignment = if self.group(current, workspace) == id {
            current.clone()
        } else if self.custom(&id).is_some() {
            Assignment::Custom(id)
        } else if id == OTHER {
            Assignment::Ungrouped
        } else if workspace.is_some_and(|workspace| workspace.id == id) {
            return Some(self.unassign(terminal, workspace));
        } else {
            return None;
        };
        Some(Change::Terminal(terminal, assignment))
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

    /// Saved positions precede new members, whose IDs increase as the host starts terminals.
    pub(super) fn ordered<'a>(&self, members: impl Iterator<Item = (u64, &'a str)>) -> Vec<u64> {
        self.ordered_groups(members).into_values().flatten().collect()
    }

    fn ordered_groups<'a>(&self, members: impl Iterator<Item = (u64, &'a str)>) -> BTreeMap<&'a str, Vec<u64>> {
        let mut groups = BTreeMap::<_, BTreeSet<_>>::new();
        for (id, group) in members {
            groups.entry(group).or_default().insert(id);
        }
        groups.into_iter().map(|(group, mut members)| {
            let mut ordered: Vec<_> = self.order.get(group).into_iter().flatten().copied()
                .filter(|id| members.remove(id)).collect();
            ordered.extend(members);
            (group, ordered)
        }).collect()
    }

    pub(super) fn append_moved(&mut self, previous: &[(u64, String)], members: &BTreeMap<u64, String>) {
        let mut destinations = BTreeMap::<_, Vec<_>>::new();
        for (id, old_group) in previous {
            if let Some(group) = members.get(id).filter(|&group| group != old_group) {
                destinations.entry(group).or_default().push(*id);
            }
        }
        for (group, incoming) in destinations {
            let staying = previous.iter().filter_map(|(id, old_group)| {
                (old_group == group && members.get(id) == Some(group)).then_some(*id)
            });
            self.order.insert(group.clone(), staying.chain(incoming).collect());
        }
    }

    pub(super) fn position(&mut self, group: String, terminal: u64, before: Option<u64>, mut members: Vec<u64>) -> bool {
        members.retain(|&id| id != terminal);
        let index = match before {
            Some(before) => {
                let Some(index) = members.iter().position(|&id| id == before) else { return false };
                index
            }
            None => members.len(),
        };
        members.insert(index, terminal);
        self.order.insert(group, members);
        true
    }

    pub(super) fn reconcile_order(&mut self, members: &BTreeMap<u64, String>) {
        self.order = self.ordered_groups(members.iter().map(|(&id, group)| (id, group.as_str())))
            .into_iter().map(|(group, ids)| (group.to_owned(), ids)).collect();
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
        assert!(matches!(settings.assign_workspace("first".into(), &a), Some(Change::Saved)));
        assert!(matches!(settings.unassign(1, Some(&b)), Change::Terminal(1, Assignment::Inherit)));
        assert!(matches!(settings.unassign(1, None), Change::Terminal(1, Assignment::Inherit)));
        assert!(matches!(settings.assign_workspace("second".into(), &b), Some(Change::Saved)));
        let encoded = serde_json::to_value(&settings).unwrap();
        assert_eq!(encoded["workspaces"], serde_json::json!({ (&a.id): "first", (&b.id): "second" }));
        let decoded: GroupSettings = serde_json::from_value(encoded).unwrap();
        assert_eq!(decoded, settings);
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
    fn incoming_members_follow_the_destination_order() {
        let mut settings = GroupSettings::default();
        let previous = vec![(3, "build".into()), (2, "build".into()), (1, "workspace".into())];
        let members = (1..=3).map(|id| (id, "build".to_owned())).collect();
        settings.append_moved(&previous, &members);
        assert_eq!(settings.ordered((1..=3).map(|id| (id, "build"))), [3, 2, 1]);
    }

    #[test]
    fn manual_order_survives_serialization_and_forgets_ended_terminals() {
        let mut settings: GroupSettings = serde_json::from_str(r#"{"custom":[],"workspaces":{}}"#).unwrap();
        let members = [(1, OTHER), (2, OTHER), (3, OTHER), (4, "custom:build")];
        assert!(settings.position(OTHER.into(), 3, Some(1), vec![1, 2, 3]));
        assert!(settings.position("custom:build".into(), 4, None, vec![4]));
        let encoded = serde_json::to_string(&settings).unwrap();
        let mut restored: GroupSettings = serde_json::from_str(&encoded).unwrap();
        assert_eq!(restored.ordered(members.into_iter()), [4, 3, 1, 2]);
        assert!(!restored.position(OTHER.into(), 2, Some(4), vec![3, 1, 2]));
        assert_eq!(restored, settings);

        assert!(restored.position("custom:build".into(), 1, Some(4), vec![4]));
        restored.order.get_mut(OTHER).unwrap().push(2);
        let live = [(1, "custom:build"), (2, OTHER), (4, "custom:build"), (5, OTHER), (6, "custom:build")];
        restored.reconcile_order(&live.into_iter().map(|(id, group)| (id, group.to_owned())).collect());
        assert_eq!(restored.ordered(live.into_iter()), [1, 4, 6, 2, 5]);
        assert_eq!(restored.order[OTHER], [2, 5]);
        assert_eq!(restored.order["custom:build"], [1, 4, 6]);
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
            assert_eq!(settings.assign_workspace("0".into(), &workspace).is_some(), i < MAX_RULES);
        }
    }
}
