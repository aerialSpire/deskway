//! This phone as a `Workspace` for AI tools: files and programs with the app's own rights as on
//! Linux (`Local`), and what needs the phone's own APIs (apps, the element tree, the clipboard,
//! notifications) asked of the app over the bridge, in the request and answer shapes devices
//! reached over ADB use (`devices::android::workspace`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;

use super::bridge::{AppMessage, Failure, HostMessage, UiNode};
use crate::devices::workspace::{self as phone, Element};
use crate::workspace::apps::App;
use crate::workspace::elements::{Node, UiError};
use crate::workspace::mobile::NotificationAction;
use crate::workspace::{unsupported, Answer, Code, DesktopOp, Local, MobileOp, Op, UiAction, WorkError, Workspace};

/// How long a request waits for the app: an element tree of a busy screen takes a while.
const ANSWER_WAIT: Duration = Duration::from_secs(15);

/// An app that starts cold on a slow phone takes seconds to come to the front.
const OPEN_LOOKS: u32 = 50;
const OPEN_POLL: Duration = Duration::from_millis(if cfg!(test) { 1 } else { 100 });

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
    /// The storage the phone's apps share, while the person allows its files.
    shared: fn() -> Option<PathBuf>,
}

/// Whether a file tool names something in the storage the phone's apps share.
fn names_shared(op: &Op) -> bool {
    let shared = |path: &String| ["/sdcard", "/storage"].iter().any(|root| Path::new(path).starts_with(root));
    match op {
        Op::FsList { path } | Op::FsStat { path } | Op::FsRead { path, .. } | Op::FsWrite { path, .. } | Op::FsHash { path }
        | Op::FsDelete { path, .. } => shared(path),
        Op::FsMove { from, to } => shared(from) || shared(to),
        _ => false,
    }
}

impl AppWorkspace {
    pub fn new(requests: std::sync::Arc<Requests>, screen: std::sync::Arc<Mutex<(u32, u32)>>, shared: fn() -> Option<PathBuf>) -> AppWorkspace {
        AppWorkspace { local: Local::default(), requests, screen, shared }
    }

    fn done(&self, make: impl FnOnce(String) -> HostMessage, answer: serde_json::Value) -> Answer {
        match self.requests.ask(make)? {
            AppMessage::Done { .. } => Ok(answer),
            other => Err(unexpected(other)),
        }
    }

    /// The package of the app in front.
    fn front(&self) -> Result<String, WorkError> {
        match self.requests.ask(|id| HostMessage::Front { id })? {
            AppMessage::Front { package, .. } => Ok(package.unwrap_or_default()),
            other => Err(unexpected(other)),
        }
    }

    /// Opens an app and sees something come to the front: some phones (Xiaomi's) refuse without a
    /// word. It may be another app: one the app hands over to, or Android asking for a permission.
    fn open(&self, package: &str) -> Answer {
        let before = self.front()?;
        self.done(|id| HostMessage::Launch { id, package: package.into() }, json!(null))
            .map_err(|e| if e.code == Code::Failed { WorkError::new(Code::NotFound, format!("cannot open {package}"), "Use a package id from app_list.") } else { e })?;
        for _ in 0..OPEN_LOOKS {
            let front = self.front()?;
            if front == package {
                return Ok(json!({ "opened": package }));
            }
            if !front.is_empty() && front != before {
                return Ok(json!({ "opened": package, "in_front": front }));
            }
            std::thread::sleep(OPEN_POLL);
        }
        Err(WorkError::new(Code::Failed, format!("{package} did not come to the front"),
            "Take a screenshot to see what is there. The phone may keep Deskway from opening apps: Xiaomi, Redmi and POCO phones do until the person allows it to open new windows while running in the background, in the phone's app settings."))
    }

    fn windows(&self) -> Answer {
        let app = self.front()?;
        let (w, h) = *self.screen.lock().unwrap();
        phone::windows(app.clone(), app, 0, (w as i32, h as i32))
    }

    fn ui_tree(&self, depth: u32, max_nodes: usize) -> Answer {
        let (tree, nodes) = match self.requests.ask(|id| HostMessage::Tree { id })? {
            AppMessage::Tree { tree, nodes, .. } => (tree, nodes),
            other => return Err(unexpected(other)),
        };
        phone::ui_tree(depth, max_nodes, nodes.iter().enumerate().map(|(place, n)| element(tree, place, n)))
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
            NotificationAction::Dismiss => {
                let Some(key) = key else {
                    return Err(WorkError::new(Code::InvalidArgs, "dismiss needs key", "Pass the notification's key from list."));
                };
                self.done(|id| HostMessage::Dismiss { id, key: key.clone() }, json!({ "dismissed": key }))
            }
        }
    }
}

impl Workspace for AppWorkspace {
    fn call(&self, op: Op) -> Answer {
        // Android would show an app without the permission folders that look empty.
        if names_shared(&op) && (self.shared)().is_none() { return Err(failure(Failure::Unavailable)); }
        self.local.call(op)
    }

