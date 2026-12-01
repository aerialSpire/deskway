//! The credentials and authenticated updates of one computer enrollment.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use wire::host_key::{self, Key, KeyChange, KeyUpdate, OfferContext};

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
pub struct Enrollment {
    pub account: String,
    pub host: String,
    pub token: String,
    pub epoch: u64,
    key: String,
    status: Status,
    grants: BTreeMap<String, Grant>,
    removed: BTreeSet<String>,
    switch: Switch,
    applied: Option<KeyUpdate>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
struct Switch {
    counter: u64,
    allow: bool,
    admin: bool,
    stopped: Option<u64>,
}

pub use super::ai::AiState as AiAccess;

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
            switch: Switch::default(),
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

    pub fn ai_access(&self) -> AiAccess {
        super::ai::state(
            self.switch.counter,
            self.status() == Status::Ready && self.switch.allow,
            self.switch.admin,
            self.switch.stopped,
        )
    }

    pub fn stop_ai(&mut self) -> bool {
        if matches!(self.ai_access(), AiAccess::On { .. }) {
            self.switch.stopped = Some(self.switch.counter);
            return true;
        }
        false
    }

    pub fn preserve_stop(&mut self, current: &Self) {
        if self.switch.counter == current.switch.counter && current.switch.stopped == Some(self.switch.counter)
        {
            self.switch.stopped = current.switch.stopped;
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
        for entry in &snapshot.queue {
            if entry.epoch != self.epoch || !entry.authenticated(&key, &self.account, &self.host) {
                continue;
            }
            match &entry.change {
                KeyChange::AiRemoval { grant, .. } => {
                    grants.remove(grant);
                }
                KeyChange::AiSwitch {
                    counter,
                    allow: false,
                    ..
                } if *counter > self.switch.counter => grants.clear(),
                _ => {}
            }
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
                if state.apply(entry, &snapshot.grants).is_none() {
                    self.latch(Status::SignInAgain, &save)?;
                    return Ok(Status::SignInAgain);
                }
                state.applied = Some(entry.clone());
                save(&state)?;
                *self = state;
            }
            ack(&entry.id, self.epoch)?;
        }
        if self.epoch != snapshot.epoch {
            self.latch(Status::SignInAgain, &save)?;
        }
        Ok(self.status())
    }

    fn apply(&mut self, entry: &KeyUpdate, active: &BTreeSet<String>) -> Option<()> {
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
            return Some(());
        }
        if !entry.authenticated(&key, &self.account, &self.host) {
            return None;
        }
        match &entry.change {
            KeyChange::AiGrant {
                ai_id, grant, key, ..
            } => {
                if self.removed.contains(grant) || !active.contains(grant) {
                    return Some(());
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
            KeyChange::AiSwitch {
                counter,
                allow,
                admin,
                ..
            } => {
                if *counter > self.switch.counter {
                    self.switch.counter = *counter;
                    self.switch.allow = *allow;
                    self.switch.admin = *allow && *admin;
                }
            }
            KeyChange::Rekey { .. } => return None,
        }
        Some(())
    }

    pub fn require_current(&self, account: &str, host: &str, token: &str) -> Result<()> {
        if self.account == account
            && self.host == host
            && self.token == token
            && self.status() == Status::Ready
        {
            return Ok(());
        }
        Err(anyhow!("sign in again on this computer"))
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct LiveAuthority {
    pub logins: BTreeSet<String>,
    pub grants: BTreeSet<String>,
}

#[cfg(test)]
mod tests {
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
        enrollment.switch = Switch {
            counter: 1,
            allow: true,
            admin: false,
            stopped: None,
        };
        assert!(enrollment.grant("ai", "grant").is_some());
        assert!(enrollment.stop_ai());
        assert_eq!(enrollment.ai_access(), AiAccess::Stopped);
        assert!(enrollment.grant("ai", "grant").is_none());
        enrollment.switch.counter += 1;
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
    fn admission_uses_the_enrollment_and_both_descriptions() {
        let (enrollment, _, v) = fixture();
        let context_json = v["context"].to_string();
        let context: OfferContext<'_> = serde_json::from_str(&context_json).unwrap();
        let offer = v["offer"].as_str().unwrap();
        let answer = v["answer"].as_str().unwrap();
        assert!(enrollment
            .require_current(context.account, context.host, "host token")
            .is_ok());
        assert!(enrollment.controller_offer(&context, offer, v["offer_tag"].as_str().unwrap()));
        assert_eq!(
            enrollment.controller_answer(&context, offer, answer),
            v["answer_tag"].as_str().map(String::from)
        );
    }
}
