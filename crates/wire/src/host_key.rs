//! Password-derived keys and the transcripts authenticated by them.

use std::num::NonZeroU32;
use std::sync::LazyLock;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use icu_normalizer::ComposingNormalizer;
use ring::{aead, hkdf, hmac, pbkdf2};
use serde::{Deserialize, Serialize};

use crate::crypto::sha256;
use crate::types::Level;

pub const PASSWORD_ITERATIONS: NonZeroU32 = NonZeroU32::new(600_000).unwrap();

pub type Key = [u8; 32];

pub fn encode(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn decode<const N: usize>(text: &str) -> Option<[u8; N]> {
    let bytes: [u8; N] = URL_SAFE_NO_PAD.decode(text).ok()?.try_into().ok()?;
    (encode(&bytes) == text).then_some(bytes)
}

pub fn fields(values: &[&[u8]]) -> Vec<u8> {
    let mut bytes = Vec::new();
    for value in values {
        bytes.extend_from_slice(&u32::try_from(value.len()).unwrap().to_be_bytes());
        bytes.extend_from_slice(value);
    }
    bytes
}

pub fn mac(key: &Key, message: &[u8]) -> Key {
    let key = hmac::Key::new(hmac::HMAC_SHA256, key);
    hmac::sign(&key, message).as_ref().try_into().unwrap()
}

pub fn verify(key: &Key, message: &[u8], tag: &str) -> bool {
    let Some(tag) = decode::<32>(tag) else {
        return false;
    };
    hmac::verify(&hmac::Key::new(hmac::HMAC_SHA256, key), message, &tag).is_ok()
}

pub struct PasswordKeys {
    pub login: Key,
    pub host_root: Key,
    pub ai_root: Key,
}

impl PasswordKeys {
    pub fn derive(password: &str, salt: &[u8; 16], server_id: &str) -> Option<Self> {
        if !password_characters(password) {
            return None;
        }
        let password = ComposingNormalizer::new_nfc().normalize(password);
        let mut master = [0; 32];
        pbkdf2::derive(
            pbkdf2::PBKDF2_HMAC_SHA256,
            PASSWORD_ITERATIONS,
            salt,
            password.as_bytes(),
            &mut master,
        );
        Some(Self {
            login: expand(&master, &[b"deskway-login-v1", server_id.as_bytes()]),
            host_root: expand(&master, &[b"deskway-host-v1"]),
            ai_root: expand(&master, &[b"deskway-ai-v1"]),
        })
    }
}

fn password_characters(password: &str) -> bool {
    static ASSIGNED: LazyLock<Vec<[u32; 2]>> = LazyLock::new(|| {
        let module = include_str!("../../../proto/password-unicode.js");
        let (_, data) = module.split_once("export default ").unwrap();
        serde_json::from_str(data.trim().trim_end_matches(';')).unwrap()
    });
    password.chars().all(|c| {
        let cp = u32::from(c);
        let i = ASSIGNED.partition_point(|range| range[1] < cp);
        ASSIGNED.get(i).is_some_and(|range| cp >= range[0])
    })
}

struct KeyLength;

impl hkdf::KeyType for KeyLength {
    fn len(&self) -> usize {
        32
    }
}

fn expand(key: &Key, info: &[&[u8]]) -> Key {
    let mut output = [0; 32];
    hkdf::Salt::new(hkdf::HKDF_SHA256, &[])
        .extract(key)
        .expand(info, KeyLength)
        .unwrap()
        .fill(&mut output)
        .unwrap();
    output
}

pub fn computer_key(root: &Key, account: &str, host: &str) -> Key {
    mac(root, &fields(&[account.as_bytes(), host.as_bytes()]))
}

fn bit(value: bool) -> &'static [u8] {
    if value {
        b"1"
    } else {
        b"0"
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
pub struct OfferContext<'a> {
    pub account: &'a str,
    pub host: &'a str,
    pub epoch: u64,
    pub login: &'a str,
    pub session: &'a str,
    pub nonce: &'a str,
    pub page: &'a str,
    #[serde(default)]
    pub ai: &'a str,
    #[serde(default)]
    pub grant: &'a str,
    /// The device a controller session is for: the host's own id or one of its proxied
    /// devices, so the server cannot send the session to another device of that host.
    #[serde(default)]
    pub device: &'a str,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct LongPassword<'a> {
        password: String,
        login: &'a str,
        host_root: &'a str,
        ai_root: &'a str,
    }

    #[derive(Deserialize)]
    struct Vectors<'a> {
        password: String,
        salt: &'a str,
        server_id: &'a str,
        login: &'a str,
        host_root: &'a str,
        ai_root: &'a str,
        #[serde(borrow)]
        long_passwords: Vec<LongPassword<'a>>,
        rejected_passwords: Vec<String>,
        key: &'a str,
        #[serde(borrow)]
        context: OfferContext<'a>,
        offer: String,
        answer: String,
        offer_tag: &'a str,
        answer_tag: &'a str,
        rekey: KeyUpdate,
        next_key: &'a str,
        device_switches: Vec<KeyUpdate>,
        /// Signed by protocol 17 browsers, for hosts and servers upgraded with one pending.
        ai_switches: Vec<KeyUpdate>,
    }

    #[test]
    fn shared_vectors() {
        let v: Vectors<'_> =
            serde_json::from_str(include_str!("../../../proto/host-key-vectors.json")).unwrap();
        let salt = decode(v.salt).unwrap();
        for password in &v.rejected_passwords {
            assert!(PasswordKeys::derive(password, &salt, v.server_id).is_none());
        }
        for p in &v.long_passwords {
            let keys = PasswordKeys::derive(&p.password, &salt, v.server_id).unwrap();
            assert_eq!(encode(&keys.login), p.login);
            assert_eq!(encode(&keys.host_root), p.host_root);
            assert_eq!(encode(&keys.ai_root), p.ai_root);
        }
        let keys = PasswordKeys::derive(&v.password, &salt, v.server_id).unwrap();
        assert_eq!(encode(&keys.login), v.login);
        assert_eq!(encode(&keys.host_root), v.host_root);
        assert_eq!(encode(&keys.ai_root), v.ai_root);
        let key = computer_key(&keys.host_root, v.context.account, v.context.host);
        assert_eq!(encode(&key), v.key);
        assert!(verify(&key, &v.context.offer(&v.offer), v.offer_tag));
        assert!(verify(
            &key,
            &v.context.answer(&v.offer, &v.answer),
            v.answer_tag
        ));
        assert_eq!(
            v.rekey.open(&key, v.context.account, v.context.host),
            decode(v.next_key)
        );
        assert_eq!(v.rekey.open(&key, v.context.account, "other host"), None);
        for switch in v.device_switches.iter().chain(&v.ai_switches) {
            assert!(switch.authenticated(&key, v.context.account, v.context.host));
        }
    }
}

