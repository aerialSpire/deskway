//! One iPhone, iPad or simulator as a `Workspace`: what AI tools ask of it, carried out through
//! WebDriverAgent and the tools that install apps (simctl, devicectl, go-ios), in the request
//! and answer shapes a computer's workspace uses. iOS has no shell; a simulator's app files are
//! on this Mac (`files`). What cannot be done is refused, and its tool is not offered
//! (`super::tools`).
//!
//! Answers leave the host, so failures are told in fixed sentences (`wda::Error::says`), never
//! with what a tool printed: that can name the device's UDID, the Apple account or its team.
//!
//! Not offered for real devices: their logs (`devicectl` and go-ios only follow a log until they
//! are stopped, or need administrator rights) and their files (see `files`).

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::json;
use wda::source::{ElementId, UiElement, UiTree};
use wda::{Finger, WdaCode, WdaElement};

use super::discover::Kind;
use super::files;
use super::link::{Connection, Failure, Link};
use crate::workspace::apps::{App, Window};
use crate::workspace::elements::{failed as ui_failed, Budget, Node, UiError};
use crate::workspace::{unsupported, Answer, Code, DesktopOp, Local, MobileOp, Op, UiAction, WorkError, Workspace};

/// The device has one window as far as AI tools go: the app in front.
const WINDOW: u64 = 1;
/// How long a request waits for a WebDriverAgent that is starting.
const WAIT: Duration = Duration::from_secs(120);
/// How long a tapped text field may take to get the keyboard.
const FOCUS_WAIT: Duration = Duration::from_secs(4);
const CHECK_DEVICE: &str = "Check that the device is connected and unlocked, then try again (deskway-host ios diagnose on its computer says what is missing).";

pub(super) struct IosWorkspace {
    udid: String,
    kind: Kind,
    /// The host's folder: go-ios is found under it.
    dir: std::path::PathBuf,
    conn: Arc<Connection>,
    /// The latest UI tree given out, which `ui_act` ids refer to.
    tree: Mutex<Option<UiTree>>,
    /// Carries out file requests on this computer (`files`).
    local: Local,
    /// Ends the installs and log reads under way once nobody may ask for them any more.
    stops: wda::Stops,
}

impl IosWorkspace {
    pub fn new(udid: String, kind: Kind, dir: std::path::PathBuf, conn: Arc<Connection>) -> IosWorkspace {
        IosWorkspace { udid, kind, dir, conn, tree: Mutex::default(), local: Local::default(), stops: wda::Stops::default() }
    }

    fn on_device<T>(&self, work: impl FnOnce(&Link) -> wda::Result<T>) -> Result<T, WorkError> {
        self.conn.with(WAIT, work).map_err(failed)
    }

    fn go_ios(&self) -> Result<wda::goios::GoIos, WorkError> {
        wda::goios::GoIos::installed(&super::config::work_dir(&self.dir)).ok_or_else(|| WorkError::new(Code::Failed, "go-ios is not installed", "Run deskway-host ios setup --go-ios on the computer the device is connected to."))
    }

    fn ui_tree(&self, depth: u32, max_nodes: usize) -> Answer {
        let (tree, scale) = self.on_device(|link| Ok((link.session.source()?, link.screen.scale)))?;
        let mut budget = Budget::new(depth.clamp(1, 30), max_nodes.clamp(10, 2000));
        let root = nodes(&tree, scale, &mut budget);
        *self.tree.lock().unwrap() = Some(tree);
        Ok(json!({ "window": WINDOW, "root": root, "truncated": budget.truncated }))
    }

