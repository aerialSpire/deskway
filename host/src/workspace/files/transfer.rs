//! Staged writes and consistent reads for the browser file view.

use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;
#[cfg(all(test, not(windows)))]
use std::time::Duration;
#[cfg(all(test, not(windows)))]
use super::engine::MAX_AGE;

use wire::file_transfer::Error;

use super::engine::{component, directory, new_name, partial_name, temporary_entry, PREFIX, SUFFIX};
use crate::platform::file_metadata as native;
use crate::workspace::{Conflict, Download, FileTransfers, Upload};


pub fn files() -> FileTransfers {
    FileTransfers {
        path: std::sync::Arc::new(path),
        stamped: None,
        upload: std::sync::Arc::new(upload),
        download: std::sync::Arc::new(download),
    }
}

fn path(folder: &[String], name: &str, upload: bool, seated: &dyn Fn() -> bool) -> Result<PathBuf, Error> {
    check(seated)?;
    let folder = directory(Some(folder)).map_err(|_| Error::InvalidPath)?;
    if folder.as_os_str().is_empty() { return Err(Error::InvalidPath); }
    let name = if upload {
        new_name(name)
            .map_err(|_| Error::InvalidName)?
            .to_os_string()
    } else {
        component(name).map_err(|_| Error::InvalidPath)?
    };
    Ok(folder.join(name))
}

fn io_error(e: io::Error) -> Error {
    match e.kind() {
        io::ErrorKind::NotFound => Error::NotFound,
        io::ErrorKind::PermissionDenied => Error::Denied,
        io::ErrorKind::AlreadyExists => Error::Exists,
        io::ErrorKind::NotADirectory => Error::InvalidPath,
        _ => Error::Io,
    }
}

fn check(seated: &dyn Fn() -> bool) -> Result<(), Error> {
    if seated() {
        Ok(())
    } else {
        Err(Error::Cancelled)
    }
}

pub(crate) fn sweep_home(seated: &dyn Fn() -> bool) {
    if let Ok(home) = directory(None) {
        let now = SystemTime::now();
        let _ = native::read_names(&home, |name, _| {
            if partial_name(name) {
                temporary_entry(&home, name, now, seated);
            }
            Ok(())
        });
    }
}

fn regular(path: &Path) -> Result<(), Error> {
    if native::is_regular(&fs::symlink_metadata(path).map_err(io_error)?) {
        Ok(())
    } else {
        Err(Error::NotRegular)
    }
}

struct Partial {
    file: File,
    name: OsString,
}

impl Partial {
    fn in_folder(&self, folder: &File) -> io::Result<bool> {
        Ok(native::identity(&self.file)? == native::identity(&native::pin_child(folder, &self.name)?)?)
    }
}

type Snapshot = (native::Identity, fs::Metadata);

pub(super) struct Staged {
    partial: Option<Partial>,
    destination: OsString,
    folder: File,
    pending: Option<Snapshot>,
    approval: Option<Snapshot>,
    size: u64,
}

impl Drop for Staged {
    fn drop(&mut self) {
        if let Some(partial) = &self.partial {
            native::discard_partial(&partial.file, &self.folder, &partial.name);
        }
    }
}

fn destination(path: &Path) -> Result<Option<Snapshot>, Error> {
    match regular(path) {
        Ok(()) => {}
        Err(Error::NotFound) => return Ok(None),
        Err(why) => return Err(why),
    }
    match native::pin(path) {
        Ok(file) => {
            let name = native::entry_name(path).map_err(io_error)?;
            if partial_name(&native::canonical_name(&name)) { return Err(Error::InvalidName); }
            let meta = file.metadata().map_err(io_error)?;
            if !native::is_regular(&meta) { return Err(Error::NotRegular); }
            Ok(Some((native::identity(&file).map_err(io_error)?, meta)))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io_error(e)),
    }
}

fn upload(path: &Path, size: u64, seated: &dyn Fn() -> bool) -> Result<Box<dyn Upload>, Error> {
    check(seated)?;
    let folder = native::pin_directory(path.parent().ok_or(Error::InvalidPath)?).map_err(io_error)?;
    let destination = path.file_name().ok_or(Error::InvalidPath)?.to_os_string();
    Ok(Box::new(Staged::new(folder, destination, size)))
}

