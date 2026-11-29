use std::io;
use std::time::{Duration, Instant};

const LOCK_POLL_INTERVAL: Duration = Duration::from_millis(50);

/// Retry a nonblocking lock attempt while another host owns it.
pub(super) fn wait_for_lock(
    mut attempt: impl FnMut() -> io::Result<()>,
    timeout: Duration,
) -> io::Result<()> {
    let deadline = Instant::now() + timeout;
    loop {
        let error = match attempt() {
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => error,
            result => return result,
        };
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(error);
        }
        std::thread::sleep(remaining.min(LOCK_POLL_INTERVAL));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acquires_the_lock_after_the_other_host_releases_it() {
        let mut attempts = [Err(io::ErrorKind::WouldBlock.into()), Ok(())].into_iter();
        wait_for_lock(|| attempts.next().unwrap(), Duration::from_secs(1)).unwrap();
        assert!(attempts.next().is_none());
    }

    #[test]
    fn returns_the_contention_error_at_the_deadline() {
        let mut attempts = 0;
        let error = wait_for_lock(
            || {
                attempts += 1;
                Err(io::ErrorKind::WouldBlock.into())
            },
            Duration::ZERO,
        )
        .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::WouldBlock);
        assert_eq!(attempts, 1);
    }

    #[test]
    fn does_not_retry_other_lock_errors() {
        let mut attempts = [Err(io::ErrorKind::PermissionDenied.into())].into_iter();
        let error = wait_for_lock(|| attempts.next().unwrap(), Duration::from_secs(1)).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
    }
}
