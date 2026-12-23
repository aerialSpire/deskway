//! The desktop's folder as the running host and the `desktop` command share it, as the other
//! commands share the config: the command saves the settings (`settings.json`) or a request
//! (`request`) and asks the host to reload (SIGHUP); the host records its status
//! (`state.json`) whenever it changes.

use std::fs::File;
use std::io::{Read, Seek};
use std::os::unix::fs::DirBuilderExt;
use std::path::Path;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use super::setup;
use super::supervise::{codec_dir, Config, Status};
use crate::platform::linux::openh264;

const SETTINGS: &str = "settings.json";
const STATE: &str = "state.json";
const REQUEST: &str = "request";
const LOG: &str = "desktop.log";

/// The status as the host last recorded it; `serial` grows with every change.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct State {
    pub serial: u64,
    pub status: Status,
}

/// What the `desktop` command asks the running host to do.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Request {
    Start,
    Stop,
    Restart,
}

impl Request {
    fn word(self) -> &'static str {
        match self {
            Request::Start => "start",
            Request::Stop => "stop",
            Request::Restart => "restart",
        }
    }

    fn parse(word: &str) -> Option<Request> {
        [Request::Start, Request::Stop, Request::Restart].into_iter().find(|r| r.word() == word.trim())
    }
}

/// The desktop's folder: `desktop` in the host's state directory.
pub fn dir() -> Result<std::path::PathBuf> {
    Ok(crate::config::dir()?.join("desktop"))
}

/// The desktop's folder, the host user's alone: its key, settings, state, log and Cisco's
/// library.
pub fn private_dir(dir: &Path) -> Result<()> {
    std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir).with_context(|| format!("create {}", dir.display()))?;
    std::fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}

/// Replaces `name` in `dir` at once: a reader never sees half a file.
fn write(dir: &Path, name: &str, bytes: &[u8]) -> Result<()> {
    private_dir(dir)?;
    let partial = dir.join(format!("{name}.partial"));
    std::fs::write(&partial, bytes)?;
    std::fs::rename(&partial, dir.join(name))?;
    Ok(())
}

/// The saved settings; the defaults when there are none or they cannot be read.
pub fn load_config(dir: &Path) -> Config {
    std::fs::read(dir.join(SETTINGS)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save_config(dir: &Path, config: &Config) -> Result<()> {
    write(dir, SETTINGS, &serde_json::to_vec_pretty(config)?)
}

pub fn write_state(dir: &Path, state: &State) -> Result<()> {
    write(dir, STATE, &serde_json::to_vec(state)?)
}

pub fn read_state(dir: &Path) -> Option<State> {
    serde_json::from_slice(&std::fs::read(dir.join(STATE)).ok()?).ok()
}

pub fn save_request(dir: &Path, request: Request) -> Result<()> {
    write(dir, REQUEST, request.word().as_bytes())
}

/// The request saved, taken once.
pub fn take_request(dir: &Path) -> Option<Request> {
    let path = dir.join(REQUEST);
    let word = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    Request::parse(&word)
}

/// What `diagnose` reports.
#[derive(Clone, Debug)]
pub struct Diagnosis {
    /// `None`: no host has recorded one.
    pub status: Option<Status>,
    /// Packages the desktop cannot start without.
    pub missing: Vec<&'static str>,
    /// Chinese input is installed and starts with the desktop.
    pub input_method: bool,
    /// Cisco's H.264 encoder is downloaded and checked.
    pub codec: bool,
    /// The end of the desktop's log (its programs' output).
    pub log: String,
}

/// The desktop as this computer has it, with `status` as the host knows it.
pub fn diagnose(dir: &Path, status: Option<Status>) -> Diagnosis {
    Diagnosis {
        status,
        missing: setup::missing(|p| setup::find(p).is_some()),
        input_method: setup::find(setup::INPUT_METHOD.0).is_some(),
        codec: openh264::is_installed(&codec_dir(dir)),
        log: log_tail(&dir.join(LOG), 4096),
    }
}

/// The last `max` bytes of the log, from a line start.
fn log_tail(path: &Path, max: u64) -> String {
    let Ok(mut file) = File::open(path) else { return String::new() };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut buf = Vec::new();
    if file.seek(std::io::SeekFrom::Start(len.saturating_sub(max))).is_err() || file.read_to_end(&mut buf).is_err() {
        return String::new();
    }
    let text = String::from_utf8_lossy(&buf);
    let start = if len > max { text.find('\n').map_or(0, |i| i + 1) } else { 0 };
    text[start..].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("deskway-control-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn settings_state_and_requests_go_through_the_folder() {
        let d = dir("files");
        assert_eq!(load_config(&d), Config::default(), "nothing saved yet");
        let config = Config { size: (1280, 800), adaptive: true };
        save_config(&d, &config).unwrap();
        assert_eq!(load_config(&d), config);
        let state = State { serial: 3, status: Status::Running { display: 7, size: (1280, 800) } };
        write_state(&d, &state).unwrap();
        assert_eq!(read_state(&d), Some(state));
        assert_eq!(take_request(&d), None);
        save_request(&d, Request::Restart).unwrap();
        assert_eq!(take_request(&d), Some(Request::Restart));
        assert_eq!(take_request(&d), None, "taken once");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&d).unwrap().permissions().mode() & 0o777, 0o700);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn the_state_file_names_each_status() {
        let json = |s: Status| serde_json::to_string(&s).unwrap();
        assert_eq!(json(Status::Stopped), r#"{"state":"stopped"}"#);
        assert_eq!(json(Status::NeedsSetup { missing: vec!["xvfb".into()], codec: None }), r#"{"state":"needs_setup","missing":["xvfb"],"codec":null}"#);
    }

    #[test]
    fn the_log_tail_starts_at_a_line() {
        let d = dir("log");
        std::fs::create_dir_all(&d).unwrap();
        let path = d.join(LOG);
        std::fs::write(&path, "first line\nsecond line\nthird\n").unwrap();
        assert_eq!(log_tail(&path, 15), "third\n");
        assert_eq!(log_tail(&path, 100), "first line\nsecond line\nthird\n");
        std::fs::remove_dir_all(&d).unwrap();
        assert_eq!(log_tail(&path, 100), "");
    }
}
