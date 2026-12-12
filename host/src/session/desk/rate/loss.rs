use super::{Decision, Input, Sample, Strategy, round_trip::RoundTripFloor};
use std::time::{Duration, Instant};

const FALL_AFTER: Duration = Duration::from_secs(2);
const RISE_AFTER: Duration = Duration::from_secs(5);
const RESET_GAP: Duration = Duration::from_secs(1);
const QUEUE_SLACK: Duration = Duration::from_millis(150);

#[derive(Default)]
pub(super) struct Loss {
    round_trip: RoundTripFloor,
    held_since: Option<Instant>,
    queue: usize,
    last_queue: usize,
    streak: Option<(bool, Instant)>,
    reset_at: Option<Instant>,
}

impl Strategy for Loss {
    fn update(&mut self, sample: Sample<'_>) -> Decision {
        let Sample { input, now, trusted, estimate, ceiling, held } = sample;
        let mut rate = trusted.clamp(1, ceiling.max(1));
        match *input {
            Input::Queue { bytes, .. } => {
                self.queue = bytes;
                if held { self.held_since.get_or_insert(now); }
                else { self.held_since = None; }
            }
            Input::Link { loss, rtt } => {
                let round_trip = self.round_trip.observe(rtt);
                let growing = self.queue > self.last_queue;
                self.last_queue = self.queue;
                let held = self.held_since.is_some_and(|at| now.duration_since(at) > RESET_GAP);
                let queued = round_trip.as_ref().is_some_and(|sample| sample.exceeds_baseline(QUEUE_SLACK));
                let direction = if held || queued || loss.is_some_and(|loss| loss > 0.10) { Some(false) }
                    else if !growing && round_trip.is_some_and(|sample| sample.healthy()) && loss.is_some_and(|loss| loss < 0.02) { Some(true) }
                    else { None };
                if direction != self.streak.map(|(rise, _)| rise) {
                    self.streak = direction.map(|rise| (rise, now));
                }
                if let Some((rise, at)) = self.streak {
                    let after = if rise { RISE_AFTER } else { FALL_AFTER };
                    if now.duration_since(at) >= after {
                        let (num, den) = if rise { (5, 4) } else { (7, 10) };
                        rate = (u64::from(rate) * num / den).clamp(1, u64::from(ceiling.max(1))) as u32;
                        self.streak = Some((rise, now));
                    }
                }
            }
            _ => {}
        }
        let trust = (rate != trusted).then_some(rate);
        let check = trust.is_some() || matches!(input, Input::Estimate(_) | Input::Link { .. } | Input::Strategy(_));
        let drift = estimate.abs_diff(rate) > rate / 10;
        let due = self.reset_at.is_none_or(|at| now.duration_since(at) >= RESET_GAP);
        let reset = (check && drift && due).then(|| {
            self.reset_at = Some(now);
            rate
        });
        Decision { trust, reset }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::desk::rate::{Action, Rate, RateStrategy};

    #[test]
    fn follows_loss_and_queue_instead_of_the_delay_estimate() {
        let mut rate = Rate::default();
        let now = Instant::now();
        let sec = Duration::from_secs;
        let link = |loss| Input::Link { loss: Some(loss), rtt: Some(Duration::from_millis(40)) };
        rate.handle(Input::Ceiling(2_000_000), now);
        rate.handle(Input::Strategy(RateStrategy::Loss), now);
        assert_eq!(rate.trusted, 2_000_000);
        assert!(!rate.handle(Input::Estimate(200_000), now).iter().any(|a| matches!(a, Action::Video(_))));
        assert_eq!(rate.handle(Input::Estimate(200_000), now + sec(1)), [Action::Reset(2_000_000)]);
        rate.handle(link(0.12), now + sec(1));
        rate.handle(link(0.12), now + sec(2));
        assert_eq!(rate.trusted, 2_000_000);
        rate.handle(link(0.12), now + sec(3));
        assert_eq!(rate.trusted, 1_400_000);
        for t in 4..=9 { rate.handle(link(0.01), now + sec(t)); }
        assert_eq!(rate.trusted, 1_750_000);

        for t in 10..=14 {
            rate.handle(Input::Queue { bytes: t as usize * 100_000, oldest: sec(0) }, now + sec(t));
            rate.handle(link(0.01), now + sec(t));
        }
        assert_eq!(rate.trusted, 1_225_000);
    }

    #[test]
    fn sustained_round_trip_growth_counts_as_loss_but_jitter_does_not() {
        let mut rate = Rate::default();
        let now = Instant::now();
        rate.handle(Input::Ceiling(2_000_000), now);
        rate.handle(Input::Strategy(RateStrategy::Loss), now);
        let link = |rate: &mut Rate, t, loss, rtt| {
            rate.handle(Input::Link { loss: Some(loss), rtt: Some(Duration::from_millis(rtt)) }, now + Duration::from_secs(t));
        };

        for t in 0..=12 { link(&mut rate, t, 0.0, if t % 2 == 0 { 40 } else { 250 }); }
        assert_eq!(rate.trusted, 2_000_000);

        for t in 13..=15 { link(&mut rate, t, 0.11, 40); }
        assert_eq!(rate.trusted, 1_400_000);
        for t in 16..=23 { link(&mut rate, t, 0.05, 130); }
        for t in 24..=30 { link(&mut rate, t, 0.0, 130); }
        assert_eq!(rate.trusted, 1_400_000, "above the healthy limit, below congestion");

        for t in 31..=39 {
            link(&mut rate, t, 0.0, 191);
            assert_eq!(rate.trusted, if t < 39 { 1_400_000 } else { 980_000 });
        }
    }
}
