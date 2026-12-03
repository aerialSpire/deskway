//! Files, as the workspace user: list, look at, read and write in parts, move, delete.

use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;
use std::time::UNIX_EPOCH;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

use crate::platform::file_metadata as native;
use crate::workspace::{Answer, Code, Upload, WorkError, READ_MOST};

pub(super) mod image_cache;

impl WorkError {
    fn io(path: &str, e: std::io::Error) -> WorkError {
        let (code, next) = match e.kind() {
            std::io::ErrorKind::NotFound => (Code::NotFound, "Check the path (fs_list its folder)."),
            std::io::ErrorKind::PermissionDenied => (Code::Denied, "Check the workspace user's permissions on this path."),
            std::io::ErrorKind::AlreadyExists => (Code::Exists, "Choose another name, or delete it first."),
            std::io::ErrorKind::DirectoryNotEmpty => (Code::NotEmpty, "Pass recursive to delete it with what is in it."),
            _ => (Code::Io, "Try again, or another path."),
        };
        WorkError::new(code, format!("{path}: {e}"), next)
    }
}
/// Entries one listing returns at most.
const LIST_MOST: usize = 2000;

fn hash_reader(reader: impl Read, allowed: &dyn Fn() -> bool) -> io::Result<[u8; 32]> {
    struct Checked<'a, R>(R, &'a dyn Fn() -> bool);

    impl<R: Read> Read for Checked<'_, R> {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            if !(self.1)() {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            self.0.read(buf)
        }
    }

    wire::crypto::sha256_reader(Checked(reader, allowed))
}

fn read_at(file: &mut File, offset: u64, length: u64) -> io::Result<Vec<u8>> {
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = Vec::new();
    file.take(length).read_to_end(&mut bytes)?;
    Ok(bytes)
}

enum RenamePolicy {
    Native,
    New,
}

fn move_entry(from: &Path, to: &Path, policy: RenamePolicy) -> io::Result<()> {
    match policy {
        RenamePolicy::Native => fs::rename(from, to),
        RenamePolicy::New => crate::platform::file_metadata::rename_new(from, to),
    }
}

enum Removal {
    EmptyOnly,
    Recursive,
}

fn about(path: &Path, m: &std::fs::Metadata) -> Value {
    let modified = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs());
    let kind = match engine::entry_kind(m) {
        wire::file_manager::FileKind::Folder => "folder",
        wire::file_manager::FileKind::Link => "link",
        _ => "file",
    };
    json!({ "name": path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string()), "kind": kind, "size": m.len(), "modified": modified })
}

pub(super) mod manager;
mod jobs;
mod engine;
mod archive;
pub(super) mod transfer;

/// The desktop's Send files names its partial files as the Files uploads do.
#[cfg(desktop_host)]
pub(crate) use engine::new_partial_name;

#[derive(Default)]
struct Listing {
    entries: Vec<Value>,
    more: bool,
}

impl Listing {
    fn add(&mut self, describe: impl FnOnce() -> Option<Value>) -> io::Result<()> {
        if self.entries.len() == LIST_MOST {
            self.more = true;
            return Err(io::ErrorKind::Interrupted.into());
        }
        self.entries.extend(describe());
        Ok(())
    }

    fn finish(mut self) -> (Vec<Value>, bool) {
        self.entries.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        (self.entries, self.more)
    }
}

pub fn list(path: &str) -> Answer {
    let mut listing = Listing::default();
    let result = crate::platform::file_metadata::read_names(Path::new(path), |name, _| {
        let path = Path::new(path).join(name);
        listing.add(|| fs::symlink_metadata(&path).ok().map(|meta| about(&path, &meta)))
    });
    if !listing.more {
        result.map_err(|error| WorkError::io(path, error))?;
    }
    let (entries, more) = listing.finish();
    Ok(json!({ "path": path, "entries": entries, "more": more }))
}

pub fn stat(path: &str) -> Answer {
    let m = std::fs::metadata(path).map_err(|e| WorkError::io(path, e))?;
    let mut v = about(Path::new(path), &m);
    v["path"] = json!(path);
    Ok(v)
}

pub fn read(path: &str, offset: u64, length: u64) -> Answer {
    let mut file = File::open(path).map_err(|e| WorkError::io(path, e))?;
    let size = file.metadata().map_err(|e| WorkError::io(path, e))?.len();
    let buf = read_at(&mut file, offset, length.min(READ_MOST)).map_err(|e| WorkError::io(path, e))?;
    let next = offset + buf.len() as u64;
    let (key, data) = match String::from_utf8(buf) {
        Ok(text) => ("text", json!(text)),
        Err(e) => ("base64", json!(STANDARD.encode(e.into_bytes()))),
    };
    Ok(json!({ "path": path, "size": size, "offset": offset, key: data, "next": next, "more": next < size }))
}

