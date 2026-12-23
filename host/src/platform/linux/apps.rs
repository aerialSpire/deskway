//! App and window operations on the virtual desktop, for AI clients (`workspace::apps`).

use std::path::Path;

use super::desktop::entries;
use super::desktop::windows::{Managed, Windows};
use super::desktop::x11::Display;
use super::desktop::{processes, supervise};
use crate::workspace::apps::{App, OpenError, Place, Window, WindowAction};

/// Does `f` with the desktop's windows; `None` when no desktop runs or it ended meanwhile.
fn with<T>(f: impl FnOnce(&Windows) -> anyhow::Result<T>) -> Option<T> {
    let display = Display::current().ok()?;
    f(&Windows::new(&display).ok()?).ok()
}

fn listed() -> Vec<Managed> {
    with(|w| w.list()).unwrap_or_default()
}

/// A process's program, by file name.
fn program(pid: u32) -> String {
    let exe = std::fs::read_link(format!("/proc/{pid}/exe")).unwrap_or_default();
    let name = exe.file_name().unwrap_or_default().to_string_lossy();
    // The kernel's mark on a program whose file an update replaced.
    name.strip_suffix(" (deleted)").unwrap_or(&name).to_string()
}

pub fn windows() -> Vec<Window> {
    listed()
        .into_iter()
        .map(|w| Window {
            id: w.id.into(), title: w.title, app: program(w.pid), pid: w.pid,
            x: w.frame.x, y: w.frame.y, w: w.frame.w, h: w.frame.h,
            minimized: w.minimized, maximized: w.maximized, focused: w.focused,
        })
        .collect()
}

pub fn act(id: u64, action: WindowAction, place: Option<Place>) -> Result<(), String> {
    with(|windows| {
        let window = windows.list()?.into_iter().find(|w| u64::from(w.id) == id);
        Ok(window.map(|w| windows.act(&w, action, place)))
    }).flatten().unwrap_or_else(|| Err("the window has closed".into()))
}

pub fn apps() -> Vec<App> {
    entries::installed().into_iter().map(|e| App { name: e.name, path: e.path.to_string_lossy().into_owned() }).collect()
}

/// Opens an app (its `.desktop` file, or any of its names), a file or folder, or an
/// address, on the desktop running now.
pub fn open(target: &str, args: &[String]) -> Result<Option<u32>, OpenError> {
    let env = supervise::env().ok_or_else(|| OpenError::Failed("the virtual desktop is not running".into()))?;
    let command = match entries::installed().iter().find(|e| e.path == Path::new(target) || e.named(target)) {
        Some(entry) => entry.command(args),
        // With the app the person's settings name for its kind.
        None if Path::new(target).is_absolute() && Path::new(target).exists() || target.contains("://") => vec!["xdg-open".into(), target.into()],
        None => return Err(OpenError::NotFound),
    };
    let mut c = env.command(&command[0]);
    c.args(&command[1..]);
    processes::launch(c).map(Some).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => OpenError::Failed(format!("{} is not installed", command[0])),
        _ => OpenError::Failed(e.to_string()),
    })
}

/// The desktop's programs called `name`: those with a window there.
pub fn pids_named(name: &str) -> Vec<u32> {
    let mut pids: Vec<u32> = listed().into_iter().map(|w| w.pid).filter(|&pid| pid != 0 && program(pid).eq_ignore_ascii_case(name)).collect();
    pids.sort_unstable();
    pids.dedup();
    pids
}

/// Closes the windows of the programs `pids`, as the person would, or ends them outright. How
/// many programs were asked.
pub fn quit(pids: &[u32], force: bool) -> usize {
    if force {
        return pids.iter().filter(|&&pid| unsafe { libc::kill(pid as libc::pid_t, libc::SIGKILL) } == 0).count();
    }
    with(|windows| {
        let mut asked: Vec<u32> = Vec::new();
        for w in windows.list()?.into_iter().filter(|w| pids.contains(&w.pid)) {
            windows.close(w.id)?;
            asked.push(w.pid);
        }
        asked.sort_unstable();
        asked.dedup();
        Ok(asked.len())
    }).unwrap_or(0)
}

pub fn alive(pid: u32) -> bool {
    // An ended program stays until it is reaped: it is not running.
    std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| stat.rsplit(") ").next().is_some_and(|rest| !rest.starts_with(['Z', 'X'])))
}
