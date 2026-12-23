//! The pinned scrcpy-server release (Apache-2.0, Genymobile/scrcpy), fetched on demand and
//! checked against its published SHA-256. Nothing is vendored.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{ensure, Context, Result};
use sha2::{Digest, Sha256};

/// The scrcpy version this client speaks. The server refuses any other client version, and the
/// protocol changes between versions, so the server and this client move together.
pub const VERSION: &str = "5.2";
pub const SERVER_URL: &str = "https://github.com/Genymobile/scrcpy/releases/download/v5.2/scrcpy-server-v5.2";
/// From the release's SHA256SUMS.txt.
pub const SERVER_SHA256: &str = "24c077cb675b72adfa759e9d46a561585201a999fba172e196de85c71aae7e56";
/// The server is about 90 KB; anything far larger is not it.
const MAX_SIZE: u64 = 4 << 20;

fn file_name() -> String {
    format!("scrcpy-server-v{VERSION}")
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn verify(bytes: &[u8]) -> Result<()> {
    let digest = sha256_hex(bytes);
    ensure!(digest == SERVER_SHA256, "scrcpy-server checksum mismatch: got {digest}");
    Ok(())
}

/// Whether `cache_dir` holds the pinned server, checked.
pub fn is_cached(cache_dir: &Path) -> bool {
    fs::read(cache_dir.join(file_name())).is_ok_and(|bytes| verify(&bytes).is_ok())
}

/// The server in `cache_dir`, downloaded first when it is missing or does not match.
pub fn ensure_server(cache_dir: &Path) -> Result<PathBuf> {
    let path = cache_dir.join(file_name());
    if is_cached(cache_dir) {
        return Ok(path);
    }
    let bytes = download()?;
    verify(&bytes)?;
    fs::create_dir_all(cache_dir)?;
    let partial = cache_dir.join(format!("{}.partial", file_name()));
    fs::write(&partial, &bytes)?;
    fs::rename(&partial, &path)?;
    Ok(path)
}

fn download() -> Result<Vec<u8>> {
    let agent = ureq::builder()
        .tls_connector(Arc::new(native_tls::TlsConnector::new()?))
        .try_proxy_from_env(true)
        .timeout(Duration::from_secs(60))
        .build();
    let response = agent.get(SERVER_URL).call().context("downloading scrcpy-server")?;
    let mut bytes = Vec::new();
    response.into_reader().take(MAX_SIZE + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= MAX_SIZE, "scrcpy-server download is too large");
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_pinned_server_passes() {
        assert!(verify(b"not the server").is_err());
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(SERVER_URL.ends_with(&file_name()) && SERVER_URL.contains(&format!("/v{VERSION}/")));
    }
}
