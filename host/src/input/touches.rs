//! Fingers on a proxied or Android device's touch screen. A `touch` message names every finger
//! that is down, so nothing is lost when two are merged; [`Fingers`] tells what changed since the
//! last one, which is what each device is told.

use wire::types::TouchPoint;

/// More fingers than a hand has are not a gesture.
pub const MAX_FINGERS: usize = 10;

/// `points` with every place inside the picture; None when they are not one set of fingers.
pub fn checked(mut points: Vec<TouchPoint>) -> Option<Vec<TouchPoint>> {
    let mut seen = [false; 256];
    if points.len() > MAX_FINGERS || points.iter().any(|p| std::mem::replace(&mut seen[usize::from(p.id)], true)) {
        return None;
    }
    for p in &mut points {
        (p.x, p.y) = (super::unit(p.x), super::unit(p.y));
    }
    Some(points)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Down,
    Move,
    Up,
}

/// The fingers down now.
#[derive(Default)]
pub struct Fingers(Vec<TouchPoint>);

impl Fingers {
    /// Takes the fingers down now and says what changed, in the order a touch screen reports it:
    /// lifted ones where they last were, then moved ones, then new ones.
    pub fn take(&mut self, now: Vec<TouchPoint>) -> Vec<(Change, TouchPoint)> {
        let before = std::mem::replace(&mut self.0, now);
        let find = |list: &[TouchPoint], id: u8| list.iter().find(|p| p.id == id).cloned();
        let mut changes: Vec<_> = before.iter().filter(|p| find(&self.0, p.id).is_none()).map(|p| (Change::Up, p.clone())).collect();
        changes.extend(self.0.iter().filter(|p| find(&before, p.id).is_some_and(|old| old != **p)).map(|p| (Change::Move, p.clone())));
        changes.extend(self.0.iter().filter(|p| find(&before, p.id).is_none()).map(|p| (Change::Down, p.clone())));
        changes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(id: u8, x: f64, y: f64) -> TouchPoint {
        TouchPoint { id, x, y }
    }

    #[test]
    fn what_changed_follows_from_the_fingers_down() {
        let mut fingers = Fingers::default();
        for (now, want) in [
            (vec![at(0, 0.5, 0.5)], vec![(Change::Down, at(0, 0.5, 0.5))]),
            (vec![at(0, 0.5, 0.5)], vec![]),
            (vec![at(0, 0.4, 0.5), at(1, 0.6, 0.5)], vec![(Change::Move, at(0, 0.4, 0.5)), (Change::Down, at(1, 0.6, 0.5))]),
            (vec![at(1, 0.7, 0.5)], vec![(Change::Up, at(0, 0.4, 0.5)), (Change::Move, at(1, 0.7, 0.5))]),
            (vec![], vec![(Change::Up, at(1, 0.7, 0.5))]),
        ] {
            assert_eq!(fingers.take(now), want);
        }
        assert_eq!(fingers.take(vec![]), []);
    }

    #[test]
    fn a_message_that_is_not_one_set_of_fingers_is_refused() {
        assert_eq!(checked(vec![at(3, -1.0, f64::NAN), at(4, 2.0, 0.5)]), Some(vec![at(3, 0.0, 0.0), at(4, 1.0, 0.5)]));
        assert_eq!(checked(vec![at(3, 0.1, 0.1), at(3, 0.2, 0.2)]), None, "one finger twice");
        assert_eq!(checked((0..=MAX_FINGERS as u8).map(|i| at(i, 0.5, 0.5)).collect()), None);
    }
}
