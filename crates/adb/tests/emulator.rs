//! Against a real Android emulator, never a phone: the AVD `deskway-test`, started headless
//! (`emulator -avd deskway-test -no-window -no-audio -no-snapshot-save`) and booted. Run with
//! `cargo +1.95.0 test -p deskway-adb --test emulator -- --ignored --test-threads=1`.
//! The scrcpy test downloads the pinned scrcpy-server into the test's temp folder.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use adb::scrcpy::{self, ControlMessage, CopyKey, DeviceMessage, End, Event, KeyAction, Keycode, Position, TouchAction};
use adb::{quote, Adb, Device, DeviceState, FileKind, Link};

const AVD: &str = "deskway-test";

/// The booted `deskway-test` emulator; panics for anything else.
fn emulator() -> Device {
    let adb = Adb::default();
    adb.ensure_running(None).unwrap();
    let info = adb
        .devices()
        .unwrap()
        .into_iter()
        .find(|d| d.link == Link::Emulator && d.state == DeviceState::Online)
        .expect("start the deskway-test emulator first");
    let device = adb.device(info.target());
    let props = device.properties().unwrap();
    assert_eq!(props.get("ro.boot.qemu.avd_name"), Some(AVD), "only the {AVD} AVD may be used");
    assert_eq!(props.get("sys.boot_completed"), Some("1"), "the emulator has not finished booting");
    device
}

fn temp_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("deskway-adb")
}

