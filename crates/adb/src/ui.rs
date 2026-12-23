//! The UI tree from UI Automator (`uiautomator dump`), as a flat list. Element ids carry the
//! dump's generation, so an id from an older dump is never mistaken for an element of a newer
//! one.

use std::fmt;
use std::str::FromStr;
use std::time::Duration;

use anyhow::{bail, Context, Result};

use crate::server::Device;

/// One dump's tree.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UiTree {
    pub generation: u32,
    /// Display rotation in quarter turns.
    pub rotation: u8,
    /// In document order: every parent before its children; the roots have no parent.
    pub elements: Vec<Element>,
}

impl UiTree {
    /// The element `id` names, unless it is from another dump.
    pub fn get(&self, id: ElementId) -> Option<&Element> {
        (id.generation == self.generation).then(|| self.elements.get(id.index as usize)).flatten()
    }

    /// The element of this newer dump that `id` named in `was`: the only one in both that is the
    /// same by all it says of itself and what it is in. None when it is gone, says something
    /// else now, or is one of several alike whose screen changed in any way.
    pub fn same(&self, was: &UiTree, id: ElementId) -> Option<&Element> {
        let element = was.get(id)?;
        let what = was.traits(element);
        let alike = |tree: &UiTree| tree.elements.iter().filter(|e| tree.traits(e) == what).count();
        match (alike(was), alike(self)) {
            (1, 1) => self.elements.iter().find(|e| self.traits(e) == what),
            (_, 0) => None,
            _ => {
                let unchanged = was.elements.len() == self.elements.len()
                    && was.elements.iter().zip(&self.elements).all(|(a, b)| was.traits(a) == self.traits(b));
                unchanged.then(|| &self.elements[id.index as usize])
            }
        }
    }

    /// What tells `element` from others: its own words, and the kinds it is in. A field keeps
    /// its identity whatever is typed in it.
    fn traits<'a>(&'a self, element: &'a Element) -> (Option<&'a str>, &'a str, Vec<(&'a str, &'a str, &'a str)>) {
        let kinds = std::iter::successors(Some(element), |e| self.get(e.parent?)).map(|e| (e.class.as_str(), e.resource_id.as_str(), e.package.as_str()));
        ((!element.editable()).then_some(element.text.as_str()), &element.content_desc, kinds.collect())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct ElementId {
    generation: u32,
    index: u32,
}

impl fmt::Display for ElementId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}", self.generation, self.index)
    }
}

impl FromStr for ElementId {
    type Err = anyhow::Error;

