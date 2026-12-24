//! Third-party files Deskway does not ship but fetches when a person first needs them: each is
//! pinned by version, URL and SHA-256 and checked before anything uses it.

use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Artifact {
    /// The file name it is stored under.
    pub name: &'static str,
    pub url: &'static str,
    /// Lower-case hex.
    pub sha256: &'static str,
}

#[derive(Debug)]
pub enum Error {
    /// The download did not complete.
    Download { url: &'static str, reason: String },
    /// The file is not the pinned one.
    Checksum { name: &'static str, actual: String },
    /// The archive cannot be unpacked.
    Archive { name: &'static str, reason: String },
    Io(io::Error),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Download { url, reason } => write!(f, "could not download {url}: {reason}"),
            Self::Checksum { name, actual } => write!(f, "{name} does not match its pinned checksum (got {actual}); it was not used"),
            Self::Archive { name, reason } => write!(f, "could not unpack {name}: {reason}"),
            Self::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(e) => Some(e),
            _ => None,
        }
    }
}

impl From<io::Error> for Error {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// No pinned download is larger than this; a longer response is refused.
const MAX_DOWNLOAD: u64 = 256 << 20;

/// The SHA-256 of `bytes` in lower-case hex, as artifacts are pinned.
pub fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

impl Artifact {
    /// The file in `dir` when it is there and is the pinned one. Nothing is fetched.
    pub fn stored(&self, dir: &Path) -> Option<PathBuf> {
        let path = dir.join(self.name);
        let mut hash = Sha256::new();
        io::copy(&mut fs::File::open(&path).ok()?, &mut hash).ok()?;
        (format!("{:x}", hash.finalize()) == self.sha256).then_some(path)
    }

    /// The file in `dir`, downloaded first unless the pinned one is there. A download that does
    /// not match is deleted.
    pub fn fetch(&self, dir: &Path) -> Result<PathBuf> {
        self.alone(dir, || self.fetch_alone(dir))
    }

    /// Runs `work` while nobody else in this process fetches or unpacks this file in `dir`: two
    /// that need it at once would write over each other.
    fn alone<T>(&self, dir: &Path, work: impl FnOnce() -> T) -> T {
        static BUSY: Mutex<BTreeMap<PathBuf, Arc<Mutex<()>>>> = Mutex::new(BTreeMap::new());
        let turn = BUSY.lock().unwrap_or_else(|e| e.into_inner()).entry(dir.join(self.name)).or_default().clone();
        let _turn = turn.lock().unwrap_or_else(|e| e.into_inner());
        work()
    }

    fn fetch_alone(&self, dir: &Path) -> Result<PathBuf> {
        if let Some(path) = self.stored(dir) {
            return Ok(path);
        }
        fs::create_dir_all(dir)?;
        let path = dir.join(self.name);
        let part = dir.join(format!("{}.part", self.name));
        self.download(&part).and_then(|()| Ok(fs::rename(&part, &path)?)).inspect_err(|_| drop(fs::remove_file(&part)))?;
        Ok(path)
    }

    fn download(&self, to: &Path) -> Result<()> {
        let failed = |e: &dyn fmt::Display| Error::Download { url: self.url, reason: e.to_string() };
        let tls = native_tls::TlsConnector::new().map_err(|e| failed(&e))?;
        // Downloads go out through the machine's proxy settings, like a browser's would.
        let agent = ureq::AgentBuilder::new()
            .try_proxy_from_env(true)
            .tls_connector(Arc::new(tls))
            .timeout_connect(Duration::from_secs(30))
            .timeout_read(Duration::from_secs(60))
            .build();
        let mut body = agent.get(self.url).call().map_err(|e| failed(&e))?.into_reader().take(MAX_DOWNLOAD + 1);
        let mut file = fs::File::create(to)?;
        let mut hash = Sha256::new();
        let mut total = 0u64;
        let mut buf = vec![0u8; 64 << 10];
        loop {
            let n = body.read(&mut buf).map_err(|e| failed(&e))?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > MAX_DOWNLOAD {
                return Err(failed(&"the file is too large"));
            }
            hash.update(&buf[..n]);
            file.write_all(&buf[..n])?;
        }
        file.sync_all()?;
        let actual = format!("{:x}", hash.finalize());
        if actual != self.sha256 {
            return Err(Error::Checksum { name: self.name, actual });
        }
        Ok(())
    }

    /// The folder of `dir` a zip archive is unpacked in.
    fn folder(&self, dir: &Path) -> PathBuf {
        dir.join(self.name.trim_end_matches(".zip"))
    }

    /// The unpacked archive's folder in `dir` when it is there. Nothing is fetched.
    pub fn unpacked(&self, dir: &Path) -> Option<PathBuf> {
        Some(self.folder(dir)).filter(|f| f.is_dir())
    }

