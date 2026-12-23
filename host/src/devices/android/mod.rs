//! Android devices this host reaches through the ADB server already running on it (docs/devices.md,
//! Android). A thread follows the server's device list, each connection that comes online is
//! asked on a thread of its own who it is, and one more thread tells the `registry`, which says
//! what devices there are. Nobody waits for a device while the registry is locked. The server is
//! started here only from the `adb` that `deskway-host android setup` installed: a host whose
//! person never uses ADB is left as it was, and a host that runs as a service never runs a
//! program from a person's folders.

use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use adb::{Adb, Device, DeviceInfo};
use wire::types::{Access, Display, Form, ProxiedDevice, ProxiedOs};

use super::ids::Ids;
use super::{Provider, Proxied};
use crate::platform::Router;

mod capture;
pub(crate) mod cli;
mod clipboard;
#[cfg(test)]
mod device_tests;
#[cfg(test)]
#[path = "../../../../crates/adb/src/fake.rs"]
mod fake;
pub(crate) mod input;
mod registry;
mod screen;
mod workspace;

use registry::{Probe, Registry, Seen};

/// The tools an Android device has: the screen ones through its `Platform`, the rest through its
/// workspace (proto/tools.json names).
pub const TOOLS: &[&str] = &[
    "device_info", "screenshot", "wait_for", "click", "move", "drag", "gesture", "scroll", "key", "type",
    "run", "fs_list", "fs_stat", "fs_read", "fs_write", "fs_hash", "fs_move", "fs_delete",
    "clipboard_get", "clipboard_set", "windows", "app_list", "app_open", "app_quit", "ui_tree", "ui_act",
    "app_install", "app_uninstall", "logs",
];

/// What an online device offers a browser session.
const CAPS: &[&str] = &[wire::caps::INPUT, wire::caps::DESK, wire::caps::TOUCH, wire::caps::INSPECT];

/// How often the server is looked for while none is running, and the pause after its list ends
/// (it restarted or stopped).
const LOOK_EVERY: Duration = Duration::from_secs(10);

/// Where scrcpy-server is on this host, fetched first if it is not there yet.
type ScrcpyServer = Arc<dyn Fn() -> anyhow::Result<PathBuf> + Send + Sync>;

/// What the registry is told.
enum News {
    List(Vec<DeviceInfo>),
    /// What the connection with this transport id answered.
    Probed(u64, Option<Probe>),
}

/// The Android devices of this host.
pub(super) struct Android {
    ids: Arc<Ids>,
    /// Where scrcpy-server and an installed `adb` are kept.
    cache: PathBuf,
    adb: Adb,
    registry: Mutex<Registry<Arc<Proxied>>>,
}

impl Android {
    /// Follows the ADB server from now on; `changed` is called whenever the list changes.
    pub fn spawn(ids: Arc<Ids>, cache: PathBuf, changed: Arc<dyn Fn() + Send + Sync>) -> Arc<Android> {
        Self::follow(Adb::default(), ids, cache, changed)
    }

    fn follow(adb: Adb, ids: Arc<Ids>, cache: PathBuf, changed: Arc<dyn Fn() + Send + Sync>) -> Arc<Android> {
        let android = Arc::new(Android { ids, cache, adb, registry: Mutex::default() });
        let (news, heard) = channel();
        let (listing, keeping, lists) = (android.clone(), android.clone(), news.clone());
        let spawn = |name: &str, work: Box<dyn FnOnce() + Send>| {
            std::thread::Builder::new().name(name.into()).spawn(work).expect("spawn an Android device thread");
        };
        spawn("android-list", Box::new(move || listing.list(&lists)));
        spawn("android-devices", Box::new(move || keeping.keep(&heard, &news, &*changed)));
        android
    }

