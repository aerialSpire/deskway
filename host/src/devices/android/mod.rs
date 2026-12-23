//! Android devices this host reaches through the ADB server already running on it (docs/devices.md,
//! Android): one watcher thread follows the server's device list, and each device that comes
//! online is probed once for its name, form and screen. The server is started here only from the
//! `adb` that `deskway-host android setup` installed: a host whose person never uses ADB is left
//! as it was, and a host that runs as a service never runs a program from a person's folders.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use adb::{Adb, DeviceInfo, DeviceState, Link, Target};
use wire::types::{Access, Display, Form, Problem, ProxiedDevice, ProxiedOs};

use super::ids::Ids;
use super::Proxied;
use crate::platform::Router;

pub(crate) mod cli;
pub(crate) mod input;
mod screen;
#[cfg(test)]
mod device_tests;
mod workspace;

/// The tools an Android device has: the screen ones through its `Platform`, the rest through its
/// workspace (proto/tools.json names).
pub const TOOLS: &[&str] = &[
    "device_info", "screenshot", "wait_for", "click", "move", "drag", "scroll", "key", "type",
    "run", "fs_list", "fs_stat", "fs_read", "fs_write", "fs_hash", "fs_move", "fs_delete",
    "clipboard_get", "clipboard_set", "windows", "app_list", "app_open", "app_quit", "ui_tree", "ui_act",
    "app_install", "app_uninstall", "logs",
];

/// What an online device offers a browser session.
const CAPS: &[&str] = &[wire::caps::INPUT, wire::caps::DESK];

/// How often the watcher looks for an ADB server while none is running, and waits after the
/// server's list ends (it restarted or stopped).
const LOOK_EVERY: Duration = Duration::from_secs(10);

/// What a probe of an online device learned.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Probe {
    pub name: String,
    pub tablet: bool,
    pub width: u32,
    pub height: u32,
}

/// One device the server lists, as this host knows it.
struct Entry {
    info: DeviceInfo,
    /// Learned once it was online; kept while it is away, so its name stays.
    probe: Option<Probe>,
    /// Its screen and workspace while someone uses it; dropped when it goes offline, which ends
    /// its capture and input.
    live: Option<Arc<Proxied>>,
}

/// The Android devices of this host.
pub struct Android {
    ids: Arc<Ids>,
    /// Where scrcpy-server and an installed `adb` are kept.
    cache: PathBuf,
    entries: Mutex<BTreeMap<String, Entry>>,
}

impl Android {
    /// Follows the ADB server from now on; `changed` is called whenever the list changes.
    pub fn spawn(ids: Arc<Ids>, cache: PathBuf, changed: Arc<dyn Fn() + Send + Sync>) -> Arc<Android> {
        let android = Arc::new(Android { ids, cache, entries: Mutex::new(BTreeMap::new()) });
        let watched = android.clone();
        std::thread::Builder::new()
            .name("android-devices".into())
            .spawn(move || watched.watch(&*changed))
            .expect("spawn the Android watcher");
        android
    }

    fn watch(&self, changed: &dyn Fn()) {
        let adb = Adb::default();
        loop {
            let installed = adb::platform_tools::installed(&self.cache);
            if adb.version().is_ok() || installed.is_some_and(|program| adb.ensure_running(Some(&program)).is_ok()) {
                if let Ok(tracker) = adb.track_devices() {
                    for list in tracker {
                        let Ok(list) = list else { break };
                        if self.update(&adb, list) {
                            changed();
                        }
                    }
                }
            }
            // The server is gone: its devices are no longer reachable.
            if self.update(&adb, Vec::new()) {
                changed();
            }
            std::thread::sleep(LOOK_EVERY);
        }
    }

    /// Takes the server's list, probing devices that came online. Whether anything changed.
    fn update(&self, adb: &Adb, list: Vec<DeviceInfo>) -> bool {
        let mut entries = self.entries.lock().unwrap();
        let before: Vec<_> = entries.values().map(|e| (e.info.key.clone(), e.info.state.clone(), e.probe.clone())).collect();
        let listed: Vec<String> = list.iter().map(|d| d.key.clone()).collect();
        for info in list {
            let known = entries.remove(&info.key);
            let probe = known.as_ref().and_then(|e| e.probe.clone());
            let probe = match (&probe, &info.state) {
                (None, DeviceState::Online) => probe_device(adb, &info.target()),
                _ => probe,
            };
            // The same connection keeps its screen; a new one (reconnected) starts afresh.
            let live = known.and_then(|e| e.live).filter(|_| info.state == DeviceState::Online);
            entries.insert(info.key.clone(), Entry { info, probe, live });
        }
        // A device the server no longer lists stays, offline, until the host restarts: its record
        // on the server keeps its name and switch, and it may come back on another cable.
        for (key, entry) in entries.iter_mut() {
            if !listed.contains(key) {
                entry.info.state = DeviceState::Offline;
                entry.live = None;
            }
        }
        let after: Vec<_> = entries.values().map(|e| (e.info.key.clone(), e.info.state.clone(), e.probe.clone())).collect();
        before != after
    }

