//! The device log. Filters are logcat filter specs (`ActivityManager:I`, `*:S`), each passed as
//! one quoted word.

use anyhow::Result;

use crate::quote::command;
use crate::server::Device;
use crate::shell::{ShellEvent, ShellProcess, Stopper};

fn logcat_command(mode: &[&str], filters: &[&str]) -> String {
    let words: Vec<&str> = ["logcat", "-v", "threadtime"].iter().chain(mode).chain(filters).copied().collect();
    command(&words)
}

impl Device {
    /// The last `lines` log lines that pass `filters`.
    pub fn logcat_tail(&self, lines: u32, filters: &[&str]) -> Result<String> {
        let count = lines.max(1).to_string();
        let output = self.shell(&logcat_command(&["-d", "-t", &count], filters))?.checked("logcat")?;
        Ok(output.stdout_text())
    }

    /// New log lines that pass `filters`, as they come (after the most recent one).
    pub fn logcat_stream(&self, filters: &[&str]) -> Result<LogStream> {
        let process = self.spawn_shell(&logcat_command(&["-T", "1"], filters))?;
        Ok(LogStream { process, pending: Vec::new(), ended: false })
    }
}

/// Log lines, without line endings. Ends when logcat or the device does.
pub struct LogStream {
    process: ShellProcess,
    pending: Vec<u8>,
    ended: bool,
}

impl LogStream {
    pub fn stopper(&self) -> Result<Stopper> {
        self.process.stopper()
    }
}

impl Iterator for LogStream {
    type Item = Result<String>;

    fn next(&mut self) -> Option<Result<String>> {
        loop {
            if let Some(end) = self.pending.iter().position(|&b| b == b'\n') {
                let line: Vec<u8> = self.pending.drain(..=end).collect();
                return Some(Ok(String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']).to_string()));
            }
            if self.ended {
                return None;
            }
            match self.process.next_event() {
                Ok(ShellEvent::Stdout(data)) => self.pending.extend_from_slice(&data),
                Ok(ShellEvent::Stderr(_)) => {}
                Ok(ShellEvent::Exit(_)) => {
                    self.ended = true;
                    if !self.pending.is_empty() {
                        self.pending.push(b'\n');
                    }
                }
                Err(e) => {
                    self.ended = true;
                    return Some(Err(e));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_are_quoted_words() {
        assert_eq!(logcat_command(&["-d", "-t", "50"], &[]), "logcat -v threadtime -d -t 50");
        assert_eq!(
            logcat_command(&["-T", "1"], &["ActivityManager:I", "*:S", "x;reboot"]),
            "logcat -v threadtime -T 1 ActivityManager:I '*:S' 'x;reboot'"
        );
    }
}
