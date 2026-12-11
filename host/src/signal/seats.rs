//! The desk seat and the AI sessions are admitted independently.

use wire::MAX_AI_SESSIONS;

use super::registry::Registry;
use super::workspaces::Slots;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seat {
    #[cfg(test)]
    Desk,
    Ai,
}
pub(super) struct Seats<T> {
    pub desk: Registry<T>,
    pub ai: Slots<T, MAX_AI_SESSIONS>,
}

impl<T> Default for Seats<T> {
    fn default() -> Self {
        Self { desk: Registry::default(), ai: Slots::default() }
    }
}
