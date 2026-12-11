//! Terminal and state-directory operations shared by the Unix hosts.
pub(super) mod programs;
pub(super) mod file_metadata;

use std::fs::{File, OpenOptions};
use std::io;
use std::mem::MaybeUninit;
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

pub(crate) fn terminal_hostname() -> Option<String> {
    let mut name = [0; 256];
    // OSC 7 reports the network hostname, which can differ from the name shown in Settings.
    if unsafe { libc::gethostname(name.as_mut_ptr().cast(), name.len()) } != 0 { return None; }
    let name = std::ffi::CStr::from_bytes_until_nul(&name).ok()?.to_str().ok()?;
    (!name.is_empty()).then(|| name.to_owned())
}

/// Hold this file open for as long as the host owns its state directory.
#[cfg(target_os = "macos")]
pub(super) fn lock_host() -> anyhow::Result<File> {
    const RELAUNCH_LOCK_BUDGET: std::time::Duration = std::time::Duration::from_secs(5);
    let file = open_host_lock(&crate::config::dir()?, false)?;
    // A relaunch can arrive while the previous process is still exiting.
    super::lock_wait::wait_for_lock(|| try_lock_host(&file), RELAUNCH_LOCK_BUDGET)?;
    Ok(file)
}

pub(super) fn open_host_lock(dir: &Path, read: bool) -> io::Result<File> {
    OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(read)
        .write(true)
        .mode(0o600)
        .open(dir.join("host.lock"))
}

pub(super) fn try_lock_host(file: &File) -> io::Result<()> {
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// Turn off echo for one read from terminal stdin and restore its settings afterwards.
pub fn without_echo<T>(read: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
    let fd = libc::STDIN_FILENO;
    let mut original = MaybeUninit::uninit();
    let original = unsafe {
        if libc::tcgetattr(fd, original.as_mut_ptr()) != 0 {
            return Err(io::Error::last_os_error());
        }
        original.assume_init()
    };
    let mut hidden = original;
    hidden.c_lflag &= !(libc::ECHO | libc::ECHONL);
    if unsafe { libc::tcsetattr(fd, libc::TCSANOW, &hidden) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let result = read();
    if unsafe { libc::tcsetattr(fd, libc::TCSANOW, &original) } != 0 {
        return Err(io::Error::last_os_error());
    }
    result
}
