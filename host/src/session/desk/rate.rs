//! The send rate: the one place that decides how fast this computer sends. It hears str0m's
//! bandwidth estimate, what the encoded size can use, what sound takes and how much is waiting
//! to be sent, and says what video may spend, whether encoding waits, where probing aims, and
//! what the browser is told about it. It also starts the estimate afresh when the person asks.
//! The desk role only feeds it and carries out its actions.
//!
//! Real time over completeness. When what this computer sends queues up (a relay over TCP, which
//! never drops, behind a slow or proxied link), the picture would fall seconds behind the screen.
//! Instead the encoder waits while the queue drains, and then encodes the screen as it is: the
//! screens in between are skipped, never sent late. Nothing already encoded is dropped, so the
//! next frame is an ordinary one and needs no keyframe.
//!
//! Pure: it knows nothing of str0m, the platform or the session, so every rule is tested here.

use std::time::{Duration, Instant};
pub use wire::control::RateStrategy;

mod loss;
mod round_trip;
mod standard;
mod steady;

/// The strategy interprets the estimate and may ask str0m to reset it.
trait Strategy {
    fn update(&mut self, sample: Sample<'_>) -> Decision;
}

struct Sample<'a> {
    input: &'a Input,
    now: Instant,
    trusted: u32,
    estimate: u32,
    ceiling: u32,
    held: bool,
}

#[derive(Default)]
struct Decision {
    trust: Option<u32>,
    reset: Option<u32>,
}

fn strategy(kind: RateStrategy, trusted: u32) -> Box<dyn Strategy + Send> {
    match kind {
        RateStrategy::Standard => Box::new(standard::Standard),
        RateStrategy::Steady => Box::new(steady::Guard::new(trusted)),
        RateStrategy::Loss => Box::new(loss::Loss::default()),
    }
}

/// Where bandwidth estimation starts; the estimate takes over from there.
pub const START: u32 = 6_000_000;

/// The queue the encoder waits behind, in time at the video budget: past `HOLD` it waits,
/// below `RESUME` it goes on. One large access unit may exceed it.
const HOLD: Duration = Duration::from_millis(100);
const RESUME: Duration = Duration::from_millis(50);
/// While encoding waits, the queue is looked at this often.
const RECHECK: Duration = Duration::from_millis(20);
/// The browser hears of a change at most this often.
const REPORT_EVERY: Duration = Duration::from_secs(1);
/// A person's request to measure again is taken at most this often.
const REPROBE_GAP: Duration = Duration::from_secs(10);

pub enum Input {
    /// str0m's TWCC estimate, in bits per second.
    Estimate(u32),
    Strategy(RateStrategy),
    Link { loss: Option<f32>, rtt: Option<Duration> },
    /// The person asked to measure again.
    Reprobe,
    /// The most the encoded size can use (`EncodedSize.max_bitrate`).
    Ceiling(u32),
    /// What sound takes now; 0 while it is off.
    Audio(u32),
    /// What waits to be sent: bytes, and how long the oldest has waited.
    Queue { bytes: usize, oldest: Duration },
    /// Whether the browser can hear reports: its control channel is open and the picture is
    /// shown. Each time it starts to, it is told the state as it is.
    Audience(bool),
}

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    /// What video may spend, in bits per second.
    Video(u32),
    /// Encoding waits (true) or goes on (false).
    Hold(bool),
    /// Where bandwidth probing aims, in bits per second.
    Probe(u32),
    /// Start the bandwidth estimate afresh from this rate.
    Reset(u32),
    /// What the browser shows about sending.
    Report(Report),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Report {
    /// Encoding waits for what was sent to drain.
    pub congested: bool,
    /// The estimate, in bits per second.
    pub estimate: u32,
}

pub struct Rate {
    estimate: u32,
    trusted: u32,
    kind: RateStrategy,
    strategy: Box<dyn Strategy + Send>,
    ceiling: u32,
    audio: u32,
    video: u32,
    behind: bool,
    /// Whether str0m has estimated yet: until then nothing is reported.
    estimated: bool,
    audience: bool,
    /// What the browser was last told, and when; none since it last started to listen.
    reported: Option<(Report, Instant)>,
    reprobed: Option<Instant>,
}

