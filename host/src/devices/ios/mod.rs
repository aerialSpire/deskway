//! iPhones, iPads and iOS simulators this host reaches through WebDriverAgent (docs/devices.md,
//! iOS): one watcher thread looks for them (`discover`), and each one's WebDriverAgent runs while
//! it is used (`link`). Nothing runs for a device nobody uses, except one start of a real
//! device's WebDriverAgent when it is first found, which checks its setup and learns its screen.
//!
//! The CLI's `deskway-host ios setup|status|diagnose` reads and writes the same setup (`config`).

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use wire::types::{Access, Display, Form, Problem as State, ProxiedDevice, ProxiedOs};

use super::ids::Ids;
use super::{Provider, Proxied};
use crate::platform::Router;
use crate::video::Still;

mod capture;
pub mod cli;
mod config;
#[cfg(test)]
mod device_tests;
mod discover;
mod input;
mod link;
mod screen;
mod simulators;
mod workspace;

use discover::{Found, Kind};
use link::{Connection, Start};

/// The tools a simulator has: the screen ones through its `Platform`, the rest through its
/// workspace (proto/tools.json names).
pub const SIMULATOR_TOOLS: &[&str] = &[
    "device_info", "screenshot", "wait_for", "click", "move", "drag", "scroll", "key", "type",
    "clipboard_get", "clipboard_set", "windows", "app_list", "app_open", "app_quit", "ui_tree", "ui_act",
    "app_install", "app_uninstall", "logs",
];

/// A real device's: no clipboard (iOS asks the person before WebDriverAgent may read it, every
/// time) and no logs (no stable command reads a device's system log).
pub const DEVICE_TOOLS: &[&str] = &[
    "device_info", "screenshot", "wait_for", "click", "move", "drag", "scroll", "key", "type",
    "windows", "app_list", "app_open", "app_quit", "ui_tree", "ui_act", "app_install", "app_uninstall",
];

/// What a usable device offers a browser session.
const CAPS: &[&str] = &[wire::caps::INPUT, wire::caps::DESK];

/// How often the watcher looks for devices.
const LOOK_EVERY: Duration = Duration::from_secs(10);
/// WebDriverAgent no viewer and no request used for this long stops, as an Android capture does.
const IDLE: Duration = Duration::from_secs(60);
/// A real device whose WebDriverAgent did not start is tried again after this.
const RETRY: Duration = Duration::from_secs(300);

/// One device found, as this host knows it.
struct Entry {
    found: Found,
    conn: Arc<Connection>,
    /// A simulator's screen in pixels, from a simctl screenshot (it needs no WebDriverAgent).
    pixels: Option<(u32, u32)>,
    /// Its screen and workspace while someone uses it.
    live: Option<Arc<Proxied>>,
}

impl Entry {
    fn pixels(&self) -> Option<(u32, u32)> {
        self.conn.pixels().or(self.pixels)
    }

    /// WebDriverAgent failed to start lately; after `RETRY` the device may be tried again.
    fn failed(&self) -> bool {
        self.conn.failed_since().is_some_and(|t| t.elapsed() < RETRY)
    }

    fn tools(&self) -> &'static [&'static str] {
        if self.found.simulator() { SIMULATOR_TOOLS } else { DEVICE_TOOLS }
    }
}

/// The iOS devices of this host.
pub struct Ios {
    ids: Arc<Ids>,
    /// The host's folder: the setup and the work folder are under it.
    dir: PathBuf,
    entries: Mutex<BTreeMap<String, Entry>>,
    changed: Arc<dyn Fn() + Send + Sync>,
    sim_built: Arc<Mutex<bool>>,
}

impl Ios {
    /// One that looks for nothing.
    #[cfg(test)]
    pub fn testing() -> Arc<Ios> {
        Arc::new(Ios { ids: Arc::new(Ids::for_test()), dir: PathBuf::new(), entries: Mutex::default(), changed: Arc::new(|| {}), sim_built: Arc::default() })
    }

