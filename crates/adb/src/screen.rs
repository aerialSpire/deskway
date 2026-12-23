//! Screenshots with `screencap`, which works without the scrcpy server.

use anyhow::{ensure, Result};

use crate::server::Device;

const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

impl Device {
    /// The screen as a PNG.
    pub fn screenshot(&self) -> Result<Vec<u8>> {
        let png = self.exec("screencap -p")?;
        ensure!(png.starts_with(PNG_SIGNATURE), "screencap did not return a PNG: {}", excerpt(&png));
        Ok(png)
    }
}

/// The start of a reply that should have been binary, for the error message.
fn excerpt(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[..bytes.len().min(200)]).trim().to_string()
}
