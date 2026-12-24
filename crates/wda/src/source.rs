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

    pub fn contains(&self, p: Point) -> bool {
        (self.x..=self.x + self.width).contains(&p.x) && (self.y..=self.y + self.height).contains(&p.y)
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
}

impl UiElement {
    /// Whether text can be put into it.
    pub fn takes_text(&self) -> bool {
        matches!(self.kind.as_str(), "TextField" | "SecureTextField" | "SearchField" | "TextView")
    }

    /// What stays the same while the app scrolls, fills in values and turns.
    fn identity(&self) -> (&str, Option<&str>, Option<&str>) {
        (&self.kind, self.name.as_deref(), self.label.as_deref())
    }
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

    /// `old`, an element of an earlier snapshot, in this one: the only visible one with its kind,
    /// name and label, or, among several alike, the one that has not moved. None when that is not
    /// certain: acting on a look-alike is worse than asking again.
    pub fn find_again(&self, old: &UiElement) -> Option<&UiElement> {
        let alike: Vec<&UiElement> = self.elements.iter().filter(|e| e.visible && e.identity() == old.identity()).collect();
        match alike[..] {
            [only] if old.name.is_some() || old.label.is_some() => Some(only),
            _ => {
                let mut unmoved = alike.into_iter().filter(|e| e.rect == old.rect && e.depth == old.depth);
                unmoved.next().filter(|_| unmoved.next().is_none())
            }
        }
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
        assert!(switch.enabled && switch.visible);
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

    /// The element at (200) named OK in a list, in what the screen shows later.
    #[test]
    fn an_element_is_found_again_only_when_it_is_certain() {
        let screen = |rows: &[(&str, Option<&str>, i32, &str)]| {
            let children: Vec<Value> = rows.iter().map(|(kind, label, y, visible)| serde_json::json!({"type": kind, "label": label, "rect": {"x": 0, "y": y, "width": 100, "height": 40}, "isVisible": visible})).collect();
            UiTree::from_json(&serde_json::json!({"type": "Application", "isVisible": "1", "children": children})).unwrap()
        };
        let ok = ("Button", Some("OK"), 200, "1");
        let bare = ("Image", None, 200, "1");
        for (label, was, now, want) in [
            ("as it was", ok, vec![ok], Some(200)),
            ("scrolled", ok, vec![("Button", Some("Cancel"), 200, "1"), ("Button", Some("OK"), 120, "1")], Some(120)),
            ("gone", ok, vec![("Button", Some("Delete"), 200, "1")], None),
            ("hidden", ok, vec![("Button", Some("OK"), 200, "0")], None),
            ("one of several, not moved", ok, vec![("Button", Some("OK"), 120, "1"), ok], Some(200)),
            ("several, all moved", ok, vec![("Button", Some("OK"), 120, "1"), ("Button", Some("OK"), 160, "1")], None),
            ("without a name, not moved", bare, vec![bare], Some(200)),
            ("without a name, moved", bare, vec![("Image", None, 240, "1")], None),
        ] {
            let old = screen(&[was]);
            assert_eq!(screen(&now).find_again(&old.elements[1]).map(|e| e.rect.y as i32), want, "{label}");
        }
    }
}
