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
    let timestamp = utc_timestamp(now);
    let mut record = format!("[{timestamp}] ").into_bytes();
    let line = line.strip_suffix(b"\n").unwrap_or(line);
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    record.extend_from_slice(&line[..line.len().min(LOG_LIMIT - record.len() - 1)]);
    record.push(b'\n');
    record
}

fn utc_timestamp(now: SystemTime) -> String {
    const SECONDS_PER_DAY: i128 = 86_400;
    const DAYS_PER_GREGORIAN_CYCLE: i128 = 146_097;
    const DAYS_TO_2000: i128 = 10_957;

    let nanos = match now.duration_since(UNIX_EPOCH) {
        Ok(elapsed) => elapsed.as_nanos() as i128,
        Err(before) => -(before.duration().as_nanos() as i128),
    };
    let millis = nanos.div_euclid(1_000_000);
    let seconds = millis.div_euclid(1_000);
    let time = seconds.rem_euclid(SECONDS_PER_DAY);

    // Start each 400-year Gregorian cycle on January 1 of a year divisible by 400.
    let days = seconds.div_euclid(SECONDS_PER_DAY) - DAYS_TO_2000;
    let mut year = 2000 + 400 * days.div_euclid(DAYS_PER_GREGORIAN_CYCLE);
    let mut day = days.rem_euclid(DAYS_PER_GREGORIAN_CYCLE);
    let leap = loop {
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let year_length = if leap { 366 } else { 365 };
        if day < year_length { break leap; }
        day -= year_length;
        year += 1;
    };
    let february = if leap { 29 } else { 28 };
    let mut month = 1;
    for length in [31, february, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] {
        if day < length { break; }
        day -= length;
        month += 1;
    }
    let day = day + 1;
    let hour = time / 3_600;
    let minute = time / 60 % 60;
    let second = time % 60;
    let millis = millis.rem_euclid(1_000);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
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
    fn a_log_line_records_utc_time_to_milliseconds_and_one_line_break() {
        let now = UNIX_EPOCH + Duration::from_millis(1_796_551_872_345);
        assert_eq!(log_line(now, b"terminal open refused\r\n"),
            b"[2026-12-06T10:11:12.345Z] terminal open refused\n");
        assert_eq!(utc_timestamp(UNIX_EPOCH - Duration::from_micros(1)), "1969-12-31T23:59:59.999Z");
        assert_eq!(utc_timestamp(UNIX_EPOCH + Duration::from_secs(1_709_164_800)), "2024-02-29T00:00:00.000Z");
        assert_eq!(utc_timestamp(UNIX_EPOCH + Duration::from_secs(4_107_542_400)), "2100-03-01T00:00:00.000Z");
        let long = log_line(now, &vec![b'x'; LOG_LIMIT]);
        assert_eq!(long.len(), LOG_LIMIT);
        assert_eq!(long.last(), Some(&b'\n'));
    }
}
