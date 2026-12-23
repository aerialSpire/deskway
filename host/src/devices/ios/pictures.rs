//! A device that gives pictures of its screen, as a source of the host's own video pipeline
//! (`video::spawn`): whoever gets the pictures puts them in a [`Feed`], and the pipeline captures
//! that feed and encodes it as it does a computer's screen. It knows nothing of iOS: pictures are
//! BGRA (`from_jpeg` decodes one) or, on a Mac, NV12 buffers another framework filled.
//!
//! `Capturer::open` takes only a display id, so feeds are found by a name in a table. The
//! session's events name its one display "0" and never another device's.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use zune_jpeg::zune_core::bytestream::ZCursor;
use zune_jpeg::zune_core::colorspace::ColorSpace;
use zune_jpeg::zune_core::options::DecoderOptions;

use crate::display::DisplayInfo;
use crate::platform::{CursorShape, PlatformEvent};
use crate::video::{self, bgra, CaptureChanges, Capturer, Done, NoDisplay};

#[cfg(target_os = "macos")]
use self::native::{Buffer, Scaler};

#[cfg(target_os = "linux")]
type Encoder = crate::platform::encoder::Encoder;
#[cfg(not(target_os = "linux"))]
type Encoder = crate::platform::NativeEncoder;

/// One picture of a screen, the right way up.
pub(super) struct Picture {
    pixels: Pixels,
    w: usize,
    h: usize,
}

enum Pixels {
    /// Rows tightly packed.
    Bgra(Vec<u8>),
    #[cfg(target_os = "macos")]
    Nv12(Buffer),
}

impl Picture {
    /// None for anything that does not decode.
    pub fn from_jpeg(jpeg: &[u8]) -> Option<Picture> {
        let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::BGRA);
        let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(jpeg), options);
        let bgra = decoder.decode().ok()?;
        let (w, h) = decoder.dimensions()?;
        (bgra.len() == w * h * 4).then_some(Picture { pixels: Pixels::Bgra(bgra), w, h })
    }

    #[cfg(target_os = "macos")]
    pub fn from_nv12(buffer: objc2_core_foundation::CFRetained<objc2_core_video::CVPixelBuffer>) -> Picture {
        let (w, h) = (objc2_core_video::CVPixelBufferGetWidth(&buffer), objc2_core_video::CVPixelBufferGetHeight(&buffer));
        Picture { pixels: Pixels::Nv12(Buffer(buffer)), w, h }
    }
}

#[derive(Default)]
struct Latest {
    picture: Option<Arc<Picture>>,
    /// Counts pictures, so a capture knows whether it has seen the latest.
    seq: u64,
    /// No picture comes, and its viewer has been told or will be.
    unavailable: bool,
}

/// The newest picture of one device's screen.
pub(super) struct Feed {
    name: String,
    latest: Mutex<Latest>,
    changed: Condvar,
}

static FEEDS: Mutex<BTreeMap<String, Weak<Feed>>> = Mutex::new(BTreeMap::new());

impl Drop for Feed {
    fn drop(&mut self) {
        FEEDS.lock().unwrap().remove(&self.name);
    }
}

impl Feed {
    fn new() -> Arc<Feed> {
        static MADE: AtomicU64 = AtomicU64::new(0);
        let name = format!("feed-{}", MADE.fetch_add(1, Ordering::Relaxed));
        let feed = Arc::new(Feed { name: name.clone(), latest: Mutex::default(), changed: Condvar::new() });
        FEEDS.lock().unwrap().insert(name, Arc::downgrade(&feed));
        feed
    }

    /// Sets the latest picture (None: no picture comes any more). Whether that changed what a
    /// viewer was told.
    fn set(&self, picture: Option<Picture>) -> bool {
        let mut l = self.latest.lock().unwrap();
        let was = std::mem::replace(&mut l.unavailable, picture.is_none());
        let changed = was != l.unavailable;
        if let Some(p) = picture {
            l.picture = Some(Arc::new(p));
            l.seq += 1;
        } else {
            l.picture = None;
        }
        self.changed.notify_all();
        changed
    }

