//! Checking that an offer comes from a trusted device, and the resume tokens that let a browser
//! reconnect after a network drop without another passkey prompt.

use std::time::{Duration, Instant};

use anyhow::{bail, ensure, Context, Result};
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use serde_json::Value;

use super::webauthn::raw_ok;
use super::{hmac_ok, Trust};
use wire::crypto::{hex, random, sha256};
use wire::challenge::{connect_v3, connect_v4, resume_v3, resume_v4};
use wire::control::Control;
use wire::types::Role;

/// Resume tokens never outlive the passkey check they come from by more than this.
pub(super) const RESUME_FOR: Duration = Duration::from_secs(8 * 3600);

/// A verified offer.
pub struct Verified {
    /// The controller's credential id.
    pub controller: String,
    pub name: String,
    /// What it is: a browser takes the desk seat, an AI client the AI seat.
    pub role: Role,
    /// When the passkey last proved it was present. Resume tokens never outlive this by more
    /// than eight hours, however often they are renewed.
    pub since: Instant,
    /// The host-generated identity of this page's authenticated resume chain.
    pub page: String,
}

impl Verified {
    pub fn resume_until(&self) -> Instant {
        self.since + RESUME_FOR
    }
}

pub(super) struct Resume {
    pub(super) key: [u8; 32],
    pub(super) controller: String,
    pub(super) name: String,
    pub(super) expires: Instant,
    pub(super) since: Instant,
    pub(super) page: String,
}

impl Trust {
    /// Checks that an offer comes from a trusted device. `nonce` is the single-use nonce this
    /// host issued for the session (the caller has checked it); the proof must cover it, so a
    /// captured offer cannot be replayed and no clock is involved.
    pub fn verify_offer(&mut self, session: &str, nonce: &str, sdp: &str, force: bool, auth: &Value) -> Result<Verified> {
        self.verify_offer_proof(session, nonce, sdp, force, auth, false)
    }

    /// Verifies an offer whose v4 proof also covers unified mode.
    pub fn verify_unified_offer(&mut self, session: &str, nonce: &str, sdp: &str, force: bool, auth: &Value) -> Result<Verified> {
        self.verify_offer_proof(session, nonce, sdp, force, auth, true)
    }

    fn verify_offer_proof(&mut self, session: &str, nonce: &str, sdp: &str, force: bool, auth: &Value, unified: bool) -> Result<Verified> {
        let t = Instant::now();
        self.resume.retain(|_, r| r.expires > t);
        ensure!(!session.is_empty() && session.len() <= 64, "bad session id");
        ensure!(!nonce.is_empty() && auth["nonce"].as_str() == Some(nonce), "offer does not cover this host's nonce");
        match auth["k"].as_str() {
            Some("dk") => {
                let cred = auth["cred"].as_str().unwrap_or_default();
                let c = self.trusted.iter().find(|c| c.id == cred).cloned().context("this device is not trusted by this computer")?;
                let transcript = if unified { connect_v4 } else { connect_v3 };
                let challenge = sha256(transcript(&self.host_id, session, nonce, force, sdp).as_bytes());
                ensure!(raw_ok(c.alg, &c.key, &challenge, auth["sig"].as_str().unwrap_or_default()), "device signature does not match");
                Ok(Verified { controller: c.id, name: c.name, role: c.role, since: t, page: hex(&random::<16>()) })
            }
            Some("rs") => {
                let id = auth["id"].as_str().unwrap_or_default();
                let r = self.resume.get(id).context("resume token expired")?;
                let mac = STANDARD.decode(auth["mac"].as_str().unwrap_or_default()).unwrap_or_default();
                let transcript = if unified { resume_v4 } else { resume_v3 };
                ensure!(hmac_ok(&r.key, &transcript(&self.host_id, session, nonce, force, sdp), &mac), "bad resume token");
                // Only browsers are given resume tokens.
                Ok(Verified { controller: r.controller.clone(), name: r.name.clone(), role: Role::Browser, since: r.since, page: r.page.clone() })
            }
            _ => bail!("offer is not signed"),
        }
    }

    /// A token for reconnecting without another passkey prompt, sent over the encrypted channel.
    pub fn issue_resume(&mut self, v: &Verified) -> Control {
        let id = URL_SAFE_NO_PAD.encode(random::<16>());
        let key = random::<32>();
        self.resume.insert(id.clone(), Resume { key, controller: v.controller.clone(), name: v.name.clone(), expires: v.resume_until(), since: v.since, page: v.page.clone() });
        Control::Resume { id, k: STANDARD.encode(key) }
    }

    /// A session ended `taken` or `ended`: the controller that held it does not come back by
    /// itself.
    pub fn revoke_resume(&mut self, controller: &str) {
        self.resume.retain(|_, r| r.controller != controller);
    }

    /// Revokes every token, including those from earlier sessions.
    pub fn clear_resume(&mut self) {
        self.resume.clear();
    }

    #[cfg(test)]
    pub(crate) fn resume_count(&self) -> usize {
        self.resume.len()
    }
}
