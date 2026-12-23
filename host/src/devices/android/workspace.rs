//! One Android device as a `Workspace`: what AI tools ask of it, carried out over ADB with the
//! shell user's rights, in the same request and answer shapes a computer's workspace uses.
//! Paths are the device's. What needs the screen (typing a value, the clipboard) goes through
//! its `Screen`.

use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use adb::{Device, ElementId, FileKind, ShellEvent, Stat, UiTree};
use base64::Engine;
use serde_json::{json, Value};

use super::screen::Screen;
use crate::workspace::apps::{App, Window};
use crate::workspace::elements::{failed as ui_failed, Budget, Node, UiError};
use crate::workspace::{Answer, Code, DesktopOp, MobileOp, Op, UiAction, WorkError, Workspace, READ_MOST};

/// The device has one window as far as AI tools go: the app in front.
const WINDOW: u64 = 1;

pub(super) struct AndroidWorkspace {
    device: Device,
    screen: Arc<Screen>,
    /// The latest UI tree, which `ui_act` ids refer to.
    tree: Mutex<Option<UiTree>>,
    generation: Mutex<u32>,
}

impl AndroidWorkspace {
    pub fn new(device: Device, screen: Arc<Screen>) -> AndroidWorkspace {
        AndroidWorkspace { device, screen, tree: Mutex::new(None), generation: Mutex::new(0) }
    }
}

fn io(e: anyhow::Error) -> WorkError {
    WorkError::new(Code::Io, format!("{e:#}"), "Check that the device is still connected, then try again.")
}

