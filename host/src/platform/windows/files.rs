//! What file transfer needs from Windows. The agent runs as SYSTEM; files are written as the
//! person signed in at the console, never as SYSTEM.

use std::path::{Path, PathBuf};

use super::user;
use crate::platform::Desk;

pub struct Files;

impl Files {
    pub fn new() -> Self {
        Files
    }
}

impl crate::transfer::Host for Files {
    fn locked(&mut self) -> bool {
        super::desktop::input() != Desk::Default
    }
    fn downloads(&mut self) -> Option<PathBuf> {
        user::downloads()
    }
    fn make_folder(&mut self, dir: &Path) -> std::io::Result<()> {
        user::as_user(|| std::fs::create_dir_all(dir))
    }
    fn as_user<T>(&mut self, f: impl FnOnce() -> std::io::Result<T>) -> std::io::Result<T> {
        user::as_user(f)
    }
}
