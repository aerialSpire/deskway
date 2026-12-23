//! This phone as a `Workspace` for AI tools: files and programs inside the app's sandbox as on
//! Linux (`Local`), and what needs the phone's own APIs (apps, the element tree, the clipboard,
//! notifications) asked of the app over the bridge, in the request and answer shapes devices
//! reached over ADB use (`devices::android::workspace`).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;

use super::bridge::{AppMessage, Failure, HostMessage, UiNode};
use crate::devices::workspace as phone;
use crate::workspace::apps::App;
use crate::workspace::elements::{Budget, Node, UiError};
use crate::workspace::mobile::NotificationAction;
use crate::workspace::{unsupported, Answer, Code, DesktopOp, Local, MobileOp, Op, UiAction, WorkError, Workspace};

/// How long a request waits for the app: an element tree of a busy screen takes a while.
const ANSWER_WAIT: Duration = Duration::from_secs(15);

/// Requests to the app under ids, each answered to the one that asked.
pub struct Requests {
    out: Sender<HostMessage>,
    pending: Mutex<HashMap<String, Sender<AppMessage>>>,
    next: AtomicU64,
}

impl Requests {
    pub fn new(out: Sender<HostMessage>) -> Requests {
        Requests { out, pending: Mutex::default(), next: AtomicU64::new(1) }
    }

    /// Sends what `make` makes of a new id and waits for the app's answer.
    fn ask(&self, make: impl FnOnce(String) -> HostMessage) -> Result<AppMessage, WorkError> {
        let id = format!("w{}", self.next.fetch_add(1, Ordering::Relaxed));
        let (tx, rx) = channel();
        self.pending.lock().unwrap().insert(id.clone(), tx);
        let _ = self.out.send(make(id.clone()));
        let answer = rx.recv_timeout(ANSWER_WAIT);
        self.pending.lock().unwrap().remove(&id);
        match answer {
            Ok(AppMessage::Failed { why, .. }) => Err(failure(why)),
            Ok(answer) => Ok(answer),
            Err(_) => Err(WorkError::new(Code::Busy, "the phone did not answer", "Try again in a moment.")),
        }
    }

    /// Hands an answer to the request it answers; gives back anything else.
    pub fn answer(&self, message: AppMessage) -> Option<AppMessage> {
        let id = match &message {
            AppMessage::Failed { id, .. } | AppMessage::Done { id } | AppMessage::Tree { id, .. } | AppMessage::Front { id, .. }
            | AppMessage::Apps { id, .. } | AppMessage::Notifications { id, .. } | AppMessage::Device { id, .. } => id,
            _ => return Some(message),
        };
        let Some(asker) = self.pending.lock().unwrap().remove(id) else { return Some(message) };
        let _ = asker.send(message);
        None
    }
}

fn failure(why: Failure) -> WorkError {
    match why {
        Failure::Unavailable => WorkError::new(Code::Denied, "the phone has not allowed this", "The person turns it on in the Deskway app on the phone (the line it lists for it)."),
        Failure::Protected => WorkError::new(Code::Denied, "the screen shows protected content", "Wait until the protected app or lock screen is gone."),
        Failure::Gone => WorkError::new(Code::NotFound, "that is no longer on screen", "Call ui_tree again: the screen has changed."),
        Failure::Failed => WorkError::new(Code::Failed, "the phone could not do it", "Take a screenshot to see why (a dialog may be in the way)."),
    }
}

fn unexpected(answer: AppMessage) -> WorkError {
    WorkError::new(Code::Failed, format!("the app answered {answer:?}"), "Update the Deskway app and its host together.")
}

pub struct AppWorkspace {
    local: Local,
    requests: std::sync::Arc<Requests>,
    /// The screen's size, for the one window.
    screen: std::sync::Arc<Mutex<(u32, u32)>>,
}

impl AppWorkspace {
    pub fn new(requests: std::sync::Arc<Requests>, screen: std::sync::Arc<Mutex<(u32, u32)>>) -> AppWorkspace {
        AppWorkspace { local: Local::default(), requests, screen }
    }

    fn done(&self, make: impl FnOnce(String) -> HostMessage, answer: serde_json::Value) -> Answer {
        match self.requests.ask(make)? {
            AppMessage::Done { .. } => Ok(answer),
            other => Err(unexpected(other)),
        }
    }

