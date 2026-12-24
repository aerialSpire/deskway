//! Tools carried out in the signed-in user's desktop workspace.

use std::collections::HashMap;
use std::time::Duration;

use serde_json::Value;

use crate::mcp::gate::{Granted, ToolError};
use crate::workspace::DesktopOp;
use super::{Ctx, Mark, Output};

pub fn work(g: &Granted, args: &Value, ctx: &Ctx) -> Result<Output, ToolError> {
    let user = ctx.user_workspace()?;
    let op: DesktopOp = super::work::request(&g.tool().name, args.clone())?;
    if let DesktopOp::UiAct { element, .. } = &op {
        show(ctx, element);
        // What a device does for it is this session's, and ends when the session may no longer act.
        if let Some(platform) = &ctx.platform {
            platform.release_all(&ctx.session);
        }
    }
    let reads = matches!(op, DesktopOp::UiTree { .. });
    let answer = user.desktop(op).map_err(super::work::failed)?;
    if reads {
        let mut elements = HashMap::new();
        remember(&answer["root"], &mut elements);
        ctx.seen.lock().unwrap().elements = elements;
    }
    Ok(Output::Data(answer))
}

/// Shows whoever watches which element is acted on, where the latest tree had it.
fn show(ctx: &Ctx, element: &str) {
    let (at, pictured) = {
        let seen = ctx.seen.lock().unwrap();
        (seen.elements.get(element).copied(), seen.shot.as_ref().map(|shot| shot.display.clone()))
    };
    let Some([x, y, w, h]) = at else { return };
    let (cx, cy) = (x + w / 2, y + h / 2);
    // A phone's display as last pictured is the way it is turned now.
    let displays: Vec<_> = pictured.into_iter().chain(ctx.facts().displays).collect();
    let Some(on) = displays.iter().find(|d| (d.x..d.x + d.w).contains(&cx) && (d.y..d.y + d.h).contains(&cy)) else { return };
    let part = |at: i32, whole: i32| f64::from(at) / f64::from(whole);
    ctx.mark(&on.id, Mark::Area(wire::types::Area { x: part(x - on.x, on.w), y: part(y - on.y, on.h), w: part(w, on.w), h: part(h, on.h) }), Duration::ZERO);
}

fn remember(node: &Value, elements: &mut HashMap<String, [i32; 4]>) {
    if let Some(id) = node["id"].as_str() {
        elements.insert(id.into(), ["x", "y", "w", "h"].map(|k| node[k].as_i64().unwrap_or_default() as i32));
    }
    for child in node["children"].as_array().into_iter().flatten() {
        remember(child, elements);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex, RwLock};

    use serde_json::json;
    use wire::{control::Control, types::Area};

    use super::*;
    use crate::tools::{Seen, Session};

    struct Window;
    impl crate::workspace::Workspace for Window {
        fn call(&self, _: crate::workspace::Op) -> crate::workspace::Answer { unreachable!() }
        fn desktop(&self, op: DesktopOp) -> crate::workspace::Answer {
            Ok(match op {
                DesktopOp::UiTree { .. } => json!({ "root": { "id": "w", "x": 200, "y": 0, "w": 200, "h": 100, "children": [
                    { "id": "ok", "x": 300, "y": 50, "w": 50, "h": 10 }] } }),
                _ => json!({}),
            })
        }
    }

    #[test]
    fn whoever_watches_is_shown_the_element_acted_on_where_the_last_tree_had_it() {
        let display = |id: &str, x| crate::display::DisplayInfo { id: id.into(), x, y: 0, w: 200, h: 100, primary: x == 0 };
        let facts = crate::mcp::Facts { id: "pc".into(), displays: vec![display("left", 0), display("right", 200)], ..Default::default() };
        let shown = Arc::new(Mutex::new(Vec::new()));
        let marks = shown.clone();
        let host = Session {
            facts: Arc::new(RwLock::new(facts)), workspace: Some(Arc::new(Window)),
            marks: Some(Arc::new(move |device: &str, mark| marks.lock().unwrap().push((device.to_string(), mark)))),
            ..Session::testing("s1")
        };
        let seen = Mutex::new(Seen::default());
        let ctx = Ctx { host: &host, seen: &seen };
        let act = || work(&Granted::for_test("ui_act"), &json!({ "window": 1, "element": "ok", "action": "invoke" }), &ctx).is_ok();
        assert!(act() && shown.lock().unwrap().is_empty(), "an element it was not shown is acted on, but has no place");
        assert!(work(&Granted::for_test("ui_tree"), &json!({ "window": 1 }), &ctx).is_ok() && act());
        let area = Some(Area { x: 0.5, y: 0.5, w: 0.25, h: 0.1 });
        assert_eq!(*shown.lock().unwrap(), [("pc".to_string(), Control::AiAct { display: "right".into(), points: None, area, ms: 0 })]);
    }
}