    /// Looks for devices from now on; `changed` is called whenever what is reported may change.
    pub fn spawn(ids: Arc<Ids>, dir: PathBuf, changed: Arc<dyn Fn() + Send + Sync>) -> Arc<Ios> {
        let ios = Arc::new(Ios { ids, dir, entries: Mutex::default(), changed, sim_built: Arc::default() });
        let watched = ios.clone();
        std::thread::Builder::new().name("ios-devices".into()).spawn(move || watched.watch()).expect("spawn the iOS watcher");
        ios
    }

    fn watch(&self) {
        loop {
            let found = discover::discover(&self.dir, &config::Config::load(&self.dir)).found;
            if self.update(found) {
                (self.changed)();
            }
            self.maintain();
            std::thread::sleep(LOOK_EVERY);
        }
    }

    /// Takes what discovery found. Whether anything changed.
    fn update(&self, list: Vec<Found>) -> bool {
        let mut entries = self.entries.lock().unwrap();
        let before: Vec<Found> = entries.values().map(|e| e.found.clone()).collect();
        let listed: Vec<String> = list.iter().map(|f| f.key.clone()).collect();
        for found in list {
            match entries.get_mut(&found.key) {
                Some(e) => {
                    if found.problem.is_some() {
                        e.live = None;
                        e.conn.stop();
                    }
                    // A simulator that was still booting when first seen may answer now.
                    if found.simulator() && e.pixels.is_none() {
                        e.pixels = simulator_pixels(&found.key);
                    }
                    e.found = found;
                }
                None => {
                    let id = self.ids.of("wda", &found.key);
                    let start = Start { id, udid: found.key.clone(), kind: found.kind.clone(), dir: self.dir.clone(), sim_built: self.sim_built.clone() };
                    let pixels = if found.simulator() { simulator_pixels(&found.key) } else { None };
                    let conn = Connection::for_device(start, self.changed.clone());
                    entries.insert(found.key.clone(), Entry { found, conn, pixels, live: None });
                }
            }
        }
        // A device no longer found stays, offline, until the host restarts: its record on the
        // server keeps its name and switch, and it may come back.
        for (key, e) in entries.iter_mut() {
            if !listed.contains(key) {
                e.found.problem = Some((State::Offline, None));
                e.live = None;
                e.conn.stop();
            }
        }
        let after: Vec<Found> = entries.values().map(|e| e.found.clone()).collect();
        before != after
    }

    /// Stops idle WebDriverAgents, and starts a newly found real device's once to check it.
    fn maintain(&self) {
        let entries = self.entries.lock().unwrap();
        for e in entries.values() {
            e.conn.stop_if_idle(IDLE);
            let unchecked = !e.found.simulator() && e.found.problem.is_none() && e.conn.pixels().is_none();
            if unchecked && !e.conn.starting() && !e.failed() {
                // Starts it in the background; the start's end says what to report.
                let _ = e.conn.get(Duration::ZERO);
            }
        }
    }

    /// `virtual_devices`: the simulators of this Mac.
    pub fn virtual_devices(&self, args: &serde_json::Value) -> Result<serde_json::Value, crate::mcp::gate::ToolError> {
        simulators::run(&self.ids, args)
    }
}

impl Provider for Ios {
    fn report(&self) -> Vec<ProxiedDevice> {
        let entries = self.entries.lock().unwrap();
        entries.values().map(|e| describe(&self.ids, &e.found, e.pixels(), e.failed(), e.tools())).collect()
    }

    /// Its screen and workspace are made on first use.
    fn open(&self, id: &str) -> Option<(Arc<Proxied>, bool)> {
        let mut entries = self.entries.lock().unwrap();
        let entry = entries.values_mut().find(|e| self.ids.of("wda", &e.found.key) == id)?;
        let reported = describe(&self.ids, &entry.found, entry.pixels(), entry.failed(), entry.tools());
        if !reported.online {
            return None;
        }
        if let Some(live) = &entry.live {
            return Some((live.clone(), false));
        }
        let (events, received) = std::sync::mpsc::channel();
        let screen = Arc::new(screen::Screen::new(id.to_string(), entry.conn.clone(), events));
        let workspace = Arc::new(workspace::IosWorkspace::new(entry.found.key.clone(), entry.found.kind.clone(), self.dir.clone(), entry.conn.clone(), screen.clone()));
        let live = Arc::new(Proxied {
            id: id.to_string(),
            name: entry.found.name.clone(),
            os: if entry.found.tablet { "ipados" } else { "ios" },
            access: "wda",
            displays: reported.displays,
            platform: screen,
            workspace,
            router: Router::spawn_device(received),
            tools: entry.tools(),
            caps: CAPS,
            screen: Arc::default(),
        });
        entry.live = Some(live.clone());
        Some((live, true))
    }

