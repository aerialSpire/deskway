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
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{bail, ensure, Context, Result};

/// The text Cisco's licence requires where the use of its binary is controlled.
pub const NOTICE: &str = "OpenH264 Video Codec provided by Cisco Systems, Inc.";

/// One of Cisco's builds: its file on Cisco's server and the SHA-256 of the download and of
/// the library in it.
struct Build {
    file: &'static str,
    archive: &'static str,
    library: &'static str,
}

const SERVER: &str = "https://ciscobinary.openh264.org/";

#[cfg(target_arch = "x86_64")]
const BUILD: Option<Build> = Some(Build {
    file: "libopenh264-2.7.0-linux64.8.so",
    archive: "44ad0dd2c5af2bac84d26f89f2eb4e268708b8739323d15d33837f7221ce4980",
    library: "1522f873a482923c5ec018a4415e1866898197528828c50f90fd300c94620df3",
});
#[cfg(target_arch = "aarch64")]
const BUILD: Option<Build> = Some(Build {
    file: "libopenh264-2.7.0-linux-arm64.8.so",
    archive: "74c7a1d02003d80daf2b4bc7bbb02f73e5548debd4c158b495e1f83d80ebd136",
    library: "9ac664b0154fd0868491c2a904397b8a05779874c0603b8b1f16ad15de1ffd82",
});
#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
const BUILD: Option<Build> = None;

/// The compressed library is about 0.7 MB; anything far larger is not it.
const DOWNLOAD_MAX: u64 = 8 << 20;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);

/// The checked library, once the desktop has installed it.
static LIBRARY: Mutex<Option<PathBuf>> = Mutex::new(None);

fn sha256(bytes: &[u8]) -> String {
    wire::crypto::hex(&wire::crypto::sha256(bytes))
}

/// The library out of a download, both checked against their pinned checksums.
fn unpack(archive: &[u8], archive_sha: &str, library_sha: &str) -> Result<Vec<u8>> {
    ensure!(sha256(archive) == archive_sha, "the download from Cisco does not match its checksum");
    let mut library = Vec::new();
    bzip2::read::BzDecoder::new(archive).take(4 * DOWNLOAD_MAX).read_to_end(&mut library).context("unpack the download from Cisco")?;
    ensure!(sha256(&library) == library_sha, "the library from Cisco does not match its checksum");
    Ok(library)
}

/// Whether `path` holds the pinned library.
fn installed(path: &Path, build: &Build) -> bool {
    std::fs::read(path).is_ok_and(|bytes| sha256(&bytes) == build.library)
}

/// Makes the library available from `dir`, downloading Cisco's build there when it is
/// missing or not the pinned one. Without it the desktop cannot start.
pub fn install(dir: &Path) -> Result<()> {
    let Some(build) = BUILD else { bail!("Cisco provides no OpenH264 build for this processor") };
    let path = dir.join(build.file);
    if !installed(&path, &build) {
        let url = format!("{SERVER}{}.bz2", build.file);
        eprintln!("virtual desktop: downloading {NOTICE} ({url})");
        // The service's proxy settings apply: this is the one request to the public internet.
        let agent = ureq::builder()
            .timeout(DOWNLOAD_TIMEOUT)
            .https_only(true)
            .try_proxy_from_env(true)
            .tls_connector(Arc::new(native_tls::TlsConnector::new()?))
            .build();
        let response = agent.get(&url).call().with_context(|| format!("download {url}"))?;
        let mut archive = Vec::new();
        response.into_reader().take(DOWNLOAD_MAX).read_to_end(&mut archive).with_context(|| format!("download {url}"))?;
        let library = unpack(&archive, build.archive, build.library)?;
        std::fs::create_dir_all(dir)?;
        let partial = dir.join(format!("{}.partial", build.file));
        std::fs::write(&partial, library)?;
        std::fs::rename(&partial, &path)?;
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
    fn only_a_download_matching_both_checksums_is_unpacked() {
        let library = b"a library".to_vec();
        let archive = compressed(&library);
        let (a, l) = (sha256(&archive), sha256(&library));
        assert_eq!(unpack(&archive, &a, &l).unwrap(), library);
        assert!(unpack(&archive, &l, &l).is_err(), "another download");
        assert!(unpack(&archive, &a, &a).is_err(), "another library inside");
        assert!(unpack(b"not bzip2", &sha256(b"not bzip2"), &l).is_err());
    }

    #[test]
    fn the_pinned_build_is_this_processors() {
        let build = BUILD.expect("Linux hosts are x86-64 or ARM64");
        assert!(build.file.starts_with("libopenh264-2.7.0-linux") && build.file.ends_with(".8.so"));
        assert_eq!((build.archive.len(), build.library.len()), (64, 64));
        assert!(!is_installed(Path::new("/nonexistent")));
    }
}