    /// Acts on an element of the latest tree given out, found again in what the screen shows
    /// now: the app may have moved it or put another one in its place meanwhile.
    fn ui_act(&self, element: &str, action: UiAction, value: Option<&str>) -> Answer {
        let refused = |e: UiError| ui_failed(WINDOW, element, e);
        if action == UiAction::SetValue && value.is_none() {
            return Err(WorkError::new(Code::InvalidArgs, "set_value needs value", "Pass the text to put in it."));
        }
        let old = {
            let tree = self.tree.lock().unwrap();
            let found = element.parse::<ElementId>().ok().and_then(|id| tree.as_ref()?.get(id).ok().cloned());
            found.ok_or_else(|| refused(UiError::NoElement))?
        };
        let text = match action {
            UiAction::Invoke | UiAction::Select | UiAction::Toggle | UiAction::Focus => None,
            // Sliders and pickers have values too, in forms of their own; a drag sets them.
            UiAction::SetValue if old.takes_text() => value,
            UiAction::SetValue | UiAction::Expand | UiAction::Collapse => return Err(refused(UiError::Unsupported)),
        };
        self.on_device(|link| act(link, &old, text))?.map_err(refused)?;
        Ok(json!({ "done": action, "element": element }))
    }

    fn windows(&self) -> Answer {
        let (app, surface, scale) = self.on_device(|link| Ok((link.session.active_app()?, link.session.surface(link.screen.size)?, link.screen.scale)))?;
        let px = |points: f64| (points * scale).round() as i32;
        Ok(json!([Window { id: WINDOW, title: app.name, app: app.bundle_id, pid: app.pid as u32, x: 0, y: 0, w: px(surface.size.width), h: px(surface.size.height), minimized: false, maximized: true, focused: true }]))
    }

    fn apps(&self) -> Answer {
        let apps = match &self.kind {
            Kind::Simulator => wda::simctl::apps(&self.udid),
            Kind::MacDevice { identifier } => wda::devicectl::apps(identifier),
            Kind::GoIos { .. } => self.go_ios()?.apps(&self.udid),
        }
        .map_err(tool_failed)?;
        Ok(json!(apps.into_iter().map(|a| App { name: a.name, path: a.bundle_id }).collect::<Vec<_>>()))
    }

    fn open(&self, name: &str) -> Answer {
        if name.contains("://") {
            self.on_device(|link| link.session.open_url(name))?;
        } else {
            self.conn.with(WAIT, |link| link.session.launch_app(name)).map_err(|f| match f {
                Failure::Refused(_) => WorkError::new(Code::NotFound, format!("{name} could not be opened"), "Use a bundle id from app_list."),
                f => failed(f),
            })?;
        }
        Ok(json!({ "opened": name }))
    }

    fn install(&self, path: String) -> Answer {
        let file = package(&path, &self.kind)?;
        match &self.kind {
            Kind::Simulator => wda::simctl::install(&self.udid, file, &self.stops),
            Kind::MacDevice { identifier } => wda::devicectl::install(identifier, file, &self.stops),
            Kind::GoIos { .. } => self.go_ios()?.install_app(&self.udid, file, &self.stops),
        }
        .map_err(tool_failed)?;
        Ok(json!({ "installed": path }))
    }

    fn logs(&self, lines: u32, filter: Option<String>) -> Answer {
        let lines = wda::simctl::log_tail(&self.udid, lines.clamp(1, 5000) as usize, &self.stops).map_err(tool_failed)?;
        let filter = filter.map(|f| f.to_lowercase());
        // Paths in a simulator's log hold its UDID.
        let kept: Vec<String> = lines.into_iter().map(|l| l.replace(&self.udid, "(this simulator)")).filter(|l| filter.as_ref().is_none_or(|f| l.to_lowercase().contains(f))).collect();
        Ok(json!({ "lines": kept }))
    }
}

/// Taps `old` where it is now, and for a text field makes `text` its content.
fn act(link: &Link, old: &UiElement, text: Option<&str>) -> wda::Result<Result<(), UiError>> {
    let s = &link.session;
    let surface = s.surface(link.screen.size)?;
    let tree = s.source()?;
    let Some(now) = tree.find_again(old) else { return Ok(Err(UiError::NoElement)) };
    s.touch(&[Finger::tap(now.rect.center())], &surface)?;
    let Some(text) = text else { return Ok(Ok(())) };
    let Some(field) = focused(link, now)? else {
        return Ok(Err(UiError::Failed("the field did not get the keyboard".into())));
    };
    s.replace_text(&field, text)?;
    Ok(Ok(()))
}

