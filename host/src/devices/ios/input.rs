//! The host's input calls (a pointer at a place 0..1 each way, buttons, the wheel, keys by
//! `KeyboardEvent.code`, text) as WebDriverAgent actions. A pure state machine.
//!
//! WebDriverAgent plays a whole touch at once, so the primary button's press, moves and
//! release become one gesture when it is released: a tap, a long press or a drag, with the
//! timing the person gave it. The middle button is Home. iOS has no Back, so the secondary
//! button does nothing; a phone has no hover, so moves with nothing held do nothing.

use std::time::{Duration, Instant};

use wda::client::Button;
use wda::{Finger, Point};

/// What the device is asked to do. Touch places are 0..1 each way; the device's screen size in
/// points turns them into its coordinates (`scaled`).
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Action {
    Touch(Vec<Finger>),
    Type(String),
    Press(Button),
}

/// A drag records at most this many places; longer ones keep every n-th.
const MAX_MOVES: usize = 60;
/// A press shorter than this is held this long: XCTest misses shorter touches on some devices.
const MIN_PRESS: Duration = Duration::from_millis(50);
/// One wheel notch (100 in browser units) moves this much of the screen's height.
const NOTCH: f64 = 0.12;
const SCROLL_TIME: Duration = Duration::from_millis(250);

#[derive(Default)]
pub(super) struct Input {
    at: (f64, f64),
    /// While the primary button is down: where it went and when.
    stroke: Option<Vec<((f64, f64), Instant)>>,
    shift: bool,
    /// Control, Alt or Meta held: letters are shortcuts, which iOS does not have.
    command: bool,
}

