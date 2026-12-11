use super::{Decision, Input, Sample, Strategy};
use std::time::{Duration, Instant};

const FALL_AFTER: Duration = Duration::from_secs(2);
const RISE_AFTER: Duration = Duration::from_secs(5);
const RESET_GAP: Duration = Duration::from_secs(1);

#[derive(Default)]
pub(super) struct Loss {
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
            Input::Link { loss, .. } => {
                let growing = self.queue > self.last_queue;
                self.last_queue = self.queue;
                let congested = self.held_since.is_some_and(|at| now.duration_since(at) > RESET_GAP);
                let direction = if congested || loss.is_some_and(|loss| loss > 0.10) { Some(false) }
                    else if !growing && loss.is_some_and(|loss| loss < 0.02) { Some(true) }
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
        let link = |loss| Input::Link { loss: Some(loss), rtt: None, sent: 0 };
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
}
