//! The MCP side of an AI session (docs/architecture.md, "MCP and tools"): JSON-RPC 2.0
//! requests from the AI client's deskway command, answered off the session thread so a slow tool
//! never holds the connection up. The deskway command answers MCP's own setup (initialize, the
//! tool list for the client) itself; a computer answers:
//!
//! - `tools/list`: the tools this computer has, by name, with the definition's version;
//! - `tools/call`: one call, through the gate (`gate`) to its tool (`crate::tools`);
//! - `ping`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, RwLock};

use serde::Serialize;
use serde_json::{json, Value};

use crate::display::DisplayInfo;
use crate::platform::{Desk, Features};
use crate::session::SessionEvent;
use crate::tools::{Ctx, Output, Session};

pub mod gate;
mod screen;
pub use screen::Screen;
use screen::Caller;

use gate::{Gate, ToolError};

/// What the AI side knows of this computer. The host keeps it (one copy, updated whenever its
/// status changes); the gate and the tools read it.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Facts {
    /// The host's id: its own device's.
    pub id: String,
    /// The computer's name, as its account sees it.
    pub name: String,
    pub os: String,
    /// Deskway's version on it.
    pub version: String,
    pub displays: Vec<DisplayInfo>,
    /// The input desktop: the person's, the sign-in or lock screen, or a secure prompt.
    pub desk: Option<Desk>,
    /// A person controlling this computer now (their device's name), beside the AI client.
    pub person: Option<String>,
    /// Whether AI clients may use administrator rights here, if the host supports it.
    pub admin: Option<bool>,
    /// Whether the workspace user is available, as the workspace says when read
    /// (`tools::Ctx::facts`).
    pub user_session: bool,
    /// The computer may be watched, not controlled (`deskway-host net --view-only`): no input.
    pub view_only: bool,
    /// How the host reaches the device these facts are of: native for its own.
    #[serde(skip)]
    pub access: &'static str,
}

pub type SharedFacts = Arc<RwLock<Facts>>;

const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const NO_METHOD: i64 = -32601;

fn reply(id: &Value, result: Value) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string()
}

fn error(id: &Value, code: i64, message: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }).to_string()
}

/// A tool's result as MCP carries it: its data as text (and structured), an image as an image;
/// a refusal as an error result, with its code and what to do next. Structured content must be
/// an object: a list (windows, app_list, proc_list) goes under `result`, as deskway's own tools'.
fn call_result(r: &Result<Output, ToolError>) -> Value {
    match r {
        Ok(Output::Data(v)) => {
            let structured = if v.is_object() { v.clone() } else { json!({ "result": v }) };
            json!({ "content": [{ "type": "text", "text": v.to_string() }], "structuredContent": structured, "isError": false })
        }
        Ok(Output::Image { jpeg, about }) => {
            use base64::Engine;
            let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
            json!({ "content": [{ "type": "image", "data": data, "mimeType": "image/jpeg" }, { "type": "text", "text": about.to_string() }], "structuredContent": about, "isError": false })
        }
        Err(e) => json!({ "content": [{ "type": "text", "text": format!("{}: {} Next: {}", e.code, e.message, e.next) }], "structuredContent": { "error": e.code, "message": e.message, "next": e.next }, "isError": true }),
    }
}

/// The answer to a call, if it fits one message (`wire::mcp::MAX_MESSAGE`); else what to ask
/// instead, so the AI client is not left waiting for an answer that cannot come.
fn fitting(id: &Value, result: &Result<Output, ToolError>) -> String {
    let text = reply(id, call_result(result));
    if text.len() <= wire::mcp::MAX_MESSAGE {
        return text;
    }
    let e = ToolError::new("too_large", format!("the answer is {} bytes; a message is at most {}", text.len(), wire::mcp::MAX_MESSAGE), "Ask for less at once: a smaller length, max_width or folder.");
    reply(id, call_result(&Err(e)))
}

/// One-line summary of a tool's result, for the audit log.
fn summary(tool: &str, o: &Output) -> String {
    match o {
        Output::Data(v) => gate::outline(tool, v),
        Output::Image { jpeg, about } => format!("{} bytes JPEG {about}", jpeg.len()),
    }
}

struct Mcp {
    features: Features,
    gate: Gate,
    session: Session,
    screen: Arc<Screen>,
    active: Arc<AtomicBool>,
    /// Told the device an AI client is about to act on.
    acting: Acting,
    out: Sender<SessionEvent>,
}

