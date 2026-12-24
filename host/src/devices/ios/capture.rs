//! An iOS screen's pictures, while somebody watches: WebDriverAgent's MJPEG stream, or on a Mac
//! the USB screen capture of a real device, which is faster and used first where macOS allows it
//! (`wda::usb_screen`). A USB capture that gives nothing or stops is replaced by the MJPEG stream
//! until WebDriverAgent starts the next time.
//!
//! Watching also keeps WebDriverAgent running: it is started again when it breaks, after the
//! pauses `link` keeps. While no picture comes the viewer is told that the screen is unavailable.

use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use wda::{CaptureKind, Frame, ScreenStream};

use super::link::{Connection, Failure, Hold, Link};
use super::pictures::{Picture, Video};

/// How long a link or a stream gets before this looks again whether anyone still watches.
const LOOK: Duration = Duration::from_millis(500);
/// A stream without a picture for this long is broken: WebDriverAgent sends pictures even when
/// nothing changes. (A USB capture may be silent while nothing changes; when it breaks it says so.)
const SILENCE: Duration = Duration::from_secs(10);
/// How often the programs WebDriverAgent runs in are looked at.
const CHECK: Duration = Duration::from_secs(2);

/// Somebody watches the device while this lives.
pub(super) struct Watching {
    _hold: Arc<Hold>,
}

/// Puts the device's pictures into `video` from now on.
pub(super) fn watch(conn: &Arc<Connection>, video: &Arc<Video>) -> Watching {
    let hold = Arc::new(conn.hold());
    let (conn, video, watched) = (conn.clone(), Arc::downgrade(video), Arc::downgrade(&hold));
    std::thread::Builder::new().name("ios-screen".into()).spawn(move || run(&conn, &video, &watched)).expect("spawn the iOS screen reader");
    Watching { _hold: hold }
}

fn run(conn: &Arc<Connection>, video: &Weak<Video>, watched: &Weak<Hold>) {
    // When the last picture came: until the first one a start is waited for, however long it takes.
    let mut shown = None;
    while watched.strong_count() > 0 {
        let failed = match conn.get(LOOK) {
            Ok(link) => {
                stream(conn, &link, video, watched, &mut shown);
                continue;
            }
            Err(Failure::Starting) => false,
            Err(_) => true,
        };
        if failed {
            std::thread::sleep(LOOK);
        }
        if failed || shown.is_some_and(|t: Instant| t.elapsed() >= SILENCE) {
            if let Some(video) = video.upgrade() {
                video.unavailable();
            }
        }
    }
}

/// Reads one link's screen until the link is gone or nobody watches.
fn stream(conn: &Connection, link: &Arc<Link>, video: &Weak<Video>, watched: &Weak<Hold>, shown: &mut Option<Instant>) {
    let mut usb = link.usb.as_deref();
    let mut stream: Option<ScreenStream> = None;
    let begun = Instant::now();
    let mut checked = begun;
    while watched.strong_count() > 0 {
        if checked.elapsed() > CHECK {
            checked = Instant::now();
            conn.check(Duration::MAX);
        }
        if !conn.current().is_some_and(|now| Arc::ptr_eq(&now, link)) {
            return;
        }
        let Some(video) = video.upgrade() else { return };
        let next = match &mut stream {
            Some(s) => s.next_frame(LOOK),
            None => ScreenStream::open(&link.mjpeg_url, usb).and_then(|s| stream.insert(s).next_frame(LOOK)),
        };
        if let Some(reason) = stream.as_ref().and_then(ScreenStream::fallback_reason).filter(|_| usb.is_some()) {
            eprintln!("iOS screen: using WebDriverAgent's stream: {reason}");
            usb = None;
        }
        let silent = shown.map_or(begun, |t| t.max(begun)).elapsed() >= SILENCE;
        match next {
            Ok(Some(frame)) => {
                if let Some(picture) = picture(frame) {
                    *shown = Some(Instant::now());
                    video.put(picture);
                }
            }
            Ok(None) if stream.as_ref().is_some_and(|s| s.kind() != CaptureKind::Mjpeg) => {}
            Ok(None) if !silent => {}
            failed => {
                if let Err(e) = failed {
                    eprintln!("iOS screen stream: {e}");
                    std::thread::sleep(LOOK);
                }
                stream = None;
                if silent {
                    video.unavailable();
                }
            }
        }
    }
}

fn picture(frame: Frame) -> Option<Picture> {
    match frame {
        Frame::Jpeg(jpeg) => Picture::from_jpeg(&jpeg),
        #[cfg(target_os = "macos")]
        Frame::Pixels(pixels) => Some(Picture::from_nv12(pixels.into_inner())),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::super::fake::Fake;
    use super::super::pictures::tests::{available, until, watched};
    use super::*;
    use crate::platform::PlatformEvent;

    #[test]
    fn a_watched_screen_comes_back_after_webdriveragent_breaks() {
        let fake = Fake::start();
        let (video, events) = watched();
        let video = Arc::new(video);
        let starts = Arc::new(AtomicUsize::new(0));
        let conn = {
            let (fake, starts) = (fake.clone(), starts.clone());
            Connection::new(
                move || {
                    starts.fetch_add(1, Ordering::SeqCst);
                    fake.link()
                },
                Arc::new(|| {}),
            )
        };
        let watching = watch(&conn, &video);
        let framed = |e: &PlatformEvent| matches!(e, PlatformEvent::Frame(_)).then_some(());
        until(&events, "a frame", framed);

        fake.stop_program();
        assert!(!until(&events, "unavailable", available), "it broke too soon after its start to try again at once");
        assert_eq!(starts.load(Ordering::SeqCst), 1);
        conn.retry();
        assert!(until(&events, "available again", available));
        assert_eq!(starts.load(Ordering::SeqCst), 2);

        drop(watching);
        let deadline = Instant::now() + Duration::from_secs(10);
        while conn.current().is_some() {
            assert!(Instant::now() < deadline, "nobody watches it any more");
            conn.check(Duration::ZERO);
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
