use std::fs::{File, OpenOptions};
use std::io::{self, BufRead, BufReader, PipeReader, PipeWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const LOG_LIMIT: usize = 1 << 20;

#[cfg(windows)]
type Stderr = windows::Win32::Foundation::HANDLE;
#[cfg(unix)]
type Stderr = std::os::fd::RawFd;

/// Keep stderr redirected for the lifetime of the process entry point.
pub struct LogCapture {
    previous: Stderr,
    writer: Option<PipeWriter>,
    drained: Receiver<()>,
}

impl Drop for LogCapture {
    fn drop(&mut self) {
        restore_stderr(self.previous);
        drop(self.writer.take());
        // A child may still hold an inherited write end.
        let _ = self.drained.recv_timeout(Duration::from_secs(1));
    }
}

/// Write this process's stderr to a timestamped log, truncating at the existing 1 MiB limit.
pub fn log_to(path: &Path) -> Option<LogCapture> {
    std::fs::create_dir_all(path.parent()?).ok()?;
    let file = OpenOptions::new().create(true).write(true).truncate(false).open(path).ok()?;
    if file.metadata().ok()?.len() > LOG_LIMIT as u64 {
        file.set_len(0).ok()?;
    }
    let (reader, writer) = io::pipe().ok()?;
    let (done, drained) = mpsc::channel();
    std::thread::Builder::new().name("stderr-log".into()).spawn(move || {
        copy_stderr(reader, file);
        let _ = done.send(());
    }).ok()?;
    let previous = redirect_stderr(&writer)?;
    Some(LogCapture { previous, writer: Some(writer), drained })
}

pub fn panel_log() -> Option<LogCapture> {
    let local = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(|dir| std::path::PathBuf::from(dir).join("Deskway"))
    } else {
        None
    };
    let dir = local.or_else(|| crate::config::dir().ok())?;
    log_to(&dir.join("panel.log"))
}

fn copy_stderr(reader: PipeReader, file: File) {
    let mut reader = BufReader::new(reader);
    let mut output = Some(file);
    let mut line = Vec::new();
    loop {
        line.clear();
        if !(&mut reader).take((LOG_LIMIT - 64) as u64).read_until(b'\n', &mut line).is_ok_and(|n| n != 0) {
            break;
        }
        // Keep draining stderr if the disk stops accepting records.
        if output.as_mut().is_some_and(|file| append_line(file, &line).is_err()) {
            output = None;
        }
    }
    if let Some(file) = output { let _ = file.sync_data(); }
}

fn append_line(file: &mut File, line: &[u8]) -> io::Result<()> {
    let record = log_line(SystemTime::now(), line);
    if file.seek(SeekFrom::End(0))? > (LOG_LIMIT - record.len()) as u64 {
        file.set_len(0)?;
        file.seek(SeekFrom::Start(0))?;
    }
    file.write_all(&record)
}

fn log_line(now: SystemTime, line: &[u8]) -> Vec<u8> {
    let timestamp = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let mut record = format!("[{}.{:03}] ", timestamp.as_secs(), timestamp.subsec_millis()).into_bytes();
    let line = line.strip_suffix(b"\n").unwrap_or(line);
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    record.extend_from_slice(&line[..line.len().min(LOG_LIMIT - record.len() - 1)]);
    record.push(b'\n');
    record
}

#[cfg(windows)]
fn redirect_stderr(writer: &PipeWriter) -> Option<Stderr> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::System::Console::{GetStdHandle, SetStdHandle, STD_ERROR_HANDLE};
    unsafe {
        let previous = GetStdHandle(STD_ERROR_HANDLE).unwrap_or_default();
        SetStdHandle(STD_ERROR_HANDLE, windows::Win32::Foundation::HANDLE(writer.as_raw_handle())).ok()?;
        Some(previous)
    }
}

#[cfg(windows)]
fn restore_stderr(previous: Stderr) {
    use windows::Win32::System::Console::{SetStdHandle, STD_ERROR_HANDLE};
    let _ = unsafe { SetStdHandle(STD_ERROR_HANDLE, previous) };
}

#[cfg(unix)]
fn redirect_stderr(writer: &PipeWriter) -> Option<Stderr> {
    use std::os::fd::AsRawFd;
    unsafe {
        let previous = libc::fcntl(libc::STDERR_FILENO, libc::F_DUPFD_CLOEXEC, 3);
        if libc::dup2(writer.as_raw_fd(), libc::STDERR_FILENO) < 0 {
            if previous >= 0 { libc::close(previous); }
            return None;
        }
        Some(previous)
    }
}

#[cfg(unix)]
fn restore_stderr(previous: Stderr) {
    unsafe {
        if previous >= 0 {
            libc::dup2(previous, libc::STDERR_FILENO);
            libc::close(previous);
        } else {
            libc::close(libc::STDERR_FILENO);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_log_line_records_unix_time_to_milliseconds_and_one_line_break() {
        let now = UNIX_EPOCH + Duration::from_millis(17_042);
        assert_eq!(log_line(now, b"terminal open refused\r\n"), b"[17.042] terminal open refused\n");
        let long = log_line(now, &vec![b'x'; LOG_LIMIT]);
        assert_eq!(long.len(), LOG_LIMIT);
        assert_eq!(long.last(), Some(&b'\n'));
    }
}
