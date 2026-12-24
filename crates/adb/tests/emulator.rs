//! Against a real Android emulator, never a phone: a virtual device named `deskway-test…`,
//! started headless (`emulator -avd deskway-test -no-window -no-audio -no-snapshot-save`) and
//! booted, which `DESKWAY_TEST_ADB_SERIAL` names (`emulator-5554`). Run with
//! `cargo +1.95.0 test -p deskway-adb --test emulator -- --ignored --test-threads=1`.
//! The scrcpy test downloads the pinned scrcpy-server into the test's temp folder.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

use adb::scrcpy::{self, ControlMessage, CopyKey, DeviceMessage, End, Event, KeyAction, Keycode, Position, TouchAction};
use adb::{quote, Adb, Device, DeviceInfo, DeviceState, FileKind, Link};

/// The chosen test emulator as the server lists it.
fn listed() -> DeviceInfo {
    let serial = std::env::var("DESKWAY_TEST_ADB_SERIAL").expect("DESKWAY_TEST_ADB_SERIAL names the test emulator");
    let adb = Adb::default();
    adb.ensure_running(None).unwrap();
    let found = adb.devices().unwrap().into_iter().find(|d| d.key == serial && d.link == Link::Emulator && d.state == DeviceState::Online);
    found.expect("start the test emulator first")
}

/// The booted test emulator; panics for anything else.
fn emulator() -> Device {
    let device = Adb::default().device(listed().target());
    let props = device.properties().unwrap();
    assert!(props.identity().is_some_and(|id| id.starts_with("avd:deskway-test")), "only a deskway-test emulator may be used");
    assert_eq!(props.get("sys.boot_completed"), Some("1"), "the emulator has not finished booting");
    device
}

fn temp_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("deskway-adb")
}

/// An emulator without a GPU on a busy computer takes its time.
const PATIENCE: Duration = Duration::from_secs(60);

fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + PATIENCE;
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(250));
    }
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn tracking_lists_the_emulator() {
    let device = emulator();
    let serial = listed().key;
    let mut tracker = Adb::default().track_devices().unwrap();
    let list = tracker.next().unwrap().unwrap();
    let info = list.iter().find(|d| d.key == serial).expect("the emulator is tracked");
    assert_eq!((info.state.clone(), info.link), (DeviceState::Online, Link::Emulator));
    assert!(info.transport_id.is_some() && info.model.is_some());
    assert!(device.features().unwrap().iter().any(|f| f == "shell_v2"));
    assert!(Adb::default().version().unwrap() >= 41);
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn shell_status_streams_and_quoting() {
    let device = emulator();
    let output = device.shell("echo out; echo err >&2; exit 3").unwrap();
    assert_eq!((output.status, &output.stdout[..], &output.stderr[..]), (3, &b"out\n"[..], &b"err\n"[..]));
    assert!(device.shell("true").unwrap().success());

    let words = ["plain", "with space", "it's", "a;echo INJECTED", "$(echo INJECTED)", "`echo INJECTED`", "\"q\"", "", "*", "a\nb"];
    let script = format!("for w in {}; do printf '%s\\0' \"$w\"; done", quote::command(&words));
    let output = device.shell(&script).unwrap();
    let back: Vec<&[u8]> = output.stdout.split(|&b| b == 0).collect();
    let expected: Vec<&[u8]> = words.iter().map(|w| w.as_bytes()).chain([&b""[..]]).collect();
    assert_eq!(back, expected, "the device shell gets every word back unchanged");

    let begun = Instant::now();
    assert!(adb::timed_out(&device.shell_within("sleep 20", Duration::from_secs(1)).unwrap_err()));
    assert!(begun.elapsed() < Duration::from_secs(5));
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn files_round_trip() {
    let device = emulator();
    let dir = "/data/local/tmp/deskway adb test";
    assert!(device.shell(&quote::command(&["mkdir", "-p", dir])).unwrap().success());
    let path = format!("{dir}/it's a file; $(x).bin");
    let data: Vec<u8> = (0..300_000u32).map(|i| (i * 7 % 251) as u8).collect();
    assert_eq!(device.push(&mut &data[..], &path, 0o640).unwrap(), data.len() as u64);

    let stat = device.stat(&path).unwrap().unwrap();
    assert_eq!((stat.kind, stat.size), (FileKind::File, data.len() as u64));
    let entries = device.list(dir).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].name, "it's a file; $(x).bin");
    assert_eq!(device.stat(dir).unwrap().unwrap().kind, FileKind::Directory);

    for (offset, length) in [(0, 300_000), (4095, 2), (100_001, 150_000), (299_999, 10), (400_000, 10)] {
        let part = &data[data.len().min(offset)..data.len().min(offset + length)];
        assert!(device.read_range(&path, offset as u64, length as u64).unwrap() == part, "{length} from {offset}");
    }
    let appended = device.shell_fed(&format!("cat >> {}", quote::quote(&path)), &mut &data[..]).unwrap();
    assert!(appended.success());
    assert_eq!(device.stat(&path).unwrap().unwrap().size, 2 * data.len() as u64);
    assert!(device.read_range(&path, 300_000, 300_000).unwrap() == data, "what was appended");

    assert_eq!(device.stat("/data/local/tmp/deskway-none").unwrap(), None);
    assert!(device.read_range("/data/local/tmp/deskway-none", 0, 1).is_err());
    assert!(device.shell(&quote::command(&["rm", "-r", dir])).unwrap().success());
    assert_eq!(device.stat(dir).unwrap(), None);
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn device_information() {
    let device = emulator();
    let props = device.properties().unwrap();
    assert!(props.model().is_some() && props.brand().is_some());
    assert_eq!(props.sdk(), Some(35));
    let display = device.display().unwrap();
    let frame = device.frame().unwrap();
    let size = display.override_size.unwrap_or(display.physical);
    let sides = |w: u32, h: u32| (w.min(h), w.max(h));
    assert_eq!(sides(frame.width as u32, frame.height as u32), sides(size.width, size.height), "a still has the display's size");
    assert!(display.density > 0);
    let battery = device.battery().unwrap();
    assert!(battery.percent <= 100);

    let storage = device.storage().unwrap();
    assert!(0 < storage.free_bytes && storage.free_bytes < storage.total_bytes);
    assert_eq!(device.boot_id().unwrap().unwrap().len(), 36);
    assert!(props.emulator());

    let tree = device.ui_tree(1).unwrap();
    assert!(!tree.elements.is_empty());
    assert!(tree.elements.iter().all(|e| tree.get(e.id) == Some(e)));
    assert!(tree.elements.iter().any(|e| e.bounds.right > 0));
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn the_log_has_what_was_written_last() {
    let device = emulator();
    device.shell("log -t DeskwayAdbTail 'hello tail'").unwrap();
    let tail = device.logcat_tail(200).unwrap();
    assert!(tail.contains("hello tail"), "{tail}");
}

#[test]
#[ignore = "needs the deskway-test emulator and downloads scrcpy-server"]
fn the_clipboard_and_the_apps_without_a_capture() {
    let device = emulator();
    let server = scrcpy::SERVER.fetch(&temp_dir().join("cache")).unwrap();
    scrcpy::set_clipboard(&device, &server, "Grüße 你好 👋").unwrap();
    assert_eq!(scrcpy::clipboard(&device, &server).unwrap().as_deref(), Some("Grüße 你好 👋"));
    let apps = scrcpy::apps(&device, &server).unwrap();
    assert!(apps.iter().any(|a| a.name == "Settings" && a.package == "com.android.settings"), "{apps:?}");
    let left = device.shell("ls /data/local/tmp").unwrap().stdout_text();
    assert!(!left.contains("deskway-scrcpy"), "every server file is removed: {left}");
}

/// A minimal APK (no code) built with the SDK's aapt2 and apksigner and a JDK keytool.
fn build_test_apk(dir: &Path) -> PathBuf {
    let sdk = std::env::var_os("ANDROID_HOME")
        .or_else(|| std::env::var_os("ANDROID_SDK_ROOT"))
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Android/Sdk")))
        .expect("set ANDROID_HOME");
    let mut tools: Vec<PathBuf> = std::fs::read_dir(sdk.join("build-tools")).expect("Android build-tools").map(|e| e.unwrap().path()).collect();
    tools.sort();
    let tools = tools.pop().unwrap();
    let android_jar = sdk.join("platforms/android-35/android.jar");
    let run = |program: PathBuf, args: &[&str]| {
        let status = Command::new(&program).args(args).current_dir(dir).status().unwrap_or_else(|e| panic!("{}: {e}", program.display()));
        assert!(status.success(), "{} failed", program.display());
    };
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(
        dir.join("AndroidManifest.xml"),
        r#"<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="dev.deskway.adbtest"><application android:hasCode="false" android:label="t"/></manifest>"#,
    )
    .unwrap();
    for file in ["unsigned.apk", "test.apk", "key.jks"] {
        let _ = std::fs::remove_file(dir.join(file));
    }
    let exe = |name: &str| tools.join(if cfg!(windows) { format!("{name}.exe") } else { name.to_string() });
    run(exe("aapt2"), &["link", "-o", "unsigned.apk", "-I", android_jar.to_str().unwrap(), "--manifest", "AndroidManifest.xml", "--min-sdk-version", "24", "--target-sdk-version", "35"]);
    run("keytool".into(), &["-genkeypair", "-keystore", "key.jks", "-storepass", "android", "-keypass", "android", "-alias", "t", "-keyalg", "RSA", "-dname", "CN=test", "-validity", "1"]);
    let signer = tools.join(if cfg!(windows) { "apksigner.bat" } else { "apksigner" });
    run(signer, &["sign", "--ks", "key.jks", "--ks-pass", "pass:android", "--out", "test.apk", "unsigned.apk"]);
    dir.join("test.apk")
}

#[test]
#[ignore = "needs the deskway-test emulator, Android build-tools and a JDK"]
fn install_and_uninstall() {
    let device = emulator();
    let apk = build_test_apk(&temp_dir().join("apk"));
    let package = "dev.deskway.adbtest";
    let _ = device.uninstall(package);
    device.install(&apk).unwrap();
    let installed = || device.shell("pm list packages -3").unwrap().stdout_text().contains(package);
    assert!(installed());
    assert!(device.start_app(package).is_err(), "it has no launcher activity");
    device.uninstall(package).unwrap();
    assert!(!installed());
    assert!(device.uninstall(package).is_err(), "already removed");
}

/// The resumed activity, from the window manager.
fn resumed_activity(device: &Device) -> String {
    let text = device.shell("dumpsys activity activities").unwrap().stdout_text();
    text.lines().find(|l| l.contains("topResumedActivity")).unwrap_or_default().trim().to_string()
}

struct Stream {
    session: scrcpy::Session,
    events: Receiver<Event>,
    size: (u32, u32),
    sample: Vec<u8>,
}

impl Stream {
    fn start(device: &Device, server: &Path, options: &scrcpy::Options) -> Stream {
        let (tx, events) = channel();
        let session = scrcpy::Session::start(device, server, options, move |event| tx.send(event).is_ok()).unwrap();
        Stream { session, events, size: (0, 0), sample: Vec::new() }
    }

    /// The next event, keeping the frame size and the video for the sample.
    fn next(&mut self, timeout: Duration) -> Event {
        let event = self.events.recv_timeout(timeout).expect("an event from the scrcpy session");
        match &event {
            Event::Size { width, height } => self.size = (*width, *height),
            Event::Video(unit) => self.sample.extend_from_slice(&unit.data),
            _ => {}
        }
        event
    }

    /// Waits for a size change and the key frame after it.
    fn new_session(&mut self) -> ((u32, u32), scrcpy::AccessUnit) {
        let deadline = Instant::now() + PATIENCE;
        let mut size = None;
        loop {
            match self.next(deadline.saturating_duration_since(Instant::now())) {
                Event::Size { width, height } => size = Some((width, height)),
                Event::Video(unit) if size.is_some() => {
                    assert!(unit.key, "the first unit after a size is a key frame");
                    assert_self_contained(&unit.data);
                    return (size.unwrap(), unit);
                }
                Event::Ended(end) => panic!("session ended: {end:?}"),
                _ => {}
            }
        }
    }

    /// Video coordinates for a device point in portrait pixels.
    fn position(&self, (x, y): (i32, i32), display: (u32, u32)) -> Position {
        let (w, h) = self.size;
        Position { x: x * w as i32 / display.0 as i32, y: y * h as i32 / display.1 as i32, width: w as u16, height: h as u16 }
    }

    fn tap(&self, position: Position) {
        for (action, pressure) in [(TouchAction::Down, 1.0), (TouchAction::Up, 0.0)] {
            let touch = ControlMessage::InjectTouch { action, pointer_id: 0, position, pressure, action_button: 0, buttons: 0 };
            self.session.send(&touch).unwrap();
        }
    }

    fn key(&self, keycode: Keycode) {
        for action in [KeyAction::Down, KeyAction::Up] {
            self.session.send(&ControlMessage::InjectKeycode { action, keycode, repeat: 0, meta_state: 0 }).unwrap();
        }
    }

    /// Keeps reading (and recording) until `pick` returns something.
    fn wait_for<T>(&mut self, what: &str, mut pick: impl FnMut(&Event) -> Option<T>) -> T {
        let deadline = Instant::now() + PATIENCE;
        loop {
            let event = self.next(deadline.saturating_duration_since(Instant::now()));
            if let Some(found) = pick(&event) {
                return found;
            }
            assert!(!matches!(event, Event::Ended(_)), "session ended while waiting for {what}: {event:?}");
        }
    }
}

/// SPS, PPS and an IDR slice in one unit.
fn assert_self_contained(unit: &[u8]) {
    let kinds: Vec<u8> = unit.windows(4).filter(|w| w[..3] == [0, 0, 1]).map(|w| w[3] & 0x1f).collect();
    assert!(kinds.contains(&7) && kinds.contains(&8) && kinds.contains(&5), "NAL types {kinds:?}");
    let sps = kinds.iter().position(|&k| k == 7).unwrap();
    let idr = kinds.iter().position(|&k| k == 5).unwrap();
    assert!(sps < idr, "SPS before the IDR");
}

fn ui_text(device: &Device, resource_id: &str) -> Option<String> {
    let tree = device.ui_tree(0).ok()?;
    tree.elements.iter().find(|e| e.resource_id == resource_id).map(|e| e.text.clone())
}

#[test]
#[ignore = "needs the deskway-test emulator and downloads scrcpy-server"]
fn scrcpy_session() {
    let device = emulator();
    let cache = temp_dir().join("cache");
    let server = scrcpy::SERVER.fetch(&cache).unwrap();
    assert_eq!(scrcpy::SERVER.fetch(&cache).unwrap(), server, "the cached copy is used");
    let display = device.display().unwrap().physical;
    let display = (display.width, display.height);
    device.shell("input keyevent KEYCODE_WAKEUP && wm dismiss-keyguard").unwrap();
    // Portrait, without auto-rotate: with it on, scrcpy thaws the rotation right after setting
    // it and the emulator's sensor (portrait) wins.
    device.shell("wm user-rotation lock 0").unwrap();

    let mut stream = Stream::start(&device, &server, &scrcpy::Options::default());

    // The first unit is a self-contained IDR at the announced size.
    let (size, first) = stream.new_session();
    let longest = display.1.min(1920);
    assert!(size.1.abs_diff(longest) <= 8 && size.0.abs_diff(display.0 * longest / display.1) <= 8, "{display:?} fitted into 1920: {size:?}");
    assert_eq!(stream.sample, first.data, "nothing before the first key frame");

    // Keys: HOME brings the launcher.
    stream.key(Keycode::HOME);
    wait_until("the launcher", || resumed_activity(&device).contains("launcher"));

    // A tap: open "Network & internet" in Settings.
    device.force_stop("com.android.settings").unwrap();
    device.start_app("com.android.settings").unwrap();
    wait_until("Settings", || resumed_activity(&device).contains("com.android.settings/"));
    let mut target = None;
    wait_until("the Settings list", || {
        target = device.ui_tree(0).ok().and_then(|tree| tree.elements.into_iter().find(|e| e.text == "Network & internet")).map(|e| e.bounds.center());
        target.is_some()
    });
    let before = resumed_activity(&device);
    stream.tap(stream.position(target.unwrap(), display));
    wait_until("the tap to open a page", || resumed_activity(&device) != before);

    // Text and clipboard in the settings search field.
    let field = "com.google.android.settings.intelligence:id/open_search_view_edit_text";
    device.force_stop("com.google.android.settings.intelligence").unwrap();
    device.shell("am start -a android.settings.APP_SEARCH_SETTINGS").unwrap();
    wait_until("the empty search field", || ui_text(&device, field).as_deref() == Some("Search settings"));
    for message in ControlMessage::text("wifi") {
        stream.session.send(&message).unwrap();
    }
    wait_until("typed text", || ui_text(&device, field).as_deref() == Some("wifi"));
    let clip = "Deskway clip ✓";
    stream.session.send(&ControlMessage::SetClipboard { sequence: 7, text: clip.into(), paste: true }).unwrap();
    stream.wait_for("the clipboard ack", |e| matches!(e, Event::Device(DeviceMessage::AckClipboard(7))).then_some(()));
    wait_until("pasted text", || ui_text(&device, field).as_deref() == Some(&format!("wifi{clip}")));
    stream.session.send(&ControlMessage::GetClipboard(CopyKey::None)).unwrap();
    let got = stream.wait_for("the clipboard", |e| match e {
        Event::Device(DeviceMessage::Clipboard(text)) => Some(text.clone()),
        _ => None,
    });
    assert_eq!(got, clip);
    stream.key(Keycode::BACK);
    stream.session.send(&ControlMessage::ExpandNotificationPanel).unwrap();
    stream.session.send(&ControlMessage::CollapsePanels).unwrap();

    // Rotation: a new size and a new self-contained key frame, then back.
    stream.session.send(&ControlMessage::RotateDevice).unwrap();
    let (landscape, _) = stream.new_session();
    assert!(landscape.0 > landscape.1, "landscape after rotating: {landscape:?}");
    stream.session.send(&ControlMessage::RotateDevice).unwrap();
    let (portrait, _) = stream.new_session();
    assert_eq!(portrait, size);

    // A keyframe request restarts capture: the same size, a new IDR.
    stream.session.request_keyframe().unwrap();
    let (again, unit) = stream.new_session();
    assert_eq!(again, size);
    assert!(unit.key);

    let sample = temp_dir().join("scrcpy-sample.h264");
    std::fs::create_dir_all(temp_dir()).unwrap();
    std::fs::write(&sample, &stream.sample).unwrap();
    eprintln!("H.264 sample: {} ({} bytes)", sample.display(), stream.sample.len());

    // The server dies: one typed end.
    device.shell("pkill -f com.genymobile.scrcpy.Server").unwrap();
    let end = stream.wait_for("the end", |e| match e {
        Event::Ended(end) => Some(format!("{end:?}")),
        _ => None,
    });
    assert!(end.starts_with("ServerExited") || end == format!("{:?}", End::Disconnected), "{end}");
    eprintln!("after killing the server: {end}");
    drop(stream);

    // A new session starts cleanly with a key frame.
    let mut stream = Stream::start(&device, &server, &scrcpy::Options { max_size: 1280, ..Default::default() });
    let (size, _) = stream.new_session();
    assert_eq!(size.1, display.1.min(1280));
    device.shell("wm user-rotation free").unwrap();
}
