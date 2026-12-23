//! An iOS screen into the host's own video pipeline (`video::spawn`): WebDriverAgent's MJPEG
//! stream is read and decoded (zune-jpeg) into a feed, and a `Capturer` over that feed hands
//! the pipeline NV12 at the size it encodes, as a computer's capture does.
//!
//! `Capturer::open` takes only a display id, so feeds are found by id in a table: each running
//! WebDriverAgent puts its device's feed there under the device's id, and takes it out when it
//! stops. The stream is read only while a capture of it is open.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use zune_jpeg::zune_core::bytestream::ZCursor;
use zune_jpeg::zune_core::colorspace::ColorSpace;
use zune_jpeg::zune_core::options::DecoderOptions;

use crate::display::DisplayInfo;
use crate::platform::CursorShape;
use crate::video::{bgra, CaptureChanges, Capturer, Done};

/// One decoded picture: BGRA, rows tightly packed.
pub(super) struct Picture {
    pub bgra: Vec<u8>,
    pub w: usize,
    pub h: usize,
}

/// JPEG to BGRA. None for anything that does not decode.
pub(super) fn decode(jpeg: &[u8]) -> Option<Picture> {
    let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::BGRA);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(jpeg), options);
    let bgra = decoder.decode().ok()?;
    let (w, h) = decoder.dimensions()?;
    (bgra.len() == w * h * 4).then_some(Picture { bgra, w, h })
}

#[derive(Default)]
struct Latest {
    picture: Option<Arc<Picture>>,
    /// Counts pictures, so a capture knows whether it has seen the latest.
    seq: u64,
    ended: bool,
}

/// The newest picture of one device's screen.
#[derive(Default)]
pub(super) struct Feed {
    latest: Mutex<Latest>,
    changed: Condvar,
    /// Captures open on it now: the stream is read only while there is one.
    watchers: AtomicUsize,
}

impl Feed {
    fn put(&self, picture: Picture) {
        let mut l = self.latest.lock().unwrap();
        l.picture = Some(Arc::new(picture));
        l.seq += 1;
        self.changed.notify_all();
    }

    fn end(&self) {
        self.latest.lock().unwrap().ended = true;
        self.changed.notify_all();
    }

    /// A picture newer than `seen`, waiting up to `timeout`; an error once the feed ended.
    fn newer(&self, seen: u64, timeout: Duration) -> Result<Option<(u64, Arc<Picture>)>> {
        let deadline = Instant::now() + timeout;
        let mut l = self.latest.lock().unwrap();
        loop {
            if l.ended {
                bail!("the device's screen stream ended");
            }
            if l.seq > seen {
                return Ok(l.picture.clone().map(|p| (l.seq, p)));
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(None);
            }
            l = self.changed.wait_timeout(l, left).unwrap().0;
        }
    }
}

static FEEDS: Mutex<BTreeMap<String, Arc<Feed>>> = Mutex::new(BTreeMap::new());

/// Puts a device's feed in the table and starts reading `mjpeg_url` into it whenever a capture
/// is open, until `stop` is set; `stop` also takes the feed out.
pub(super) fn start(key: &str, mjpeg_url: String, stop: Arc<AtomicBool>) {
    let feed = Arc::new(Feed::default());
    FEEDS.lock().unwrap().insert(key.to_string(), feed.clone());
    let key = key.to_string();
    std::thread::Builder::new()
        .name("ios-screen".into())
        .spawn(move || {
            pump(&feed, &mjpeg_url, &stop);
            feed.end();
            let mut feeds = FEEDS.lock().unwrap();
            if feeds.get(&key).is_some_and(|f| Arc::ptr_eq(f, &feed)) {
                feeds.remove(&key);
            }
        })
        .expect("spawn the iOS screen reader");
}