/// WebDriverAgent's handle on the text field `tapped`, once it has the keyboard. The app may
/// scroll it above the keyboard meanwhile, so it is looked for where it is each time.
fn focused(link: &Link, tapped: &UiElement) -> wda::Result<Option<WdaElement>> {
    let s = &link.session;
    let deadline = Instant::now() + FOCUS_WAIT;
    let mut at = tapped.rect;
    loop {
        if let Some(field) = s.focused()? {
            match s.rect(&field) {
                Ok(rect) if at.contains(rect.center()) => return Ok(Some(field)),
                Ok(_) => at = s.source()?.find_again(tapped).map_or(at, |e| e.rect),
                Err(wda::Error::Wda { code: WdaCode::StaleElement | WdaCode::NoSuchElement, .. }) => {}
                Err(e) => return Err(e),
            }
        }
        if Instant::now() > deadline {
            return Ok(None);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// The app at `path` on this computer (`tools::mobile` checked that it is a full path there), if
/// it is one the device can install.
fn package<'a>(path: &'a str, kind: &Kind) -> Result<&'a Path, WorkError> {
    let (wanted, next) = match kind {
        Kind::Simulator => (&["app"][..], "Pass the full path of a .app built for the simulator, on the computer the simulator runs on."),
        _ => (&["app", "ipa"][..], "Pass the full path of a signed .ipa or .app on the computer the device is connected to."),
    };
    let file = Path::new(path);
    let extension = file.extension().and_then(|e| e.to_str()).unwrap_or_default();
    if !wanted.contains(&extension) {
        return Err(WorkError::new(Code::InvalidArgs, "that is not an app this device can install", next));
    }
    if !file.exists() {
        return Err(WorkError::new(Code::NotFound, "there is no app at that path", next));
    }
    Ok(file)
}

/// The UI tree as nested nodes, in pixels of the screen as screenshots have them.
fn nodes(tree: &UiTree, scale: f64, budget: &mut Budget) -> Node {
    // The flat list is in document order with depths: each element's children follow it.
    let mut children: Vec<Vec<usize>> = vec![Vec::new(); tree.elements.len()];
    let mut stack: Vec<usize> = Vec::new();
    let mut roots = Vec::new();
    for (i, e) in tree.elements.iter().enumerate() {
        while stack.last().is_some_and(|&p| tree.elements[p].depth >= e.depth) {
            stack.pop();
        }
        match stack.last() {
            Some(&p) => children[p].push(i),
            None => roots.push(i),
        }
        stack.push(i);
    }
    fn node(tree: &UiTree, children: &[Vec<usize>], i: usize, depth: u32, scale: f64, budget: &mut Budget) -> Option<Node> {
        if depth > budget.depth || !budget.take() {
            return None;
        }
        let e = &tree.elements[i];
        let px = |v: f64| (v * scale).round() as i32;
        Some(Node {
            id: e.id.to_string(),
            role: e.kind.clone(),
            name: e.label.clone().or_else(|| e.name.clone()).unwrap_or_default(),
            value: e.value.clone(),
            x: px(e.rect.x), y: px(e.rect.y), w: px(e.rect.width), h: px(e.rect.height),
            disabled: !e.enabled,
            // WebDriverAgent's tree does not say which element has the keyboard.
            focused: false,
            children: children[i].iter().filter_map(|&c| node(tree, children, c, depth + 1, scale, budget)).collect(),
        })
    }
    let roots = roots.into_iter().filter_map(|r| node(tree, &children, r, 1, scale, budget)).collect();
    Node { id: "root".into(), role: "screen".into(), children: roots, ..Node::default() }
}

fn failed(f: Failure) -> WorkError {
    let (code, e) = match f {
        Failure::Starting => return WorkError::new(Code::Busy, "WebDriverAgent is still starting on the device", "Try again in a minute."),
        Failure::Down(None) => return WorkError::new(Code::Busy, "the device went away", CHECK_DEVICE),
        Failure::Down(Some(e)) => (Code::Busy, e),
        Failure::Refused(e) => (Code::Failed, e),
    };
    let next = match (&*e, code) {
        (_, Code::Busy) => e.problem().map_or(CHECK_DEVICE, |p| p.recovery()),
        (wda::Error::Wda { code: WdaCode::NoSuchElement | WdaCode::StaleElement, .. }, _) => "Call ui_tree again: the screen has changed.",
        _ => "Take a screenshot to see why (an alert may be in the way), then try again.",
    };
    WorkError::new(code, e.says(), next)
}

fn tool_failed(e: wda::Error) -> WorkError {
    let next = match (&e, e.problem()) {
        (wda::Error::Stopped, _) => "AI control of the device was turned off or lowered: ask the person before trying again.",
        (_, Some(p)) => p.recovery(),
        _ => CHECK_DEVICE,
    };
    WorkError::new(Code::Failed, e.says(), next)
}

impl Workspace for IosWorkspace {
    fn call(&self, op: Op) -> Answer {
        if op == Op::StopAll {
            self.stops.stop();
            return Ok(serde_json::Value::Null);
        }
        if self.kind != Kind::Simulator {
            return Err(unsupported());
        }
        files::call(op, &self.local, |app| {
            wda::simctl::data_container(&self.udid, app).map_err(|_| WorkError::new(Code::NotFound, format!("{app} is not installed or has no data yet"), "Use a bundle id from app_list, and open the app once."))
        })
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        match op {
            DesktopOp::ClipboardGet => Ok(json!({ "text": self.on_device(|link| link.session.pasteboard())? })),
            DesktopOp::ClipboardSet { text } => self.on_device(|link| link.session.set_pasteboard(&text)).map(|()| json!({ "done": "set" })),
            DesktopOp::Windows => self.windows(),
            DesktopOp::AppList => self.apps(),
            DesktopOp::AppOpen { name, .. } => self.open(&name),
            DesktopOp::AppQuit { name: Some(name), .. } => {
                let quit = self.on_device(|link| link.session.terminate_app(&name))?;
                Ok(json!({ "quit": name, "was_running": quit }))
            }
            DesktopOp::AppQuit { .. } => Err(WorkError::new(Code::InvalidArgs, "name the app's bundle id", "Pass its bundle id as name.")),
            DesktopOp::UiTree { depth, max_nodes, .. } => self.ui_tree(depth, max_nodes),
            DesktopOp::UiAct { element, action, value, .. } => self.ui_act(&element, action, value.as_deref()),
            DesktopOp::WindowAct { .. } => Err(WorkError::new(Code::Failed, "an iOS screen's windows cannot be moved", "Use the screen tools instead.")),
        }
    }

    fn mobile(&self, op: MobileOp) -> Answer {
        match op {
            MobileOp::AppInstall { path } => self.install(path),
            MobileOp::AppUninstall { app } => match &self.kind {
                Kind::Simulator => wda::simctl::uninstall(&self.udid, &app),
                Kind::MacDevice { identifier } => wda::devicectl::uninstall(identifier, &app),
                Kind::GoIos { .. } => self.go_ios()?.uninstall_app(&self.udid, &app),
            }
            .map(|()| json!({ "uninstalled": app }))
            .map_err(tool_failed),
            MobileOp::Logs { lines, filter } if self.kind == Kind::Simulator => self.logs(lines, filter),
            // iOS gives apps no access to other apps' notifications.
            MobileOp::Logs { .. } | MobileOp::Notifications { .. } => Err(unsupported()),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::super::fake::{Device, Fake};
    use super::*;

    #[test]
    fn the_ui_tree_nests_by_depth_in_pixels() {
        let tree = UiTree::from_json(&serde_json::from_str(include_str!("../../../../crates/wda/tests/fixtures/source.json")).unwrap()).unwrap();
        let mut budget = Budget::new(12, 400);
        let root = nodes(&tree, 3.0, &mut budget);
        let app = &root.children[0];
        assert_eq!((app.role.as_str(), app.name.as_str(), app.children.len()), ("Application", "Settings", 2));
        let window = &app.children[0];
        let roles: Vec<&str> = window.children.iter().map(|n| n.role.as_str()).collect();
        assert_eq!(roles, ["NavigationBar", "Cell", "Cell"]);
        let wifi = &window.children[1];
        assert_eq!((wifi.name.as_str(), wifi.x, wifi.y, wifi.w, wifi.h), ("Wi-Fi", 0, 600, 1170, 132));
        assert_eq!(wifi.children[0].value.as_deref(), Some("1"));
        assert_eq!(wifi.id.parse::<ElementId>().ok().and_then(|id| tree.get(id).ok()).and_then(|e| e.label.clone()).as_deref(), Some("Wi-Fi"), "ids lead back to the snapshot");

        let mut small = Budget::new(2, 400);
        let shallow = nodes(&tree, 1.0, &mut small);
        assert!(shallow.children[0].children.iter().all(|w| w.children.is_empty()), "two levels: the application and its windows");
    }
    /// A screen with one row `label` of `kind` at `y`, named by an identifier.
    fn row(kind: &str, label: &str, y: i32) -> Value {
        let row = json!({ "type": kind, "name": label, "label": label, "rect": { "x": 0, "y": y, "width": 390, "height": 44 }, "isVisible": "1", "isEnabled": "1" });
        json!({ "type": "Application", "name": "App", "rect": { "x": 0, "y": 0, "width": 390, "height": 844 }, "isVisible": "1", "children": [row] })
    }

    fn workspace(fake: &Arc<Fake>) -> IosWorkspace {
        let conn = {
            let fake = fake.clone();
            Connection::new(move || fake.link(), Arc::new(|| {}))
        };
        IosWorkspace::new("00008110-001A2B3C4D5E801E".into(), Kind::GoIos { tunnel: false }, "nowhere".into(), conn)
    }

    /// Reads the tree, lets `change` change the screen, and acts on the row read before.
    fn acted(fake: &Arc<Fake>, ws: &IosWorkspace, change: impl FnOnce(&mut Device), action: UiAction, value: Option<&str>) -> Answer {
        let tree = ws.ui_tree(12, 400).unwrap();
        change(&mut fake.device.lock().unwrap());
        ws.ui_act(tree["root"]["children"][0]["children"][0]["id"].as_str().unwrap(), action, value)
    }

    #[test]
    fn an_element_is_acted_on_where_it_is_now_or_not_at_all() {
        let fake = Fake::start();
        let ws = workspace(&fake);
        fake.device.lock().unwrap().source = row("Button", "OK", 200);
        acted(&fake, &ws, |d| d.source = row("Button", "OK", 400), UiAction::Invoke, None).unwrap();
        let touch = &fake.acts(1)[0].1["actions"][0]["actions"][0];
        assert_eq!((&touch["x"], &touch["y"]), (&json!(195.0), &json!(422.0)), "it moved down");

        let stale = acted(&fake, &ws, |d| d.source = row("Button", "Delete", 400), UiAction::Invoke, None).unwrap_err();
        assert_eq!(stale.code, Code::NotFound);
        assert_eq!(acted(&fake, &ws, |_| {}, UiAction::SetValue, Some("x")).unwrap_err().code, Code::InvalidArgs, "a button takes no text");
        assert_eq!(acted(&fake, &ws, |_| {}, UiAction::Expand, None).unwrap_err().code, Code::InvalidArgs);
        assert_eq!(fake.acts(1).len(), 1, "nothing else was touched");
    }

    #[test]
    fn a_text_field_is_replaced_once_it_has_the_keyboard() {
        let fake = Fake::start();
        let ws = workspace(&fake);
        // The keyboard pushes the field up when it gets the focus.
        fake.device.lock().unwrap().source = row("TextField", "Name", 600);
        let moves_up = |d: &mut Device| {
            d.on_touch = Some(|d| {
                d.source = row("TextField", "Name", 300);
                d.focus = Some([0, 300, 390, 44]);
            })
        };
        acted(&fake, &ws, moves_up, UiAction::SetValue, Some("Ann")).unwrap();
        let acts: Vec<_> = fake.acts(3).into_iter().map(|(path, body)| (path, body["value"].clone())).collect();
        assert_eq!(acts, [("/actions".into(), Value::Null), ("/element/F/clear".into(), Value::Null), ("/element/F/value".into(), json!(["A", "n", "n"]))]);

        // Another field keeps the keyboard: nothing is typed into it.
        let keeps = |d: &mut Device| d.focus = Some([0, 700, 390, 44]);
        assert_eq!(acted(&fake, &ws, keeps, UiAction::SetValue, Some("Ann")).unwrap_err().code, Code::Failed);
        assert_eq!(fake.acts(4).len(), 4, "only the tap");
    }

    #[test]
    fn the_window_is_the_screen_as_it_is_turned() {
        let fake = Fake::start();
        let ws = workspace(&fake);
        for (app, landscape, w, h) in [([0, 0, 390, 844], false, 1170, 2532), ([0, 0, 844, 390], true, 2532, 1170), ([422, 0, 422, 390], true, 2532, 1170)] {
            {
                let mut device = fake.device.lock().unwrap();
                (device.app, device.landscape) = (app, landscape);
            }
            let windows = ws.windows().unwrap();
            assert_eq!((windows[0]["w"].as_i64(), windows[0]["h"].as_i64()), (Some(w), Some(h)), "{app:?}");
        }
    }

    #[test]
    fn only_an_app_the_device_can_install_is_installed() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a.app", "a.ipa", "a.txt"] {
            std::fs::write(dir.path().join(name), "").unwrap();
        }
        let here = |name: &str| dir.path().join(name).to_str().unwrap().to_string();
        let device = Kind::GoIos { tunnel: false };
        for (path, kind, want) in [
            (here("a.app"), &Kind::Simulator, None),
            (here("a.ipa"), &device, None),
            (here("a.ipa"), &Kind::Simulator, Some(Code::InvalidArgs)),
            (here("a.txt"), &device, Some(Code::InvalidArgs)),
            (here("missing.ipa"), &device, Some(Code::NotFound)),
        ] {
            assert_eq!(package(&path, kind).err().map(|e| e.code), want, "{path}");
        }
    }

    #[test]
    fn failures_are_told_in_fixed_sentences_with_a_next_step() {
        let secret = "00008110-001A2B3C4D5E801E";
        let down = |e: wda::Error| Failure::Down(Some(Arc::new(e)));
        let signing = wda::Error::ToolFailed { tool: "xcodebuild", status: Some(65), output: secret.into(), problem: Some(wda::Problem::SigningFailed) };
        for (failure, code, next) in [
            (Failure::Starting, Code::Busy, "again"),
            (Failure::Down(None), Code::Busy, "connected"),
            (down(signing), Code::Busy, "Xcode > Settings > Accounts"),
            (down(wda::Error::Transport(secret.into())), Code::Busy, "connected"),
            (Failure::Refused(Arc::new(wda::Error::Wda { code: WdaCode::StaleElement, message: secret.into() })), Code::Failed, "ui_tree"),
        ] {
            let told = failed(failure);
            assert_eq!(told.code, code, "{told:?}");
            assert!(told.next.contains(next) && !format!("{told:?}").contains(secret), "{told:?}");
        }
    }
}