    fn facts(&self) -> serde_json::Map<String, serde_json::Value> {
        let Ok(AppMessage::Device { status: s, .. }) = self.requests.ask(|id| HostMessage::Device { id }) else { return Default::default() };
        let mut facts = phone::facts(Some(s.android), s.battery.map(|percent| (percent, s.plugged_in)), Some((s.storage_total, s.storage_free)));
        facts.extend((self.shared)().map(|folder| ("files".into(), json!(folder))));
        facts
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        match op {
            DesktopOp::ClipboardSet { text } => self.done(|id| HostMessage::Clipboard { id, text }, json!({ "done": "set" })),
            DesktopOp::Windows => self.windows(),
            DesktopOp::AppList => match self.requests.ask(|id| HostMessage::Apps { id })? {
                AppMessage::Apps { apps, .. } => Ok(json!(apps.into_iter().map(|a| App { name: a.label, path: a.package }).collect::<Vec<_>>())),
                other => Err(unexpected(other)),
            },
            DesktopOp::AppOpen { name, .. } => self.open(&name),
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

/// The element at `place` in the list of the app's `tree`, by which `Act` finds it again.
fn element(tree: u32, place: usize, n: &UiNode) -> Element {
    let [left, top, right, bottom] = n.bounds;
    Element::android(n.depth, &n.class, n.clickable || n.editable, Node {
        id: format!("{tree}.{place}"),
        name: n.text.clone().filter(|t| !t.is_empty()).or_else(|| n.desc.clone()).unwrap_or_default(),
        x: left, y: top, w: right - left, h: bottom - top,
        disabled: !n.enabled, focused: n.focused, ..Node::default()
    })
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
    fn an_element_is_named_by_its_tree_and_place() {
        let node = |text: &str| element(3, 7, &n(1, "android.widget.Button", text)).node;
        assert_eq!((node("OK").id.as_str(), node("OK").name.as_str(), node("").name.as_str()), ("3.7", "OK", "described"));
        assert_eq!((node("").w, node("").h), (100, 50));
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
            let mut front = "com.android.settings".to_string();
            for message in sent {
                let answer = match message {
                    HostMessage::Front { id } => AppMessage::Front { id, package: Some(front.clone()) },
                    HostMessage::Tree { id } => AppMessage::Tree { id, tree: 5, nodes: vec![n(0, "a.Frame", ""), n(1, "a.Button", "OK")] },
                    HostMessage::Act { id, tree: 5, node: 1, .. } => AppMessage::Done { id },
                    HostMessage::Act { id, tree: 5, node: 0, .. } => AppMessage::Failed { id, why: Failure::Failed },
                    HostMessage::Act { id, .. } => AppMessage::Failed { id, why: Failure::Gone },
                    HostMessage::Device { id } => AppMessage::Device { id, status: DeviceStatus { android: "16".into(), battery: None, plugged_in: true, storage_free: 1, storage_total: 2 } },
                    HostMessage::Notifications { id } => AppMessage::Failed { id, why: Failure::Unavailable },
                    HostMessage::Dismiss { id, key } if key == "k" => AppMessage::Done { id },
                    HostMessage::Launch { id, package } if package == "a.b" => {
                        front = package;
                        AppMessage::Done { id }
                    }
                    HostMessage::Launch { id, package } if package == "hands.over" => {
                        front = "c.d".into();
                        AppMessage::Done { id }
                    }
                    HostMessage::Launch { id, package } if package == "kept.back" => AppMessage::Done { id },
                    HostMessage::Launch { id, .. } => AppMessage::Failed { id, why: Failure::Failed },
                    other => panic!("not asked here: {other:?}"),
                };
                assert!(app.answer(answer).is_none());
            }
        });
        let mut ws = AppWorkspace::new(requests, std::sync::Arc::new(Mutex::new((1080, 2400))), || None);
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
        let missing = |path: &str| ws.call(Op::FsMove { from: "/nowhere".into(), to: path.into() }).unwrap_err().code;
        assert_eq!([missing("/sdcard/a"), missing("/storage/emulated/0/a"), missing("/sdcards/a")], [Code::Denied, Code::Denied, Code::NotFound], "files not allowed");
        assert_eq!(serde_json::Value::Object(ws.facts()), json!({ "system_version": "16", "storage": { "total_bytes": 2, "free_bytes": 1 } }), "no battery");
        ws.shared = || Some("/storage/emulated/0".into());
        assert_eq!((ws.facts()["files"].as_str(), ws.call(Op::FsStat { path: "/sdcard/none".into() }).unwrap_err().code), (Some("/storage/emulated/0"), Code::NotFound), "files allowed");
        let open = |name: &str| ws.desktop(DesktopOp::AppOpen { name: name.into(), args: Vec::new() });
        assert_eq!(open("a.b").unwrap()["opened"], "a.b");
        assert_eq!(open("hands.over").unwrap(), json!({ "opened": "hands.over", "in_front": "c.d" }));
        assert_eq!(open("x.y").unwrap_err().code, Code::NotFound);
        assert_eq!(open("kept.back").unwrap_err().code, Code::Failed, "the phone said yes and opened nothing");
        assert_eq!(ws.mobile(MobileOp::Notifications { action: NotificationAction::List, key: None, text: None }).unwrap_err().code, Code::Denied, "notification access off");
        assert_eq!(ws.mobile(MobileOp::Notifications { action: NotificationAction::Reply, key: Some("k".into()), text: None }).unwrap_err().code, Code::InvalidArgs);
        let dismiss = |key: Option<&str>| ws.mobile(MobileOp::Notifications { action: NotificationAction::Dismiss, key: key.map(Into::into), text: None });
        assert_eq!(dismiss(Some("k")).unwrap(), json!({ "dismissed": "k" }));
        assert_eq!(dismiss(None).unwrap_err().code, Code::InvalidArgs);
        assert!(ws.desktop(DesktopOp::ClipboardGet).is_err() && ws.mobile(MobileOp::Logs { lines: 1, filter: None }).is_err(), "not offered here");
    }
}
