//! What file transfer needs from macOS: the Downloads folder and private files.

use std::fs;
use std::io;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};

use objc2::rc::autoreleasepool;
use objc2_foundation::{NSFileManager, NSSearchPathDirectory, NSSearchPathDomainMask};

use crate::platform::Desk;
use crate::transfer::Host;

pub struct Files;

impl Files {
    pub fn new() -> Self {
        Files
    }
}

impl Host for Files {
    fn locked(&mut self) -> bool {
        super::desk::current() != Desk::Default
    }

    fn downloads(&mut self) -> Option<PathBuf> {
        autoreleasepool(|_| {
            NSFileManager::defaultManager()
                .URLsForDirectory_inDomains(NSSearchPathDirectory::DownloadsDirectory, NSSearchPathDomainMask::UserDomainMask)
                .firstObject()?
                .to_file_path()
        })
    }

    fn make_folder(&mut self, dir: &Path) -> io::Result<()> {
        match fs::DirBuilder::new().mode(0o700).create(dir) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && fs::symlink_metadata(dir)?.is_dir() => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// The host already runs as the signed-in user.
    fn as_user<T>(&mut self, f: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
        f()
    }
}
