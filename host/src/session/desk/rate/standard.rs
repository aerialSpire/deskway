use super::{Decision, Input, Sample, Strategy};

pub(super) struct Standard;

impl Strategy for Standard {
    fn update(&mut self, sample: Sample<'_>) -> Decision {
        Decision { trust: matches!(sample.input, Input::Estimate(_)).then_some(sample.estimate), reset: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::{Action, Rate, RateStrategy};

    #[test]
    fn keeps_the_standard_estimate_and_starts_switches_at_the_trusted_rate() {
        let mut rate = Rate::default();
        let now = std::time::Instant::now();
        assert_eq!(rate.handle(Input::Estimate(2_000_000), now), [Action::Video(1_600_000)]);
        assert_eq!(rate.handle(Input::Strategy(RateStrategy::Steady), now), []);
        assert_eq!(rate.handle(Input::Strategy(RateStrategy::Standard), now), []);
        assert_eq!(rate.trusted, 2_000_000);
        assert_eq!(rate.handle(Input::Estimate(1_000_000), now), [Action::Video(800_000)]);
    }
}
