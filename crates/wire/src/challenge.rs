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

/// What the AI client and its approver hash to compare the public key.
pub fn code_v3(key: &str) -> String {
    format!("deskway-code-v3\nai\n{key}")
}

/// The first 80 bits of SHA-256 as Crockford base32, grouped for reading.
pub fn key_code(key: &str) -> String {
    const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let digest = sha256(code_v3(key).as_bytes());
    let mut code = String::with_capacity(19);
    let mut bits = 0u16;
    let mut available = 0;
    for byte in &digest[..10] {
        bits = (bits << 8) | u16::from(*byte);
        available += 8;
        while available >= 5 {
            available -= 5;
            if matches!(code.len(), 4 | 9 | 14) {
                code.push('-');
            }
            code.push(char::from(ALPHABET[usize::from((bits >> available) & 31)]));
        }
    }
    code
}

/// A fresh nonce: 16 random bytes, base64url without padding.
pub fn new_nonce() -> String {
    URL_SAFE_NO_PAD.encode(random::<16>())
}