    fn from_str(s: &str) -> Result<Self> {
        let (generation, index) = s.split_once('.').context("invalid element id")?;
        Ok(ElementId { generation: generation.parse()?, index: index.parse()? })
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn center(&self) -> (i32, i32) {
        ((self.left + self.right) / 2, (self.top + self.bottom) / 2)
    }

    /// `[left,top][right,bottom]`.
    fn parse(text: &str) -> Option<Rect> {
        let numbers: Vec<i32> =
            text.split(['[', ']', ',']).filter(|s| !s.is_empty()).map(str::parse).collect::<Result<_, _>>().ok()?;
        match numbers[..] {
            [left, top, right, bottom] => Some(Rect { left, top, right, bottom }),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Element {
    pub id: ElementId,
    pub parent: Option<ElementId>,
    pub children: Vec<ElementId>,
    pub class: String,
    pub package: String,
    pub text: String,
    pub content_desc: String,
    pub resource_id: String,
    pub bounds: Rect,
    pub clickable: bool,
    pub enabled: bool,
    pub focused: bool,
    pub scrollable: bool,
}

impl Element {
    /// Whether it is a field text goes into.
    pub fn editable(&self) -> bool {
        self.class.ends_with("EditText")
    }
}

pub(crate) fn parse_tree(xml: &str, generation: u32) -> Result<UiTree> {
    let start = xml.find("<?xml").or_else(|| xml.find("<hierarchy")).context("no UI hierarchy in the dump")?;
    let end = xml.rfind("</hierarchy>").map(|i| i + "</hierarchy>".len()).context("the UI dump is cut short")?;
    let document = roxmltree::Document::parse(&xml[start..end]).context("the UI dump is not valid XML")?;
    let root = document.root_element();
    if root.tag_name().name() != "hierarchy" {
        bail!("the UI dump has no hierarchy");
    }
    let rotation = root.attribute("rotation").and_then(|r| r.parse().ok()).unwrap_or(0);
    let mut tree = UiTree { generation, rotation, elements: Vec::new() };
    for node in root.children().filter(|n| n.has_tag_name("node")) {
        add(&mut tree, node, None);
    }
    Ok(tree)
}

fn add(tree: &mut UiTree, node: roxmltree::Node, parent: Option<ElementId>) {
    let id = ElementId { generation: tree.generation, index: tree.elements.len() as u32 };
    let text = |name: &str| node.attribute(name).unwrap_or("").to_string();
    let flag = |name: &str| node.attribute(name) == Some("true");
    tree.elements.push(Element {
        id,
        parent,
        children: Vec::new(),
        class: text("class"),
        package: text("package"),
        text: text("text"),
        content_desc: text("content-desc"),
        resource_id: text("resource-id"),
        bounds: node.attribute("bounds").and_then(Rect::parse).unwrap_or_default(),
        clickable: flag("clickable"),
        enabled: flag("enabled"),
        focused: flag("focused"),
        scrollable: flag("scrollable"),
    });
    if let Some(parent) = parent {
        tree.elements[parent.index as usize].children.push(id);
    }
    for child in node.children().filter(|n| n.has_tag_name("node")) {
        add(tree, child, Some(id));
    }
}

/// Dumps to a private file and prints it, in one command, since `/dev/tty` is not writable on
/// every device. `$$` keeps concurrent dumps apart.
const DUMP: &str = r#"f=/data/local/tmp/deskway-ui-$$.xml; uiautomator dump "$f" >/dev/null && cat "$f"; s=$?; rm -f "$f"; exit $s"#;

/// A dump fails while one app gives way to another, and while another dump runs.
const DUMP_TRIES: u32 = 3;
const DUMP_PAUSE: Duration = Duration::from_millis(500);

impl Device {
    /// The current UI tree, its ids tagged with `generation` (the caller's dump counter).
    pub fn ui_tree(&self, generation: u32) -> Result<UiTree> {
        let mut output = self.shell(DUMP)?;
        for _ in 1..DUMP_TRIES {
            if output.success() {
                break;
            }
            std::thread::sleep(DUMP_PAUSE);
            output = self.shell(DUMP)?;
        }
        parse_tree(&output.checked("reading the screen's elements")?.stdout_text(), generation)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DUMP_XML: &str = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="1"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.android.settings" content-desc="" clickable="false" enabled="true" focused="false" scrollable="false" bounds="[0,0][2400,1080]"><node index="0" text="Network &amp; internet" resource-id="android:id/title" class="android.widget.TextView" package="com.android.settings" content-desc="" clickable="true" enabled="true" focused="true" scrollable="false" bounds="[42,200][600,260]" /><node index="1" text="" resource-id="com.android.settings:id/list" class="androidx.recyclerview.widget.RecyclerView" package="com.android.settings" content-desc="List &quot;a&quot;" clickable="false" enabled="false" focused="false" scrollable="true" bounds="[0,300][2400,1080]"><node index="0" text="Apps" class="android.widget.TextView" bounds="[1,2][3,4]"/></node></node></hierarchy>"#;

    #[test]
    fn the_dump_becomes_a_flat_list() {
        let tree = parse_tree(&format!("{DUMP_XML}\nUI hierchary dumped to: /dev/tty\n"), 9).unwrap();
        assert_eq!(tree.rotation, 1);
        let e = &tree.elements;
        assert_eq!(e.len(), 4);
        assert_eq!((e[0].parent, e[0].children.clone()), (None, vec![e[1].id, e[2].id]));
        assert_eq!((e[1].text.as_str(), e[1].resource_id.as_str()), ("Network & internet", "android:id/title"));
        assert_eq!(e[1].bounds, Rect { left: 42, top: 200, right: 600, bottom: 260 });
        assert_eq!(e[1].bounds.center(), (321, 230));
        assert!(e[1].clickable && e[1].enabled && e[1].focused && !e[1].scrollable);
        assert_eq!(e[2].content_desc, "List \"a\"");
        assert!(e[2].scrollable && !e[2].enabled);
        assert_eq!((e[3].parent, e[3].class.as_str(), e[3].package.as_str()), (Some(e[2].id), "android.widget.TextView", ""));
    }

    #[test]
    fn ids_belong_to_their_generation() {
        let tree = parse_tree(DUMP_XML, 9).unwrap();
        let id = tree.elements[2].id;
        assert_eq!(id.to_string(), "9.2");
        assert_eq!("9.2".parse::<ElementId>().unwrap(), id);
        assert_eq!(tree.get(id).unwrap().resource_id, "com.android.settings:id/list");
        let newer = parse_tree(DUMP_XML, 10).unwrap();
        assert!(newer.get(id).is_none(), "an id from an older dump");
        assert!(tree.get("9.99".parse().unwrap()).is_none());
        for bad in ["", "9", "a.1", "9.-1"] {
            assert!(bad.parse::<ElementId>().is_err(), "{bad}");
        }
    }

    #[test]
    fn an_id_finds_the_same_element_in_a_newer_dump_or_nothing() {
        let node = |class: &str, text: &str, top: i32, inner: &str| format!(r#"<node class="{class}" text="{text}" bounds="[0,{top}][10,{}]">{inner}</node>"#, top + 10);
        let tree = |generation, inner: &str| parse_tree(&format!("<hierarchy>{}</hierarchy>", node("Frame", "", 0, inner)), generation).unwrap();
        let (ok, cancel) = (node("Button", "OK", 100, ""), node("Button", "Cancel", 200, ""));
        let list = |rows: &[&str]| rows.iter().enumerate().map(|(i, t)| node("Row", t, i as i32 * 10, "")).collect::<String>();
        // (before, which element, after) -> where it is now
        for (what, before, index, after, want) in [
            ("moved by another above it", format!("{ok}{cancel}"), 1, format!("{}{}", node("Text", "new", 0, ""), node("Button", "OK", 150, "")), Some(150)),
            ("replaced at the same place", format!("{ok}{cancel}"), 1, format!("{}{cancel}", node("Button", "Delete", 100, "")), None),
            ("a field with other text", node("android.widget.EditText", "a", 5, ""), 1, node("android.widget.EditText", "abc", 5, ""), Some(5)),
            ("inside something else now", ok.clone(), 1, node("Dialog", "", 0, &ok), None),
            ("one of several alike, nothing changed", list(&["Play", "Play"]), 2, list(&["Play", "Play"]), Some(10)),
            ("one of several alike, the list changed", list(&["Play", "Play"]), 2, list(&["Play", "Play", "Play"]), None),
            ("one of several alike, the other gone", list(&["Play", "Play"]), 2, list(&["Play"]), None),
        ] {
            let (was, now) = (tree(1, &before), tree(2, &after));
            let id = was.elements[index].id;
            assert_eq!(now.same(&was, id).map(|e| e.bounds.top), want, "{what}");
        }
    }

    #[test]
    fn broken_dumps_are_errors() {
        assert!(parse_tree("ERROR: could not get idle state.", 1).is_err());
        assert!(parse_tree(&DUMP_XML[..DUMP_XML.len() - 20], 1).is_err());
        assert!(parse_tree("<hierarchy><node></hierarchy>", 1).is_err());
    }

    #[test]
    fn bounds_need_four_numbers() {
        assert_eq!(Rect::parse("[-5,0][10,20]"), Some(Rect { left: -5, top: 0, right: 10, bottom: 20 }));
        assert_eq!(Rect::parse("[1,2][3]"), None);
        assert_eq!(Rect::parse("garbage"), None);
    }
}
