//! Device ids for proxied devices: opaque and stable, derived from the physical device's private
//! key (the serial number an Android device says it has, an iOS UDID) with a secret only this
//! host has. The key itself never leaves the host; another host, or this host after its secret is
//! gone, gives the same device another id.

use std::path::Path;

use anyhow::{Context, Result};
use wire::host_key::{self, Key};

/// The secret ids are derived with, kept in `devices.key` beside the host's other files.
pub struct Ids(Key);

impl Ids {
    /// The secret in `dir`, made on first use.
    pub fn load(dir: &Path) -> Result<Ids> {
        let path = dir.join("devices.key");
        if let Some(key) = std::fs::read_to_string(&path).ok().and_then(|s| host_key::decode(s.trim())) {
            return Ok(Ids(key));
        }
        let key = wire::crypto::random::<32>();
        crate::config::write_private(&path, host_key::encode(&key).as_bytes()).with_context(|| format!("write {}", path.display()))?;
        Ok(Ids(key))
    }

    #[cfg(test)]
    pub fn for_test() -> Ids {
        Ids([1; 32])
    }

    /// The id of the device `key` reaches through `access` (adb, wda): 32 hex digits.
    pub fn of(&self, access: &str, key: &str) -> String {
        let tag = host_key::mac(&self.0, &host_key::fields(&[b"deskway-device-id-v1", access.as_bytes(), key.as_bytes()]));
        wire::crypto::hex(&tag[..16])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_id_is_stable_opaque_and_this_hosts_own() {
        let dir = std::env::temp_dir().join(format!("deskway-ids-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let ids = Ids::load(&dir).unwrap();
        let id = ids.of("adb", "emulator-5554");
        assert_eq!(id.len(), 32);
        assert!(!id.contains("5554"));
        assert_eq!(Ids::load(&dir).unwrap().of("adb", "emulator-5554"), id, "the same after a restart");
        assert_ne!(ids.of("wda", "emulator-5554"), id, "per access path");
        assert_ne!(ids.of("adb", "emulator-5556"), id);
        assert_ne!(Ids([9; 32]).of("adb", "emulator-5554"), id, "another host's id differs");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