    /// A picture newer than `seen`, waiting up to `timeout`; `NoDisplay` once none comes.
    fn newer(&self, seen: u64, timeout: Duration) -> Result<Option<(u64, Arc<Picture>)>> {
        let deadline = Instant::now() + timeout;
        let mut l = self.latest.lock().unwrap();
        loop {
            anyhow::ensure!(!l.unavailable, NoDisplay);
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

    fn display(&self, p: &Picture) -> DisplayInfo {
        DisplayInfo { id: self.name.clone(), x: 0, y: 0, w: p.w as i32, h: p.h as i32, primary: true }
    }
}

/// One device's video: pictures in, encoded access units out as its session's events.
pub(super) struct Video {
    feed: Arc<Feed>,
    pipeline: Mutex<Sender<video::Command>>,
}

impl Drop for Video {
    fn drop(&mut self) {
        // The pipeline ends once its capture is closed and nobody can command it.
        self.send(video::Command::Stop);
    }
}

impl Video {
    pub fn new(events: Sender<PlatformEvent>) -> Video {
        Self::encoded_by::<Encoder>(events)
    }

    fn encoded_by<E: video::Encoder<Frame = <Capture as Capturer>::Frame> + 'static>(events: Sender<PlatformEvent>) -> Video {
        let feed = Feed::new();
        let (to_relay, from_pipeline) = channel();
        let pipeline = video::spawn::<Capture, E>(to_relay, crate::input::AppliedInput::default());
        let name = feed.name.clone();
        std::thread::Builder::new()
            .name("device-video".into())
            .spawn(move || {
                for event in from_pipeline {
                    if let Some(event) = own(event, &name) {
                        let _ = events.send(event);
                    }
                }
            })
            .expect("spawn the device video relay");
        Video { feed, pipeline: Mutex::new(pipeline) }
    }

    fn send(&self, command: video::Command) {
        let _ = self.pipeline.lock().unwrap().send(command);
    }

    /// Starts sending to `stamp`'s session.
    pub fn start(&self, view: video::Constraints, stamp: (String, u32), bitrate: u32, behind: bool) {
        self.send(video::Command::Start { view, display: Some(self.feed.name.clone()), stamp, bitrate, behind });
    }

    /// Any other command of the pipeline that concerns a session's video.
    pub fn command(&self, command: video::Command) {
        self.send(command);
    }

    pub fn put(&self, picture: Picture) {
        if self.feed.set(Some(picture)) {
            // The pipeline waits for a display after it told its viewer there is none.
            self.send(video::Command::DisplaysChanged);
        }
    }

    /// No picture comes: the viewer is told so until the next one.
    pub fn unavailable(&self) {
        self.feed.set(None);
    }
}

/// An event of the pipeline as the session of the device behind the feed `name` sees it: its one
/// display, as "0".
fn own(event: PlatformEvent, name: &str) -> Option<PlatformEvent> {
    let rename = |d: DisplayInfo| DisplayInfo { id: "0".into(), ..d };
    Some(match event {
        PlatformEvent::CaptureUpdate { session, generation, event } => PlatformEvent::CaptureUpdate { session, generation, event: Box::new(own(*event, name)?) },
        PlatformEvent::Capturing { current, .. } => {
            let current = rename(current);
            PlatformEvent::Capturing { list: vec![current.clone()], current }
        }
        PlatformEvent::DisplaysChanged(list) => PlatformEvent::DisplaysChanged(list.into_iter().filter(|d| d.id == name).map(rename).collect()),
        other => other,
    })
}

/// How long opening waits for the first picture, which says the screen's size.
const FIRST_PICTURE: Duration = Duration::from_secs(3);

/// The capture of one feed.
struct Capture {
    feed: Arc<Feed>,
    display: DisplayInfo,
    seen: u64,
    picture: Arc<Picture>,
    /// The picture as NV12 at the size last asked for, and the buffer scaling goes through.
    nv12: Vec<u8>,
    scaled: Vec<u8>,
    #[cfg(target_os = "macos")]
    scaler: Scaler,
}

impl Capturer for Capture {
    #[cfg(not(target_os = "macos"))]
    type Frame = [u8];
    #[cfg(target_os = "macos")]
    type Frame = objc2_core_video::CVPixelBuffer;
    type Context = ();

    fn open(wanted: Option<&str>, _draw_cursor: bool) -> Result<Self> {
        let feed = FEEDS.lock().unwrap().get(wanted.context("no device screen named")?).and_then(Weak::upgrade).context("the device is gone")?;
        let (seen, picture) = feed.newer(0, FIRST_PICTURE)?.context("no picture from the device yet")?;
        Ok(Capture {
            display: feed.display(&picture),
            feed,
            seen,
            picture,
            nv12: Vec::new(),
            scaled: Vec::new(),
            #[cfg(target_os = "macos")]
            scaler: Scaler::default(),
        })
    }

    fn display(&self) -> &DisplayInfo {
        &self.display
    }

    fn displays() -> Vec<DisplayInfo> {
        let feeds: Vec<Arc<Feed>> = FEEDS.lock().unwrap().values().filter_map(Weak::upgrade).collect();
        feeds.iter().filter_map(|f| f.latest.lock().unwrap().picture.as_ref().map(|p| f.display(p))).collect()
    }

    fn pixel_size(&self) -> (usize, usize) {
        (self.picture.w, self.picture.h)
    }

