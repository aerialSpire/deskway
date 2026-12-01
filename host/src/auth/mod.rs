//! Computer enrollment and the P-256 key used to identify this host to MCP clients.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use p256::ecdsa::signature::{Signer, Verifier};
use p256::pkcs8::{DecodePublicKey, EncodePublicKey};
use serde::{Deserialize, Serialize};
use wire::types::AnswerAuth;

pub(crate) mod enrollment;
pub(crate) mod ai;
pub(crate) mod offers;

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct ClientIdentity {
    pub device: String,
    pub name: String,
}

pub fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default()
}

pub struct TransportKey(p256::ecdsa::SigningKey);

impl TransportKey {
    pub fn open(dir: &Path) -> Result<Self> {
        Self::load(dir, false)
    }

    pub fn repair(dir: &Path) -> Result<()> {
        Self::load(dir, true).map(drop)
    }

    fn load(dir: &Path, repair: bool) -> Result<Self> {
        let path = dir.join("host-key");
        match std::fs::read(&path) {
            Ok(bytes) => match <[u8; 32]>::try_from(bytes)
                .map_err(|_| anyhow::anyhow!("expected a 32-byte host key"))
                .and_then(|bytes| Ok(p256::ecdsa::SigningKey::from_slice(&bytes)?))
            {
                Ok(key) => return Ok(Self(key)),
                Err(error) if !repair => return Err(error).context("host key is damaged"),
                Err(_) => {}
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error).context("read host key"),
        }
        let key = p256::ecdsa::SigningKey::random(&mut p256::elliptic_curve::rand_core::OsRng);
        crate::config::write_private(&path, &key.to_bytes())?;
        Ok(Self(key))
    }

    pub fn answer_signer(&self, host: &str, session: &str) -> Box<dyn Fn(&str, &str) -> AnswerAuth + Send> {
        let key = self.0.clone();
        let encoded = key.verifying_key().to_public_key_der().expect("encode host key");
        let hk = STANDARD.encode(encoded.as_bytes());
        let (host, session) = (host.to_owned(), session.to_owned());
        Box::new(move |offer, answer| {
            let signed = wire::challenge::answer_v1(&host, &session, offer, answer);
            let signature: p256::ecdsa::Signature = key.sign(signed.as_bytes());
            AnswerAuth { sig: STANDARD.encode(signature.to_bytes()), hk: hk.clone() }
        })
    }
}

pub fn verify_ai_signature(key: &str, transcript: &[u8], signature: &str) -> bool {
    let (Ok(der), Some(raw)) = (STANDARD.decode(key), wire::host_key::decode::<64>(signature)) else {
        return false;
    };
    let (Ok(key), Ok(signature)) = (p256::ecdsa::VerifyingKey::from_public_key_der(&der), p256::ecdsa::Signature::from_slice(&raw)) else {
        return false;
    };
    key.verify(transcript, &signature).is_ok()
}
