//! The host's input calls (a pointer or fingers at places 0..1 each way, the wheel, keys by
//! `KeyboardEvent.code`, text) as WebDriverAgent actions. A pure state machine, one for each hand.
//!
//! WebDriverAgent plays a whole gesture at once, so what the primary button or the fingers did
//! becomes one gesture when all of it is released, with the timing the person gave it: a tap, a
//! long press, a drag, a pinch. The middle button is Home. iOS has no Back, so the secondary
//! button does nothing; a phone has no hover, so moves with nothing held do nothing.
//!
//! Plain keys that type something are typed. The others (arrows, Delete, function keys) and
//! shortcuts are pressed as on a hardware keyboard, which XCTest can do since iOS 15.

use std::time::{Duration, Instant};

use wda::client::{Button, Held, KeyPress, Size};
use wda::{Finger, Point};
use wire::types::{Mods, TouchPoint};

use crate::input::keys;
use crate::input::touches::{Change, Fingers, MAX_FINGERS};

/// What the device is asked to do. Places are 0..1 each way; the screen's size as it is turned
/// makes them points (`placed`).
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Action {
    Touch(Vec<Finger>),
    /// The content under `at` moves by `by`, as a finger would move it.
    Scroll { at: Point, by: Point },
    Type(String),
    Press(Button),
    Key(KeyPress),
}

/// A finger's way is kept as at most this many places: past that every other one is dropped, but
/// never the first or the last.
const MOST_PLACES: usize = 120;
/// A press shorter than this is held this long: XCTest misses shorter touches on some devices.
const MIN_PRESS: Duration = Duration::from_millis(50);
/// One wheel notch (100 in browser units) moves this much of the screen.
const NOTCH: f64 = 0.12;
/// One scroll moves at most this much of the screen, however far the wheel turned meanwhile.
const LONGEST_SCROLL: f64 = 0.6;
const SCROLL_TIME: Duration = Duration::from_millis(250);

/// One finger (or the pointer with its button held): where it was and when.
struct Stroke {
    finger: u8,
    places: Vec<(Point, Instant)>,
    lifted: Option<Instant>,
}

impl Stroke {
    fn new(finger: u8, at: Point, now: Instant) -> Stroke {
        Stroke { finger, places: vec![(at, now)], lifted: None }
    }

    fn moved(&mut self, to: Point, now: Instant) {
        if self.places.last().is_some_and(|(at, _)| *at == to) {
            return;
        }
        if self.places.len() == MOST_PLACES {
            let mut i = 0;
            self.places.retain(|_| {
                i += 1;
                i % 2 == 1
            });
        }
        self.places.push((to, now));
    }

    /// As WebDriverAgent plays it, in a gesture that began at `began` and ended at `now`: down
    /// where it started, through each place with the time it took, held until it was lifted.
    fn finger(&self, began: Instant, now: Instant) -> Finger {
        let (start, down) = self.places[0];
        let mut moves: Vec<(Point, Duration)> = self.places.windows(2).map(|w| (w[1].0, w[1].1.saturating_duration_since(w[0].1))).collect();
        let (end, arrived) = self.places[self.places.len() - 1];
        let held = self.lifted.unwrap_or(now).saturating_duration_since(arrived);
        let held = if moves.is_empty() { held.max(MIN_PRESS) } else { held };
        if !held.is_zero() {
            moves.push((end, held));
        }
        Finger { after: down.saturating_duration_since(began), start, moves }
    }
}

/// The strokes of one gesture as an action; None without any.
fn gesture(strokes: &[Stroke], now: Instant) -> Option<Action> {
    let began = strokes.iter().map(|s| s.places[0].1).min()?;
    Some(Action::Touch(strokes.iter().map(|s| s.finger(began, now)).collect()))
}

#[derive(Default)]
pub(super) struct Input {
    /// Where the pointer is.
    at: Point,
    /// The primary button's stroke while it is down.
    stroke: Option<Stroke>,
    fingers: Fingers,
    /// What the fingers did since the first one went down.
    strokes: Vec<Stroke>,
    held: Held,
}

impl Input {
    pub fn moved(&mut self, x: f64, y: f64, now: Instant) {
        self.at = Point { x: x.clamp(0.0, 1.0), y: y.clamp(0.0, 1.0) };
        if let Some(stroke) = &mut self.stroke {
            stroke.moved(self.at, now);
        }
    }

    pub fn button(&mut self, button: u8, down: bool, now: Instant) -> Option<Action> {
        match (button, down) {
            (0, true) => {
                self.stroke = Some(Stroke::new(0, self.at, now));
                None
            }
            (0, false) => gesture(self.stroke.take().as_slice(), now),
            (1, true) => Some(Action::Press(Button::Home)),
            _ => None,
        }
    }

