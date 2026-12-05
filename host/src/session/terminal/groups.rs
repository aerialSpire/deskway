//! Terminal membership and the workspace directory cache.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use wire::types::{GroupColor, GroupKind, GroupOp, TerminalGroup, TerminalGroupEdit};

const MAX_GROUPS: usize = 32;
const MAX_RULES: usize = 64;
const CACHE_SIZE: usize = 128;
const MISS_TTL: Duration = Duration::from_secs(30);
pub(super) const OTHER: &str = "other";

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct GroupSettings {
    custom: Vec<Custom>,
    workspaces: BTreeMap<String, Rule>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Custom {
    id: String,
    name: String,
    color: GroupColor,
    directory: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Rule {
    root: PathBuf,
    group: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum Assignment {
    #[default]
    Inherit,
    Automatic,
    Custom(String),
}

#[derive(Clone)]
pub(super) struct Workspace {
    pub id: String,
    pub root: PathBuf,
}

impl Workspace {
    fn new(root: PathBuf) -> Self {
        let path = root.to_string_lossy();
        let key = if cfg!(windows) { path.to_lowercase() } else { path.into_owned() };
        let digest = wire::crypto::sha256(key.as_bytes());
        Self { id: format!("ws:{}", wire::crypto::hex(&digest[..16])), root }
    }

    fn name(&self) -> String {
        self.root.file_name().unwrap_or(self.root.as_os_str()).to_string_lossy().into_owned()
    }
}

struct CacheEntry {
    directory: PathBuf,
    workspace: Option<Workspace>,
    checked: Instant,
}

#[derive(Default)]
pub(super) struct WorkspaceCache(VecDeque<CacheEntry>);

impl WorkspaceCache {
    pub fn resolve(&mut self, directory: &Path, now: impl Fn() -> Instant,
        probe: impl FnOnce(PathBuf) -> io::Result<Option<PathBuf>>,
    ) -> io::Result<Option<Workspace>> {
        if !directory.is_absolute() { return Ok(None); }
        if let Some(index) = self.0.iter().position(|entry| entry.directory == directory) {
            let entry = self.0.remove(index).unwrap();
            if entry.workspace.is_some() || now().saturating_duration_since(entry.checked) < MISS_TTL {
                let workspace = entry.workspace.clone();
                self.0.push_back(entry);
                return Ok(workspace);
            }
        }
        let workspace = probe(directory.to_owned())?.map(Workspace::new);
        if self.0.len() == CACHE_SIZE { self.0.pop_front(); }
        self.0.push_back(CacheEntry { directory: directory.to_owned(), workspace: workspace.clone(), checked: now() });
        Ok(workspace)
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
            if *assignment == Assignment::Inherit {
                if let Some(rule) = self.workspaces.get(&workspace.id).filter(|rule| self.custom(&rule.group).is_some()) {
                    return &rule.group;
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
            Some((Some(workspace.root.clone()), Assignment::Inherit))
        } else {
            None
        }
    }

    pub(super) fn edit(&mut self, edit: TerminalGroupEdit, new_id: impl FnOnce() -> String,
        workspace: Option<&Workspace>, terminal_exists: bool,
    ) -> Option<Change> {
        let TerminalGroupEdit { op, id, name, color, directory, terminal, workspace: workspace_id } = edit;
        let name = match name {
            Some(name) => {
                let name = name.trim();
                if !(1..=40).contains(&name.chars().count()) || name.chars().any(char::is_control) { return None; }
                Some(name.to_owned())
            }
            None => None,
        };
        let group = match op {
            GroupOp::Create if id.is_none() && workspace_id.is_none() && self.custom.len() < MAX_GROUPS => {
                if terminal.is_some() && !terminal_exists { return None; }
                let id = new_id();
                self.custom.push(Custom { id: id.clone(), name: name?, color: color?, directory: directory.filter(|p| !p.is_empty()) });
                return Some(match terminal {
                    Some(terminal) => Change::Terminal(terminal, Assignment::Custom(id)),
                    None => Change::Saved,
                });
            }
            GroupOp::Unassign if id.is_none() && name.is_none() && color.is_none() && directory.is_none()
                && workspace_id.is_none() && terminal_exists => {
                return Some(Change::Terminal(terminal?, Assignment::Automatic));
            }
            _ => self.custom.iter_mut().find(|group| Some(&group.id) == id.as_ref())?,
        };
        match op {
            GroupOp::Update if terminal.is_none() && workspace_id.is_none() => {
                if let Some(name) = name { group.name = name; }
                if let Some(color) = color { group.color = color; }
                if let Some(path) = directory { group.directory = (!path.is_empty()).then_some(path); }
                Some(Change::Saved)
            }
            GroupOp::Delete if terminal.is_none() && workspace_id.is_none()
                && name.is_none() && color.is_none() && directory.is_none() => {
                let id = group.id.clone();
                self.custom.retain(|group| group.id != id);
                self.workspaces.retain(|_, rule| rule.group != id);
                Some(Change::Delete(id))
            }
            GroupOp::Assign if name.is_none() && color.is_none() && directory.is_none() => {
                match (terminal, workspace) {
                    (Some(terminal), None) if workspace_id.is_none() && terminal_exists => {
                        Some(Change::Terminal(terminal, Assignment::Custom(group.id.clone())))
                    }
                    (None, Some(workspace)) if workspace_id.as_deref() == Some(&workspace.id)
                        && (self.workspaces.len() < MAX_RULES || self.workspaces.contains_key(&workspace.id)) => {
                        self.workspaces.insert(workspace.id.clone(), Rule { root: workspace.root.clone(), group: group.id.clone() });
                        Some(Change::Saved)
                    }
                    _ => None,
                }
            }
            _ => None,
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn path(text: &str) -> PathBuf {
        #[cfg(windows)]
        return PathBuf::from(format!("C:{text}"));
        #[cfg(not(windows))]
        PathBuf::from(text)
    }

    fn edit(op: GroupOp) -> TerminalGroupEdit {
        TerminalGroupEdit { op, id: None, name: None, color: None, directory: None, terminal: None, workspace: None }
    }

    #[test]
    fn nearest_workspace_probe_caches_hits_and_misses() {
        let mut cache = WorkspaceCache::default();
        let git = path("/outer/worktree/.git");
        let probes = Cell::new(0);
        let clock = Cell::new(Instant::now());
        let now = || clock.get();
        let resolve = |cwd: PathBuf| {
            probes.set(probes.get() + 1);
            repository_root(&cwd, |candidate| Ok(candidate == git || candidate == path("/outer/.git")))
        };
        for _ in 0..3 {
            let found = cache.resolve(&path("/outer/worktree/sub"), now, resolve).unwrap().unwrap();
            assert_eq!(found.root, path("/outer/worktree"));
            assert!(cache.resolve(&path("/outside"), now, resolve).unwrap().is_none());
        }
        assert_eq!(probes.get(), 2);

        clock.set(now() + MISS_TTL);
        assert!(cache.resolve(&path("/outer/worktree/sub"), now, |_| panic!("expired hit")).unwrap().is_some());
        assert!(cache.resolve(&path("/outside"), now, |_| Err(io::ErrorKind::TimedOut.into())).is_err());
        assert!(cache.resolve(&path("/outside"), now, |cwd| Ok(Some(cwd))).unwrap().is_some());
        for i in 0..CACHE_SIZE { cache.resolve(&path(&format!("/outside/{i}")), now, resolve).unwrap(); }
        assert_eq!(cache.0.len(), CACHE_SIZE);
        cache.resolve(&path("/outside"), now, resolve).unwrap();
        assert_eq!(probes.get(), CACHE_SIZE + 3);
    }

    #[test]
    fn membership_order_naming_and_settings_round_trip() {
        let mut settings = GroupSettings::default();
        let a = Workspace::new(path("/work/a/app"));
        let b = Workspace::new(path("/work/b/app"));
        for (id, name) in [("first", "  Zeta  "), ("second", "Alpha")] {
            let create = TerminalGroupEdit { name: Some(name.into()), color: Some(GroupColor::Blue), ..edit(GroupOp::Create) };
            assert!(matches!(settings.edit(create, || id.into(), None, false), Some(Change::Saved)));
        }
        let rule = TerminalGroupEdit { id: Some("first".into()), workspace: Some(a.id.clone()), ..edit(GroupOp::Assign) };
        assert!(matches!(settings.edit(rule, || unreachable!(), Some(&a), false), Some(Change::Saved)));
        let decoded: GroupSettings = serde_json::from_slice(&serde_json::to_vec(&settings).unwrap()).unwrap();
        assert_eq!(decoded, settings);
        for (assignment, workspace, group) in [
            (Assignment::Custom("second".into()), Some(&a), "second"), (Assignment::Inherit, Some(&a), "first"),
            (Assignment::Automatic, Some(&a), a.id.as_str()),
            (Assignment::Inherit, Some(&b), b.id.as_str()), (Assignment::Inherit, None, OTHER),
        ] { assert_eq!(decoded.group(&assignment, workspace), group); }
        let definitions = decoded.definitions([&b, &a, &b].into_iter(), false);
        assert_eq!(definitions.iter().map(|group| group.name.as_str()).collect::<Vec<_>>(),
            ["Zeta", "Alpha", "app — work/a", "app — work/b", "Other"]);
        assert!(definitions.iter().all(|group| group.directory.is_none()));
        assert_eq!(decoded.start(&b.id, Some(&b)), Some((Some(b.root.clone()), Assignment::Inherit)));
        let delete = TerminalGroupEdit { id: Some("first".into()), ..edit(GroupOp::Delete) };
        assert!(matches!(settings.edit(delete, || unreachable!(), None, false), Some(Change::Delete(_))));
        assert_eq!(settings.group(&Assignment::Inherit, Some(&a)), a.id);
    }

    #[test]
    fn names_and_persistent_counts_are_bounded() {
        let mut settings = GroupSettings::default();
        for name in ["  ".to_owned(), "🐈".repeat(41), "line\nbreak".into()] {
            let create = TerminalGroupEdit { name: Some(name), color: Some(GroupColor::Amber), ..edit(GroupOp::Create) };
            assert!(settings.edit(create, || "bad".into(), None, false).is_none());
        }
        for i in 0..=MAX_GROUPS {
            let create = TerminalGroupEdit { name: Some("Build".into()), color: Some(GroupColor::Amber), ..edit(GroupOp::Create) };
            assert_eq!(settings.edit(create, || i.to_string(), None, false).is_some(), i < MAX_GROUPS);
        }
        for i in 0..=MAX_RULES {
            let workspace = Workspace::new(path(&format!("/workspace/{i}")));
            let rule = TerminalGroupEdit { id: Some("0".into()), workspace: Some(workspace.id.clone()), ..edit(GroupOp::Assign) };
            assert_eq!(settings.edit(rule, || unreachable!(), Some(&workspace), false).is_some(), i < MAX_RULES);
        }
    }
}