fn pump(feed: &Feed, url: &str, stop: &AtomicBool) {
    let mut stream: Option<wda::mjpeg::MjpegStream> = None;
    while !stop.load(Ordering::Relaxed) {
        if feed.watchers.load(Ordering::Relaxed) == 0 {
            // WebDriverAgent stops taking screenshots when nobody reads its stream.
            stream = None;
            std::thread::sleep(Duration::from_millis(100));
            continue;
        }
        let s = match &stream {
            Some(s) => s,
            None => match wda::mjpeg::MjpegStream::open(url) {
                Ok(s) => stream.insert(s),
                Err(e) => {
                    eprintln!("iOS screen stream: {e}");
                    std::thread::sleep(Duration::from_secs(1));
                    continue;
                }
            },
        };
        match s.next_frame(Duration::from_millis(500)) {
            Ok(Some(jpeg)) => {
                if let Some(picture) = decode(&jpeg) {
                    feed.put(picture);
                }
            }
            Ok(None) => {}
            Err(_) => stream = None,
        }
    }
}

/// Counts a capture as a watcher of its feed while it lives.
struct Watching(Arc<Feed>);

impl Drop for Watching {
    fn drop(&mut self) {
        self.0.watchers.fetch_sub(1, Ordering::Relaxed);
    }
}

/// How long opening waits for the stream's first picture, which says the screen's size.
const FIRST_PICTURE: Duration = Duration::from_secs(3);

pub(super) struct IosCapture {
    feed: Watching,
    display: DisplayInfo,
    seen: u64,
    picture: Arc<Picture>,
    /// The picture as NV12 at the size last asked for, and the buffer scaling goes through.
    nv12: Vec<u8>,
    scaled: Vec<u8>,
    #[cfg(target_os = "macos")]
    buffer: Option<(objc2_core_foundation::CFRetained<objc2_core_video::CVPixelBuffer>, (usize, usize))>,
}

fn display_of(key: &str, p: &Picture) -> DisplayInfo {
    DisplayInfo { id: key.to_string(), x: 0, y: 0, w: p.w as i32, h: p.h as i32, primary: true }
}

impl Capturer for IosCapture {
    #[cfg(not(target_os = "macos"))]
    type Frame = [u8];
    #[cfg(target_os = "macos")]
    type Frame = objc2_core_video::CVPixelBuffer;
    type Context = ();

    fn open(wanted: Option<&str>, _draw_cursor: bool) -> Result<Self> {
        let key = wanted.context("no device screen named")?;
        let feed = FEEDS.lock().unwrap().get(key).cloned().context("the device's WebDriverAgent is not running")?;
        feed.watchers.fetch_add(1, Ordering::Relaxed);
        let feed = Watching(feed);
        let (seen, picture) = feed.0.newer(0, FIRST_PICTURE)?.context("no picture from the device yet")?;
        Ok(IosCapture {
            display: display_of(key, &picture),
            feed,
            seen,
            picture,
            nv12: Vec::new(),
            scaled: Vec::new(),
            #[cfg(target_os = "macos")]
            buffer: None,
        })
    }

    fn display(&self) -> &DisplayInfo {
        &self.display
    }

    /// The screens of running devices, each under its device's id; the device's platform shows
    /// its session only its own (`screen::relay`).
    fn displays() -> Vec<DisplayInfo> {
        let feeds = FEEDS.lock().unwrap();
        feeds.iter().filter_map(|(key, f)| f.latest.lock().unwrap().picture.as_ref().map(|p| display_of(key, p))).collect()
    }

    fn pixel_size(&self) -> (usize, usize) {
        (self.picture.w, self.picture.h)
    }

    fn wait(&mut self, _: &mut (), timeout: Duration) -> Result<CaptureChanges> {
        let Some((seq, picture)) = self.feed.0.newer(self.seen, timeout)? else { return Ok(CaptureChanges::default()) };
        self.seen = seq;
        // A turned device sends pictures of another shape: the pipeline follows pixel_size.
        self.display = display_of(&self.display.id, &picture);
        self.picture = picture;
        Ok(CaptureChanges { image: true, ..CaptureChanges::default() })
    }

    fn has_frame(&self) -> bool {
        true
    }

    fn snapshot(&mut self, _: &DisplayInfo, max_width: usize, done: Done) {
        let p = self.picture.clone();
        done(bgra::still_of(&p.bgra, p.w, p.h, max_width));
    }

