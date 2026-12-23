//! The UI tree of the foreground app as a flat list in document order. WebDriverAgent sends the
//! tree as JSON (`GET /source?format=json`), which carries the same attributes as its XML form
//! without needing an XML parser.
//!
//! Every snapshot has its own generation, so an element id kept from an older snapshot is
//! refused instead of naming whatever now sits at its position.

use std::fmt;
use std::str::FromStr;
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::Value;

use crate::actions::Point;
use crate::error::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub fn center(&self) -> Point {
        Point { x: self.x + self.width / 2.0, y: self.y + self.height / 2.0 }
    }
}

/// An element of one snapshot. Its text form, `g<generation>e<index>`, is opaque to callers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ElementId {
    generation: u64,
    index: u32,
}

impl fmt::Display for ElementId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "g{}e{}", self.generation, self.index)
    }
}

impl FromStr for ElementId {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self> {
        let bad = || Error::Protocol(format!("not an element id: {s}"));
        let (generation, index) = s.strip_prefix('g').and_then(|r| r.split_once('e')).ok_or_else(bad)?;
        Ok(Self { generation: generation.parse().map_err(|_| bad())?, index: index.parse().map_err(|_| bad())? })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct UiElement {
    pub id: ElementId,
    /// Nesting depth; the application is 0. With document order it gives the tree back.
    pub depth: u32,
    /// The XCUIElement type without its `XCUIElementType` prefix, e.g. `Button`.
    pub kind: String,
    pub name: Option<String>,
    pub label: Option<String>,
    pub value: Option<String>,
    pub rect: Rect,
    pub enabled: bool,
    pub visible: bool,
    pub accessible: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UiTree {
    generation: u64,
    pub elements: Vec<UiElement>,
}

/// Generations are unique in the process, so ids from different devices never collide either.
static GENERATION: AtomicU64 = AtomicU64::new(1);

impl UiTree {
    /// Flattens WebDriverAgent's JSON tree into a new snapshot.
    pub fn from_json(root: &Value) -> Result<Self> {
        let generation = GENERATION.fetch_add(1, Ordering::Relaxed);
        let mut elements = Vec::new();
        // Depth-first in document order, without recursion: deep trees cannot overflow the stack.
        let mut stack = vec![(root, 0u32)];
        while let Some((node, depth)) = stack.pop() {
            let obj = node.as_object().ok_or_else(|| Error::Protocol("a UI tree node is not an object".into()))?;
            let index = u32::try_from(elements.len()).map_err(|_| Error::Protocol("UI tree too large".into()))?;
            elements.push(UiElement {
                id: ElementId { generation, index },
                depth,
                kind: text(obj.get("type")).map(|t| t.trim_start_matches("XCUIElementType").to_string()).unwrap_or_default(),
                name: text(obj.get("name")),
                label: text(obj.get("label")),
                value: text(obj.get("value")),
                rect: rect(obj.get("rect")),
                enabled: flag(obj.get("isEnabled")),
                visible: flag(obj.get("isVisible")),
                accessible: flag(obj.get("isAccessible")),
            });
            if let Some(children) = obj.get("children").and_then(Value::as_array) {
                stack.extend(children.iter().rev().map(|c| (c, depth + 1)));
            }
        }
        Ok(Self { generation, elements })
    }

    /// The element `id` names, or `StaleSnapshot` if it comes from another snapshot.
    pub fn get(&self, id: ElementId) -> Result<&UiElement> {
        if id.generation != self.generation {
            return Err(Error::StaleSnapshot);
        }
        self.elements.get(id.index as usize).ok_or(Error::StaleSnapshot)
    }
}

/// WDA sends strings, and numbers for some values (a slider's value, a switch's 0/1).
fn text(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// WDA sends flags as the strings "1" and "0"; booleans and numbers are read too.
fn flag(v: Option<&Value>) -> bool {
    match v {
        Some(Value::String(s)) => s == "1" || s.eq_ignore_ascii_case("true"),
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        _ => false,
    }
}

pub(crate) fn rect(v: Option<&Value>) -> Rect {
    let n = |k: &str| v.and_then(|v| v.get(k)).and_then(Value::as_f64).unwrap_or(0.0);
    Rect { x: n("x"), y: n("y"), width: n("width"), height: n("height") }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/source.json")).unwrap()
    }

    #[test]
    fn the_tree_flattens_in_document_order() {
        let tree = UiTree::from_json(&fixture()).unwrap();
        let summary: Vec<(u32, &str, Option<&str>)> = tree.elements.iter().map(|e| (e.depth, e.kind.as_str(), e.label.as_deref())).collect();
        assert_eq!(
            summary,
            [
                (0, "Application", Some("Settings")),
                (1, "Window", None),
                (2, "NavigationBar", Some("Settings")),
                (2, "Cell", Some("Wi-Fi")),
                (3, "Switch", Some("Wi-Fi")),
                (2, "Cell", Some("General")),
                (1, "Window", None),
            ]
        );
        let switch = &tree.elements[4];
        assert_eq!(switch.value.as_deref(), Some("1"));
        assert!(switch.enabled && switch.visible && switch.accessible);
        assert!(!tree.elements[6].visible);
        assert_eq!(tree.elements[3].rect.center(), Point { x: 195.0, y: 222.0 });
    }

    #[test]
    fn ids_round_trip_and_older_snapshots_are_refused() {
        let old = UiTree::from_json(&fixture()).unwrap();
        let new = UiTree::from_json(&fixture()).unwrap();
        let id: ElementId = old.elements[3].id.to_string().parse().unwrap();
        assert_eq!(old.get(id).unwrap().label.as_deref(), Some("Wi-Fi"));
        assert!(matches!(new.get(id), Err(Error::StaleSnapshot)));
        assert!("e3".parse::<ElementId>().is_err());
        assert!("g1e".parse::<ElementId>().is_err());
    }
}
