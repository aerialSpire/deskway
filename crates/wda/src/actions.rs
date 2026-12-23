//! Touch gestures as W3C WebDriver pointer actions. Every gesture is a set of fingers, each
//! pressing at a point, moving through further points and lifting; WebDriverAgent plays the
//! fingers together, which gives multi-finger gestures.

use std::time::Duration;

use serde_json::{json, Value};

/// A point in the screen's coordinate space (points, not pixels), origin at the top left.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// One finger: `after` the gesture began it presses at `start`, then moves to each point in turn,
/// each move taking its duration, and lifts. A move to the point it is already at holds the
/// finger still.
#[derive(Debug, Clone, PartialEq)]
pub struct Finger {
    pub after: Duration,
    pub start: Point,
    pub moves: Vec<(Point, Duration)>,
}

/// How long a tap holds the finger down. XCTest reads a press with no duration as no touch on
/// some devices; Appium's clients use the same short hold.
pub const TAP_HOLD: Duration = Duration::from_millis(50);

impl Finger {
    pub fn tap(at: Point) -> Self {
        Self { after: Duration::ZERO, start: at, moves: vec![(at, TAP_HOLD)] }
    }

    pub fn drag(from: Point, to: Point, duration: Duration) -> Self {
        Self { after: Duration::ZERO, start: from, moves: vec![(to, duration)] }
    }

    fn duration(&self) -> Duration {
        self.after + self.moves.iter().map(|&(_, d)| d).sum::<Duration>()
    }
}

/// How long WebDriverAgent takes to play `fingers`: until the last one lifts.
pub(crate) fn duration(fingers: &[Finger]) -> Duration {
    fingers.iter().map(Finger::duration).max().unwrap_or_default()
}

/// The body of `POST /session/:id/actions` for `fingers` touching together. WebDriverAgent takes
/// places relative to the app in front, whose top left corner is at `origin` on the screen.
pub(crate) fn body(fingers: &[Finger], origin: Point) -> Value {
    let to_move = |to: Point, ms: u64| json!({"type": "pointerMove", "duration": ms, "x": to.x - origin.x, "y": to.y - origin.y});
    let pause = |ms: u64| json!({"type": "pause", "duration": ms});
    let sources: Vec<Value> = fingers
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let mut steps = Vec::new();
            if !f.after.is_zero() {
                steps.push(pause(f.after.as_millis() as u64));
            }
            steps.push(to_move(f.start, 0));
            steps.push(json!({"type": "pointerDown", "button": 0}));
            let mut at = f.start;
            for &(to, duration) in &f.moves {
                let ms = duration.as_millis() as u64;
                steps.push(if to == at { pause(ms) } else { to_move(to, ms) });
                at = to;
            }
            steps.push(json!({"type": "pointerUp", "button": 0}));
            json!({
                "type": "pointer",
                "id": format!("finger{}", i + 1),
                "parameters": {"pointerType": "touch"},
                "actions": steps,
            })
        })
        .collect();
    json!({ "actions": sources })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingers_become_pointers_that_start_move_and_lift_in_their_own_time() {
        let ms = Duration::from_millis;
        let p = |x: f64, y: f64| Point { x, y };
        let second = Finger { after: ms(120), start: p(30.0, 40.0), moves: vec![(p(30.0, 90.0), ms(200)), (p(30.0, 90.0), ms(80))] };
        let fingers = [Finger::tap(p(10.0, 20.0)), second];
        assert_eq!(
            body(&fingers, p(4.0, 5.0)),
            json!({"actions": [
                {"type": "pointer", "id": "finger1", "parameters": {"pointerType": "touch"}, "actions": [
                    {"type": "pointerMove", "duration": 0, "x": 6.0, "y": 15.0},
                    {"type": "pointerDown", "button": 0},
                    {"type": "pause", "duration": 50},
                    {"type": "pointerUp", "button": 0},
                ]},
                {"type": "pointer", "id": "finger2", "parameters": {"pointerType": "touch"}, "actions": [
                    {"type": "pause", "duration": 120},
                    {"type": "pointerMove", "duration": 0, "x": 26.0, "y": 35.0},
                    {"type": "pointerDown", "button": 0},
                    {"type": "pointerMove", "duration": 200, "x": 26.0, "y": 85.0},
                    {"type": "pause", "duration": 80},
                    {"type": "pointerUp", "button": 0},
                ]},
            ]})
        );
        assert_eq!(duration(&fingers), ms(400));
    }
}
