//! Serializes AI actions and tracks which of them each caller has seen.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use crate::auth::ClientIdentity;
use crate::tools::{Ctx, Output, Shot};
use super::gate::ToolError;
use wire::tools::ToolSpec;

#[derive(Default)]
pub struct Screen {
    clock: AtomicU64,
    actions: Mutex<Actions>,
}

#[derive(Default)]
struct Actions {
    last: Option<Action>,
    previous: Option<Action>,
}

struct Action {
    number: u64,
    session: String,
    caller: String,
    client: Arc<ClientIdentity>,
}

/// One caller at one device's screen.
pub(super) struct Caller {
    id: String,
    screen: Arc<Screen>,
    /// When it last looked at the screen in any way, and when at a picture, which positions are pixels of.
    seen: AtomicU64,
    pictured: AtomicU64,
    pub shot: Mutex<Option<Shot>>,
}

impl Action {
    fn is_by(&self, ctx: &Ctx, caller: &Caller) -> bool {
        self.session == ctx.session && self.caller == caller.id
    }
}

impl Screen {
    fn moment(&self) -> u64 {
        self.clock.load(Ordering::Acquire)
    }

    pub(super) fn caller(self: &Arc<Self>, id: &str) -> Caller {
        Caller { id: id.into(), screen: self.clone(), seen: AtomicU64::new(self.moment()), pictured: AtomicU64::new(self.moment()), shot: Mutex::default() }
    }
}

impl Caller {
    pub(super) fn is_at(&self, screen: &Arc<Screen>) -> bool {
        Arc::ptr_eq(&self.screen, screen)
    }

    /// Runs a tool for this caller. One that acts waits until the actions before it are done;
    /// `turn` is asked then whether it still may.
    pub(super) fn call(
        &self, tool: &ToolSpec, ctx: &Ctx,
        turn: impl FnOnce() -> Result<(), ToolError>, run: impl FnOnce() -> Result<Output, ToolError>,
    ) -> Result<Output, ToolError> {
        let name = tool.name.as_str();
        let pointer = matches!(name, "click" | "move" | "drag" | "scroll" | "gesture");
        let input = pointer || matches!(name, "key" | "type");
        let targeted = matches!(name, "window_act" | "ui_act" | "app_open" | "app_quit");
        if !input && !targeted {
            let before = self.screen.moment();
            let result = run();
            if result.is_ok() && matches!(name, "screenshot" | "windows" | "ui_tree") {
                self.seen.fetch_max(before, Ordering::Release);
                if name == "screenshot" { self.pictured.fetch_max(before, Ordering::Release); }
            }
            return result;
        }

        let mut actions = self.screen.actions.lock().unwrap_or_else(|e| e.into_inner());
        turn()?;
        if input {
            let looked = if pointer { &self.pictured } else { &self.seen };
            let seen = looked.load(Ordering::Acquire);
            let other = actions.last.iter().chain(&actions.previous).find(|a| !a.is_by(ctx, self));
            if let Some(other) = other.filter(|a| a.number > seen) {
                let name = if other.client.device == ctx.client.device {
                    format!("another window of {}", other.client.name)
                } else {
                    other.client.name.clone()
                };
                return Err(ToolError::new("screen_changed", format!("{name} changed the screen"), "Take a new screenshot and decide again."));
            }
        }

        let result = run();
        // A targeted operation may have changed the desktop before reporting an error.
        // Invalid pointer or keyboard arguments are checked before sending anything.
        if targeted || !matches!(&result, Err(e) if e.code == "invalid_args") {
            if actions.last.as_ref().is_some_and(|a| !a.is_by(ctx, self)) {
                actions.previous = actions.last.take();
            }
            let number = self.screen.clock.fetch_add(1, Ordering::AcqRel) + 1;
            actions.last = Some(Action { number, session: ctx.session.clone(), caller: self.id.clone(), client: ctx.client.clone() });
        }
        result
    }
}

