//! A window's controls through AT-SPI, the accessibility tree programs publish on a message bus
//! of their own (`workspace::elements`). GTK, Qt and Firefox do; a program that does not is said
//! to, and is used by its picture.
//!
//! An element's id is its object on that bus, which stays the same while the element exists.

use std::time::{Duration, Instant};

use super::desktop::dbus::{Arg, Bus, Method, Object, Refused, Value};
use super::desktop::supervise;
use super::desktop::windows::{Managed, Rect, Windows};
use super::desktop::x11::Display;
use crate::workspace::elements::{Budget, Node, UiAction, UiError};

const ACCESSIBLE: &str = "org.a11y.atspi.Accessible";
const ACTION: &str = "org.a11y.atspi.Action";
const COMPONENT: &str = "org.a11y.atspi.Component";
const EDITABLE_TEXT: &str = "org.a11y.atspi.EditableText";
const SELECTION: &str = "org.a11y.atspi.Selection";
const TEXT: &str = "org.a11y.atspi.Text";
const VALUE: &str = "org.a11y.atspi.Value";
const GET: Method = Method("org.freedesktop.DBus.Properties", "Get");
const SET: Method = Method("org.freedesktop.DBus.Properties", "Set");
/// Where most programs' elements are; an element's id there is the rest.
const ELEMENTS: &str = "/org/a11y/atspi/accessible/";

/// The most a value says, in characters: a document in a text box is not sent whole.
const VALUE_MAX: usize = 10_000;
/// How long a program may take to describe itself once its window is there, and a control to
/// show the text it was given.
const SETTLE: Duration = Duration::from_secs(2);
/// How long reading a tree, or acting on an element, may take in all.
const PATIENCE: Duration = Duration::from_secs(20);

/// AT-SPI's states used here, by their bit.
#[derive(Clone, Copy)]
enum State {
    Collapsed = 5,
    Editable = 7,
    Enabled = 8,
    Expandable = 9,
    Expanded = 10,
    Focused = 12,
    Sensitive = 24,
    Showing = 25,
}

#[derive(Clone, Copy, Default)]
struct States(u64);

impl States {
    /// Two words of 32 bits, the lower first.
    fn of(answer: &[Value]) -> States {
        let words = answer.first().map(Value::list).unwrap_or_default();
        States(words.iter().take(2).enumerate().fold(0, |all, (i, w)| all | (w.int().unwrap_or(0) as u64 & 0xffff_ffff) << (32 * i)))
    }

    fn has(self, state: State) -> bool {
        self.0 >> state as u32 & 1 == 1
    }
}

/// An element as its program describes it, before its children.
struct Described {
    object: Object,
    node: Node,
    children: Vec<Object>,
}

struct Tree {
    bus: Bus,
    /// The program's name on the bus.
    app: String,
    root: Object,
    /// From where the program says its elements are to where they are on the screen: a program
    /// that does not know its window's place counts from the window's corner.
    offset: (i32, i32),
}

fn failed(e: anyhow::Error) -> UiError {
    if e.is::<Refused>() { UiError::NoElement } else { UiError::Failed(format!("{e:#}")) }
}

/// An answer, or nothing when the program refused: it has no such thing, or the element went
/// away. A program that does not answer is an error: every further call would wait for it too.
fn given(answer: anyhow::Result<Vec<Value>>) -> Result<Option<Vec<Value>>, UiError> {
    match answer {
        Ok(values) => Ok(Some(values)),
        Err(e) if e.is::<Refused>() => Ok(None),
        Err(e) => Err(failed(e)),
    }
}

fn object(value: &Value) -> Option<Object> {
    let [name, path] = value.list() else { return None };
    Some(Object::new(name.text()?, path.text()?))
}

fn objects(answer: &[Value]) -> Vec<Object> {
    answer.first().map(Value::list).unwrap_or_default().iter().filter_map(object).collect()
}