    /// A simulator's from simctl, a real device's only
    /// while its WebDriverAgent runs (a preview never starts it).
    fn thumbnail(&self, id: &str) -> Option<Vec<u8>> {
        let (key, simulator, conn) = {
            let entries = self.entries.lock().unwrap();
            let e = entries.values().find(|e| e.found.problem.is_none() && self.ids.of("wda", &e.found.key) == id)?;
            (e.found.key.clone(), e.found.simulator(), e.conn.clone())
        };
        let png = if simulator { wda::simctl::screenshot(&key).ok()? } else { conn.current()?.session.screenshot().ok()? };
        crate::video::jpeg(&png_still(&png, crate::video::THUMB_WIDTH)?, crate::video::THUMB_QUALITY)
    }

    fn live(&self) -> Vec<Arc<Proxied>> {
        self.entries.lock().unwrap().values().filter_map(|e| e.live.clone()).collect()
    }
}

/// A device as the host reports it: usable when discovery found no problem, its WebDriverAgent
/// did not fail to start, and its screen's size is known (a real device's from its first start).
fn describe(ids: &Ids, found: &Found, pixels: Option<(u32, u32)>, failed: bool, tools: &[&str]) -> ProxiedDevice {
    let problem = match (&found.problem, failed, pixels) {
        (Some((state, _)), _, _) => Some(*state),
        (None, true, _) => Some(State::NeedsSetup),
        (None, false, None) if found.simulator() => Some(State::Failed),
        // Its first start is under way.
        (None, false, None) => Some(State::NeedsSetup),
        (None, false, Some(_)) => None,
    };
    let online = problem.is_none();
    let displays = match pixels {
        Some((w, h)) if online => vec![Display { id: "0".into(), x: 0, y: 0, w: w as i32, h: h as i32, primary: true }],
        _ => Vec::new(),
    };
    let listed = |names: &[&str]| if online { names.iter().map(|s| s.to_string()).collect() } else { Vec::new() };
    ProxiedDevice {
        id: ids.of("wda", &found.key),
        name: found.name.clone(),
        os: if found.tablet { ProxiedOs::Ipados } else { ProxiedOs::Ios },
        form: match (&found.kind, found.tablet) {
            (Kind::Simulator, _) => Form::Simulator,
            (_, true) => Form::Tablet,
            _ => Form::Phone,
        },
        access: Access::Wda,
        online,
        problem,
        caps: listed(CAPS),
        tools: listed(tools),
        displays,
        holder: None,
    }
}

fn simulator_pixels(udid: &str) -> Option<(u32, u32)> {
    wda::simctl::screenshot(udid).ok().and_then(|png| png_size(&png))
}

/// A PNG's size, from its header.
fn png_size(png: &[u8]) -> Option<(u32, u32)> {
    let reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().ok()?;
    let info = reader.info();
    Some((info.width, info.height))
}

/// A PNG (WebDriverAgent's and simctl's screenshots) as a still at most `max` wide.
pub(super) fn png_still(png: &[u8], max: usize) -> Option<Still> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(png));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).ok()?;
    let (w, h) = (info.width as usize, info.height as usize);
    let channels = match info.color_type {
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Indexed => return None,
    };
    let bgra: Vec<u8> = buf[..w * h * channels]
        .chunks_exact(channels)
        .flat_map(|p| match channels {
            1 | 2 => [p[0], p[0], p[0], 255],
            _ => [p[2], p[1], p[0], 255],
        })
        .collect();
    crate::video::bgra::still_of(&bgra, w, h, max)
}