    /// Passes on every list of the server, and an empty one when it is gone: its devices are no
    /// longer reachable.
    fn list(&self, news: &Sender<News>) {
        loop {
            let installed = adb::platform_tools::installed(&self.cache);
            if self.adb.version().is_ok() || installed.is_some_and(|program| self.adb.ensure_running(Some(&program)).is_ok()) {
                for list in self.adb.track_devices().into_iter().flatten().map_while(Result::ok) {
                    if news.send(News::List(list)).is_err() {
                        return;
                    }
                }
            }
            if news.send(News::List(Vec::new())).is_err() {
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
    }

    /// Tells the registry what is heard, runs the probes it asks for and says when what the
    /// account sees has changed.
    fn keep(&self, heard: &Receiver<News>, news: &Sender<News>, changed: &dyn Fn()) {
        let mut before = Vec::new();
        loop {
            let next = self.registry.lock().unwrap().next_due();
            let told = match next {
                Some(at) => heard.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => heard.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            let now = Instant::now();
            let (due, seen) = {
                let mut registry = self.registry.lock().unwrap();
                match told {
                    Ok(News::List(list)) => registry.list(list, now),
                    Ok(News::Probed(id, probe)) => registry.probed(id, probe, now),
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return,
                }
                (registry.due(now), registry.seen())
            };
            for info in due {
                self.probe(info, news.clone());
            }
            if seen != before {
                for (device, why) in seen.iter().filter_map(|d| Some((d, d.why?))) {
                    if !before.iter().any(|b: &Seen| b.identity == device.identity && b.why == device.why) {
                        eprintln!("Android device {} cannot be used: {why}", device.name);
                    }
                }
                before = seen;
                changed();
            }
        }
    }

    fn probe(&self, info: DeviceInfo, news: Sender<News>) {
        let Some(id) = info.transport_id else { return };
        let (device, answer) = (self.adb.device(info.target()), news.clone());
        let asked = std::thread::Builder::new().name("android-probe".into()).spawn(move || {
            let probe = ask(&device).inspect_err(|e| eprintln!("an Android device did not answer: {e:#}")).ok();
            let _ = answer.send(News::Probed(id, probe));
        });
        if asked.is_err() {
            let _ = news.send(News::Probed(id, None));
        }
    }

    fn id(&self, identity: &str) -> String {
        self.ids.of("adb", identity)
    }

    /// The identity behind an id the host gave out.
    fn identity(&self, registry: &Registry<Arc<Proxied>>, id: &str) -> Option<String> {
        registry.seen().into_iter().map(|d| d.identity).find(|identity| self.id(identity) == id)
    }
}

impl Provider for Android {
    fn report(&self) -> Vec<ProxiedDevice> {
        let seen = self.registry.lock().unwrap().seen();
        seen.into_iter().map(|d| describe(self.id(&d.identity), d)).collect()
    }

    fn thumbnail(&self, id: &str) -> Option<Vec<u8>> {
        let target = {
            let registry = self.registry.lock().unwrap();
            registry.connection(&self.identity(&registry, id)?)?.target()
        };
        let still = screen::still(&self.adb.device(target), crate::video::THUMB_WIDTH as u32)?;
        crate::video::jpeg(&still, crate::video::THUMB_QUALITY)
    }

    fn live(&self) -> Vec<Arc<Proxied>> {
        self.registry.lock().unwrap().live().cloned().collect()
    }

    /// Its screen and workspace are made on first use.
    fn open(&self, id: &str) -> Option<(Arc<Proxied>, bool)> {
        let mut registry = self.registry.lock().unwrap();
        let identity = self.identity(&registry, id)?;
        // Sessions and calls hold what they use; the registry's own hold is one.
        let busy = |live: &Arc<Proxied>| Arc::strong_count(live) > 1;
        let (live, new) = registry.open(&identity, busy, |info, probe| {
            // Tied to this connection (`DeviceInfo::target`): once it is gone every call fails,
            // rather than reaching whatever device is connected next.
            let device = self.adb.device(info.target());
            let display = display((probe.width, probe.height));
            let (events, received) = channel();
            let cache = self.cache.clone();
            let server: ScrcpyServer = Arc::new(move || Ok(adb::scrcpy::SERVER.fetch(&cache)?));
            let screen = Arc::new(screen::Screen::new(device.clone(), server.clone(), display.clone(), events));
            let workspace = Arc::new(workspace::AndroidWorkspace::new(device, server, screen.clone()));
            Arc::new(Proxied {
                id: id.to_string(), name: probe.name.clone(), os: "android", access: "adb", displays: vec![display],
                platform: screen, workspace, router: Router::spawn_device(received), tools: TOOLS, caps: CAPS, shares_clipboard: true,
                screen: Arc::default(),
            })
        })?;
        Some((live.clone(), new))
    }
}

/// A phone has one display.
fn display((w, h): (u32, u32)) -> Display {
    Display { id: "0".into(), x: 0, y: 0, w: w as i32, h: h as i32, primary: true }
}

/// Asks a device who it is, whether it is a tablet, and how large its screen is.
fn ask(device: &Device) -> anyhow::Result<Probe> {
    let props = device.properties()?;
    let display = device.display()?;
    let size = display.override_size.unwrap_or(display.physical);
    let tablet = props.get("ro.build.characteristics").is_some_and(|c| c.split(',').any(|c| c == "tablet"));
    Ok(Probe {
        identity: props.identity(),
        boot: device.boot_id()?,
        name: device_name(props.manufacturer().or(props.brand()), props.model()),
        form: if props.emulator() { Form::Emulator } else if tablet { Form::Tablet } else { Form::Phone },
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

/// A device as the host reports it: tools, caps and its screen only while it can be used.
fn describe(id: String, device: Seen) -> ProxiedDevice {
    let online = device.state.is_ok();
    let listed = |names: &[&str]| if online { names.iter().map(|s| s.to_string()).collect() } else { Vec::new() };
    ProxiedDevice {
        id,
        name: device.name,
        os: ProxiedOs::Android,
        form: device.form,
        access: Access::Adb,
        online,
        problem: device.state.err(),
        caps: listed(CAPS),
        tools: listed(TOOLS),
        displays: device.state.map(display).into_iter().collect(),
        holder: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use fake::{Answer, Server};
    use wire::types::Problem;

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

    #[test]
    fn the_account_sees_what_a_device_offers_only_while_it_can_be_used() {
        let seen = |state| Seen { identity: "SECRET".into(), name: "Google Pixel 8".into(), form: Form::Tablet, state, why: None };
        for state in [Ok((1080, 2400)), Err(Problem::Unauthorized), Err(Problem::Failed)] {
            let d = describe("id".into(), seen(state));
            assert_eq!((d.online, d.problem, d.form), (state.is_ok(), state.err(), Form::Tablet));
            assert_eq!((d.tools.is_empty(), d.caps.is_empty(), d.displays.len()), (state.is_err(), state.is_err(), usize::from(state.is_ok())));
            assert!(!serde_json::to_string(&d).unwrap().contains("SECRET"));
        }
    }

    /// A phone with this serial number and boot id; `hangs` while it is set.
    fn phone(serial: &'static str, boot: &'static str, hangs: Arc<std::sync::atomic::AtomicBool>) -> impl Fn(&str) -> Answer + Send + Sync {
        move |service| {
            if hangs.load(std::sync::atomic::Ordering::SeqCst) {
                return Answer::Hang;
            }
            let says = |text: String| Answer::Shell(text, 0);
            match service.strip_prefix("shell,v2,raw:").unwrap_or(service) {
                "getprop" => says(format!("[ro.serialno]: [{serial}]\n[ro.product.model]: [Pixel 8]\n")),
                "cat /proc/sys/kernel/random/boot_id" => says(format!("{boot}\n")),
                s if s.contains("wm size") => says("Physical size: 1080x2400\nPhysical density: 420\n".into()),
                _ => Answer::Refuse,
            }
        }
    }

    struct Fleet {
        server: Server,
        android: Arc<Android>,
        changes: Receiver<()>,
    }

    impl Fleet {
        fn new() -> Fleet {
            let server = Server::start();
            let (tell, changes) = channel();
            let changed = Arc::new(move || { let _ = tell.send(()); });
            let android = Android::follow(Adb::new(server.port), Arc::new(Ids::for_test()), PathBuf::new(), changed);
            Fleet { server, android, changes }
        }

        /// Waits until the devices are in these states.
        fn becomes(&self, what: &str, want: &[Option<Problem>]) -> Vec<ProxiedDevice> {
            let deadline = Instant::now() + Duration::from_secs(20);
            loop {
                let list = self.android.report();
                if list.iter().map(|d| d.problem).collect::<Vec<_>>() == want {
                    return list;
                }
                let left = deadline.saturating_duration_since(Instant::now());
                assert!(!left.is_zero(), "{what}: {list:?}");
                let _ = self.changes.recv_timeout(left.min(Duration::from_millis(200)));
            }
        }
    }

    #[test]
    fn phones_come_go_and_come_back_on_an_adb_server() {
        let ready = || Arc::new(std::sync::atomic::AtomicBool::new(false));
        let fleet = Fleet::new();
        let wifi = fleet.server.plug("10.9.9.9:5555", "device", phone("SECRET1", "boot", ready()));
        let id = fleet.becomes("over the network", &[None])[0].id.clone();
        let (first, new) = fleet.android.open(&id).unwrap();
        assert!(new && Arc::ptr_eq(&first, &fleet.android.open(&id).unwrap().0));

        // The same phone on a cable too, then only there: one device under one id throughout.
        let usb = fleet.server.plug("SECRET1", "device", phone("SECRET1", "boot", ready()));
        fleet.server.unplug(wifi);
        let deadline = Instant::now() + Duration::from_secs(20);
        while !fleet.android.live().is_empty() {
            assert!(Instant::now() < deadline, "what was used over the network is let go");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(fleet.becomes("on the cable", &[None])[0].id, id);
        let (second, new) = fleet.android.open(&id).unwrap();
        assert!(new && !Arc::ptr_eq(&first, &second), "another connection, another session");

        // Another phone that claims to be this one makes both unusable, and is said to.
        let twin = fleet.server.plug("SECRET1", "device", phone("SECRET1", "other boot", ready()));
        fleet.becomes("two with one serial number", &[Some(Problem::Indistinct)]);
        assert!(fleet.android.live().is_empty() && fleet.android.open(&id).is_none());
        fleet.server.unplug(twin);
        fleet.becomes("one again", &[None]);
        fleet.server.unplug(usb);
        let list = fleet.becomes("away", &[Some(Problem::Offline)]);
        assert_eq!((list[0].name.as_str(), &list[0].id), ("Pixel 8", &id));
    }

    #[test]
    fn a_phone_that_hangs_holds_up_nothing_and_is_asked_again() {
        let hangs = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let fleet = Fleet::new();
        let stuck = fleet.server.plug("SECRET1", "device", phone("SECRET1", "a", hangs.clone()));
        fleet.server.plug("SECRET2", "device", phone("SECRET2", "b", Arc::default()));
        // The other one is there at once, and every call of the signaling thread answers.
        let id = fleet.becomes("beside a phone that hangs", &[None])[0].id.clone();
        let begun = Instant::now();
        assert!(fleet.android.open(&id).is_some() && fleet.android.live().len() == 1);
        assert!(begun.elapsed() < Duration::from_secs(1));
        assert_eq!(fleet.server.asked(stuck).len(), 1);
        // Plugged in again it answers.
        fleet.server.unplug(stuck);
        hangs.store(false, std::sync::atomic::Ordering::SeqCst);
        fleet.server.plug("SECRET1", "device", phone("SECRET1", "a", hangs));
        fleet.becomes("both", &[None, None]);
    }
}