fn first_text(answer: anyhow::Result<Vec<Value>>) -> Result<String, UiError> {
    Ok(given(answer)?.and_then(|a| a.first()?.text().map(String::from)).unwrap_or_default())
}

impl Tree {
    /// The tree of the program that shows `window`, rooted at the window.
    fn open(window: u64) -> Result<Tree, UiError> {
        let display = Display::current().map_err(|_| UiError::NoWindow)?;
        let managed = Windows::new(&display).and_then(|w| w.list()).map_err(failed)?.into_iter().find(|w| u64::from(w.id) == window).ok_or(UiError::NoWindow)?;
        let env = supervise::env().ok_or(UiError::NoWindow)?;
        let mut bus = connect(&env.paths.bus.to_string_lossy()).map_err(failed)?;
        let until = Instant::now() + SETTLE;
        loop {
            if let Some((app, root, place)) = described(&mut bus, &managed)? {
                return Ok(Tree { bus, app, root, offset: offset(&managed, place) });
            }
            if Instant::now() >= until {
                return Err(UiError::Failed("this program does not describe its controls: take a screenshot, then use click, key and type".into()));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// What `objects` are, all asked at once.
    fn describe(&mut self, objects: Vec<Object>) -> Result<Vec<Described>, UiError> {
        let bus = &mut self.bus;
        let mut sent = Vec::new();
        for o in &objects {
            sent.push((
                bus.send(o, Method(ACCESSIBLE, "GetRoleName"), &[]).map_err(failed)?,
                bus.send(o, GET, &[Arg::Text(ACCESSIBLE), Arg::Text("Name")]).map_err(failed)?,
                bus.send(o, Method(ACCESSIBLE, "GetState"), &[]).map_err(failed)?,
                bus.send(o, Method(COMPONENT, "GetExtents"), &[Arg::Uint(0)]).map_err(failed)?,
                bus.send(o, Method(ACCESSIBLE, "GetInterfaces"), &[]).map_err(failed)?,
                bus.send(o, Method(ACCESSIBLE, "GetChildren"), &[]).map_err(failed)?,
            ));
        }
        let mut out = Vec::new();
        for (object, (role_name, name, state, place, interfaces, children)) in objects.into_iter().zip(sent) {
            // An element that went away meanwhile answers with errors: it is left out.
            let mut answer = |sent| given(bus.answer(sent));
            let (role_name, name, state) = (answer(role_name)?, answer(name)?, answer(state)?);
            let (place, interfaces, children) = (answer(place)?, answer(interfaces)?, answer(children)?);
            let Some(role_name) = role_name else { continue };
            let role_name = role_name.first().and_then(Value::text).unwrap_or_default();
            let states = States::of(&state.unwrap_or_default());
            let interfaces: Vec<String> = interfaces.as_ref().and_then(|a| a.first()).map(Value::list).unwrap_or_default().iter().filter_map(|v| v.text().map(String::from)).collect();
            let value = if role_name == "password text" { None } else { value(bus, &object, &interfaces)? };
            // One that does not show has no place.
            let place = place.filter(|_| states.has(State::Showing)).map(|a| rect(&a)).unwrap_or_default();
            let shown = place.w > 0 && place.h > 0;
            let name = name.as_ref().and_then(|a| a.first()).and_then(Value::text).unwrap_or_default().to_string();
            out.push(Described {
                node: Node {
                    id: id(&self.app, &object),
                    role: role(role_name, states.has(State::Editable)),
                    value: value.filter(|v| !v.is_empty() && *v != name),
                    name,
                    x: if shown { place.x + self.offset.0 } else { 0 },
                    y: if shown { place.y + self.offset.1 } else { 0 },
                    w: if shown { place.w } else { 0 },
                    h: if shown { place.h } else { 0 },
                    disabled: !states.has(State::Enabled) && !states.has(State::Sensitive),
                    focused: states.has(State::Focused),
                    children: Vec::new(),
                },
                children: children.map(|a| objects_of(&a)).unwrap_or_default(),
                object,
            });
        }
        Ok(out)
    }

    /// `described` with what is under it, as far as the budget reaches: the elements beside
    /// each other first, then what is in each.
    fn fill(&mut self, described: Described, depth: u32, budget: &mut Budget) -> Result<Node, UiError> {
        let Described { mut node, children, .. } = described;
        if depth >= budget.depth {
            budget.truncated |= !children.is_empty();
            return Ok(node);
        }
        let children: Vec<Object> = children.into_iter().take_while(|_| budget.take()).collect();
        for child in self.describe(children)? {
            // A tree that contains itself is a program's fault: it is not followed.
            if child.object == self.root {
                continue;
            }
            node.children.push(self.fill(child, depth + 1, budget)?);
        }
        Ok(node)
    }

    fn element(&self, id: &str) -> Object {
        if id.is_empty() { self.root.clone() } else { named(&self.app, id) }
    }

    fn states(&mut self, element: &Object) -> Result<States, UiError> {
        self.bus.call(element, Method(ACCESSIBLE, "GetState"), &[]).map(|a| States::of(&a)).map_err(failed)
    }

    /// Does the element's action called by one of `names`, the first of them it has; with
    /// `any`, its first action whatever it is called.
    fn press(&mut self, element: &Object, names: &[&str], any: bool) -> Result<(), UiError> {
        let answer = given(self.bus.call(element, Method(ACTION, "GetActions"), &[]))?.unwrap_or_default();
        let actions: Vec<String> = answer.first().map(Value::list).unwrap_or_default().iter().map(|a| a.list().first().and_then(Value::text).unwrap_or_default().to_lowercase()).collect();
        let index = names.iter().find_map(|name| actions.iter().position(|a| a == name)).or((any && !actions.is_empty()).then_some(0)).ok_or(UiError::Unsupported)?;
        self.done(element, Method(ACTION, "DoAction"), &[Arg::Int(index as i32)])
    }

    /// A call that answers whether the program did it.
    fn done(&mut self, element: &Object, method: Method, args: &[Arg]) -> Result<(), UiError> {
        match given(self.bus.call(element, method, args))? {
            Some(answer) if answer.first().and_then(Value::int) == Some(0) => Err(UiError::Failed("the program did not do it".into())),
            Some(_) => Ok(()),
            None => Err(UiError::Unsupported),
        }
    }
}

fn objects_of(answer: &[Value]) -> Vec<Object> {
    objects(answer).into_iter().filter(|o| o.path != "/org/a11y/atspi/null").collect()
}

/// The window `managed` as its program describes it: the program's name on the bus, the window's
/// element and its place. None while the program describes nothing.
fn described(bus: &mut Bus, managed: &Managed) -> Result<Option<(String, Object, Rect)>, UiError> {
    let registry = Object::new("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root");
    let daemon = Object::new("org.freedesktop.DBus", "/org/freedesktop/DBus");
    for program in objects(&bus.call(&registry, Method(ACCESSIBLE, "GetChildren"), &[]).map_err(failed)?) {
        let pid = given(bus.call(&daemon, Method("org.freedesktop.DBus", "GetConnectionUnixProcessID"), &[Arg::Text(&program.bus_name)]))?;
        if !pid.is_some_and(|a| a.first().and_then(Value::int) == Some(managed.pid.into())) {
            continue;
        }
        let mut windows = Vec::new();
        for object in objects(&bus.call(&program, Method(ACCESSIBLE, "GetChildren"), &[]).map_err(failed)?) {
            let name = first_text(bus.call(&object, GET, &[Arg::Text(ACCESSIBLE), Arg::Text("Name")]))?;
            let place = given(bus.call(&object, Method(COMPONENT, "GetExtents"), &[Arg::Uint(0)]))?.map(|a| rect(&a)).unwrap_or_default();
            windows.push((object, name, place));
        }
        let best = windows.into_iter().max_by_key(|(_, name, place)| likeness(managed, name, *place));
        if let Some((root, _, place)) = best {
            return Ok(Some((program.bus_name, root, place)));
        }
    }
    Ok(None)
}

/// The accessibility bus of the desktop whose session bus is at `session`, with accessibility
/// switched on for the programs that wait for that.
fn connect(session: &str) -> anyhow::Result<Bus> {
    let service = Object::new("org.a11y.Bus", "/org/a11y/bus");
    let until = Instant::now() + PATIENCE;
    let mut session = Bus::connect(&format!("unix:path={session}"), until)?;
    let address = session
        .call(&service, Method("org.a11y.Bus", "GetAddress"), &[])
        .map_err(|_| anyhow::anyhow!("programs here cannot describe their controls: the package at-spi2-core is not installed"))?;
    let _ = session.call(&service, SET, &[Arg::Text("org.a11y.Status"), Arg::Text("IsEnabled"), Arg::BoolVariant(true)]);
    Bus::connect(address.first().and_then(Value::text).unwrap_or_default(), until)
}

/// `GetExtents`' answer.
fn rect(answer: &[Value]) -> Rect {
    let n: Vec<i32> = answer.first().map(Value::list).unwrap_or_default().iter().filter_map(|v| v.int().map(|n| n as i32)).collect();
    match n[..] {
        [x, y, w, h] => Rect { x, y, w, h },
        _ => Rect::default(),
    }
}

/// How much a program's window is like the one asked for: its title, then its place.
fn likeness(window: &Managed, name: &str, place: Rect) -> (bool, bool, bool) {
    let same = |a: Rect, b: Rect| (a.x - b.x).abs() <= 2 && (a.y - b.y).abs() <= 2 && (a.w - b.w).abs() <= 2 && (a.h - b.h).abs() <= 2;
    let size = (place.w - window.client.w).abs() <= 2 && (place.h - window.client.h).abs() <= 2;
    (name == window.title, same(place, window.client) || same(place, window.frame), size)
}

/// See `Tree::offset`: a window said to be at the screen's corner that is not there.
fn offset(window: &Managed, place: Rect) -> (i32, i32) {
    let unknown = (place.x, place.y) == (0, 0) && (window.frame.x, window.frame.y) != (0, 0);
    if unknown { (window.client.x, window.client.y) } else { (0, 0) }
}

/// An element's id: its path, shortened to its last part where most programs' elements are,
/// and before it the program's name and a slash when another program shows it.
fn id(app: &str, object: &Object) -> String {
    let rest = object.path.strip_prefix(ELEMENTS).filter(|last| !last.contains('/')).unwrap_or(&object.path);
    if object.bus_name == app { rest.to_string() } else { format!("{}/{rest}", object.bus_name) }
}

/// The element `id` names.
fn named(app: &str, id: &str) -> Object {
    let (bus_name, rest) = id.split_once('/').filter(|(name, _)| !name.is_empty()).unwrap_or((app, id));
    if rest.starts_with('/') { Object::new(bus_name, rest) } else { Object::new(bus_name, &format!("{ELEMENTS}{rest}")) }
}

/// What an element holds: its text, or its number.
fn value(bus: &mut Bus, object: &Object, interfaces: &[String]) -> Result<Option<String>, UiError> {
    let has = |name: &str| interfaces.iter().any(|i| i == name);
    if has(TEXT) {
        // Asked for more than there is, some programs give nothing.
        let count = given(bus.call(object, GET, &[Arg::Text(TEXT), Arg::Text("CharacterCount")]))?;
        let Some(long) = count.and_then(|a| a.first()?.int()) else { return Ok(None) };
        let text = first_text(bus.call(object, Method(TEXT, "GetText"), &[Arg::Int(0), Arg::Int(long.min(VALUE_MAX as i64 + 1) as i32)]))?;
        // What stands for an element inside the text says nothing.
        let text = text.replace('\u{fffc}', "");
        return Ok(Some(if text.chars().count() > VALUE_MAX { text.chars().take(VALUE_MAX).chain(['…']).collect() } else { text }));
    }
    if has(VALUE) {
        if let Some(Value::Float(n)) = given(bus.call(object, GET, &[Arg::Text(VALUE), Arg::Text("CurrentValue")]))?.unwrap_or_default().first() {
            return Ok(Some(n.to_string()));
        }
    }
    Ok(None)
}

/// AT-SPI's name for a role as the tools name roles on every system.
fn role(name: &str, editable: bool) -> String {
    let known = match name {
        "push button" | "toggle button" | "push button menu" => "button",
        "entry" | "password text" | "editbar" => "edit",
        "text" if editable => "edit",
        "label" | "static" | "text" | "caption" => "text",
        "frame" | "dialog" | "window" | "alert" | "file chooser" => "window",
        "page tab" => "tab_item",
        "page tab list" => "tab",
        "check menu item" | "radio menu item" | "tearoff menu item" => "menu_item",
        "link" => "hyperlink",
        "icon" => "image",
        "spin button" => "spinner",
        "table cell" => "data_item",
        "filler" | "panel" | "section" | "grouping" => "group",
        "document web" | "document frame" | "document text" => "document",
        "tree table" => "tree",
        _ => return name.replace(' ', "_"),
    };
    known.into()
}

pub fn tree(window: u64, budget: &mut Budget) -> Result<Node, UiError> {
    let mut tree = Tree::open(window)?;
    let root = tree.describe(vec![tree.root.clone()])?.pop().ok_or(UiError::NoWindow)?;
    tree.fill(root, 0, budget)
}

pub fn act(window: u64, element: &str, action: UiAction, value: Option<&str>) -> Result<(), UiError> {
    const CLICKS: &[&str] = &["click", "press", "activate", "jump", "toggle", "open"];
    let mut tree = Tree::open(window)?;
    let target = tree.element(element);
    let states = tree.states(&target)?;
    match action {
        UiAction::Invoke => tree.press(&target, CLICKS, true),
        UiAction::Toggle => tree.press(&target, &["toggle", "click", "press", "activate"], true),
        UiAction::Expand | UiAction::Collapse => {
            let expand = action == UiAction::Expand;
            if !states.has(State::Expandable) && !states.has(State::Expanded) && !states.has(State::Collapsed) {
                return Err(UiError::Unsupported);
            }
            if states.has(State::Expanded) == expand {
                return Ok(());
            }
            tree.press(&target, &["expand or contract", if expand { "expand" } else { "collapse" }, "showmenu", "press", "click", "activate", "toggle"], false)
        }
        UiAction::Select => {
            let selected = select(&mut tree, &target);
            // A tab or a radio button outside a list that selects is chosen by a click.
            if selected == Err(UiError::Unsupported) { tree.press(&target, CLICKS, false) } else { selected }
        }
        UiAction::Focus => tree.done(&target, Method(COMPONENT, "GrabFocus"), &[]),
        UiAction::SetValue => set_value(&mut tree, &target, value.unwrap_or_default()),
    }
}

/// Selects an element in its parent.
fn select(tree: &mut Tree, target: &Object) -> Result<(), UiError> {
    let parent = tree.bus.call(target, GET, &[Arg::Text(ACCESSIBLE), Arg::Text("Parent")]).map_err(failed)?.first().and_then(object).ok_or(UiError::Unsupported)?;
    let index = tree.bus.call(target, Method(ACCESSIBLE, "GetIndexInParent"), &[]).map_err(failed)?.first().and_then(Value::int).filter(|&i| i >= 0).ok_or(UiError::Unsupported)?;
    tree.done(&parent, Method(SELECTION, "SelectChild"), &[Arg::Int(index as i32)])
}

/// Replaces a text box's text, or sets a slider's or spinner's number, and checks that it holds
/// it then.
fn set_value(tree: &mut Tree, target: &Object, wanted: &str) -> Result<(), UiError> {
    let interfaces: Vec<String> = tree.bus.call(target, Method(ACCESSIBLE, "GetInterfaces"), &[]).map_err(failed)?.first().map(Value::list).unwrap_or_default().iter().filter_map(|v| v.text().map(String::from)).collect();
    let has = |name: &str| interfaces.iter().any(|i| i == name);
    if has(EDITABLE_TEXT) {
        tree.done(target, Method(EDITABLE_TEXT, "SetTextContents"), &[Arg::Text(wanted)])?;
        let role = first_text(tree.bus.call(target, Method(ACCESSIBLE, "GetRoleName"), &[]))?;
        if role == "password text" || wanted.chars().count() > VALUE_MAX {
            return Ok(());
        }
        let until = Instant::now() + SETTLE;
        while Instant::now() < until {
            if value(&mut tree.bus, target, &interfaces)?.as_deref() == Some(wanted) {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        return Err(UiError::Failed("the program took the text but the control does not hold it".into()));
    }
    match (has(VALUE), wanted.trim().parse()) {
        (true, Ok(number)) => tree.done(target, SET, &[Arg::Text(VALUE), Arg::Text("CurrentValue"), Arg::FloatVariant(number)]),
        (true, Err(_)) => Err(UiError::Failed("this control takes a number".into())),
        (false, _) => Err(UiError::Unsupported),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn states_are_bits_of_two_words() {
        let states = States::of(&[Value::List(vec![Value::Int(1 << 12 | 1 << 25), Value::Int(1 << 9)])]);
        assert!(states.has(State::Focused) && states.has(State::Showing) && !states.has(State::Expandable));
        assert_eq!(states.0 >> 41, 1, "the second word");
    }

    #[test]
    fn roles_have_the_names_the_tools_use_everywhere() {
        for (name, editable, want) in [
            ("push button", false, "button"), ("text", true, "edit"), ("text", false, "text"), ("list item", false, "list_item"),
            ("page tab", false, "tab_item"), ("frame", false, "window"), ("check box", false, "check_box"), ("scroll bar", false, "scroll_bar"),
        ] {
            assert_eq!(role(name, editable), want, "{name}");
        }
    }

    #[test]
    fn a_window_is_found_by_title_then_place() {
        let at = |x, y| Rect { x, y, w: 400, h: 300 };
        let window = Managed { title: "Doc".into(), client: at(10, 40), frame: Rect { x: 9, y: 9, w: 402, h: 332 }, ..Managed::default() };
        let score = |name, place| likeness(&window, name, place);
        assert!(score("Doc", at(0, 0)) > score("Other", at(10, 40)));
        assert!(score("Doc", at(10, 40)) > score("Doc", at(200, 40)) && score("Doc", window.frame) > score("Doc", at(200, 40)));
        assert_eq!(offset(&window, at(0, 0)), (10, 40), "a program that does not know its place");
        assert_eq!(offset(&window, at(10, 40)), (0, 0));
    }

    #[test]
    fn an_id_names_the_object_and_another_programs_with_its_name() {
        for (path, own, others) in [
            ("/org/a11y/atspi/accessible/42", "42", ":1.7/42"),
            ("/org/a11y/atspi/accessible/42/7", "/org/a11y/atspi/accessible/42/7", ":1.7//org/a11y/atspi/accessible/42/7"),
            // GTK 4 puts them under the app's own name.
            ("/org/gnome/TextEditor/a11y/9f_1", "/org/gnome/TextEditor/a11y/9f_1", ":1.7//org/gnome/TextEditor/a11y/9f_1"),
        ] {
            let object = Object::new(":1.7", path);
            for (app, want) in [(":1.7", own), (":1.8", others)] {
                assert_eq!(id(app, &object), want);
                assert_eq!(named(app, want), object, "{want}");
            }
        }
    }
}
