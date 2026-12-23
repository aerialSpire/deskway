//! When a device's capture runs, how it encodes, and which of its pictures a viewer gets.
//! scrcpy-server encodes at the size and rate it was started with, so another size or a lasting
//! other rate means another session; it starts beside the running one, which gives way once the
//! new one is there. A pure state machine: `screen` starts and stops sessions as it says.

use std::time::{Duration, Instant};

use crate::platform::Constraints;
use crate::video::size::{self, Encoding, Level};

/// The highest level phones encode at (`size::choose` picks lower ones as the viewer needs).
const ENCODER_MAX: u8 = 51;
/// Input alone needs a session but no picture: full size, since places are told in its pixels.
const UNWATCHED: Constraints = Constraints { w: 0, h: 0, max_w: 0, max_h: 0, fps: 1, level: 0 };
/// Below this a phone's picture is of no use, however little the link carries.
const RATE_MIN: u32 = 300_000;
/// The pauses before a capture that ended while watched starts again; after the last of them the
/// viewer is told there is no picture, and it is tried again every `RETRY_SLOW`.
const RETRY: [Duration; 5] = [Duration::from_millis(500), Duration::from_secs(1), Duration::from_secs(2), Duration::from_secs(4), Duration::from_secs(8)];
const RETRY_SLOW: Duration = Duration::from_secs(30);
/// A capture that ran this long was sound: its end is a new problem.
const SOUND: Duration = Duration::from_secs(10);
/// A key frame restarts the phone's encoder: one is not asked for again within this.
const KEY_PAUSE: Duration = Duration::from_secs(1);
/// How long another size, a lower and a higher rate have to be wanted before a new session: a
/// window being resized and a link that wavers settle first, and a picture gets worse sooner
/// than it gets better.
const SIZE_FOR: Duration = Duration::from_millis(500);
const LOWER_FOR: Duration = Duration::from_secs(3);
const HIGHER_FOR: Duration = Duration::from_secs(10);

/// What one capture session is started with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Plan {
    /// The longer side, however the phone is turned.
    pub max_size: u16,
    pub fps: u32,
    pub rate: u32,
}

/// Since when something has been so, without a break.
#[derive(Default)]
struct Held(Option<Instant>);

impl Held {
    fn update(&mut self, so: bool, now: Instant) {
        self.0 = so.then(|| self.0.unwrap_or(now));
    }

    fn until(&self, long: Duration) -> Option<Instant> {
        self.0.map(|since| since + long)
    }
}

/// What a capture session does next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ended {
    /// It starts again by itself, after a pause.
    Again,
    /// It keeps failing: the viewer is told, and it is tried now and then.
    Unavailable,
}

pub struct Capture {
    /// The screen's size when the phone is upright or on its side; either will do.
    screen: (u32, u32),
    view: Constraints,
    /// What the link carries (`desk::rate`).
    rate: u32,
    behind: bool,
    /// The running session's plan and when it started.
    running: Option<(Plan, Instant)>,
    resize: Held,
    lower: Held,
    higher: Held,
    /// The viewer lacks what the next picture builds on: it gets none until a key frame.
    blank: bool,
    key_wanted: bool,
    key_asked: Option<Instant>,
    failures: usize,
    retry_at: Option<Instant>,
    /// A new viewer needs another session than the one that runs: it does not wait for it.
    at_once: bool,
}

impl Capture {
    pub fn new(screen: (u32, u32)) -> Capture {
        Capture {
            screen, view: UNWATCHED, rate: RATE_MIN, behind: false, running: None,
            resize: Held::default(), lower: Held::default(), higher: Held::default(),
            blank: true, key_wanted: false, key_asked: None, failures: 0, retry_at: None, at_once: false,
        }
    }

    /// A viewer begins to watch: it starts with a key frame.
    pub fn watch(&mut self, view: Constraints, rate: u32, behind: bool, now: Instant) {
        (self.failures, self.retry_at) = (0, None);
        self.blank = true;
        self.key_wanted = self.running.is_some() && !behind;
        self.behind = behind;
        self.view = view;
        self.rate(rate, now);
        self.at_once = self.restart_at().is_some();
    }

    /// Nobody watches: what runs is good enough, and a session started for input alone encodes
    /// as little as it can.
    pub fn unwatch(&mut self) {
        (self.view, self.rate, self.behind) = (UNWATCHED, RATE_MIN, false);
        (self.resize, self.lower, self.higher) = (Held::default(), Held::default(), Held::default());
        self.at_once = false;
    }

