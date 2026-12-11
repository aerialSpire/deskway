use super::{Decision, Input, Sample, Strategy};
use std::collections::VecDeque;
use std::time::{Duration, Instant};

// The guard. The link is healthy while it loses less than `MAX_LOSS` and its round-trip floor
// stays within `RTT_FACTOR` times the lowest floor seen plus `RTT_SLACK`. What waits here to be
// sent says nothing about the link: a low estimate makes it wait. Each round-trip sample is one packet's, so jitter scatters them and an odd one is
// far too low; a queue building up raises them all. The floor is the second lowest of the
// last `RTT_SAMPLES`, known once there are three.
const MAX_LOSS: f32 = 0.05;
const RTT_FACTOR: f64 = 1.5;
const RTT_SLACK: Duration = Duration::from_millis(50);
const RTT_SAMPLES: usize = 8;
/// An estimate is trusted once it has held this long on a healthy link while in use: this
/// computer sending at least `IN_USE` of it. An estimate nothing tests (a still screen) proves
/// nothing about the link.
const IN_USE: u32 = u32::MAX;
const TRUST_AFTER: Duration = Duration::from_secs(5);
/// Healthy this long before the estimate is put back.
const SETTLE: Duration = Duration::from_secs(2);
/// A link turning unhealthy this soon after a reset proves the reset wrong.
const PROOF: Duration = Duration::from_secs(5);
/// Between resets: `MIN_WAIT`, doubled after each wrong one up to `MAX_WAIT`, and back to
/// `MIN_WAIT` once a reset has been followed by `FORGIVE` healthy.
const MIN_WAIT: Duration = Duration::from_secs(10);
const MAX_WAIT: Duration = Duration::from_secs(120);
const FORGIVE: Duration = Duration::from_secs(30);

/// Puts back half of the highest estimate held on a healthy link.
pub(super) struct Guard {
    /// The last round-trip samples, and the lowest floor seen.
    rtts: VecDeque<Duration>,
    baseline: Option<Duration>,
    /// What the last statistics said: little loss and no grown round trip.
    link_ok: bool,
    /// Bytes sent so far and when, and the rate since the statistics before.
    sent: Option<(u64, Instant)>,
    sending: u32,
    healthy_since: Option<Instant>,
    /// The estimates while healthy, over the last `TRUST_AFTER`, and since when they count:
    /// healthy since then and no reset since.
    recent: VecDeque<(Instant, u32)>,
    counted_since: Option<Instant>,
    /// The highest estimate that held for `TRUST_AFTER` while healthy and in use.
    trusted: u32,
    wait: Duration,
    next: Option<Instant>,
    /// The last reset, while it is not yet proven right.
    reset_at: Option<Instant>,
    last_reset: Option<Instant>,
}

impl Default for Guard {
    fn default() -> Self {
        Guard { rtts: VecDeque::new(), baseline: None, link_ok: false, sent: None, sending: 0, healthy_since: None, recent: VecDeque::new(), counted_since: None, trusted: 0, wait: MIN_WAIT, next: None, reset_at: None, last_reset: None }
    }
}

impl Guard {
    pub(super) fn new(trusted: u32) -> Self { Self { trusted, ..Self::default() } }

    fn link(&mut self, loss: Option<f32>, rtt: Option<Duration>, sent: u64, now: Instant) {
        if let Some((before, at)) = self.sent.filter(|&(before, at)| sent >= before && now > at) {
            let bits = (sent - before) as f64 * 8.0 / now.duration_since(at).as_secs_f64();
            self.sending = bits.min(f64::from(u32::MAX)) as u32;
        }
        self.sent = Some((sent, now));
        if let Some(rtt) = rtt {
            if self.rtts.len() == RTT_SAMPLES {
                self.rtts.pop_front();
            }
            self.rtts.push_back(rtt);
        }
        let floor = (self.rtts.len() >= 3).then(|| {
            let mut sorted: Vec<Duration> = self.rtts.iter().copied().collect();
            sorted.sort();
            sorted[1]
        });
        if let Some(floor) = floor {
            self.baseline = Some(self.baseline.map_or(floor, |b| b.min(floor)));
        }
        let rtt_ok = rtt.is_some() && floor.zip(self.baseline).is_some_and(|(floor, base)| floor <= base.mul_f64(RTT_FACTOR) + RTT_SLACK);
        self.link_ok = loss.is_some_and(|loss| loss < MAX_LOSS) && rtt_ok;
    }

