//! One Android device as a `Workspace`: what AI tools ask of it, carried out over ADB with the
//! shell user's rights, in the same request and answer shapes a computer's workspace uses.
//! Paths are the device's. Typing a value goes through its `Screen`, in order with other input.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use adb::{scrcpy, Device, ElementId, FileKind, ShellEvent, ShellOutput, Stat, Stopper, UiTree};
use base64::Engine;
use serde_json::{json, Value};

use super::screen::Screen;
use super::ScrcpyServer;
use crate::devices::workspace::{self as phone, ui_failed};
use crate::workspace::apps::App;
use crate::workspace::elements::{Budget, Node, UiError};
use crate::workspace::{unsupported, Answer, Code, DesktopOp, MobileOp, Op, UiAction, WorkError, Workspace, READ_MOST};

/// How long a tap has to move the focus before text is typed into it.
const FOCUS_SETTLE: Duration = Duration::from_millis(300);

pub(super) struct AndroidWorkspace {
    device: Device,
    scrcpy: ScrcpyServer,
    screen: Arc<Screen>,
    /// The latest UI tree given out, which `ui_act` ids refer to.
    tree: Mutex<Option<UiTree>>,
    generation: AtomicU32,
    commands: Commands,
}

impl AndroidWorkspace {
    pub fn new(device: Device, scrcpy: ScrcpyServer, screen: Arc<Screen>) -> AndroidWorkspace {
        AndroidWorkspace { device, scrcpy, screen, tree: Mutex::new(None), generation: AtomicU32::new(0), commands: Commands::default() }
    }

    fn scrcpy_server(&self) -> Result<PathBuf, WorkError> {
        (self.scrcpy)().map_err(|e| WorkError::new(Code::Io, format!("{e:#}"), "Run deskway-host android setup on the computer the device is connected to."))
    }

    fn dump(&self) -> Result<UiTree, WorkError> {
        self.device.ui_tree(self.generation.fetch_add(1, Ordering::SeqCst)).map_err(io)
    }
}

fn io(e: anyhow::Error) -> WorkError {
    WorkError::new(Code::Io, format!("{e:#}"), "Check that the device is still connected, then try again.")
}

fn shell_ok(device: &Device, words: &[&str]) -> Result<String, WorkError> {
    shell_text(device.shell(&adb::quote::command(words)).map_err(io)?)
}

/// What a command printed, or why it failed.
fn shell_text(out: ShellOutput) -> Result<String, WorkError> {
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status != 0 {
        let why = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let why = if why.is_empty() { text.trim().to_string() } else { why };
        let code = if why.contains("No such file") { Code::NotFound } else if why.contains("Permission denied") { Code::Denied } else { Code::Failed };
        return Err(WorkError::new(code, why, "Check the path and that the shell user may use it."));
    }
    Ok(text)
}

fn kind(k: FileKind) -> &'static str {
    match k {
        FileKind::File => "file",
        FileKind::Directory => "dir",
        FileKind::Symlink => "link",
        FileKind::Other => "other",
    }
}

fn entry(name: &str, stat: &Stat) -> Value {
    json!({ "name": name, "kind": kind(stat.kind), "size": stat.size, "modified": stat.mtime })
}

fn not_found(path: &str) -> WorkError {
    WorkError::new(Code::NotFound, format!("no {path} on the device"), "List its folder to see what is there.")
}

/// How much a command may print before the start of it is dropped.
const OUTPUT_MOST: usize = 1 << 20;

/// The commands running on the device now, so that all of them can be ended at once.
#[derive(Default)]
struct Commands {
    running: Mutex<HashMap<u64, Stopper>>,
    next: AtomicU64,
    /// How often all were ended: a command that was starting meanwhile ends as well.
    ended: AtomicU64,
}

impl Commands {
    fn stop_all(&self) {
        self.ended.fetch_add(1, Ordering::SeqCst);
        for stopper in self.running.lock().unwrap().values() {
            stopper.stop();
        }
    }

    /// A command run to its end, for at most `wait` or until all are ended: its exit status
    /// (None when it was stopped) and what it printed, both streams in order.
    fn run(&self, device: &Device, command: &str, wait: Duration) -> Answer {
        let ended = self.ended.load(Ordering::SeqCst);
        let mut process = device.spawn_shell(command, Some(wait)).map_err(io)?;
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        self.running.lock().unwrap().insert(id, process.stopper().map_err(io)?);
        if self.ended.load(Ordering::SeqCst) != ended {
            self.stop_all();
        }
        let (mut output, mut lost) = (Vec::new(), 0);
        let exit = loop {
            match process.next_event() {
                Ok(ShellEvent::Stdout(b) | ShellEvent::Stderr(b)) => output.extend(b),
                Ok(ShellEvent::Exit(code)) => break Some(code),
                Err(_) => break None,
            }
            if output.len() > OUTPUT_MOST {
                let excess = output.len() - OUTPUT_MOST;
                output.drain(..excess);
                lost += excess;
            }
        };
        self.running.lock().unwrap().remove(&id);
        let text = String::from_utf8_lossy(&output).into_owned();
        Ok(json!({ "id": 0, "running": false, "exit_code": exit, "output": text, "next": lost + output.len(), "earlier_output_lost": lost > 0, "stopped": exit.is_none() }))
    }
}

