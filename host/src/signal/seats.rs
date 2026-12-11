//! The desk seat and the AI sessions are admitted independently.

use wire::{types::Role, MAX_AI_SESSIONS};

use super::registry::{Entry, Registry};
use super::workspaces::Slots;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seat {
    Desk,
    Ai,
}

impl Seat {
    /// The seat a device of `role` takes.
    pub fn of(role: Role) -> Seat {
        match role {
            Role::Browser => Seat::Desk,
            Role::Ai => Seat::Ai,
        }
    }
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

impl<T> Seats<T> {
    pub fn find(&self, id: &str) -> Option<(Seat, &Entry<T>)> {
        self.desk.get(id).map(|entry| (Seat::Desk, entry))
            .or_else(|| self.ai.get(id).map(|entry| (Seat::Ai, entry)))
    }
}