/// Told each time an AI client is about to act on a device's screen, by the device's id.
pub type Acting = Box<dyn Fn(&str) + Send + Sync>;

/// The callers known at each device's screen, by the device's id and the caller's.
type Callers = HashMap<(String, String), Arc<Caller>>;

impl Mcp {
    /// What this caller has seen of a device's screen. A device that came back has another
    /// screen, of which it has seen nothing. One AI may not use leaves nothing behind.
    fn caller(&self, callers: &mut Callers, device: &str, screen: &Arc<Screen>, id: &str) -> Arc<Caller> {
        let key = (device.to_string(), id.to_string());
        if let Some(known) = callers.get(&key).filter(|c| c.is_at(screen)) {
            return known.clone();
        }
        let caller = Arc::new(screen.caller(id));
        if self.gate.may_use(device) {
            callers.insert(key, caller.clone());
        }
        caller
    }

    /// One call through the gate to its tool, on the host's own device or (`tools`: what it has)
    /// a proxied one.
    fn call(&self, name: &str, args: &Value, session: &Session, caller: &Caller, tools: Option<&[&str]>) -> Result<Output, ToolError> {
        let ctx = Ctx { host: session, seen: &caller.shown };
        let facts = ctx.facts();
        let call = match tools {
            None => self.features.tool(name),
            Some(tools) => tools.contains(&name).then(|| crate::tools::function(name)).flatten(),
        };
        self.gate.check(name, args, &facts, |_| call.is_some()).and_then(|g| {
            let turn = || {
                if !self.active.load(Ordering::Acquire) {
                    return Err(ToolError::new("ended", "the AI session ended", "Reconnect and look at the screen again."));
                }
                self.gate.still(&g, args, &ctx.facts())?;
                (self.acting)(&facts.id);
                Ok(())
            };
            let ready = session.ready(name).and_then(|()| self.gate.still(&g, args, &ctx.facts()));
            let r = ready.and_then(|()| caller.call(g.tool(), &ctx, turn, || call.expect("the gate lets only offered tools through")(&g, args, &ctx)));
            self.gate.done(&g, &r.as_ref().map(|o| summary(name, o)).map_err(Clone::clone));
            r
        })
    }

    /// A call for a proxied device that cannot be used now, refused. The record names a device
    /// the host knows, or the host itself when it knows no such device.
    fn unreachable(&self, device: String, name: &str, args: &Value) -> ToolError {
        let known = self.session.devices.as_ref().and_then(|all| all.report().into_iter().find(|d| d.id == device));
        let (target, e) = match known {
            Some(d) => (gate::Where { device, access: d.access.as_str() }, ToolError::new("offline", format!("{} is not reachable from this computer now", d.name), "Call devices to see which are online.")),
            None => (gate::Where { device: self.gate.host(), access: "native" }, ToolError::new("not_found", format!("this computer provides no device {device}"), "Call devices for the devices there are.")),
        };
        self.gate.refused(&target, name, args, &e);
        e
    }