/// Whether this host can make and run simulators: a Mac with Xcode's tools. Asked once.
pub fn simulators_available() -> bool {
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(|| cfg!(target_os = "macos") && wda::simctl::runtimes().is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(problem: Option<(State, Option<wda::Problem>)>, kind: Kind, tablet: bool) -> Found {
        Found { key: "00008110-001A2B3C4D5E801E".into(), name: "Test iPhone".into(), tablet, kind, problem }
    }

    /// (problem, kind, tablet, screen known, start failed) -> (online, problem, form, os)
    #[test]
    fn what_discovery_and_webdriveragent_say_becomes_what_the_account_sees() {
        let ids = Ids::for_test();
        let device = Kind::MacDevice { identifier: "X".into() };
        let px = Some((1170, 2532));
        for (problem, kind, tablet, pixels, failed, online, state, form, os) in [
            (None, Kind::Simulator, false, px, false, true, None, Form::Simulator, ProxiedOs::Ios),
            (None, Kind::Simulator, true, px, false, true, None, Form::Simulator, ProxiedOs::Ipados),
            (None, Kind::Simulator, false, None, false, false, Some(State::Failed), Form::Simulator, ProxiedOs::Ios),
            (None, device.clone(), false, px, false, true, None, Form::Phone, ProxiedOs::Ios),
            (None, device.clone(), true, px, false, true, None, Form::Tablet, ProxiedOs::Ipados),
            (None, device.clone(), false, None, false, false, Some(State::NeedsSetup), Form::Phone, ProxiedOs::Ios),
            (None, device.clone(), false, px, true, false, Some(State::NeedsSetup), Form::Phone, ProxiedOs::Ios),
            (Some((State::Unauthorized, Some(wda::Problem::NotPaired))), device.clone(), false, None, false, false, Some(State::Unauthorized), Form::Phone, ProxiedOs::Ios),
            (Some((State::Offline, None)), Kind::GoIos { tunnel: true }, false, px, false, false, Some(State::Offline), Form::Phone, ProxiedOs::Ios),
        ] {
            let f = found(problem, kind.clone(), tablet);
            let d = describe(&ids, &f, pixels, failed, DEVICE_TOOLS);
            assert_eq!((d.online, d.problem, d.form, d.os, d.access), (online, state, form, os, Access::Wda), "{kind:?} {pixels:?} {failed}");
            assert_eq!(d.tools.is_empty(), !online);
            assert_eq!(d.displays.len(), usize::from(online));
            assert!(!d.id.contains("00008110"), "the UDID stays on the host");
            assert_eq!(d.id, ids.of("wda", &f.key));
        }
    }

    #[test]
    fn simulators_and_devices_list_exactly_their_tools() {
        for name in SIMULATOR_TOOLS.iter().chain(DEVICE_TOOLS) {
            assert!(wire::tools::get(name).is_some(), "{name} is not in proto/tools.json");
            assert!(crate::tools::function(name).is_some(), "{name} has no function");
        }
        assert!(DEVICE_TOOLS.iter().all(|t| SIMULATOR_TOOLS.contains(t)));
        assert!(!DEVICE_TOOLS.contains(&"logs") && !DEVICE_TOOLS.contains(&"clipboard_get"));
    }

    #[test]
    fn screenshots_decode_to_stills() {
        let mut png_bytes = Vec::new();
        {
            let mut e = png::Encoder::new(&mut png_bytes, 4, 2);
            e.set_color(png::ColorType::Rgba);
            e.set_depth(png::BitDepth::Eight);
            e.write_header().unwrap().write_image_data(&[255, 0, 0, 255].repeat(8)).unwrap();
        }
        assert_eq!(png_size(&png_bytes), Some((4, 2)));
        let still = png_still(&png_bytes, 2).unwrap();
        assert_eq!((still.w, still.h), (2, 1));
        assert_eq!(&still.rgb[..3], &[255, 0, 0]);
        assert!(png_still(b"no png", 10).is_none());
    }
}