    pub fn view(&mut self, view: Constraints, now: Instant) {
        self.view = view;
        self.compare(now);
    }

    pub fn rate(&mut self, bps: u32, now: Instant) {
        self.rate = bps;
        self.compare(now);
    }

    /// What is sent is queuing up (`desk::rate`), or no longer: what the phone encoded meanwhile
    /// was dropped, so the viewer goes on with a key frame.
    pub fn behind(&mut self, behind: bool) {
        self.behind = behind;
        if !behind && self.blank {
            self.key_wanted = true;
        }
    }

    pub fn keyframe(&mut self) {
        self.key_wanted = true;
    }

    fn encoding(&self) -> Encoding {
        let (w, h) = (self.screen.0 as usize, self.screen.1 as usize);
        let level = Level::from_idc(ENCODER_MAX).expect("a level of the table");
        // The phone may be turned while it is watched; the session then encodes the other way
        // round within the same longer side.
        let (a, b) = (size::choose((w, h), &self.view, level), size::choose((h, w), &self.view, level));
        if a.w.max(a.h) >= b.w.max(b.h) { a } else { b }
    }

    /// What this viewer needs now.
    pub fn plan(&self) -> Plan {
        let e = self.encoding();
        Plan { max_size: (e.w.max(e.h) / 8 * 8) as u16, fps: e.fps, rate: self.rate.min(e.max_bitrate).max(RATE_MIN) }
    }

    /// The most the picture can use, for `EncodedSize`.
    pub fn ceiling(&self) -> u32 {
        self.encoding().max_bitrate.max(RATE_MIN)
    }

    fn compare(&mut self, now: Instant) {
        let Some((runs, _)) = self.running else { return };
        let wanted = self.plan();
        let (has, needs) = (f64::from(runs.max_size), f64::from(wanted.max_size));
        // A picture larger than the viewer decodes is no picture; a little larger than its
        // window is.
        let decodes = self.view.max_w.max(self.view.max_h);
        let too_large = decodes > 0 && u32::from(runs.max_size) > decodes;
        self.resize.update(needs > has * 1.25 || needs < has * 0.6 || too_large || wanted.fps != runs.fps, now);
        let (has, needs) = (f64::from(runs.rate), f64::from(wanted.rate));
        self.lower.update(needs < has * 0.7, now);
        self.higher.update(needs > has * 1.5, now);
    }

    fn restart_at(&self) -> Option<Instant> {
        [self.resize.until(SIZE_FOR), self.lower.until(LOWER_FOR), self.higher.until(HIGHER_FOR)].into_iter().flatten().min()
    }

    /// Whether a session is to be started now, for a viewer.
    pub fn start_due(&self, now: Instant) -> bool {
        let wanted = self.running.is_none() || self.at_once || self.restart_at().is_some_and(|at| at <= now);
        wanted && self.retry_at.is_none_or(|at| at <= now)
    }

    /// When `start_due` or `key_due` may change by time alone; `starting`: a session is being
    /// started, so no other one is due.
    pub fn wake(&self, starting: bool) -> Option<Instant> {
        let restart = self.running.and_then(|_| self.restart_at());
        let wanted = !starting && (self.running.is_none() || self.at_once || restart.is_some());
        let start = if wanted { restart.max(self.retry_at) } else { None };
        let key = self.key_asked.filter(|_| self.key_wanted && !self.behind).map(|at| at + KEY_PAUSE);
        [start, key].into_iter().flatten().min()
    }

    /// A session with this plan runs from now on; its first picture is a key frame.
    pub fn started(&mut self, plan: Plan, now: Instant) {
        self.running = Some((plan, now));
        self.retry_at = None;
        (self.resize, self.lower, self.higher) = (Held::default(), Held::default(), Held::default());
        self.blank = true;
        (self.key_wanted, self.at_once) = (false, false);
        self.compare(now);
    }

    /// The session ended by itself, or did not start.
    pub fn ended(&mut self, now: Instant) -> Ended {
        if self.running.take().is_some_and(|(_, since)| now - since >= SOUND) {
            self.failures = 0;
        }
        self.blank = true;
        self.back_off(now)
    }

    /// The session meant to replace the running one did not start: that one goes on, and the
    /// other is tried again after a pause.
    pub fn not_replaced(&mut self, now: Instant) {
        self.back_off(now);
    }