impl AndroidWorkspace {
    fn read(&self, path: &str, offset: u64, length: u64) -> Answer {
        let stat = self.device.stat(path).map_err(io)?.ok_or_else(|| not_found(path))?;
        let bytes = self.device.read_range(path, offset, length.min(READ_MOST)).map_err(io)?;
        let next = offset + bytes.len() as u64;
        let (key, data) = match String::from_utf8(bytes) {
            Ok(text) => ("text", Value::from(text)),
            Err(e) => ("base64", Value::from(base64::engine::general_purpose::STANDARD.encode(e.into_bytes()))),
        };
        Ok(json!({ "path": path, "size": stat.size, "offset": offset, key: data, "next": next, "more": next < stat.size }))
    }

    fn write(&self, path: &str, text: Option<String>, base64: Option<String>, append: bool) -> Answer {
        let data = match (text, base64) {
            (Some(t), None) => t.into_bytes(),
            (None, Some(b)) => base64::engine::general_purpose::STANDARD.decode(b)
                .map_err(|_| WorkError::new(Code::InvalidArgs, "base64 is not valid", "Pass the bytes as standard base64."))?,
            _ => return Err(WorkError::new(Code::InvalidArgs, "pass text or base64", "Give one of them.")),
        };
        if append {
            let output = self.device.shell_fed(&format!("cat >> {}", adb::quote::quote(path)), &mut data.as_slice()).map_err(io)?;
            shell_text(output)?;
        } else {
            self.device.push(&mut data.as_slice(), path, 0o644).map_err(io)?;
        }
        let size = self.device.stat(path).map_err(io)?.map_or(0, |s| s.size);
        Ok(json!({ "path": path, "written": data.len(), "size": size }))
    }

    fn ui_tree(&self, depth: u32, max_nodes: usize) -> Answer {
        let tree = self.dump()?;
        let answer = phone::ui_tree(depth, max_nodes, |budget| {
            tree.elements.iter().filter(|e| e.parent.is_none()).filter_map(|e| node(&tree, e.id, 1, budget)).collect()
        });
        *self.tree.lock().unwrap() = Some(tree);
        answer
    }

    /// Acts on the element where it is now: the screen may have moved it since the tree was
    /// read, or put something else in its place.
    fn ui_act(&self, element: &str, action: UiAction, value: Option<&str>) -> Answer {
        phone::check_action(element, action, value)?;
        let stale = || ui_failed(element, UiError::NoElement);
        let id = element.parse::<ElementId>().map_err(|_| stale())?;
        let was = self.tree.lock().unwrap().clone().filter(|tree| tree.get(id).is_some()).ok_or_else(stale)?;
        let (x, y) = self.dump()?.same(&was, id).ok_or_else(stale)?.bounds.center();
        shell_ok(&self.device, &["input", "tap", &x.to_string(), &y.to_string()])?;
        if let Some(value) = value.filter(|_| action == UiAction::SetValue) {
            std::thread::sleep(FOCUS_SETTLE);
            if !self.screen.replace_text(value) {
                return Err(ui_failed(element, UiError::Failed("the device did not take the text".into())));
            }
        }
        Ok(json!({ "done": action, "element": element }))
    }

    fn windows(&self) -> Answer {
        let focus = self.device.shell("dumpsys window displays | grep -E 'mCurrentFocus=|mFocusedApp=| cur='").map_err(io)?.stdout_text();
        let app = ["mCurrentFocus=", "mFocusedApp="].iter()
            // Each display has its own lines; one without a window says null.
            .find_map(|key| focus.lines().filter_map(|l| l.trim().strip_prefix(key)).find_map(focused_package))
            .unwrap_or_default();
        phone::windows(app.clone(), app, 0, current_size(&focus).unwrap_or_default())
    }
}

/// The package of `Window{1a2b u0 com.example/com.example.Main}` or
/// `ActivityRecord{8154441 u0 com.example/.Main t8}`.
fn focused_package(line: &str) -> Option<String> {
    let name = line.trim_end_matches('}').split(' ').find(|word| word.contains('/'))?;
    Some(name.split('/').next()?.to_string()).filter(|p| !p.is_empty() && p.contains('.'))
}