impl Default for Rate {
    fn default() -> Self {
        Rate { estimate: START, trusted: START, kind: RateStrategy::Standard, strategy: strategy(RateStrategy::Standard, START), ceiling: START, audio: 0, video: budget(START, START, 0), behind: false, estimated: false, audience: false, reported: None, reprobed: None }
    }
}

impl Rate {
    /// What video may spend now: a capture that starts begins at this.
    pub fn video(&self) -> u32 {
        self.video
    }

    /// Whether encoding waits now: a capture that starts begins so.
    pub fn held(&self) -> bool {
        self.behind
    }

    pub fn handle(&mut self, input: Input, now: Instant) -> Vec<Action> {
        let mut actions: Vec<Action> = match input {
            Input::Estimate(estimate) => {
                self.estimate = estimate;
                self.estimated = true;
                Vec::new()
            }
            Input::Strategy(kind) => {
                if self.kind == kind { return Vec::new(); }
                self.kind = kind;
                self.strategy = strategy(kind, if self.estimated { self.trusted } else { 0 });
                Vec::new()
            }
            Input::Link { .. } => Vec::new(),
            Input::Reprobe => {
                if self.reprobed.is_some_and(|at| now.duration_since(at) < REPROBE_GAP) {
                    return Vec::new();
                }
                let target = START.min(self.ceiling.saturating_add(self.audio));
                // The seed is not an estimate: the browser hears nothing until str0m's next one.
                self.reprobed = Some(now);
                self.estimate = target;
                self.trusted = target;
                self.strategy = strategy(self.kind, 0);
                self.estimated = false;
                [Action::Reset(target), self.probe()].into_iter().chain(self.rebudget(true)).collect()
            }
            Input::Ceiling(ceiling) => {
                self.ceiling = ceiling;
                Vec::new()
            }
            Input::Audio(audio) => {
                self.audio = audio;
                self.rebudget(true).into_iter().chain([self.probe()]).collect()
            }
            Input::Queue { bytes, oldest } => self.queue(bytes, oldest).into_iter().collect(),
            Input::Audience(audience) => {
                self.audience = audience;
                self.reported = None;
                Vec::new()
            }
        };
        let decision = self.strategy.update(Sample { input: &input, now, trusted: self.trusted, estimate: self.estimate, ceiling: self.ceiling, held: self.behind });
        if let Some(trust) = decision.trust {
            self.trusted = trust;
        }
        if decision.trust.is_some() || matches!(input, Input::Estimate(_) | Input::Ceiling(_)) {
            actions.extend(self.rebudget(false));
        }
        if matches!(input, Input::Ceiling(_)) {
            actions.push(self.probe());
        }
        actions.extend(decision.reset.map(|bps| Action::Reset(bps.min(self.ceiling.saturating_add(self.audio)))));
        actions.extend(self.report(now));
        actions
    }

    /// When to look again: soon while encoding waits, and when a change is due to be reported.
    pub fn deadline(&self, now: Instant) -> Option<Instant> {
        let recheck = self.behind.then(|| now + RECHECK);
        let report = self.reported.filter(|&(last, _)| self.audience && last != self.current()).map(|(_, at)| at + REPORT_EVERY);
        recheck.into_iter().chain(report).min()
    }

    fn current(&self) -> Report {
        Report { congested: self.behind, estimate: self.trusted }
    }

    /// The state as it is now, when it changed and the last report is old enough.
    fn report(&mut self, now: Instant) -> Option<Action> {
        let current = self.current();
        if !(self.audience && self.estimated) {
            return None;
        }
        let due = match self.reported {
            None => true,
            Some((last, at)) => last != current && now.duration_since(at) >= REPORT_EVERY,
        };
        due.then(|| {
            self.reported = Some((current, now));
            Action::Report(current)
        })
    }

    /// Reductions apply at once; small rises are let go, so the encoder does not follow every
    /// wobble of the estimate.
    fn rebudget(&mut self, force: bool) -> Option<Action> {
        let target = budget(self.trusted, self.ceiling, self.audio);
        let rise = target.saturating_sub(self.video) > self.video / 10;
        (force || target < self.video || rise).then(|| {
            self.video = target;
            Action::Video(target)
        })
    }

    /// Probing aims at what the encoded size and sound can use, no further.
    fn probe(&self) -> Action {
        Action::Probe(self.ceiling.saturating_add(self.audio))
    }