fn wait_until(what: &str, timeout: Duration, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + timeout;
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(250));
    }
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn tracking_lists_the_emulator() {
    let device = emulator();
    let adb::Target::Serial(serial) = device.target().clone() else { unreachable!() };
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

    let binary = device.exec("printf '\\000\\001\\r\\n\\377'").unwrap();
    assert_eq!(binary, [0, 1, b'\r', b'\n', 0xff], "exec is byte for byte");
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

    let mut back = Vec::new();
    assert_eq!(device.pull(&path, &mut back).unwrap(), data.len() as u64);
    assert!(back == data, "pulled bytes differ");

    assert_eq!(device.stat("/data/local/tmp/deskway-none").unwrap(), None);
    assert!(device.pull("/data/local/tmp/deskway-none", &mut Vec::new()).is_err());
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
    assert_eq!((display.physical.width, display.physical.height, display.density), (1080, 2400, 420));
    let battery = device.battery().unwrap();
    assert!(battery.percent <= 100);

    let png = device.screenshot().unwrap();
    assert!(png.len() > 1000);
    assert_eq!(&png[16..24], &[0, 0, 0x04, 0x38, 0, 0, 0x09, 0x60], "a 1080x2400 PNG");

    let tree = device.ui_tree(1).unwrap();
    assert!(!tree.elements.is_empty());
    assert!(tree.elements.iter().all(|e| tree.get(e.id) == Some(e)));
    assert!(tree.elements.iter().any(|e| e.bounds.right > 0));
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn forwards_are_added_and_removed() {
    let device = emulator();
    let port = device.forward(0, "localabstract:deskway-test-forward").unwrap();
    assert_ne!(port, 0);
    device.remove_forward(port).unwrap();
    assert!(device.remove_forward(port).is_err(), "already removed");
}

#[test]
#[ignore = "needs the deskway-test emulator"]
fn logcat_tail_and_stream() {
    let device = emulator();
    device.shell("log -t DeskwayAdbTail 'hello tail'").unwrap();
    let tail = device.logcat_tail(200, &["DeskwayAdbTail:I", "*:S"]).unwrap();
    assert!(tail.contains("hello tail"), "{tail}");
    assert!(!tail.lines().any(|l| l.contains("ActivityManager")), "the filter keeps other tags out");

    let mut stream = device.logcat_stream(&["DeskwayAdbStream:I", "*:S"]).unwrap();
    let stopper = stream.stopper().unwrap();
    let device_clone = device.clone();
    let writer = std::thread::spawn(move || {
        for _ in 0..20 {
            device_clone.shell("log -t DeskwayAdbStream ping").unwrap();
            std::thread::sleep(Duration::from_millis(250));
        }
    });
    let line = stream.find(|l| l.as_ref().is_ok_and(|l| l.contains("ping"))).expect("a streamed line").unwrap();
    assert!(line.contains("DeskwayAdbStream"));
    stopper.stop();
    writer.join().unwrap();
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
    assert!(device.packages(true).unwrap().iter().any(|p| p == package));
    assert!(device.start_app(package).is_err(), "it has no launcher activity");
    device.uninstall(package).unwrap();
    assert!(!device.packages(true).unwrap().iter().any(|p| p == package));
    assert!(device.uninstall(package).is_err(), "already removed");
}

/// The resumed activity, from the window manager.
fn resumed_activity(device: &Device) -> String {
    let text = device.shell("dumpsys activity activities").unwrap().stdout_text();
    text.lines().find(|l| l.contains("topResumedActivity")).unwrap_or_default().trim().to_string()
}

struct Stream {
    session: scrcpy::Session,
    size: (u32, u32),
    sample: Vec<u8>,
}

impl Stream {
    /// The next event, keeping the frame size and the video for the sample.
    fn next(&mut self, timeout: Duration) -> Event {
        let event = self.session.events().recv_timeout(timeout).expect("an event from the scrcpy session");
        match &event {
            Event::Size { width, height } => self.size = (*width, *height),
            Event::Video(unit) => self.sample.extend_from_slice(&unit.data),
            _ => {}
        }
        event
    }

    /// Waits for a size change and the key frame after it.
    fn new_session(&mut self) -> ((u32, u32), scrcpy::AccessUnit) {
        let deadline = Instant::now() + Duration::from_secs(15);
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
        let deadline = Instant::now() + Duration::from_secs(15);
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
    let server = scrcpy::ensure_server(&cache).unwrap();
    assert_eq!(scrcpy::ensure_server(&cache).unwrap(), server, "the cached copy is used");
    let display = device.display().unwrap().physical;
    let display = (display.width, display.height);
    device.shell("input keyevent KEYCODE_WAKEUP && wm dismiss-keyguard").unwrap();
    // Portrait, without auto-rotate: with it on, scrcpy thaws the rotation right after setting
    // it and the emulator's sensor (portrait) wins.
    device.shell("wm user-rotation lock 0").unwrap();

    let session = scrcpy::Session::start(&device, &server, &scrcpy::Options::default()).unwrap();
    let mut stream = Stream { session, size: (0, 0), sample: Vec::new() };

    // The first unit is a self-contained IDR at the announced size.
    let (size, first) = stream.new_session();
    assert_eq!(size, (864, 1920), "1080x2400 fitted into 1920");
    assert_eq!(stream.sample, first.data, "nothing before the first key frame");

    // Keys: HOME brings the launcher.
    stream.key(Keycode::HOME);
    wait_until("the launcher", Duration::from_secs(10), || resumed_activity(&device).contains("launcher"));

    // A tap: open "Network & internet" in Settings.
    device.force_stop("com.android.settings").unwrap();
    device.start_app("com.android.settings").unwrap();
    wait_until("Settings", Duration::from_secs(10), || resumed_activity(&device).contains("com.android.settings/"));
    let mut target = None;
    wait_until("the Settings list", Duration::from_secs(10), || {
        target = device.ui_tree(0).unwrap().elements.into_iter().find(|e| e.text == "Network & internet").map(|e| e.bounds.center());
        target.is_some()
    });
    let before = resumed_activity(&device);
    stream.tap(stream.position(target.unwrap(), display));
    wait_until("the tap to open a page", Duration::from_secs(10), || resumed_activity(&device) != before);

    // Text and clipboard in the settings search field.
    let field = "com.google.android.settings.intelligence:id/open_search_view_edit_text";
    device.force_stop("com.google.android.settings.intelligence").unwrap();
    device.shell("am start -a android.settings.APP_SEARCH_SETTINGS").unwrap();
    wait_until("the empty search field", Duration::from_secs(10), || ui_text(&device, field).as_deref() == Some("Search settings"));
    for message in ControlMessage::text("wifi") {
        stream.session.send(&message).unwrap();
    }
    wait_until("typed text", Duration::from_secs(10), || ui_text(&device, field).as_deref() == Some("wifi"));
    let clip = "Deskway clip ✓";
    stream.session.send(&ControlMessage::SetClipboard { sequence: 7, text: clip.into(), paste: true }).unwrap();
    stream.wait_for("the clipboard ack", |e| matches!(e, Event::Device(DeviceMessage::AckClipboard(7))).then_some(()));
    wait_until("pasted text", Duration::from_secs(10), || ui_text(&device, field).as_deref() == Some(&format!("wifi{clip}")));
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
    let session = scrcpy::Session::start(&device, &server, &scrcpy::Options { max_size: 1280, ..Default::default() }).unwrap();
    let mut stream = Stream { session, size: (0, 0), sample: Vec::new() };
    let (size, _) = stream.new_session();
    assert_eq!(size.1, 1280);
    device.shell("wm user-rotation free").unwrap();
}
