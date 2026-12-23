//! Devices this host proxies for its account besides itself (docs/devices.md): phones, tablets,
//! emulators and simulators it reaches through tools already on it. Each gets an opaque id
//! (`ids`); what identifies it physically stays here. The host reports them in its status;
//! whether anyone may open one is decided by the account (enabling it on the server) and by
//! its signed device switch, which the host enforces.

use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex};

use anyhow::Result;
use wire::types::ProxiedDevice;

use crate::display::DisplayInfo;
use crate::platform::{Platform, Router};
use crate::workspace::Workspace;

// Its key names are shared with the Android app host (`platform::android`).
pub(crate) mod android;
pub mod ids;
pub(crate) mod workspace;
#[cfg(not(target_os = "android"))]
pub mod ios;

/// One way of reaching devices from this host (ADB, WebDriverAgent). Every call may be made on the
/// signaling thread except `thumbnail`: none of the others may wait for a device.
pub(crate) trait Provider: Send + Sync {
    /// The devices as the host reports them in status.
    fn report(&self) -> Vec<ProxiedDevice>;
    /// The device with this id while it can be used, and whether it was made now. The same
    /// connection gives the same `Proxied`; a device that comes back is a new one.
    fn open(&self, id: &str) -> Option<(Arc<Proxied>, bool)>;
    /// The devices in use now.
    fn live(&self) -> Vec<Arc<Proxied>>;
    /// A preview of a device's screen, as JPEG.
    fn thumbnail(&self, id: &str) -> Option<Vec<u8>>;
}

/// The proxied devices of this host.
pub struct Devices {
    providers: Vec<Arc<dyn Provider>>,
    #[cfg(not(target_os = "android"))]
    ios: Arc<ios::Ios>,
    /// The host's admitted AI sessions: their input is carried out on a device too.
    ai: Mutex<Vec<String>>,
    /// The devices whose preview is being taken: a slow one is not asked again meanwhile.
    previewing: Mutex<HashSet<String>>,
}

impl Devices {
    /// Starts following the tools devices are reached with; `changed` is called whenever the
    /// list changes. `dir` holds the id secret.
    pub fn start(dir: &Path, changed: Arc<dyn Fn() + Send + Sync>) -> Result<Devices> {
        let ids = Arc::new(ids::Ids::load(dir)?);
        let android = android::Android::spawn(ids.clone(), dir.join("android"), changed.clone());
        #[cfg(not(target_os = "android"))]
        let ios = ios::Ios::spawn(ids, dir.to_path_buf(), changed);
        Ok(Devices {
            providers: vec![android, #[cfg(not(target_os = "android"))] ios.clone()],
            #[cfg(not(target_os = "android"))]
            ios,
            ai: Mutex::default(),
            previewing: Mutex::default(),
        })
    }

    /// The devices as the host reports them in status, at most `wire`'s limit.
    pub fn report(&self) -> Vec<ProxiedDevice> {
        let mut list: Vec<_> = self.providers.iter().flat_map(|p| p.report()).collect();
        list.truncate(MAX_REPORTED);
        list
    }

    /// The device with this id while it can be used.
    pub fn open(&self, id: &str) -> Option<Arc<Proxied>> {
        let (device, new) = self.providers.iter().find_map(|p| p.open(id))?;
        if new {
            device.platform.ai_sessions(self.ai.lock().unwrap().clone());
        }
        Some(device)
    }

    /// Whether `device` is still the connection its id reaches: not after it went away, even when
    /// the same device came back since.
    pub fn current(&self, device: &Arc<Proxied>) -> bool {
        self.providers.iter().flat_map(|p| p.live()).any(|live| Arc::ptr_eq(&live, device))
    }

    /// One round of previews of these devices, each sent on `out` as a host `thumb` as soon as
    /// it is taken. Each has a thread of its own: a phone takes a moment, and one that hangs
    /// holds up no other.
    pub fn thumbnails(self: &Arc<Self>, ids: Vec<String>, out: crate::wake::Wake<String>) {
        for id in ids {
            if !self.previewing.lock().unwrap().insert(id.clone()) {
                continue;
            }
            let (devices, out, asked) = (self.clone(), out.clone(), id.clone());
            let started = std::thread::Builder::new().name("device-preview".into()).spawn(move || {
                use base64::Engine;
                if let Some(jpeg) = devices.providers.iter().find_map(|p| p.thumbnail(&id)) {
                    let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
                    let thumb = wire::signal::Signal::Thumb { screen: "0".into(), device: Some(id.clone()), data };
                    let _ = out.send(serde_json::to_string(&thumb).expect("a thumb serializes"));
                }
                devices.previewing.lock().unwrap().remove(&id);
            });
            if started.is_err() {
                self.previewing.lock().unwrap().remove(&asked);
            }
        }
    }

    /// The AI sessions the host admitted now, for every device in use and every one opened later.
    pub fn ai_sessions(&self, sessions: Vec<String>) {
        for device in self.providers.iter().flat_map(|p| p.live()) {
            device.platform.ai_sessions(sessions.clone());
        }
        *self.ai.lock().unwrap() = sessions;
    }

    /// Ends the input of an AI session still under way on the devices in use that `which` picks:
    /// typing on an iPhone takes its time.
    pub fn release_input(&self, session: &str, which: impl Fn(&str) -> bool) {
        for device in self.providers.iter().flat_map(|p| p.live()).filter(|d| which(&d.id)) {
            device.platform.release_all(session);
        }
    }

    /// Ends the commands AI clients run on the devices in use that `which` picks. Each on a
    /// thread of its own: a phone may take a while to answer.
    pub fn stop_programs(&self, which: impl Fn(&str) -> bool) {
        for device in self.providers.iter().flat_map(|p| p.live()).filter(|d| which(&d.id)) {
            crate::workspace::stop_programs(device.workspace.clone());
        }
    }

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
    /// What it offers a browser session.
    pub caps: &'static [&'static str],
    /// Its own order of AI actions, so screen_changed compares actions on this device only.
    pub screen: Arc<crate::mcp::Screen>,
}

