//! The Android host: the Linux host's core (`linux`), run by the Deskway app as its own
//! program, which it reaches over the bridge (`bridge`). The app shows its status, stops it,
//! and carries out on the phone what [`Device`] (the screen and input of desk sessions and AI
//! tools) and [`AppWorkspace`] (apps, elements, clipboard, notifications) ask: the screen
//! through MediaCodec, the rest through its accessibility service and notification listener.
//!
//! The bridge's format, the device and workspace logic are plain code, tested on every system;
//! the socket and the program's entries exist only on Android.

pub mod bridge;
mod device;
#[cfg(target_os = "android")]
mod link;
#[cfg(target_os = "android")]
mod selftest;
mod workspace;

#[cfg(target_os = "android")]
pub use device::Device;
#[cfg(target_os = "android")]
pub use phone::shared_storage;
#[cfg(target_os = "android")]
pub use selftest::selftest;
#[cfg(target_os = "android")]
pub use workspace::{AppWorkspace, Requests};

/// The tools the app's phone offers (proto/tools.json names): the screen ones through
/// [`Device`], files, programs and terminals with the app's own rights, and what [`AppWorkspace`]
/// can do. Android lets no app read the clipboard from the background, quit another app or
/// move windows, and installing apps or reading the system log needs ADB: those are left out.
pub const TOOLS: &[&str] = &[
    "device_info", "audit_read", "screenshot", "wait_for", "click", "move", "drag", "scroll", "key", "type", "gesture",
    "run", "proc_start", "proc_write", "proc_read", "proc_kill", "proc_list",
    "fs_list", "fs_stat", "fs_read", "fs_write", "fs_hash", "fs_move", "fs_delete",
    "terminal_list", "terminal_read", "terminal_write", "terminal_open", "terminal_rename", "terminal_close",
    "clipboard_set", "tunnel",
    "windows", "app_list", "app_open", "ui_tree", "ui_act", "notifications",
];

#[cfg(target_os = "android")]
mod phone {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU8, Ordering};
    use std::sync::mpsc::Receiver;
    use std::sync::{Arc, Mutex};

    use super::bridge::AppMessage;
    use super::{link, AppWorkspace, Device, Requests, TOOLS};
    use crate::platform::{DesktopFeatures, PlatformEvent};
    use crate::signal::DesktopParams;

    const ACCESSIBILITY: u8 = 1;
    const PROJECTION: u8 = 2;
    const FILES: u8 = 4;

    /// What the person allows on the phone now, as the app last said. The desk's caps are a
    /// plain function, so they read it here.
    static ALLOWED: AtomicU8 = AtomicU8::new(0);

    fn allowed(what: u8) -> bool {
        ALLOWED.load(Ordering::Relaxed) & what != 0
    }

    /// The storage the phone's apps share (photos, downloads, documents), once the person allowed
    /// its files; the app names it.
    pub fn shared_storage() -> Option<PathBuf> {
        std::env::var_os("EXTERNAL_STORAGE").filter(|_| allowed(FILES)).map(PathBuf::from)
    }

    /// The desk while screen projection is allowed; input while the accessibility service is on.
    fn caps(view_only: bool) -> Vec<String> {
        let mut caps = Vec::new();
        if allowed(PROJECTION) {
            caps.extend([wire::caps::DESK, wire::caps::REPROBE]);
        }
        if allowed(ACCESSIBILITY) && !view_only {
            caps.extend([wire::caps::INPUT, wire::caps::TOUCH]);
        }
        caps.into_iter().map(String::from).collect()
    }

    /// The phone as the host reaches it: its screen and input, its workspace, and where the
    /// app's messages go.
    pub struct Phone {
        pub device: Arc<Device>,
        pub requests: Arc<Requests>,
        pub workspace: Arc<AppWorkspace>,
        screen: Arc<Mutex<(u32, u32)>>,
        form: wire::types::Form,
    }

    impl Phone {
        /// The phone and what its device reports.
        pub fn new(link: &link::Link) -> (Phone, Receiver<PlatformEvent>) {
            let (events_tx, events) = std::sync::mpsc::channel();
            let requests = Arc::new(Requests::new(link.out.clone()));
            let screen = Arc::new(Mutex::new((0, 0)));
            let phone = Phone {
                device: Arc::new(Device::new(link.out.clone(), events_tx, link.level)),
                workspace: Arc::new(AppWorkspace::new(requests.clone(), screen.clone(), shared_storage)),
                requests,
                screen,
                form: link.form,
            };
            (phone, events)
        }

        /// What desk sessions reach.
        pub fn desktop(&self, events: Receiver<PlatformEvent>) -> DesktopParams {
            DesktopParams {
                features: DesktopFeatures { caps, ai_awake: |_| {}, tools: Some(TOOLS), form: Some(self.form) },
                platform: self.device.clone(),
                events,
                // Without either, nothing on the screen can be seen or done.
                can_host: Box::new(|| allowed(ACCESSIBILITY | PROJECTION)),
            }
        }

        /// Takes a message from the app: answers to their requests, the device's reports, and
        /// the permissions. Gives back the permissions (after taking them) and what is not the
        /// phone's (the app's Stop).
        pub fn receive(&self, message: AppMessage) -> Option<AppMessage> {
            let message = self.requests.answer(message).and_then(|m| self.device.receive(m))?;
            if let AppMessage::State { accessibility, projection, files, locked, w, h, .. } = &message {
                let on = [(accessibility, ACCESSIBILITY), (projection, PROJECTION), (files, FILES)];
                ALLOWED.store(on.iter().filter(|(on, _)| **on).fold(0, |all, (_, what)| all | what), Ordering::Relaxed);
                *self.screen.lock().unwrap() = (*w, *h);
                self.device.screen(*w, *h);
                self.device.locked(*locked);
            }
            Some(message)
        }
    }
}

/// Runs the host for the app: its status goes to the app, desk sessions and AI tools reach the
/// phone through it, and the app's Stop (or the bridge closing) ends it.
#[cfg(target_os = "android")]
pub fn run() -> anyhow::Result<()> {
    use bridge::{AppMessage, HostMessage};
    use crate::signal::Control;

    let link = link::connect()?;
    eprintln!("bridge: {} ({}) on Android API {}", link.model, link.form.as_str(), link.sdk);
    let (phone, events) = phone::Phone::new(&link);
    let desktop = phone.desktop(events);
    let workspace = phone.workspace.clone();
    let out = link.out.clone();
    let shown = std::sync::Mutex::new(None);
    super::serve(Box::new(move |status| {
        let in_use = !status.workspaces.is_empty() || !status.ai_sessions.is_empty();
        let now = (status.online, in_use, status.problem);
        let mut shown = shown.lock().unwrap();
        if shown.as_ref() != Some(&now) {
            let _ = out.send(HostMessage::Status { online: now.0, in_use: now.1, problem: now.2.clone() });
            *shown = Some(now);
        }
    }), Some(desktop), workspace, move |control| {
        let incoming = link.incoming;
        let started = std::thread::Builder::new().name("bridge-in".into()).spawn(move || {
            for message in incoming {
                match phone.receive(message) {
                    None => {}
                    Some(AppMessage::Stop) => break,
                    Some(AppMessage::State { .. }) => {
                        let _ = control.send(Control::DeskChanged);
                    }
                    // A late answer to a request that gave up waiting.
                    Some(_) => {}
                }
            }
            let _ = control.send(Control::Quit);
        });
        if let Err(e) = started {
            eprintln!("bridge: {e}");
        }
    })
}
