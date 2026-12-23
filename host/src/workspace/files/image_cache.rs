//! A terminal image cache owned by the workspace user.

use std::ffi::OsStr;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::platform::file_metadata as native;

const MAX_AGE: Duration = Duration::from_secs(3 * 24 * 60 * 60);

#[cfg(windows)]
fn location() -> Option<(PathBuf, &'static [&'static str])> {
    Some((std::env::var_os("LOCALAPPDATA")?.into(), &["Deskway", "Cache", "images"]))
}

#[cfg(target_os = "macos")]
fn location() -> Option<(PathBuf, &'static [&'static str])> {
    Some((super::engine::directory(None).ok()?, &["Library", "Caches", "Deskway", "images"]))
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn location() -> Option<(PathBuf, &'static [&'static str])> {
    if let Some(base) = std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from).filter(|path| path.is_absolute()) {
        return Some((base, &["deskway", "images"]));
    }
    Some((super::engine::directory(None).ok()?, &[".cache", "deskway", "images"]))
}

pub(in crate::workspace) fn open(create: bool, allowed: &dyn Fn() -> bool) -> io::Result<(PathBuf, File)> {
    let (base, parts) = location().ok_or(io::ErrorKind::NotFound)?;
    open_at(&base, parts, create, allowed)
}

pub(super) fn open_at(base: &Path, parts: &[&str], create: bool, allowed: &dyn Fn() -> bool) -> io::Result<(PathBuf, File)> {
    if !base.is_absolute() { return Err(io::ErrorKind::InvalidInput.into()); }
    let mut path = base.to_path_buf();
    if create && allowed() { fs::create_dir_all(&path)?; }
    let mut directory = native::pin_directory(&path)?;
    for part in parts {
        let name = OsStr::new(part);
        directory = if create { native::make_child_dir(&directory, name, true, allowed)? }
            else { native::pin_child_dir(&directory, name)? };
        path.push(part);
    }
    Ok((path, directory))
}

pub(in crate::workspace) fn sweep(directory: &File, allowed: &dyn Fn() -> bool) {
    let Ok(path) = native::pinned_path(directory) else { return; };
    let now = SystemTime::now();
    let _ = native::read_names(&path, |name, folder| {
        if !allowed() { return Err(io::ErrorKind::Interrupted.into()); }
        if folder { return Ok(()); }
        let Ok(file) = native::pin_child(directory, name) else { return Ok(()); };
        let Ok(meta) = file.metadata() else { return Ok(()); };
        let age = meta.modified().ok().and_then(|time| now.duration_since(time).ok());
        if native::is_regular(&meta) && !native::is_link(&meta) && age.is_some_and(|age| age > MAX_AGE) {
            if let Ok(identity) = native::identity(&file) {
                let _ = native::remove_checked(directory, name, identity, allowed);
            }
        }
        Ok(())
    });
}
