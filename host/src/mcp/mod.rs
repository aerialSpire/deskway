//! The MCP side of an AI session (docs/architecture.md, "MCP and tools"): JSON-RPC 2.0
//! requests from the AI client's deskway command, answered off the session thread so a slow tool
//! never holds the connection up. The deskway command answers MCP's own setup (initialize, the
//! tool list for the client) itself; a computer answers:
//!
//! - `tools/list`: the tools this computer has, by name, with the definition's version;
//! - `tools/call`: one call, through the gate (`gate`) to its tool (`crate::tools`);
//! - `ping`.

use std::collections::{BTreeMap, HashMap};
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
    /// What AI clients may do on each device of this host now (its own and proxied ones): the
    /// gate checks every call against it, so a switch turned down holds for sessions already
    /// open (docs/devices.md, Access).
    #[serde(skip)]
    pub levels: BTreeMap<String, wire::types::Level>,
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

/// One-line summary of a result, for the audit log.
fn summary(o: &Output) -> String {
    match o {
        Output::Data(v) => v.to_string(),
        Output::Image { jpeg, about } => format!("{} bytes JPEG {about}", jpeg.len()),
    }
}

struct Mcp {
    features: Features,
    gate: Gate,
    session: Session,
    screen: Arc<Screen>,
    active: Arc<AtomicBool>,
    out: Sender<SessionEvent>,
}

impl Mcp {
    /// One call through the gate to its tool, on the host's own device or (`tools`: what it has)
    /// a proxied one.
    fn call(&self, name: &str, args: &Value, session: &Session, screen: &Screen, caller: &Caller, tools: Option<&[&str]>) -> Result<Output, ToolError> {
        let ctx = Ctx { host: session, shot: &caller.shot };
        let facts = ctx.facts();
        let call = match tools {
            None => self.features.tool(name),
            Some(tools) => tools.contains(&name).then(|| crate::tools::function(name)).flatten(),
        };
        self.gate.check(name, args, &facts, &facts.id, |_| call.is_some()).and_then(|g| {
            let r = screen.call(name, &ctx, caller, &self.active, || {
                call.expect("the gate lets only offered tools through")(&g, args, &ctx)
            });
            self.gate.done(&g, &r.as_ref().map(summary).map_err(Clone::clone));
            r
        })
    }

    /// Calls answer from their worker thread, while notifications need no answer.
    fn handle(self: &Arc<Self>, text: &str, callers: &mut HashMap<String, Arc<Caller>>) -> Option<String> {
        let Ok(m) = serde_json::from_str::<Value>(text) else { return Some(error(&Value::Null, PARSE_ERROR, "not JSON")) };
        let id = m.get("id").cloned();
        let method = m["method"].as_str();
        let caller = m["caller"].as_str().filter(|id| wire::mcp::valid_caller(id));
        if method == Some(wire::mcp::CALLER_LEFT) && id.is_none() {
            if let Some(id) = caller {
                callers.remove(id);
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
                let key = format!("{}/{caller}", device.as_deref().unwrap_or_default());
                let mcp = self.clone();
                let target = device.map(|d| (self.session.devices.as_ref().and_then(|all| all.open(&d)), d));
                let caller = match &target {
                    Some((Some(proxied), _)) => callers.entry(key).or_insert_with(|| Arc::new(proxied.screen.caller(caller))).clone(),
                    _ => callers.entry(key).or_insert_with(|| Arc::new(self.screen.caller(caller))).clone(),
                };
                let spawned = std::thread::Builder::new().name("tool".into()).spawn(move || {
                    let result = match target {
                        None => mcp.call(&name, &args, &mcp.session, &mcp.screen, &caller, None),
                        Some((Some(proxied), _)) => mcp.call(&name, &args, &mcp.session.for_device(&proxied), &proxied.screen, &caller, Some(proxied.tools)),
                        Some((None, d)) => {
                            let gone = ToolError::new("offline", format!("device {d} is not reachable from this computer now"), "Call devices to see which are online.");
                            mcp.gate.refused(&gate::Where { device: d, access: "" }, &name, &args, &gone);
                            Err(gone)
                        }
                    };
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
pub fn spawn(features: Features, gate: Gate, session: Session, screen: Arc<Screen>, out: Sender<SessionEvent>) -> Requests {
    let (tx, rx) = channel::<String>();
    let active = Arc::new(AtomicBool::new(true));
    let mcp = Arc::new(Mcp { features, gate, session, screen, active: active.clone(), out });
    std::thread::Builder::new()
        .name("mcp".into())
        .spawn(move || {
            let mut callers = HashMap::new();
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
    use std::time::Duration;

    fn server(features: Features) -> (Requests, std::sync::mpsc::Receiver<SessionEvent>) {
        let client = Arc::new(ClientIdentity { device: "c1".into(), name: "Claude".into() });
        let gate = Gate { audit: Arc::new(Audit::new(None)), client: client.clone(), session: "s1".into() };
        let facts = Facts {
            id: "pc".into(), name: "Desk".into(), os: "windows".into(),
            levels: [("pc".to_string(), wire::types::Level::Full)].into(), ..Facts::default()
        };
        let ctx = Session { facts: Arc::new(RwLock::new(facts)), platform: None, client, session: "s1".into(), replies: Arc::default(), workspace: None, tunnels: Default::default(), admin: None, audit: Arc::new(Audit::new(None)), terminals: None, devices: None };
        let (out, rx) = channel();
        (spawn(features, gate, ctx, Arc::default(), out), rx)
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