fn shell_ok(device: &Device, words: &[&str]) -> Result<String, WorkError> {
    let out = device.shell(&adb::quote::command(words)).map_err(io)?;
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

/// A command run to its end or for at most `wait`: its exit status (None when it was stopped)
/// and what it printed, both streams in order.
fn run(device: &Device, command: &str, wait: Duration) -> Answer {
    let mut process = device.spawn_shell(command).map_err(io)?;
    let stopper = process.stopper().map_err(io)?;
    let deadline = Instant::now() + wait;
    let timer = std::thread::spawn(move || {
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        stopper.stop();
    });
    let mut output = Vec::new();
    let exit = loop {
        match process.next_event() {
            Ok(ShellEvent::Stdout(b) | ShellEvent::Stderr(b)) => output.extend(b),
            Ok(ShellEvent::Exit(code)) => break Some(code),
            Err(_) => break None,
        }
        if output.len() > 1 << 20 {
            let excess = output.len() - (1 << 20);
            output.drain(..excess);
        }
    };
    drop(timer);
    let text = String::from_utf8_lossy(&output).into_owned();
    Ok(json!({ "id": 0, "running": false, "exit_code": exit, "output": text, "next": output.len(), "earlier_output_lost": false, "stopped": exit.is_none() }))
}

impl AndroidWorkspace {
    fn read(&self, path: &str, offset: u64, length: u64) -> Answer {
        let stat = self.device.stat(path).map_err(io)?.ok_or_else(|| not_found(path))?;
        let length = length.min(READ_MOST);
        let mut sink = ReadWindow { skip: offset, left: length, data: Vec::new() };
        self.device.pull(path, &mut sink).map_err(io)?;
        let next = offset + sink.data.len() as u64;
        let (key, data) = match String::from_utf8(sink.data) {
            Ok(text) => ("text", Value::from(text)),
            Err(e) => ("base64", Value::from(base64::engine::general_purpose::STANDARD.encode(e.into_bytes()))),
        };
        Ok(json!({ "path": path, "size": stat.size, "offset": offset, key: data, "next": next, "more": next < stat.size }))
    }

    fn write(&self, path: &str, text: Option<String>, base64: Option<String>, append: bool) -> Answer {
        let mut data = match (text, base64) {
            (Some(t), None) => t.into_bytes(),
            (None, Some(b)) => base64::engine::general_purpose::STANDARD.decode(b)
                .map_err(|_| WorkError::new(Code::InvalidArgs, "base64 is not valid", "Pass the bytes as standard base64."))?,
            _ => return Err(WorkError::new(Code::InvalidArgs, "pass text or base64", "Give one of them.")),
        };
        let written = data.len();
        if append {
            let mut before = Vec::new();
            if self.device.stat(path).map_err(io)?.is_some() {
                self.device.pull(path, &mut before).map_err(io)?;
            }
            before.append(&mut data);
            data = before;
        }
        self.device.push(&mut data.as_slice(), path, 0o644).map_err(io)?;
        Ok(json!({ "path": path, "written": written, "size": data.len() }))
    }

    fn ui_tree(&self, depth: u32, max_nodes: usize) -> Answer {
        let generation = {
            let mut g = self.generation.lock().unwrap();
            *g = g.wrapping_add(1);
            *g
        };
        let tree = self.device.ui_tree(generation).map_err(io)?;
        let mut budget = Budget::new(depth.clamp(1, 30), max_nodes.clamp(10, 2000));
        let roots: Vec<Node> = tree.elements.iter().filter(|e| e.parent.is_none())
            .filter_map(|e| node(&tree, e.id, 1, &mut budget)).collect();
        let root = Node { id: "root".into(), role: "screen".into(), children: roots, ..Node::default() };
        *self.tree.lock().unwrap() = Some(tree);
        Ok(json!({ "window": WINDOW, "root": root, "truncated": budget.truncated }))
    }

    fn ui_act(&self, element: &str, action: UiAction, value: Option<&str>) -> Answer {
        if action == UiAction::SetValue && value.is_none() {
            return Err(WorkError::new(Code::InvalidArgs, "set_value needs value", "Pass the text to put in it."));
        }
        let center = {
            let tree = self.tree.lock().unwrap();
            let found = element.parse::<ElementId>().ok().and_then(|id| tree.as_ref()?.get(id).cloned());
            found.ok_or_else(|| ui_failed(WINDOW, element, UiError::NoElement))?.bounds.center()
        };
        match action {
            UiAction::Invoke | UiAction::Select | UiAction::Toggle | UiAction::Focus | UiAction::SetValue => {
                shell_ok(&self.device, &["input", "tap", &center.0.to_string(), &center.1.to_string()])?;
            }
            UiAction::Expand | UiAction::Collapse => return Err(ui_failed(WINDOW, element, UiError::Unsupported)),
        }
        if let Some(value) = value.filter(|_| action == UiAction::SetValue) {
            // What is there is selected, so the value replaces it.
            if !self.screen.replace_text(value) {
                return Err(ui_failed(WINDOW, element, UiError::Failed("the device did not take the text".into())));
            }
        }
        Ok(json!({ "done": action, "element": element }))
    }

    fn windows(&self) -> Answer {
        let out = self.device.shell("dumpsys window displays | grep -E 'mCurrentFocus=|mFocusedApp='").map_err(io)?;
        let focus = String::from_utf8_lossy(&out.stdout);
        let app = ["mCurrentFocus=", "mFocusedApp="].iter()
            // Each display has its own lines; one without a window says null.
            .find_map(|key| focus.lines().filter_map(|l| l.trim().strip_prefix(key)).find_map(focused_package))
            .unwrap_or_default();
        let (w, h) = self.screen.size();
        Ok(json!([Window { id: WINDOW, title: app.clone(), app, pid: 0, x: 0, y: 0, w, h, minimized: false, maximized: true, focused: true }]))
    }
}

/// The package of `Window{1a2b u0 com.example/com.example.Main}` or
/// `ActivityRecord{8154441 u0 com.example/.Main t8}`.
fn focused_package(line: &str) -> Option<String> {
    let name = line.trim_end_matches('}').split(' ').find(|word| word.contains('/'))?;
    Some(name.split('/').next()?.to_string()).filter(|p| !p.is_empty() && p.contains('.'))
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

/// Keeps `left` bytes after skipping `skip`, and stops the pull once it has them.
struct ReadWindow {
    skip: u64,
    left: u64,
    data: Vec<u8>,
}

impl Write for ReadWindow {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let skipped = self.skip.min(buf.len() as u64) as usize;
        self.skip -= skipped as u64;
        let take = (self.left as usize).min(buf.len() - skipped);
        self.data.extend_from_slice(&buf[skipped..skipped + take]);
        self.left -= take as u64;
        if self.left == 0 && self.skip == 0 {
            return Err(std::io::Error::other("enough"));
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Workspace for AndroidWorkspace {
    fn call(&self, op: Op) -> Answer {
        match op {
            Op::Run { command, wait_ms, .. } => run(&self.device, &command, Duration::from_millis(wait_ms.min(600_000))),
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
            _ => Err(WorkError::new(Code::Failed, "this device does not do that", "Call devices to see which tools it has.")),
        }
    }

    fn desktop(&self, op: DesktopOp) -> Answer {
        match op {
            DesktopOp::ClipboardGet => Ok(json!({ "text": self.screen.clipboard() })),
            DesktopOp::ClipboardSet { text } => {
                if self.screen.set_clipboard(&text) { Ok(json!({ "done": "set" })) } else { Err(WorkError::new(Code::Busy, "the device did not take the clipboard", "Try again in a moment.")) }
            }
            DesktopOp::Windows => self.windows(),
            DesktopOp::AppList => {
                let apps: Vec<App> = self.device.packages(true).map_err(io)?.into_iter().map(|p| App { name: p.clone(), path: p }).collect();
                Ok(json!(apps))
            }
            DesktopOp::AppOpen { name, .. } if name.contains("://") => {
                shell_ok(&self.device, &["am", "start", "-a", "android.intent.action.VIEW", "-d", &name]).map(|_| json!({ "opened": name }))
            }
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
                let text = self.device.logcat_tail(lines.clamp(1, 5000), &[]).map_err(io)?;
                let filter = filter.map(|f| f.to_lowercase());
                let kept: Vec<&str> = text.lines().filter(|l| filter.as_ref().is_none_or(|f| l.to_lowercase().contains(f))).collect();
                Ok(json!({ "lines": kept }))
            }
            // Reading notifications needs the Deskway app on the phone: not offered here (`TOOLS`).
            MobileOp::Notifications { .. } => Err(crate::workspace::unsupported()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_focused_app_is_read_from_the_window_manager() {
        assert_eq!(focused_package("Window{9e0d u0 com.android.settings/com.android.settings.Settings}").as_deref(), Some("com.android.settings"));
        assert_eq!(focused_package("ActivityRecord{8154441 u0 com.android.settings/.Settings t8}").as_deref(), Some("com.android.settings"));
        assert_eq!(focused_package("null"), None);
    }

    #[test]
    fn a_read_keeps_its_window_of_the_file() {
        let mut w = ReadWindow { skip: 3, left: 4, data: Vec::new() };
        assert!(w.write(b"ab").is_ok());
        assert!(w.write(b"cdefghij").is_err(), "it has enough");
        assert_eq!(w.data, b"defg");
    }
}
