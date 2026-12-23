//! Third-party pieces fetched on demand: pinned by version, URL and SHA-256, verified before use,
//! never shipped with Deskway. Nothing here is signed by or for the project; WebDriverAgent is
//! built and signed on the user's own Mac with the user's own Apple account.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::error::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Artifact {
    /// The file name it is stored under.
    pub name: &'static str,
    pub url: &'static str,
    /// Lower-case hex.
    pub sha256: &'static str,
    /// SPDX identifier of the license of what the file contains.
    pub license: &'static str,
}

/// appium/WebDriverAgent v16.15.3 (2026-10-16), the source archive GitHub generates for the tag.
pub const WDA_SOURCE: Artifact = Artifact {
    name: "WebDriverAgent-16.15.3.zip",
    url: "https://github.com/appium/WebDriverAgent/archive/refs/tags/v16.15.3.zip",
    sha256: "df5683539fe4f051756408fb2468c8e960ede5e55eb01dd4be1e86961e48afab",
    license: "BSD-3-Clause",
};

/// The folder the WDA archive unpacks to; it holds `WebDriverAgent.xcodeproj`.
const WDA_SOURCE_DIR: &str = "WebDriverAgent-16.15.3";

/// No pinned download is larger than this; a longer response is refused.
const MAX_DOWNLOAD: u64 = 256 << 20;

/// The file for `artifact` in `dir`, downloaded and checked if it is not there yet. A file whose
/// checksum does not match is replaced; a download that does not match is deleted.
pub fn fetch(artifact: &Artifact, dir: &Path) -> Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let path = dir.join(artifact.name);
    if path.is_file() && sha256_file(&path)? == artifact.sha256 {
        return Ok(path);
    }
    let part = dir.join(format!("{}.part", artifact.name));
    let result = download(artifact, &part);
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result?;
    fs::rename(&part, &path)?;
    Ok(path)
}

fn download(artifact: &Artifact, to: &Path) -> Result<()> {
    let tls = native_tls::TlsConnector::new().map_err(|e| Error::Transport(e.to_string()))?;
    // Downloads go out through the machine's proxy settings, like a browser's would.
    let agent = ureq::AgentBuilder::new().try_proxy_from_env(true).tls_connector(Arc::new(tls)).timeout_connect(Duration::from_secs(30)).timeout_read(Duration::from_secs(60)).build();
    let response = agent.get(artifact.url).call().map_err(|e| Error::Transport(format!("{}: {e}", artifact.url)))?;
    let mut body = response.into_reader().take(MAX_DOWNLOAD + 1);
    let mut file = fs::File::create(to)?;
    let mut hash = Sha256::new();
    let mut total = 0u64;
    let mut buf = vec![0u8; 64 << 10];
    loop {
        let n = body.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > MAX_DOWNLOAD {
            return Err(Error::Protocol(format!("{} is larger than {MAX_DOWNLOAD} bytes", artifact.name)));
        }
        hash.update(&buf[..n]);
        file.write_all(&buf[..n])?;
    }
    file.sync_all()?;
    let actual = format!("{:x}", hash.finalize());
    if actual != artifact.sha256 {
        return Err(Error::Checksum { name: artifact.name, expected: artifact.sha256, actual });
    }
    Ok(())
}

fn sha256_file(path: &Path) -> Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut fs::File::open(path)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

/// Unpacks a zip archive into `dest`. Entries that would land outside `dest` are refused, and
/// Unix permissions (the executable bit of a tool) are kept.
pub fn unpack_zip(archive: &Path, dest: &Path) -> Result<()> {
    let mut zip = zip::ZipArchive::new(fs::File::open(archive)?).map_err(|e| Error::Protocol(format!("{}: {e}", archive.display())))?;
    zip.extract(dest).map_err(|e| Error::Protocol(format!("{}: {e}", archive.display())))
}

/// WebDriverAgent's source, fetched, checked and unpacked under `dir`. Returns the folder that
/// holds `WebDriverAgent.xcodeproj`.
pub fn wda_source(dir: &Path) -> Result<PathBuf> {
    let project = dir.join(WDA_SOURCE_DIR);
    if project.join("WebDriverAgent.xcodeproj").is_dir() {
        return Ok(project);
    }
    let archive = fetch(&WDA_SOURCE, dir)?;
    unpack_zip(&archive, dir)?;
    if !project.join("WebDriverAgent.xcodeproj").is_dir() {
        return Err(Error::Protocol(format!("{} has no {WDA_SOURCE_DIR}/WebDriverAgent.xcodeproj", WDA_SOURCE.name)));
    }
    Ok(project)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{FakeServer, Reply};

    fn served(bytes: &'static [u8]) -> FakeServer {
        FakeServer::start(move |_| Reply::Stream("application/zip", vec![bytes.to_vec()]))
    }

    fn artifact(url: String, sha256: &'static str) -> Artifact {
        Artifact { name: "thing.bin", url: Box::leak(url.into_boxed_str()), sha256, license: "MIT" }
    }

    #[test]
    fn a_download_is_kept_only_when_its_checksum_matches() {
        let dir = tempfile::tempdir().unwrap();
        let server = served(b"pinned bytes");
        let pinned = format!("{:x}", Sha256::digest(b"pinned bytes"));
        let good = artifact(format!("{}/thing.bin", server.url()), Box::leak(pinned.into_boxed_str()));
        let path = fetch(&good, dir.path()).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"pinned bytes");
        // A second fetch reuses the checked file, so a server that is gone does not matter.
        drop(server);
        assert_eq!(fetch(&good, dir.path()).unwrap(), path);

        // The same name pinned to other bytes: the stored file is not trusted and the download
        // that does not match is thrown away.
        let server = served(b"tampered bytes");
        let other = artifact(format!("{}/thing.bin", server.url()), "0000000000000000000000000000000000000000000000000000000000000000");
        let err = fetch(&other, dir.path()).unwrap_err();
        assert!(matches!(err, Error::Checksum { .. }), "{err:?}");
        assert!(!dir.path().join("thing.bin.part").exists());
    }

    #[test]
    fn zips_unpack_inside_their_folder_only() {
        let dir = tempfile::tempdir().unwrap();
        let write = |name: &str, entries: &[(&str, &[u8])]| {
            let path = dir.path().join(name);
            let mut w = zip::ZipWriter::new(fs::File::create(&path).unwrap());
            for (entry, data) in entries {
                w.start_file(*entry, zip::write::SimpleFileOptions::default().unix_permissions(0o755)).unwrap();
                w.write_all(data).unwrap();
            }
            w.finish().unwrap();
            path
        };
        let good = write("good.zip", &[("WebDriverAgent-16.15.3/WebDriverAgent.xcodeproj/project.pbxproj", b"// pbx"), ("ios", b"\x7fELF")]);
        let out = dir.path().join("out");
        unpack_zip(&good, &out).unwrap();
        assert_eq!(fs::read(out.join("ios")).unwrap(), b"\x7fELF");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(out.join("ios")).unwrap().permissions().mode() & 0o111, 0o111);
        }
        let evil = write("evil.zip", &[("../escaped", b"x")]);
        let _ = unpack_zip(&evil, &dir.path().join("evil-out"));
        assert!(!dir.path().join("escaped").exists());
    }
}
