//! Linux no-replace rename and file descriptors pinned through procfs.

pub use crate::platform::unix::file_metadata::*;

use std::ffi::{CStr, CString, OsStr, OsString};
use std::fs::{File, OpenOptions};
use std::io;
use std::os::fd::{AsRawFd, RawFd};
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
    rename_free(libc::AT_FDCWD, from.as_os_str(), libc::AT_FDCWD, to.as_os_str())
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
    let folder = parent.as_raw_fd();
    let swapped = rename_with(folder, displaced, folder, to, EXCHANGE)
        .or_else(|error| if takes_no_flags(&error) { swap_in_steps(folder, displaced, to, from) } else { Err(error) });
    if let Err(error) = swapped {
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
    rename_free(from.as_raw_fd(), name, to.as_raw_fd(), target)
}

/// Renames to a name nothing has. Linux checks that and renames in one operation.
fn rename_free(from: RawFd, name: &OsStr, to: RawFd, target: &OsStr) -> io::Result<()> {
    rename_with(from, name, to, target, NOREPLACE)
        .or_else(|error| if takes_no_flags(&error) { rename_looked_up(from, name, to, target) } else { Err(error) })
}

/// Some file systems take a plain rename only, such as the storage a phone's apps share.
fn takes_no_flags(error: &io::Error) -> bool { error.raw_os_error() == Some(libc::EINVAL) }

/// [`rename_free`] where the look and the rename are two operations.
fn rename_looked_up(from: RawFd, name: &OsStr, to: RawFd, target: &OsStr) -> io::Result<()> {
    let path = CString::new(target.as_encoded_bytes())?;
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstatat(to, path.as_ptr(), stat.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) } == 0 {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    match io::Error::last_os_error() {
        error if error.kind() == io::ErrorKind::NotFound => rename_with(from, name, to, target, 0),
        error => Err(error),
    }
}

/// Gives `new` and `current` each other's names by way of the free name `spare`.
fn swap_in_steps(folder: RawFd, new: &OsStr, current: &OsStr, spare: &OsStr) -> io::Result<()> {
    rename_looked_up(folder, current, folder, spare)?;
    if let Err(error) = rename_looked_up(folder, new, folder, current) {
        let _ = rename_looked_up(folder, spare, folder, current);
        return Err(error);
    }
    rename_looked_up(folder, spare, folder, new)
}

fn rename_with(from: RawFd, name: &OsStr, to: RawFd, target: &OsStr, flags: libc::c_uint) -> io::Result<()> {
    let name = CString::new(name.as_encoded_bytes())?;
    let target = CString::new(target.as_encoded_bytes())?;
    let rc = unsafe { libc::renameat2(from, name.as_ptr(), to, target.as_ptr(), flags) };
    if rc == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
}

pub fn same_mount(parent: &File, child: &File) -> io::Result<bool> {
    // Told by every kernel; statx has it only since Linux 5.8, which many phones are older than.
    fn mount_id(file: &File) -> io::Result<u64> {
        std::fs::read_to_string(format!("/proc/self/fdinfo/{}", file.as_raw_fd()))?
            .lines()
            .find_map(|line| line.strip_prefix("mnt_id:")?.trim().parse().ok())
            .ok_or(io::ErrorKind::Unsupported.into())
    }
    Ok(mount_id(parent)? == mount_id(child)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_takes_plain_renames_only_keeps_what_is_there() {
        let dir = tempfile::tempdir().unwrap();
        let folder = pin_directory(dir.path()).unwrap();
        let fd = folder.as_raw_fd();
        let name = OsStr::new;
        let put = |name: &str| std::fs::write(dir.path().join(name), name).unwrap();
        let says = |name: &str| std::fs::read_to_string(dir.path().join(name)).ok();
        put("new");
        put("old");
        assert_eq!(rename_looked_up(fd, name("new"), fd, name("old")).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!((says("new").as_deref(), says("old").as_deref()), (Some("new"), Some("old")));
        swap_in_steps(fd, name("new"), name("old"), name("spare")).unwrap();
        assert_eq!((says("new").as_deref(), says("old").as_deref(), says("spare")), (Some("old"), Some("new"), None));
        assert!(swap_in_steps(fd, name("gone"), name("old"), name("spare")).is_err());
        assert_eq!((says("old").as_deref(), says("spare")), (Some("new"), None), "put back when the other is gone");
    }

    #[test]
    fn a_mount_is_told_from_the_one_it_lies_in() {
        let open = |path: &str| pin(Path::new(path)).unwrap();
        assert!(same_mount(&open("/proc"), &open("/proc/self")).unwrap());
        assert!(!same_mount(&open("/"), &open("/proc")).unwrap());
    }
}
