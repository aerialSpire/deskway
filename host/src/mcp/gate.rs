//! The one checkpoint every tool call passes (docs/architecture.md, "The gate"). A tool runs
//! only with a [`Granted`], which only [`Gate::check`] makes; every call is recorded in the
//! audit log when it starts and when it ends, and a call refused here as one that failed at once.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Instant;

use serde_json::Value;

use super::Facts;
use crate::audit::{short, Audit, Record};
use crate::auth::ClientIdentity;
use crate::platform::Desk;
use wire::tools::{Screen, Tool, ToolSpec};
use wire::types::{Level, LinkUse};

/// What AI clients may do at this host now, the same for each of their sessions. The signaling
/// thread keeps it, and it is read at every use, so a change holds for sessions already open
/// (docs/devices.md, Access).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Access {
    /// The host's id: its own device's.
    pub host: String,
    /// Each device AI clients may use, the host's own and the ones it proxies.
    pub levels: BTreeMap<String, Level>,
    /// The AI clients a person paused, by credential: a client that connects again is still paused.
    pub paused: BTreeSet<String>,
    /// How linked devices are used through their other entry; free when absent.
    pub linked: BTreeMap<String, LinkUse>,
}

pub type SharedAccess = Arc<RwLock<Access>>;

pub fn read(access: &SharedAccess) -> std::sync::RwLockReadGuard<'_, Access> {
    access.read().unwrap_or_else(|e| e.into_inner())
}

impl Access {
    /// Whether `client` may reach this host's programs, files and ports.
    pub fn full(&self, client: &str) -> bool {
        self.levels.get(&self.host) == Some(&Level::Full) && !self.paused.contains(client)
    }

    /// Whether `client`'s input is carried out on `device`.
    pub fn acts(&self, client: &str, device: &str) -> bool {
        !self.paused.contains(client) && self.levels.get(device).is_some_and(|level| level.allows(Level::Basic))
    }
}

/// Why a call was not carried out: a code the AI client can act on, what happened, and what to
/// do next.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolError {
    pub code: &'static str,
    pub message: String,
    pub next: String,
}

impl ToolError {
    pub fn new(code: &'static str, message: impl Into<String>, next: impl Into<String>) -> ToolError {
        ToolError { code, message: message.into(), next: next.into() }
    }
}

/// Leave to run one tool. Its fields are private: only the gate makes one.
pub struct Granted {
    tool: &'static Tool,
    started: Instant,
    /// The call's number in its session: its end is recorded with it.
    call: u64,
    /// The device the call is for, and how the host reaches it: recorded with its end.
    target: Where,
}

/// The device a call is for and how the host reaches it, for the record.
#[derive(Clone, Default)]
pub struct Where {
    pub device: String,
    pub access: &'static str,
}

impl Granted {
    pub fn tool(&self) -> &'static ToolSpec {
        &self.tool.spec
    }

    /// The leave to call `name`, for tests of what tools do with it.
    #[cfg(test)]
    pub fn for_test(name: &str) -> Granted {
        Granted { tool: wire::tools::get(name).expect("a defined tool"), started: Instant::now(), call: 0, target: Where::default() }
    }
}

/// One AI session's gate: who it is, for the audit log, and what it may do.
pub struct Gate {
    audit: Arc<Audit>,
    client: Arc<ClientIdentity>,
    session: String,
    access: SharedAccess,
    calls: AtomicU64,
}

impl Gate {
    pub fn new(audit: Arc<Audit>, client: Arc<ClientIdentity>, session: String, access: SharedAccess) -> Gate {
        Gate { audit, client, session, access, calls: AtomicU64::new(0) }
    }

    /// The host's id.
    pub fn host(&self) -> String {
        read(&self.access).host.clone()
    }

    /// Whether AI clients may use this device at all now.
    pub fn may_use(&self, device: &str) -> bool {
        read(&self.access).levels.contains_key(device)
    }

