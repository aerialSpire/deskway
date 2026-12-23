//! Screen frames from either capture path, and the stream that falls back from the fast path
//! to WebDriverAgent's MJPEG stream when the fast one cannot start or stops.

use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use crate::error::{Error, Result};
use crate::mjpeg::MjpegStream;

/// One picture of the device's screen.
pub enum Frame {
    /// A JPEG picture from WebDriverAgent's MJPEG stream.
    Jpeg(Vec<u8>),
    /// A picture from the USB screen capture (macOS): NV12, IOSurface-backed, ready for
    /// VideoToolbox without a copy.
    #[cfg(target_os = "macos")]
    Pixels(crate::usb_screen::PixelBuffer),
}

/// The newest value from a producer thread, for one consumer. A value the consumer has not
/// taken yet is replaced, so a slow consumer skips values instead of queueing them.
pub(crate) struct Latest<T> {
    slot: Mutex<Slot<T>>,
    ready: Condvar,
}

struct Slot<T> {
    value: Option<T>,
    ended: Option<String>,
}

impl<T> Default for Latest<T> {
    fn default() -> Self {
        Self { slot: Mutex::new(Slot { value: None, ended: None }), ready: Condvar::new() }
    }
}

impl<T> Latest<T> {
    pub(crate) fn put(&self, value: T) {
        self.slot.lock().unwrap().value = Some(value);
        self.ready.notify_one();
    }

    /// The producer stopped for `reason`; values already put can still be taken.
    pub(crate) fn end(&self, reason: String) {
        self.slot.lock().unwrap().ended = Some(reason);
        self.ready.notify_one();
    }

    /// The newest value, waiting up to `timeout`. `None` if none came in time; an error once
    /// the producer ended and nothing is left.
    pub(crate) fn take(&self, timeout: Duration) -> Result<Option<T>> {
        let deadline = Instant::now() + timeout;
        let mut slot = self.slot.lock().unwrap();
        loop {
            if let Some(v) = slot.value.take() {
                return Ok(Some(v));
            }
            if let Some(reason) = &slot.ended {
                return Err(Error::Transport(reason.clone()));
            }
            let now = Instant::now();
            if now >= deadline {
                return Ok(None);
            }
            slot = self.ready.wait_timeout(slot, deadline - now).unwrap().0;
        }
    }
}

/// Which path a `ScreenStream` reads from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureKind {
    Mjpeg,
    UsbScreen,
}

enum Source {
    Mjpeg(MjpegStream),
    #[cfg(target_os = "macos")]
    Usb(crate::usb_screen::UsbScreen),
}

/// A device's screen from the fastest path that works. The USB screen capture is tried for a
/// device given by its UDID; when it cannot start, or stops later, the stream moves to
/// WebDriverAgent's MJPEG stream by itself and keeps the reason.
pub struct ScreenStream {
    source: Source,
    /// Where to fall back to when the USB screen capture stops.
    #[cfg(target_os = "macos")]
    mjpeg_url: String,
    /// Until when the USB screen capture has to give its first picture; None once it has.
    #[cfg(target_os = "macos")]
    first_by: Option<Instant>,
    fallback: Option<String>,
}

/// How long the USB screen capture device may take to appear after capture devices are allowed.
#[cfg(target_os = "macos")]
const USB_DEVICE_WAIT: Duration = Duration::from_secs(5);
/// How long its first picture may take: one that gives none, such as while macOS asks whether
/// this computer may use the camera, is as good as not there.
#[cfg(target_os = "macos")]
const USB_FIRST_PICTURE: Duration = Duration::from_secs(5);

impl ScreenStream {
    /// Opens the stream for the device whose WDA MJPEG server is at `mjpeg_url` (a loopback
    /// URL). With `usb_udid`, the USB screen capture is tried first.
    pub fn open(mjpeg_url: &str, usb_udid: Option<&str>) -> Result<Self> {
        let fast = match usb_udid {
            None => Err(None),
            Some(udid) => Self::usb(udid).map_err(Some),
        };
        let (source, fallback) = match fast {
            Ok(source) => (source, None),
            Err(reason) => (Source::Mjpeg(MjpegStream::open(mjpeg_url)?), reason),
        };
        Ok(Self {
            source,
            #[cfg(target_os = "macos")]
            mjpeg_url: mjpeg_url.to_string(),
            #[cfg(target_os = "macos")]
            first_by: Some(Instant::now() + USB_FIRST_PICTURE),
            fallback,
        })
    }

