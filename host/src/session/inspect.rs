//! A person's browser asking about one device beside its picture (`wire::inspect`): its windows,
//! apps, elements, log and notifications. The requests and answers are the workspace's own, which
//! AI tools use too. Looking needs what the session needs; acting also needs the device's desk,
//! as every other input does.

use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::Instant;

use serde_json::{json, Value};
use wire::inspect::{Reply, Request, MAX_BYTES};

use super::asked::{Asked, Next, WorkerSlot};
use super::{Cx, SessionEvent};
use crate::workspace::{unsupported, Answer, Code, DesktopOp, MobileOp, NotificationAction, WorkError, Workspace};

pub(super) struct Inspect {
    pub asked: Asked<Request>,
    workspace: Arc<dyn Workspace>,
    view_only: bool,
    own: Sender<SessionEvent>,
}

/// A request a browser may make.
enum Op {
    Desktop(DesktopOp),
    Mobile(MobileOp),
}

impl Op {
    /// The request, and whether it acts on the device.
    fn parse(op: Value) -> Result<(Op, bool), WorkError> {
        if let Ok(op) = serde_json::from_value(op.clone()) {
            let acts = match op {
                DesktopOp::Windows | DesktopOp::AppList | DesktopOp::UiTree { .. } => false,
                DesktopOp::AppOpen { .. } | DesktopOp::AppQuit { .. } | DesktopOp::UiAct { .. } => true,
                // The clipboard and windows have ways of their own.
                DesktopOp::ClipboardGet | DesktopOp::ClipboardSet { .. } | DesktopOp::WindowAct { .. } => return Err(unsupported()),
            };
            return Ok((Op::Desktop(op), acts));
        }
        let op = serde_json::from_value(op).map_err(|_| unsupported())?;
        let acts = match op {
            MobileOp::Logs { .. } | MobileOp::Notifications { action: NotificationAction::List, .. } => false,
            MobileOp::AppUninstall { .. } | MobileOp::Notifications { .. } => true,
            // It takes a file of the host, which the session may not have.
            MobileOp::AppInstall { .. } => return Err(unsupported()),
        };
        Ok((Op::Mobile(op), acts))
    }
}

impl Inspect {
    pub fn new(workspace: Arc<dyn Workspace>, view_only: bool, own: Sender<SessionEvent>) -> Self {
        Self { asked: Asked::new(MAX_BYTES), workspace, view_only, own }
    }

    /// `holds`: the session holds the device's desk now.
    pub fn poll(&mut self, cx: &mut Cx, holds: bool) -> Option<Instant> {
        let (id, Request::Ask { r, op }, slot) = match self.asked.poll(cx, WorkerSlot::for_inspecting) {
            Next::Wait(until) => return until,
            Next::Run(id, request, slot) => (id, request, slot),
        };
        let (workspace, may_act, own) = (self.workspace.clone(), holds && !self.view_only, self.own.clone());
        let spawned = std::thread::Builder::new().name("inspect".into()).spawn(move || {
            let parts = parts(r, carry_out(&*workspace, op, may_act));
            drop(slot);
            let _ = own.send(SessionEvent::Answered { channel: id, parts });
        });
        if spawned.is_err() {
            self.asked.answered(id, parts(r, Err(WorkError::new(Code::Failed, "the request could not be started", "Try again."))));
            return Some(Instant::now());
        }
        None
    }
}

fn carry_out(workspace: &dyn Workspace, op: Value, may_act: bool) -> Answer {
    // Requests are named as the AI tools they are of.
    let name = op["op"].as_str().unwrap_or_default().to_string();
    let (op, acts) = Op::parse(op)?;
    if acts && !may_act {
        return Err(WorkError::new(Code::Denied, "this browser does not control the device", "Open its screen to control it."));
    }
    workspace.ready(&name)?;
    match op {
        Op::Desktop(op) => workspace.desktop(op),
        Op::Mobile(op) => workspace.mobile(op),
    }
}

/// An answer in messages the channel takes.
fn parts(r: u32, answer: Answer) -> Vec<Vec<u8>> {
    let text = match answer {
        Ok(result) => json!({ "result": result }),
        Err(e) => json!({ "error": { "code": e.code.as_str(), "message": e.message, "next": e.next } }),
    }.to_string();
    let mut parts = Vec::new();
    let mut rest = text.as_str();
    while !rest.is_empty() {
        let (part, after) = rest.split_at(rest.floor_char_boundary(PART));
        parts.push(serde_json::to_vec(&Reply::Answer { r, part: part.into(), more: !after.is_empty() }).expect("an answer serializes"));
        rest = after;
    }
    parts
}

/// Text in one message: JSON text in JSON is at most twice as long, but for control characters,
/// which JSON text has none of.
const PART: usize = MAX_BYTES / 2 - 64;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::devices::testing::Calls;

    #[test]
    fn looking_is_open_and_acting_needs_the_desk() {
        let phone = Calls::default();
        for (op, looks) in [
            (json!({ "op": "app_list" }), Some(true)),
            (json!({ "op": "windows" }), Some(true)),
            (json!({ "op": "ui_tree", "window": 1 }), Some(true)),
            (json!({ "op": "logs", "lines": 20 }), Some(true)),
            (json!({ "op": "notifications", "action": "list" }), Some(true)),
            (json!({ "op": "notifications", "action": "reply", "key": "k", "text": "x" }), Some(false)),
            (json!({ "op": "notifications", "action": "dismiss", "key": "k" }), Some(false)),
            (json!({ "op": "app_open", "name": "x" }), Some(false)),
            (json!({ "op": "app_quit", "name": "x" }), Some(false)),
            (json!({ "op": "app_uninstall", "app": "x" }), Some(false)),
            (json!({ "op": "ui_act", "window": 1, "element": "e", "action": "invoke" }), Some(false)),
            (json!({ "op": "app_install", "path": "/x.apk" }), None),
            (json!({ "op": "clipboard_get" }), None),
            (json!({ "op": "run", "command": "x" }), None),
            (json!("x"), None),
        ] {
            for may_act in [false, true] {
                let denied = carry_out(&phone, op.clone(), may_act).err().map(|e| e.code);
                // The workspace of the test answers every request it is given.
                let want = match looks {
                    None => Some(unsupported().code),
                    Some(looks) => (!looks && !may_act).then_some(Code::Denied),
                };
                assert_eq!(denied, want, "{op} {may_act}");
            }
        }
    }

    #[test]
    fn a_long_answer_goes_in_parts_that_fit() {
        let long = json!({ "lines": ["\"\\\u{1}\u{526a}".repeat(20_000)] });
        let sent = parts(7, Ok(long.clone()));
        assert!(sent.len() > 2 && sent.iter().all(|m| m.len() <= MAX_BYTES), "{:?}", sent.iter().map(Vec::len).collect::<Vec<_>>());
        let mut text = String::new();
        for (i, message) in sent.iter().enumerate() {
            let Reply::Answer { r, part, more } = serde_json::from_slice(message).unwrap();
            assert_eq!((r, more), (7, i + 1 < sent.len()));
            text.push_str(&part);
        }
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap()["result"], long);
    }
}
