//! The device log.

use anyhow::Result;

use crate::server::Device;

impl Device {
    /// The last `lines` log lines.
    pub fn logcat_tail(&self, lines: u32) -> Result<String> {
        let output = self.shell(&format!("logcat -v threadtime -d -t {}", lines.max(1)))?.checked("logcat")?;
        Ok(output.stdout_text())
    }
}
