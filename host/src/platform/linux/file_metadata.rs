//! Linux no-replace rename and file descriptors pinned through procfs.

pub use crate::platform::unix::file_metadata::*;

use std::ffi::{CStr, CString, OsStr, OsString};
use std::fs::{File, OpenOptions};
use std::io;
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

// renameat2 takes c_uint flags; libc declares them as c_uint on Linux and c_int on Android.
#[allow(clippy::unnecessary_cast)]
const NOREPLACE: libc::c_uint = libc::RENAME_NOREPLACE as libc::c_uint;
#[allow(clippy::unnecessary_cast)]
const EXCHANGE: libc::c_uint = libc::RENAME_EXCHANGE as libc::c_uint;

/// The file system of the mount holding `path`, from the kernel's mount table, and the kind of volume it makes.
pub fn volume_type(path: &CStr) -> (Option<String>, wire::file_manager::VolumeKind) {
    let system = std::fs::read_to_string("/proc/self/mountinfo").ok()
        .and_then(|table| crate::platform::volume::mount_system(&table, path.to_bytes()));
    let kind = system.as_deref().map_or(wire::file_manager::VolumeKind::Local, crate::platform::volume::kind_of);
    (system, kind)
}

pub fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    let from = CString::new(from.as_os_str().as_encoded_bytes())?;
    let to = CString::new(to.as_os_str().as_encoded_bytes())?;
    // Linux checks destination existence and renames in one operation.
    let rc = unsafe {
        libc::renameat2(libc::AT_FDCWD, from.as_ptr(), libc::AT_FDCWD, to.as_ptr(), NOREPLACE)
    };
    if rc == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
}

/// Pin the object without opening a device, following a link, or waiting for a FIFO.
pub fn pin(path: &Path) -> io::Result<File> {
    OpenOptions::new().read(true).custom_flags(libc::O_PATH | libc::O_NOFOLLOW).open(path)
}

pub fn pinned_path(file: &File) -> io::Result<PathBuf> {
    Ok(PathBuf::from(format!("/proc/self/fd/{}", file.as_raw_fd())))
}


pub fn entry_name(path: &Path) -> io::Result<OsString> {
    path.file_name().map(OsStr::to_os_string).ok_or(io::ErrorKind::InvalidInput.into())
}


pub fn pin_directory(path: &Path) -> io::Result<File> {
    let folder = pin(path)?;
    if !folder.metadata()?.is_dir() { return Err(io::ErrorKind::NotADirectory.into()); }
    Ok(folder)
}

pub fn open_pinned(file: &File) -> io::Result<File> { File::open(pinned_path(file)?) }

pub fn open_folder(_: &Path) -> io::Result<()> { Err(io::ErrorKind::Unsupported.into()) }
pub fn reveal_entry(_: &Path) -> io::Result<()> { Err(io::ErrorKind::Unsupported.into()) }
pub fn open_default(_: &Path, _: Identity) -> io::Result<()> { Err(io::ErrorKind::Unsupported.into()) }

pub fn trash_available(_: &Path) -> bool { false }

pub fn trash(_: &Path, _: Identity, _: &dyn Fn() -> bool) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}


pub fn replace_preserving(parent: &File, from: &OsStr, to: &OsStr, displaced: &OsStr) -> io::Result<()> {
    rename_at(parent, from, parent, displaced, &|| true)?;
    if let Err(error) = rename_with(parent, displaced, parent, to, EXCHANGE) {
        let _ = rename_at(parent, displaced, parent, from, &|| true);
        return Err(error);
    }
    Ok(())
}


pub fn pin_child(parent: &File, name: &OsStr) -> io::Result<File> {
    open_child(parent, name, libc::O_PATH | libc::O_NOFOLLOW)
}

pub fn rename_at(from: &File, name: &OsStr, to: &File, target: &OsStr, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    rename_with(from, name, to, target, NOREPLACE)
}

fn rename_with(from: &File, name: &OsStr, to: &File, target: &OsStr, flags: libc::c_uint) -> io::Result<()> {
    let name = CString::new(name.as_encoded_bytes())?;
    let target = CString::new(target.as_encoded_bytes())?;
    let rc = unsafe { libc::renameat2(from.as_raw_fd(), name.as_ptr(), to.as_raw_fd(), target.as_ptr(), flags) };
    if rc == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
}

pub fn same_mount(parent: &File, child: &File) -> io::Result<bool> {
    fn mount_id(file: &File) -> io::Result<u64> {
        let mut stat = std::mem::MaybeUninit::<libc::statx>::zeroed();
        let result = unsafe {
            libc::statx(file.as_raw_fd(), c"".as_ptr(), libc::AT_EMPTY_PATH | libc::AT_SYMLINK_NOFOLLOW,
                libc::STATX_MNT_ID, stat.as_mut_ptr())
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        let stat = unsafe { stat.assume_init() };
        if stat.stx_mask & libc::STATX_MNT_ID == 0 {
            return Err(io::ErrorKind::Unsupported.into());
        }
        Ok(stat.stx_mnt_id)
    }
    Ok(mount_id(parent)? == mount_id(child)?)
}
