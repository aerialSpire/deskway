//! Filesystem operations shared by the Unix browser workspaces.

use std::borrow::Cow;
use std::collections::HashMap;
use std::ffi::{CStr, CString, OsStr, OsString};
use std::fs::{File, Metadata};
use std::io;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use wire::file_manager::{FileVolume, PlaceKind, JS_MAX};
#[cfg(any(target_os = "linux", target_os = "android"))]
use crate::platform::linux::file_metadata::volume_type;
#[cfg(target_os = "macos")]
use crate::platform::macos::file_metadata::volume_type;

pub fn volume_info(path: &Path) -> io::Result<FileVolume> {
    let path = CString::new(path.as_os_str().as_bytes())?;
    // statvfs initializes the entire output on success.
    let mut stats = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    if unsafe { libc::statvfs(path.as_ptr(), stats.as_mut_ptr()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let stats = unsafe { stats.assume_init() };
    let bytes = |blocks| (u128::from(stats.f_frsize) * u128::from(blocks)).min(u128::from(JS_MAX)) as u64;
    let (system, kind) = volume_type(path.as_c_str());
    Ok(FileVolume { label: "/".into(), free: Some(bytes(stats.f_bavail)), total: Some(bytes(stats.f_blocks)), name: None, system, kind: Some(kind) })
}

pub fn places() -> Vec<(PlaceKind, PathBuf)> {
    // Android shows an app nothing of "/".
    let android = cfg!(target_os = "android");
    let mut places = if android { Vec::new() } else { vec![(PlaceKind::Drive, PathBuf::from("/"))] };
    if let Some(home) = crate::platform::files_home() {
        let downloads = home.join(if android { "Download" } else { "Downloads" });
        // Where received files go.
        #[cfg(target_os = "linux")]
        let downloads = crate::platform::linux::download_folder().unwrap_or(downloads);
        places.splice(0..0, [
            (PlaceKind::Home, home.clone()),
            (PlaceKind::Desktop, home.join("Desktop")),
            (PlaceKind::Downloads, downloads),
            (PlaceKind::Documents, home.join("Documents")),
        ]);
    }
    places
}

pub fn open_child(parent: &File, name: &OsStr, flags: libc::c_int) -> io::Result<File> {
    use std::os::fd::FromRawFd;
    let name = CString::new(name.as_bytes())?;
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags | libc::O_CLOEXEC, 0o600) };
    if fd < 0 { Err(io::Error::last_os_error()) } else { Ok(unsafe { File::from_raw_fd(fd) }) }
}

pub fn pin_child_dir(parent: &File, name: &OsStr) -> io::Result<File> {
    open_child(parent, name, libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_RDONLY)
}

pub fn stage_at(parent: &File, name: &OsStr) -> io::Result<File> {
    open_child(parent, name, libc::O_RDWR | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW)
}