    /// Every finger down now. The gesture is played once all are lifted.
    pub fn touch(&mut self, points: Vec<TouchPoint>, now: Instant) -> Option<Action> {
        let lifted = points.is_empty();
        for (change, p) in self.fingers.take(points) {
            let at = Point { x: p.x, y: p.y };
            if change == Change::Down {
                if self.strokes.len() < MAX_FINGERS {
                    self.strokes.push(Stroke::new(p.id, at, now));
                }
                continue;
            }
            let Some(stroke) = self.strokes.iter_mut().find(|s| s.finger == p.id && s.lifted.is_none()) else { continue };
            match change {
                Change::Up => stroke.lifted = Some(now),
                _ => stroke.moved(at, now),
            }
        }
        if !lifted {
            return None;
        }
        gesture(&std::mem::take(&mut self.strokes), now)
    }

    /// Wheel deltas as a browser gives them.
    pub fn wheel(&self, dx: f64, dy: f64) -> Option<Action> {
        let by = |d: f64| -d / 100.0 * NOTCH;
        (dx != 0.0 || dy != 0.0).then(|| Action::Scroll { at: self.at, by: Point { x: by(dx), y: by(dy) } })
    }

    pub fn key(&mut self, code: &str, down: bool) -> Option<Action> {
        let modifier = match code {
            _ if keys::SHIFT.contains(&code) => Some(&mut self.held.shift),
            _ if keys::CONTROL.contains(&code) => Some(&mut self.held.control),
            _ if keys::ALT.contains(&code) => Some(&mut self.held.option),
            _ if keys::META.contains(&code) => Some(&mut self.held.command),
            _ => None,
        };
        if let Some(held) = modifier {
            *held = down;
            return None;
        }
        if !down {
            return None;
        }
        let button = match code {
            "BrowserHome" => Some(Button::Home),
            "AudioVolumeUp" => Some(Button::VolumeUp),
            "AudioVolumeDown" => Some(Button::VolumeDown),
            _ => None,
        };
        if let Some(button) = button {
            return Some(Action::Press(button));
        }
        let named = named(code);
        let shortcut = Held { shift: false, ..self.held } != Held::default() || (self.held.shift && named.is_some());
        if !shortcut {
            let typed = match code {
                "Enter" | "NumpadEnter" => Some('\n'),
                "Backspace" => Some('\u{8}'),
                "Tab" => Some('\t'),
                _ => keys::typed(code, self.held.shift),
            };
            if let Some(typed) = typed {
                return Some(Action::Type(typed.into()));
            }
        }
        let key = named.or_else(|| keys::typed(code, false).map(String::from))?;
        Some(Action::Key(KeyPress { key, held: self.held }))
    }

    /// A character of the browser's own layout; with Control or Command it is a shortcut. Alt
    /// (and AltGr, which is Control and Alt) already made the character what it is.
    pub fn char(&self, ch: &str, mods: &Mods) -> Option<Action> {
        if !mods.meta && (mods.alt || !mods.ctrl) {
            return self.text(ch);
        }
        Some(Action::Key(KeyPress { key: ch.to_lowercase(), held: held(mods) })).filter(|_| ch.chars().count() == 1)
    }

    pub fn text(&self, text: &str) -> Option<Action> {
        (!text.is_empty()).then(|| Action::Type(text.to_string()))
    }

    /// The modifiers as the browser has them.
    pub fn sync(&mut self, mods: &Mods) {
        self.held = held(mods);
    }

    /// Lets go of everything; a gesture in progress is dropped, not played.
    pub fn release_all(&mut self) {
        *self = Input { at: self.at, ..Input::default() };
    }
}

fn held(mods: &Mods) -> Held {
    Held { shift: mods.shift, control: mods.ctrl, option: mods.alt, command: mods.meta }
}

/// XCTest's name (`XCUIKeyboardKey…`) for a key that is not a character.
fn named(code: &str) -> Option<String> {
    let name = match code {
        "Enter" => "Return",
        "NumpadEnter" => "Enter",
        "Backspace" => "Delete",
        "Delete" => "ForwardDelete",
        "ArrowUp" => "UpArrow",
        "ArrowDown" => "DownArrow",
        "ArrowLeft" => "LeftArrow",
        "ArrowRight" => "RightArrow",
        "Tab" | "Escape" | "Home" | "End" | "PageUp" | "PageDown" => code,
        _ => {
            let number: u8 = code.strip_prefix('F')?.parse().ok()?;
            return (1..=19).contains(&number).then(|| format!("XCUIKeyboardKey{code}"));
        }
    };
    Some(format!("XCUIKeyboardKey{name}"))
}

