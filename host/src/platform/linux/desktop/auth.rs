//! The desktop's X authorization: a fresh MIT-MAGIC-COOKIE-1 for each start, in an
//! Xauthority file only the host user can read. Xvfb checks it, the desktop's programs present
//! it through `XAUTHORITY`, and the host's own connections send it directly.

use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

use anyhow::{ensure, Context, Result};

pub const NAME: &[u8] = b"MIT-MAGIC-COOKIE-1";

/// libXau's FamilyWild: the entry applies to any address.
const FAMILY_WILD: u16 = 0xffff;

pub type Cookie = [u8; 16];

pub fn new_cookie() -> Result<Cookie> {
    let mut cookie = [0u8; 16];
    getrandom::getrandom(&mut cookie).context("random X cookie")?;
    Ok(cookie)
}

/// One Xauthority entry for any address and any display number (both left empty), so it holds
/// before the server has picked its display.
fn entry(cookie: &Cookie) -> Vec<u8> {
    let mut out = FAMILY_WILD.to_be_bytes().to_vec();
    for field in [&b""[..], b"", NAME, cookie] {
        out.extend_from_slice(&(field.len() as u16).to_be_bytes());
        out.extend_from_slice(field);
    }
    out
}

/// Writes the file afresh, readable by the host user only.
pub fn write(path: &Path, cookie: &Cookie) -> Result<()> {
    let _ = std::fs::remove_file(path);
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path).with_context(|| format!("create {}", path.display()))?;
    file.write_all(&entry(cookie))?;
    Ok(())
}

/// The cookie of a file `write` made: its one entry ends with it.
pub fn read(path: &Path) -> Result<Cookie> {
    let bytes = std::fs::read(path).with_context(|| format!("read {}", path.display()))?;
    let cookie = bytes.last_chunk::<16>().copied().unwrap_or_default();
    ensure!(bytes == entry(&cookie), "{} is not the virtual desktop's", path.display());
    Ok(cookie)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_entry_is_a_wildcard_with_the_cookie() {
        let e = entry(&[7; 16]);
        assert_eq!(&e[..6], &[0xff, 0xff, 0, 0, 0, 0], "any address, any display");
        assert_eq!(&e[6..8], &[0, 18]);
        assert_eq!(&e[8..26], NAME);
        assert_eq!(&e[26..28], &[0, 16]);
        assert_eq!(&e[28..], &[7; 16]);
    }

    #[test]
    fn the_file_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("deskway-auth-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("Xauthority");
        write(&path, &[1; 16]).unwrap();
        write(&path, &[2; 16]).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(read(&path).unwrap(), [2; 16], "rewritten, not appended");
        std::fs::write(&path, [0; 50]).unwrap();
        assert!(read(&path).is_err(), "another program's file");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