    #[cfg(target_os = "macos")]
    fn usb(udid: &str) -> std::result::Result<Source, String> {
        crate::usb_screen::UsbScreen::open(udid, USB_DEVICE_WAIT).map(Source::Usb).map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "macos"))]
    fn usb(_udid: &str) -> std::result::Result<Source, String> {
        Err("the USB screen capture needs macOS".to_string())
    }

    pub fn kind(&self) -> CaptureKind {
        match self.source {
            Source::Mjpeg(_) => CaptureKind::Mjpeg,
            #[cfg(target_os = "macos")]
            Source::Usb(_) => CaptureKind::UsbScreen,
        }
    }

    /// Why the USB screen capture is not in use although it was asked for.
    pub fn fallback_reason(&self) -> Option<&str> {
        self.fallback.as_deref()
    }

    /// The newest frame not returned before, waiting up to `timeout`; `None` if none came.
    pub fn next_frame(&mut self, timeout: Duration) -> Result<Option<Frame>> {
        match &self.source {
            Source::Mjpeg(s) => Ok(s.next_frame(timeout)?.map(Frame::Jpeg)),
            #[cfg(target_os = "macos")]
            Source::Usb(s) => {
                let reason = match s.next_frame(timeout) {
                    Ok(Some(frame)) => {
                        self.first_by = None;
                        return Ok(Some(Frame::Pixels(frame)));
                    }
                    Ok(None) if self.first_by.is_none_or(|by| Instant::now() < by) => return Ok(None),
                    Ok(None) => "the USB screen capture gives no picture".to_string(),
                    Err(e) => e.to_string(),
                };
                self.source = Source::Mjpeg(MjpegStream::open(&self.mjpeg_url)?);
                self.fallback = Some(reason);
                self.next_frame(timeout)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{FakeServer, Reply};
    use std::sync::Arc;

    /// WDA's MJPEG server: three frames, then the stream ends.
    fn mjpeg_server() -> FakeServer {
        FakeServer::start(|_| {
            let parts = (1..=3u8).map(|n| [b"--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: 3\r\n\r\n".as_slice(), &[0xFF, 0xD8, n], b"\r\n\r\n"].concat()).collect();
            Reply::Stream("multipart/x-mixed-replace; boundary=--BoundaryString", parts)
        })
    }

    #[test]
    fn the_stream_delivers_the_newest_frame_and_then_its_end() {
        let server = mjpeg_server();
        let mut stream = ScreenStream::open(&server.url(), None).unwrap();
        assert_eq!((stream.kind(), stream.fallback_reason()), (CaptureKind::Mjpeg, None));
        let mut last = None;
        let end = loop {
            match stream.next_frame(Duration::from_secs(10)) {
                Ok(Some(Frame::Jpeg(f))) => last = Some(f),
                Ok(_) => panic!("no frame in time"),
                Err(e) => break e,
            }
        };
        assert_eq!(last, Some(vec![0xFF, 0xD8, 3]));
        assert!(matches!(end, Error::Transport(_)), "{end:?}");
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn the_usb_capture_falls_back_to_mjpeg_off_macos() {
        let server = mjpeg_server();
        let stream = ScreenStream::open(&server.url(), Some("00008110-001A2B3C4D5E801E")).unwrap();
        assert_eq!(stream.kind(), CaptureKind::Mjpeg);
        assert!(stream.fallback_reason().unwrap().contains("macOS"));
    }

    #[test]
    fn latest_keeps_only_the_newest_value_and_reports_the_end() {
        let l = Latest::default();
        assert!(l.take(Duration::from_millis(10)).unwrap().is_none());
        l.put(1);
        l.put(2);
        assert_eq!(l.take(Duration::ZERO).unwrap(), Some(2));
        l.put(3);
        l.end("gone".into());
        assert_eq!(l.take(Duration::ZERO).unwrap(), Some(3));
        assert!(matches!(l.take(Duration::ZERO), Err(Error::Transport(r)) if r == "gone"));
    }

    #[test]
    fn latest_wakes_a_waiting_consumer() {
        let l = Arc::new(Latest::default());
        let p = l.clone();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            p.put(7);
        });
        assert_eq!(l.take(Duration::from_secs(10)).unwrap(), Some(7));
        t.join().unwrap();
    }
}