    /// The estimate to put back, if it is time to. `sample`: the estimate is new.
    fn check(&mut self, estimate: u32, sample: bool, now: Instant) -> Option<u32> {
        if !self.link_ok {
            self.healthy_since = None;
            self.counted_since = None;
            self.recent.clear();
            if self.reset_at.take().is_some_and(|at| now.duration_since(at) <= PROOF) {
                self.trusted /= 2;
                self.wait = (self.wait * 2).min(MAX_WAIT);
                self.next = Some(now + self.wait);
            }
            return None;
        }
        let since = *self.healthy_since.get_or_insert(now);
        let healthy = now.duration_since(since);
        if self.reset_at.is_some_and(|at| now.duration_since(at) > PROOF) {
            self.reset_at = None;
        }
        if let Some(last) = self.last_reset.filter(|&last| since <= last && now.duration_since(last) >= FORGIVE) {
            self.wait = MIN_WAIT;
            self.next = Some(last + MIN_WAIT);
        }
        if self.sending < estimate / IN_USE {
            self.counted_since = None;
            self.recent.clear();
        } else {
            if sample {
                self.recent.push_back((now, estimate));
                while self.recent.front().is_some_and(|&(at, _)| now.duration_since(at) > TRUST_AFTER) {
                    self.recent.pop_front();
                }
            }
            let from = *self.counted_since.get_or_insert(now);
            if now.duration_since(from) >= TRUST_AFTER {
                let held = self.recent.iter().map(|&(_, e)| e).min().unwrap_or(0);
                self.trusted = self.trusted.max(held);
            }
        }
        let due = self.next.is_none_or(|next| now >= next);
        if healthy < SETTLE || !due || estimate >= self.trusted / 2 {
            return None;
        }
        self.reset_at = Some(now);
        self.last_reset = Some(now);
        self.next = Some(now + self.wait);
        self.recent.clear();
        self.counted_since = Some(now);
        Some(self.trusted / 2)
    }
}

impl Strategy for Guard {
    fn update(&mut self, sample: Sample<'_>) -> Decision {
        if let Input::Link { loss, rtt, sent } = *sample.input {
            self.link(loss, rtt, sent, sample.now);
        }
        let estimated = matches!(sample.input, Input::Estimate(_));
        let reset = self.check(if estimated { sample.estimate } else { sample.trusted }, estimated, sample.now);
        Decision { trust: estimated.then_some(sample.estimate), reset }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restores_half_after_a_healthy_drop_and_backs_off_a_bad_reset() {
        let mut guard = Guard::default();
        let now = Instant::now();
        let secs = Duration::from_secs;
        for t in 0..=7 {
            let at = now + secs(t);
            guard.link(Some(0.0), Some(Duration::from_millis(20)), t * 400_000, at);
            assert_eq!(guard.check(3_000_000, true, at), None);
        }
        assert_eq!(guard.trusted, 3_000_000);
        assert_eq!(guard.check(100_000, true, now + secs(8)), Some(1_500_000));
        guard.link(Some(0.06), Some(Duration::from_millis(20)), 3_600_000, now + secs(9));
        assert_eq!(guard.check(1_500_000, true, now + secs(9)), None);
        assert_eq!(guard.trusted, 1_500_000);
        assert_eq!(guard.wait, secs(20));
        assert_eq!(guard.next, Some(now + secs(29)));
    }
}
