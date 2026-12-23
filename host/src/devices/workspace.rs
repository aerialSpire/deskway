//! What the workspaces of devices reached over ADB and WebDriverAgent share: a phone's one
//! window, its element tree and log in the shapes a computer's have, and the requests a phone
//! refuses.

use serde_json::json;

use crate::workspace::apps::Window;
use crate::workspace::elements::{failed, Budget, Node, UiError};
use crate::workspace::{Answer, Code, UiAction, WorkError};

/// A phone has one window as far as AI tools go: the app in front.
pub const WINDOW: u64 = 1;

/// The answer of `windows`: `app` in front, over the whole screen.
pub fn windows(app: String, title: String, pid: u32, (w, h): (i32, i32)) -> Answer {
    Ok(json!([Window { id: WINDOW, title, app, pid, x: 0, y: 0, w, h, minimized: false, maximized: true, focused: true }]))
}

/// The answer of `ui_tree`: what `read` finds within the budget, under one root.
pub fn ui_tree(depth: u32, max_nodes: usize, read: impl FnOnce(&mut Budget) -> Vec<Node>) -> Answer {
    let mut budget = Budget::new(depth.clamp(1, 30), max_nodes.clamp(10, 2000));
    let root = Node { id: "root".into(), role: "screen".into(), children: read(&mut budget), ..Node::default() };
    Ok(json!({ "window": WINDOW, "root": root, "truncated": budget.truncated }))
}

/// Why `ui_act` did not act on `element`.
pub fn ui_failed(element: &str, e: UiError) -> WorkError {
    failed(WINDOW, element, e)
}

/// Whether a phone takes this action, which is a tap on the element, and for `set_value` text
/// typed over what it holds.
pub fn check_action(element: &str, action: UiAction, value: Option<&str>) -> Result<(), WorkError> {
    match action {
        UiAction::SetValue if value.is_none() => Err(WorkError::new(Code::InvalidArgs, "set_value needs value", "Pass the text to put in it.")),
        UiAction::Expand | UiAction::Collapse => Err(ui_failed(element, UiError::Unsupported)),
        _ => Ok(()),
    }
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
