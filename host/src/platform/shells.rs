//! Interactive shell choices and the last directory, owned by the user workspace.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use wire::types::ShellChoice;

use super::Pty;

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct PtyRequest {
    pub preferred: Option<String>,
    // OsString preserves native Windows path units on the worker link.
    pub start: Option<OsString>,
    pub rows: u16,
    pub cols: u16,
    // The receiving worker sets this from its workspace authorization.
    #[serde(skip)]
    pub unlocked: bool,
    pub token: crate::terminal_send::Token,
}

pub(crate) type OpenPty = Arc<dyn Fn(PtyRequest) -> io::Result<Box<dyn Pty>> + Send + Sync>;
pub(crate) type CheckDirectory = Arc<dyn Fn(PathBuf) -> io::Result<()> + Send + Sync>;
pub(crate) type ProbeWorkspace = Arc<dyn Fn(PathBuf) -> io::Result<Option<PathBuf>> + Send + Sync>;
pub(crate) type ReadShells = Arc<dyn Fn(Option<String>) -> io::Result<ShellSnapshot> + Send + Sync>;
pub(crate) type CheckShell = Arc<dyn Fn(String) -> io::Result<()> + Send + Sync>;
pub(crate) type BindPtys = Arc<dyn Fn(u64, bool) -> Option<BrowserPtys> + Send + Sync>;

#[derive(Clone)]
pub(crate) struct BrowserPtys {
    pub open: OpenPty,
    pub shells: ReadShells,
    pub check_shell: CheckShell,
    pub check_directory: CheckDirectory,
    pub workspace_root: ProbeWorkspace,
}