/// The display's size as it is turned now: `init=1080x2400 420dpi cur=2400x1080 app=…`.
fn current_size(displays: &str) -> Option<(i32, i32)> {
    let (w, h) = displays.split_whitespace().find_map(|word| word.strip_prefix("cur="))?.split_once('x')?;
    Some((w.parse().ok()?, h.parse().ok()?))
}

/// One element and as many of its children as the budget allows.
fn node(tree: &UiTree, id: ElementId, depth: u32, budget: &mut Budget) -> Option<Node> {
    if depth > budget.depth || !budget.take() {
        return None;
    }
    let e = tree.get(id)?;
    let role = e.class.rsplit('.').next().unwrap_or(&e.class).to_string();
    let name = if e.text.is_empty() { e.content_desc.clone() } else { e.text.clone() };
    let children = e.children.iter().filter_map(|c| node(tree, *c, depth + 1, budget)).collect();
    Some(Node {
        id: e.id.to_string(), role, name, value: None,
        x: e.bounds.left, y: e.bounds.top, w: e.bounds.right - e.bounds.left, h: e.bounds.bottom - e.bounds.top,
        disabled: !e.enabled, focused: e.focused, children,
    })
}

impl Workspace for AndroidWorkspace {
    fn call(&self, op: Op) -> Answer {
        match op {
            Op::Run { command, wait_ms, .. } => self.commands.run(&self.device, &command, Duration::from_millis(wait_ms.clamp(1, 600_000))),
            Op::StopAll => {
                self.commands.stop_all();
                Ok(json!({}))
            }
            Op::FsList { path } => {
                let entries: Vec<Value> = self.device.list(&path).map_err(io)?.iter().map(|e| entry(&e.name, &e.stat)).collect();
                Ok(json!({ "path": path, "entries": entries, "more": false }))
            }
            Op::FsStat { path } => {
                let stat = self.device.stat(&path).map_err(io)?.ok_or_else(|| not_found(&path))?;
                Ok(entry(Path::new(&path).file_name().and_then(|n| n.to_str()).unwrap_or(&path), &stat))
            }
            Op::FsRead { path, offset, length } => self.read(&path, offset, length),
            Op::FsWrite { path, text, base64, append } => self.write(&path, text, base64, append),
            Op::FsHash { path } => {
                let out = shell_ok(&self.device, &["sha256sum", &path])?;
                let size = self.device.stat(&path).map_err(io)?.map_or(0, |s| s.size);
                Ok(json!({ "path": path, "size": size, "sha256": out.split_whitespace().next().unwrap_or_default() }))
            }
            Op::FsMove { from, to } => shell_ok(&self.device, &["mv", "--", &from, &to]).map(|_| json!({ "moved": from, "to": to })),
            Op::FsDelete { path, recursive } => {
                let words: &[&str] = if recursive { &["rm", "-r", "--", &path] } else { &["rm", "--", &path] };
                shell_ok(&self.device, words).map(|_| json!({ "deleted": path }))
            }
            // Programs kept in a table, terminals and the computer's own requests are not a phone's.
            _ => Err(unsupported()),
        }
    }

    /// What does not answer is left out.
    fn facts(&self) -> serde_json::Map<String, Value> {
        let version = self.device.properties().ok().and_then(|p| Some(json!(p.android_version()?)));
        let battery = self.device.battery().ok().map(|b| json!({ "percent": b.percent, "plugged_in": b.plugged }));
        let storage = self.device.storage().ok().map(|s| json!({ "total_bytes": s.total_bytes, "free_bytes": s.free_bytes }));
        [("system_version", version), ("battery", battery), ("storage", storage)].into_iter()
            .filter_map(|(name, value)| Some((name.to_string(), value?))).collect()
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        match op {
            DesktopOp::ClipboardGet => Ok(json!({ "text": scrcpy::clipboard(&self.device, &self.scrcpy_server()?).map_err(io)? })),
            DesktopOp::ClipboardSet { text } => scrcpy::set_clipboard(&self.device, &self.scrcpy_server()?, &text).map(|()| json!({ "done": "set" })).map_err(io),
            DesktopOp::Windows => self.windows(),
            DesktopOp::AppList => {
                let apps = scrcpy::apps(&self.device, &self.scrcpy_server()?).map_err(io)?;
                Ok(json!(apps.into_iter().map(|a| App { name: a.name, path: a.package }).collect::<Vec<_>>()))
            }
            DesktopOp::AppOpen { name, .. } if name.contains("://") => self.device.open_url(&name).map(|()| json!({ "opened": name }))
                .map_err(|e| WorkError::new(Code::NotFound, format!("{e:#}"), "Use an address an installed app opens, or a package id from app_list.")),
            DesktopOp::AppOpen { name, .. } => self.device.start_app(&name).map(|()| json!({ "opened": name }))
                .map_err(|e| WorkError::new(Code::NotFound, format!("{e:#}"), "Use a package id from app_list.")),
            DesktopOp::AppQuit { name: Some(name), .. } => self.device.force_stop(&name).map(|()| json!({ "quit": name, "running": [] })).map_err(io),
            DesktopOp::AppQuit { .. } => Err(WorkError::new(Code::InvalidArgs, "name the app's package", "Pass its package id as name.")),
            DesktopOp::UiTree { depth, max_nodes, .. } => self.ui_tree(depth, max_nodes),
            DesktopOp::UiAct { element, action, value, .. } => self.ui_act(&element, action, value.as_deref()),
            DesktopOp::WindowAct { .. } => Err(WorkError::new(Code::Failed, "a phone's windows cannot be moved", "Use the screen tools instead.")),
        }
    }