    /// Calls answer from their worker thread, while notifications need no answer.
    fn handle(self: &Arc<Self>, text: &str, callers: &mut Callers) -> Option<String> {
        let Ok(m) = serde_json::from_str::<Value>(text) else { return Some(error(&Value::Null, PARSE_ERROR, "not JSON")) };
        let id = m.get("id").cloned();
        let method = m["method"].as_str();
        let caller = m["caller"].as_str().filter(|id| wire::mcp::valid_caller(id));
        if method == Some(wire::mcp::CALLER_LEFT) && id.is_none() {
            if let Some(id) = caller {
                callers.retain(|(_, caller), _| caller != id);
            }
            return None;
        }
        let (Some(id), Some(method)) = (id, method) else {
            // A notification (no id) needs no answer; anything else is not a request.
            return m.get("id").map(|id| error(id, INVALID_REQUEST, "not a request"));
        };
        match method {
            "ping" => Some(reply(&id, json!({}))),
            "tools/list" => Some(reply(&id, json!({ "version": wire::tools::version(), "tools": self.features.tools().collect::<Vec<_>>() }))),
            "tools/call" => {
                let (name, args) = (m["params"]["name"].as_str().unwrap_or_default().to_string(), m["params"].get("arguments").cloned().unwrap_or(json!({})));
                let Some(caller) = caller else { return Some(error(&id, INVALID_REQUEST, "missing or invalid caller")) };
                // A call names a device this host proxies, or none for the host's own.
                let device = match m.get("device") {
                    None => None,
                    Some(Value::String(d)) if d.len() == 32 && d.bytes().all(|b| b.is_ascii_hexdigit()) => Some(d.clone()),
                    Some(_) => return Some(error(&id, INVALID_REQUEST, "invalid device")),
                };
                let mcp = self.clone();
                // Runs one call and gives its result, once its device and caller are known here.
                type Run = Box<dyn FnOnce(&Mcp, &str, &Value) -> Result<Output, ToolError> + Send>;
                let run: Run = match device {
                    None => {
                        let caller = self.caller(callers, &self.gate.host(), &self.screen, caller);
                        Box::new(move |mcp, name, args| mcp.call(name, args, &mcp.session, &caller, None))
                    }
                    Some(device) => match self.session.devices.as_ref().and_then(|all| all.open(&device)) {
                        Some(proxied) => {
                            let caller = self.caller(callers, &device, &proxied.screen, caller);
                            Box::new(move |mcp, name, args| mcp.call(name, args, &mcp.session.for_device(&proxied), &caller, Some(proxied.tools)))
                        }
                        None => Box::new(move |mcp, name, args| Err(mcp.unreachable(device, name, args))),
                    },
                };
                let spawned = std::thread::Builder::new().name("tool".into()).spawn(move || {
                    let result = run(&mcp, &name, &args);
                    let _ = mcp.out.send(SessionEvent::Mcp(fitting(&id, &result)));
                });
                spawned.err().map(|_| error(&m["id"], -32000, "could not start the call"))
            }
            _ => Some(error(&id, NO_METHOD, "no such method")),
        }
    }
}

pub struct Requests {
    tx: Sender<String>,
    active: Arc<AtomicBool>,
}

impl Requests {
    #[cfg(test)]
    pub fn unused() -> Self {
        Self { tx: channel().0, active: Arc::new(AtomicBool::new(true)) }
    }

    pub fn send(&self, text: String) {
        let _ = self.tx.send(text);
    }
}

impl Drop for Requests {
    fn drop(&mut self) {
        self.active.store(false, Ordering::Release);
    }
}

