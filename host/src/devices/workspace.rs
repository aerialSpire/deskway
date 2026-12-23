//! What the workspaces of phones share (over ADB, over WebDriverAgent, and the Android app's own): a phone's one
//! window, its element tree and log in the shapes a computer's have, and the requests a phone
//! refuses.

use serde_json::json;

use crate::workspace::apps::Window;
use crate::workspace::elements::{check_value, failed, Budget, Node, UiError};
use crate::workspace::{Answer, UiAction, WorkError};

/// A phone has one window as far as AI tools go: the app in front.
pub const WINDOW: u64 = 1;

/// The answer of `windows`: `app` in front, over the whole screen.
pub fn windows(app: String, title: String, pid: u32, (w, h): (i32, i32)) -> Answer {
    Ok(json!([Window { id: WINDOW, title, app, pid, x: 0, y: 0, w, h, minimized: false, maximized: true, focused: true }]))
}

/// An element as a phone lists it: the one before it with a smaller `depth` holds it.
pub struct Element {
    pub depth: u32,
    /// It only holds others and says nothing: apps nest a dozen of these, so the tree leaves
    /// them out and what they hold moves up.
    pub wrapper: bool,
    pub node: Node,
}

impl Element {
    /// A view of an Android app; `acts` when it takes a tap, text or scrolling.
    pub fn android(depth: u32, class: &str, acts: bool, node: Node) -> Element {
        let role = class.rsplit('.').next().unwrap_or(class);
        let holds = role.ends_with("Layout") || matches!(role, "View" | "ViewGroup");
        Element { depth, wrapper: holds && !acts && !node.focused && node.name.is_empty(), node: Node { role: role.into(), ..node } }
    }
}

/// The answer of `ui_tree`: `elements`, listed depth first, under one root.
pub fn ui_tree(depth: u32, max_nodes: usize, elements: impl Iterator<Item = Element>) -> Answer {
    let mut budget = Budget::new(depth.clamp(1, 30), max_nodes.clamp(10, 2000));
    let root = Node { id: "root".into(), role: "screen".into(), children: nest(elements, &mut budget), ..Node::default() };
    Ok(json!({ "window": WINDOW, "root": root, "truncated": budget.truncated }))
}

/// The elements within the budget, each in the one that holds it; what one past it holds is left
/// out with it. Not recursive: apps decide how deep their elements nest.
fn nest(elements: impl Iterator<Item = Element>, budget: &mut Budget) -> Vec<Node> {
    let mut roots = Vec::new();
    // Each of these holds the next one.
    let mut open: Vec<(u32, Node)> = Vec::new();
    let mut left_out = None;
    let mut close = |open: &mut Vec<(u32, Node)>, depth: u32| {
        while let Some((_, node)) = open.pop_if(|(d, _)| *d >= depth) {
            open.last_mut().map_or(&mut roots, |(_, holder)| &mut holder.children).push(node);
        }
    };
    for Element { depth, wrapper, node } in elements {
        if left_out.is_some_and(|d| depth > d) {
            continue;
        }
        left_out = None;
        close(&mut open, depth);
        if wrapper {
            continue;
        }
        if open.len() >= budget.depth as usize || !budget.take() {
            budget.truncated = true;
            left_out = Some(depth);
            continue;
        }
        open.push((depth, node));
    }
    close(&mut open, 0);
    roots
}

/// Why `ui_act` did not act on `element`.
pub fn ui_failed(element: &str, e: UiError) -> WorkError {
    failed(WINDOW, element, e)
}

/// Whether a phone takes this action, which is a tap on the element, and for `set_value` text
/// typed over what it holds.
pub fn check_action(element: &str, action: UiAction, value: Option<&str>) -> Result<(), WorkError> {
    match action {
        UiAction::Expand | UiAction::Collapse => Err(ui_failed(element, UiError::Unsupported)),
        _ => check_value(action, value),
    }
}

