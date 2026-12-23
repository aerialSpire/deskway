//! The Android adapter on a real device, through the host's own tools and gate: run with an
//! emulator (or a test phone) connected to a running ADB server, named by its serial when there
//! are several (`DESKWAY_TEST_ADB_SERIAL=emulator-5556`):
//! `cargo +1.95.0 test -p deskway-host devices::android::device_tests -- --ignored --test-threads=1`.
//! It installs nothing and changes no setting; it opens Settings, types into its search field,
//! reads and sets the clipboard, and writes one file under /data/local/tmp, which it removes.

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::auth::ClientIdentity;
use crate::devices::Devices;
use crate::mcp::gate::{Gate, ToolError};
use crate::mcp::Facts;
use crate::tools::{Ctx, Output, Session};

fn host_session(devices: Arc<Devices>, levels: Facts) -> Session {
    Session {
        facts: Arc::new(std::sync::RwLock::new(levels)),
        platform: None,
        client: Arc::new(ClientIdentity { device: "c1".into(), name: "Test".into() }),
        session: "ai-test".into(),
        replies: Arc::default(),
        workspace: None,
        tunnels: Default::default(),
        admin: None,
        audit: Arc::new(crate::audit::Audit::new(None)),
        terminals: None,
        devices: Some(devices),
    }
}

#[test]
#[ignore = "needs one Android device on a running ADB server"]
fn an_android_device_answers_the_host_tools() {
    let dir = std::env::temp_dir().join(format!("deskway-android-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let devices = Arc::new(Devices::start(&dir, Arc::new(|| {})).unwrap());
    let wanted = std::env::var("DESKWAY_TEST_ADB_SERIAL").ok().map(|serial| crate::devices::ids::Ids::load(&dir).unwrap().of("adb", &serial));
    let deadline = Instant::now() + Duration::from_secs(30);
    let reported = loop {
        let list = devices.report();
        if let Some(d) = list.into_iter().find(|d| d.online && wanted.as_ref().is_none_or(|w| *w == d.id)) {
            break d;
        }
        assert!(Instant::now() < deadline, "no online Android device");
        std::thread::sleep(Duration::from_millis(300));
    };
    assert_eq!(reported.tools, super::TOOLS);
    assert_eq!(reported.displays.len(), 1);
    // A preview for the device list, sent as the host's thumb for that device.
    let (out, sent) = crate::wake::Waker::default().channel();
    devices.thumbnails(vec![reported.id.clone()], out);
    let thumb: Value = serde_json::from_str(&sent.recv_timeout(Duration::from_secs(20)).expect("a thumb")).unwrap();
    assert_eq!((thumb["type"].as_str(), thumb["device"].as_str(), thumb["screen"].as_str()), (Some("thumb"), Some(reported.id.as_str()), Some("0")));
    let device = devices.open(&reported.id).expect("the device opens");
    devices.ai_sessions(vec!["ai-test".into()]);

    let levels = Facts { levels: [(reported.id.clone(), wire::types::Level::Full)].into(), ..Facts::default() };
    let session = host_session(devices.clone(), levels).for_device(&device);
    let gate = Gate { audit: session.audit.clone(), client: session.client.clone(), session: session.session.clone() };
    let shot = std::sync::Mutex::default();
    let ctx = Ctx { host: &session, shot: &shot };
    let call = |name: &str, args: Value| -> Result<Output, ToolError> {
        let tool = crate::tools::function(name).unwrap();
        let facts = ctx.facts();
        let granted = gate.check(name, &args, &facts, &reported.id, |n| device.tools.contains(&n))?;
        tool(&granted, &args, &ctx)
    };
    let data = |name: &str, args: Value| match call(name, args) {
        Ok(Output::Data(v)) => v,
        Ok(Output::Image { .. }) => panic!("{name}: an image"),
        Err(e) => panic!("{name}: {e:?}"),
    };

    // The screen, then input in its pixels.
    let Output::Image { jpeg, about } = call("screenshot", json!({ "max_width": 540 })).unwrap() else { panic!("no picture") };
    assert!(jpeg.starts_with(&[0xff, 0xd8]) && about["width"] == 540, "{about}");
    data("key", json!({ "keys": "Escape" }));
    data("app_open", json!({ "name": "com.android.settings" }));
    // A cold start on an emulator without a GPU takes a while.
    let opened = Instant::now() + Duration::from_secs(20);
    while data("windows", json!({}))[0]["app"] != "com.android.settings" {
        assert!(Instant::now() < opened, "Settings did not come to the front");
        std::thread::sleep(Duration::from_millis(500));
    }
    let tree = data("ui_tree", json!({ "window": 1 }));
    let text = tree.to_string();
    assert!(text.contains("\"role\""), "{text:.300}");
    data("click", json!({ "x": 270, "y": 400 }));
    data("type", json!({ "text": "Wi" }));

    // Clipboard, apps, logs, a command and a file round trip.
    // Text beyond ASCII, which the device's own text input cannot type.
    let text = "deskway \u{526a}\u{8d34}\u{677f}";
    data("clipboard_set", json!({ "text": text }));
    assert_eq!(data("clipboard_get", json!({}))["text"], text);
    let apps = data("app_list", json!({}));
    assert!(apps.is_array());
    let logs = data("logs", json!({ "lines": 20 }));
    assert!(logs["lines"].as_array().is_some_and(|l| !l.is_empty()));
    let ran = data("run", json!({ "command": "echo deskway; exit 3", "wait_ms": 5000 }));
    assert_eq!((ran["exit_code"].as_u64(), ran["output"].as_str().map(str::trim)), (Some(3), Some("deskway")));
    let path = "/data/local/tmp/deskway-test.txt";
    data("fs_write", json!({ "path": path, "text": "héllo" }));
    data("fs_write", json!({ "path": path, "text": " world", "append": true }));
    assert_eq!(data("fs_read", json!({ "path": path }))["text"], "héllo world");
    assert_eq!(data("fs_stat", json!({ "path": path }))["size"], 12);
    data("fs_delete", json!({ "path": path }));
    assert!(call("fs_stat", json!({ "path": path })).is_err());
    data("key", json!({ "keys": "Escape" }));

    // A level below a tool's refuses it; a computer's tool the device lacks is not offered.
    let view = Facts { levels: [(reported.id.clone(), wire::types::Level::View)].into(), ..Facts::default() };
    assert_eq!(gate.check("click", &json!({ "x": 1, "y": 1 }), &view, &reported.id, |_| true).err().map(|e| e.code), Some("not_allowed"));
    assert_eq!(call("proc_start", json!({})).err().map(|e| e.code), Some("unsupported"));
    let _ = std::fs::remove_dir_all(&dir);
}
