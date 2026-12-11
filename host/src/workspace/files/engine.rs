//! Native file names, classification, and transfer staging policy shared by file callers.

use std::ffi::{OsStr, OsString};
use std::fs::{self, Metadata};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::platform::file_metadata as native;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use wire::file_manager::{Error, FileEntry, FileKind};

pub(super) const PREFIX: &str = ".deskway-upload-";
pub(super) const SUFFIX: &str = ".partial";
pub(super) const MAX_AGE: Duration = Duration::from_secs(3600);
/// The deepest folder path the browser's file manager opens or walks.
pub(super) const MAX_DEPTH: usize = 64;

pub(super) fn entry_kind(meta: &Metadata) -> FileKind {
    if native::is_link(meta) {
        FileKind::Link
    } else if meta.is_dir() {
        FileKind::Folder
    } else if meta.is_file() {
        FileKind::File
    } else {
        FileKind::Special
    }
}

/// The browser's error for a filesystem failure.
pub(super) fn io_error(error: io::Error) -> Error {
    match error.kind() {
        io::ErrorKind::NotFound => Error::NotFound,
        io::ErrorKind::PermissionDenied => Error::Denied,
        io::ErrorKind::AlreadyExists => Error::Exists,
        io::ErrorKind::DirectoryNotEmpty => Error::NotEmpty,
        io::ErrorKind::NotADirectory | io::ErrorKind::InvalidInput => Error::InvalidPath,
        io::ErrorKind::Unsupported => Error::Unsupported,
        io::ErrorKind::StorageFull => Error::NoSpace,
        _ => Error::Io,
    }
}

pub(super) fn describe(path: &Path, name: &OsStr, owners: &mut native::Owners) -> io::Result<FileEntry> {
    let path = path.join(name);
    let meta = fs::symlink_metadata(&path)?;
    let kind = super::engine::entry_kind(&meta);
    let (target, opens) = if kind == FileKind::Link {
        let target = fs::read_link(&path).ok().map(|target| encode(target.as_os_str()));
        let opens = fs::metadata(path).is_ok_and(|m| m.is_dir());
        (target, Some(opens))
    } else {
        (None, None)
    };
    Ok(FileEntry {
        name: encode(name), kind, size: meta.len(), modified: Some(native::modified(&meta)), created: created(&meta),
        mode: native::mode(&meta), owner: native::owner_for(&meta, owners), attributes: native::attributes(&meta),
        target, opens,
    })
}

/// When the file was made, in Unix seconds, where the file system keeps it (std reads statx on Linux).
fn created(meta: &fs::Metadata) -> Option<i64> {
    let time = meta.created().ok()?;
    Some(match time.duration_since(std::time::UNIX_EPOCH) {
        Ok(after) => after.as_secs() as i64,
        Err(before) => -(before.duration().as_secs() as i64),
    })
}

pub(super) fn new_name(name: &str) -> Result<&OsStr, Error> {
    if !native::valid_name(name) || partial_name(&native::canonical_name(OsStr::new(name))) {
        return Err(Error::InvalidName);
    }
    Ok(OsStr::new(name))
}

pub(super) fn encode(name: &OsStr) -> String {
    URL_SAFE_NO_PAD.encode(native::name_bytes(name))
}

pub(super) fn component(encoded: &str) -> Result<OsString, Error> {
    let name = decode(encoded)?;
    native::valid_component(&name)
        .then_some(name)
        .ok_or(Error::InvalidPath)
}

pub(super) fn decode(encoded: &str) -> Result<OsString, Error> {
    native::name_from_bytes(
        URL_SAFE_NO_PAD
            .decode(encoded)
            .map_err(|_| Error::InvalidPath)?,
    )
    .ok_or(Error::InvalidPath)
}

pub(super) fn directory(path: Option<&[String]>) -> Result<PathBuf, Error> {
    match path {
        None => std::env::home_dir()
            .filter(|p| p.is_absolute())
            .ok_or(Error::NotFound),
        Some(parts) => {
            let parts = parts
                .iter()
                .map(|part| decode(part))
                .collect::<Result<Vec<_>, _>>()?;
            native::directory(&parts).ok_or(Error::InvalidPath)
        }
    }
}

pub(super) fn lock_partial(path: &Path) -> Result<Option<fs::File>, Error> {
    let name = native::entry_name(path).map_err(io_error)?;
    if !partial_name(&native::canonical_name(&name)) {
        return Ok(None);
    }
    let pinned = native::pin(path).map_err(io_error)?;
    if !native::is_regular(&pinned.metadata().map_err(io_error)?) {
        return Ok(None);
    }
    let file = native::open_pinned(&pinned).map_err(io_error)?;
    native::lock_exclusive(&file).map_err(|err| {
        if err.kind() == io::ErrorKind::WouldBlock {
            Error::InUse
        } else {
            io_error(err)
        }
    })?;
    Ok(Some(file))
}

/// A fresh name for a file being written: hidden, and left out of every listing.
pub(crate) fn new_partial_name() -> OsString {
    OsString::from(format!("{PREFIX}{}{SUFFIX}", wire::crypto::hex(&wire::crypto::random::<16>())))
}

pub(super) fn partial_name(name: &OsStr) -> bool {
    name.to_str()
        .and_then(|name| name.strip_prefix(PREFIX)?.strip_suffix(SUFFIX))
        .is_some_and(|id| {
            id.len() == 32
                && id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
}

pub(super) fn temporary_entry(
    folder: &Path,
    name: &OsStr,
    now: SystemTime,
    seated: &dyn Fn() -> bool,
) {
    let path = folder.join(name);
    let _ = (|| -> io::Result<()> {
        let old = |meta: &fs::Metadata| {
            native::is_regular(meta)
                && meta
                    .modified()
                    .ok()
                    .and_then(|mtime| now.duration_since(mtime).ok())
                    .is_some_and(|age| age > MAX_AGE)
        };
        permit(seated)?;
        let pinned = native::pin(&path)?;
        permit(seated)?;
        let meta = pinned.metadata()?;
        if !old(&meta) || !native::owned(&pinned, &meta) {
            return Ok(());
        }
        permit(seated)?;
        let file = native::open_pinned(&pinned)?;
        permit(seated)?;
        native::lock_exclusive(&file)?;
        permit(seated)?;
        let current = native::pin(&path)?;
        let current_meta = current.metadata()?;
        if old(&current_meta)
            && native::owned(&current, &current_meta)
            && native::identity(&current)? == native::identity(&pinned)?
        {
            permit(seated)?;
            fs::remove_file(path)?;
        }
        Ok(())
    })();
}

fn permit(allowed: &dyn Fn() -> bool) -> io::Result<()> {
    if allowed() {
        Ok(())
    } else {
        Err(io::ErrorKind::PermissionDenied.into())
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::ffi::OsStrExt;
    use super::*;

    #[test]
    fn names_are_single_unix_components() {
        for (name, valid) in [
            ("", false), (".", false), ("..", false), ("/a", false), ("a/b", false), ("a\\b", false),
            ("a\0b", false), (".hidden", true), (" x ", true), ("å\n\u{202e}", true),
        ] {
            assert_eq!(new_name(name).is_ok(), valid, "{name:?}");
        }
        assert!(new_name(&"é".repeat(128)).is_err());
        for name in [b"..".as_slice(), b"a/b", b"a\0b"] {
            assert!(component(&URL_SAFE_NO_PAD.encode(name)).is_err());
        }
        assert_eq!(component("_w").unwrap().as_bytes(), &[255]);
    }
}