/// What `device_info` says of a phone beyond a computer's facts: the system's version, the battery
/// (percent, plugged in) and the storage (total and free bytes). What it does not have or did not
/// answer is left out.
pub fn facts(version: Option<String>, battery: Option<(u8, bool)>, storage: Option<(u64, u64)>) -> serde_json::Map<String, serde_json::Value> {
    let facts = [
        ("system_version", version.map(|v| json!(v))),
        ("battery", battery.map(|(percent, plugged)| json!({ "percent": percent, "plugged_in": plugged }))),
        ("storage", storage.map(|(total, free)| json!({ "total_bytes": total, "free_bytes": free }))),
    ];
    facts.into_iter().filter_map(|(name, value)| Some((name.to_string(), value?))).collect()
}

/// The answer of `logs`: the lines that contain `filter`, in any case.
pub fn logs<'a>(lines: impl Iterator<Item = &'a str>, filter: Option<String>) -> Answer {
    let filter = filter.map(|f| f.to_lowercase());
    let kept: Vec<&str> = lines.filter(|l| filter.as_ref().is_none_or(|f| l.to_lowercase().contains(f))).collect();
    Ok(json!({ "lines": kept }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::Code;

    /// `depth:name` of each element, `depth:` for a wrapper -> the tree as `name(children)`.
    #[test]
    fn elements_nest_without_the_wrappers_and_within_the_budget() {
        fn said(nodes: &[Node]) -> String {
            nodes.iter().map(|n| if n.children.is_empty() { n.name.clone() } else { format!("{}({})", n.name, said(&n.children)) }).collect::<Vec<_>>().join(" ")
        }
        for (list, depth, most, want, truncated) in [
            ("0:a 1:b 2:c 1:d 0:e", 9, 99, "a(b(c) d) e", false),
            ("0:a 1: 2: 3:b 3:c 2:d 1:e", 2, 99, "a(b c d e)", false),
            ("0:a 1:b 1: 2:c", 9, 99, "a(b c)", false),
            ("0: 1:a 1:b", 1, 99, "a b", false),
            ("0:a 1:b 2:c 3:d 1:e", 2, 99, "a(b e)", true),
            ("0:a 1:b 2:c 1:d", 9, 2, "a(b)", true),
            ("3:a 4:b 1:c", 9, 99, "a(b) c", false),
        ] {
            let mut budget = Budget::new(depth, most);
            let elements = list.split(' ').map(|e| {
                let (depth, name) = e.split_once(':').unwrap();
                Element { depth: depth.parse().unwrap(), wrapper: name.is_empty(), node: Node { name: name.into(), ..Node::default() } }
            });
            assert_eq!((said(&nest(elements, &mut budget)), budget.truncated), (want.to_string(), truncated), "{list}");
        }
        let deep = (0..200_000).map(|depth| Element { depth, wrapper: depth % 2 == 0, node: Node::default() });
        assert!(ui_tree(30, 2000, deep).unwrap()["truncated"] == true);
    }

    #[test]
    fn only_silent_layouts_of_android_are_wrappers() {
        let named = |name: &str| Node { name: name.into(), ..Node::default() };
        for (class, acts, node, wrapper) in [
            ("android.widget.FrameLayout", false, named(""), true),
            ("android.view.View", false, named(""), true),
            ("android.view.View", true, named(""), false),
            ("android.view.ViewGroup", false, named("Profile"), false),
            ("android.widget.LinearLayout", false, Node { focused: true, ..named("") }, false),
            ("android.widget.ImageView", false, named(""), false),
        ] {
            let e = Element::android(3, class, acts, node);
            assert_eq!((e.wrapper, e.node.role.as_str()), (wrapper, class.rsplit('.').next().unwrap()), "{class}");
        }
    }

    #[test]
    fn a_phone_taps_and_types_but_does_not_expand() {
        for (action, value, want) in [
            (UiAction::Invoke, None, None),
            (UiAction::SetValue, Some("x"), None),
            (UiAction::SetValue, None, Some(Code::InvalidArgs)),
            (UiAction::Expand, None, Some(Code::InvalidArgs)),
        ] {
            assert_eq!(check_action("1.2", action, value).err().map(|e| e.code), want, "{action:?}");
        }
    }

    #[test]
    fn log_lines_are_kept_by_what_they_contain() {
        let kept = |filter: Option<&str>| logs("one\nTwo\ntwofold".lines(), filter.map(Into::into)).unwrap()["lines"].as_array().unwrap().len();
        assert_eq!((kept(None), kept(Some("TWO")), kept(Some("x"))), (3, 2, 0));
    }
}
