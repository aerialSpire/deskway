//! What the Mac-only integration tests share: skipping cleanly elsewhere, and one pass over a
//! running WebDriverAgent.

use std::path::PathBuf;
use std::time::Duration;

use wda::client::{Button, Locator, Orientation, Wda};
use wda::mjpeg::MjpegSettings;
use wda::{CaptureKind, Frame, Point, ScreenStream};

/// The values of `names`, or `None` after saying why the test does nothing here.
pub fn mac_env(names: &[&str]) -> Option<Vec<String>> {
    if !cfg!(target_os = "macos") {
        eprintln!("skipped: needs macOS with Xcode (see crates/wda/verify/README.md)");
        return None;
    }
    let values: Option<Vec<String>> = names.iter().map(|n| std::env::var(n).ok().filter(|v| !v.is_empty())).collect();
    if values.is_none() {
        eprintln!("skipped: set {} (crates/wda/verify/mac-verify.sh does this)", names.join(", "));
    }
    values
}

/// Where downloads and builds go between runs.
pub fn work_dir() -> PathBuf {
    std::env::var_os("DESKWAY_WDA_WORK").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("deskway-wda-verify"))
}

const SETTINGS: &str = "com.apple.Preferences";

/// Drives the WDA at `wda_url` through every client operation that leaves the device as it was,
/// and reads frames from `mjpeg_url` (or the USB capture of `usb_udid`).
pub fn exercise(label: &str, wda_url: &str, mjpeg_url: &str, usb_udid: Option<&str>) {
    let wda = Wda::new(wda_url);
    let status = wda.wait_ready(Duration::from_secs(60)).expect("WDA ready");
    eprintln!("[{label}] WDA ready: {} {}", status.os_name, status.os_version);

    let s = wda.create_session(Some(SETTINGS)).expect("session");
    let screen = s.screen().expect("screen");
    let window = s.window_size().expect("window size");
    eprintln!("[{label}] screen {:?} @{}x, window {window:?}", screen.size, screen.scale);
    let png = s.screenshot().expect("screenshot");
    assert!(png.starts_with(&[0x89, b'P', b'N', b'G']), "screenshot is a PNG");

    let tree = s.source().expect("source");
    assert!(tree.elements.len() > 3, "the Settings UI has elements");
    assert_eq!(tree.elements[0].kind, "Application");
    let general = tree.elements.iter().find(|e| e.label.as_deref() == Some("General") && e.visible).map(|e| e.id);
    if let Some(id) = general {
        s.tap_element(&tree, id).expect("tap General");
        std::thread::sleep(Duration::from_secs(1));
        assert!(matches!(s.tap_element(&s.source().unwrap(), id), Err(wda::Error::StaleSnapshot)), "ids of older snapshots are refused");
    }
    let found = s.find(&Locator::ClassName("XCUIElementTypeNavigationBar".into())).expect("find a navigation bar");
    s.click(&found).expect("click");

    let mid = Point { x: window.width / 2.0, y: window.height / 2.0 };
    s.swipe(Point { x: mid.x, y: mid.y + 150.0 }, Point { x: mid.x, y: mid.y - 150.0 }, Duration::from_millis(400)).expect("swipe");
    s.pinch(mid, 60.0, 160.0, Duration::from_millis(300)).expect("pinch");
    s.long_press(Point { x: mid.x, y: 20.0 }, Duration::from_millis(600)).expect("long press");
    assert_eq!(s.alert_text().expect("alert text"), None);

    s.set_orientation(Orientation::LandscapeLeft).expect("landscape");
    assert_eq!(s.orientation().expect("orientation"), Orientation::LandscapeLeft);
    s.set_orientation(Orientation::Portrait).expect("portrait");

    s.configure_mjpeg(&MjpegSettings { framerate: Some(30), quality: Some(60), scaling_percent: Some(50) }).expect("MJPEG settings");
    let mut stream = ScreenStream::open(mjpeg_url, usb_udid).expect("screen stream");
    eprintln!("[{label}] capture {:?}, fallback {:?}", stream.kind(), stream.fallback_reason());
    let mut frames = 0;
    let started = std::time::Instant::now();
    while started.elapsed() < Duration::from_secs(5) {
        match stream.next_frame(Duration::from_secs(2)).expect("frame") {
            Some(Frame::Jpeg(jpeg)) => {
                assert!(jpeg.starts_with(&[0xFF, 0xD8]));
                frames += 1;
            }
            #[cfg(target_os = "macos")]
            Some(Frame::Pixels(p)) => {
                assert!(p.size().0 > 0);
                frames += 1;
            }
            None => {}
        }
    }
    eprintln!("[{label}] {frames} frames in 5 s from {:?}", stream.kind());
    assert!(frames > 0);
    if usb_udid.is_some() && stream.kind() == CaptureKind::Mjpeg {
        eprintln!("[{label}] note: the USB screen capture fell back to MJPEG");
    }

    if let Ok(search) = s.find(&Locator::ClassName("XCUIElementTypeSearchField".into())) {
        s.click(&search).expect("focus the search field");
        s.type_text("General").expect("type");
    }

    assert!(!s.is_locked().expect("locked"));
    s.press(Button::Home).expect("home");
    assert!(s.running_apps().is_ok());
    s.terminate_app(SETTINGS).expect("terminate");
    s.delete().expect("delete session");
}