    fn wait(&mut self, _: &mut (), timeout: Duration) -> Result<CaptureChanges> {
        let Some((seq, picture)) = self.feed.newer(self.seen, timeout)? else { return Ok(CaptureChanges::default()) };
        self.seen = seq;
        // A turned device sends pictures of another shape: the pipeline follows pixel_size.
        self.display = self.feed.display(&picture);
        self.picture = picture;
        Ok(CaptureChanges { image: true, ..CaptureChanges::default() })
    }

    fn has_frame(&self) -> bool {
        true
    }

    /// Previews and screenshots of a device do not go through its video.
    fn snapshot(&mut self, _: &DisplayInfo, _: usize, done: Done) {
        done(None);
    }

    fn frame(&mut self, _: &(), _: bool, (w, h): (usize, usize)) -> Result<&Self::Frame> {
        let p = &self.picture;
        let bgra = match &p.pixels {
            Pixels::Bgra(bgra) => bgra,
            #[cfg(target_os = "macos")]
            Pixels::Nv12(buffer) => return self.scaler.scaled(buffer, (p.w, p.h), (w, h)),
        };
        self.nv12.resize(w * h * 3 / 2, 0);
        bgra::to_nv12(bgra::Bgra { px: bgra, stride: p.w * 4, w: p.w, h: p.h }, w, h, &mut self.scaled, &mut self.nv12);
        #[cfg(not(target_os = "macos"))]
        return Ok(&self.nv12);
        #[cfg(target_os = "macos")]
        self.scaler.filled(&self.nv12, (w, h))
    }

    fn cursor_position(&self, _: &()) -> (f64, f64, bool) {
        (0.0, 0.0, false)
    }

    fn cursor_shape(&self, _: &()) -> Option<CursorShape> {
        None
    }
}

/// Pictures as the CoreVideo buffers a Mac's encoder takes.
#[cfg(target_os = "macos")]
mod native {
    use std::ptr::{null_mut, NonNull};

    use anyhow::{ensure, Context, Result};
    use objc2_core_foundation::CFRetained;
    use objc2_core_video::*;
    use objc2_video_toolbox::VTPixelTransferSession;

    pub struct Buffer(pub CFRetained<CVPixelBuffer>);

    // CoreVideo buffers are reference counted atomically, and nobody writes to one that was put
    // in a feed: threads only read it.
    unsafe impl Send for Buffer {}
    unsafe impl Sync for Buffer {}

    /// One NV12 buffer at the size last asked for, and what scales into it.
    #[derive(Default)]
    pub struct Scaler {
        out: Option<(CFRetained<CVPixelBuffer>, (usize, usize))>,
        transfer: Option<CFRetained<VTPixelTransferSession>>,
    }

    impl Scaler {
        fn out(&mut self, size: (usize, usize)) -> Result<&CVPixelBuffer> {
            if self.out.as_ref().is_none_or(|(_, s)| *s != size) {
                self.out = Some((crate::platform::new_nv12(size.0, size.1)?, size));
            }
            Ok(&self.out.as_ref().expect("allocated above").0)
        }

        /// `picture`, of size `from`, at `size`.
        pub fn scaled<'a>(&'a mut self, picture: &'a Buffer, from: (usize, usize), size: (usize, usize)) -> Result<&'a CVPixelBuffer> {
            if from == size {
                return Ok(&picture.0);
            }
            if self.transfer.is_none() {
                let mut made = null_mut();
                let status = unsafe { VTPixelTransferSession::create(None, NonNull::from(&mut made)) };
                ensure!(status == 0, "create a pixel transfer session ({status})");
                self.transfer = Some(unsafe { CFRetained::from_raw(NonNull::new(made).context("no pixel transfer session")?) });
            }
            let transfer = self.transfer.clone().expect("made above");
            let out = self.out(size)?;
            let status = unsafe { transfer.transfer_image(&picture.0, out) };
            ensure!(status == 0, "scale the picture ({status})");
            Ok(out)
        }

        /// Tightly packed NV12 of `size`, copied row by row (a buffer's rows may be padded).
        pub fn filled(&mut self, nv12: &[u8], size: (usize, usize)) -> Result<&CVPixelBuffer> {
            let (w, h) = size;
            let buffer = self.out(size)?;
            let status = unsafe { CVPixelBufferLockBaseAddress(buffer, CVPixelBufferLockFlags(0)) };
            ensure!(status == 0, "lock the frame buffer ({status})");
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
            Ok(buffer)
        }
    }
}

#[cfg(test)]
pub(super) mod tests {
    use std::sync::mpsc::Receiver;

    use super::super::fake::jpeg_of;
    use super::*;
    use crate::platform::Bytes;

    fn picture(w: usize, h: usize) -> Picture {
        Picture::from_jpeg(&jpeg_of(w, h)).unwrap()
    }

