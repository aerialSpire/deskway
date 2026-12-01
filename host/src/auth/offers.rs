//! Identity proved by one offer. Page handles can retain an interrupted transfer.

use std::time::{Duration, Instant};
use wire::types::Role;

pub struct Verified {
    pub controller: String,
    pub name: String,
    pub role: Role,
    pub since: Instant,
    pub page: String,
}

impl Verified {
    pub fn retain_until(&self) -> Instant {
        self.since + Duration::from_secs(8 * 3600)
    }
}