    fn windows(&self) -> Answer {
        let app = match self.requests.ask(|id| HostMessage::Front { id })? {
            AppMessage::Front { package, .. } => package.unwrap_or_default(),
            other => return Err(unexpected(other)),
        };
        let (w, h) = *self.screen.lock().unwrap();
        phone::windows(app.clone(), app, 0, (w as i32, h as i32))
    }

    fn ui_tree(&self, depth: u32, max_nodes: usize) -> Answer {
        let (number, nodes) = match self.requests.ask(|id| HostMessage::Tree { id })? {
            AppMessage::Tree { tree, nodes, .. } => (tree, nodes),
            other => return Err(unexpected(other)),
        };
        phone::ui_tree(depth, max_nodes, |budget| tree(number, &nodes, budget))
    }

    fn ui_act(&self, element: &str, action: UiAction, value: Option<String>) -> Answer {
        crate::workspace::elements::check_value(action, value.as_deref())?;
        let named = element.split_once('.').and_then(|(tree, node)| Some((tree.parse().ok()?, node.parse().ok()?)));
        let (tree, node) = named.ok_or_else(|| phone::ui_failed(element, UiError::NoElement))?;
        match self.requests.ask(|id| HostMessage::Act { id, tree, node, action, value }) {
            Ok(AppMessage::Done { .. }) => Ok(json!({ "done": action, "element": element })),
            Ok(other) => Err(unexpected(other)),
            Err(e) if e.code == Code::NotFound => Err(phone::ui_failed(element, UiError::NoElement)),
            Err(e) if e.code == Code::Failed => Err(phone::ui_failed(element, UiError::Unsupported)),
            Err(e) => Err(e),
        }
    }

    fn notifications(&self, action: NotificationAction, key: Option<String>, text: Option<String>) -> Answer {
        match action {
            NotificationAction::List => match self.requests.ask(|id| HostMessage::Notifications { id })? {
                AppMessage::Notifications { list, .. } => Ok(json!({ "notifications": list })),
                other => Err(unexpected(other)),
            },
            NotificationAction::Reply => {
                let (Some(key), Some(text)) = (key, text) else {
                    return Err(WorkError::new(Code::InvalidArgs, "reply needs key and text", "Pass the notification's key from list, and the text to send."));
                };
                self.done(|id| HostMessage::Reply { id, key: key.clone(), text }, json!({ "replied": key }))
            }
        }
    }
}

impl Workspace for AppWorkspace {
    fn call(&self, op: Op) -> Answer {
        self.local.call(op)
    }

    fn facts(&self) -> serde_json::Map<String, serde_json::Value> {
        let Ok(AppMessage::Device { status: s, .. }) = self.requests.ask(|id| HostMessage::Device { id }) else { return Default::default() };
        phone::facts(Some(s.android), s.battery.map(|percent| (percent, s.plugged_in)), Some((s.storage_total, s.storage_free)))
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        match op {
            DesktopOp::ClipboardSet { text } => self.done(|id| HostMessage::Clipboard { id, text }, json!({ "done": "set" })),
            DesktopOp::Windows => self.windows(),
            DesktopOp::AppList => match self.requests.ask(|id| HostMessage::Apps { id })? {
                AppMessage::Apps { apps, .. } => Ok(json!(apps.into_iter().map(|a| App { name: a.label, path: a.package }).collect::<Vec<_>>())),
                other => Err(unexpected(other)),
            },
            DesktopOp::AppOpen { name, .. } => self.done(|id| HostMessage::Launch { id, package: name.clone() }, json!({ "opened": name }))
                .map_err(|e| if e.code == Code::Failed { WorkError::new(Code::NotFound, format!("cannot open {name}"), "Use a package id from app_list.") } else { e }),
            DesktopOp::UiTree { depth, max_nodes, .. } => self.ui_tree(depth, max_nodes),
            DesktopOp::UiAct { element, action, value, .. } => self.ui_act(&element, action, value),
            // Android lets only the app in front read the clipboard, and no app quit another or
            // move a window: these tools are not offered here (`TOOLS`).
            DesktopOp::ClipboardGet | DesktopOp::AppQuit { .. } | DesktopOp::WindowAct { .. } => Err(unsupported()),
        }
    }

