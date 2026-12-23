//! The credentials and authenticated updates of one computer enrollment.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::Result;
use serde::{Deserialize, Serialize};
use wire::host_key::{self, Key, KeyChange, KeyUpdate, OfferContext};
use wire::types::Level;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    #[default]
    Ready,
    SignInAgain,
    Removed,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Snapshot {
    pub status: Status,
    #[serde(default)]
    pub epoch: u64,
    #[serde(default)]
    pub logins: BTreeSet<String>,
    #[serde(default)]
    pub grants: BTreeSet<String>,
    #[serde(default)]
    pub queue: Vec<KeyUpdate>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct Grant {
    pub ai_id: String,
    pub key: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(from = "Stored")]
pub struct Enrollment {
    pub account: String,
    pub host: String,
    pub token: String,
    pub epoch: u64,
    key: String,
    status: Status,
    grants: BTreeMap<String, Grant>,
    removed: BTreeSet<String>,
    /// The latest applied switch of each device: the host's own under its id, proxied devices
    /// under theirs (docs/devices.md, Access).
    switches: BTreeMap<String, Switch>,
    /// The newest local AI Stop, which holds for a device until an enable of it signs this.
    resume: Option<String>,
    #[serde(rename = "ai_stopped")]
    stopped: bool,
    applied: Option<KeyUpdate>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
struct Switch {
    counter: u64,
    /// None: AI may not use the device.
    level: Option<Level>,
    browser: bool,
    admin: bool,
}

/// An enrollment as saved: by this release, or by one before device switches, whose single
/// switch was the host's own and allowed everything when on.
#[derive(Deserialize)]
struct Stored {
    account: String,
    host: String,
    token: String,
    epoch: u64,
    key: String,
    status: Status,
    grants: BTreeMap<String, Grant>,
    removed: BTreeSet<String>,
    #[serde(default)]
    switches: BTreeMap<String, Switch>,
    #[serde(default)]
    resume: Option<String>,
    #[serde(default, rename = "ai_stopped")]
    stopped: bool,
    #[serde(default)]
    switch: Option<HostSwitch>,
    applied: Option<KeyUpdate>,
}

#[derive(Deserialize)]
struct HostSwitch {
    counter: u64,
    allow: bool,
    admin: bool,
    resume: Option<String>,
    #[serde(default, rename = "ai_stopped")]
    stopped: bool,
}

impl From<Stored> for Enrollment {
    fn from(s: Stored) -> Self {
        let (mut switches, mut resume, mut stopped) = (s.switches, s.resume, s.stopped);
        if let Some(old) = s.switch {
            if old.counter > 0 {
                let level = old.allow.then_some(Level::Full);
                switches.insert(s.host.clone(), Switch { counter: old.counter, level, browser: true, admin: old.allow && old.admin });
            }
            (resume, stopped) = (old.resume, old.stopped);
        }
        Self {
            account: s.account, host: s.host, token: s.token, epoch: s.epoch, key: s.key, status: s.status,
            grants: s.grants, removed: s.removed, switches, resume, stopped, applied: s.applied,
        }
    }
}

pub use super::ai::AiState as AiAccess;

enum UpdateEffect {
    Accepted,
    Ignored,
}

impl Enrollment {
    pub fn new(account: String, host: String, token: String, epoch: u64, key: &Key) -> Self {
        Self {
            account,
            host,
            token,
            epoch,
            key: host_key::encode(key),
            status: Status::Ready,
            grants: BTreeMap::new(),
            removed: BTreeSet::new(),
            switches: BTreeMap::new(),
            resume: None,
            stopped: false,
            applied: None,
        }
    }

    fn key(&self) -> Option<Key> {
        (self.status == Status::Ready)
            .then(|| host_key::decode(&self.key))
            .flatten()
    }

    pub fn status(&self) -> Status {
        match self.status {
            Status::Ready if self.key().is_none() || self.epoch == 0 => Status::SignInAgain,
            status => status,
        }
    }

    /// What AI clients may do on this host now: on while any of its devices allows AI and no
    /// local Stop holds; administrator rights come from the host's own device only.
    pub fn ai_access(&self) -> AiAccess {
        let admin = self.switches.get(&self.host).is_some_and(|s| s.admin);
        super::ai::state(
            self.status() == Status::Ready && self.switches.values().any(|s| s.level.is_some()),
            admin,
            self.stopped,
        )
    }

    /// The level AI clients have on one device now; None when AI may not use it.
    pub fn ai_level(&self, device: &str) -> Option<Level> {
        if !matches!(self.ai_access(), AiAccess::On { .. }) {
            return None;
        }
        self.switches.get(device)?.level
    }

    /// The level AI clients have on each device they may use now.
    pub fn ai_levels(&self) -> BTreeMap<String, Level> {
        self.switches.keys().filter_map(|device| Some((device.clone(), self.ai_level(device)?))).collect()
    }

    /// Whether the account's browsers may open a device: the host's own device until a switch
    /// says otherwise, a proxied device only once a switch allows it.
    pub fn browser_allowed(&self, device: &str) -> bool {
        match self.switches.get(device) {
            Some(switch) => switch.browser,
            None => device == self.host,
        }
    }

    /// The browser half of a device's switch, as an applied update leaves it.
    #[cfg(test)]
    pub fn set_browser(&mut self, device: &str, counter: u64, browser: bool) {
        self.switches.insert(device.into(), Switch { counter, level: None, browser, admin: false });
    }

    pub fn stop_ai(&mut self) -> bool {
        if matches!(self.ai_access(), AiAccess::On { .. }) {
            self.resume = Some(wire::challenge::new_nonce());
            self.stopped = true;
            return true;
        }
        false
    }

    pub fn ai_resume(&self) -> Option<&str> {
        self.resume.as_deref()
    }

    pub fn merge_ai_stop(&mut self, resume: &str) {
        if self.ai_resume() != Some(resume) {
            self.resume = Some(resume.to_owned());
            self.stopped = true;
        }
    }

    pub fn grant(&self, ai_id: &str, id: &str) -> Option<&Grant> {
        if !matches!(self.ai_access(), AiAccess::On { .. }) {
            return None;
        }
        self.grants
            .get(id)
            .filter(|grant| grant.ai_id == ai_id && !self.removed.contains(id))
    }

    pub fn controller_offer(&self, context: &OfferContext<'_>, sdp: &str, mac: &str) -> bool {
        context.account == self.account
            && context.host == self.host
            && !context.device.is_empty()
            && context.epoch == self.epoch
            && context.ai.is_empty()
            && context.grant.is_empty()
            && self
                .key()
                .is_some_and(|key| host_key::verify(&key, &context.offer(sdp), mac))
    }

    pub fn controller_answer(
        &self,
        context: &OfferContext<'_>,
        offer: &str,
        answer: &str,
    ) -> Option<String> {
        let key = self.key()?;
        Some(host_key::encode(&host_key::mac(
            &key,
            &context.answer(offer, answer),
        )))
    }

    pub fn latch(&mut self, status: Status, save: &impl Fn(&Self) -> Result<()>) -> Result<()> {
        // Close admission in memory even if the state file cannot currently be written.
        self.status = status;
        self.grants.clear();
        save(self)
    }

    // Revocation is applied by the caller before disk I/O. The result includes unknown
    // login and grant IDs by omission and authenticated switch-off before the queue drains.
    pub fn live_authority(&self, snapshot: &Snapshot) -> LiveAuthority {
        if snapshot.status != Status::Ready
            || self.status() != Status::Ready
            || snapshot.epoch != self.epoch
        {
            return LiveAuthority::default();
        }
        let Some(key) = self.key() else {
            return LiveAuthority::default();
        };
        let mut grants = snapshot.grants.clone();
        let mut allowing: BTreeMap<&str, bool> = self.switches.iter().map(|(id, s)| (id.as_str(), s.level.is_some())).collect();
        for entry in &snapshot.queue {
            if entry.epoch != self.epoch || !entry.authenticated(&key, &self.account, &self.host) {
                continue;
            }
            if let KeyChange::AiRemoval { grant, .. } = &entry.change {
                grants.remove(grant);
            }
            let switch = entry.change.switch(&self.host);
            if let Some(off) = switch.filter(|s| s.level.is_none() && s.counter > self.counter(s.device)) {
                allowing.insert(off.device, false);
            }
        }
        // AI switched off on every device holds before the queue drains.
        if !allowing.values().any(|allow| *allow) {
            grants.clear();
        }
        LiveAuthority {
            logins: snapshot.logins.clone(),
            grants,
        }
    }

    pub fn synchronize(
        &mut self,
        snapshot: &Snapshot,
        save: impl Fn(&Self) -> Result<()>,
        ack: impl Fn(&str, u64) -> Result<()>,
    ) -> Result<Status> {
        let status = if snapshot.status == Status::Removed {
            Status::Removed
        } else if self.status() != Status::Ready {
            self.status()
        } else if snapshot.status == Status::SignInAgain || snapshot.epoch < self.epoch {
            Status::SignInAgain
        } else {
            Status::Ready
        };
        if status != Status::Ready {
            self.latch(status, &save)?;
            return Ok(status);
        }

        // A previously granted identity is withdrawn even when a key write would block
        // parsing later entries. Keep its approval ID so it cannot be silently restored.
        let withdrawn: Vec<_> = self
            .grants
            .keys()
            .filter(|id| !snapshot.grants.contains(*id))
            .cloned()
            .collect();
        if !withdrawn.is_empty() {
            let mut state = self.clone();
            for id in withdrawn {
                state.grants.remove(&id);
                state.removed.insert(id);
            }
            save(&state)?;
            *self = state;
        }
        for entry in &snapshot.queue {
            if self.applied.as_ref() != Some(entry) {
                let mut state = self.clone();
                match state.apply(entry, &snapshot.grants) {
                    Some(UpdateEffect::Accepted) => {
                        state.applied = Some(entry.clone());
                        save(&state)?;
                        *self = state;
                    }
                    Some(UpdateEffect::Ignored) => {}
                    None => {
                        self.latch(Status::SignInAgain, &save)?;
                        return Ok(Status::SignInAgain);
                    }
                }
            }
            ack(&entry.id, self.epoch)?;
        }
        if self.epoch != snapshot.epoch {
            self.latch(Status::SignInAgain, &save)?;
        }
        Ok(self.status())
    }

    fn apply(&mut self, entry: &KeyUpdate, active: &BTreeSet<String>) -> Option<UpdateEffect> {
        let key = self.key()?;
        if entry.epoch != self.epoch
            || self
                .applied
                .as_ref()
                .is_some_and(|last| last.id == entry.id)
            || host_key::decode::<16>(&entry.id).is_none()
        {
            return None;
        }
        if let KeyChange::Rekey { next, .. } = entry.change {
            if self.epoch.checked_add(1)? != next {
                return None;
            }
            let updated = entry.open(&key, &self.account, &self.host)?;
            self.epoch = next;
            self.key = host_key::encode(&updated);
            self.grants.clear();
            self.removed.clear();
            return Some(UpdateEffect::Accepted);
        }
        if !entry.authenticated(&key, &self.account, &self.host) {
            return None;
        }
        match &entry.change {
            KeyChange::AiGrant {
                ai_id, grant, key, ..
            } => {
                if self.removed.contains(grant) || !active.contains(grant) {
                    return Some(UpdateEffect::Accepted);
                }
                self.grants.insert(
                    grant.clone(),
                    Grant {
                        ai_id: ai_id.clone(),
                        key: key.clone(),
                    },
                );
            }
            KeyChange::AiRemoval { grant, .. } => {
                self.grants.remove(grant);
                self.removed.insert(grant.clone());
            }
            KeyChange::DeviceSwitch { .. } | KeyChange::AiSwitch { .. } => {
                let host = self.host.clone();
                let Some(switch) = entry.change.switch(&host) else {
                    return Some(UpdateEffect::Ignored);
                };
                self.set_switch(&switch);
            }
            KeyChange::Rekey { .. } => return None,
        }
        Some(UpdateEffect::Accepted)
    }

    fn counter(&self, device: &str) -> u64 {
        self.switches.get(device).map_or(0, |s| s.counter)
    }

    fn set_switch(&mut self, new: &host_key::Switch<'_>) {
        let current = self.switches.get(new.device).cloned().unwrap_or_default();
        if new.counter <= current.counter {
            return;
        }
        let mut next = Switch { counter: new.counter, level: new.level, browser: new.browser, admin: new.admin };
        if new.level.is_some() {
            if self.resume.is_none() || self.resume.as_deref() == new.resume {
                // It lifts the Stop for its own device alone: the others stay off until switched on.
                if std::mem::take(&mut self.stopped) {
                    for switch in self.switches.values_mut() {
                        (switch.level, switch.admin) = (None, false);
                    }
                }
            } else {
                // Signed without knowing of the newest local Stop: it may take from AI, not give.
                next.level = current.level.zip(new.level).map(|(old, new)| old.min(new));
                next.admin = current.admin && new.admin;
            }
        }
        self.switches.insert(new.device.to_owned(), next);
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct LiveAuthority {
    pub logins: BTreeSet<String>,
    pub grants: BTreeSet<String>,
}

/// A switch for `device` signed with `key`, as a browser of the account signs one: AI at the
/// full level when allowed, browsers allowed.
#[cfg(test)]
pub(crate) fn signed_switch(
    enrollment: &Enrollment,
    key: &Key,
    device: &str,
    counter: u64,
    allow: bool,
    admin: bool,
    resume: Option<&str>,
) -> KeyUpdate {
    let id = host_key::encode(&[counter as u8; 16]);
    let level = allow.then_some(Level::Full);
    let message = host_key::fields(&[
        b"device-switch",
        enrollment.account.as_bytes(),
        enrollment.host.as_bytes(),
        enrollment.epoch.to_string().as_bytes(),
        id.as_bytes(),
        counter.to_string().as_bytes(),
        device.as_bytes(),
        if allow { b"1" } else { b"0" },
        level.map(Level::as_str).unwrap_or_default().as_bytes(),
        b"1",
        if admin { b"1" } else { b"0" },
        resume.unwrap_or_default().as_bytes(),
    ]);
    KeyUpdate {
        id,
        epoch: enrollment.epoch,
        change: KeyChange::DeviceSwitch {
            counter,
            device: device.to_owned(),
            allow,
            level,
            browser: true,
            admin,
            resume: resume.map(str::to_owned),
            mac: host_key::encode(&host_key::mac(key, &message)),
        },
    }
}

#[cfg(test)]
mod tests {
    use anyhow::anyhow;
    use std::cell::Cell;

    use serde_json::Value;

    use super::*;

    fn fixture() -> (Enrollment, Snapshot, Value) {
        let vector: Value =
            serde_json::from_str(include_str!("../../../proto/host-key-vectors.json")).unwrap();
        let context = &vector["context"];
        let key = host_key::decode(vector["key"].as_str().unwrap()).unwrap();
        let enrollment = Enrollment::new(
            context["account"].as_str().unwrap().into(),
            context["host"].as_str().unwrap().into(),
            "host token".into(),
            context["epoch"].as_u64().unwrap(),
            &key,
        );
        let snapshot = Snapshot {
            status: Status::Ready,
            epoch: enrollment.epoch + 1,
            logins: BTreeSet::from(["new login".into()]),
            grants: BTreeSet::new(),
            queue: vec![serde_json::from_value(vector["rekey"].clone()).unwrap()],
        };
        (enrollment, snapshot, vector)
    }

    #[test]
    fn revocation_is_available_before_a_failed_key_save() {
        let (mut enrollment, snapshot, _) = fixture();
        let prior = enrollment.clone();
        assert_eq!(
            enrollment.live_authority(&snapshot),
            LiveAuthority::default()
        );
        let result = enrollment.synchronize(
            &snapshot,
            |_| Err(anyhow!("disk full")),
            |_, _| panic!("an uncommitted update was acknowledged"),
        );
        assert!(result.is_err());
        assert_eq!(enrollment, prior);
    }

    #[test]
    fn rekey_saves_before_acknowledgement_and_acknowledges_an_exact_retry() {
        let (mut enrollment, snapshot, vector) = fixture();
        let saved = Cell::new(0);
        let result = enrollment.synchronize(
            &snapshot,
            |state| {
                assert_eq!(state.epoch, snapshot.epoch);
                assert_eq!(&state.key, vector["next_key"].as_str().unwrap());
                assert!(state.grants.is_empty());
                saved.set(saved.get() + 1);
                Ok(())
            },
            |_, epoch| {
                assert_eq!(saved.get(), 1);
                assert_eq!(epoch, snapshot.epoch);
                Err(anyhow!("connection dropped after save"))
            },
        );
        assert!(result.is_err());
        assert_eq!(enrollment.epoch, snapshot.epoch);
        assert_eq!(
            enrollment
                .synchronize(
                    &snapshot,
                    |_| panic!("already saved"),
                    |id, epoch| {
                        assert_eq!(id, snapshot.queue[0].id);
                        assert_eq!(epoch, snapshot.epoch);
                        Ok(())
                    }
                )
                .unwrap(),
            Status::Ready
        );
    }

    #[test]
    fn reset_and_removal_take_precedence_over_the_queue() {
        for status in [Status::SignInAgain, Status::Removed] {
            let (mut enrollment, mut snapshot, _) = fixture();
            snapshot.status = status;
            assert_eq!(
                enrollment.live_authority(&snapshot),
                LiveAuthority::default()
            );
            assert_eq!(
                enrollment
                    .synchronize(
                        &snapshot,
                        |state| {
                            assert_eq!(state.status(), status);
                            assert_eq!(state.epoch, 7);
                            Ok(())
                        },
                        |_, _| panic!("queued update applied after revocation")
                    )
                    .unwrap(),
                status
            );
        }
    }

    #[test]
    fn a_grant_requires_the_local_switch_and_cannot_undo_stop_or_removal() {
        let (mut enrollment, mut snapshot, _) = fixture();
        snapshot.epoch = enrollment.epoch;
        snapshot.queue.clear();
        snapshot.grants.insert("grant".into());
        enrollment.grants.insert(
            "grant".into(),
            Grant {
                ai_id: "ai".into(),
                key: "public key".into(),
            },
        );
        assert!(enrollment.grant("ai", "grant").is_none());
        let host = enrollment.host.clone();
        enrollment.switches.insert(host, Switch { counter: 1, level: Some(Level::Full), ..Switch::default() });
        assert!(enrollment.grant("ai", "grant").is_some());
        assert!(enrollment.stop_ai());
        assert_eq!(enrollment.ai_access(), AiAccess::Stopped);
        assert!(enrollment.grant("ai", "grant").is_none());
        enrollment.stopped = false;
        assert!(enrollment.grant("ai", "grant").is_some());
        snapshot.grants.clear();
        assert!(enrollment.live_authority(&snapshot).grants.is_empty());
        enrollment
            .synchronize(&snapshot, |_| Ok(()), |_, _| unreachable!())
            .unwrap();
        assert!(enrollment.removed.contains("grant"));
        assert!(enrollment.grant("ai", "grant").is_none());
    }

    #[test]
    fn allow_switches_authenticate_the_current_enable_generation() {
        let (mut enrollment, mut snapshot, _) = fixture();
        let key = enrollment.key().unwrap();
        snapshot.epoch = enrollment.epoch;
        use AiAccess::{Off, On, Stopped};
        let on = On { admin: false };
        let elevated = On { admin: true };
        let mut generation = None;
        for (counter, stop, allow, admin, resume, state, stopped) in [
            (1, false, true, false, None, &on, false),
            (2, true, true, true, None, &Stopped, true),
            (3, false, true, true, Some(false), &Stopped, true),
            (4, false, true, false, Some(true), &on, false),
            (5, false, true, true, None, &on, false),
            (6, true, false, false, None, &Off, true),
            (7, false, true, true, None, &Off, true),
            (8, false, true, true, Some(true), &elevated, false),
        ] {
            if stop {
                assert!(enrollment.stop_ai());
                assert_ne!(enrollment.ai_resume(), generation.as_deref());
                generation = enrollment.ai_resume().map(str::to_owned);
            }
            let resume = match resume {
                Some(true) => generation.as_deref(),
                Some(false) => Some("wrong generation"),
                None => None,
            };
            let host = enrollment.host.clone();
            let update = signed_switch(&enrollment, &key, &host, counter, allow, admin, resume);
            let id = update.id.clone();
            snapshot.queue = vec![update];
            let saved = Cell::new(false);
            let acked = Cell::new(false);
            let status = enrollment
                .synchronize(
                    &snapshot,
                    |_| {
                        saved.set(true);
                        Ok(())
                    },
                    |ack, _| {
                        assert_eq!(ack, id);
                        acked.set(true);
                        Ok(())
                    },
                )
                .unwrap();
            assert_eq!(status, Status::Ready, "switch {counter}");
            assert!(acked.get(), "switch {counter}");
            assert!(saved.get(), "switch {counter}");
            assert_eq!(enrollment.counter(&enrollment.host), counter, "switch {counter}");
            assert_eq!(&enrollment.ai_access(), state, "switch {counter}");
            assert_eq!(enrollment.stopped, stopped, "switch {counter}");
            assert_eq!(
                enrollment.ai_resume(),
                generation.as_deref(),
                "switch {counter}"
            );
        }
    }

    #[test]
    fn a_stop_marker_only_changes_a_different_generation() {
        for (resume, stopped, want_stopped) in [
            (None, false, true),
            (Some("older"), false, true),
            (Some("current"), true, true),
            (Some("current"), false, false),
        ] {
            let (mut enrollment, _, _) = fixture();
            enrollment.resume = resume.map(str::to_owned);
            enrollment.stopped = stopped;
            enrollment.merge_ai_stop("current");
            assert_eq!(enrollment.ai_resume(), Some("current"));
            assert_eq!(enrollment.stopped, want_stopped);
        }
    }

    #[test]
    fn device_switches_set_each_devices_level_and_browser_access_on_their_own() {
        let (mut enrollment, mut snapshot, _) = fixture();
        let key = enrollment.key().unwrap();
        snapshot.epoch = enrollment.epoch;
        let host = enrollment.host.clone();
        let phone = "fedcba9876543210fedcba9876543210";
        assert!(enrollment.browser_allowed(&host), "a host's own device opens before any switch");
        assert!(!enrollment.browser_allowed(phone), "a proxied device waits for a switch");
        let apply = |enrollment: &mut Enrollment, snapshot: &mut Snapshot, counter, admin| {
            snapshot.queue = vec![signed_switch(enrollment, &key, phone, counter, true, admin, None)];
            enrollment.synchronize(snapshot, |_| Ok(()), |_, _| Ok(())).unwrap();
        };
        apply(&mut enrollment, &mut snapshot, 1, false);
        assert_eq!(enrollment.ai_level(phone), Some(Level::Full));
        assert_eq!(enrollment.ai_level(&host), None, "the host's own device is not switched");
        assert!(enrollment.browser_allowed(phone));
        assert_eq!(enrollment.ai_access(), AiAccess::On { admin: false });
        // Administrator rights exist on the host's own device only.
        apply(&mut enrollment, &mut snapshot, 2, true);
        assert_eq!(enrollment.switches[phone].counter, 1, "admin on a proxied device is ignored");
        // A local Stop holds for every device.
        assert!(enrollment.stop_ai());
        assert_eq!(enrollment.ai_level(phone), None);
        // A switch signed before that Stop was known still closes the device to browsers.
        let stale = host_key::Switch { counter: 3, device: phone, level: Some(Level::Basic), browser: false, admin: false, resume: None };
        enrollment.set_switch(&stale);
        assert!(!enrollment.browser_allowed(phone));
        assert_eq!((enrollment.ai_access(), enrollment.switches[phone].level), (AiAccess::Stopped, Some(Level::Basic)));
        // Turning AI on again for one device leaves it off for the others.
        let resume = enrollment.ai_resume().map(str::to_owned);
        let again = host_key::Switch { counter: 1, device: &host, level: Some(Level::View), browser: true, admin: false, resume: resume.as_deref() };
        enrollment.set_switch(&again);
        assert_eq!((enrollment.ai_level(&host), enrollment.ai_level(phone)), (Some(Level::View), None));
    }

    #[test]
    fn a_switch_from_before_device_switches_applies_to_the_host_and_stays_applied() {
        let (mut enrollment, mut snapshot, vectors) = fixture();
        snapshot.epoch = enrollment.epoch;
        let host = enrollment.host.clone();
        let old: Vec<KeyUpdate> = serde_json::from_value(vectors["ai_switches"].clone()).unwrap();
        enrollment.switches.insert(host.clone(), Switch { counter: 2, level: Some(Level::Full), browser: true, admin: true });
        snapshot.grants = BTreeSet::from(["grant".into()]);
        snapshot.queue = vec![old[0].clone()];
        assert!(enrollment.live_authority(&snapshot).grants.is_empty(), "off ends AI before the queue drains");
        for (update, access) in [(&old[0], AiAccess::Off), (&old[1], AiAccess::On { admin: true })] {
            snapshot.queue = vec![update.clone()];
            enrollment.synchronize(&snapshot, |_| Ok(()), |_, _| Ok(())).unwrap();
            assert_eq!(enrollment.ai_access(), access);
            assert!(enrollment.browser_allowed(&host));
            let loaded: Enrollment = serde_json::from_value(serde_json::to_value(&enrollment).unwrap()).unwrap();
            assert_eq!(loaded.applied.as_ref(), Some(update), "a saved one loads");
        }
        assert_eq!(enrollment.ai_level(&host), Some(Level::Full));
    }

    #[test]
    fn an_enrollment_saved_before_device_switches_keeps_its_authority() {
        let (enrollment, _, _) = fixture();
        let mut saved = serde_json::to_value(&enrollment).unwrap();
        let object = saved.as_object_mut().unwrap();
        object.remove("switches");
        object.remove("resume");
        object.remove("ai_stopped");
        object.insert("switch".into(), serde_json::json!({"counter": 5, "allow": true, "admin": true, "resume": "r", "ai_stopped": false}));
        let loaded: Enrollment = serde_json::from_value(saved).unwrap();
        assert_eq!(loaded.ai_level(&loaded.host), Some(Level::Full), "AI that was on keeps everything");
        assert_eq!(loaded.ai_access(), AiAccess::On { admin: true });
        assert!(loaded.browser_allowed(&loaded.host));
        assert_eq!((loaded.ai_resume(), loaded.switches[&loaded.host].counter), (Some("r"), 5));
        let again: Enrollment = serde_json::from_value(serde_json::to_value(&loaded).unwrap()).unwrap();
        assert_eq!(again, loaded, "saving and loading again changes nothing");
    }

    #[test]
    fn admission_uses_the_enrollment_and_both_descriptions() {
        let (enrollment, _, v) = fixture();
        let context_json = v["context"].to_string();
        let context: OfferContext<'_> = serde_json::from_str(&context_json).unwrap();
        let offer = v["offer"].as_str().unwrap();
        let answer = v["answer"].as_str().unwrap();
        assert!(enrollment.controller_offer(&context, offer, v["offer_tag"].as_str().unwrap()));
        assert_eq!(
            enrollment.controller_answer(&context, offer, answer),
            v["answer_tag"].as_str().map(String::from)
        );
    }
}
