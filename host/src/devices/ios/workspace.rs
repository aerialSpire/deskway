//! One iPhone, iPad or simulator as a `Workspace`: what AI tools ask of it, carried out through
//! WebDriverAgent and the tools that install apps (simctl, devicectl, go-ios), in the request
//! and answer shapes a computer's workspace uses. iOS has no shell or files to reach, so the
//! computer's requests are refused; the tools behind them are not offered (`super::tools`).

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use wda::source::{ElementId, UiTree};

use super::discover::Kind;
use super::link::{Connection, Link};
use super::screen::Screen;
use crate::workspace::apps::{App, Window};
use crate::workspace::elements::{failed as ui_failed, Budget, Node, UiError};
use crate::workspace::{Answer, Code, DesktopOp, MobileOp, Op, UiAction, WorkError, Workspace};

/// The device has one window as far as AI tools go: the app in front.
const WINDOW: u64 = 1;
/// How long a request waits for a WebDriverAgent that is starting.
const WAIT: Duration = Duration::from_secs(120);

pub(super) struct IosWorkspace {
    udid: String,
    kind: Kind,
    /// The host's folder: go-ios is found under it.
    dir: std::path::PathBuf,
    conn: Arc<Connection>,
    screen: Arc<Screen>,
    /// The latest UI tree, which `ui_act` ids refer to, and the pixels per point it was read at.
    tree: Mutex<Option<(UiTree, f64)>>,
}

impl IosWorkspace {
    pub fn new(udid: String, kind: Kind, dir: std::path::PathBuf, conn: Arc<Connection>, screen: Arc<Screen>) -> IosWorkspace {
        IosWorkspace { udid, kind, dir, conn, screen, tree: Mutex::new(None) }
    }

    fn link(&self) -> Result<Arc<Link>, WorkError> {
        self.conn.get(WAIT).map_err(|e| WorkError::new(Code::Busy, e, "Check that the device is connected and unlocked, then try again (deskway-host ios diagnose says what is missing)."))
    }

    fn go_ios(&self) -> Result<wda::goios::GoIos, WorkError> {
        wda::goios::GoIos::installed(&super::config::work_dir(&self.dir)).ok_or_else(|| WorkError::new(Code::Failed, "go-ios is not installed", "Run deskway-host ios setup --go-ios on the computer the device is connected to."))
    }

    fn ui_tree(&self, depth: u32, max_nodes: usize) -> Answer {
        let link = self.link()?;
        let tree = link.session.source().map_err(wda_failed)?;
        let scale = link.screen.scale;
        let mut budget = Budget::new(depth.clamp(1, 30), max_nodes.clamp(10, 2000));
        let root = nodes(&tree, scale, &mut budget);
        *self.tree.lock().unwrap() = Some((tree, scale));
        Ok(json!({ "window": WINDOW, "root": root, "truncated": budget.truncated }))
    }

    fn ui_act(&self, element: &str, action: UiAction, value: Option<&str>) -> Answer {
        if action == UiAction::SetValue && value.is_none() {
            return Err(WorkError::new(Code::InvalidArgs, "set_value needs value", "Pass the text to put in it."));
        }
        let center = {
            let tree = self.tree.lock().unwrap();
            let found = element.parse::<ElementId>().ok().and_then(|id| tree.as_ref()?.0.get(id).ok().map(|e| e.rect.center()));
            found.ok_or_else(|| ui_failed(WINDOW, element, UiError::NoElement))?
        };
        match action {
            UiAction::Invoke | UiAction::Select | UiAction::Toggle | UiAction::Focus | UiAction::SetValue => {
                self.link()?.session.tap(center).map_err(wda_failed)?;
            }
            UiAction::Expand | UiAction::Collapse => return Err(ui_failed(WINDOW, element, UiError::Unsupported)),
        }
        if let Some(value) = value.filter(|_| action == UiAction::SetValue) {
            // Typed at the caret the tap left in the field.
            self.screen.type_text(value);
        }
        Ok(json!({ "done": action, "element": element }))
    }

