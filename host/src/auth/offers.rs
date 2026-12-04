//! Identity proved by one offer. Page handles can retain an interrupted transfer or terminal.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use wire::host_key::OfferContext;
use wire::types::{self as types, AuthKind, OfferAuth, Reason, Role};

use super::enrollment::{AiAccess, Enrollment, LiveAuthority};

pub struct Verified {
    pub controller: String,
    pub name: String,
    pub role: Role,
    pub since: Instant,
    pub page: String,
    pub terminal_return: Option<(String, u64)>,
}

impl Verified {
    pub fn retain_until(&self) -> Instant {
        self.since + Duration::from_secs(8 * 3600)
    }
}

/// Signs the host's answer for the browser that sent the offer.
pub type AnswerMac = Box<dyn Fn(&str, &str) -> types::AnswerAuth + Send>;

/// One offer, as the host received it, and what the host knows of the account.
pub struct Offer<'a> {
    pub enrollment: &'a Enrollment,
    pub authority: &'a LiveAuthority,
    pub auth: &'a OfferAuth,
    pub user: &'a str,
    pub login: &'a str,
    pub session: &'a str,
    pub from: Option<&'a str>,
    pub sdp: &'a str,
    /// "unified", "data" or "desktop": signed, so a relay cannot change what was asked for.
    pub mode: &'static str,
    pub takeover: bool,
}