    fn queue(&mut self, bytes: usize, oldest: Duration) -> Option<Action> {
        let limit = if self.behind { RESUME } else { HOLD };
        let allowed = u64::from(self.video) * limit.as_millis() as u64 / 8000;
        let behind = bytes != 0 && (bytes as u64 > allowed || oldest > limit);
        (behind != self.behind).then(|| {
            self.behind = behind;
            Action::Hold(behind)
        })
    }
}

/// The TWCC estimate is shared with sound, control, retransmissions and protocol overhead:
/// four fifths of it for media, of which sound takes its share but never more than half, so a
/// low estimate still leaves a picture.
fn budget(estimate: u32, ceiling: u32, audio: u32) -> u32 {
    let media = u64::from(estimate) * 4 / 5;
    media.saturating_sub(u64::from(audio)).max(media / 2).clamp(1, u64::from(ceiling.max(1))) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUDIO: u32 = 64_000;

    #[test]
    fn video_gets_four_fifths_of_the_estimate_less_sound_but_at_least_half_up_to_the_ceiling() {
        for (estimate, ceiling, audio, video) in [
            (200_000, START, 0, 160_000),
            (2_000_000, START, AUDIO, 1_536_000),
            (200_000, START, AUDIO, 96_000),
            (120_000, START, AUDIO, 48_000),
            (50_000, START, AUDIO, 20_000),
            (0, START, AUDIO, 1),
            (500_000, 200_000, 0, 200_000),
            (2_000_000, 100_000, AUDIO, 100_000),
        ] {
            assert_eq!(budget(estimate, ceiling, audio), video, "{estimate} {ceiling} {audio}");
        }
    }

    /// What `input` makes the rate do about the encoder and probing (reports aside).
    fn act(rate: &mut Rate, input: Input) -> Vec<Action> {
        let mut actions = rate.handle(input, Instant::now());
        actions.retain(|a| !matches!(a, Action::Report(_)));
        actions
    }

    #[test]
    fn reductions_apply_at_once_and_only_rises_past_a_tenth_follow() {
        let mut rate = Rate::default();
        assert_eq!(act(&mut rate, Input::Estimate(1_000_000)), [Action::Video(800_000)]);
        assert_eq!(act(&mut rate, Input::Estimate(1_050_000)), [], "a rise of 5%");
        assert_eq!(act(&mut rate, Input::Estimate(1_200_000)), [Action::Video(960_000)]);
        assert_eq!(act(&mut rate, Input::Estimate(1_190_000)), [Action::Video(952_000)], "any reduction");
        assert_eq!(rate.video(), 952_000);
    }

    #[test]
    fn sound_and_the_encoded_size_rebudget_and_aim_probing() {
        let mut rate = Rate::default();
        act(&mut rate, Input::Estimate(2_000_000));
        assert_eq!(act(&mut rate, Input::Audio(AUDIO)), [Action::Video(1_536_000), Action::Probe(START + AUDIO)]);
        assert_eq!(act(&mut rate, Input::Audio(AUDIO)), [Action::Video(1_536_000), Action::Probe(START + AUDIO)], "sound always restates both");
        assert_eq!(act(&mut rate, Input::Ceiling(1_000_000)), [Action::Video(1_000_000), Action::Probe(1_000_000 + AUDIO)]);
        assert_eq!(act(&mut rate, Input::Ceiling(1_050_000)), [Action::Probe(1_050_000 + AUDIO)]);
    }

    #[test]
    fn reprobe_starts_the_estimate_afresh_and_restates_probing_and_video() {
        for (ceiling, audio, target, probe, video) in [
            (8_000_000, 0, START, 8_000_000, 4_800_000),
            (8_000_000, AUDIO, START, 8_064_000, 4_736_000),
            (2_000_000, AUDIO, 2_064_000, 2_064_000, 1_587_200),
        ] {
            let mut rate = Rate::default();
            act(&mut rate, Input::Estimate(1_000_000));
            act(&mut rate, Input::Ceiling(ceiling));
            act(&mut rate, Input::Audio(audio));
            assert_eq!(act(&mut rate, Input::Reprobe), [Action::Reset(target), Action::Probe(probe), Action::Video(video)], "{ceiling} {audio}");
        }
    }

    #[test]
    fn reprobe_reports_no_seed_and_waits_ten_seconds_before_it_can_reset_again() {
        let (mut rate, t0) = (Rate::default(), Instant::now());
        rate.handle(Input::Audience(true), t0);
        rate.handle(Input::Estimate(1_000_000), t0);
        let first = t0 + REPORT_EVERY;
        assert!(!rate.handle(Input::Reprobe, first).iter().any(|a| matches!(a, Action::Report(_))), "the seed is not reported");
        assert_eq!(rate.handle(Input::Reprobe, first + Duration::from_secs(9)), []);
        let actions = rate.handle(Input::Reprobe, first + Duration::from_secs(10));
        assert_eq!(actions.first(), Some(&Action::Reset(START)));
    }

    #[test]
    fn encoding_waits_past_a_tenth_of_a_second_and_resumes_below_half() {
        let (mut rate, now) = (Rate::default(), Instant::now());
        act(&mut rate, Input::Estimate(200_000));
        let queue = |rate: &mut Rate, bytes, oldest| act(rate, Input::Queue { bytes, oldest });
        assert_eq!(queue(&mut rate, 2000, Duration::ZERO), []);
        assert_eq!(queue(&mut rate, 2001, Duration::ZERO), [Action::Hold(true)]);
        assert_eq!(rate.deadline(now), Some(now + RECHECK));
        assert_eq!(queue(&mut rate, 1001, Duration::ZERO), []);
        assert_eq!(queue(&mut rate, 1000, Duration::ZERO), [Action::Hold(false)]);
        assert_eq!(queue(&mut rate, 1, Duration::from_millis(101)), [Action::Hold(true)]);
        assert_eq!(queue(&mut rate, 0, Duration::from_secs(1)), [Action::Hold(false)]);
    }

    #[test]
    fn the_browser_hears_the_estimate_and_congestion_once_estimated_at_most_once_a_second() {
        let (mut rate, t0) = (Rate::default(), Instant::now());
        rate.handle(Input::Audience(true), t0);
        let reports = |actions: Vec<Action>| actions.into_iter().filter_map(|a| match a { Action::Report(r) => Some(r), _ => None }).collect::<Vec<_>>();
        let ms = Duration::from_millis;
        let full = || Input::Queue { bytes: 1_000_000, oldest: Duration::ZERO };
        assert_eq!(reports(rate.handle(Input::Ceiling(START), t0)), [], "nothing before str0m estimates");
        assert_eq!(rate.deadline(t0), None);
        assert_eq!(reports(rate.handle(Input::Estimate(2_000_000), t0)), [Report { congested: false, estimate: 2_000_000 }]);
        assert_eq!(reports(rate.handle(Input::Estimate(2_000_000), t0 + ms(100))), [], "no change");
        assert_eq!(reports(rate.handle(Input::Estimate(1_000_000), t0 + ms(200))), [], "a change within the second waits");
        assert_eq!(reports(rate.handle(full(), t0 + ms(300))), []);
        assert_eq!(rate.deadline(t0 + ms(300)), Some(t0 + ms(300) + RECHECK), "the queue is looked at sooner");
        rate.handle(Input::Queue { bytes: 0, oldest: Duration::ZERO }, t0 + ms(400));
        assert_eq!(rate.deadline(t0 + ms(400)), Some(t0 + REPORT_EVERY), "then the waiting report");
        rate.handle(full(), t0 + ms(900));
        assert_eq!(reports(rate.handle(full(), t0 + REPORT_EVERY)), [Report { congested: true, estimate: 1_000_000 }], "the state as it is then");
        rate.handle(Input::Queue { bytes: 0, oldest: Duration::ZERO }, t0 + ms(1100));
        assert_eq!(reports(rate.handle(Input::Queue { bytes: 0, oldest: Duration::ZERO }, t0 + ms(2000))), [Report { congested: false, estimate: 1_000_000 }]);
        assert_eq!(rate.deadline(t0 + ms(2000)), None);
        rate.handle(Input::Audience(false), t0 + ms(2100));
        assert_eq!(reports(rate.handle(Input::Estimate(900_000), t0 + ms(3200))), [], "nobody listens");
        assert_eq!(rate.deadline(t0 + ms(3200)), None);
        assert_eq!(reports(rate.handle(Input::Audience(true), t0 + ms(3300))), [Report { congested: false, estimate: 900_000 }], "told at once on listening again");
    }
}
