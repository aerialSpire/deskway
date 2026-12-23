//! Cisco's OpenH264 library, the H.264 encoder of the virtual desktop.
//!
//! Cisco pays the H.264 patent royalties for its own build only, and only when each computer
//! downloads that build itself (http://www.openh264.org/BINARY_LICENSE.txt, kept in
//! `third_party/openh264`). So the host neither contains nor ships it: the desktop downloads
//! the build pinned here from Cisco when it starts, checks both checksums, and loads it only
//! while it encodes. Wherever the person turns the desktop on, [`NOTICE`] must be shown.
//!
//! The version is the one whose headers the `openh264` crate was generated from (2.7.0, ABI 8).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use anyhow::{bail, ensure, Context, Result};
use artifact::Artifact;

/// The text Cisco's licence requires where the use of its binary is controlled.
pub const NOTICE: &str = "OpenH264 Video Codec provided by Cisco Systems, Inc.";

/// One of Cisco's builds: the compressed download, and the file name and SHA-256 of the library
/// in it.
struct Build {
    download: Artifact,
    file: &'static str,
    library: &'static str,
}

#[cfg(target_arch = "x86_64")]
const BUILD: Option<Build> = Some(Build {
    download: Artifact {
        name: "libopenh264-2.7.0-linux64.8.so.bz2",
        url: "https://ciscobinary.openh264.org/libopenh264-2.7.0-linux64.8.so.bz2",
        sha256: "44ad0dd2c5af2bac84d26f89f2eb4e268708b8739323d15d33837f7221ce4980",
    },
    file: "libopenh264-2.7.0-linux64.8.so",
    library: "1522f873a482923c5ec018a4415e1866898197528828c50f90fd300c94620df3",
});
#[cfg(target_arch = "aarch64")]
const BUILD: Option<Build> = Some(Build {
    download: Artifact {
        name: "libopenh264-2.7.0-linux-arm64.8.so.bz2",
        url: "https://ciscobinary.openh264.org/libopenh264-2.7.0-linux-arm64.8.so.bz2",
        sha256: "74c7a1d02003d80daf2b4bc7bbb02f73e5548debd4c158b495e1f83d80ebd136",
    },
    file: "libopenh264-2.7.0-linux-arm64.8.so",
    library: "9ac664b0154fd0868491c2a904397b8a05779874c0603b8b1f16ad15de1ffd82",
});
#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
const BUILD: Option<Build> = None;

/// The library is about 1.5 MB; a download that unpacks to far more is not it.
const LIBRARY_MAX: u64 = 32 << 20;

/// The checked library, once the desktop has installed it.
static LIBRARY: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The library out of a checked download, checked against its own pinned checksum.
fn unpack(archive: &[u8], library_sha: &str) -> Result<Vec<u8>> {
    let mut library = Vec::new();
    bzip2::read::BzDecoder::new(archive).take(LIBRARY_MAX).read_to_end(&mut library).context("unpack the download from Cisco")?;
    ensure!(artifact::sha256(&library) == library_sha, "the library from Cisco does not match its checksum");
    Ok(library)
}

/// Whether `path` holds the pinned library.
fn installed(path: &Path, build: &Build) -> bool {
    std::fs::read(path).is_ok_and(|bytes| artifact::sha256(&bytes) == build.library)
}

/// Makes the library available from `dir`, downloading Cisco's build there when it is
/// missing or not the pinned one. Without it the desktop cannot start.
pub fn install(dir: &Path) -> Result<()> {
    let Some(build) = BUILD else { bail!("Cisco provides no OpenH264 build for this processor") };
    let path = dir.join(build.file);
    if !installed(&path, &build) {
        eprintln!("virtual desktop: downloading {NOTICE} ({})", build.download.url);
        let archive = build.download.fetch(dir)?;
        let library = unpack(&std::fs::read(&archive)?, build.library)?;
        let partial = dir.join(format!("{}.partial", build.file));
        std::fs::write(&partial, library)?;
        std::fs::rename(&partial, &path)?;
        let _ = std::fs::remove_file(&archive);
    }
    *LIBRARY.lock().unwrap() = Some(path);
    Ok(())
}

/// Whether the pinned library is in `dir` now.
pub fn is_installed(dir: &Path) -> bool {
    BUILD.is_some_and(|build| installed(&dir.join(build.file), &build))
}

/// The library to load, checked again as it is loaded (the `openh264` crate loads only builds
/// it knows by checksum).
pub fn api() -> Result<openh264::OpenH264API> {
    let path = LIBRARY.lock().unwrap().clone().context("Cisco's OpenH264 is not installed; start the virtual desktop")?;
    openh264::OpenH264API::from_blob_path(&path).with_context(|| format!("load {}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn compressed(data: &[u8]) -> Vec<u8> {
        let mut e = bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::fast());
        e.write_all(data).unwrap();
        e.finish().unwrap()
    }

    #[test]
    fn only_the_pinned_library_is_unpacked() {
        let library = b"a library".to_vec();
        let archive = compressed(&library);
        let pinned = artifact::sha256(&library);
        assert_eq!(unpack(&archive, &pinned).unwrap(), library);
        assert!(unpack(&compressed(b"another library"), &pinned).is_err());
        assert!(unpack(b"not bzip2", &pinned).is_err());
    }

    #[test]
    fn the_pinned_build_is_this_processors() {
        let build = BUILD.expect("Linux hosts are x86-64 or ARM64");
        assert_eq!(build.download.name, format!("{}.bz2", build.file));
        assert!(build.download.url.ends_with(build.download.name));
        assert!(!is_installed(Path::new("/nonexistent")));
    }
}