impl Staged {
    pub(super) fn new(folder: File, destination: OsString, size: u64) -> Self {
        Self { partial: None, destination, folder, pending: None, approval: None, size }
    }

    pub(super) fn file(&mut self) -> Result<&mut File, Error> {
        Ok(&mut self.partial.as_mut().ok_or(Error::Protocol)?.file)
    }

    pub(super) fn pin_published(&self, expected: native::Identity) -> Result<File, Error> {
        let file = native::pin_child(&self.folder, &self.destination).map_err(io_error)?;
        let meta = file.metadata().map_err(io_error)?;
        if native::identity(&file).map_err(io_error)? != expected
            || !native::is_regular(&meta)
            || meta.len() != self.size
        {
            return Err(Error::Changed);
        }
        Ok(file)
    }

    pub(super) fn replace_preserving(&mut self) -> Result<OsString, Error> {
        let partial = self.partial.as_ref().ok_or(Error::Protocol)?;
        if !partial.in_folder(&self.folder).unwrap_or(false) {
            return Err(Error::Integrity);
        }
        let expected = native::identity(&partial.file).map_err(io_error)?;
        let backup = OsString::from(format!(".deskway-edit-backup-{}", wire::crypto::hex(&wire::crypto::random::<16>())));
        // ReplaceFileW opens the replacement itself and does not share writers.
        let Partial { file, name } = self.partial.take().ok_or(Error::Protocol)?;
        drop(file);
        match native::replace_preserving(&self.folder, &name, &self.destination, &backup) {
            Ok(()) => Ok(backup),
            Err(error) => {
                let _ = native::remove_checked(&self.folder, &name, expected, &|| true);
                Err(if native::pin_child(&self.folder, &backup).is_ok() { Error::Unconfirmed } else { io_error(error) })
            }
        }
    }
}

impl Upload for Staged {
    fn conflict(&mut self, seated: &dyn Fn() -> bool) -> Result<Option<Conflict>, Error> {
        check(seated)?;
        self.pending = destination(&native::pinned_path(&self.folder).map_err(io_error)?.join(&self.destination))?;
        Ok(self.pending.as_ref().map(|(_, metadata)| Conflict {
            modified: native::modified(metadata), size: metadata.len(),
        }))
    }

    fn accept_conflict(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        check(seated)?;
        self.approval = Some(self.pending.take().ok_or(Error::Protocol)?);
        Ok(())
    }

    fn prepare(&mut self, seated: &dyn Fn() -> bool) -> Result<u64, Error> {
        if let Some(partial) = &mut self.partial {
            check(seated)?;
            let offset = partial.file.stream_position().map_err(io_error)?;
            return Ok(offset);
        }
        let id = wire::crypto::hex(&wire::crypto::random::<16>());
        let name = OsString::from(format!("{PREFIX}{id}{SUFFIX}"));
        check(seated)?;
        let file = native::stage_at(&self.folder, &name).map_err(io_error)?;
        let partial = Partial { file, name };
        if let Err(why) = check(seated).and_then(|()| native::lock_exclusive(&partial.file).map_err(io_error)) {
            native::discard_partial(&partial.file, &self.folder, &partial.name);
            return Err(why);
        }
        self.partial = Some(partial);
        Ok(0)
    }

    fn write(&mut self, bytes: &[u8], seated: &dyn Fn() -> bool) -> Result<(), Error> {
        check(seated)?;
        self.partial.as_mut().ok_or(Error::Protocol)?.file.write_all(bytes).map_err(io_error)
    }

