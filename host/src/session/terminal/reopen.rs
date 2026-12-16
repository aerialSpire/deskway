//! Reopen terminals after a restart (the host panel's switch, off by default): while it is on, the
//! folder, shell, group and name of every terminal are kept in a file beside the config. When the
//! person's workspace is next ready with no terminals running (the computer or the host restarted),
//! a new shell opens for each in its folder, or where new terminals start if it is gone. Nothing they
//! ran comes back and no command is run: the shells only start where the old ones were.
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::groups::Assignment;

const FILE: &str = "terminals-reopen.json";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct Entry {
    pub dir: PathBuf,
    /// The shell's identifier (`ShellChoice::id`); the default shell when it is gone.
    pub shell: Option<String>,
    pub assignment: Assignment,
    pub name: Option<String>,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct Snapshot {
    /// The person whose shells these were: another person's workspace reopens none of them.
    pub user: u64,
    pub terminals: Vec<Entry>,
}

/// Who a workspace user is across restarts. A uid on macOS and Linux. On Windows the workspace user
/// is the logon of the computer's own console user (`platform/windows/workspace.rs`), new at every
/// sign-in, and nobody else's workspace is ever ready, so the snapshot names that one person.
pub(super) fn person(user: u64) -> u64 {
    if cfg!(windows) { 0 } else { user }
}

pub(super) fn save(dir: &Path, snapshot: &Snapshot) -> anyhow::Result<()> {
    crate::config::write_private(&dir.join(FILE), &serde_json::to_vec(snapshot)?)
}

pub(super) fn load(dir: &Path) -> Option<Snapshot> {
    let bytes = std::fs::read(dir.join(FILE)).ok()?;
    serde_json::from_slice(&bytes).inspect_err(|error| eprintln!("read terminals to reopen: {error}")).ok()
}

pub(super) fn forget(dir: &Path) {
    match std::fs::remove_file(dir.join(FILE)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => eprintln!("forget terminals to reopen: {error}"),
        _ => {}
    }
}

/// The first line of a reopened terminal, before anything the new shell writes.
pub(super) fn separator() -> String {
    format!("\x1b[90m── {} ──\x1b[39m\r\n", crate::i18n::t("terminal.reopened"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_snapshot_survives_a_round_trip_and_forgetting_removes_it() {
        let dir = std::env::temp_dir().join(format!("deskway-reopen-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let snapshot = Snapshot { user: 7, terminals: vec![
            Entry { dir: "/srv/app".into(), shell: Some("bash".into()), assignment: Assignment::Inherit, name: Some("Logs".into()) },
            Entry { dir: "/home/me".into(), shell: None, assignment: Assignment::Inherit, name: None },
        ] };
        save(&dir, &snapshot).unwrap();
        assert_eq!(load(&dir), Some(snapshot));
        forget(&dir);
        assert_eq!(load(&dir), None);
        forget(&dir);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