    fn windows(&self) -> Answer {
        let link = self.link()?;
        let app = link.session.active_app().map_err(wda_failed)?;
        let (w, h) = self.conn.pixels().unwrap_or_default();
        Ok(json!([Window { id: WINDOW, title: app.name, app: app.bundle_id, pid: app.pid as u32, x: 0, y: 0, w: w as i32, h: h as i32, minimized: false, maximized: true, focused: true }]))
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
        let session = &self.link()?.session;
        if name.contains("://") {
            session.open_url(name).map_err(wda_failed)?;
        } else {
            session.launch_app(name, &[], &Default::default()).map_err(|e| WorkError::new(Code::NotFound, e.to_string(), "Use a bundle id from app_list."))?;
        }
        Ok(json!({ "opened": name }))
    }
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
            focused: false,
            children: children[i].iter().filter_map(|&c| node(tree, children, c, depth + 1, scale, budget)).collect(),
        })
    }
    let roots = roots.into_iter().filter_map(|r| node(tree, &children, r, 1, scale, budget)).collect();
    Node { id: "root".into(), role: "screen".into(), children: roots, ..Node::default() }
}

fn wda_failed(e: wda::Error) -> WorkError {
    let next = match &e {
        wda::Error::Wda { code: wda::WdaCode::NoSuchElement | wda::WdaCode::StaleElement, .. } => "Call ui_tree again: the screen has changed.",
        _ => "Take a screenshot to see why (an alert may be in the way), then try again.",
    };
    WorkError::new(Code::Failed, e.to_string(), next)
}

fn tool_failed(e: wda::Error) -> WorkError {
    let next = e.problem().map_or("Check that the device is connected and unlocked, then try again.", |p| p.recovery());
    WorkError::new(Code::Failed, e.to_string(), next)
}

fn refused() -> WorkError {
    WorkError::new(Code::Failed, "this device does not do that", "Call devices to see which tools it has.")
}

impl Workspace for IosWorkspace {
    fn call(&self, _: Op) -> Answer {
        Err(refused())
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        match op {
            DesktopOp::ClipboardGet => Ok(json!({ "text": self.link()?.session.pasteboard().map_err(wda_failed)? })),
            DesktopOp::ClipboardSet { text } => self.link()?.session.set_pasteboard(&text).map(|()| json!({ "done": "set" })).map_err(wda_failed),
            DesktopOp::Windows => self.windows(),
            DesktopOp::AppList => self.apps(),
            DesktopOp::AppOpen { name, .. } => self.open(&name),
            DesktopOp::AppQuit { name: Some(name), .. } => {
                let quit = self.link()?.session.terminate_app(&name).map_err(wda_failed)?;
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
            MobileOp::AppInstall { path } => {
                let file = Path::new(&path);
                match &self.kind {
                    Kind::Simulator => wda::simctl::install(&self.udid, file),
                    Kind::MacDevice { identifier } => wda::devicectl::install(identifier, file),
                    Kind::GoIos { .. } => self.go_ios()?.install_app(&self.udid, file),
                }
                .map(|()| json!({ "installed": path }))
                .map_err(tool_failed)
            }
            MobileOp::AppUninstall { app } => match &self.kind {
                Kind::Simulator => wda::simctl::uninstall(&self.udid, &app),
                Kind::MacDevice { identifier } => wda::devicectl::uninstall(identifier, &app),
                Kind::GoIos { .. } => self.go_ios()?.uninstall_app(&self.udid, &app),
            }
            .map(|()| json!({ "uninstalled": app }))
            .map_err(tool_failed),
            MobileOp::Logs { lines, filter } if self.kind == Kind::Simulator => {
                let lines = wda::simctl::log_tail(&self.udid, lines.clamp(1, 5000) as usize).map_err(tool_failed)?;
                let filter = filter.map(|f| f.to_lowercase());
                let kept: Vec<String> = lines.into_iter().filter(|l| filter.as_ref().is_none_or(|f| l.to_lowercase().contains(f))).collect();
                Ok(json!({ "lines": kept }))
            }
            // iOS gives apps no access to other apps' notifications.
            MobileOp::Logs { .. } | MobileOp::Notifications { .. } => Err(refused()),
        }
    }
}

#[cfg(test)]
mod tests {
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
}
