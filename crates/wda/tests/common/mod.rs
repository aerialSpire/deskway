//! What the Mac-only integration tests share: skipping cleanly elsewhere, and one pass over a
//! running WebDriverAgent.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use wda::client::{Button, Held, KeyPress, Wda};
use wda::mjpeg::MjpegSettings;
use wda::{Finger, Frame, Point, ScreenStream};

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
    wda.wait_ready(Duration::from_secs(60)).expect("WDA ready");
    let s = wda.create_session().expect("session");
    s.launch_app(SETTINGS).expect("launch Settings");
    assert_eq!(s.active_app().expect("the app in front").bundle_id, SETTINGS);
    let screen = s.screen().expect("screen");
    let surface = s.surface(screen.size).expect("surface");
    eprintln!("[{label}] screen {:?} @{}x, turned {surface:?}", screen.size, screen.scale);
    assert!(s.screenshot().expect("screenshot").starts_with(&[0x89, b'P', b'N', b'G']), "screenshot is a PNG");

    // A new simulator's first app takes a while to draw itself.
    let drawn = Instant::now() + Duration::from_secs(60);
    let button = loop {
        let tree = s.source().expect("source");
        assert_eq!(tree.elements[0].kind, "Application");
        // Whichever it is: a simulator speaks the Mac's language.
        if let Some(button) = tree.elements.iter().find(|e| e.kind == "Button" && e.label.is_some() && e.visible) {
            break button.clone();
        }
        assert!(Instant::now() < drawn, "Settings shows no button: {:?}", tree.elements);
        std::thread::sleep(Duration::from_millis(500));
    };
    let now = s.source().expect("source again");
    assert_eq!(now.find_again(&button).expect("the button is found again").rect, button.rect);
    assert!(matches!(now.get(button.id), Err(wda::Error::StaleSnapshot)), "ids of older snapshots are refused");

    let mid = Point { x: surface.size.width / 2.0, y: surface.size.height / 2.0 };
    let at = |dx: f64, dy: f64| Point { x: mid.x + dx, y: mid.y + dy };
    let ms = Duration::from_millis;
    s.touch(&[Finger::drag(at(0.0, 150.0), at(0.0, -150.0), ms(400))], &surface).expect("swipe up");
    s.touch(&[Finger::drag(at(0.0, -150.0), at(0.0, 250.0), ms(400))], &surface).expect("swipe down");
    let later = Finger { after: ms(100), ..Finger::drag(at(60.0, 0.0), at(140.0, 0.0), ms(300)) };
    s.touch(&[Finger::drag(at(-60.0, 0.0), at(-140.0, 0.0), ms(400)), later], &surface).expect("two fingers, one later");

    // The search field takes text, keys and a replacement, and shows each at once.
    let tree = s.source().expect("source");
    if let Some(search) = tree.elements.iter().find(|e| e.takes_text() && e.visible) {
        s.touch(&[Finger::tap(search.rect.center())], &surface).expect("focus the search field");
        std::thread::sleep(Duration::from_secs(1));
        let field = s.focused().expect("the focused element").expect("the search field has the focus");
        s.type_text("General").expect("type");
        let press = s.press_key(&KeyPress { key: "XCUIKeyboardKeyLeftArrow".into(), held: Held::default() });
        eprintln!("[{label}] left arrow: {press:?}");
        s.replace_text(&field, "About").expect("replace");
        let shown = s.source().expect("source").elements.into_iter().find(|e| e.takes_text() && e.visible).expect("the search field").value;
        assert_eq!(shown.as_deref(), Some("About"), "the text is replaced, not added to");
    }

    s.configure_mjpeg(&MjpegSettings { framerate: 30, quality: 60, scaling_percent: 50 }).expect("MJPEG settings");
    let mut stream = ScreenStream::open(mjpeg_url, usb_udid).expect("screen stream");
    let mut frames = 0;
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(10) {
        match stream.next_frame(Duration::from_secs(1)).expect("frame") {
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
    eprintln!("[{label}] {frames} frames in 10 s from {:?}, fallback {:?}", stream.kind(), stream.fallback_reason());
    assert!(frames > 0);

    s.press(Button::Home).expect("home");
    s.terminate_app(SETTINGS).expect("terminate");
}