    fn mobile(&self, op: MobileOp) -> Answer {
        match op {
            MobileOp::AppInstall { path } => self.device.install(Path::new(&path)).map(|()| json!({ "installed": path }))
                .map_err(|e| WorkError::new(Code::Failed, format!("{e:#}"), "Check that the file is an APK on this computer.")),
            MobileOp::AppUninstall { app } => self.device.uninstall(&app).map(|()| json!({ "uninstalled": app }))
                .map_err(|e| WorkError::new(Code::NotFound, format!("{e:#}"), "Use a package id from app_list.")),
            MobileOp::Logs { lines, filter } => {
                phone::logs(self.device.logcat_tail(lines.clamp(1, 5000)).map_err(io)?.lines(), filter)
            }
            // Reading notifications needs the Deskway app on the phone: not offered here (`TOOLS`).
            MobileOp::Notifications { .. } => Err(unsupported()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::devices::android::fake::{Answer as Says, Server};

    /// Ends every command, also one that starts at that moment, and nothing after it.
    #[test]
    fn all_commands_end_at_once() {
        let server = Server::start();
        let id = server.plug("SECRET-SERIAL", "device", |service| match service {
            "shell,v2,raw:quick" => Says::Shell("done".into(), 3),
            _ => Says::Hang,
        });
        let device = adb::Adb::new(server.port).device(adb::Target::TransportId(id));
        let (events, _) = std::sync::mpsc::channel();
        let display = crate::display::DisplayInfo { id: "0".into(), x: 0, y: 0, w: 1, h: 2, primary: true };
        let none: ScrcpyServer = Arc::new(|| anyhow::bail!("none here"));
        let screen = Arc::new(Screen::new(device.clone(), none.clone(), display, events));
        let phone = Arc::new(AndroidWorkspace::new(device, none, screen));
        let starter = crate::auth::ClientIdentity { device: "c".into(), name: "Test".into() };
        let run = |command: &str, wait_ms| Op::Run { command: command.into(), starter: starter.clone(), cwd: None, wait_ms, elevated: false };

        let begun = std::time::Instant::now();
        let running: Vec<_> = (0..3).map(|_| {
            let (phone, op) = (phone.clone(), run("sleep", 600_000));
            std::thread::spawn(move || phone.call(op).unwrap())
        }).collect();
        while phone.commands.running.lock().unwrap().len() < 3 {
            std::thread::sleep(Duration::from_millis(5));
        }
        phone.call(Op::StopAll).unwrap();
        for answer in running {
            let answer = answer.join().unwrap();
            assert_eq!((&answer["stopped"], &answer["exit_code"]), (&json!(true), &Value::Null));
        }
        assert_eq!(phone.call(run("sleep", 100)).unwrap()["stopped"], true, "its own time is up");
        let after = phone.call(run("quick", 60_000)).unwrap();
        assert_eq!((&after["stopped"], &after["exit_code"], &after["output"]), (&json!(false), &json!(3), &json!("done")));
        assert!(begun.elapsed() < Duration::from_secs(20));

        server.unplug(id);
        let gone = phone.call(run("quick", 1000)).unwrap_err();
        assert!(!format!("{gone:?}").contains("SECRET"), "{gone:?}");
    }

    #[test]
    fn the_size_is_the_one_the_display_has_now() {
        assert_eq!(current_size("  init=1080x2400 420dpi mMin=220 cur=2400x1080 app=2400x1080 rng=1080x1080-2400x2400\n"), Some((2400, 1080)));
        assert_eq!(current_size("mCurrentFocus=null"), None);
    }

    #[test]
    fn the_focused_app_is_read_from_the_window_manager() {
        assert_eq!(focused_package("Window{9e0d u0 com.android.settings/com.android.settings.Settings}").as_deref(), Some("com.android.settings"));
        assert_eq!(focused_package("ActivityRecord{8154441 u0 com.android.settings/.Settings t8}").as_deref(), Some("com.android.settings"));
        assert_eq!(focused_package("null"), None);
    }
}