    /// In order: the tool exists, the device has it, this session and the device's AI level
    /// allow it now, its arguments fit, someone is signed in if it needs that, and it does not
    /// act on a secure desktop (UAC and the like: an AI client never answers those; the input
    /// itself is held back where it is injected too). `facts` are of the device the call is
    /// for: the host's own or one it proxies.
    pub fn check(&self, name: &str, args: &Value, facts: &Facts, implemented: impl Fn(&str) -> bool) -> Result<Granted, ToolError> {
        let target = Where { device: facts.id.clone(), access: facts.access };
        let call = self.asked(&target, name, args);
        let allowed = (|| {
            let tool = wire::tools::get(name).ok_or_else(|| ToolError::new("not_found", format!("no tool {name}"), "List the tools again."))?;
            if !implemented(name) {
                return Err(ToolError::new("unsupported", format!("This device does not offer {name}."), "Call devices to see which tools are missing."));
            }
            self.allows(tool, args, facts).map(|()| tool)
        })();
        match allowed {
            Ok(tool) => Ok(Granted { tool, started: Instant::now(), call, target }),
            Err(e) => {
                self.failed(&target, call, name, &e);
                Err(e)
            }
        }
    }

    /// Whether a call let through before may still act: one that waited its turn at the screen
    /// asks again.
    pub fn still(&self, g: &Granted, args: &Value, facts: &Facts) -> Result<(), ToolError> {
        self.allows(g.tool, args, facts)
    }

    fn allows(&self, tool: &Tool, args: &Value, facts: &Facts) -> Result<(), ToolError> {
        permitted(tool, args, &facts.id, &self.client.device, &read(&self.access))?;
        rules(tool, args, facts)
    }

    /// A call refused before the gate could look at it (its device is gone), recorded as one
    /// that failed at once.
    pub fn refused(&self, target: &Where, name: &str, args: &Value, e: &ToolError) {
        let call = self.asked(target, name, args);
        self.failed(target, call, name, e);
    }

    /// The call is over: recorded with what came of it.
    pub fn done(&self, g: &Granted, outcome: &Result<String, ToolError>) {
        let (what, detail) = match outcome {
            Ok(summary) => ("ok", short(summary, 200)),
            Err(e) => (e.code, short(&e.message, 200)),
        };
        self.record(&g.target, g.call, &g.tool.spec.name, what, detail, Some(g.started.elapsed().as_millis() as u64));
    }

    fn asked(&self, target: &Where, name: &str, args: &Value) -> u64 {
        let call = self.calls.fetch_add(1, Ordering::Relaxed) + 1;
        self.record(target, call, name, "start", short(&outline(name, args), 200), None);
        call
    }

    /// Refused: a call that failed at once, why in the record.
    fn failed(&self, target: &Where, call: u64, name: &str, e: &ToolError) {
        self.record(target, call, name, e.code, short(&e.message, 200), Some(0));
    }

    fn record(&self, target: &Where, call: u64, tool: &str, what: &str, detail: String, ms: Option<u64>) {
        self.audit.write(&Record {
            at: crate::auth::unix_now(), client: &self.client.name, credential: &self.client.device, session: &self.session, call: Some(call),
            target: &target.device, access: target.access, tool, what, detail, ms,
        });
    }
}

/// A call's arguments or its result as recorded: what it was about, never the content it
/// carried. File contents, a program's output, the clipboard and what is typed (a password,
/// perhaps) are recorded by their size, and so is any list or other long text.
pub(super) fn outline(tool: &str, value: &Value) -> String {
    let content = |key: &str| match key {
        "output" => true,
        "text" => matches!(tool, "fs_read" | "fs_write" | "clipboard_get" | "clipboard_set" | "type" | "notifications"),
        "value" => tool == "ui_act",
        _ => false,
    };
    let text = |key: &str, s: &str| {
        let length = s.chars().count();
        if key == "base64" {
            Value::from(format!("<{} bytes>", s.len() / 4 * 3))
        } else if content(key) || length > 120 {
            Value::from(format!("<{length} characters>"))
        } else {
            Value::from(s)
        }
    };
    let part = |key: &str, v: &Value| match v {
        Value::String(s) => text(key, s),
        // An app's arguments say what was done; any other list or object is content.
        Value::Array(list) if key != "args" => Value::from(format!("<{} items>", list.len())),
        Value::Object(_) => Value::from("<…>"),
        other => other.clone(),
    };
    match value {
        Value::Object(fields) => Value::Object(fields.iter().map(|(key, v)| (key.clone(), part(key, v))).collect()),
        other => part("", other),
    }.to_string()
}

