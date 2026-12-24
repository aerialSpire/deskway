//! The Android adapter on a real device, through the host's own tools and gate: run with an
//! emulator (or a test phone) connected to a running ADB server and named by its serial:
//! `DESKWAY_TEST_ADB_SERIAL=emulator-5556 cargo +1.95.0 test -p deskway-host
//! devices::android::device_tests -- --ignored --test-threads=1`.
//! They install nothing; they open Settings and its search, type, turn the screen and back,
//! read and set the clipboard, end the scrcpy-server they started, and write files under
//! /data/local/tmp, which they remove.

use std::path::PathBuf;
use std::sync::mpsc::Receiver;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use wire::types::TouchPoint;

use crate::devices::testing::AiTools;
use crate::devices::{Devices, Proxied};
use crate::platform::{Constraints, PlatformEvent};
use crate::session::SessionEvent;
use crate::tools::Output;

/// An emulator without a GPU on a busy computer takes its time.
const PATIENCE: Duration = Duration::from_secs(90);

fn until<T>(what: &str, mut found: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + PATIENCE;
    loop {
        if let Some(found) = found() {
            return found;
        }
        assert!(Instant::now() < deadline, "waited in vain for {what}\n{}", front());
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// What the device shows, and which of its programs failed lately.
fn front() -> String {
    let look = "dumpsys window displays | grep -E 'mCurrentFocus=|mFocusedApp='; logcat -d -b events | grep -E 'am_crash|am_anr' | tail -n 5";
    device().shell(look).map_or_else(|e| e.to_string(), |out| out.stdout_text())
}

/// The test device, by a connection beside the host's.
fn device() -> adb::Device {
    let serial = std::env::var("DESKWAY_TEST_ADB_SERIAL").expect("DESKWAY_TEST_ADB_SERIAL names the test device");
    let adb = adb::Adb::default();
    let info = adb.devices().unwrap().into_iter().find(|d| d.key == serial).expect("the test device is connected");
    adb.device(info.target())
}

/// The host's devices, and the test device as an AI client reaches it.
struct Rig {
    dir: PathBuf,
    devices: Arc<Devices>,
    id: String,
    phone: Arc<Proxied>,
    ai: AiTools,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = device().shell("wm user-rotation free; wm fixed-to-user-rotation default");
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Rig {
    /// The device awake, unlocked and upright, with Settings and its search (an app of its own)
    /// closed, whatever ran on it before.
    fn new() -> Rig {
        device().shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; am force-stop com.android.settings; am force-stop com.google.android.settings.intelligence; wm user-rotation lock 0").unwrap();
        until("an upright screen", || device().shell("dumpsys window displays").unwrap().stdout_text().contains("mDisplayRotation=ROTATION_0").then_some(()));
        // One after another: a fixed name keeps scrcpy-server from being fetched for each.
        let dir = std::env::temp_dir().join(format!("deskway-android-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let devices = Arc::new(Devices::start(&dir, Arc::new(|| {})).unwrap());
        // The id says nothing of the serial number: it comes from what the device says it is.
        let identity = device().properties().unwrap().identity().expect("the test device has an identity");
        let id = crate::devices::ids::Ids::load(&dir).unwrap().of("adb", &identity);
        let phone = until("the device to answer", || devices.open(&id));
        let ai = AiTools::on(&devices, phone.clone());
        Rig { dir, devices, id, phone, ai }
    }

    /// The element called `name`, once the screen shows it.
    fn element(&self, name: &str) -> Value {
        self.shown(name, &|node| node["name"] == name)
    }

    /// The text field on the screen, once it shows one. Some makers' search completes what is typed.
    fn field(&self) -> Value {
        self.shown("a text field", &|node| node["role"] == "EditText" || node["role"] == "AutoCompleteTextView")
    }

    fn shown(&self, what: &str, wanted: &dyn Fn(&Value) -> bool) -> Value {
        fn find<'a>(node: &'a Value, wanted: &dyn Fn(&Value) -> bool) -> Option<&'a Value> {
            if wanted(node) {
                return Some(node);
            }
            node["children"].as_array()?.iter().find_map(|c| find(c, wanted))
        }
        until(what, || match self.ai.call("ui_tree", json!({ "window": 1, "depth": 30, "max_nodes": 2000 })) {
            Ok(Output::Data(tree)) => find(&tree["root"], wanted).cloned(),
            _ => None,
        })
    }

    /// Opens the search of Settings, whose field has the focus and is empty.
    fn search(&self) -> Value {
        device().shell("am start -a android.settings.APP_SEARCH_SETTINGS").unwrap();
        self.field()
    }

    /// A viewer of the device, and what it is sent.
    fn watch(&self, bitrate: u32) -> Receiver<SessionEvent> {
        let (out, events) = std::sync::mpsc::channel();
        *self.phone.router.desk.lock().unwrap() = Some(out);
        self.phone.platform.desk_claim("viewer".into());
        let view = Constraints { w: 4000, h: 4000, max_w: 1920, max_h: 1080, fps: 24, level: 51 };
        self.phone.platform.video_start("viewer".into(), 1, view, None, bitrate, false);
        events
    }
}

/// The next event `pick` takes, others dropped.
fn next<T>(events: &Receiver<SessionEvent>, what: &str, mut pick: impl FnMut(PlatformEvent) -> Option<T>) -> T {
    let deadline = Instant::now() + PATIENCE;
    loop {
        let event = events.recv_timeout(deadline.saturating_duration_since(Instant::now())).unwrap_or_else(|_| panic!("no {what}"));
        let SessionEvent::Platform(event) = event else { continue };
        let event = if let PlatformEvent::CaptureUpdate { event, .. } = event { *event } else { event };
        if let Some(found) = pick(event) {
            return found;
        }
    }
}

fn picture(event: PlatformEvent) -> Option<bool> {
    if let PlatformEvent::Frame(data) = event { Some(crate::video::annexb::has_idr(&data.0)) } else { None }
}

fn size(event: PlatformEvent) -> Option<(u32, u32)> {
    if let PlatformEvent::EncodedSize { w, h, .. } = event { Some((w, h)) } else { None }
}

#[test]
#[ignore = "needs one Android device on a running ADB server"]
fn an_android_device_answers_the_host_tools() {
    let rig = Rig::new();
    let reported = rig.devices.report().into_iter().find(|d| d.id == rig.id).unwrap();
    assert_eq!((reported.online, reported.tools.len(), reported.displays.len()), (true, super::TOOLS.len(), 1));
    // A preview for the device list, sent as the host's thumb for that device.
    let (out, sent) = crate::wake::Waker::default().channel();
    rig.devices.thumbnails(vec![rig.id.clone()], out);
    let thumb: Value = serde_json::from_str(&sent.recv_timeout(PATIENCE).expect("a thumb")).unwrap();
    assert_eq!((thumb["type"].as_str(), thumb["device"].as_str(), thumb["screen"].as_str()), (Some("thumb"), Some(rig.id.as_str()), Some("0")));

    // The screen, then apps.
    let Output::Image { jpeg, about } = rig.ai.call("screenshot", json!({ "max_width": 540 })).unwrap() else { panic!("no picture") };
    assert!(jpeg.starts_with(&[0xff, 0xd8]) && about["width"] == 540, "{about}");
    rig.ai.data("app_open", json!({ "name": "com.android.settings" }));
    let window = until("Settings in front", || Some(rig.ai.data("windows", json!({}))[0].clone()).filter(|w| w["app"] == "com.android.settings"));
    assert_eq!((window["w"].as_i64(), window["h"].as_i64()), (Some(reported.displays[0].w.into()), Some(reported.displays[0].h.into())));
    let apps = rig.ai.data("app_list", json!({}));
    // By its name in the device's language. What else is installed stays out of the test's output.
    let settings = apps.as_array().unwrap().iter().find(|a| a["path"] == "com.android.settings").expect("Settings is listed");
    assert!(settings["name"].as_str().is_some_and(|name| !name.is_empty() && name != "com.android.settings"), "{settings}");
    assert_eq!(rig.ai.call("app_open", json!({ "name": "deskway-no-such-scheme://x" })).err().map(|e| e.code), Some("not_found"));

    // Text beyond ASCII, which the device's own text input cannot type.
    let text = "deskway \u{526a}\u{8d34}\u{677f}";
    rig.ai.data("clipboard_set", json!({ "text": text }));
    assert_eq!(rig.ai.data("clipboard_get", json!({}))["text"], text);
    let logs = rig.ai.data("logs", json!({ "lines": 20 }));
    assert!(logs["lines"].as_array().is_some_and(|l| !l.is_empty()));

    let about = rig.ai.data("device_info", json!({}));
    assert!(about["system_version"].is_string() && about["battery"]["percent"].is_u64() && about["storage"]["free_bytes"].is_u64(), "{about}");
    // A computer's tool the device lacks is not offered.
    assert_eq!(rig.ai.call("proc_start", json!({})).err().map(|e| e.code), Some("unsupported"));
}

#[test]
#[ignore = "needs one Android device on a running ADB server"]
fn commands_and_files_of_any_size() {
    let rig = Rig::new();
    let ran = rig.ai.data("run", json!({ "command": "echo deskway; exit 3", "wait_ms": 5000 }));
    assert_eq!((ran["exit_code"].as_u64(), ran["output"].as_str().map(str::trim)), (Some(3), Some("deskway")));
    let begun = Instant::now();
    let stopped = rig.ai.data("run", json!({ "command": "sleep 60", "wait_ms": 1000 }));
    assert!(stopped["stopped"] == true && begun.elapsed() < Duration::from_secs(20), "{stopped}");
    until("the command to end on the device", || (!device().shell("ps -A -o ARGS").unwrap().stdout_text().contains("sleep 60")).then_some(()));

    let path = "/data/local/tmp/deskway-test.txt";
    rig.ai.data("fs_write", json!({ "path": path, "text": "héllo" }));
    rig.ai.data("fs_write", json!({ "path": path, "text": " world", "append": true }));
    assert_eq!(rig.ai.data("fs_read", json!({ "path": path }))["text"], "héllo world");
    assert_eq!(rig.ai.data("fs_stat", json!({ "path": path }))["size"], 12);
    rig.ai.data("fs_delete", json!({ "path": path }));
    assert!(rig.ai.call("fs_stat", json!({ "path": path })).is_err());

    // More than one read gives, in parts as an AI client reads it.
    let line = "0123456789abcdef\n";
    device().shell(&format!("yes 0123456789abcdef | head -n 61681 > {path}")).unwrap();
    let mut whole = String::new();
    loop {
        let part = rig.ai.data("fs_read", json!({ "path": path, "offset": whole.len(), "length": 256 << 10 }));
        whole.push_str(part["text"].as_str().unwrap());
        if part["more"] == false {
            break;
        }
    }
    assert!(whole.len() > 1_000_000 && whole == line.repeat(61681), "{} bytes", whole.len());
    rig.ai.data("fs_delete", json!({ "path": path }));
}

#[test]
#[ignore = "needs one Android device on a running ADB server"]
fn text_reaches_the_focused_field() {
    let rig = Rig::new();
    rig.search();
    let named = |text: &str| until(text, || Some(rig.field()).filter(|e| e["name"] == text));
    rig.ai.data("type", json!({ "text": "wifi" }));
    named("wifi");
    rig.ai.data("type", json!({ "text": " \u{4f60}\u{597d} é \u{1f44b}" }));
    let mut field = named("wifi \u{4f60}\u{597d} é \u{1f44b}");
    for value in ["été", "plain"] {
        rig.ai.data("ui_act", json!({ "window": 1, "element": field["id"], "action": "set_value", "value": value }));
        field = named(value);
    }
}

/// On a device in English, whose Settings has these entries.
#[test]
#[ignore = "needs one Android device on a running ADB server"]
fn an_element_is_gone_with_its_page() {
    let rig = Rig::new();
    // Not an entry about the network, which fails with an emulator's telephony.
    rig.ai.data("app_open", json!({ "name": "com.android.settings" }));
    let open = json!({ "window": 1, "element": rig.element("Apps")["id"], "action": "invoke" });
    rig.ai.data("ui_act", open.clone());
    let gone = until("the entry to be gone", || rig.ai.call("ui_act", open.clone()).err());
    assert_eq!(gone.code, "not_found");
    rig.element("Default apps");
}

#[test]
#[ignore = "needs one Android device on a running ADB server"]
fn several_fingers_reach_the_device_at_once() {
    let rig = Rig::new();
    let device = device();
    rig.search();
    let display = &rig.phone.displays[0];
    // Where only this run touches, since the device lists its latest events whoever made them.
    let x = 0.3 + f64::from(std::process::id() % 100) / 250.0;
    let touch = |points: &[(u8, f64)]| {
        rig.phone.platform.touch("ai-test", points.iter().map(|(id, y)| TouchPoint { id: *id, x, y: *y }).collect());
        std::thread::sleep(Duration::from_millis(16));
    };
    for step in 0..12 {
        let spread = f64::from(step) * 0.02;
        touch(&[(0, 0.5 - spread), (1, 0.55 + spread)]);
    }
    touch(&[]);
    until("two fingers in one event", || {
        let dump = device.shell("dumpsys input").unwrap().stdout_text();
        // A phone as sold leaves out where: `MotionEvent(action=POINTER_UP(1)), age=66ms`, one finger of several lifted.
        let of_several = |event: &str| event.contains("MotionEvent(action=POINTER_UP") && !event.contains("pointers=[");
        // `pointers=[0: (360.0, 448.0), 1: (360.0, 1232.0)]`
        let both_here = |event: &str| {
            let (_, points) = event.split_once("pointers=[")?;
            let across: Vec<f64> = points.split_once(']')?.0.split('(').skip(1).filter_map(|p| p.split_once(',')?.0.parse().ok()).collect();
            Some(across.len() == 2 && across.iter().all(|at| (at - x * f64::from(display.w)).abs() < 2.0))
        };
        dump.lines().any(|l| both_here(l) == Some(true) || of_several(l)).then_some(())
    });
}

#[test]
#[ignore = "needs one Android device on a running ADB server"]
fn a_viewer_keeps_its_picture_through_turns_rates_and_a_dead_server() {
    let rig = Rig::new();
    let device = device();
    // Whatever is in front: a home screen, and some makers' Settings, stay upright.
    device.shell("wm fixed-to-user-rotation enabled").unwrap();
    let events = rig.watch(50_000_000);
    let upright = next(&events, "size", size);
    assert!(upright.0 < upright.1 && upright.1 <= 1920, "{upright:?}");
    assert!(next(&events, "a picture", picture), "a key frame first");

    device.shell("wm user-rotation lock 1").unwrap();
    let turned = next(&events, "the display", |e| if let PlatformEvent::Capturing { current, .. } = e { Some((current.w, current.h)) } else { None });
    assert!(turned.0 > turned.1, "{turned:?}");
    let wide = next(&events, "size", size);
    assert!(wide.0 > wide.1 && next(&events, "a picture", picture), "{wide:?}");
    device.shell("wm user-rotation lock 0").unwrap();
    assert_eq!(next(&events, "size", size), upright);
    assert!(next(&events, "a picture", picture));

    // A link that carries much less: a new session at that rate, seen from the phone's side.
    let sessions = || device.shell("ps -A -o ARGS | grep '[S]erver 5.2'").unwrap().stdout_text();
    rig.phone.platform.bitrate("viewer", 400_000);
    until("a session at the lower rate", || sessions().contains("video_bit_rate=400000").then_some(()));

    // The server dies while someone watches.
    device.shell("pkill -f com.genymobile.scrcpy.Server").unwrap();
    while events.try_recv().is_ok() {}
    assert!(next(&events, "a picture after the server died", picture), "a key frame first");

    // The clipboard both share: what is copied on the phone reaches the viewer.
    rig.phone.platform.clipboard_share("viewer", true);
    rig.ai.data("clipboard_set", json!({ "text": "copied on the phone \u{526a}" }));
    let text = next(&events, "the phone's text", |e| if let PlatformEvent::ClipboardChanged { text, .. } = e { text } else { None });
    assert_eq!(text, "copied on the phone \u{526a}");

    rig.phone.platform.video_stop("viewer");
}
