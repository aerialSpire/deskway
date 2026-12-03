//! Panel supervision on the agent's existing tick. A missing reply is different from a
//! negative reply: while DeskwayNet is unavailable, the retry clock is paused.

use std::time::{Duration, Instant};

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    Start,
    StopServices,
}

#[derive(Default)]
pub struct Presence {
    sign_in: Option<(u32, i64)>,
    last_reply: Option<Instant>,
    waited: Duration,
    present_since: Option<Instant>,
    tries: usize,
    stopping: bool,
}

impl Presence {
    pub fn tick(&mut self, sign_in: Option<(u32, i64)>, present: Option<bool>, now: Instant) -> Option<Action> {
        if sign_in.is_some() && self.sign_in != sign_in {
            *self = Self { sign_in, ..Self::default() };
        }
        let Some(present) = present.filter(|_| sign_in.is_some()) else {
            self.last_reply = None;
            self.present_since = None;
            // A stop already requested still needs confirmation if the pipe or console is gone.
            return self.stopping.then_some(Action::StopServices);
        };
        if let Some(last) = self.last_reply.replace(now) {
            self.waited += now.saturating_duration_since(last);
        }
        if present {
            self.stopping = false;
            let since = *self.present_since.get_or_insert(now);
            if now.saturating_duration_since(since) >= Duration::from_secs(15) {
                self.tries = 0;
            }
            return None;
        }
        self.present_since = None;
        let waits = [0, 5, 10, 20];
        if self.waited < Duration::from_secs(waits[self.tries]) {
            return None;
        }
        if self.tries == waits.len() - 1 {
            self.stopping = true;
            return Some(Action::StopServices);
        }
        self.tries += 1;
        self.waited = Duration::ZERO;
        Some(Action::Start)
    }
}

#[cfg(test)]
#[test]
fn panel_tries_use_the_console_sign_in_and_the_network_service_answers() {
    use Action::{Start, StopServices};
    let a = Some((1, 100));
    let b = Some((1, 200));
    let no = Some(false);
    let yes = Some(true);
    for (scenario, steps) in [
        ("three failures and a retry of a failed stop", &[
            (0, a, no, Some(Start)), (4, a, no, None), (5, a, no, Some(Start)),
            (14, a, no, None), (15, a, no, Some(Start)), (34, a, no, None),
            (35, a, no, Some(StopServices)), (37, None, None, Some(StopServices)),
            (39, a, None, Some(StopServices)), (40, b, no, Some(Start)),
        ][..]),
        ("a positive reply cancels a pending stop", &[
            (0, a, no, Some(Start)), (5, a, no, Some(Start)), (15, a, no, Some(Start)),
            (35, a, no, Some(StopServices)), (36, a, yes, None), (37, a, None, None),
        ]),
        ("continuous presence restores the first try", &[
            (0, a, no, Some(Start)), (5, a, no, Some(Start)), (6, a, yes, None),
            (20, a, yes, None), (21, a, yes, None), (22, a, no, Some(Start)),
            (27, a, no, Some(Start)),
        ]),
        ("presence lost at 14 seconds does not restore the first try", &[
            (0, a, no, Some(Start)), (5, a, no, Some(Start)), (6, a, yes, None),
            (20, a, no, Some(Start)), (25, a, no, None), (40, a, no, Some(StopServices)),
        ]),
        ("a new sign-in starts over", &[
            (0, a, no, Some(Start)), (2, b, no, Some(Start)), (4, None, no, None),
            (6, None, no, None), (8, a, no, Some(Start)),
        ]),
        ("no answer cannot start a try or stop the services", &[
            (0, a, None, None), (40, a, None, None), (100, a, no, Some(Start)),
            (102, a, no, None), (104, a, None, None), (140, a, None, None),
            (150, a, no, None), (153, a, no, Some(Start)), (163, a, no, Some(Start)),
            (183, a, None, None), (300, a, None, None), (301, a, no, None),
            (321, a, no, Some(StopServices)),
        ]),
        ("no answer breaks continuous presence", &[
            (0, a, no, Some(Start)), (5, a, no, Some(Start)), (6, a, yes, None),
            (20, a, yes, None), (21, a, None, None), (22, a, yes, None), (23, a, no, Some(Start)),
            (28, a, no, None),
        ]),
        ("a missing console sample breaks continuous presence", &[
            (0, a, no, Some(Start)), (5, a, no, Some(Start)), (6, a, yes, None),
            (20, a, yes, None), (21, None, None, None), (22, a, yes, None), (23, a, no, Some(Start)),
            (28, a, no, None),
        ]),
    ] {
        let mut presence = Presence::default();
        let start = Instant::now();
        for &(second, sign_in, present, ref expected) in steps {
            assert_eq!(&presence.tick(sign_in, present, start + Duration::from_secs(second)), expected,
                "{scenario} at {second}s");
        }
    }
}
