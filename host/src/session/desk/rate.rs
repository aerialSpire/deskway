//! The send rate: the one place that decides how fast this computer sends. It hears str0m's
//! bandwidth estimate, what the encoded size can use, what sound takes and how much is waiting
//! to be sent, and says what video may spend, whether encoding waits, and where probing aims.
//! The desk role only feeds it and carries out its actions.
//!
//! Real time over completeness. When what this computer sends queues up (a relay over TCP, which
//! never drops, behind a slow or proxied link), the picture would fall seconds behind the screen.
//! Instead the encoder waits while the queue drains, and then encodes the screen as it is: the
//! screens in between are skipped, never sent late. Nothing already encoded is dropped, so the
//! next frame is an ordinary one and needs no keyframe.
//!
//! Pure and std only, so that the same file can be driven by a network simulation.

use std::time::{Duration, Instant};

/// Where bandwidth estimation starts; the estimate takes over from there.
pub const START: u32 = 6_000_000;

/// The queue the encoder waits behind, in time at the video budget: past `HOLD` it waits,
/// below `RESUME` it goes on. One large access unit may exceed it.
const HOLD: Duration = Duration::from_millis(100);
const RESUME: Duration = Duration::from_millis(50);
/// While encoding waits, the queue is looked at this often.
const RECHECK: Duration = Duration::from_millis(20);

pub enum Input {
    /// str0m's TWCC estimate, in bits per second.
    Estimate(u32),
    /// The most the encoded size can use (`EncodedSize.max_bitrate`).
    Ceiling(u32),
    /// What sound takes now; 0 while it is off.
    Audio(u32),
    /// What waits to be sent: bytes, and how long the oldest has waited.
    Queue { bytes: usize, oldest: Duration },
}

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    /// What video may spend, in bits per second.
    Video(u32),
    /// Encoding waits (true) or goes on (false).
    Hold(bool),
    /// Where bandwidth probing aims, in bits per second.
    Probe(u32),
}

pub struct Rate {
    estimate: u32,
    ceiling: u32,
    audio: u32,
    video: u32,
    behind: bool,
}

impl Default for Rate {
    fn default() -> Self {
        Rate { estimate: START, ceiling: START, audio: 0, video: budget(START, START, 0), behind: false }
    }
}

impl Rate {
    /// What video may spend now: a capture that starts begins at this.
    pub fn video(&self) -> u32 {
        self.video
    }

    pub fn handle(&mut self, input: Input) -> Vec<Action> {
        match input {
            Input::Estimate(estimate) => {
                self.estimate = estimate;
                self.rebudget(false).into_iter().collect()
            }
            Input::Ceiling(ceiling) => {
                self.ceiling = ceiling;
                self.rebudget(false).into_iter().chain([self.probe()]).collect()
            }
            Input::Audio(audio) => {
                self.audio = audio;
                self.rebudget(true).into_iter().chain([self.probe()]).collect()
            }
            Input::Queue { bytes, oldest } => self.queue(bytes, oldest).into_iter().collect(),
        }
    }

    /// When to look at the queue again: soon while encoding waits.
    pub fn deadline(&self, now: Instant) -> Option<Instant> {
        self.behind.then(|| now + RECHECK)
    }

    /// Reductions apply at once; small rises are let go, so the encoder does not follow every
    /// wobble of the estimate.
    fn rebudget(&mut self, force: bool) -> Option<Action> {
        let target = budget(self.estimate, self.ceiling, self.audio);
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

    #[test]
    fn reductions_apply_at_once_and_only_rises_past_a_tenth_follow() {
        let mut rate = Rate::default();
        assert_eq!(rate.handle(Input::Estimate(1_000_000)), [Action::Video(800_000)]);
        assert_eq!(rate.handle(Input::Estimate(1_050_000)), [], "a rise of 5%");
        assert_eq!(rate.handle(Input::Estimate(1_200_000)), [Action::Video(960_000)]);
        assert_eq!(rate.handle(Input::Estimate(1_190_000)), [Action::Video(952_000)], "any reduction");
        assert_eq!(rate.video(), 952_000);
    }

    #[test]
    fn sound_and_the_encoded_size_rebudget_and_aim_probing() {
        let mut rate = Rate::default();
        rate.handle(Input::Estimate(2_000_000));
        assert_eq!(rate.handle(Input::Audio(AUDIO)), [Action::Video(1_536_000), Action::Probe(START + AUDIO)]);
        assert_eq!(rate.handle(Input::Audio(AUDIO)), [Action::Video(1_536_000), Action::Probe(START + AUDIO)], "sound always restates both");
        assert_eq!(rate.handle(Input::Ceiling(1_000_000)), [Action::Video(1_000_000), Action::Probe(1_000_000 + AUDIO)]);
        assert_eq!(rate.handle(Input::Ceiling(1_050_000)), [Action::Probe(1_050_000 + AUDIO)]);
    }

    #[test]
    fn encoding_waits_past_a_tenth_of_a_second_and_resumes_below_half() {
        let mut rate = Rate::default();
        rate.handle(Input::Estimate(200_000));
        let now = Instant::now();
        let queue = |rate: &mut Rate, bytes, oldest| rate.handle(Input::Queue { bytes, oldest });
        assert_eq!(queue(&mut rate, 2000, Duration::ZERO), []);
        assert_eq!(rate.deadline(now), None);
        assert_eq!(queue(&mut rate, 2001, Duration::ZERO), [Action::Hold(true)]);
        assert_eq!(rate.deadline(now), Some(now + RECHECK));
        assert_eq!(queue(&mut rate, 1001, Duration::ZERO), []);
        assert_eq!(queue(&mut rate, 1000, Duration::ZERO), [Action::Hold(false)]);
        assert_eq!(queue(&mut rate, 1, Duration::from_millis(101)), [Action::Hold(true)]);
        assert_eq!(queue(&mut rate, 0, Duration::from_secs(1)), [Action::Hold(false)]);
    }
}