/// Whether a person's switches and choices let this client use the tool on this device now:
/// it is not paused, the device's level allows the tool, and nobody uses the same
/// physical device through its other entry.
fn permitted(tool: &Tool, args: &Value, device: &str, client: &str, access: &Access) -> Result<(), ToolError> {
    let Some(level) = access.levels.get(device) else {
        return Err(ToolError::new("ai_off", "AI clients may not use this device now", "A person turns on AI control for it in My devices."));
    };
    if access.paused.contains(client) {
        return Err(ToolError::new("paused", "a person paused this AI client on this computer and its devices", "Wait: they resume it in My devices. Do not work around it."));
    }
    let name = tool.spec.name.as_str();
    let needed = needed_level(tool, args);
    if !level.allows(needed) {
        return Err(ToolError::new(
            "not_allowed",
            format!("{name} needs the {} level{}; this device allows AI {}", needed.as_str(), if needed == tool.level { "" } else { " for this" }, level.as_str()),
            "Use a tool the level allows, or ask a person to raise the device's AI level in My devices.",
        ));
    }
    // It reads a file of the host, so the host's own level counts too.
    if name == "app_install" && !access.full(client) {
        return Err(ToolError::new("not_allowed", "app_install reads a file of the computer that provides this device, whose AI level is not full", "Ask a person to set that computer's AI level to full in My devices."));
    }
    match access.linked.get(device) {
        Some(LinkUse::Held | LinkUse::Ai) if tool.screen == Screen::Act => Err(ToolError::new(
            "in_use",
            "this physical device is being used through its other entry",
            "Use that entry (link in devices), or wait until it is free.",
        )),
        _ => Ok(()),
    }
}

/// The level a call needs: its tool's, or more for arguments that reach further. Opening an app
/// by name or a web page is what a click does; a path or arguments run any program.
fn needed_level(tool: &Tool, args: &Value) -> Level {
    if tool.spec.name != "app_open" {
        return tool.level;
    }
    let name = args["name"].as_str().unwrap_or_default();
    let web = ["http://", "https://"].iter().any(|scheme| name.get(..scheme.len()).is_some_and(|start| start.eq_ignore_ascii_case(scheme)));
    let plain = web || !name.contains(['/', '\\', ':']);
    let bare = args["args"].as_array().is_none_or(Vec::is_empty);
    if plain && bare { tool.level } else { Level::Full }
}

/// What the computer's state and the tool's own definition allow.
fn rules(tool: &Tool, args: &Value, facts: &Facts) -> Result<(), ToolError> {
    check_args(&tool.spec.input, args).map_err(|e| ToolError::new("invalid_args", e, "Call it again with the arguments its schema describes."))?;
    if args["elevated"] == true {
        match facts.admin {
            None => return Err(ToolError::new("elevation_unavailable", "This computer does not offer administrator rights.", "Run it without elevated.")),
            Some(false) => return Err(ToolError::new("elevation_off", "AI clients may not use administrator rights on this computer", "A person chooses Full for it in My devices, again if it is Full already.")),
            Some(true) => {}
        }
    }
    if tool.needs_user && !facts.user_session {
        let (message, next) = crate::workspace::NO_USER_SESSION;
        return Err(ToolError::new("no_user_session", message, next));
    }
    if tool.screen == Screen::Act && facts.view_only {
        return Err(ToolError::new("view_only", "this computer may be watched, not controlled", "Its owner runs it without --view-only for that."));
    }
    if tool.screen == Screen::Act && facts.desk == Some(Desk::Other) {
        return Err(ToolError::new("secure_desktop", "a secure prompt (such as UAC) is on the screen", "A person at the computer answers it; try again after."));
    }
    Ok(())
}