    fn verify(&mut self, sha256: &str, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        let partial = self.partial.as_mut().ok_or(Error::Protocol)?;
        check(seated)?;
        if partial.file.metadata().map_err(io_error)?.len() != self.size {
            return Err(Error::Size);
        }
        check(seated)?;
        let saved = partial.file.stream_position().map_err(io_error)?;
        partial.file.seek(SeekFrom::Start(0)).map_err(io_error)?;
        let cancelled = std::cell::Cell::new(false);
        let result = super::hash_reader(&mut partial.file, &|| {
            let allowed = seated();
            cancelled.set(!allowed);
            allowed
        }).map_err(|e| if cancelled.get() { Error::Cancelled } else { io_error(e) });
        partial.file.seek(SeekFrom::Start(saved)).map_err(io_error)?;
        let hash = result?;
        if wire::crypto::hex(&hash) != sha256 {
            return Err(Error::Integrity);
        }
        check(seated)?;
        partial.file.sync_all().map_err(io_error)
    }

    fn publish(&mut self) -> Result<bool, Error> {
        self.publish_checked(&|| true)
    }
}

impl Staged {
    pub(super) fn publish_checked(&mut self, seated: &dyn Fn() -> bool) -> Result<bool, Error> {
        let partial = self.partial.as_ref().ok_or(Error::Protocol)?;
        let folder = native::pinned_path(&self.folder).map_err(io_error)?;
        if !partial.in_folder(&self.folder).unwrap_or(false) {
            return Err(Error::Integrity);
        }
        let target = folder.join(&self.destination);
        let replacing = if let Some((approved_id, approved)) = &self.approval {
            if let Some((current_id, current)) = destination(&target)? {
                if current_id != *approved_id || current.len() != approved.len()
                    || current.modified().map_err(io_error)? != approved.modified().map_err(io_error)? {
                    return Err(Error::Exists);
                }
                true
            } else {
                false
            }
        } else {
            false
        };
        let commit = if replacing { native::replace_at } else { native::rename_at };
        commit(&self.folder, &partial.name, &self.folder, &self.destination, seated).map_err(io_error)?;
        self.partial = None;
        Ok(replacing)
    }
}
struct Reading {
    file: File,
    size: u64,
    modified: SystemTime,
}

fn download(path: &Path, seated: &dyn Fn() -> bool) -> Result<Box<dyn Download>, Error> {
    check(seated)?;
    // Classify the entry without opening it: macOS cannot pin a Unix socket with open().
    // The pinned metadata check still covers replacement between lookup and open.
    regular(path)?;
    let pinned = native::pin(path).map_err(io_error)?;
    download_pinned(&pinned, seated)
}

pub(super) fn download_pinned(pinned: &File, seated: &dyn Fn() -> bool) -> Result<Box<dyn Download>, Error> {
    check(seated)?;
    let meta = pinned.metadata().map_err(io_error)?;
    if !native::is_regular(&meta) {
        return Err(Error::NotRegular);
    }
    check(seated)?;
    let file = native::open_pinned(pinned).map_err(io_error)?;
    Ok(Box::new(Reading {
        file,
        size: meta.len(),
        modified: meta.modified().map_err(io_error)?,
    }))
}

impl Download for Reading {
    fn size(&self) -> u64 {
        self.size
    }

    fn rewind(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        self.verify(seated)?;
        check(seated)?;
        self.file.seek(SeekFrom::Start(0)).map_err(io_error)?;
        Ok(())
    }

    fn read(&mut self, bytes: &mut [u8], seated: &dyn Fn() -> bool) -> Result<(), Error> {
        self.verify(seated)?;
        check(seated)?;
        self.file.read_exact(bytes).map_err(|e| {
            if e.kind() == io::ErrorKind::UnexpectedEof {
                Error::Changed
            } else {
                io_error(e)
            }
        })?;
        self.verify(seated)
    }

    fn finish(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        check(seated)?;
        if self.file.read(&mut [0]).map_err(io_error)? != 0 {
            return Err(Error::Changed);
        }
        self.verify(seated)
    }
}

impl Reading {
    fn verify(&self, seated: &dyn Fn() -> bool) -> Result<(), Error> {
        check(seated)?;
        let meta = self.file.metadata().map_err(io_error)?;
        if meta.len() == self.size && meta.modified().map_err(io_error)? == self.modified {
            Ok(())
        } else {
            Err(Error::Changed)
        }
    }
}