    fn mobile(&self, op: MobileOp) -> Answer {
        match op {
            MobileOp::Notifications { action, key, text } => self.notifications(action, key, text),
            // Installing apps and reading the system log need ADB: not offered here (`TOOLS`).
            MobileOp::AppInstall { .. } | MobileOp::AppUninstall { .. } | MobileOp::Logs { .. } => Err(unsupported()),
        }
    }
}

/// The elements as `ui_tree` answers them: the app's list is depth first with each element's
/// depth (0 for a window's root); an element's id is the tree's `number` and its place in that
/// list, which `Act` takes. Elements past the budget are left out with what is under them.
fn tree(number: u32, nodes: &[UiNode], budget: &mut Budget) -> Vec<Node> {
    fn level(number: u32, nodes: &[UiNode], at: &mut usize, depth: u32, budget: &mut Budget) -> Vec<Node> {
        let mut out = Vec::new();
        while let Some(n) = nodes.get(*at).filter(|n| n.depth == depth) {
            let id = *at;
            *at += 1;
            if depth + 1 > budget.depth || !budget.take() {
                if depth + 1 > budget.depth {
                    budget.truncated = true;
                }
                while nodes.get(*at).is_some_and(|c| c.depth > depth) {
                    *at += 1;
                }
                continue;
            }
            let children = level(number, nodes, at, depth + 1, budget);
            let [left, top, right, bottom] = n.bounds;
            out.push(Node {
                id: format!("{number}.{id}"),
                role: n.class.rsplit('.').next().unwrap_or(&n.class).to_string(),
                name: n.text.clone().filter(|t| !t.is_empty()).or_else(|| n.desc.clone()).unwrap_or_default(),
                value: None,
                x: left, y: top, w: right - left, h: bottom - top,
                disabled: !n.enabled, focused: n.focused, children,
            });
        }
        out
    }
    let mut at = 0;
    let mut roots = Vec::new();
    while at < nodes.len() {
        let before = at;
        let depth = nodes[at].depth;
        roots.extend(level(number, nodes, &mut at, depth, budget));
        // A list that does not start at its shallowest depth still ends.
        if at == before {
            at += 1;
        }
    }
    roots
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::bridge::DeviceStatus;

    fn n(depth: u32, class: &str, text: &str) -> UiNode {
        UiNode {
            depth, class: class.into(), text: (!text.is_empty()).then(|| text.into()), desc: Some("described".into()),
            bounds: [0, 10, 100, 60], clickable: false, editable: false, enabled: true, focused: false,
        }
    }

    #[test]
    fn the_flat_list_becomes_a_tree_with_ids_by_tree_and_place() {
        let nodes = [n(0, "android.widget.FrameLayout", ""), n(1, "android.widget.Button", "OK"), n(2, "x.Inner", "deep"), n(1, "android.widget.EditText", ""), n(0, "a.Root2", "")];
        let mut all = Budget::new(30, 2000);
        let t = tree(3, &nodes, &mut all);
        assert_eq!(t.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["3.0", "3.4"]);
        assert_eq!(t[0].children.iter().map(|c| (c.id.as_str(), c.role.as_str(), c.name.as_str())).collect::<Vec<_>>(), [("3.1", "Button", "OK"), ("3.3", "EditText", "described")]);
        assert_eq!(t[0].children[0].children[0].id, "3.2");
        assert_eq!((t[0].h, t[0].w), (50, 100));
        assert!(!all.truncated);

        let mut shallow = Budget::new(2, 2000);
        let t = tree(3, &nodes, &mut shallow);
        assert!(t[0].children[0].children.is_empty() && shallow.truncated, "deeper elements left out");
        assert_eq!(t[1].id, "3.4", "the next root still has its own id");

        let mut few = Budget::new(30, 2);
        let t = tree(3, &nodes, &mut few);
        assert_eq!((t.len(), t[0].children.len(), few.truncated), (1, 1, true));
    }

    #[test]
    fn an_answer_goes_to_its_request_and_anything_else_back() {
        let (out, sent) = channel();
        let requests = std::sync::Arc::new(Requests::new(out));
        let asker = requests.clone();
        let waiting = std::thread::spawn(move || asker.ask(|id| HostMessage::Front { id }));
        let HostMessage::Front { id } = sent.recv().unwrap() else { panic!() };
        let other = AppMessage::Done { id: "input-1".into() };
        assert_eq!(requests.answer(other.clone()), Some(other), "not ours");
        assert!(requests.answer(AppMessage::Front { id: id.clone(), package: Some("a.b".into()) }).is_none());
        assert_eq!(waiting.join().unwrap().unwrap(), AppMessage::Front { id, package: Some("a.b".into()) });

        let asker = requests.clone();
        let waiting = std::thread::spawn(move || asker.ask(|id| HostMessage::Tree { id }));
        let HostMessage::Tree { id } = sent.recv().unwrap() else { panic!() };
        requests.answer(AppMessage::Failed { id, why: Failure::Unavailable });
        assert_eq!(waiting.join().unwrap().unwrap_err().code, Code::Denied);
    }

    /// The workspace against a stand-in app that answers what a phone with these permissions would.
    #[test]
    fn tools_ask_the_app_and_answer_as_devices_over_adb_do() {
        let (out, sent) = channel();
        let requests = std::sync::Arc::new(Requests::new(out));
        let app = requests.clone();
        std::thread::spawn(move || {
            for message in sent {
                let answer = match message {
                    HostMessage::Front { id } => AppMessage::Front { id, package: Some("com.android.settings".into()) },
                    HostMessage::Tree { id } => AppMessage::Tree { id, tree: 5, nodes: vec![n(0, "a.Frame", ""), n(1, "a.Button", "OK")] },
                    HostMessage::Act { id, tree: 5, node: 1, .. } => AppMessage::Done { id },
                    HostMessage::Act { id, tree: 5, node: 0, .. } => AppMessage::Failed { id, why: Failure::Failed },
                    HostMessage::Act { id, .. } => AppMessage::Failed { id, why: Failure::Gone },
                    HostMessage::Device { id } => AppMessage::Device { id, status: DeviceStatus { android: "16".into(), battery: None, plugged_in: true, storage_free: 1, storage_total: 2 } },
                    HostMessage::Notifications { id } => AppMessage::Failed { id, why: Failure::Unavailable },
                    HostMessage::Launch { id, package } if package == "a.b" => AppMessage::Done { id },
                    HostMessage::Launch { id, .. } => AppMessage::Failed { id, why: Failure::Failed },
                    other => panic!("not asked here: {other:?}"),
                };
                assert!(app.answer(answer).is_none());
            }
        });
        let ws = AppWorkspace::new(requests, std::sync::Arc::new(Mutex::new((1080, 2400))));
        let windows = ws.desktop(DesktopOp::Windows).unwrap();
        assert_eq!((windows[0]["app"].as_str(), windows[0]["h"].as_i64()), (Some("com.android.settings"), Some(2400)));
        let tree = ws.desktop(DesktopOp::UiTree { window: 1, depth: 10, max_nodes: 100 }).unwrap();
        assert_eq!(tree["root"]["children"][0]["children"][0]["name"], "OK");
        let act = |element: &str| ws.desktop(DesktopOp::UiAct { window: 1, element: element.into(), action: UiAction::Invoke, value: None });
        assert_eq!(act("5.1").unwrap()["element"], "5.1");
        assert_eq!(act("5.0").unwrap_err().code, Code::InvalidArgs, "an element that does not take the action");
        for gone in ["5.7", "4.1", "1", "root"] {
            assert_eq!(act(gone).unwrap_err().code, Code::NotFound, "{gone}: an element the app no longer has, of an earlier tree, or none");
        }
        assert_eq!(serde_json::Value::Object(ws.facts()), json!({ "system_version": "16", "storage": { "total_bytes": 2, "free_bytes": 1 } }), "no battery");
        assert_eq!(ws.desktop(DesktopOp::AppOpen { name: "a.b".into(), args: Vec::new() }).unwrap()["opened"], "a.b");
        assert_eq!(ws.desktop(DesktopOp::AppOpen { name: "x.y".into(), args: Vec::new() }).unwrap_err().code, Code::NotFound);
        assert_eq!(ws.mobile(MobileOp::Notifications { action: NotificationAction::List, key: None, text: None }).unwrap_err().code, Code::Denied, "notification access off");
        assert_eq!(ws.mobile(MobileOp::Notifications { action: NotificationAction::Reply, key: Some("k".into()), text: None }).unwrap_err().code, Code::InvalidArgs);
        assert!(ws.desktop(DesktopOp::ClipboardGet).is_err() && ws.mobile(MobileOp::Logs { lines: 1, filter: None }).is_err(), "not offered here");
    }
}
