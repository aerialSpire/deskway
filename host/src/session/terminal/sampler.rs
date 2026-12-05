//! Samples PTY metadata without holding up output draining.

use std::collections::{BTreeMap, VecDeque};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{mpsc::Receiver, Arc};
use std::time::{Duration, Instant};

use crate::platform::pty::{ProgramSample, ProgramSource};
use crate::platform::shells::DirectoryUse;
use super::{Shared, TerminalSample};
use super::super::groups::Workspace;

const INTERVAL: Duration = Duration::from_secs(1);
const CACHE_SIZE: usize = 128;
const CACHE_TTL: Duration = Duration::from_secs(30);

pub(super) struct Target {
    pub terminal: TerminalSample,
    pub programs: Option<ProgramSource>,
    pub directory: Option<Arc<DirectoryUse>>,
    pub group_cwd: Option<String>,
}

pub(super) struct Sample {
    pub terminal: TerminalSample,
    pub programs: Option<Vec<String>>,
    pub cwd: Option<String>,
    pub workspace: Option<io::Result<Option<Workspace>>>,
}

pub(super) fn run(registry: &Shared, ready: Receiver<()>) {
    let mut cache = WorkspaceCache::default();
    let mut cache_user = None;
    let mut sample_at = Instant::now();
    loop {
        let now = Instant::now();
        let Some((revision, user, unlocked, targets)) = registry.sample_targets(now) else { return };
        let idle = targets.is_empty();
        if now >= sample_at && !idle {
            if cache_user != user {
                cache = WorkspaceCache::default();
                cache_user = user;
            }
            let mut sample = ProgramSample::default();
            let mut probes = BTreeMap::new();
            let mut ptys = None;
            let results = targets.into_iter().map(|target| {
                let programs = target.programs.and_then(|source| source.programs(&mut sample));
                let cwd = target.directory.and_then(|directory| directory.current_directory())
                    .map(|cwd| cwd.to_string_lossy().into_owned());
                let group_cwd = cwd.as_ref().or(target.terminal.cwd.as_ref());
                let workspace = if group_cwd != target.group_cwd.as_ref() {
                    ptys.get_or_insert_with(|| user.filter(|&user| registry.live_refusal(user, unlocked).is_none())
                        .and_then(|user| (registry.ptys)(user, unlocked))).as_ref().map(|ptys| {
                        let Some(cwd) = group_cwd else { return Ok(None) };
                        let directory: PathBuf = Path::new(cwd).components().collect();
                        probes.entry(directory.clone()).or_insert_with(|| {
                            cache.resolve(&directory, Instant::now, |path| (ptys.workspace_root)(path))
                                .map_err(|error| error.kind())
                        }).clone().map_err(io::Error::from)
                    })
                } else {
                    None
                };
                Sample { terminal: target.terminal, programs, cwd, workspace }
            }).collect();
            registry.apply_samples(revision, results);
            sample_at = Instant::now() + INTERVAL;
        }
        let delay = if idle { INTERVAL } else { sample_at.saturating_duration_since(Instant::now()) };
        let _ = ready.recv_timeout(delay);
    }
}

struct CacheEntry {
    directory: PathBuf,
    workspace: Option<Workspace>,
    checked: Instant,
}

#[derive(Default)]
struct WorkspaceCache(VecDeque<CacheEntry>);

impl WorkspaceCache {
    fn resolve(&mut self, directory: &Path, now: impl Fn() -> Instant,
        probe: impl FnOnce(PathBuf) -> io::Result<Option<PathBuf>>,
    ) -> io::Result<Option<Workspace>> {
        if !directory.is_absolute() { return Ok(None); }
        if let Some(index) = self.0.iter().position(|entry| entry.directory == directory) {
            let entry = self.0.remove(index).unwrap();
            if now().saturating_duration_since(entry.checked) < CACHE_TTL {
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

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::super::groups::repository_root;
    use std::cell::Cell;

    fn path(text: &str) -> PathBuf {
        #[cfg(windows)]
        return PathBuf::from(format!("C:{text}"));
        #[cfg(not(windows))]
        PathBuf::from(text)
    }

    #[test]
    fn nearest_workspace_probe_caches_hits_and_misses() {
        let mut cache = WorkspaceCache::default();
        let git = path("/outer/worktree/.git");
        let worktree_exists = Cell::new(true);
        let probes = Cell::new(0);
        let clock = Cell::new(Instant::now());
        let now = || clock.get();
        let resolve = |cwd: PathBuf| {
            probes.set(probes.get() + 1);
            repository_root(&cwd, |candidate| Ok((worktree_exists.get() && candidate == git) || candidate == path("/outer/.git")))
        };
        for _ in 0..3 {
            let found = cache.resolve(&path("/outer/worktree/sub"), now, resolve).unwrap().unwrap();
            assert_eq!(found.root, path("/outer/worktree"));
            assert!(cache.resolve(&path("/outside"), now, resolve).unwrap().is_none());
        }
        assert_eq!(probes.get(), 2);

        worktree_exists.set(false);
        clock.set(now() + CACHE_TTL);
        let found = cache.resolve(&path("/outer/worktree/sub"), now, resolve).unwrap().unwrap();
        assert_eq!(found.root, path("/outer"));
        assert!(cache.resolve(&path("/outside"), now, |_| Err(io::ErrorKind::TimedOut.into())).is_err());
        assert!(cache.resolve(&path("/outside"), now, |cwd| Ok(Some(cwd))).unwrap().is_some());
        for i in 0..CACHE_SIZE { cache.resolve(&path(&format!("/outside/{i}")), now, resolve).unwrap(); }
        assert_eq!(cache.0.len(), CACHE_SIZE);
        cache.resolve(&path("/outside"), now, resolve).unwrap();
        assert_eq!(probes.get(), CACHE_SIZE + 4);
    }

}
