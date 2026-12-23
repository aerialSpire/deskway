//! Devices this host proxies for its account besides itself (docs/devices.md): phones, tablets,
//! emulators and simulators it reaches through tools already on it. Each gets an opaque id
//! (`ids`); what identifies it physically stays here. The host reports them in its status;
//! whether anyone may open one is decided by the account (enabling it on the server) and by
//! its signed device switch, which the host enforces.

use std::path::Path;
use std::sync::Arc;

use anyhow::Result;
use wire::types::ProxiedDevice;

use crate::display::DisplayInfo;
use crate::platform::{Platform, Router};
use crate::workspace::Workspace;

// Its key names are shared with the Android app host (`platform::android`).
pub(crate) mod android;
pub mod ids;
#[cfg(not(target_os = "android"))]
pub mod ios;

pub use android::Android;

/// The proxied devices of this host.
pub struct Devices {
    android: Arc<Android>,
    #[cfg(not(target_os = "android"))]
    ios: Arc<ios::Ios>,
    /// The host's admitted AI sessions: their input is carried out on a device too.
    ai: std::sync::Mutex<Vec<String>>,
}

impl Devices {
    /// Starts following the tools devices are reached with; `changed` is called whenever the
    /// list changes. `dir` holds the id secret.
    pub fn start(dir: &Path, changed: Arc<dyn Fn() + Send + Sync>) -> Result<Devices> {
        let ids = Arc::new(ids::Ids::load(dir)?);
        Ok(Devices {
            android: Android::spawn(ids.clone(), dir.join("android"), changed.clone()),
            #[cfg(not(target_os = "android"))]
            ios: ios::Ios::spawn(ids, dir.to_path_buf(), changed),
            ai: Default::default(),
        })
    }

    /// The devices as the host reports them in status, at most `wire`'s limit.
    pub fn report(&self) -> Vec<ProxiedDevice> {
        let mut list = self.android.report();
        #[cfg(not(target_os = "android"))]
        list.extend(self.ios.report());
        list.truncate(MAX_REPORTED);
        list
    }

    /// The device with this id while it can be used.
    pub fn open(&self, id: &str) -> Option<Arc<Proxied>> {
        let opened = self.android.open(id);
        #[cfg(not(target_os = "android"))]
        let opened = opened.or_else(|| self.ios.open(id));
        let (device, new) = opened?;
        if new {
            device.platform.ai_sessions(self.ai.lock().unwrap().clone());
        }
        Some(device)
    }

    /// One round of previews of these devices, each sent on `out` as a host `thumb` as soon as
    /// it is taken (off the caller's thread: a phone takes a moment).
    pub fn thumbnails(self: &Arc<Self>, ids: Vec<String>, out: crate::wake::Wake<String>) {
        let devices = self.clone();
        std::thread::spawn(move || {
            use base64::Engine;
            for id in ids {
                let jpeg = devices.android.thumbnail(&id);
                #[cfg(not(target_os = "android"))]
                let jpeg = jpeg.or_else(|| devices.ios.thumbnail(&id));
                let Some(jpeg) = jpeg else { continue };
                let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
                let thumb = wire::signal::Signal::Thumb { screen: "0".into(), device: Some(id), data };
                let _ = out.send(serde_json::to_string(&thumb).expect("a thumb serializes"));
            }
        });
    }

    /// The AI sessions the host admitted now, for every device in use and every one opened later.
    pub fn ai_sessions(&self, sessions: Vec<String>) {
        let live = self.android.live();
        #[cfg(not(target_os = "android"))]
        let live = [live, self.ios.live()].concat();
        for device in live {
            device.platform.ai_sessions(sessions.clone());
        }
        *self.ai.lock().unwrap() = sessions;
    }
}

impl Devices {
    /// `virtual_devices`: the simulators of this host, where it has Xcode.
    pub fn virtual_devices(&self, args: &serde_json::Value) -> Result<serde_json::Value, crate::mcp::gate::ToolError> {
        #[cfg(not(target_os = "android"))]
        return self.ios.virtual_devices(args);
        #[cfg(target_os = "android")]
        Err(crate::mcp::gate::ToolError::new("unsupported", format!("no simulators here ({args})"), "Use a Mac with Xcode."))
    }
}

/// Whether this host can make and run simulators (a Mac with Xcode), which offers
/// `virtual_devices`.
pub fn simulators_available() -> bool {
    #[cfg(not(target_os = "android"))]
    return ios::simulators_available();
    #[cfg(target_os = "android")]
    false
}

/// A proxied device in use: what host sessions and AI tools reach it through, as they reach the
/// host's own desktop (a `Platform` for its screen and input, a `Workspace` for the rest).
pub struct Proxied {
    pub id: String,
    pub name: String,
    pub os: &'static str,
    /// How the host reaches it (`adb`, `wda`).
    pub access: &'static str,
    pub displays: Vec<DisplayInfo>,
    pub platform: Arc<dyn Platform>,
    pub workspace: Arc<dyn Workspace>,
    /// Its platform's events: to its desk session and to whoever waits for an answer.
    pub router: Arc<Router>,
    /// The tools it has (proto/tools.json names).
    pub tools: &'static [&'static str],
    /// Its own order of AI actions, so screen_changed compares actions on this device only.
    pub screen: Arc<crate::mcp::Screen>,
}

/// How many proxied devices one status names (proto/messages.json, status.proxied).
const MAX_REPORTED: usize = 64;
