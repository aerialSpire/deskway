//! One lazily populated native process sample per registry tick.

use std::collections::HashMap;
use std::io;

#[cfg(windows)]
use std::collections::HashSet;
#[cfg(windows)]
use crate::platform::windows::processes::{self, Process};

pub enum ProgramSource {
    Empty,
    #[cfg(windows)]
    Shell(u32),
    #[cfg(unix)]
    Foreground(libc::pid_t),
}

impl ProgramSource {
    /// A failed native query leaves the last sample in place.
    pub fn programs(self, sample: &mut ProgramSample) -> Option<Vec<String>> {
        match self {
            Self::Empty => Some(Vec::new()),
            #[cfg(windows)]
            Self::Shell(pid) => sample.descendants(pid),
            #[cfg(unix)]
            Self::Foreground(group) => sample.foreground(group),
        }
    }
}

#[derive(Default)]
pub struct ProgramSample {
    #[cfg(windows)]
    tree: Option<io::Result<ProcessTree>>,
    #[cfg(unix)]
    groups: Option<io::Result<HashMap<libc::pid_t, Vec<libc::pid_t>>>>,
}

#[cfg(windows)]
impl ProgramSample {
    pub(super) fn descendants(&mut self, shell: u32) -> Option<Vec<String>> {
        let tree = self.tree.get_or_insert_with(|| processes::snapshot().map(ProcessTree::new)).as_ref().ok()?;
        Some(tree.descendants(shell))
    }
}

#[cfg(windows)]
struct ProcessTree {
    present: HashSet<u32>,
    children: HashMap<u32, Vec<Process>>,
}

#[cfg(windows)]
impl ProcessTree {
    fn new(processes: Vec<Process>) -> Self {
        let mut tree = Self { present: HashSet::new(), children: HashMap::new() };
        for process in processes {
            tree.present.insert(process.pid);
            tree.children.entry(process.parent).or_default().push(process);
        }
        tree
    }

    fn descendants(&self, shell: u32) -> Vec<String> {
        if !self.present.contains(&shell) { return Vec::new(); }
        let mut names = Vec::new();
        let mut visited = HashSet::from([shell]);
        let mut parents = vec![shell];
        while let Some(parent) = parents.pop() {
            for child in self.children.get(&parent).into_iter().flatten() {
                if visited.insert(child.pid) {
                    names.push(child.name.clone());
                    parents.push(child.pid);
                }
            }
        }
        names
    }
}

#[cfg(unix)]
impl ProgramSample {
    pub(crate) fn foreground(&mut self, group: libc::pid_t) -> Option<Vec<String>> {
        let groups = self.groups.get_or_insert_with(unix_groups).as_ref().ok()?;
        Some(groups.get(&group).into_iter().flatten().filter_map(|&pid| program_name(pid)).collect())
    }
}

#[cfg(unix)]
fn unix_groups() -> io::Result<HashMap<libc::pid_t, Vec<libc::pid_t>>> {
    let mut groups: HashMap<_, Vec<_>> = HashMap::new();
    for pid in crate::platform::process_ids()? {
        let group = unsafe { libc::getpgid(pid) };
        if group > 0 { groups.entry(group).or_default().push(pid); }
    }
    Ok(groups)
}

#[cfg(target_os = "linux")]
fn program_name(pid: libc::pid_t) -> Option<String> {
    let name = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok();
    let name = name.as_deref().map(|name| name.trim_end_matches('\n'));
    // Linux limits comm to 15 bytes. Use the executable name when it may be truncated.
    if name.is_some_and(|name| name.len() < 15) { return name.map(str::to_owned); }
    std::fs::read_link(format!("/proc/{pid}/exe")).ok()
        .and_then(|path| path.file_name().map(|name| name.to_string_lossy().into_owned()))
        .or_else(|| name.map(str::to_owned))
}

#[cfg(target_os = "macos")]
fn program_name(pid: libc::pid_t) -> Option<String> {
    let mut name = [0u8; 1024];
    let length = unsafe { libc::proc_name(pid, name.as_mut_ptr().cast(), name.len() as u32) };
    if length <= 0 { return None; }
    let end = name.iter().position(|&byte| byte == 0).unwrap_or(name.len());
    Some(String::from_utf8_lossy(&name[..end]).into_owned())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn one_tree_supplies_each_shells_descendants_without_its_siblings() {
        let tree = ProcessTree::new([
            (1, 3, "shell.exe"), (2, 1, "wrapper.cmd"), (3, 2, "Codex.exe"),
            (4, 0, "other-shell.exe"), (5, 4, "claude.exe"), (7, 6, "orphan.exe"),
        ].into_iter().map(|(pid, parent, name)| Process { pid, parent, name: name.into() }).collect());
        assert_eq!(tree.descendants(1), ["wrapper.cmd", "Codex.exe"]);
        assert_eq!(tree.descendants(4), ["claude.exe"]);
        assert!(tree.descendants(6).is_empty());
    }
}

#[cfg(all(test, unix))]
#[test]
fn a_native_sample_finds_a_live_process_in_its_group() {
    let pid = unsafe { libc::getpid() };
    let group = unsafe { libc::getpgid(pid) };
    let name = program_name(pid).unwrap();
    assert!(ProgramSample::default().foreground(group).unwrap().contains(&name));
}
