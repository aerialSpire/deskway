//! Every string the host or a browser signs or MACs (docs/protocol.md; `proto/vectors.json`
//! holds a golden copy of each).
//!
//! The host issues a single-use nonce per offer, so a connect proof is never checked against a
//! clock: the browser's clock may be wrong and a captured offer cannot be replayed.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;

use crate::crypto::{hex, random, sha256};

fn sdp_hash(sdp: &str) -> String {
    hex(&sha256(sdp.as_bytes()))
}

/// What the host signs in its answer: both descriptions, so neither side can be swapped.
pub fn answer_v1(host: &str, session: &str, offer: &str, answer: &str) -> String {
    format!("deskway-answer-v1\n{host}\n{session}\n{}\n{}", sdp_hash(offer), sdp_hash(answer))
}

/// What an approved AI client signs (as SHA-256) to sign in again without the account password:
/// the account name it signs in as, and the time.
pub fn ai_login_v1(name: &str, ts: i64) -> String {
    format!("deskway-ai-login-v1\n{name}\n{ts}")
}

/// What a device's six-digit code is made from (the first four bytes of its SHA-256).
pub fn code_v1(key: &str) -> String {
    format!("deskway-code-v1\n{key}")
}

/// The same for an AI client's device, with its role: a server that called it a browser (or
/// the other way round) would show different digits on the two sides.
pub fn code_v2(role: &str, key: &str) -> String {
    format!("deskway-code-v2\n{role}\n{key}")
}

/// Six digits made from a device's key (and an AI client's role). The device and whoever
/// approves it compute them on their own, so a person can see they are looking at the same
/// request.
pub fn key_code(role: crate::types::Role, key: &str) -> String {
    six_digits(&match role {
        crate::types::Role::Browser => code_v1(key),
        crate::types::Role::Ai => code_v2("ai", key),
    })
}

/// The first four bytes of the text's SHA-256, big-endian, modulo 10^6, zero-padded.
fn six_digits(text: &str) -> String {
    let h = sha256(text.as_bytes());
    format!("{:06}", u32::from_be_bytes(h[..4].try_into().unwrap()) % 1_000_000)
}

/// A fresh nonce: 16 random bytes, base64url without padding.
pub fn new_nonce() -> String {
    URL_SAFE_NO_PAD.encode(random::<16>())
}