    /// The devices as the host reports them in status.
    pub fn report(&self) -> Vec<ProxiedDevice> {
        let entries = self.entries.lock().unwrap();
        entries.values().map(|e| describe(&self.ids, &e.info, e.probe.as_ref(), TOOLS, CAPS)).collect()
    }

    /// The device with this id while it is online and answered its probe: its screen and
    /// workspace, made on first use.
    /// A preview of an online device's screen, as JPEG.
    pub fn thumbnail(&self, id: &str) -> Option<Vec<u8>> {
        let target = {
            let entries = self.entries.lock().unwrap();
            let e = entries.values().find(|e| e.info.state == DeviceState::Online && self.ids.of("adb", &e.info.key) == id)?;
            e.info.target()
        };
        let still = screen::still(&Adb::default().device(target), crate::video::THUMB_WIDTH as u32)?;
        crate::video::jpeg(&still, crate::video::THUMB_QUALITY)
    }

    /// The devices in use now.
    pub fn live(&self) -> Vec<Arc<Proxied>> {
        self.entries.lock().unwrap().values().filter_map(|e| e.live.clone()).collect()
    }

    /// And whether it was made now.
    pub fn open(&self, id: &str) -> Option<(Arc<Proxied>, bool)> {
        let mut entries = self.entries.lock().unwrap();
        let entry = entries.values_mut().find(|e| self.ids.of("adb", &e.info.key) == id)?;
        let probe = entry.probe.clone().filter(|_| entry.info.state == DeviceState::Online)?;
        if let Some(live) = &entry.live {
            return Some((live.clone(), false));
        }
        // Tied to this connection: after a reconnection the transport id differs and every call
        // on the old one fails, rather than reaching whatever device now has the serial.
        let target = entry.info.transport_id.map_or_else(|| entry.info.target(), Target::TransportId);
        let device = Adb::default().device(target);
        let display = Display { id: "0".into(), x: 0, y: 0, w: probe.width as i32, h: probe.height as i32, primary: true };
        let (events, received) = std::sync::mpsc::channel();
        let screen = Arc::new(screen::Screen::new(device.clone(), self.cache.clone(), display.clone(), events));
        let workspace = Arc::new(workspace::AndroidWorkspace::new(device, screen.clone()));
        let live = Arc::new(Proxied {
            id: id.to_string(), name: probe.name, os: "android", access: "adb", displays: vec![display],
            platform: screen, workspace, router: Router::spawn_device(received), tools: TOOLS,
            screen: Arc::default(),
        });
        entry.live = Some(live.clone());
        Some((live, true))
    }
}

/// Learns a device's name, whether it is a tablet, and its screen size. None when it does not
/// answer: it is probed again when it next comes online.
fn probe_device(adb: &Adb, target: &Target) -> Option<Probe> {
    let device = adb.device(target.clone());
    let props = device.properties().ok()?;
    let display = device.display().ok()?;
    let size = display.override_size.unwrap_or(display.physical);
    Some(Probe {
        name: device_name(props.manufacturer().or(props.brand()), props.model()),
        tablet: props.get("ro.build.characteristics").is_some_and(|c| c.split(',').any(|c| c == "tablet")),
        width: size.width,
        height: size.height,
    })
}

/// "Google Pixel 8", without repeating a maker the model already names ("Pixel" by Google, but
/// "Samsung SM-S918B" as "samsung SM-S918B" says it).
fn device_name(maker: Option<&str>, model: Option<&str>) -> String {
    let model = model.unwrap_or("Android device").replace('_', " ");
    match maker {
        Some(maker) if !model.to_lowercase().starts_with(&maker.to_lowercase()) => {
            let mut chars = maker.chars();
            let maker: String = chars.next().map(|c| c.to_uppercase().chain(chars).collect()).unwrap_or_default();
            format!("{maker} {model}")
        }
        _ => model,
    }
}