/// Whether `args` fit `schema`, as far as the tools' schemas go: an object, its required
/// properties there, no others when it says so, and each of the JSON type it names.
fn check_args(schema: &Value, args: &Value) -> Result<(), String> {
    let Some(obj) = args.as_object() else { return Err("the arguments are not an object".into()) };
    let props = schema["properties"].as_object();
    for r in schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        if !obj.contains_key(r) {
            return Err(format!("{r} is missing"));
        }
    }
    for (k, v) in obj {
        let Some(p) = props.and_then(|p| p.get(k)) else {
            if schema["additionalProperties"] == false {
                return Err(format!("no argument {k}"));
            }
            continue;
        };
        let ok = match p["type"].as_str() {
            Some("string") => v.is_string(),
            Some("integer") => v.is_i64() || v.is_u64(),
            Some("number") => v.is_number(),
            Some("boolean") => v.is_boolean(),
            Some("array") => v.is_array(),
            Some("object") => v.is_object(),
            _ => true,
        };
        if !ok {
            return Err(format!("{k} should be {}", p["type"].as_str().unwrap_or("something else")));
        }
        if let Some(allowed) = p["enum"].as_array() {
            if !allowed.contains(v) {
                return Err(format!("{k} is not one of {}", Value::Array(allowed.clone())));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn access<const N: usize>(levels: [(&str, Level); N]) -> SharedAccess {
        Arc::new(RwLock::new(Access { host: "pc".into(), levels: levels.map(|(device, level)| (device.to_string(), level)).into(), ..Access::default() }))
    }

    #[test]
    fn arguments_fit_the_schema_or_say_why_not() {
        let schema = json!({ "type": "object", "properties": { "cmd": { "type": "string" }, "ms": { "type": "integer" }, "how": { "type": "string", "enum": ["a", "b"] } }, "required": ["cmd"], "additionalProperties": false });
        for (args, ok) in [
            (json!({ "cmd": "dir" }), true),
            (json!({ "cmd": "dir", "ms": 5, "how": "b" }), true),
            (json!({}), false),
            (json!({ "cmd": 1 }), false),
            (json!({ "cmd": "x", "ms": 1.5 }), false),
            (json!({ "cmd": "x", "how": "c" }), false),
            (json!({ "cmd": "x", "other": 1 }), false),
            (json!("cmd"), false),
        ] {
            assert_eq!(check_args(&schema, &args).is_ok(), ok, "{args}");
        }
    }

    /// Every rule of the gate, in its order (the first that fails is the answer).
    #[test]
    fn the_gate_lets_a_call_through_only_when_every_rule_holds() {
        let dir = std::env::temp_dir().join(format!("deskway-gate-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let client = Arc::new(ClientIdentity { device: "c1".into(), name: "Claude".into() });
        let audit = Arc::new(Audit::new(Some(dir.clone())));
        let gate = Gate::new(audit.clone(), client, "s1".into(), access([("pc", Level::Full)]));
        let facts = |user: bool, desk: Option<Desk>| Facts {
            id: "pc".into(), user_session: user, desk, admin: Some(false), ..Facts::default()
        };
        let all = |_: &str| true;
        let none = |_: &str| false;
        // Tools made up here: the rules read only their flags and schema.
        let tool = |screen, needs_user| Tool {
            screen, needs_user, level: Level::View, devices: None,
            spec: ToolSpec {
                name: "t".into(), description: "x".into(), input: json!({ "type": "object" }),
                annotations: json!({}), local_only: false,
            },
        };
        // (tool, signed in, desktop, the refusal)
        let cases = [
            (tool(Screen::Act, false), true, Some(Desk::Default), None),
            (tool(Screen::Act, false), true, Some(Desk::Winlogon), None),
            (tool(Screen::Act, false), false, None, None),
            (tool(Screen::Act, false), true, Some(Desk::Other), Some("secure_desktop")),
            (tool(Screen::Read, false), true, Some(Desk::Other), None),
            (tool(Screen::None, true), true, Some(Desk::Other), None),
            (tool(Screen::None, true), false, Some(Desk::Winlogon), Some("no_user_session")),
            (tool(Screen::Act, true), false, Some(Desk::Other), Some("no_user_session")),
        ];
        for (t, signed_in, desk, refusal) in cases {
            assert_eq!(rules(&t, &json!({}), &facts(signed_in, desk)).err().map(|e| e.code), refusal, "{:?} needs_user {} on {desk:?}, signed in {signed_in}", t.screen, t.needs_user);
        }
        let watched = Facts { view_only: true, user_session: true, ..Facts::default() };
        assert_eq!(rules(&tool(Screen::Act, false), &json!({}), &watched).err().map(|e| e.code), Some("view_only"), "a view-only computer takes no input");
        assert!(rules(&tool(Screen::Read, false), &json!({}), &watched).is_ok(), "but may be looked at");
        // Administrator rights only where they are allowed.
        let elevated = json!({ "elevated": true });
        for (admin, refusal) in [(None, Some("elevation_unavailable")), (Some(false), Some("elevation_off")), (Some(true), None)] {
            assert_eq!(rules(&tool(Screen::None, false), &elevated, &Facts { admin, ..Facts::default() }).err().map(|e| e.code), refusal);
        }
        assert!(rules(&tool(Screen::None, false), &json!({ "elevated": false }), &Facts::default()).is_ok());
        // And through the gate, with a real tool.
        let code = |name: &str, args: Value, f: Facts, imp: &dyn Fn(&str) -> bool| gate.check(name, &args, &f, imp).err().map(|e| e.code);
        assert_eq!(code("no_such_tool", json!({}), facts(true, None), &all), Some("not_found"));
        assert_eq!(code("device_info", json!({}), facts(true, None), &none), Some("unsupported"));
        assert_eq!(code("device_info", json!({ "x": 1 }), facts(true, None), &all), Some("invalid_args"));
        assert_eq!(code("device_info", json!({}), facts(false, Some(Desk::Other)), &all), None, "it needs nobody signed in and acts on nothing");
        let g = gate.check("device_info", &json!({}), &facts(true, None), all).unwrap();
        gate.done(&g, &Ok("Desk".into()));
        let log = std::fs::read_to_string(dir.join("audit.jsonl")).unwrap();
        let whats: Vec<String> = log.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()["what"].as_str().unwrap().to_string()).collect();
        assert_eq!(whats.iter().rev().take(2).collect::<Vec<_>>(), ["ok", "start"], "each call that passes is recorded at both ends");
        // A call refused here is recorded too, as one that failed at once with its reason.
        let _ = gate.check("run", &json!({ "command": "x", "elevated": true }), &facts(true, None), all);
        let calls = audit.calls(&crate::audit::Query { failed: true, limit: 50, ..crate::audit::Query::default() }, "pc").calls;
        assert!(calls.iter().any(|c| c.tool == "run" && c.result == "elevation_off" && c.ms == Some(0) && c.args.contains("elevated")), "{calls:?}");
    }

    /// (device's level, tool) -> the refusal: a level allows its own tools and those of the
    /// levels below it; a device AI may not use refuses everything.
    #[test]
    fn a_devices_ai_level_decides_which_tools_it_allows() {
        let dir = std::env::temp_dir().join(format!("deskway-gate-level-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let client = Arc::new(ClientIdentity { device: "c1".into(), name: "Claude".into() });
        let access = access([("phone", Level::View), ("tablet", Level::Basic), ("pc", Level::Full), ("spare", Level::Full)]);
        let gate = Gate::new(Arc::new(Audit::new(Some(dir))), client.clone(), "s1".into(), access.clone());
        let check = |device: &str, tool: &str, args: Value| {
            let facts = Facts { id: device.into(), user_session: true, ..Facts::default() };
            gate.check(tool, &args, &facts, |_| true).map_err(|e| e.code)
        };
        let refusal = |device: &str, tool: &str, args: Value| check(device, tool, args).err();
        for (device, tool, args, want) in [
            ("phone", "screenshot", json!({}), None),
            ("phone", "click", json!({ "x": 1, "y": 1 }), Some("not_allowed")),
            ("tablet", "click", json!({ "x": 1, "y": 1 }), None),
            ("tablet", "app_open", json!({ "name": "x", "args": [] }), None),
            ("tablet", "app_open", json!({ "name": "HTTPS://example.com/a" }), None),
            ("tablet", "app_open", json!({ "name": "x", "args": ["/c"] }), Some("not_allowed")),
            ("tablet", "app_open", json!({ "name": "C:\\x.exe" }), Some("not_allowed")),
            ("tablet", "app_open", json!({ "name": "/bin/sh" }), Some("not_allowed")),
            ("tablet", "app_open", json!({ "name": "file:x" }), Some("not_allowed")),
            ("pc", "app_open", json!({ "name": "C:\\x.exe", "args": ["/c"] }), None),
            ("spare", "app_install", json!({ "path": "a.apk" }), None),
            ("tablet", "fs_list", json!({ "path": "/" }), Some("not_allowed")),
            ("tablet", "clipboard_get", json!({}), Some("not_allowed")),
            ("pc", "fs_list", json!({ "path": "/" }), None),
            ("other", "screenshot", json!({}), Some("ai_off")),
        ] {
            let got = refusal(device, tool, args.clone());
            assert_eq!(got, want, "{tool} {args} on {device}");
        }
        // A file of the host needs the host's own level, whatever the phone's.
        access.write().unwrap().levels.insert("pc".into(), Level::Basic);
        assert_eq!(refusal("spare", "app_install", json!({ "path": "a.apk" })), Some("not_allowed"));

        // The other entry of the same phone in use: looking goes on, acting does not.
        let click = || json!({ "x": 1, "y": 1 });
        for (used, want) in [(LinkUse::Ai, Some("in_use")), (LinkUse::Held, Some("in_use")), (LinkUse::Free, None)] {
            access.write().unwrap().linked.insert("tablet".into(), used);
            assert_eq!((refusal("tablet", "click", click()), refusal("tablet", "screenshot", json!({}))), (want, None), "{used:?}");
        }
        // A change reaches a call that waited its turn, and only this client's pause counts.
        let waiting = check("tablet", "click", click()).unwrap();
        let facts = Facts { id: "tablet".into(), ..Facts::default() };
        access.write().unwrap().paused.insert("another".into());
        assert!(gate.still(&waiting, &click(), &facts).is_ok());
        access.write().unwrap().paused.insert(client.device.clone());
        assert_eq!(gate.still(&waiting, &click(), &facts).err().map(|e| e.code), Some("paused"));
        assert_eq!(refusal("tablet", "screenshot", json!({})), Some("paused"));
        let levels: Vec<(&str, Level)> = wire::tools::all().iter().map(|t| (t.spec.name.as_str(), t.level)).collect();
        for (tool, level) in [("device_info", Level::View), ("ui_tree", Level::View), ("type", Level::Basic), ("gesture", Level::Basic), ("clipboard_set", Level::Full), ("run", Level::Full), ("logs", Level::Full), ("tunnel", Level::Full)] {
            assert!(levels.contains(&(tool, level)), "{tool} is {level:?}");
        }
    }

    /// (tool, its arguments or result) -> what is recorded of them: content by its size.
    #[test]
    fn what_a_call_carries_is_recorded_by_its_size() {
        let long = "x".repeat(150);
        for (tool, args, want) in [
            ("fs_write", json!({ "path": "a.txt", "base64": "AAAAAAAA" }), r#"{"base64":"<6 bytes>","path":"a.txt"}"#.to_string()),
            ("fs_write", json!({ "path": "a.txt", "text": "secret" }), r#"{"path":"a.txt","text":"<6 characters>"}"#.into()),
            ("clipboard_set", json!({ "text": "密码" }), r#"{"text":"<2 characters>"}"#.into()),
            ("type", json!({ "text": "hunter2" }), r#"{"text":"<7 characters>"}"#.into()),
            ("ui_act", json!({ "action": "set_value", "value": "hunter2" }), r#"{"action":"set_value","value":"<7 characters>"}"#.into()),
            ("notifications", json!({ "action": "reply", "text": "at 8" }), r#"{"action":"reply","text":"<4 characters>"}"#.into()),
            ("proc_write", json!({ "id": 3, "text": "npm test" }), r#"{"id":3,"text":"npm test"}"#.into()),
            ("run", json!({ "command": long }), r#"{"command":"<150 characters>"}"#.into()),
            ("run", json!({ "command": "dir" }), r#"{"command":"dir"}"#.into()),
            ("app_open", json!({ "name": "x", "args": ["/c"] }), r#"{"args":["/c"],"name":"x"}"#.into()),
            ("run", json!({ "exit_code": 0, "output": "key=1" }), r#"{"exit_code":0,"output":"<5 characters>"}"#.into()),
            ("clipboard_get", json!({ "text": "hunter2" }), r#"{"text":"<7 characters>"}"#.into()),
            ("fs_list", json!([{ "name": "taxes.pdf" }]), r#""<1 items>""#.into()),
            ("notifications", json!({ "notifications": [{ "text": "code 1234" }] }), r#"{"notifications":"<1 items>"}"#.into()),
        ] {
            assert_eq!(outline(tool, &args), want, "{tool} {args}");
        }
    }
}