#[cfg(all(test, desktop_host))]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Sender};
    use std::time::Duration;

    use serde_json::{json, Value};

    use crate::mcp::{Facts, gate::Granted};
    use wire::tools::get;
    use crate::platform::{Bytes, Call, Forward, PlatformEvent, Replies, DESKTOP};
    use crate::tools::Session;

    #[derive(Default)]
    struct Desktop {
        calls: Mutex<Vec<Call>>,
        replies: Arc<Replies>,
        pending_input: Mutex<Option<Sender<String>>>,
    }

    impl Forward for Desktop {
        fn forward(&self, call: Call) {
            match &call {
                Call::Snapshot { id, display, .. } => {
                    self.replies.answer(PlatformEvent::Snapshot {
                        id: id.clone(), display: display.clone().unwrap(), jpeg: Bytes::default(), w: 200, h: 100,
                    });
                }
                Call::InputDone { id, .. } => {
                    if let Some(notify) = self.pending_input.lock().unwrap().take() {
                        notify.send(id.clone()).unwrap();
                    } else {
                        self.replies.answer(PlatformEvent::InputDone { id: id.clone() });
                    }
                }
                _ => self.calls.lock().unwrap().push(call),
            }
        }
    }

    fn session(desktop: &Arc<Desktop>, name: &str) -> Session {
        let displays = [("left", 0), ("right", 200)].into_iter().map(|(id, x)| crate::display::DisplayInfo {
            id: id.into(), x, y: 0, w: 200, h: 100, primary: x == 0,
        }).collect();
        Session {
            facts: Arc::new(std::sync::RwLock::new(Facts { displays, ..Facts::default() })),
            platform: Some(desktop.clone()), client: Arc::new(ClientIdentity { device: name.into(), name: name.into() }),
            session: name.into(), replies: desktop.replies.clone(), workspace: None, tunnels: Default::default(),
            admin: None, audit: Arc::new(crate::audit::Audit::new(None)), terminals: None, devices: None,
        }
    }

    fn call(ctx: &Ctx, caller: &Caller, name: &str, run: impl FnOnce() -> Result<Output, ToolError>) -> Result<Output, ToolError> {
        caller.call(&get(name).unwrap().spec, ctx, || Ok(()), run)
    }

    fn run(ctx: &Ctx, caller: &Caller, name: &str, args: Value) -> Result<Output, ToolError> {
        let features = crate::platform::Features { desktop: Some(DESKTOP), ..Default::default() };
        let tool = features.tool(name).unwrap();
        call(ctx, caller, name, || tool(&Granted::for_test(name), &args, ctx))
    }

    #[test]
    fn callers_keep_their_own_display_and_must_look_after_someone_else_acts() {
        let desktop = Arc::new(Desktop::default());
        let screen = Arc::new(Screen::default());
        let claude = session(&desktop, "Claude");
        let cursor = session(&desktop, "Cursor");
        let a = screen.caller("a");
        let b = screen.caller("b");
        let c = screen.caller("a");
        let actors = [(&a, &claude), (&b, &claude), (&c, &cursor)];
        for (i, name, args, error) in [
            (0, "screenshot", json!({"display":"left"}), None),
            (1, "screenshot", json!({"display":"right"}), None),
            (0, "click", json!({"x":20, "y":30}), None),
            (0, "key", json!({"keys":"Escape"}), None),
            (1, "click", json!({"x":20, "y":30}), Some("another window of Claude")),
            (2, "key", json!({"keys":"Escape"}), Some("Claude")),
            (1, "windows", json!({}), None),
            (1, "click", json!({"x":20, "y":30}), Some("another window of Claude")),
            (1, "screenshot", json!({"display":"right"}), None),
            (1, "click", json!({"x":20, "y":30}), None),
            (0, "click", json!({"x":20, "y":30}), Some("another window of Claude")),
            (2, "ui_tree", json!({}), None),
            (2, "key", json!({"keys":"Escape"}), None),
            (0, "key", json!({"keys":"Escape"}), Some("Cursor")),
        ] {
            let (caller, host) = actors[i];
            let ctx = Ctx { host, shot: &caller.shot };
            let before = desktop.calls.lock().unwrap().len();
            let result = if ["windows", "ui_tree"].contains(&name) {
                call(&ctx, caller, name, || Ok(Output::Data(json!([]))))
            } else {
                run(&ctx, caller, name, args)
            };
            if let Some(actor) = error {
                let Err(e) = result else { panic!("{i} {name} should be refused") };
                assert_eq!(e.code, "screen_changed");
                assert_eq!(e.message, format!("{actor} changed the screen"));
                assert_eq!(desktop.calls.lock().unwrap().len(), before, "a refusal sends no input");
            } else {
                assert!(result.is_ok(), "{i} {name}");
            }
        }
        let displays: Vec<_> = desktop.calls.lock().unwrap().iter().filter_map(|c| match c {
            Call::PointerDisplay { display, .. } => Some(display.id.clone()),
            _ => None,
        }).collect();
        assert_eq!(displays, ["left", "right"]);
    }

    #[test]
    fn a_look_that_starts_before_an_action_is_stale_and_targeted_tools_still_work() {
        let desktop = Arc::new(Desktop::default());
        let screen = Arc::new(Screen::default());
        let host = session(&desktop, "Claude");
        let a = screen.caller("a");
        let b = screen.caller("b");
        let (ca, cb) = (Ctx { host: &host, shot: &a.shot }, Ctx { host: &host, shot: &b.shot });
        assert!(call(&ca, &a, "screenshot", || {
            run(&cb, &b, "key", json!({"keys":"Escape"}))
        }).is_ok());
        for action in ["window_act", "ui_act", "app_open", "app_quit"] {
            assert!(call(&ca, &a, action, || Ok(Output::Data(json!({})))).is_ok());
        }
        for (caller, ctx) in [(&a, &ca), (&b, &cb)] {
            let Err(e) = run(ctx, caller, "key", json!({"keys":"Escape"})) else { panic!("stale") };
            assert_eq!(e.code, "screen_changed");
        }
        assert!(call(&ca, &a, "windows", || Ok(Output::Data(json!([])))).is_ok());
        for _ in 0..2 {
            assert!(run(&ca, &a, "key", json!({"keys":"Escape"})).is_ok());
        }
    }

    /// A call that waited its turn is asked again before it acts; looking needs no turn.
    #[test]
    fn a_call_that_lost_its_leave_while_waiting_does_not_act() {
        let desktop = Arc::new(Desktop::default());
        let screen = Arc::new(Screen::default());
        let host = session(&desktop, "Claude");
        let a = screen.caller("a");
        let ctx = Ctx { host: &host, shot: &a.shot };
        let refused = || Err(ToolError::new("not_allowed", "", ""));
        for (name, acts) in [("key", true), ("app_open", true), ("screenshot", false), ("ui_tree", false)] {
            let mut ran = false;
            let result = a.call(&get(name).unwrap().spec, &ctx, refused, || { ran = true; Ok(Output::Data(json!({}))) });
            assert_eq!((result.is_err(), ran), (acts, !acts), "{name}");
        }
        assert_eq!(screen.moment(), 0, "nothing acted");
    }

    #[test]
    fn input_keeps_the_lock_until_the_platform_confirms_it() {
        let desktop = Arc::new(Desktop::default());
        let screen = Arc::new(Screen::default());
        let host = session(&desktop, "Claude");
        let a = screen.caller("a");
        let ctx = Ctx { host: &host, shot: &a.shot };
        let (done, pending) = channel();
        *desktop.pending_input.lock().unwrap() = Some(done);
        std::thread::scope(|threads| {
            let first = threads.spawn(|| run(&ctx, &a, "key", json!({"keys":"ctrl+a"})));
            let id = pending.recv_timeout(Duration::from_secs(2)).unwrap();
            assert!(screen.actions.try_lock().is_err());
            let next = threads.spawn(|| run(&ctx, &a, "key", json!({"keys":"ctrl+b"})));
            desktop.replies.answer(PlatformEvent::InputDone { id });
            assert!(first.join().unwrap().is_ok());
            assert!(next.join().unwrap().is_ok());
        });
        let keys: Vec<_> = desktop.calls.lock().unwrap().iter().filter_map(|c| match c {
            Call::Key { code, down, .. } => Some((code.clone(), *down)),
            _ => None,
        }).collect();
        assert_eq!(keys.iter().map(|(code, down)| (code.as_str(), *down)).collect::<Vec<_>>(), [
            ("ControlLeft", true), ("KeyA", true), ("KeyA", false), ("ControlLeft", false),
            ("ControlLeft", true), ("KeyB", true), ("KeyB", false), ("ControlLeft", false),
        ]);
    }
}
