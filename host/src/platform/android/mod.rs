//! The Android host: the Linux host's core (`linux`), run by the Deskway app as its own
//! program, which it reaches over the bridge (`bridge`). The app shows its status, stops it,
//! and carries out on the phone what [`Device`] asks: the screen through MediaCodec, input
//! through its accessibility service.
//!
//! The bridge's format and the device logic are plain code, tested on every system; the socket
//! and the program's entries exist only on Android.

mod annexb;
pub mod bridge;
mod device;
#[cfg(target_os = "android")]
mod link;
#[cfg(target_os = "android")]
mod selftest;

#[cfg(target_os = "android")]
pub use device::Device;
#[cfg(target_os = "android")]
pub use selftest::selftest;

/// Runs the host for the app: its status goes to the app, and the app's Stop (or the bridge
/// closing) ends it.
#[cfg(target_os = "android")]
pub fn run() -> anyhow::Result<()> {
    use bridge::{AppMessage, HostMessage};

    let link = link::connect()?;
    eprintln!("bridge: {} on Android API {}", link.model, link.sdk);
    let out = link.out.clone();
    let shown = std::sync::Mutex::new(None);
    super::serve(Box::new(move |status| {
        let now = (status.online, status.problem);
        let mut shown = shown.lock().unwrap();
        if shown.as_ref() != Some(&now) {
            let _ = out.send(HostMessage::Status { online: now.0, problem: now.1.clone() });
            *shown = Some(now);
        }
    }), move |control| {
        let incoming = link.incoming;
        let started = std::thread::Builder::new().name("bridge-control".into()).spawn(move || {
            for message in incoming {
                match message {
                    AppMessage::Stop => break,
                    AppMessage::State { accessibility, projection, notifications } => {
                        eprintln!("permissions: accessibility {accessibility}, projection {projection}, notifications {notifications}");
                    }
                    // The desk is not offered by this host yet: nothing asks for frames or stills.
                    _ => eprintln!("bridge: a message no session asked for"),
                }
            }
            let _ = control.send(crate::signal::Control::Quit);
        });
        if let Err(e) = started {
            eprintln!("bridge: {e}");
        }
    })
}
