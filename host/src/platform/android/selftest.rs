//! `deskway-host bridge-selftest`: the phone as sessions and AI clients reach it, through the
//! bridge and the app, without a server. First a desk session's calls on the `Device` (video,
//! a key frame, input, a still); then AI tools through the host's own tool functions and gate,
//! as `devices::android::device_tests` does for devices over ADB. The app's instrumented test
//! runs it and checks its exit status; each step prints one line.

use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use serde_json::{json, Value};

use super::bridge::AppMessage;
use super::phone::Phone;
use super::{link, TOOLS};
use crate::video::annexb;
use crate::auth::ClientIdentity;
use crate::mcp::gate::{Access, Gate};
use crate::mcp::Facts;
use crate::platform::{Bytes, Constraints, Platform, PlatformEvent, Router};
use crate::tools::{Ctx, Output, Session};

const DESK: &str = "selftest-desk";
const AI: &str = "selftest-ai";
const PHONE: &str = "phone";
const WAIT: Duration = Duration::from_secs(10);

pub fn selftest() -> Result<()> {
    let link = link::connect()?;
    println!("bridge: {} on Android API {}", link.model, link.sdk);
    let (phone, events) = Phone::new(&link);
    let phone = Arc::new(phone);
    let (states_tx, states) = channel();
    let incoming = link.incoming;
    let router = phone.clone();
    std::thread::spawn(move || {
        for message in incoming {
            if let Some(AppMessage::State { w, h, .. }) = router.receive(message) {
                let _ = states_tx.send((w, h));
            }
        }
    });
    let (w, h) = states.recv_timeout(WAIT).context("the app's first report")?;
    println!("screen: {w}x{h}");

    // A desk session.
    let device = phone.device.clone();
    device.desk_claim(DESK.into());
    let view = Constraints { w: 720, h: 1280, max_w: 1280, max_h: 720, fps: 30, level: 31 };
    device.video_start(DESK.into(), 1, view, None, 1_000_000, false);
    let size = match next(&events, |e| matches!(e, PlatformEvent::EncodedSize { .. }))? {
        PlatformEvent::EncodedSize { w, h, .. } => format!("{w}x{h}"),
        _ => unreachable!(),
    };
    let first = next_frame(&events).context("the first frame")?;
    println!("video: {size}, first frame {} bytes, starts the stream", first.len());
    device.keyframe(DESK);
    let key = next_frame(&events).context("the key frame asked for")?;
    println!("video: key frame {} bytes, starts the stream", key.len());
    device.mouse_move(DESK, 0.5, 0.5, 1);
    device.mouse_button(DESK, 0, true);
    device.mouse_button(DESK, 0, false);
    device.input_done(DESK, "done-1".into());
    match next(&events, |e| matches!(e, PlatformEvent::InputDone { .. }))? {
        PlatformEvent::InputDone { id } if id == "done-1" => println!("input: done"),
        other => bail!("input: {other:?}"),
    }
    device.video_stop(DESK);

    // AI tools, through the gate, on the same phone.
    let router = Router::spawn_device(events);
    device.ai_sessions(vec![AI.into()]);
    let facts = Facts {
        id: PHONE.into(), name: link.model.clone(), os: "android".into(),
        displays: vec![crate::display::DisplayInfo { id: "screen".into(), x: 0, y: 0, w: w as i32, h: h as i32, primary: true }], ..Facts::default()
    };
    let session = Session {
        facts: Arc::new(std::sync::RwLock::new(facts)), platform: Some(device.clone()),
        client: Arc::new(ClientIdentity { device: "selftest".into(), name: "Self-test".into() }),
        session: AI.into(), replies: router.replies.clone(), workspace: Some(phone.workspace.clone()),
        tunnels: Default::default(), admin: None, audit: Arc::new(crate::audit::Audit::new(None)), terminals: None, devices: None, marks: None,
    };
    let access = Access { host: PHONE.into(), levels: [(PHONE.into(), wire::types::Level::Full)].into(), ..Access::default() };
    let gate = Gate::new(session.audit.clone(), session.client.clone(), AI.into(), Arc::new(std::sync::RwLock::new(access)));
    let seen = std::sync::Mutex::default();
    let ctx = Ctx { host: &session, seen: &seen };
    let call = |name: &str, args: Value| -> Result<Output> {
        let tool = crate::tools::function(name).ok_or_else(|| anyhow!("no tool {name}"))?;
        let granted = gate.check(name, &args, &ctx.facts(), |n| TOOLS.contains(&n)).map_err(|e| anyhow!("{name}: {}: {}", e.code, e.message))?;
        tool(&granted, &args, &ctx).map_err(|e| anyhow!("{name}: {}: {}", e.code, e.message))
    };
    let data = |name: &str, args: Value| -> Result<Value> {
        match call(name, args)? {
            Output::Data(v) => Ok(v),
            Output::Image { .. } => bail!("{name}: an image"),
        }
    };

    println!("tool device_info: {}", data("device_info", json!({}))?["os"]);
    let Output::Image { jpeg, about } = call("screenshot", json!({ "max_width": 360 }))? else { bail!("screenshot: no picture") };
    println!("tool screenshot: {}x{}, {} bytes", about["width"], about["height"], jpeg.len());
    data("key", json!({ "keys": "Escape" }))?;
    data("app_open", json!({ "name": "com.android.settings" }))?;
    let opened = Instant::now() + Duration::from_secs(20);
    loop {
        let front = data("windows", json!({}))?[0]["app"].clone();
        if front == "com.android.settings" {
            println!("tool windows: {front}");
            break;
        }
        if Instant::now() > opened {
            bail!("Settings did not come to the front: {front}");
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    let tree = data("ui_tree", json!({ "window": 1 }))?;
    let named = tree.to_string().matches("\"name\"").count();
    println!("tool ui_tree: {named} named elements");
    let network = find(&tree["root"], "Network").context("Settings shows Network & internet")?;
    data("ui_act", json!({ "window": 1, "element": network, "action": "invoke" }))?;
    println!("tool ui_act: done");
    data("click", json!({ "x": 180, "y": 200 }))?;
    data("type", json!({ "text": "Wi" }))?;
    println!("tool click, type: done");
    println!("tool app_list: {} apps", data("app_list", json!({}))?.as_array().map_or(0, Vec::len));
    data("clipboard_set", json!({ "text": "deskway \u{526a}\u{8d34}\u{677f}" }))?;
    println!("tool clipboard_set: done");
    match call("notifications", json!({ "action": "list" })) {
        Ok(Output::Data(v)) => println!("tool notifications: {} shown", v["notifications"].as_array().map_or(0, Vec::len)),
        Ok(_) => bail!("notifications: an image"),
        Err(e) => println!("tool notifications: {e}"),
    }
    match call("clipboard_get", json!({})) {
        Err(e) if e.to_string().contains("unsupported") => println!("tool clipboard_get: not offered"),
        other => bail!("clipboard_get should not be offered: {:?}", other.map(|_| ())),
    }
    data("key", json!({ "keys": "Escape" }))?;
    println!("ok");
    Ok(())
}

/// The id of the first element whose name contains `name`.
fn find(node: &Value, name: &str) -> Option<String> {
    if node["name"].as_str().is_some_and(|n| n.contains(name)) {
        return node["id"].as_str().map(String::from);
    }
    node["children"].as_array()?.iter().find_map(|child| find(child, name))
}

fn next(events: &Receiver<PlatformEvent>, wanted: impl Fn(&PlatformEvent) -> bool) -> Result<PlatformEvent> {
    loop {
        let event = match events.recv_timeout(WAIT).context("no answer from the app")? {
            PlatformEvent::CaptureUpdate { event, .. } => *event,
            event => event,
        };
        if wanted(&event) {
            return Ok(event);
        }
    }
}

/// The next frame, which the device lets through only from a complete key frame on.
fn next_frame(events: &Receiver<PlatformEvent>) -> Result<Vec<u8>> {
    let PlatformEvent::Frame(Bytes(data)) = next(events, |e| matches!(e, PlatformEvent::Frame(_)))? else { unreachable!() };
    if !annexb::starts_stream(&data) {
        bail!("the frame does not start the stream");
    }
    Ok(data)
}