impl Proxied {
    /// Whether it offers a browser session this (`wire::caps`).
    pub fn has(&self, cap: &str) -> bool {
        self.caps.contains(&cap)
    }

    /// What a browser session with it may use: no input on a view-only host.
    pub fn caps(&self, view_only: bool) -> Vec<String> {
        self.caps.iter().filter(|cap| !(view_only && [wire::caps::INPUT, wire::caps::TOUCH].contains(cap))).map(|cap| cap.to_string()).collect()
    }
}

/// How many proxied devices one status names (proto/messages.json, status.proxied).
const MAX_REPORTED: usize = 64;

/// A device that is plugged in and out by a test, and records what it is asked to do.
#[cfg(test)]
pub(crate) mod testing {
    use std::sync::RwLock;

    use serde_json::Value;

    use super::*;
    use crate::mcp::gate::{Access, Gate, ToolError};
    use crate::platform::{Call, Forward};
    use crate::tools::{Ctx, Output, Session, Seen};
    use crate::workspace::{DesktopOp, MobileOp, Op};

    #[derive(Default)]
    pub struct Calls(pub Mutex<Vec<Call>>, pub Mutex<Vec<Op>>);

    impl Workspace for Calls {
        fn call(&self, op: Op) -> crate::workspace::Answer {
            self.1.lock().unwrap().push(op);
            Ok(Value::Null)
        }
        fn desktop(&self, _: DesktopOp) -> crate::workspace::Answer { Ok(Value::Null) }
        fn mobile(&self, _: MobileOp) -> crate::workspace::Answer { Ok(Value::Null) }
    }

    impl Forward for Calls {
        fn forward(&self, call: Call) {
            self.0.lock().unwrap().push(call);
        }
    }

    /// The one device of a host, when it is plugged in.
    #[derive(Default)]
    pub struct Port(Mutex<Option<Arc<Proxied>>>);

    pub const ID: &str = "0123456789abcdef0123456789abcdef";

    impl Port {
        /// A new connection of the device, and what it is asked to do.
        pub fn plug(&self) -> Arc<Calls> {
            let calls = Arc::new(Calls::default());
            let (_, received) = std::sync::mpsc::channel();
            *self.0.lock().unwrap() = Some(Arc::new(Proxied {
                id: ID.into(), name: "Phone".into(), os: "android", access: "adb", displays: Vec::new(),
                platform: calls.clone(), workspace: calls.clone(),
                router: Router::spawn_device(received), tools: &["screenshot", "click", "app_open", "audit_read"],
                caps: &[wire::caps::INPUT, wire::caps::DESK, wire::caps::CLIPBOARD, wire::caps::TOUCH], screen: Arc::default(),
            }));
            calls
        }

        pub fn unplug(&self) {
            *self.0.lock().unwrap() = None;
        }
    }

    impl Provider for Port {
        fn report(&self) -> Vec<ProxiedDevice> { Vec::new() }
        fn open(&self, id: &str) -> Option<(Arc<Proxied>, bool)> {
            self.0.lock().unwrap().clone().filter(|device| device.id == id).map(|device| (device, false))
        }
        fn live(&self) -> Vec<Arc<Proxied>> { self.0.lock().unwrap().iter().cloned().collect() }
        fn thumbnail(&self, _: &str) -> Option<Vec<u8>> { None }
    }

    /// The tools of an AI session on one proxied device, through the gate as its session calls
    /// them.
    pub struct AiTools {
        device: Arc<Proxied>,
        session: Session,
        gate: Gate,
        shown: Mutex<Seen>,
    }

    impl AiTools {
        pub fn on(devices: &Arc<Devices>, device: Arc<Proxied>) -> AiTools {
            devices.ai_sessions(vec!["ai-test".into()]);
            let host = Session { devices: Some(devices.clone()), ..Session::testing("ai-test") };
            let full = wire::types::Level::Full;
            let access = Access { host: "host".into(), levels: [("host".to_string(), full), (device.id.clone(), full)].into(), ..Default::default() };
            let gate = Gate::new(host.audit.clone(), host.client.clone(), host.session.clone(), Arc::new(RwLock::new(access)));
            AiTools { session: host.for_device(&device), device, gate, shown: Mutex::default() }
        }

        pub fn call(&self, name: &str, args: Value) -> Result<Output, ToolError> {
            let ctx = Ctx { host: &self.session, seen: &self.shown };
            let granted = self.gate.check(name, &args, &ctx.facts(), |n| self.device.tools.contains(&n))?;
            self.session.ready(name)?;
            crate::tools::function(name).expect("an offered tool")(&granted, &args, &ctx)
        }

        /// What a tool that must work answers.
        pub fn data(&self, name: &str, args: Value) -> Value {
            match self.call(name, args) {
                Ok(Output::Data(v)) => v,
                Ok(Output::Image { .. }) => panic!("{name}: an image"),
                Err(e) => panic!("{name}: {e:?}"),
            }
        }
    }

    impl Devices {
        /// A host whose devices are `port`'s.
        pub fn testing(port: Arc<Port>) -> Arc<Devices> {
            Arc::new(Devices {
                providers: vec![port],
                #[cfg(not(target_os = "android"))]
                ios: ios::Ios::testing(),
                ai: Mutex::default(),
                previewing: Mutex::default(),
            })
        }
    }
}