    /// The unpacked archive's folder in `dir`, fetched and unpacked first unless it is there. The
    /// folder appears whole or not at all, so an interrupted run is simply repeated.
    pub fn unpack(&self, dir: &Path) -> Result<PathBuf> {
        self.alone(dir, || self.unpack_alone(dir))
    }

    fn unpack_alone(&self, dir: &Path) -> Result<PathBuf> {
        if let Some(folder) = self.unpacked(dir) {
            return Ok(folder);
        }
        let archive = self.fetch_alone(dir)?;
        let folder = self.folder(dir);
        let part = dir.join(format!("{}.unpacking", self.name));
        if part.exists() {
            fs::remove_dir_all(&part)?;
        }
        let failed = |e: &dyn fmt::Display| Error::Archive { name: self.name, reason: e.to_string() };
        // Entries that would land outside the folder are refused, and Unix permissions (the
        // executable bit of a tool) are kept.
        zip::ZipArchive::new(fs::File::open(&archive)?).and_then(|mut zip| zip.extract(&part)).map_err(|e| failed(&e))?;
        fs::rename(&part, &folder)?;
        let _ = fs::remove_file(&archive);
        Ok(folder)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Serves `bytes` to `requests` requests on loopback.
    fn serve(bytes: Vec<u8>, requests: usize) -> &'static str {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for _ in 0..requests {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = Vec::new();
                let mut byte = [0u8];
                while !request.ends_with(b"\r\n\r\n") && stream.read(&mut byte).is_ok_and(|n| n == 1) {
                    request.push(byte[0]);
                }
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len());
                let _ = stream.write_all(&bytes);
            }
        });
        Box::leak(url.into_boxed_str())
    }

    fn pinned(name: &'static str, url: &'static str, bytes: &[u8]) -> Artifact {
        Artifact { name, url, sha256: Box::leak(sha256(bytes).into_boxed_str()) }
    }

    fn zipped(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        for (entry, data) in entries {
            w.start_file(*entry, zip::write::SimpleFileOptions::default().unix_permissions(0o755)).unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn a_download_is_kept_only_when_it_is_the_pinned_file() {
        let dir = tempfile::tempdir().unwrap();
        let good = pinned("thing.bin", serve(b"pinned bytes".to_vec(), 1), b"pinned bytes");
        assert_eq!(good.stored(dir.path()), None);
        let path = good.fetch(dir.path()).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"pinned bytes");
        // The server answered its one request: the stored file serves from now on.
        assert_eq!(good.fetch(dir.path()).unwrap(), path);

        // Pinned to other bytes, neither the stored file nor the download passes.
        let other = pinned("thing.bin", serve(b"tampered bytes".to_vec(), 1), b"something else");
        assert_eq!(other.stored(dir.path()), None);
        assert!(matches!(other.fetch(dir.path()), Err(Error::Checksum { .. })));
        assert!(!dir.path().join("thing.bin.part").exists());
    }

    #[test]
    fn an_archive_is_unpacked_whole_and_once() {
        let dir = tempfile::tempdir().unwrap();
        let bytes = zipped(&[("tools/run", b"\x7fELF")]);
        let tool = pinned("tool-1.0.zip", serve(bytes.clone(), 1), &bytes);
        assert_eq!(tool.unpacked(dir.path()), None);
        // What an interrupted run left is not taken for the tool.
        fs::create_dir_all(dir.path().join("tool-1.0.zip.unpacking/old")).unwrap();
        // Two that need it at once fetch it once: the server answers one request.
        let folder = std::thread::scope(|s| {
            let both = [(); 2].map(|()| s.spawn(|| tool.unpack(dir.path()).unwrap()));
            let [one, other] = both.map(|t| t.join().unwrap());
            assert_eq!(one, other);
            one
        });
        assert_eq!(fs::read(folder.join("tools/run")).unwrap(), b"\x7fELF");
        assert!(!folder.join("old").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(folder.join("tools/run")).unwrap().permissions().mode() & 0o111, 0o111);
        }
        assert_eq!(tool.unpack(dir.path()).unwrap(), folder);
        assert_eq!(tool.unpacked(dir.path()), Some(folder));
    }

    #[test]
    fn an_entry_outside_the_folder_is_not_written() {
        let dir = tempfile::tempdir().unwrap();
        let bytes = zipped(&[("../../escaped", b"x")]);
        let evil = pinned("evil.zip", serve(bytes.clone(), 1), &bytes);
        let _ = evil.unpack(&dir.path().join("in"));
        assert!(!dir.path().join("escaped").exists() && !dir.path().join("in/escaped").exists());
    }
}