/// A device as the host reports it: online only when the server says so and it answered its
/// probe; tools, caps and its screen only then.
fn describe(ids: &Ids, info: &DeviceInfo, probe: Option<&Probe>, tools: &[&str], caps: &[&str]) -> ProxiedDevice {
    let problem = match (&info.state, probe) {
        (DeviceState::Online, Some(_)) => None,
        (DeviceState::Online, None) => Some(Problem::Failed),
        (DeviceState::Unauthorized, _) => Some(Problem::Unauthorized),
        (DeviceState::Offline, _) => Some(Problem::Offline),
        (DeviceState::Recovery | DeviceState::Other(_), _) => Some(Problem::Failed),
    };
    let online = problem.is_none();
    let form = match (info.link, probe) {
        (Link::Emulator, _) => Form::Emulator,
        (_, Some(p)) if p.tablet => Form::Tablet,
        _ => Form::Phone,
    };
    let name = probe.map(|p| p.name.clone())
        .or_else(|| info.model.as_deref().map(|m| device_name(None, Some(m))))
        .unwrap_or_else(|| "Android device".into());
    let displays = match probe {
        Some(p) if online => vec![Display { id: "0".into(), x: 0, y: 0, w: p.width as i32, h: p.height as i32, primary: true }],
        _ => Vec::new(),
    };
    let listed = |names: &[&str]| if online { names.iter().map(|s| s.to_string()).collect() } else { Vec::new() };
    ProxiedDevice {
        id: ids.of("adb", &info.key),
        name,
        os: ProxiedOs::Android,
        form,
        access: Access::Adb,
        online,
        problem,
        caps: listed(caps),
        tools: listed(tools),
        displays,
        holder: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(key: &str, state: DeviceState, link: Link) -> DeviceInfo {
        DeviceInfo { key: key.into(), state, link, transport_id: Some(1), model: Some("Pixel_8".into()), product: None, device: None }
    }

    #[test]
    fn a_device_is_named_by_its_maker_and_model() {
        for (maker, model, want) in [
            (Some("Google"), Some("Pixel 8"), "Google Pixel 8"),
            (Some("samsung"), Some("SM-S918B"), "Samsung SM-S918B"),
            (Some("Xiaomi"), Some("Xiaomi 14"), "Xiaomi 14"),
            (None, Some("sdk_gphone64_x86_64"), "sdk gphone64 x86 64"),
            (Some("Google"), None, "Google Android device"),
        ] {
            assert_eq!(device_name(maker, model), want);
        }
    }

    /// (adb state, probed, link) -> (online, problem, form, tools reported)
    #[test]
    fn what_the_server_says_becomes_what_the_account_sees() {
        let ids = Ids::for_test();
        let probe = Probe { name: "Google Pixel 8".into(), tablet: false, width: 1080, height: 2400 };
        let tablet = Probe { tablet: true, ..probe.clone() };
        for (state, probed, link, online, problem, form) in [
            (DeviceState::Online, Some(&probe), Link::Usb, true, None, Form::Phone),
            (DeviceState::Online, Some(&tablet), Link::Wireless, true, None, Form::Tablet),
            (DeviceState::Online, Some(&probe), Link::Emulator, true, None, Form::Emulator),
            (DeviceState::Online, None, Link::Usb, false, Some(Problem::Failed), Form::Phone),
            (DeviceState::Unauthorized, None, Link::Usb, false, Some(Problem::Unauthorized), Form::Phone),
            (DeviceState::Offline, Some(&probe), Link::Usb, false, Some(Problem::Offline), Form::Phone),
            (DeviceState::Other("sideload".into()), None, Link::Usb, false, Some(Problem::Failed), Form::Phone),
        ] {
            let d = describe(&ids, &info("serial-1", state.clone(), link), probed, &["screenshot"], &["desk"]);
            assert_eq!((d.online, d.problem, d.form), (online, problem, form), "{state:?} {link:?}");
            assert_eq!(d.tools.is_empty(), !online, "{state:?}: tools only while usable");
            assert_eq!(d.displays.len(), usize::from(online), "{state:?}");
            assert!(!d.id.contains("serial"), "the serial stays on the host");
        }
        let unprobed = describe(&ids, &info("serial-1", DeviceState::Unauthorized, Link::Usb), None, &[], &[]);
        assert_eq!(unprobed.name, "Pixel 8", "named by adb's model until probed");
    }
}
