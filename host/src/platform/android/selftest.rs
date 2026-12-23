//! `deskway-host bridge-selftest`: one session's round trip through the bridge and the app,
//! without a server. The app's instrumented test runs it and checks its exit status; each step
//! prints one line.

use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};

use super::bridge::{AppMessage, HostMessage};
use super::{annexb, link, Device};
use crate::platform::{Bytes, Constraints, Platform, PlatformEvent};

const SESSION: &str = "selftest";
const WAIT: Duration = Duration::from_secs(10);

pub fn selftest() -> Result<()> {
    let link = link::connect()?;
    println!("bridge: {} on Android API {}", link.model, link.sdk);
    let (events_tx, events) = channel();
    let device = Arc::new(Device::new(link.out.clone(), events_tx));
    let (others_tx, others) = channel();
    let incoming = link.incoming;
    let router = device.clone();
    std::thread::spawn(move || {
        for message in incoming {
            if let Some(other) = router.receive(message) {
                let _ = others_tx.send(other);
            }
        }
    });

    device.desk_claim(SESSION.into());
    let view = Constraints { w: 720, h: 1280, max_w: 720, max_h: 1280, fps: 30, level: 31 };
    device.video_start(SESSION.into(), 1, view, None, 1_000_000, false);
    let first = next_frame(&events).context("the first frame")?;
    println!("video: first frame {} bytes, starts the stream", first.len());
    device.keyframe(SESSION);
    let key = next_frame(&events).context("the key frame asked for")?;
    println!("video: key frame {} bytes, starts the stream", key.len());

    device.input_done(SESSION, "done-1".into());
    match next(&events, |e| matches!(e, PlatformEvent::InputDone { .. }))? {
        PlatformEvent::InputDone { id } if id == "done-1" => println!("input: done"),
        other => bail!("input: {other:?}"),
    }

    device.snapshot("still-1".into(), None, 480);
    match next(&events, |e| matches!(e, PlatformEvent::Snapshot { .. } | PlatformEvent::SnapshotFailed { .. }))? {
        PlatformEvent::Snapshot { w, h, jpeg, .. } => println!("still: {w}x{h}, {} bytes", jpeg.0.len()),
        _ => println!("still: not available"),
    }

    let _ = link.out.send(HostMessage::Apps { id: "apps-1".into() });
    match answer(&others).context("the app list")? {
        AppMessage::Apps { apps, .. } => println!("apps: {}", apps.len()),
        other => bail!("apps: {other:?}"),
    }
    let _ = link.out.send(HostMessage::Tree { id: "tree-1".into() });
    match answer(&others).context("the element tree")? {
        AppMessage::Tree { nodes, .. } => println!("tree: {} elements", nodes.len()),
        AppMessage::Failed { why, .. } => println!("tree: {why:?}"),
        other => bail!("tree: {other:?}"),
    }

    device.video_stop(SESSION);
    println!("ok");
    Ok(())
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

/// The app's next answer to a request, past the permission reports it sends as they change.
fn answer(others: &Receiver<AppMessage>) -> Result<AppMessage> {
    loop {
        match others.recv_timeout(WAIT).context("no answer from the app")? {
            AppMessage::State { .. } => {}
            message => return Ok(message),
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