    #[test]
    fn a_jpeg_decodes_to_bgra() {
        let p = picture(16, 8);
        let bgra = match &p.pixels {
            Pixels::Bgra(bgra) => bgra,
            #[cfg(target_os = "macos")]
            Pixels::Nv12(_) => panic!("decoded elsewhere"),
        };
        assert_eq!((p.w, p.h, bgra.len()), (16, 8, 16 * 8 * 4));
        let [b, g, r, a] = [bgra[0], bgra[1], bgra[2], bgra[3]];
        assert!(r > 180 && g < 70 && b < 40 && a == 255, "{r} {g} {b} {a}");
        assert!(Picture::from_jpeg(b"not a jpeg").is_none());
    }

    /// An encoder whose every access unit is a keyframe.
    struct Recorder;

    impl video::Encoder for Recorder {
        type Frame = <Capture as Capturer>::Frame;
        type Catalog = ();
        const MAX_LEVEL: u8 = 52;
        fn catalog() -> Result<()> { Ok(()) }
        fn count(_: &()) -> usize { 1 }
        fn open(_: &mut (), _: usize, _: u32, _: u32, _: u32, _: u32, _: u8) -> Result<Self> { Ok(Recorder) }
        fn set_bitrate(&self, _: u32) {}
        fn force_keyframe(&self) {}
        fn encode(&mut self, _: &Self::Frame) -> Result<Vec<Vec<u8>>> { Ok(vec![vec![0, 0, 0, 1, 0x65]]) }
    }

    /// A device's video for a viewer that takes any size, without a real encoder, and its events.
    pub fn watched() -> (Video, Receiver<PlatformEvent>) {
        let (events, received) = channel();
        let video = Video::encoded_by::<Recorder>(events);
        video.start(video::Constraints { w: 0, h: 0, max_w: 1920, max_h: 1920, fps: 30, level: 52 }, ("s".into(), 1), 4_000_000, false);
        (video, received)
    }

    /// The next event about the capture that `want` gives something for.
    pub fn until<T>(events: &Receiver<PlatformEvent>, what: &str, want: impl Fn(&PlatformEvent) -> Option<T>) -> T {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let event = events.recv_timeout(deadline.saturating_duration_since(Instant::now())).unwrap_or_else(|_| panic!("never {what}"));
            if let PlatformEvent::CaptureUpdate { event, .. } = event {
                if let Some(found) = want(&event) {
                    return found;
                }
            }
        }
    }

    pub fn available(event: &PlatformEvent) -> Option<bool> {
        match event {
            PlatformEvent::CaptureAvailable(on) => Some(*on),
            _ => None,
        }
    }

    #[test]
    fn pictures_become_frames_at_their_size_and_an_end_is_told_once() {
        let (video, events) = watched();
        let sized = |event: &PlatformEvent| match event {
            PlatformEvent::EncodedSize { w, h, .. } => Some((*w, *h)),
            _ => None,
        };
        video.put(picture(320, 640));
        let shown = until(&events, "capturing", |e| match e {
            PlatformEvent::Capturing { current, list } => Some((current.clone(), list.len())),
            _ => None,
        });
        assert_eq!((shown.0.id.as_str(), shown.0.w, shown.0.h, shown.1), ("0", 320, 640, 1), "its one display");
        assert_eq!(until(&events, "sized", sized), (320, 640));
        until(&events, "a frame", |e| matches!(e, PlatformEvent::Frame(Bytes(_))).then_some(()));
        video.put(picture(640, 320));
        assert_eq!(until(&events, "turned", sized), (640, 320));
        video.unavailable();
        video.unavailable();
        assert!(!until(&events, "unavailable", available));
        video.put(picture(320, 640));
        assert!(until(&events, "available again", available), "told once each time");
    }

    #[test]
    fn a_session_sees_only_its_own_display() {
        let display = |id: &str| DisplayInfo { id: id.into(), x: 0, y: 0, w: 585, h: 1266, primary: true };
        assert_eq!(own(PlatformEvent::DisplaysChanged(vec![display("other"), display("me")]), "me"), Some(PlatformEvent::DisplaysChanged(vec![display("0")])));
        assert_eq!(own(PlatformEvent::Frame(Bytes(vec![0, 0, 0, 1])), "me"), Some(PlatformEvent::Frame(Bytes(vec![0, 0, 0, 1]))));
    }

    #[test]
    fn a_feed_leaves_the_table_with_its_device() {
        let (video, _events) = watched();
        let name = video.feed.name.clone();
        assert!(FEEDS.lock().unwrap().contains_key(&name));
        drop(video);
        let deadline = Instant::now() + Duration::from_secs(10);
        while FEEDS.lock().unwrap().contains_key(&name) {
            assert!(Instant::now() < deadline, "the pipeline holds on to it");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