    fn frame(&mut self, _: &(), _: bool, (w, h): (usize, usize)) -> Result<&Self::Frame> {
        let p = &self.picture;
        self.nv12.resize(w * h * 3 / 2, 0);
        bgra::to_nv12(bgra::Bgra { px: &p.bgra, stride: p.w * 4, w: p.w, h: p.h }, w, h, &mut self.scaled, &mut self.nv12);
        #[cfg(not(target_os = "macos"))]
        return Ok(&self.nv12);
        #[cfg(target_os = "macos")]
        {
            if self.buffer.as_ref().is_none_or(|(_, size)| *size != (w, h)) {
                self.buffer = Some((crate::platform::new_nv12(w, h)?, (w, h)));
            }
            let (buffer, _) = self.buffer.as_ref().expect("allocated above");
            fill_nv12(buffer, &self.nv12, w, h)?;
            Ok(&**buffer)
        }
    }

    fn cursor_position(&self, _: &()) -> (f64, f64, bool) {
        (0.0, 0.0, false)
    }

    fn cursor_shape(&self, _: &()) -> Option<CursorShape> {
        None
    }
}

/// Copies tightly packed NV12 into an NV12 pixel buffer of the same size, row by row (its
/// rows may be padded).
#[cfg(target_os = "macos")]
fn fill_nv12(buffer: &objc2_core_video::CVPixelBuffer, nv12: &[u8], w: usize, h: usize) -> Result<()> {
    use objc2_core_video::*;
    let status = unsafe { CVPixelBufferLockBaseAddress(buffer, CVPixelBufferLockFlags(0)) };
    anyhow::ensure!(status == 0, "lock the frame buffer ({status})");
    let (luma, chroma) = nv12.split_at(w * h);
    for (plane, src, rows) in [(0, luma, h), (1, chroma, h / 2)] {
        let base = CVPixelBufferGetBaseAddressOfPlane(buffer, plane).cast::<u8>();
        let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, plane);
        if base.is_null() || stride < w {
            continue;
        }
        for row in 0..rows {
            // The plane holds `rows` rows of `stride` bytes while the buffer is locked.
            unsafe { std::ptr::copy_nonoverlapping(src[row * w..].as_ptr(), base.add(row * stride), w) };
        }
    }
    unsafe { CVPixelBufferUnlockBaseAddress(buffer, CVPixelBufferLockFlags(0)) };
    Ok(())
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    /// A small JPEG of one colour, `w`×`h`.
    pub fn jpeg_of(w: usize, h: usize) -> Vec<u8> {
        crate::video::jpeg(&crate::video::Still { rgb: [200u8, 40, 10].repeat(w * h), w, h }, 90).unwrap()
    }

    #[test]
    fn a_jpeg_decodes_to_bgra() {
        let p = decode(&jpeg_of(16, 8)).unwrap();
        assert_eq!((p.w, p.h, p.bgra.len()), (16, 8, 16 * 8 * 4));
        let [b, g, r, a] = [p.bgra[0], p.bgra[1], p.bgra[2], p.bgra[3]];
        assert!(r > 180 && g < 70 && b < 40 && a == 255, "{r} {g} {b} {a}");
        assert!(decode(b"not a jpeg").is_none());
    }

    #[test]
    fn a_capture_opens_on_a_feed_with_a_picture_and_follows_it() {
        let feed = Arc::new(Feed::default());
        FEEDS.lock().unwrap().insert("dev-capture-test".into(), feed.clone());
        assert!(IosCapture::open(Some("nobody"), false).is_err());
        feed.put(decode(&jpeg_of(64, 128)).unwrap());
        let mut c = IosCapture::open(Some("dev-capture-test"), false).unwrap();
        assert_eq!(feed.watchers.load(Ordering::Relaxed), 1, "the stream is read while a capture is open");
        assert_eq!((c.display().w, c.display().h), (64, 128));
        assert!(!c.wait(&mut (), Duration::from_millis(10)).unwrap().image);
        feed.put(decode(&jpeg_of(128, 64)).unwrap());
        assert!(c.wait(&mut (), Duration::from_millis(10)).unwrap().image);
        assert_eq!(c.pixel_size(), (128, 64), "a turned device");
        #[cfg(not(target_os = "macos"))]
        assert_eq!(c.frame(&(), false, (64, 32)).unwrap().len(), 64 * 32 * 3 / 2);
        feed.end();
        assert!(c.wait(&mut (), Duration::from_millis(10)).is_err());
        drop(c);
        assert_eq!(feed.watchers.load(Ordering::Relaxed), 0);
        FEEDS.lock().unwrap().remove("dev-capture-test");
    }

    /// An encoder that keeps the size it was opened at.
    struct Recorder;

    static OPENED: Mutex<Option<(u32, u32)>> = Mutex::new(None);

    impl crate::video::Encoder for Recorder {
        type Frame = <IosCapture as Capturer>::Frame;
        type Catalog = ();
        const MAX_LEVEL: u8 = 52;
        fn catalog() -> Result<()> { Ok(()) }
        fn count(_: &()) -> usize { 1 }
        fn open(_: &mut (), _: usize, w: u32, h: u32, _: u32, _: u32, _: u8) -> Result<Self> {
            *OPENED.lock().unwrap() = Some((w, h));
            Ok(Recorder)
        }
        fn set_bitrate(&self, _: u32) {}
        fn force_keyframe(&self) {}
        fn encode(&mut self, _: &Self::Frame) -> Result<Vec<Vec<u8>>> { Ok(vec![vec![0, 0, 0, 1, 0x65]]) }
    }

    /// WebDriverAgent's MJPEG server on loopback: the same picture every 50 ms to whoever asks.
    fn mjpeg_server(jpeg: Vec<u8>) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                let Ok(mut conn) = conn else { continue };
                let jpeg = jpeg.clone();
                std::thread::spawn(move || {
                    let mut request = [0u8; 1024];
                    let _ = conn.read(&mut request);
                    let _ = conn.write_all(b"HTTP/1.0 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=--BoundaryString\r\n\r\n");
                    loop {
                        let head = format!("--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: {}\r\n\r\n", jpeg.len());
                        if conn.write_all(head.as_bytes()).and_then(|_| conn.write_all(&jpeg)).and_then(|_| conn.write_all(b"\r\n\r\n")).is_err() {
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(50));
                    }
                });
            }
        });
        url
    }

    #[test]
    fn the_host_pipeline_opens_an_encoder_at_the_streams_size_and_sends_frames() {
        let stop = Arc::new(AtomicBool::new(false));
        start("dev-pipeline-test", mjpeg_server(jpeg_of(320, 640)), stop.clone());
        let (events, received) = std::sync::mpsc::channel();
        let video = crate::video::spawn::<IosCapture, Recorder>(events, crate::input::AppliedInput::default());
        let view = crate::video::Constraints { w: 320, h: 640, max_w: 1920, max_h: 1920, fps: 30, level: 52 };
        video.send(crate::video::Command::Start { view, display: Some("dev-pipeline-test".into()), stamp: ("s".into(), 1), bitrate: 4_000_000, behind: false }).unwrap();
        let deadline = Instant::now() + Duration::from_secs(20);
        let (mut sized, mut framed) = (None, false);
        while !(sized.is_some() && framed) {
            let left = deadline.saturating_duration_since(Instant::now());
            let Ok(event) = received.recv_timeout(left) else { panic!("no encoded frame (size {sized:?})") };
            if let crate::platform::PlatformEvent::CaptureUpdate { event, .. } = event {
                match *event {
                    crate::platform::PlatformEvent::EncodedSize { w, h, .. } => sized = Some((w, h)),
                    crate::platform::PlatformEvent::Frame(_) => framed = true,
                    _ => {}
                }
            }
        }
        assert_eq!(sized, *OPENED.lock().unwrap());
        assert_eq!(sized, Some((320, 640)), "the stream's size, as the viewer takes it");
        stop.store(true, Ordering::Relaxed);
    }
}
