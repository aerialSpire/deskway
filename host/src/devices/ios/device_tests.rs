//! The iOS adapter on a booted simulator, through the host's own tools and gate. Needs a Mac
//! with Xcode and a booted iOS simulator, named by its UDID when there are several
//! (`DESKWAY_TEST_SIMULATOR=<udid>`):
//! `cargo +1.95.0 test -p deskway-host devices::ios::device_tests -- --ignored --test-threads=1`
//! (crates/wda/verify/mac-verify.sh runs it). The first run builds WebDriverAgent, which takes
//! minutes. It installs nothing; it opens Settings, types into its search field and sets the
//! simulator's pasteboard.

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
#[ignore = "needs a Mac with Xcode and a booted iOS simulator"]
fn a_simulator_answers_the_host_tools() {
    if !cfg!(target_os = "macos") {
        eprintln!("skipped: needs a Mac with Xcode (crates/wda/verify/mac-verify.sh)");
        return;
    }
    let dir = std::env::temp_dir().join(format!("deskway-ios-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // WebDriverAgent's source and build are kept between runs.
    #[cfg(unix)]
    if let Some(work) = std::env::var_os("DESKWAY_WDA_WORK") {
        let _ = std::os::unix::fs::symlink(work, dir.join("ios"));
    }
    let devices = Arc::new(Devices::start(&dir, Arc::new(|| {})).unwrap());
    let wanted = std::env::var("DESKWAY_TEST_SIMULATOR").ok().map(|udid| crate::devices::ids::Ids::load(&dir).unwrap().of("wda", &udid));
    let deadline = Instant::now() + Duration::from_secs(60);
    let reported = loop {
        let found = devices.report().into_iter().find(|d| d.online && d.form == wire::types::Form::Simulator && wanted.as_ref().is_none_or(|w| *w == d.id));
        if let Some(d) = found {
            break d;
        }
        assert!(Instant::now() < deadline, "no booted simulator");
        std::thread::sleep(Duration::from_millis(500));
    };
    assert_eq!(reported.tools, super::SIMULATOR_TOOLS);
    assert_eq!(reported.displays.len(), 1);
    let listed = devices.virtual_devices(&json!({ "action": "list" })).unwrap();
    assert!(listed["simulators"].as_array().unwrap().iter().any(|s| s["id"] == reported.id.as_str() && s["state"] == "booted"));

    let (out, sent) = crate::wake::Waker::default().channel();
    devices.thumbnails(vec![reported.id.clone()], out);
    let thumb: Value = serde_json::from_str(&sent.recv_timeout(Duration::from_secs(20)).expect("a thumb")).unwrap();
    assert_eq!((thumb["type"].as_str(), thumb["device"].as_str()), (Some("thumb"), Some(reported.id.as_str())));
    let device = devices.open(&reported.id).expect("the simulator opens");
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

    // The first call starts (and on the first run builds) WebDriverAgent.
    let opened = data("app_open", json!({ "name": "com.apple.Preferences" }));
    assert_eq!(opened["opened"], "com.apple.Preferences");
    let front = Instant::now() + Duration::from_secs(20);
    while data("windows", json!({}))[0]["app"] != "com.apple.Preferences" {
        assert!(Instant::now() < front, "Settings did not come to the front");
        std::thread::sleep(Duration::from_millis(500));
    }
    let Output::Image { jpeg, about } = call("screenshot", json!({ "max_width": 400 })).unwrap() else { panic!("no picture") };
    assert!(jpeg.starts_with(&[0xff, 0xd8]) && about["width"] == 400, "{about}");
    let tree = data("ui_tree", json!({ "window": 1 }));
    assert!(tree.to_string().contains("\"Application\""), "{tree:.300}");
    data("scroll", json!({ "x": 200, "y": 300, "down": -3 }));
    data("click", json!({ "x": 200, "y": 120 }));
    data("type", json!({ "text": "Gen" }));

    let text = "deskway \u{526a}\u{8d34}\u{677f}";
    data("clipboard_set", json!({ "text": text }));
    assert_eq!(data("clipboard_get", json!({}))["text"], text);
    let apps = data("app_list", json!({}));
    assert!(apps.as_array().unwrap().iter().any(|a| a["path"] == "com.apple.Preferences"), "{apps:.300}");
    let logs = data("logs", json!({ "lines": 20 }));
    assert!(logs["lines"].as_array().is_some_and(|l| !l.is_empty()));
    data("key", json!({ "keys": "BrowserHome" }));
    data("app_quit", json!({ "name": "com.apple.Preferences" }));

    // A level below a tool's refuses it; a computer's tool the simulator lacks is not offered.
    let view = Facts { levels: [(reported.id.clone(), wire::types::Level::View)].into(), ..Facts::default() };
    assert_eq!(gate.check("click", &json!({ "x": 1, "y": 1 }), &view, &reported.id, |_| true).err().map(|e| e.code), Some("not_allowed"));
    assert_eq!(call("run", json!({ "command": "true" })).err().map(|e| e.code), Some("unsupported"));
    let _ = std::fs::remove_dir_all(&dir);
}