pub fn write(path: &str, text: Option<String>, base64: Option<String>, append: bool) -> Answer {
    let data = match (text, base64) {
        (Some(t), None) => t.into_bytes(),
        (None, Some(b)) => STANDARD.decode(b).map_err(|_| WorkError::new(Code::InvalidArgs, "base64 is not base64", "Send the bytes base64-encoded, or text."))?,
        _ => return Err(WorkError::new(Code::InvalidArgs, "text or base64, one of them", "Pass the content once.")),
    };
    if let Some(dir) = std::path::Path::new(path).parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).map_err(|e| WorkError::io(path, e))?;
    }
    let size = write_whole(Path::new(path), &data, append).map_err(|e| WorkError::io(path, e))?;
    Ok(json!({ "path": path, "written": data.len(), "size": size }))
}

/// Writes the file's new content (with `append`, its current bytes and then `data`) to a
/// partial file beside it, checks and saves that, and only then puts it in place in one step:
/// the file is as it was or entirely as written, never half. A link is written through, as
/// opening it would: the file it points to changes. Returns the new size.
fn write_whole(path: &Path, data: &[u8], append: bool) -> io::Result<u64> {
    let path = match fs::canonicalize(path) {
        Ok(path) => path,
        Err(e) if e.kind() == io::ErrorKind::NotFound => path.to_path_buf(),
        Err(e) => return Err(e),
    };
    let dir = path.parent().filter(|dir| !dir.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?.to_os_string();
    let existing = match File::open(&path) {
        Ok(file) if file.metadata()?.is_dir() => return Err(io::ErrorKind::IsADirectory.into()),
        Ok(file) => Some(file),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let kept = match (&existing, append) {
        (Some(file), true) => file.metadata()?.len(),
        _ => 0,
    };
    let size = kept + data.len() as u64;
    let folder = native::pin_directory(dir)?;
    let mut staged = transfer::Staged::new(folder.try_clone()?, name, size);
    let always = || true;
    staged.prepare(&always).map_err(staged_io)?;
    let mut sum = [0; 32];
    if let Some(mut file) = existing.as_ref().filter(|_| append) {
        io::copy(&mut file.take(kept), staged.file().map_err(staged_io)?)?;
        file.seek(SeekFrom::Start(0))?;
        sum = hash_reader(file.take(kept).chain(data), &always)?;
    }
    staged.write(data, &always).map_err(staged_io)?;
    if existing.is_none() || !append {
        sum = wire::crypto::sha256(data);
    }
    staged.verify(&wire::crypto::hex(&sum), &always).map_err(staged_io)?;
    if existing.is_none() {
        staged.publish_checked(&always).map_err(staged_io)?;
        return Ok(size);
    }
    drop(existing);
    let displaced = staged.replace_preserving().map_err(staged_io)?;
    let previous = native::pin_child(&folder, &displaced)?;
    let id = native::identity(&previous)?;
    drop(previous);
    native::remove_checked(&folder, &displaced, id, &always)?;
    Ok(size)
}

/// A staged write's failure, as the I/O error the AI client is told.
fn staged_io(e: wire::file_transfer::Error) -> io::Error {
    use wire::file_transfer::Error;
    match e {
        Error::NotFound => io::ErrorKind::NotFound.into(),
        Error::Denied => io::ErrorKind::PermissionDenied.into(),
        Error::Exists => io::Error::new(io::ErrorKind::AlreadyExists, "the file appeared while it was written"),
        Error::Unconfirmed => io::Error::other("the new content is in place, but the previous copy may remain beside it"),
        other => io::Error::other(other.as_str()),
    }
}

/// The file's SHA-256 and size: a copy is checked against it (`copy_to`, `copy_from`).
pub fn hash(path: &str) -> Answer {
    let f = std::fs::File::open(path).map_err(|e| WorkError::io(path, e))?;
    let size = f.metadata().map_err(|e| WorkError::io(path, e))?.len();
    let sum = hash_reader(f, &|| true).map_err(|e| WorkError::io(path, e))?;
    Ok(json!({ "path": path, "size": size, "sha256": wire::crypto::hex(&sum) }))
}

pub fn rename(from: &str, to: &str) -> Answer {
    move_entry(Path::new(from), Path::new(to), RenamePolicy::Native).map_err(|e| WorkError::io(from, e))?;
    Ok(json!({ "moved": from, "to": to }))
}

pub fn delete(path: &str, recursive: bool) -> Answer {
    let mode = if recursive { Removal::Recursive } else { Removal::EmptyOnly };
    remove(Path::new(path), mode).map_err(|e| WorkError::io(path, e))?;
    Ok(json!({ "deleted": path }))
}

fn remove(path: &Path, mode: Removal) -> io::Result<()> {
    if matches!(mode, Removal::Recursive) {
        return jobs::remove_recursive(path, jobs::WalkPolicy::Ai);
    }
    crate::platform::file_metadata::remove_entry(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ai_listing_keeps_its_scan_limit_and_skips_unreadable_entries() {
        for (label, before, after, more, scanned, described) in [
            ("exact limit", LIST_MOST, &[][..], false, LIST_MOST, LIST_MOST),
            ("extra entry", LIST_MOST, &[Ok(true), Ok(true)], true, LIST_MOST + 1, LIST_MOST),
            ("iterator errors", LIST_MOST - 1, &[Err(io::ErrorKind::PermissionDenied), Ok(true), Err(io::ErrorKind::Other)], false, LIST_MOST + 2, LIST_MOST),
            ("entry disappears", LIST_MOST - 1, &[Ok(false), Ok(true), Ok(false)], true, LIST_MOST + 2, LIST_MOST + 1),
        ] {
            let mut read = 0;
            let mut metadata_reads = 0;
            let dir = std::iter::repeat_n(Ok(true), before).chain(after.iter().copied())
                .map(|entry| entry.map_err(io::Error::from)).inspect(|_| read += 1);
            let mut listing = Listing::default();
            for exists in dir.flatten() {
                if listing.add(|| {
                    metadata_reads += 1;
                    exists.then(|| json!({"name": "file"}))
                }).is_err() { break; }
            }
            let (entries, has_more) = listing.finish();
            assert_eq!((entries.len(), has_more, read, metadata_reads), (LIST_MOST, more, scanned, described), "{label}");
        }
    }

    #[test]
    fn files_are_written_read_in_parts_moved_listed_and_deleted() {
        let dir = std::env::temp_dir().join(format!("deskway-files-{}", wire::crypto::hex(&wire::crypto::random::<8>())));
        std::fs::create_dir(&dir).unwrap();
        let p = |n: &str| dir.join(n).display().to_string();
        write(&p("a.txt"), Some("héllo".into()), None, false).unwrap();
        write(&p("a.txt"), Some(" world".into()), None, true).unwrap();
        for (offset, length, text, next, more) in [(0, 3, "hé", 3, true), (3, 100, "llo world", 12, false)] {
            let r = read(&p("a.txt"), offset, length).unwrap();
            assert_eq!((r["text"].as_str(), r["next"].as_u64(), r["more"].as_bool()), (Some(text), Some(next), Some(more)));
        }
        assert_eq!(hash(&p("a.txt")).unwrap()["sha256"], wire::crypto::hex(&wire::crypto::sha256("héllo world".as_bytes())));
        write(&p("b.bin"), None, Some(STANDARD.encode([0u8, 159, 146, 150])), false).unwrap();
        assert_eq!(read(&p("b.bin"), 0, 10).unwrap()["base64"], STANDARD.encode([0u8, 159, 146, 150]), "bytes that are not UTF-8 come back as base64");
        rename(&p("a.txt"), &p("c.txt")).unwrap();
        let names: Vec<String> = list(&dir.display().to_string()).unwrap()["entries"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["b.bin", "c.txt"]);
        assert_eq!(stat(&p("c.txt")).unwrap()["size"], 12);
        assert_eq!(read(&p("a.txt"), 0, 1).unwrap_err().code, Code::NotFound);
        // The folders a new file is in are made with it.
        write(&p("sub/deep/x"), Some("x".into()), None, false).unwrap();
        assert_eq!(delete(&p("sub"), false).unwrap_err().code, Code::NotEmpty);
        delete(&p("sub"), true).unwrap();
        delete(&dir.display().to_string(), true).unwrap();
    }

    #[test]
    fn a_write_puts_the_whole_new_content_in_place_and_leaves_nothing_beside_it() {
        let dir = std::env::temp_dir().join(format!("deskway-write-{}", wire::crypto::hex(&wire::crypto::random::<8>())));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("f.txt");
        let names = || -> Vec<String> {
            let mut names: Vec<String> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            names.sort();
            names
        };
        for (label, before, data, append, after) in [
            ("a new file", None, "new", false, "new"),
            ("over a longer file", Some("old content"), "new", false, "new"),
            ("appended", Some("old"), "+new", true, "old+new"),
            ("appended to nothing", None, "new", true, "new"),
            ("emptied", Some("old"), "", false, ""),
        ] {
            let _ = fs::remove_file(&path);
            if let Some(before) = before {
                fs::write(&path, before).unwrap();
            }
            let r = write(&path.display().to_string(), Some(data.into()), None, append).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), after, "{label}");
            assert_eq!(r["size"], after.len(), "{label}");
            assert_eq!(names(), ["f.txt"], "{label}: no partial or previous copy is left");
        }
        let folder = dir.join("folder");
        fs::create_dir(&folder).unwrap();
        assert!(write(&folder.display().to_string(), Some("x".into()), None, false).is_err());
        assert!(folder.is_dir(), "a folder is never replaced by a file");
        fs::remove_dir(&folder).unwrap();

        #[cfg(unix)]
        {
            use std::os::unix::fs::{symlink, PermissionsExt};
            fs::set_permissions(&path, fs::Permissions::from_mode(0o751)).unwrap();
            for append in [false, true] {
                write(&path.display().to_string(), Some("#!/bin/sh
".into()), None, append).unwrap();
                assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o751, "append {append}: the permissions stay");
            }
            let link = dir.join("link");
            symlink(&path, &link).unwrap();
            write(&link.display().to_string(), Some("through".into()), None, false).unwrap();
            assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink(), "the link stays a link");
            assert_eq!(fs::read_to_string(&path).unwrap(), "through", "the file it points to is written");
        }
        fs::remove_dir_all(&dir).unwrap();
    }
}
