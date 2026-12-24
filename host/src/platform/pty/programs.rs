//! One lazily populated native process sample per registry tick.

use std::collections::HashMap;
use std::io;

#[cfg(windows)]
use crate::platform::windows::processes;

pub enum ProgramSource {
    Empty,
    #[cfg(windows)]
    Windows(Box<dyn FnOnce() -> io::Result<Vec<u32>> + Send>),
    #[cfg(unix)]
    Foreground(libc::pid_t),
}

impl ProgramSource {
    /// A failed native query leaves the last sample in place.
    pub fn programs(self, sample: &mut ProgramSample) -> Option<Vec<String>> {
        match self {
            Self::Empty => Some(Vec::new()),
            #[cfg(windows)]
            Self::Windows(query) => sample.process_names(query().ok()?),
            #[cfg(unix)]
            Self::Foreground(group) => sample.foreground(group),
        }
    }

    #[cfg(windows)]
    pub(crate) fn process_ids(self) -> io::Result<Vec<u32>> {
        match self {
            Self::Empty => Ok(Vec::new()),
            Self::Windows(query) => query(),
        }
    }
}

#[derive(Default)]
pub struct ProgramSample {
    #[cfg(windows)]
    processes: Option<io::Result<HashMap<u32, String>>>,
    #[cfg(unix)]
    groups: Option<io::Result<HashMap<libc::pid_t, Vec<libc::pid_t>>>>,
}

#[cfg(windows)]
impl ProgramSample {
    fn process_names(&mut self, pids: Vec<u32>) -> Option<Vec<String>> {
        if pids.is_empty() { return Some(Vec::new()); }
        let processes = self.processes.get_or_insert_with(|| processes::snapshot().map(|entries| {
            entries.into_iter().map(|process| (process.pid, process.name)).collect()
        })).as_ref().ok()?;
        Some(pids.into_iter().filter_map(|pid| processes.get(&pid).cloned()).collect())
    }
}

#[cfg(unix)]
impl ProgramSample {
    pub(crate) fn foreground(&mut self, group: libc::pid_t) -> Option<Vec<String>> {
        let groups = self.groups.get_or_insert_with(unix_groups).as_ref().ok()?;
        Some(groups.get(&group).into_iter().flatten().filter_map(|&pid| {
            program_name(pid).map(|name| program_identity(name, || executable_path(pid)))
        }).collect())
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

// Version-named executables need their installation directory for rule matching.
// Never resolve ordinary names or trust a path from a different process sample.
#[cfg(any(unix, test))]
fn program_identity(name: String, path: impl FnOnce() -> Option<std::path::PathBuf>) -> String {
    // A process can set its own short name. Only resolved executable paths carry directories.
    if let Some((_, file)) = name.rsplit_once('/') { return file.to_owned(); }
    if name.as_bytes().first().is_some_and(u8::is_ascii_digit) && name.contains('.') {
        if let Some(path) = path().filter(|p| p.file_name() == Some(name.as_ref())) {
            return path.to_string_lossy().into_owned();
        }
    }
    name
}

#[cfg(target_os = "macos")]
fn executable_path(pid: libc::pid_t) -> Option<std::path::PathBuf> {
    use std::os::unix::ffi::OsStrExt;
    let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let len = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    (len > 0).then(|| std::ffi::OsStr::from_bytes(&path[..len as usize]).into())
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn executable_path(pid: libc::pid_t) -> Option<std::path::PathBuf> {
    std::fs::read_link(format!("/proc/{pid}/exe")).ok()
}

#[test]
fn only_matching_versioned_executables_include_a_path() {
    let identify = |path: &str| program_identity("2.1.326".into(), || Some(path.into()));
    assert_eq!(identify("/versions/2.1.326"), "/versions/2.1.326");
    assert_eq!(identify("/versions/2.1.325"), "2.1.326");
    assert_eq!(program_identity("2.1.326".into(), || None), "2.1.326");
    assert_eq!(program_identity("bin/versions/2.1".into(), || unreachable!()), "2.1");
    assert_eq!(program_identity("zsh".into(), || unreachable!()), "zsh");
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn program_name(pid: libc::pid_t) -> Option<String> {
    let name = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok();
    let name = name.as_deref().map(|name| name.trim_end_matches('\n'));
    // Linux limits comm to 15 bytes. Use the executable name when it may be truncated.
    if name.is_some_and(|name| name.len() < 15) { return name.map(str::to_owned); }
    executable_path(pid)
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

#[cfg(all(test, unix))]
#[test]
fn a_native_sample_finds_a_live_process_in_its_group() {
    let pid = unsafe { libc::getpid() };
    let group = unsafe { libc::getpgid(pid) };
    let name = program_name(pid).unwrap();
    assert!(ProgramSample::default().foreground(group).unwrap().contains(&name));
}
