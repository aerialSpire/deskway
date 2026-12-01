//! Local AI Stop holds through a restart until a newer authenticated switch is applied.

#[derive(Debug, PartialEq, Eq)]
pub enum AiState {
    Off,
    On { admin: bool },
    Stopped,
}

pub(super) fn state(counter: u64, allowed: bool, admin: bool, stopped: Option<u64>) -> AiState {
    if !allowed {
        AiState::Off
    } else if stopped.is_some_and(|stopped| stopped >= counter) {
        AiState::Stopped
    } else {
        AiState::On { admin }
    }
}