pub fn replace_at(from: &File, source: &OsStr, to: &File, target: &OsStr, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    let source = CString::new(source.as_bytes())?;
    let target = CString::new(target.as_bytes())?;
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    if unsafe { libc::renameat(from.as_raw_fd(), source.as_ptr(), to.as_raw_fd(), target.as_ptr()) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

pub fn make_child_dir(parent: &File, name: &OsStr, reuse: bool, allowed: &dyn Fn() -> bool) -> io::Result<File> {
    let raw = CString::new(name.as_bytes())?;
    // Resolve the child against the open parent and refuse symlinks.
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    if unsafe { libc::mkdirat(parent.as_raw_fd(), raw.as_ptr(), 0o777) } < 0 {
        let error = io::Error::last_os_error();
        if !reuse || error.kind() != io::ErrorKind::AlreadyExists { return Err(error); }
    }
    pin_child_dir(parent, name)
}

struct Directory(*mut libc::DIR);

impl Drop for Directory {
    fn drop(&mut self) {
        // This handle came from opendir and is owned by Directory.
        unsafe { libc::closedir(self.0) };
    }
}

/// Read only the directory's names and type hints. DT_UNKNOWN stays in name order
/// with the other entries instead of requiring a metadata call during the scan.
pub fn read_names(path: &Path, mut visit: impl FnMut(&OsStr, bool) -> io::Result<()>) -> io::Result<()> {
    let path = CString::new(path.as_os_str().as_bytes())?;
    let dir = unsafe { libc::opendir(path.as_ptr()) };
    if dir.is_null() {
        return Err(io::Error::last_os_error());
    }
    let dir = Directory(dir);
    loop {
        // readdir leaves errno unchanged at EOF. Its entry is valid until the next call.
        #[cfg(target_os = "linux")]
        let errno = unsafe { libc::__errno_location() };
        #[cfg(target_os = "macos")]
        let errno = unsafe { libc::__error() };
        #[cfg(target_os = "android")]
        let errno = unsafe { libc::__errno() };
        let entry = unsafe {
            *errno = 0;
            libc::readdir(dir.0)
        };
        if entry.is_null() {
            return match unsafe { *errno } {
                0 => Ok(()),
                code => Err(io::Error::from_raw_os_error(code)),
            };
        }
        let name = unsafe { CStr::from_ptr(std::ptr::addr_of!((*entry).d_name).cast()) }.to_bytes();
        if !matches!(name, b"." | b"..") {
            visit(OsStr::from_bytes(name), unsafe { (*entry).d_type } == libc::DT_DIR)?;
        }
    }
}

pub fn mode(meta: &Metadata) -> Option<u32> {
    Some(meta.mode() & 0o7777)
}

pub type Owners = HashMap<u32, String>;

pub fn owner_for(meta: &Metadata, owners: &mut Owners) -> Option<String> {
    Some(owners.entry(meta.uid()).or_insert_with_key(|&uid| owner(uid)).clone())
}

pub fn attributes(_: &Metadata) -> Option<Vec<String>> { None }

fn owner(uid: u32) -> String {
    let mut entry = std::mem::MaybeUninit::<libc::passwd>::uninit();
    let mut found = std::ptr::null_mut();
    let mut buf = vec![0u8; 1024];
    loop {
        // getpwuid_r stores the entry and its strings in the supplied buffers.
        let rc = unsafe { libc::getpwuid_r(uid, entry.as_mut_ptr(), buf.as_mut_ptr().cast(), buf.len(), &mut found) };
        if rc == 0 && !found.is_null() {
            // On success the entry is filled in; its name points into `buf`.
            let name = unsafe { entry.assume_init() }.pw_name;
            if name.is_null() {
                return uid.to_string();
            }
            return unsafe { CStr::from_ptr(name) }.to_string_lossy().into_owned();
        }
        if rc != libc::ERANGE {
            return uid.to_string();
        }
        buf.resize(buf.len() * 2, 0);
    }
}

pub fn modified(meta: &Metadata) -> i64 {
    meta.mtime()
}

pub fn lock_exclusive(file: &File) -> io::Result<()> {
    let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if rc == 0 { return Ok(()); }
    match io::Error::last_os_error() {
        // The storage a phone's apps share has no locks: nothing else can hold one there.
        error if error.raw_os_error() == Some(libc::ENOSYS) => Ok(()),
        error => Err(error),
    }
}

pub type Identity = (u64, u64);

pub fn identity(file: &File) -> io::Result<Identity> {
    let meta = file.metadata()?;
    Ok((meta.dev(), meta.ino()))
}

pub fn owned(_: &File, meta: &Metadata) -> bool {
    // The files a phone's apps share belong to Android itself, whichever app wrote them.
    cfg!(target_os = "android") || meta.uid() == unsafe { libc::geteuid() }
}

pub fn name_bytes(name: &OsStr) -> Cow<'_, [u8]> { Cow::Borrowed(name.as_bytes()) }

pub fn name_from_bytes(bytes: Vec<u8>) -> Option<OsString> { Some(OsString::from_vec(bytes)) }

pub fn valid_component(name: &OsStr) -> bool {
    let bytes = name.as_bytes();
    !matches!(bytes, b"" | b"." | b"..") && !bytes.contains(&b'/') && !bytes.contains(&0)
}

pub fn canonical_name(name: &OsStr) -> Cow<'_, OsStr> { Cow::Borrowed(name) }

pub fn valid_name(name: &str) -> bool {
    valid_component(OsStr::new(name)) && !name.contains('\\') && name.len() <= 255
}

pub fn directory(parts: &[OsString]) -> Option<PathBuf> {
    let mut path = PathBuf::from("/");
    for part in parts {
        if !valid_component(part) { return None; }
        path.push(part);
    }
    Some(path)
}

pub fn path_parts(path: &Path) -> Vec<OsString> {
    path.components().filter_map(|part| match part {
        Component::Normal(name) => Some(name.to_os_string()),
        _ => None,
    }).collect()
}

pub fn roots() -> io::Result<Vec<OsString>> { Err(io::ErrorKind::Unsupported.into()) }

pub fn is_link(meta: &Metadata) -> bool { meta.is_symlink() }
pub fn is_regular(meta: &Metadata) -> bool { meta.is_file() }

pub fn remove_entry(path: &Path) -> io::Result<()> {
    if std::fs::symlink_metadata(path)?.is_dir() { std::fs::remove_dir(path) }
    else { std::fs::remove_file(path) }
}

pub fn remove_checked(parent: &File, name: &OsStr, expected: Identity, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    use std::mem::MaybeUninit;
    let name = CString::new(name.as_bytes())?;
    let fd = parent.as_raw_fd();
    let mut stat = MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstatat(fd, name.as_ptr(), stat.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let stat = unsafe { stat.assume_init() };
    if (stat.st_dev as u64, stat.st_ino as u64) != expected {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let flags = if (stat.st_mode & libc::S_IFMT) == libc::S_IFDIR { libc::AT_REMOVEDIR } else { 0 };
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    if unsafe { libc::unlinkat(fd, name.as_ptr(), flags) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

pub fn discard_partial(file: &File, folder: &File, name: &OsStr) {
    if let Ok(id) = identity(file) {
        let _ = remove_checked(folder, name, id, &|| true);
    }
}

#[cfg(all(test, target_os = "macos"))]
pub fn replace(from: &Path, to: &Path) -> io::Result<()> { std::fs::rename(from, to) }