/// Serves requests independently of the session thread.
pub fn spawn(features: Features, gate: Gate, session: Session, screen: Arc<Screen>, acting: Acting, out: Sender<SessionEvent>) -> Requests {
    let (tx, rx) = channel::<String>();
    let active = Arc::new(AtomicBool::new(true));
    let mcp = Arc::new(Mcp { features, gate, session, screen, active: active.clone(), acting, out });
    std::thread::Builder::new()
        .name("mcp".into())
        .spawn(move || {
            let mut callers = Callers::new();
            for text in rx {
                if !mcp.active.load(Ordering::Acquire) { break; }
                if let Some(answer) = mcp.handle(&text, &mut callers) {
                    let _ = mcp.out.send(SessionEvent::Mcp(answer));
                }
            }
        })
        .expect("spawn mcp thread");
    Requests { tx, active }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audit::Audit;
    use crate::auth::ClientIdentity;
    use crate::workspace::{Op, WorkError, Workspace};
    use std::time::Duration;

    fn server(features: Features) -> (Requests, std::sync::mpsc::Receiver<SessionEvent>) {
        serving(features, |_| None)
    }

    /// A server with the workspace `workspace` makes of what AI clients may do there.
    fn serving(features: Features, workspace: impl FnOnce(gate::SharedAccess) -> Option<Arc<dyn Workspace>>) -> (Requests, std::sync::mpsc::Receiver<SessionEvent>) {
        let access = Arc::new(RwLock::new(gate::Access { host: "pc".into(), levels: [("pc".to_string(), wire::types::Level::Full)].into(), ..Default::default() }));
        let gate = Gate::new(Arc::new(Audit::new(None)), Arc::new(ClientIdentity { device: "c1".into(), name: "Claude".into() }), "s1".into(), access.clone());
        let facts = Facts { id: "pc".into(), name: "Desk".into(), os: "windows".into(), ..Facts::default() };
        let ctx = Session { facts: Arc::new(RwLock::new(facts)), workspace: workspace(access), ..Session::testing("s1") };
        let (out, rx) = channel();
        (spawn(features, gate, ctx, Arc::default(), Box::new(|_| {}), out), rx)
    }

    fn answer(rx: &std::sync::mpsc::Receiver<SessionEvent>) -> Value {
        match rx.recv_timeout(Duration::from_secs(10)).expect("an answer") {
            SessionEvent::Mcp(t) => serde_json::from_str(&t).unwrap(),
            _ => panic!("not an MCP answer"),
        }
    }

    /// MCP clients take structured content only as an object: a list is put under `result`.
    #[test]
    fn structured_content_is_always_an_object() {
        for (data, want) in [(json!({ "a": 1 }), json!({ "a": 1 })), (json!([{ "id": 1 }]), json!({ "result": [{ "id": 1 }] })), (json!("x"), json!({ "result": "x" }))] {
            let r = call_result(&Ok(Output::Data(data.clone())));
            assert_eq!((&r["structuredContent"], r["content"][0]["text"].as_str()), (&want, Some(data.to_string().as_str())));
        }
    }

    /// An answer that cannot fit one message is a too_large error, never none.
    #[test]
    fn an_answer_too_large_to_send_says_so() {
        for (n, error) in [(1000, None), (wire::mcp::MAX_MESSAGE, Some("too_large"))] {
            let a: Value = serde_json::from_str(&fitting(&json!(7), &Ok(Output::Data(json!("x".repeat(n)))))).unwrap();
            assert_eq!((a["id"].as_i64(), a["result"]["structuredContent"]["error"].as_str()), (Some(7), error), "{n} bytes");
        }
    }

    #[test]
    fn dispatch_checks_the_offered_tools_before_their_other_requirements() {
        for (features, error) in [
            (Features { work: true, ..Features::default() }, "no_user_session"),
            (Features::default(), "unsupported"),
        ] {
            let (tx, rx) = server(features);
            tx.send(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#.into());
            let list = answer(&rx);
            assert_eq!(list["result"]["tools"].as_array().unwrap().contains(&json!("run")), error == "no_user_session");
            tx.send(r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","caller":"00000000000000000000000000000001","params":{"name":"run","arguments":{"command":"test"}}}"#.into());
            assert_eq!(answer(&rx)["result"]["structuredContent"]["error"], error);
        }
    }

    /// A device can take minutes to start: what a person changed meanwhile counts.
    #[test]
    fn a_call_that_waited_for_its_device_asks_again_before_it_acts() {
        struct Starts(gate::SharedAccess);
        impl Workspace for Starts {
            fn ready(&self, _: &str) -> Result<(), WorkError> {
                self.0.write().unwrap().paused.insert("c1".into());
                Ok(())
            }
            fn call(&self, _: Op) -> crate::workspace::Answer { panic!("carried out for a paused client") }
        }
        let (tx, rx) = serving(Features { work: true, ..Features::default() }, |access| Some(Arc::new(Starts(access))));
        tx.send(r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","caller":"00000000000000000000000000000001","params":{"name":"run","arguments":{"command":"test"}}}"#.into());
        assert_eq!(answer(&rx)["result"]["structuredContent"]["error"], "paused");
    }

    #[test]
    fn requests_are_answered_and_calls_go_through_the_gate() {
        let (tx, rx) = server(Features::default());
        // (request, what the answer holds)
        let cases: [(&str, fn(&Value) -> bool); 7] = [
            (r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#, |a| a["result"] == json!({})),
            (r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#, |a| a["result"]["tools"].as_array().is_some_and(|t| t.contains(&json!("device_info")))),
            (r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","caller":"00000000000000000000000000000001","params":{"name":"device_info","arguments":{}}}"#, |a| a["result"]["structuredContent"]["name"] == "Desk" && a["result"]["isError"] == false),
            (r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","caller":"00000000000000000000000000000001","params":{"name":"nothing"}}"#, |a| a["result"]["isError"] == true && a["result"]["structuredContent"]["error"] == "not_found"),
            (r#"{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"device_info"}}"#, |a| a["error"]["code"] == INVALID_REQUEST),
            (r#"{"jsonrpc":"2.0","id":5,"method":"resources/list"}"#, |a| a["error"]["code"] == NO_METHOD),
            (r#"not json"#, |a| a["error"]["code"] == PARSE_ERROR),
        ];
        for (req, ok) in cases {
            tx.send(req.into());
            let a = answer(&rx);
            assert!(ok(&a), "{req} -> {a}");
        }
        // A notification gets no answer.
        tx.send(r#"{"jsonrpc":"2.0","method":"notifications/cancelled"}"#.into());
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    }
}
