//! Touch gestures as W3C WebDriver pointer actions. Every gesture is a set of fingers, each
//! pressing at a point, moving through further points and lifting; WebDriverAgent plays the
//! fingers together, which gives multi-finger gestures.

use std::time::Duration;

use serde_json::{json, Value};

/// A point in the screen's coordinate space (points, not pixels), origin at the top left.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// One finger: it presses at `start`, then moves to each point in turn, each move taking its
/// duration, and lifts. A move to the point it is already at holds the finger still.
#[derive(Debug, Clone, PartialEq)]
pub struct Finger {
    pub start: Point,
    pub moves: Vec<(Point, Duration)>,
}

/// How long a tap holds the finger down. XCTest reads a press with no duration as no touch on
/// some devices; Appium's clients use the same short hold.
const TAP_HOLD: Duration = Duration::from_millis(50);

impl Finger {
    pub fn tap(at: Point) -> Self {
        Self::hold(at, TAP_HOLD)
    }

    pub fn hold(at: Point, duration: Duration) -> Self {
        Self { start: at, moves: vec![(at, duration)] }
    }

    pub fn drag(from: Point, to: Point, duration: Duration) -> Self {
        Self { start: from, moves: vec![(to, duration)] }
    }
}

/// Two fingers moving apart (`to_distance` greater) or together around `center`, horizontally.
pub fn pinch(center: Point, from_distance: f64, to_distance: f64, duration: Duration) -> [Finger; 2] {
    let at = |d: f64| (Point { x: center.x - d / 2.0, y: center.y }, Point { x: center.x + d / 2.0, y: center.y });
    let (a0, b0) = at(from_distance);
    let (a1, b1) = at(to_distance);
    [Finger::drag(a0, a1, duration), Finger::drag(b0, b1, duration)]
}

/// The body of `POST /session/:id/actions` for `fingers` touching together.
pub fn body(fingers: &[Finger]) -> Value {
    let sources: Vec<Value> = fingers
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let mut steps = vec![
                json!({"type": "pointerMove", "duration": 0, "x": f.start.x, "y": f.start.y}),
                json!({"type": "pointerDown", "button": 0}),
            ];
            let mut at = f.start;
            for &(to, duration) in &f.moves {
                let ms = duration.as_millis() as u64;
                steps.push(if to == at {
                    json!({"type": "pause", "duration": ms})
                } else {
                    json!({"type": "pointerMove", "duration": ms, "x": to.x, "y": to.y})
                });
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

    const P: Point = Point { x: 10.0, y: 20.0 };

    #[test]
    fn a_tap_presses_holds_and_lifts_one_finger() {
        assert_eq!(
            body(&[Finger::tap(P)]),
            json!({"actions": [{
                "type": "pointer", "id": "finger1", "parameters": {"pointerType": "touch"},
                "actions": [
                    {"type": "pointerMove", "duration": 0, "x": 10.0, "y": 20.0},
                    {"type": "pointerDown", "button": 0},
                    {"type": "pause", "duration": 50},
                    {"type": "pointerUp", "button": 0},
                ],
            }]})
        );
    }

    #[test]
    fn a_drag_moves_over_its_duration() {
        let steps = &body(&[Finger::drag(P, Point { x: 10.0, y: 300.0 }, Duration::from_millis(400))])["actions"][0]["actions"];
        assert_eq!(steps[2], json!({"type": "pointerMove", "duration": 400, "x": 10.0, "y": 300.0}));
    }

    #[test]
    fn a_pinch_is_two_fingers_moving_symmetrically() {
        let b = body(&pinch(Point { x: 100.0, y: 200.0 }, 40.0, 200.0, Duration::from_millis(300)));
        let sources = b["actions"].as_array().unwrap();
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[1]["id"], "finger2");
        assert_eq!(sources[0]["actions"][0]["x"], 80.0);
        assert_eq!(sources[1]["actions"][0]["x"], 120.0);
        assert_eq!(sources[0]["actions"][2]["x"], 0.0);
        assert_eq!(sources[1]["actions"][2]["x"], 200.0);
    }
}