impl Input {
    pub fn moved(&mut self, x: f64, y: f64, now: Instant) {
        self.at = (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
        if let Some(stroke) = &mut self.stroke {
            stroke.push((self.at, now));
        }
    }

    pub fn button(&mut self, button: u8, down: bool, now: Instant) -> Vec<Action> {
        match (button, down) {
            (0, true) => {
                self.stroke = Some(vec![(self.at, now)]);
                Vec::new()
            }
            (0, false) => self.stroke.take().map(|s| Action::Touch(vec![finger(&s, now)])).into_iter().collect(),
            (1, true) => vec![Action::Press(Button::Home)],
            _ => Vec::new(),
        }
    }

    /// Wheel deltas as a browser gives them: the content moves the way a finger would move it.
    pub fn wheel(&self, dx: f64, dy: f64) -> Vec<Action> {
        if dx == 0.0 && dy == 0.0 {
            return Vec::new();
        }
        let shift = |d: f64| (d / 100.0 * NOTCH).clamp(-0.6, 0.6);
        let (x, y) = self.at;
        let to = Point { x: (x - shift(dx)).clamp(0.02, 0.98), y: (y - shift(dy)).clamp(0.02, 0.98) };
        vec![Action::Touch(vec![Finger::drag(Point { x, y }, to, SCROLL_TIME)])]
    }

    pub fn key(&mut self, code: &str, down: bool) -> Vec<Action> {
        match code {
            "ShiftLeft" | "ShiftRight" => self.shift = down,
            "ControlLeft" | "ControlRight" | "AltLeft" | "AltRight" | "MetaLeft" | "MetaRight" => self.command = down,
            _ => {}
        }
        if !down || self.command {
            return Vec::new();
        }
        let button = match code {
            "BrowserHome" => Some(Button::Home),
            "AudioVolumeUp" => Some(Button::VolumeUp),
            "AudioVolumeDown" => Some(Button::VolumeDown),
            _ => None,
        };
        if let Some(b) = button {
            return vec![Action::Press(b)];
        }
        typed(code, self.shift).map(|t| vec![Action::Type(t.to_string())]).unwrap_or_default()
    }

    pub fn text(&self, text: &str) -> Vec<Action> {
        if text.is_empty() { Vec::new() } else { vec![Action::Type(text.to_string())] }
    }

    /// Lets go of everything; a touch in progress is dropped, not played.
    pub fn release_all(&mut self) {
        self.stroke = None;
        self.shift = false;
        self.command = false;
    }
}

/// What a key types on a US layout, as XCTest's typing takes it. Keys a phone keyboard does
/// not have (arrows, function keys) type nothing.
fn typed(code: &str, shift: bool) -> Option<String> {
    let special = match code {
        "Enter" | "NumpadEnter" => Some("\n"),
        "Backspace" => Some("\u{8}"),
        "Tab" => Some("\t"),
        "Space" => Some(" "),
        _ => None,
    };
    if let Some(s) = special {
        return Some(s.to_string());
    }
    let one = |s: &str| (s.len() == 1).then(|| s.as_bytes()[0]);
    if let Some(c) = code.strip_prefix("Key").and_then(one).filter(u8::is_ascii_uppercase) {
        return Some(if shift { c as char } else { c.to_ascii_lowercase() as char }.to_string());
    }
    let d = code.strip_prefix("Digit").and_then(one).filter(u8::is_ascii_digit)?;
    Some(if shift { ")!@#$%^&*(".as_bytes()[usize::from(d - b'0')] as char } else { d as char }.to_string())
}

/// A recorded press as one finger: down where it started, through each place it went with the
/// time it took, held at the end until it was released.
fn finger(stroke: &[((f64, f64), Instant)], released: Instant) -> Finger {
    let ((x, y), started) = stroke[0];
    let step = stroke.len().div_ceil(MAX_MOVES).max(1);
    let mut moves = Vec::new();
    let (mut at, mut since) = ((x, y), started);
    for &(place, when) in stroke.iter().skip(1).step_by(step) {
        if place != at {
            moves.push((Point { x: place.0, y: place.1 }, when.saturating_duration_since(since)));
            at = place;
            since = when;
        }
    }
    let held = released.saturating_duration_since(since);
    let held = if moves.is_empty() { held.max(MIN_PRESS) } else { held };
    if !held.is_zero() {
        moves.push((Point { x: at.0, y: at.1 }, held));
    }
    Finger { start: Point { x, y }, moves }
}

/// `fingers` in the device's coordinates, for a screen `w`×`h` points.
pub(super) fn scaled(fingers: &[Finger], w: f64, h: f64) -> Vec<Finger> {
    let p = |p: Point| Point { x: (p.x * w).round(), y: (p.y * h).round() };
    fingers.iter().map(|f| Finger { start: p(f.start), moves: f.moves.iter().map(|&(to, d)| (p(to), d)).collect() }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: Duration = Duration::from_millis(1);

    #[test]
    fn a_press_becomes_a_tap_a_long_press_or_a_drag() {
        let t0 = Instant::now();
        let mut input = Input::default();
        input.moved(0.5, 0.25, t0);
        assert!(input.button(0, true, t0).is_empty(), "nothing until the release");
        let tap = input.button(0, false, t0 + 10 * MS);
        assert_eq!(tap, [Action::Touch(vec![Finger::hold(Point { x: 0.5, y: 0.25 }, MIN_PRESS)])]);

        input.button(0, true, t0);
        assert_eq!(input.button(0, false, t0 + 800 * MS), [Action::Touch(vec![Finger::hold(Point { x: 0.5, y: 0.25 }, 800 * MS)])], "a long press");

        input.button(0, true, t0);
        input.moved(0.5, 0.5, t0 + 100 * MS);
        input.moved(0.5, 0.75, t0 + 300 * MS);
        let drag = input.button(0, false, t0 + 300 * MS);
        let want = Finger { start: Point { x: 0.5, y: 0.25 }, moves: vec![(Point { x: 0.5, y: 0.5 }, 100 * MS), (Point { x: 0.5, y: 0.75 }, 200 * MS)] };
        assert_eq!(drag, [Action::Touch(vec![want])]);
        assert!(input.button(0, false, t0).is_empty(), "already released");
        input.moved(0.1, 0.1, t0);
        assert!(input.stroke.is_none(), "no hover");
    }

    #[test]
    fn a_long_drag_keeps_a_bounded_number_of_places() {
        let t0 = Instant::now();
        let mut input = Input::default();
        input.button(0, true, t0);
        for i in 1..=600 {
            input.moved(i as f64 / 600.0, 0.5, t0 + i * MS);
        }
        let [Action::Touch(f)] = &input.button(0, false, t0 + 600 * MS)[..] else { panic!() };
        assert!(f[0].moves.len() <= MAX_MOVES + 1, "{}", f[0].moves.len());
    }

    #[test]
    fn buttons_keys_and_text_become_presses_and_typing() {
        let mut input = Input::default();
        assert_eq!(input.button(1, true, Instant::now()), [Action::Press(Button::Home)]);
        assert!(input.button(2, true, Instant::now()).is_empty(), "no Back on iOS");
        for (code, want) in [
            ("BrowserHome", Action::Press(Button::Home)),
            ("AudioVolumeUp", Action::Press(Button::VolumeUp)),
            ("Enter", Action::Type("\n".into())),
            ("Backspace", Action::Type("\u{8}".into())),
            ("KeyQ", Action::Type("q".into())),
            ("Digit7", Action::Type("7".into())),
        ] {
            assert_eq!(input.key(code, true), [want], "{code}");
            assert!(input.key(code, false).is_empty(), "{code}: only the press acts");
        }
        assert!(input.key("BrowserBack", true).is_empty() && input.key("ArrowLeft", true).is_empty() && input.key("F5", true).is_empty());
        input.key("ShiftLeft", true);
        assert_eq!(input.key("KeyQ", true), [Action::Type("Q".into())]);
        assert_eq!(input.key("Digit1", true), [Action::Type("!".into())]);
        input.key("ShiftLeft", false);
        input.key("MetaLeft", true);
        assert!(input.key("KeyC", true).is_empty(), "shortcuts do nothing");
        input.release_all();
        assert_eq!(input.text("héllo"), [Action::Type("héllo".into())]);
    }

    #[test]
    fn the_wheel_swipes_and_places_scale_to_points() {
        let mut input = Input::default();
        input.moved(0.5, 0.5, Instant::now());
        let [Action::Touch(f)] = &input.wheel(0.0, 300.0)[..] else { panic!() };
        assert_eq!(f[0].start, Point { x: 0.5, y: 0.5 });
        assert!((f[0].moves[0].0.y - (0.5 - 0.36)).abs() < 1e-9, "scrolling down moves the content up");
        let s = scaled(f, 390.0, 844.0);
        assert_eq!(s[0].start, Point { x: 195.0, y: 422.0 });
        assert!(input.wheel(0.0, 0.0).is_empty());
    }
}