/// Who sent the offer, if its proof holds for this account, computer, key epoch, session and
/// exact SDP. `pages` holds the browser pages that may continue an interrupted transfer;
/// expired ones are dropped.
pub fn verify(
    offer: &Offer<'_>,
    pages: &mut HashMap<(String, String), Instant>,
    now: Instant,
) -> Result<(Verified, Option<AnswerMac>), Reason> {
    let Offer { enrollment, authority, auth, user, login, session, from, sdp, mode, takeover } = *offer;
    if user != enrollment.account {
        return Err(Reason::Auth);
    }
    let page = auth.page.as_deref().unwrap_or_default();
    let epoch = auth.key_epoch;
    let ai = auth.ai_id.as_deref().unwrap_or_default();
    let grant = auth.grant.as_deref().unwrap_or_default();
    let context = OfferContext {
        account: &enrollment.account, host: &enrollment.host, epoch, login, session,
        nonce: &auth.nonce, takeover, page, mode, ai, grant,
    };
    match auth.k {
        AuthKind::HostMac => {
            let (continued, page_proof) = page.split_at_checked(1).unwrap_or_default();
            let (id, terminal_return) = if let Some((id, previous)) = page_proof.split_once('/') {
                let Some((previous, terminal)) = previous.split_once('/') else { return Err(Reason::Auth) };
                let terminal = terminal.parse::<u64>().ok().filter(|&id| id > 0).ok_or(Reason::Auth)?;
                if continued != "=" || previous.is_empty() || previous == session {
                    return Err(Reason::Auth);
                }
                (id, Some((previous.to_owned(), terminal)))
            } else {
                (page_proof, None)
            };
            if !matches!(continued, "+" | "=") || wire::host_key::decode::<16>(id).is_none()
                || !authority.logins.contains(login)
                || !enrollment.controller_offer(&context, sdp, auth.mac.as_deref().unwrap_or_default()) {
                return Err(Reason::Auth);
            }
            pages.retain(|_, until| *until > now);
            if continued == "=" && !pages.contains_key(&(login.to_string(), id.to_string())) {
                return Err(Reason::Ended);
            }
            let enrollment = enrollment.clone();
            let (login_owned, session_owned, nonce, page_owned) =
                (login.to_string(), session.to_string(), auth.nonce.clone(), page.to_string());
            let answer: AnswerMac = Box::new(move |offer, answer| {
                let context = OfferContext {
                    account: &enrollment.account, host: &enrollment.host, epoch, login: &login_owned,
                    session: &session_owned, nonce: &nonce, takeover, page: &page_owned, mode, ai: "", grant: "",
                };
                types::AnswerAuth {
                    sig: enrollment.controller_answer(&context, offer, answer).unwrap_or_default(),
                    hk: String::new(),
                }
            });
            let verified = Verified {
                controller: login.into(), name: from.unwrap_or("Browser").into(),
                role: Role::Browser, since: now, page: id.to_string(), terminal_return,
            };
            Ok((verified, Some(answer)))
        }
        AuthKind::AiV3 => {
            if !matches!(enrollment.ai_access(), AiAccess::On { .. }) {
                return Err(Reason::AiOff);
            }
            let Some(key) = enrollment.grant(ai, grant) else { return Err(Reason::Auth) };
            if !authority.grants.contains(grant) || epoch != enrollment.epoch
                || !super::verify_ai_signature(&key.key, &context.offer(sdp), auth.sig.as_deref().unwrap_or_default()) {
                return Err(Reason::Auth);
            }
            let verified = Verified {
                controller: grant.into(), name: from.unwrap_or("AI").into(),
                role: Role::Ai, since: now, page: String::new(), terminal_return: None,
            };
            Ok((verified, None))
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use wire::host_key::{encode, mac, Key};

    use super::*;

    const KEY: Key = [7; 32];

    fn enrollment() -> Enrollment {
        Enrollment::new("account".into(), "host".into(), "token".into(), 1, &KEY)
    }

    /// A browser's offer auth, signed over what `signed` says, which may differ from the offer.
    fn browser_auth(page: &str, signed: (&str, &str, &str)) -> OfferAuth {
        let (login, mode, sdp) = signed;
        let context = OfferContext {
            account: "account", host: "host", epoch: 1, login, session: "s1", nonce: "n1",
            takeover: false, page, mode, ai: "", grant: "",
        };
        OfferAuth {
            k: AuthKind::HostMac, nonce: "n1".into(), key_epoch: 1, page: Some(page.into()),
            mac: Some(encode(&mac(&KEY, &context.offer(sdp)))), ai_id: None, grant: None, sig: None,
        }
    }

    #[test]
    fn an_offer_is_accepted_only_as_signed_for_this_account_login_mode_and_page() {
        let page_id = encode(&[1; 16]);
        let (new_page, continued) = (format!("+{page_id}"), format!("={page_id}"));
        let enrollment = enrollment();
        let authority = LiveAuthority { logins: BTreeSet::from(["phone".into()]), grants: BTreeSet::new() };
        let now = Instant::now();
        let ai = OfferAuth { k: AuthKind::AiV3, ai_id: Some("claude".into()), grant: Some("g".into()), ..browser_auth(&new_page, ("phone", "desktop", "v=0")) };
        for (name, auth, user, login, sdp, stored, want) in [
            ("a new page", browser_auth(&new_page, ("phone", "desktop", "v=0")), "account", "phone", "v=0", None, Ok(())),
            ("another account", browser_auth(&new_page, ("phone", "desktop", "v=0")), "other", "phone", "v=0", None, Err(Reason::Auth)),
            ("a revoked login", browser_auth(&new_page, ("laptop", "desktop", "v=0")), "account", "laptop", "v=0", None, Err(Reason::Auth)),
            ("a changed SDP", browser_auth(&new_page, ("phone", "desktop", "v=0")), "account", "phone", "v=1", None, Err(Reason::Auth)),
            ("another mode", browser_auth(&new_page, ("phone", "data", "v=0")), "account", "phone", "v=0", None, Err(Reason::Auth)),
            ("a malformed page", browser_auth("+short", ("phone", "desktop", "v=0")), "account", "phone", "v=0", None, Err(Reason::Auth)),
            ("a page that continues", browser_auth(&continued, ("phone", "desktop", "v=0")), "account", "phone", "v=0", Some(now + Duration::from_secs(60)), Ok(())),
            ("a page never seen", browser_auth(&continued, ("phone", "desktop", "v=0")), "account", "phone", "v=0", None, Err(Reason::Ended)),
            ("a page that expired", browser_auth(&continued, ("phone", "desktop", "v=0")), "account", "phone", "v=0", Some(now), Err(Reason::Ended)),
            ("AI while AI is off", ai.clone(), "account", "phone", "v=0", None, Err(Reason::AiOff)),
        ] {
            let mut pages = HashMap::new();
            if let Some(until) = stored {
                pages.insert(("phone".to_string(), page_id.clone()), until);
            }
            let offer = Offer {
                enrollment: &enrollment, authority: &authority, auth: &auth, user, login, session: "s1",
                from: Some("Phone"), sdp, mode: "desktop", takeover: false,
            };
            match (verify(&offer, &mut pages, now), want) {
                (Ok((verified, answer)), Ok(())) => {
                    assert_eq!((verified.controller.as_str(), verified.page.as_str(), verified.role), ("phone", page_id.as_str(), Role::Browser), "{name}");
                    assert!(answer.is_some_and(|sign| !sign("v=0", "answer").sig.is_empty()), "{name}: the answer is signed");
                }
                (Err(got), Err(want)) => assert_eq!(got, want, "{name}"),
                (got, want) => panic!("{name}: got {:?}, want {want:?}", got.map(|_| ())),
            }
            if stored == Some(now) {
                assert!(pages.is_empty(), "{name}: an expired page is dropped");
            }
        }
    }

    #[test]
    fn a_terminal_return_is_signed_and_preserves_the_page_handle() {
        let page = encode(&[1; 16]);
        let proof = format!("={page}/previous/7");
        let auth = browser_auth(&proof, ("phone", "unified", "v=0"));
        let now = Instant::now();
        let enrollment = enrollment();
        let authority = LiveAuthority { logins: BTreeSet::from(["phone".into()]), grants: BTreeSet::new() };
        let mut pages = HashMap::from([(("phone".into(), page.clone()), now + Duration::from_secs(60))]);
        let offer = Offer {
            enrollment: &enrollment, authority: &authority, auth: &auth, user: "account", login: "phone",
            session: "s1", from: None, sdp: "v=0", mode: "unified", takeover: false,
        };
        let (verified, _) = verify(&offer, &mut pages, now).unwrap();
        assert_eq!(verified.page, page);
        assert_eq!(verified.terminal_return, Some(("previous".into(), 7)));

        let altered_auth = OfferAuth { page: Some(format!("={page}/different/7")), ..auth.clone() };
        let altered = Offer { auth: &altered_auth, ..offer };
        assert!(matches!(verify(&altered, &mut pages, now), Err(Reason::Auth)));
    }
}