/// `fingers` in points, for a screen of `size`.
pub(super) fn placed(fingers: &[Finger], size: Size) -> Vec<Finger> {
    let p = |p: Point| Point { x: (p.x * size.width).round(), y: (p.y * size.height).round() };
    fingers.iter().map(|f| Finger { after: f.after, start: p(f.start), moves: f.moves.iter().map(|&(to, d)| (p(to), d)).collect() }).collect()
}

/// The finger that scrolls: from `at`, as far as the screen and one scroll go.
pub(super) fn scrolling(at: Point, by: Point) -> Finger {
    let to = |at: f64, by: f64| (at + by.clamp(-LONGEST_SCROLL, LONGEST_SCROLL)).clamp(0.02, 0.98);
    Finger::drag(at, Point { x: to(at.x, by.x), y: to(at.y, by.y) }, SCROLL_TIME)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: Duration = Duration::from_millis(1);
    const NONE: Mods = Mods { shift: false, ctrl: false, alt: false, meta: false };

    fn p(x: f64, y: f64) -> Point {
        Point { x, y }
    }

    /// What the pointer does between pressing at (0.5, 0.25) and releasing, in ms from the press.
    #[test]
    fn a_press_becomes_a_tap_a_long_press_or_a_drag() {
        let at = p(0.5, 0.25);
        for (label, places, released, moves) in [
            ("a tap", vec![], 10, vec![(at, MIN_PRESS)]),
            ("a long press", vec![], 800, vec![(at, 800 * MS)]),
            ("a drag", vec![(p(0.5, 0.5), 100), (p(0.5, 0.75), 300)], 300, vec![(p(0.5, 0.5), 100 * MS), (p(0.5, 0.75), 200 * MS)]),
            ("a drag held at its end", vec![(p(0.5, 0.5), 100), (p(0.5, 0.5), 200)], 600, vec![(p(0.5, 0.5), 100 * MS), (p(0.5, 0.5), 500 * MS)]),
        ] {
            let t0 = Instant::now();
            let mut input = Input::default();
            input.moved(at.x, at.y, t0);
            assert_eq!(input.button(0, true, t0), None, "{label}: nothing until the release");
            for (to, ms) in places {
                input.moved(to.x, to.y, t0 + ms * MS);
            }
            let want = Finger { after: Duration::ZERO, start: at, moves };
            assert_eq!(input.button(0, false, t0 + released * MS), Some(Action::Touch(vec![want])), "{label}");
            assert_eq!(input.button(0, false, t0), None, "{label}: already released");
        }
    }

    #[test]
    fn a_long_drag_keeps_a_bounded_number_of_places_and_both_ends() {
        for moves in [MOST_PLACES as u32, 600, 1237] {
            let t0 = Instant::now();
            let mut input = Input::default();
            input.button(0, true, t0);
            for i in 1..=moves {
                input.moved(f64::from(i) / f64::from(moves), 0.5, t0 + i * MS);
            }
            let Some(Action::Touch(f)) = input.button(0, false, t0 + moves * MS) else { panic!() };
            assert!(f[0].moves.len() <= MOST_PLACES, "{}", f[0].moves.len());
            assert_eq!((f[0].start, f[0].moves.last().unwrap().0), (p(0.0, 0.0), p(1.0, 0.5)));
            assert_eq!(f[0].moves.iter().map(|m| m.1).sum::<Duration>(), moves * MS, "it takes as long as it took");
        }
    }

    #[test]
    fn fingers_play_together_once_all_are_lifted() {
        let t0 = Instant::now();
        let at = |id: u8, x: f64| TouchPoint { id, x, y: 0.5 };
        let mut input = Input::default();
        for (ms, fingers) in [(0, vec![at(1, 0.4)]), (100, vec![at(1, 0.4), at(2, 0.6)]), (300, vec![at(1, 0.2), at(2, 0.8)]), (350, vec![at(2, 0.8)])] {
            assert_eq!(input.touch(fingers, t0 + ms * MS), None, "{ms} ms");
        }
        let first = Finger { after: Duration::ZERO, start: p(0.4, 0.5), moves: vec![(p(0.2, 0.5), 300 * MS), (p(0.2, 0.5), 50 * MS)] };
        let second = Finger { after: 100 * MS, start: p(0.6, 0.5), moves: vec![(p(0.8, 0.5), 200 * MS), (p(0.8, 0.5), 100 * MS)] };
        assert_eq!(input.touch(vec![], t0 + 400 * MS), Some(Action::Touch(vec![first, second])));
        assert_eq!(input.touch(vec![], t0), None, "nothing is played twice");

        input.touch(vec![at(1, 0.4)], t0);
        input.release_all();
        assert_eq!(input.touch(vec![], t0), None, "a dropped gesture is not played");
    }

    #[test]
    fn keys_are_typed_or_pressed_as_on_a_hardware_keyboard() {
        let typed = |t: &str| Some(Action::Type(t.into()));
        let none = Held::default();
        let shift = Held { shift: true, ..none };
        let command = Held { command: true, ..none };
        let pressed = |key: &str, held: Held| Some(Action::Key(KeyPress { key: key.into(), held }));
        for (modifiers, code, want) in [
            (&[][..], "BrowserHome", Some(Action::Press(Button::Home))),
            (&[], "AudioVolumeUp", Some(Action::Press(Button::VolumeUp))),
            (&[], "Enter", typed("\n")),
            (&[], "Backspace", typed("\u{8}")),
            (&[], "KeyQ", typed("q")),
            (&["ShiftLeft"], "KeyQ", typed("Q")),
            (&["ShiftRight"], "Digit1", typed("!")),
            (&[], "ArrowLeft", pressed("XCUIKeyboardKeyLeftArrow", none)),
            (&[], "Delete", pressed("XCUIKeyboardKeyForwardDelete", none)),
            (&[], "F5", pressed("XCUIKeyboardKeyF5", none)),
            (&["ShiftLeft"], "ArrowLeft", pressed("XCUIKeyboardKeyLeftArrow", shift)),
            (&["ShiftLeft"], "Tab", pressed("XCUIKeyboardKeyTab", shift)),
            (&["MetaLeft"], "KeyC", pressed("c", command)),
            (&["MetaLeft", "ShiftLeft"], "KeyZ", pressed("z", Held { shift: true, ..command })),
            (&["ControlLeft", "AltRight"], "Backspace", pressed("XCUIKeyboardKeyDelete", Held { control: true, option: true, ..none })),
            (&[], "F20", None),
            (&[], "BrowserBack", None),
        ] {
            let mut input = Input::default();
            for m in modifiers {
                assert_eq!(input.key(m, true), None);
            }
            assert_eq!(input.key(code, true), want, "{modifiers:?} {code}");
            assert_eq!(input.key(code, false), None, "{code}: only the press acts");
            for m in modifiers {
                input.key(m, false);
            }
            assert_eq!(input.held, none, "{modifiers:?}");
        }
        let input = Input::default();
        assert_eq!(input.char("é", &NONE), typed("é"));
        assert_eq!(input.char("@", &Mods { ctrl: true, alt: true, ..NONE }), typed("@"), "AltGr");
        assert_eq!(input.char("C", &Mods { meta: true, ..NONE }), pressed("c", command));
        assert_eq!(input.text(""), None);
        assert_eq!(Input::default().button(1, true, Instant::now()), Some(Action::Press(Button::Home)));
        assert_eq!(Input::default().button(2, true, Instant::now()), None, "no Back on iOS");
    }

    #[test]
    fn modifiers_follow_the_browser() {
        let mut input = Input::default();
        input.sync(&Mods { ctrl: true, ..NONE });
        assert!(matches!(input.key("KeyA", true), Some(Action::Key(_))));
        input.sync(&NONE);
        assert!(matches!(input.key("KeyA", true), Some(Action::Type(_))));
    }

    #[test]
    fn the_wheel_moves_the_content_within_the_screen() {
        let mut input = Input::default();
        input.moved(0.5, 0.5, Instant::now());
        assert_eq!(input.wheel(0.0, 0.0), None);
        for (dx, dy, to) in [(0.0, 300.0, p(0.5, 0.14)), (0.0, -100.0, p(0.5, 0.62)), (100.0, 0.0, p(0.38, 0.5)), (0.0, 5000.0, p(0.5, 0.02))] {
            let Some(Action::Scroll { at, by }) = input.wheel(dx, dy) else { panic!() };
            let f = scrolling(at, by);
            assert_eq!(f.start, p(0.5, 0.5));
            assert!((f.moves[0].0.x - to.x).abs() < 1e-9 && (f.moves[0].0.y - to.y).abs() < 1e-9, "{dx} {dy}: {f:?}");
        }
        let f = &placed(&[scrolling(p(0.5, 0.5), p(0.0, -0.25))], Size { width: 390.0, height: 844.0 })[0];
        assert_eq!((f.start, f.moves[0].0), (p(195.0, 422.0), p(195.0, 211.0)));
    }
}