impl OfferContext<'_> {
    fn transcript(&self, label: &[u8], offer: &str, answer: Option<&str>) -> Vec<u8> {
        let epoch = self.epoch.to_string();
        let offer_hash = sha256(offer.as_bytes());
        let answer_hash = answer.map(|sdp| sha256(sdp.as_bytes()));
        let mut values: Vec<&[u8]> = vec![
            label,
            self.account.as_bytes(),
            self.host.as_bytes(),
            epoch.as_bytes(),
            self.login.as_bytes(),
            self.session.as_bytes(),
            self.nonce.as_bytes(),
        ];
        if self.ai.is_empty() {
            values.extend([self.page.as_bytes(), self.device.as_bytes()]);
        } else {
            // AI clients use their own signed admission transcript.
            values.extend([b"0".as_slice(), b"", b"data", self.ai.as_bytes(), self.grant.as_bytes()]);
        }
        values.push(&offer_hash);
        if let Some(hash) = &answer_hash {
            values.push(hash);
        }
        fields(&values)
    }

    pub fn offer(&self, sdp: &str) -> Vec<u8> {
        self.transcript(if self.ai.is_empty() { b"offer-v5" } else { b"offer-v3" }, sdp, None)
    }

    pub fn answer(&self, offer: &str, answer: &str) -> Vec<u8> {
        self.transcript(if self.ai.is_empty() { b"answer-v5" } else { b"answer-v3" }, offer, Some(answer))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct KeyUpdate {
    pub id: String,
    pub epoch: u64,
    #[serde(flatten)]
    pub change: KeyChange,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum KeyChange {
    Rekey {
        next: u64,
        nonce: String,
        wrapped: String,
    },
    AiGrant {
        ai_id: String,
        grant: String,
        key: String,
        mac: String,
    },
    AiRemoval {
        ai_id: String,
        grant: String,
        mac: String,
    },
    /// Who may use one device (docs/devices.md, Access): `device` is the host's own id or one of
    /// its proxied devices; `level` is set while AI is allowed.
    DeviceSwitch {
        counter: u64,
        device: String,
        #[serde(default)]
        allow: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        level: Option<Level>,
        #[serde(default)]
        browser: bool,
        #[serde(default)]
        admin: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        resume: Option<String>,
        mac: String,
    },
    /// The host's one switch before protocol 18, never signed any more. A host upgraded from
    /// then may have saved one as its last update or find one waiting at the server.
    AiSwitch {
        counter: u64,
        #[serde(default)]
        allow: bool,
        #[serde(default)]
        admin: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        resume: Option<String>,
        mac: String,
    },
}

/// What a switch update sets for one device; `level` is None when AI may not use it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Switch<'a> {
    pub counter: u64,
    pub device: &'a str,
    pub level: Option<Level>,
    pub browser: bool,
    pub admin: bool,
    pub resume: Option<&'a str>,
}

impl KeyChange {
    /// The switch this update sets on `host`; None for another update and for a switch that
    /// contradicts itself. A switch from before protocol 18 is the host's own: AI on meant
    /// everything, and browsers could always open the host.
    pub fn switch<'a>(&'a self, host: &'a str) -> Option<Switch<'a>> {
        let switch = match self {
            Self::DeviceSwitch { counter, device, allow, level, browser, admin, resume, .. } => {
                if *allow != level.is_some() {
                    return None;
                }
                Switch { counter: *counter, device, level: *level, browser: *browser, admin: *admin, resume: resume.as_deref() }
            }
            Self::AiSwitch { counter, allow, admin, resume, .. } => {
                let level = allow.then_some(Level::Full);
                Switch { counter: *counter, device: host, level, browser: true, admin: *allow && *admin, resume: resume.as_deref() }
            }
            _ => return None,
        };
        (!switch.admin || switch.level.is_some() && switch.device == host).then_some(switch)
    }
}

impl KeyUpdate {
    fn transcript(&self, account: &str, host: &str, label: &[u8], extra: &[&[u8]]) -> Vec<u8> {
        let epoch = self.epoch.to_string();
        let mut values = vec![
            label,
            account.as_bytes(),
            host.as_bytes(),
            epoch.as_bytes(),
            self.id.as_bytes(),
        ];
        values.extend_from_slice(extra);
        fields(&values)
    }

    pub fn open(&self, key: &Key, account: &str, host: &str) -> Option<Key> {
        let KeyChange::Rekey {
            next,
            nonce,
            wrapped,
        } = &self.change
        else {
            return None;
        };
        let nonce = aead::Nonce::assume_unique_for_key(decode(nonce)?);
        let mut wrapped = decode::<48>(wrapped)?;
        let info = fields(&[
            b"rekey",
            account.as_bytes(),
            host.as_bytes(),
            self.epoch.to_string().as_bytes(),
        ]);
        let derived = expand(key, &[&info]);
        let cipher =
            aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &derived).ok()?);
        let aad = self.transcript(account, host, b"rekey", &[next.to_string().as_bytes()]);
        cipher
            .open_in_place(nonce, aead::Aad::from(aad), &mut wrapped)
            .ok()?
            .try_into()
            .ok()
    }

    pub fn authenticated(&self, key: &Key, account: &str, host: &str) -> bool {
        let (message, tag) = match &self.change {
            KeyChange::AiGrant {
                ai_id,
                grant,
                key,
                mac,
            } => (
                self.transcript(
                    account,
                    host,
                    b"ai-grant",
                    &[ai_id.as_bytes(), grant.as_bytes(), key.as_bytes()],
                ),
                mac,
            ),
            KeyChange::AiRemoval { ai_id, grant, mac } => (
                self.transcript(
                    account,
                    host,
                    b"ai-removal",
                    &[ai_id.as_bytes(), grant.as_bytes()],
                ),
                mac,
            ),
            KeyChange::DeviceSwitch {
                counter,
                device,
                allow,
                level,
                browser,
                admin,
                resume,
                mac,
            } => (
                self.transcript(
                    account,
                    host,
                    b"device-switch",
                    &[
                        counter.to_string().as_bytes(),
                        device.as_bytes(),
                        bit(*allow),
                        level.map(Level::as_str).unwrap_or_default().as_bytes(),
                        bit(*browser),
                        bit(*admin),
                        resume.as_deref().unwrap_or_default().as_bytes(),
                    ],
                ),
                mac,
            ),
            KeyChange::AiSwitch { counter, allow, admin, resume, mac } => (
                self.transcript(
                    account,
                    host,
                    b"ai-switch",
                    &[
                        counter.to_string().as_bytes(),
                        bit(*allow),
                        bit(*admin),
                        resume.as_deref().unwrap_or_default().as_bytes(),
                    ],
                ),
                mac,
            ),
            KeyChange::Rekey { .. } => return false,
        };
        verify(key, &message, tag)
    }
}
