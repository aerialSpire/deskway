use std::collections::VecDeque;
use std::time::Duration;

const SAMPLES: usize = 8;
const HEALTHY_FACTOR: f64 = 1.5;
const HEALTHY_SLACK: Duration = Duration::from_millis(50);

#[derive(Default)]
pub(super) struct RoundTripFloor {
    recent: VecDeque<Duration>,
    baseline: Option<Duration>,
}

pub(super) struct Reading {
    floor: Duration,
    baseline: Duration,
}

impl RoundTripFloor {
    /// The second lowest sample ignores an unusually short round trip. A growing queue
    /// raises the floor, even when the other samples vary.
    pub(super) fn observe(&mut self, rtt: Option<Duration>) -> Option<Reading> {
        let rtt = rtt?;
        if self.recent.len() == SAMPLES { self.recent.pop_front(); }
        self.recent.push_back(rtt);
        if self.recent.len() < 3 { return None; }
        let mut sorted: Vec<_> = self.recent.iter().copied().collect();
        sorted.sort_unstable();
        let floor = sorted[1];
        let baseline = self.baseline.map_or(floor, |base| base.min(floor));
        self.baseline = Some(baseline);
        Some(Reading { floor, baseline })
    }
}

impl Reading {
    pub(super) fn healthy(&self) -> bool {
        self.floor <= self.baseline.mul_f64(HEALTHY_FACTOR) + HEALTHY_SLACK
    }

    pub(super) fn exceeds_baseline(&self, slack: Duration) -> bool {
        self.floor - self.baseline > slack
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_floor_ignores_a_short_outlier_and_forgets_samples_but_retains_the_baseline() {
        let mut tracker = RoundTripFloor::default();
        let ms = Duration::from_millis;
        assert!(tracker.observe(Some(ms(1))).is_none());
        assert!(tracker.observe(Some(ms(40))).is_none());
        let first = tracker.observe(Some(ms(240))).unwrap();
        assert_eq!((first.floor, first.baseline), (ms(40), ms(40)));
        assert!(tracker.observe(None).is_none());
        for _ in 0..6 { tracker.observe(Some(ms(190))); }
        let queued = tracker.observe(Some(ms(190))).unwrap();
        assert_eq!((queued.floor, queued.baseline), (ms(190), ms(40)));
        assert!(!queued.healthy());
        assert!(!queued.exceeds_baseline(ms(150)));
    }
}