    fn back_off(&mut self, now: Instant) -> Ended {
        let pause = RETRY.get(self.failures).copied();
        self.failures += 1;
        self.retry_at = Some(now + pause.unwrap_or(RETRY_SLOW));
        if pause.is_some() { Ended::Again } else { Ended::Unavailable }
    }

    /// There is no session, and nobody watches.
    pub fn stopped(&mut self) {
        (self.running, self.retry_at) = (None, None);
    }

    /// Whether the viewer gets this picture.
    pub fn passes(&mut self, key: bool) -> bool {
        if self.behind {
            self.blank = true;
        } else if self.blank && key {
            self.blank = false;
        } else if self.blank {
            self.key_wanted = true;
        }
        !self.blank
    }

    /// Whether to ask the phone for a key frame now.
    pub fn key_due(&mut self, now: Instant) -> bool {
        let due = self.key_wanted && !self.behind && self.running.is_some() && self.key_asked.is_none_or(|at| now >= at + KEY_PAUSE);
        if due {
            self.key_wanted = false;
            self.key_asked = Some(now);
        }
        due
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PHONE: (u32, u32) = (1080, 2400);

    fn view(w: u32, h: u32) -> Constraints {
        Constraints { w, h, max_w: 3840, max_h: 2160, fps: 30, level: 31 }
    }

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    /// A capture that runs as this viewer needs it, watched since `now`.
    fn running(view: Constraints, rate: u32, now: Instant) -> Capture {
        let mut c = Capture::new(PHONE);
        c.watch(view, rate, false, now);
        assert!(c.start_due(now));
        c.started(c.plan(), now);
        c
    }

    #[test]
    fn the_size_follows_the_viewer_however_the_phone_is_turned() {
        for (what, screen, view, max_size) in [
            ("as tall as the window, or as wide once turned", PHONE, view(1920, 1080), 1920),
            ("a phone looking at a phone", PHONE, view(1080, 2400), 2400),
            ("a small window", PHONE, view(400, 800), 800),
            ("a turned phone is the same phone", (2400, 1080), view(400, 800), 800),
            ("within what the viewer decodes", PHONE, Constraints { max_w: 1280, max_h: 720, ..view(4000, 4000) }, 1280),
            ("never larger than the screen", (720, 1600), view(4000, 4000), 1600),
        ] {
            let mut c = Capture::new(screen);
            c.watch(view, 50_000_000, false, Instant::now());
            assert_eq!(c.plan().max_size, max_size, "{what}");
            assert_eq!(c.plan().rate, c.ceiling(), "{what}: no more than the size can use");
        }
        let mut c = Capture::new(PHONE);
        c.watch(view(1920, 1080), 1, false, Instant::now());
        assert_eq!(c.plan().rate, RATE_MIN);
    }

    /// (what changes, after how long a new session is due; None: never)
    #[test]
    fn only_a_lasting_change_makes_a_new_session() {
        let now = Instant::now();
        type Change = fn(&mut Capture, Instant);
        let cases: [(&str, Change, Option<Duration>); 9] = [
            ("nothing", |_, _| (), None),
            ("a slightly smaller window", |c, t| c.view(view(1000, 1000), t), None),
            ("a much smaller window", |c, t| c.view(view(500, 500), t), Some(SIZE_FOR)),
            ("a larger window", |c, t| c.view(view(1080, 2400), t), Some(SIZE_FOR)),
            ("a viewer that decodes less", |c, t| c.view(Constraints { max_w: 1280, max_h: 720, ..view(1400, 1400) }, t), Some(SIZE_FOR)),
            ("sharper, fewer frames", |c, t| c.view(Constraints { fps: 2, ..view(1400, 1400) }, t), Some(SIZE_FOR)),
            ("a little less rate", |c, t| c.rate(900_000, t), None),
            ("much less rate", |c, t| c.rate(400_000, t), Some(LOWER_FOR)),
            ("much more rate", |c, t| c.rate(9_000_000, t), Some(HIGHER_FOR)),
        ];
        for (what, change, due) in cases {
            let mut c = running(view(1400, 1400), 1_000_000, now);
            change(&mut c, now);
            assert_eq!(c.wake(false), due.map(|d| now + d), "{what}");
            for t in [0, 499, 500, 2999, 3000, 9999, 10_000, 100_000] {
                assert_eq!(c.start_due(now + ms(t)), due.is_some_and(|d| ms(t) >= d), "{what} after {t} ms");
            }
        }
        // A rate that comes back in between begins to count again.
        let mut c = running(view(1400, 1400), 1_000_000, now);
        c.rate(400_000, now);
        c.rate(1_000_000, now + ms(2000));
        c.rate(400_000, now + ms(2500));
        assert!(!c.start_due(now + ms(5000)) && c.start_due(now + ms(5500)));
        c.started(c.plan(), now + ms(5500));
        assert_eq!(c.wake(false), None, "the new session is what is wanted");
    }

    #[test]
    fn a_session_for_input_alone_gives_way_to_a_viewers_at_once() {
        let now = Instant::now();
        let mut c = Capture::new(PHONE);
        assert_eq!(c.plan(), Plan { max_size: 2400, fps: 1, rate: RATE_MIN });
        c.started(c.plan(), now);
        c.watch(view(1080, 2400), 9_000_000, false, now);
        assert!(c.start_due(now));
        c.started(c.plan(), now);
        assert!(!c.start_due(now + ms(60_000)));
        c.unwatch();
        assert!(!c.start_due(now + ms(60_000)) && c.wake(false).is_none(), "what runs is kept for the next viewer");
        c.watch(view(1080, 2400), 9_000_000, false, now);
        assert!(!c.start_due(now) && c.key_due(now), "the same viewer again needs only a key frame");
    }

    #[test]
    fn a_viewer_gets_no_picture_that_builds_on_one_it_missed() {
        let now = Instant::now();
        let mut c = running(view(1080, 2400), 9_000_000, now);
        assert!(!c.passes(false), "begins with a key frame");
        assert!(c.passes(true) && c.passes(false));
        assert!(!c.key_due(now) || c.passes(false), "asked for at most once");

        c.behind(true);
        assert!(!c.passes(false) && !c.passes(true), "nothing while the link is behind");
        assert!(!c.key_due(now + ms(5000)), "nor asked for");
        c.behind(false);
        assert!(!c.passes(false));
        assert!(c.key_due(now + ms(5000)) && !c.key_due(now + ms(5000)));
        assert!(c.passes(true) && c.passes(false));

        c.behind(true);
        c.behind(false);
        assert!(c.passes(false) && !c.key_due(now + ms(9000)), "nothing was dropped");

        // Losses in quick succession restart the encoder once a second at most.
        c.keyframe();
        assert!(c.key_due(now + ms(10_000)));
        c.keyframe();
        c.keyframe();
        assert_eq!((c.key_due(now + ms(10_999)), c.wake(false)), (false, Some(now + ms(11_000))));
        assert!(c.key_due(now + ms(11_000)) && !c.key_due(now + ms(20_000)));
    }

    #[test]
    fn a_session_that_cannot_be_replaced_goes_on() {
        let now = Instant::now();
        let mut c = running(view(1080, 2400), 9_000_000, now);
        assert!(c.passes(true));
        c.view(view(400, 800), now);
        let due = now + SIZE_FOR;
        assert!(c.start_due(due));
        assert_eq!(c.wake(true), None, "one is being started");
        c.not_replaced(due);
        assert!(c.passes(false), "the picture does not stop");
        assert!(!c.start_due(due) && c.start_due(due + RETRY[0]));
        assert_eq!(c.wake(false), Some(due + RETRY[0]));
    }

    #[test]
    fn a_capture_that_dies_starts_again_with_growing_pauses_then_says_so() {
        let mut now = Instant::now();
        let mut c = running(view(1080, 2400), 9_000_000, now);
        for pause in RETRY {
            assert_eq!(c.ended(now), Ended::Again);
            assert!(!c.start_due(now + pause - ms(1)) && c.start_due(now + pause));
            now += pause;
            c.started(c.plan(), now);
        }
        for _ in 0..2 {
            assert_eq!((c.ended(now), c.wake(false)), (Ended::Unavailable, Some(now + RETRY_SLOW)));
        }
        now += RETRY_SLOW;
        c.started(c.plan(), now);
        assert_eq!((c.ended(now + SOUND), c.wake(false)), (Ended::Again, Some(now + SOUND + RETRY[0])), "it ran well: a new problem");
        // A new viewer does not wait for a pause of the last one.
        c.watch(view(1080, 2400), 9_000_000, false, now + SOUND);
        assert!(c.start_due(now + SOUND));
    }
}