#[cfg(test)]
impl BrowserPtys {
    pub fn testing(open: impl Fn(u16, u16) -> io::Result<Box<dyn Pty>> + Send + Sync + 'static) -> Self {
        Self {
            open: Arc::new(move |PtyRequest { rows, cols, .. }| open(rows, cols)),
            shells: Arc::new(|_| Err(io::ErrorKind::Unsupported.into())),
            check_shell: Arc::new(|_| Err(io::ErrorKind::Unsupported.into())),
            check_directory: Arc::new(check_directory),
            workspace_root: Arc::new(workspace_root),
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct ShellSnapshot {
    pub shells: Vec<ShellChoice>,
    pub current: ShellChoice,
    pub directory: Option<String>,
}

#[derive(Clone)]
pub(super) struct ShellEntry {
    pub choice: ShellChoice,
    pub executable: PathBuf,
}

impl ShellEntry {
    pub fn new(id: &str, name: &str, executable: PathBuf) -> Self {
        Self { choice: ShellChoice { id: id.into(), name: name.into() }, executable }
    }
}

pub(super) struct Catalog(Vec<ShellEntry>);

impl Catalog {
    pub fn new(entries: impl IntoIterator<Item = ShellEntry>) -> io::Result<Self> {
        let entries: Vec<_> = entries.into_iter().take(16).collect();
        if entries.is_empty() { return Err(io::ErrorKind::NotFound.into()); }
        Ok(Self(entries))
    }

    pub fn effective(&self, preferred: Option<&str>) -> &ShellEntry {
        self.0.iter().find(|entry| Some(entry.choice.id.as_str()) == preferred).unwrap_or(&self.0[0])
    }

    pub fn check_shell(&self, id: &str) -> io::Result<()> {
        self.0.iter().any(|entry| entry.choice.id == id).then_some(()).ok_or(io::ErrorKind::InvalidInput.into())
    }

    pub fn settings(&self, preferred: Option<&str>, directories: &Directories) -> io::Result<ShellSnapshot> {
        Ok(ShellSnapshot {
            shells: self.0.iter().map(|entry| entry.choice.clone()).collect(),
            current: self.effective(preferred).choice.clone(),
            directory: Some(directories.start_directory(&home()?).to_string_lossy().into_owned()),
        })
    }

    pub fn launch<T>(&self, preferred: Option<&str>, start: Option<&Path>, directories: &Directories, allowed: impl Fn() -> bool,
        mut open: impl FnMut(&ShellEntry, &Path) -> io::Result<T>) -> io::Result<T> {
        let entry = self.effective(preferred);
        if let Some(directory) = start {
            check_directory(directory.to_owned())?;
            return open(entry, directory);
        }
        let home = home()?;
        let directory = directories.start_directory(&home);
        match open(entry, &directory) {
            Err(error) if directory != home && allowed() => {
                eprintln!("launch interactive shell in {}: {error}", directory.display());
                open(entry, &home)
            }
            result => result,
        }
    }
}

pub(super) fn check_directory(path: PathBuf) -> io::Result<()> {
    if !path.is_absolute() || !path.metadata()?.is_dir() { return Err(io::ErrorKind::InvalidInput.into()); }
    Ok(())
}

pub(super) fn workspace_root(path: PathBuf) -> io::Result<Option<PathBuf>> {
    crate::session::terminal::groups::repository_root(&path, |git| match git.metadata() {
        Ok(metadata) => Ok(metadata.is_dir() || metadata.is_file()),
        Err(error) if matches!(error.kind(), io::ErrorKind::NotFound | io::ErrorKind::NotADirectory) => Ok(false),
        Err(error) => Err(error),
    })
}

pub(super) fn home() -> io::Result<PathBuf> {
    std::env::home_dir().ok_or_else(|| io::ErrorKind::NotFound.into())
}

/// A launch counts until the first accepted input or a valid report for this PTY.
#[derive(Default)]
struct LiveDirectory {
    directory: Option<PathBuf>,
    seeded: bool,
}

#[derive(Default)]
struct CwdTracker {
    next: u64,
    current: u64,
    last: Option<PathBuf>,
    live: HashMap<u64, LiveDirectory>,
}

impl CwdTracker {
    fn opened(&mut self, directory: PathBuf) -> u64 {
        self.next += 1;
        self.current = self.next;
        self.last = Some(directory.clone());
        self.live.insert(self.current, LiveDirectory { directory: Some(directory), seeded: true });
        self.current
    }

    fn used(&mut self, token: u64) {
        if let Some(live) = self.live.get_mut(&token) {
            if live.seeded { live.directory = None; }
            live.seeded = false;
            self.current = token;
            self.last.clone_from(&live.directory);
        }
    }

    fn reported(&mut self, token: u64, directory: PathBuf) {
        if let Some(live) = self.live.get_mut(&token) {
            live.seeded = false;
            live.directory = Some(directory);
            if self.current == token { self.last.clone_from(&live.directory); }
        }
    }

    fn exited(&mut self, token: u64) {
        self.live.remove(&token);
    }
}

#[derive(Serialize, Deserialize)]
struct SavedDirectory {
    cwd: Option<String>,
}

const SAVE_DELAY: Duration = Duration::from_millis(500);
#[cfg(unix)]
const QUIET_DELAY: Duration = Duration::from_millis(150);

#[cfg(unix)]
type Sample = Arc<dyn Fn() -> Option<PathBuf> + Send + Sync>;

#[derive(Default)]
struct State {
    tracker: CwdTracker,
    save: Option<Instant>,
    stopped: bool,
    #[cfg(unix)]
    samplers: HashMap<u64, Sample>,
    #[cfg(unix)]
    quiet: Option<Instant>,
}

pub(super) struct Directories {
    state: Arc<(Mutex<State>, Condvar)>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl Directories {
    pub fn new(profile: Option<PathBuf>) -> Arc<Self> {
        let path = profile.map(|profile| profile.join("interactive-cwd.json"));
        let last = path.as_ref().and_then(|path| {
            let saved: SavedDirectory = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
            let cwd = saved.cwd?;
            #[cfg(windows)]
            if !crate::session::terminal::osc::drive_directory(&cwd) { return None; }
            let cwd = PathBuf::from(cwd);
            cwd.is_absolute().then_some(cwd)
        });
        let state = Arc::new((Mutex::new(State { tracker: CwdTracker { last, ..CwdTracker::default() }, ..State::default() }), Condvar::new()));
        let shared = state.clone();
        let worker = std::thread::Builder::new().name("terminal-directory".into()).spawn(move || run(&shared, path))
            .inspect_err(|error| eprintln!("interactive-cwd.json: {error}")).ok();
        Arc::new(Self { state, worker })
    }

    fn update<T>(&self, change: impl FnOnce(&mut State) -> T) -> T {
        let (lock, wake) = &*self.state;
        let mut state = lock.lock().unwrap();
        let before = state.tracker.last.clone();
        let result = change(&mut state);
        state.changed(before);
        wake.notify_one();
        result
    }

    pub fn start_directory(&self, home: &Path) -> PathBuf {
        let candidate = self.update(|state| {
            #[cfg(unix)]
            state.sample();
            state.tracker.last.clone()
        });
        candidate.filter(|path| path.is_dir()).unwrap_or_else(|| home.to_path_buf())
    }

    pub fn opened(self: &Arc<Self>, directory: PathBuf, #[cfg(unix)] sample: Sample) -> DirectoryUse {
        let token = self.update(|state| {
            let token = state.tracker.opened(directory);
            #[cfg(unix)]
            {
                state.samplers.insert(token, sample);
                state.quiet = None;
            }
            token
        });
        DirectoryUse { directories: self.clone(), token }
    }
}

impl Drop for Directories {
    fn drop(&mut self) {
        self.update(|state| state.stopped = true);
        if let Some(worker) = self.worker.take() { let _ = worker.join(); }
    }
}

pub struct DirectoryUse {
    directories: Arc<Directories>,
    token: u64,
}

impl DirectoryUse {
    #[cfg(windows)]
    pub fn current_directory(&self) -> Option<PathBuf> { None }

    #[cfg(unix)]
    pub fn current_directory(&self) -> Option<PathBuf> {
        let sample = self.directories.state.0.lock().unwrap().samplers.get(&self.token).cloned()?;
        sample()
    }

    pub fn used(&self) {
        self.directories.update(|state| {
            state.tracker.used(self.token);
            #[cfg(unix)]
            { state.quiet = Some(Instant::now() + QUIET_DELAY); }
        });
    }

    #[cfg(windows)]
    pub fn reported(&self, directory: PathBuf) {
        self.directories.update(|state| state.tracker.reported(self.token, directory));
    }

    #[cfg(unix)]
    pub fn output(&self) {
        let (lock, wake) = &*self.directories.state;
        let mut state = lock.lock().unwrap();
        if state.tracker.current == self.token && state.quiet.is_some() {
            state.quiet = Some(Instant::now() + QUIET_DELAY);
            wake.notify_one();
        }
    }
}

impl Drop for DirectoryUse {
    fn drop(&mut self) {
        self.directories.update(|state| {
            state.tracker.exited(self.token);
            #[cfg(unix)]
            {
                state.samplers.remove(&self.token);
                if state.tracker.current == self.token { state.quiet = None; }
            }
        });
    }
}

impl State {
    fn changed(&mut self, before: Option<PathBuf>) {
        if self.tracker.last != before { self.save = Some(Instant::now() + SAVE_DELAY); }
    }

    #[cfg(unix)]
    fn sample(&mut self) {
        let token = self.tracker.current;
        if let Some(path) = self.samplers.get(&token).and_then(|sample| sample()) {
            self.tracker.reported(token, path);
        }
    }
}

fn run(shared: &(Mutex<State>, Condvar), path: Option<PathBuf>) {
    let (lock, wake) = shared;
    let mut state = lock.lock().unwrap();
    loop {
        let now = Instant::now();
        #[cfg(unix)]
        if state.quiet.is_some_and(|deadline| deadline <= now) {
            let before = state.tracker.last.clone();
            state.quiet = None;
            state.sample();
            state.changed(before);
        }
        if state.save.is_some_and(|deadline| state.stopped || deadline <= now) {
            let cwd = match &state.tracker.last {
                Some(cwd) => cwd.to_str().map(|cwd| Some(cwd.to_owned())),
                None => Some(None),
            };
            state.save = None;
            drop(state);
            if let (Some(path), Some(cwd)) = (&path, cwd) {
                if let Err(error) = save(path, cwd) { eprintln!("interactive-cwd.json: {error}"); }
            }
            state = lock.lock().unwrap();
            continue;
        }
        if state.stopped { break; }
        let deadline = state.save;
        #[cfg(unix)]
        let deadline = deadline.into_iter().chain(state.quiet).min();
        state = match deadline {
            Some(deadline) => wake.wait_timeout(state, deadline.saturating_duration_since(Instant::now())).unwrap().0,
            None => wake.wait(state).unwrap(),
        };
    }
}

fn save(path: &Path, cwd: Option<String>) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent)?; }
    crate::config::write_private(path, &serde_json::to_vec(&SavedDirectory { cwd })?)
}

#[cfg(unix)]
pub(super) fn unix_catalog(
    listed: &[u8], candidate: Option<&str>, fallback: &str,
    executable: impl Fn(&Path) -> bool, canonical: impl Fn(&Path) -> Option<PathBuf>,
) -> io::Result<Catalog> {
    let default = candidate.filter(|path| Path::new(path).is_absolute() && executable(Path::new(path))).unwrap_or(fallback);
    let mut seen = std::collections::HashSet::new();
    let entries = std::iter::once(default).chain(listed.split(|&b| b == b'\n').filter_map(|line| {
        std::str::from_utf8(line).ok().map(str::trim).filter(|line| !line.starts_with('#'))
    })).enumerate().filter_map(|(index, path)| {
        let executable_path = Path::new(path);
        let name = executable_path.file_name()?.to_str()?;
        if !executable_path.is_absolute() { return None; }
        let real = canonical(executable_path);
        if index != 0 && (!executable(executable_path) || matches!(name, "nologin" | "false")
            || real.as_ref().and_then(|path| path.file_name()).is_some_and(|name| name == "nologin" || name == "false"))
        {
            return None;
        }
        seen.insert(real.unwrap_or_else(|| executable_path.to_path_buf()))
            .then(|| ShellEntry::new(path, name, executable_path.to_path_buf()))
    });
    Catalog::new(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_latest_open_or_accepted_input_owns_the_last_directory() {
        let mut tracker = CwdTracker::default();
        let mut ids = Vec::new();
        for (event, id, path, last) in [
            ("open", 0, "launch", Some("launch")),
            ("open", 1, "launch", Some("launch")),
            ("report", 0, "first", Some("launch")),
            ("use", 0, "", Some("first")),
            ("report", 1, "second", Some("first")),
            ("use", 1, "", Some("second")),
            ("exit", 1, "", Some("second")),
            ("report", 0, "other", Some("second")),
            ("open", 2, "second", Some("second")),
            ("use", 2, "", None),
            ("report", 2, "third", Some("third")),
        ] {
            match event {
                "open" => ids.push(tracker.opened(path.into())),
                "report" => tracker.reported(ids[id], path.into()),
                "use" => tracker.used(ids[id]),
                "exit" => tracker.exited(ids[id]),
                _ => unreachable!(),
            }
            assert_eq!(tracker.last.as_deref(), last.map(Path::new), "{event} {id}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn unix_shells_keep_the_default_invocation_and_deduplicate_the_rest() {
        let listed = b" # comment\n/bin/bash\n/bin/sh\n/bin/no-exec\n/bin/false\n/bin/nologin\n/bin/alias-false\n/bin/zsh\n/bin/\xff\nrelative\n";
        let executable = |path: &Path| path != Path::new("/bin/no-exec") && path != Path::new("/bin/missing");
        let canonical = |path: &Path| Some(match path.to_str().unwrap() {
            "/bin/bash" | "/bin/my-shell" => "/usr/bin/bash",
            "/bin/alias-false" => "/bin/false",
            path => path,
        }.into());
        for (candidate, expected) in [
            (Some("/bin/my-shell"), vec!["/bin/my-shell", "/bin/sh", "/bin/zsh"]),
            (Some("/bin/zsh"), vec!["/bin/zsh", "/bin/bash", "/bin/sh"]),
            (Some("/bin/no-exec"), vec!["/bin/sh", "/bin/bash", "/bin/zsh"]),
            (Some("/bin/missing"), vec!["/bin/sh", "/bin/bash", "/bin/zsh"]),
            (Some("relative"), vec!["/bin/sh", "/bin/bash", "/bin/zsh"]),
            (None, vec!["/bin/sh", "/bin/bash", "/bin/zsh"]),
        ] {
            let catalog = unix_catalog(listed, candidate, "/bin/sh", executable, canonical).unwrap();
            assert_eq!(catalog.0.iter().map(|shell| shell.choice.id.as_str()).collect::<Vec<_>>(), expected);
            assert_eq!(catalog.effective(Some("missing")).executable, Path::new(expected[0]));
            assert_eq!(catalog.effective(Some(expected[1])).choice.name, Path::new(expected[1]).file_name().unwrap().to_str().unwrap());
        }
        let many = (0..20).map(|i| format!("/bin/shell-{i}")).collect::<Vec<_>>().join("\n");
        let catalog = unix_catalog(many.as_bytes(), Some("/bin/my-shell"), "/bin/sh", executable, canonical).unwrap();
        assert_eq!(catalog.0.len(), 16);
        assert_eq!(catalog.effective(None).executable, Path::new("/bin/my-shell"));
    }
}
