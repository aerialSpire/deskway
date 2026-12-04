//! Password verification and the host-wide attempt limit for locked workspaces.
#![cfg_attr(not(desktop_host), allow(dead_code))]

use std::sync::Mutex;
use std::time::{Duration, Instant};

use wire::control::{Control, UnlockResult};

const ATTEMPTS: u8 = 5;
const COOLDOWN: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Verification { Verified, Wrong, Unavailable }

pub(crate) trait Verifier: Send + Sync {
    fn account(&self, user: u64) -> Option<String>;
    // None means the platform returned before calling its password verifier.
    fn verify(&self, user: u64, password: &str) -> Option<Verification>;
}

#[derive(Default)]
struct RateLimit {
    failures: u8,
    until: Option<Instant>,
}

impl RateLimit {
    fn wait(&mut self, now: Instant) -> Option<u32> {
        let remaining = self.until?.saturating_duration_since(now);
        if remaining.is_zero() {
            *self = Self::default();
            return None;
        }
        Some(remaining.as_secs() as u32 + u32::from(remaining.subsec_nanos() != 0))
    }

    fn record(&mut self, now: Instant, outcome: Verification) -> Control {
        match outcome {
            Verification::Verified => {
                *self = Self::default();
                reply(UnlockResult::Ok)
            }
            Verification::Wrong => {
                self.failures += 1;
                let tries = ATTEMPTS - self.failures;
                if tries == 0 { self.until = Some(now + COOLDOWN); }
                Control::WorkspaceUnlockResult { result: UnlockResult::Wrong, tries: Some(tries), seconds: None }
            }
            Verification::Unavailable => reply(UnlockResult::Unavailable),
        }
    }
}

pub(crate) fn reply(result: UnlockResult) -> Control {
    Control::WorkspaceUnlockResult { result, tries: None, seconds: None }
}

pub(crate) struct Unlock {
    limit: Mutex<RateLimit>,
    verifier: Box<dyn Verifier>,
}

#[cfg(not(desktop_host))]
struct NoConsole;

#[cfg(not(desktop_host))]
impl Verifier for NoConsole {
    fn account(&self, _: u64) -> Option<String> { None }
    fn verify(&self, _: u64, _: &str) -> Option<Verification> { None }
}

impl Default for Unlock {
    fn default() -> Self {
        #[cfg(windows)]
        let verifier = crate::platform::workspace::ConsoleVerifier;
        #[cfg(target_os = "macos")]
        let verifier = crate::platform::ConsoleVerifier;
        #[cfg(not(desktop_host))]
        let verifier = NoConsole;
        Self::new(verifier)
    }
}

impl Unlock {
    fn new(verifier: impl Verifier + 'static) -> Self {
        Self { limit: Mutex::default(), verifier: Box::new(verifier) }
    }

    pub fn account(&self, user: u64) -> Option<String> { self.verifier.account(user) }

    // The flag identifies attempts that completed a native password verification call.
    pub fn attempt(&self, user: u64, password: &str, eligible: impl FnOnce() -> bool, grant: impl FnOnce() -> bool) -> (Control, bool) {
        let unavailable = || (reply(UnlockResult::Unavailable), false);
        // Serialize the check, the native call and recording the result across connections.
        let Ok(mut limit) = self.limit.try_lock() else { return unavailable(); };
        if !eligible() { return unavailable(); }
        if let Some(seconds) = limit.wait(Instant::now()) {
            return (Control::WorkspaceUnlockResult { result: UnlockResult::Wait, tries: None, seconds: Some(seconds) }, false);
        }
        if password.is_empty() || password.len() > 4096 || password.contains('\0') {
            return unavailable();
        }
        let Some(checked) = self.verifier.verify(user, password) else { return unavailable(); };
        let outcome = match checked {
            Verification::Verified if !grant() => Verification::Unavailable,
            outcome => outcome,
        };
        (limit.record(Instant::now(), outcome), true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn five_failures_start_a_host_wide_cooldown_and_success_clears_the_count() {
        let now = Instant::now();
        let mut state = RateLimit::default();
        for left in (0..ATTEMPTS).rev() {
            assert_eq!(state.wait(now), None);
            assert_eq!(state.record(now, Verification::Wrong),
                Control::WorkspaceUnlockResult { result: UnlockResult::Wrong, tries: Some(left), seconds: None });
        }
        assert_eq!(state.wait(now), Some(300));
        assert_eq!(state.wait(now + COOLDOWN - Duration::from_millis(500)), Some(1));
        assert_eq!(state.wait(now + COOLDOWN), None);
        state.record(now, Verification::Wrong);
        state.record(now, Verification::Unavailable);
        assert_eq!(state.failures, 1);
        state.record(now, Verification::Verified);
        assert_eq!(state.failures, 0);
    }

    /// Test passwords are random, so no fixed secret appears in the code.
    struct Fake { good: String, expired: String }
    impl Fake {
        fn new() -> Self {
            let word = || wire::crypto::hex(&wire::crypto::random::<8>());
            Self { good: word(), expired: word() }
        }
    }
    impl Verifier for Fake {
        fn account(&self, user: u64) -> Option<String> { (user == 42).then(|| "Console user".into()) }
        fn verify(&self, user: u64, password: &str) -> Option<Verification> {
            self.account(user)?;
            Some(if password == self.good { Verification::Verified }
                else if password == self.expired { Verification::Unavailable }
                else { Verification::Wrong })
        }
    }

    #[test]
    fn verification_only_grants_the_still_current_session() {
        let fake = Fake::new();
        let (good, expired, wrong) = (fake.good.clone(), fake.expired.clone(), format!("{}-", fake.good));
        let unlock = Unlock::new(fake);
        let unavailable = reply(UnlockResult::Unavailable);
        assert_eq!(unlock.attempt(0, &good, || true, || panic!("wrong sign-in")), (unavailable.clone(), false));
        assert_eq!(unlock.attempt(42, &good, || false, || panic!("ineligible")), (unavailable.clone(), false));
        assert_eq!(unlock.attempt(42, &good[..0], || true, || panic!("malformed")), (unavailable.clone(), false));
        assert_eq!(unlock.attempt(42, &expired, || true, || panic!("native refusal")), (unavailable.clone(), true));
        assert_eq!(unlock.attempt(42, &good, || true, || false), (unavailable, true));
        assert_eq!(unlock.attempt(42, &good, || true, || true), (reply(UnlockResult::Ok), true));
        for _ in 0..ATTEMPTS {
            assert!(unlock.attempt(42, &wrong, || true, || panic!("wrong password")).1);
        }
        let (result, checked) = unlock.attempt(42, &good, || true, || panic!("in cooldown"));
        assert!(matches!(result, Control::WorkspaceUnlockResult { result: UnlockResult::Wait, .. }));
        assert!(!checked);
    }
}