#[cfg(all(test, windows))]
#[test]
fn sharing_violation_leaves_the_destination_and_discards_the_open_partial() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows::Win32::Foundation::ERROR_SHARING_VIOLATION;
    use windows::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};

    let dir = std::env::temp_dir().join(format!("deskway-sharing-{}", wire::crypto::hex(&wire::crypto::random::<8>())));
    fs::create_dir(&dir).unwrap();
    let dest = dir.join("file");
    fs::write(&dest, b"old").unwrap();
    let exclusive = |path: &Path| fs::OpenOptions::new().read(true).share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE).0).open(path);
    let held_destination = exclusive(&dest).unwrap();
    let mut staged = upload(&dest, 3, &|| true).unwrap();
    assert!(staged.conflict(&|| true).unwrap().is_some());
    staged.accept_conflict(&|| true).unwrap();
    staged.prepare(&|| true).unwrap();
    staged.write(b"new", &|| true).unwrap();
    staged.verify(&wire::crypto::hex(&wire::crypto::sha256(b"new")), &|| true).unwrap();
    let path = fs::read_dir(&dir).unwrap().map(|entry| entry.unwrap().path())
        .find(|path| partial_name(path.file_name().unwrap())).unwrap();
    assert_eq!(exclusive(&path).unwrap_err().raw_os_error(), Some(ERROR_SHARING_VIOLATION.0 as i32));
    let held_partial = File::open(&path).unwrap();
    assert_eq!(staged.publish(), Err(Error::Denied));
    assert_eq!(fs::read(&dest).unwrap(), b"old");
    drop(staged);
    assert!(!path.exists());
    assert_eq!(held_partial.metadata().unwrap().len(), 3);
    drop(held_partial);
    drop(held_destination);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::ffi::OsStr;
    use std::os::unix::{fs::symlink, net::UnixListener};

    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "deskway-transfer-{}",
                wire::crypto::hex(&wire::crypto::random::<8>())
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn names(&self) -> Vec<OsString> {
            fs::read_dir(&self.0)
                .unwrap()
                .map(|entry| entry.unwrap().file_name())
                .collect()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    fn digest(bytes: &[u8]) -> String {
        wire::crypto::hex(&wire::crypto::sha256(bytes))
    }

    #[test]
    fn staged_uploads_commit_or_clean_up() {
        for (size, data, resume, seated, expected) in [
            (3, b"new", false, true, Ok(false)),
            (3, b"new", true, true, Ok(false)),
            (3, b"bad", true, true, Err(Error::Integrity)),
            (4, b"new", false, true, Err(Error::Size)),
            (3, b"new", false, false, Err(Error::Cancelled)),
        ] {
            let dir = Folder::new();
            let dest = dir.0.join("file");
            let mut staged = upload(&dest, size, &|| true).ok().unwrap();
            assert_eq!(staged.prepare(&|| true), Ok(0));
            staged.write(b"n", &|| true).unwrap();
            if resume {
                assert_eq!(staged.prepare(&|| true), Ok(1));
            }
            staged.write(b"ew", &|| true).unwrap();
            assert!(!dest.exists());
            let result = staged.verify(&digest(data), &|| seated).and_then(|()| staged.publish());
            assert_eq!(result, expected);
            drop(staged);
            assert_eq!(fs::read(&dest).ok().as_deref(), expected.ok().map(|_| b"new".as_slice()));
            assert!(!dir.names().iter().any(|name| partial_name(name)));
        }
    }

    #[test]
    fn replacement_requires_approval_for_the_current_file() {
        for change in ["none", "late", "identity", "size", "mtime", "directory", "link"] {
            let dir = Folder::new();
            let dest = dir.0.join("file");
            if change != "late" {
                fs::write(&dest, b"old").unwrap();
            }
            let mut staged = upload(&dest, 3, &|| true).ok().unwrap();
            let approval = staged.conflict(&|| true).unwrap();
            if approval.is_some() { staged.accept_conflict(&|| true).unwrap(); }
            let mtime = approval.as_ref().map(|_| fs::metadata(&dest).unwrap().modified().unwrap());
            staged.prepare(&|| true).unwrap();
            staged.write(b"new", &|| true).unwrap();
            match change {
                "identity" | "directory" | "link" => {
                    fs::rename(&dest, dir.0.join("old")).unwrap();
                    match change {
                        "identity" => {
                            fs::write(&dest, b"alt").unwrap();
                            File::open(&dest).unwrap().set_modified(mtime.unwrap()).unwrap();
                        }
                        "directory" => fs::create_dir(&dest).unwrap(),
                        _ => symlink("missing", &dest).unwrap(),
                    }
                }
                "size" | "mtime" => {
                    fs::write(&dest, if change == "size" { b"long".as_slice() } else { b"alt" }).unwrap();
                    let old = mtime.unwrap();
                    File::open(&dest).unwrap().set_modified(if change == "size" { old } else { old + Duration::from_secs(1) }).unwrap();
                }
                "late" => fs::write(&dest, b"alt").unwrap(),
                _ => {}
            }
            staged.verify(&digest(b"new"), &|| true).unwrap();
            let result = staged.publish();
            if matches!(change, "directory" | "link") {
                assert_eq!(result, Err(Error::NotRegular));
                assert_eq!(staged.conflict(&|| true).err(), Some(Error::NotRegular));
                continue;
            }
            if change == "none" {
                assert_eq!(result, Ok(true));
            } else {
                assert_eq!(result, Err(Error::Exists), "{change}");
                assert_eq!(fs::read(&dest).unwrap(), if change == "size" { b"long".as_slice() } else { b"alt" });
                assert!(staged.conflict(&|| true).unwrap().is_some());
                staged.accept_conflict(&|| true).unwrap();
                assert_eq!(staged.publish(), Ok(true), "{change}");
            }
            assert_eq!(fs::read(&dest).unwrap(), b"new");
            drop(staged);
            assert!(!dir.names().iter().any(|name| partial_name(name)));
        }
    }

    #[test]
    fn an_upload_stays_in_its_open_directory_after_a_rename() {
        let dir = Folder::new();
        let original = dir.0.join("original");
        let moved = dir.0.join("moved");
        fs::create_dir(&original).unwrap();
        let mut staged = upload(&original.join("file"), 3, &|| true).unwrap();
        staged.prepare(&|| true).unwrap();
        staged.write(b"new", &|| true).unwrap();
        fs::rename(&original, &moved).unwrap();
        fs::create_dir(&original).unwrap();
        staged.verify(&digest(b"new"), &|| true).unwrap();
        assert_eq!(staged.publish(), Ok(false));
        assert_eq!(fs::read(moved.join("file")).unwrap(), b"new");
        assert!(!original.join("file").exists());
    }

    #[test]
    fn publishing_requires_the_staging_path_to_still_name_the_verified_file() {
        for replacement in ["missing", "file", "link"] {
            let dir = Folder::new();
            let dest = dir.0.join("file");
            fs::write(&dest, b"old").unwrap();
            let mut staged = upload(&dest, 3, &|| true).unwrap();
            assert!(staged.conflict(&|| true).unwrap().is_some());
            staged.accept_conflict(&|| true).unwrap();
            staged.prepare(&|| true).unwrap();
            staged.write(b"new", &|| true).unwrap();
            staged.verify(&digest(b"new"), &|| true).unwrap();
            let path = dir.0.join(dir.names().into_iter().find(|name| partial_name(name)).unwrap());
            let moved = dir.0.join("moved");
            fs::rename(&path, &moved).unwrap();
            match replacement {
                "file" => fs::write(&path, b"bad").unwrap(),
                "link" => symlink(&moved, &path).unwrap(),
                _ => {}
            }
            assert_eq!(staged.publish(), Err(Error::Integrity));
            drop(staged);
            assert_eq!(fs::read(dest).unwrap(), b"old");
            assert_eq!(fs::symlink_metadata(path).is_ok(), replacement != "missing");
        }
    }

    #[test]
    fn a_write_failure_drops_the_partial() {
        let dir = Folder::new();
        let name = OsString::from(format!("{PREFIX}{}{SUFFIX}", "a".repeat(32)));
        let path = dir.0.join(&name);
        fs::write(&path, []).unwrap();
        let mut staged = Staged {
            partial: Some(Partial {
                file: File::open(&path).unwrap(), name,
            }),
            destination: "file".into(),
            folder: native::pin_directory(&dir.0).unwrap(),
            pending: None,
            approval: None,
            size: 3,
        };
        assert_eq!(staged.write(b"new", &|| true), Err(Error::Io));
        drop(staged);
        assert!(dir.names().is_empty());
    }

    #[test]
    fn sweep_removes_only_old_unlocked_partials() {
        let dir = Folder::new();
        let start = SystemTime::now();
        for (id, age, locked, remains) in [
            ("a", MAX_AGE + Duration::from_secs(1), false, false),
            ("b", MAX_AGE, false, true),
            ("c", MAX_AGE - Duration::from_secs(1), false, true),
            ("d", MAX_AGE + Duration::from_secs(1), true, true),
        ] {
            let name = format!("{PREFIX}{}{SUFFIX}", id.repeat(32));
            let path = dir.0.join(&name);
            let file = File::create(&path).unwrap();
            file.set_modified(start).unwrap();
            if locked {
                native::lock_exclusive(&file).unwrap();
            }
            temporary_entry(
                &dir.0,
                OsStr::new(&name),
                file.metadata().unwrap().modified().unwrap() + age,
                &|| true,
            );
            assert_eq!(path.exists(), remains, "{name}");
        }
        for name in [
            ".deskway-upload-not-an-id.partial",
            ".other.partial",
            ".deskway-upload-0123456789ABCDEF0123456789ABCDEF.partial",
        ] {
            assert!(!partial_name(OsStr::new(name)));
        }
    }

    #[test]
    fn download_keeps_its_open_file_and_detects_size_or_mtime_changes() {
        for change in ["rename", "size", "mtime"] {
            let dir = Folder::new();
            let path = dir.0.join("file");
            fs::write(&path, b"abc").unwrap();
            let mut reading = download(&path, &|| true).ok().unwrap();
            let mut byte = [0];
            reading.read(&mut byte, &|| true).unwrap();
            assert_eq!(&byte, b"a");
            match change {
                "rename" => {
                    fs::rename(&path, dir.0.join("old")).unwrap();
                    fs::write(&path, b"new").unwrap();
                    reading.read(&mut byte, &|| true).unwrap();
                    assert_eq!(&byte, b"b");
                }
                "size" => File::options()
                    .write(true)
                    .open(&path)
                    .unwrap()
                    .set_len(4)
                    .unwrap(),
                _ => File::options()
                    .write(true)
                    .open(&path)
                    .unwrap()
                    .set_modified(SystemTime::now() + Duration::from_secs(10))
                    .unwrap(),
            }
            if change == "rename" {
                reading.read(&mut byte, &|| true).unwrap();
                assert_eq!(&byte, b"c");
                assert_eq!(reading.finish(&|| true), Ok(()));
            } else {
                assert_eq!(reading.rewind(&|| true), Err(Error::Changed));
                assert_eq!(reading.read(&mut byte, &|| true), Err(Error::Changed));
            }
        }
    }

    #[test]
    fn a_zero_size_download_must_reach_eof() {
        let dir = Folder::new();
        let empty = dir.0.join("empty");
        fs::write(&empty, []).unwrap();
        for change in [false, true] {
            let mut reading = download(&empty, &|| true).unwrap();
            assert_eq!(reading.size(), 0);
            if change {
                fs::write(&empty, b"extra bytes").unwrap();
            }
            assert_eq!(reading.finish(&|| true), if change { Err(Error::Changed) } else { Ok(()) });
        }
    }

    #[test]
    fn download_refuses_non_regular_files() {
        let dir = Folder::new();
        let socket = dir.0.join("socket");
        let _listener = UnixListener::bind(&socket).unwrap();
        let link = dir.0.join("link");
        symlink("/dev/null", &link).unwrap();
        for path in [&dir.0, &socket, &link, &PathBuf::from("/dev/null")] {
            assert_eq!(download(path, &|| true).err(), Some(Error::NotRegular), "{path:?}");
        }
    }
}
