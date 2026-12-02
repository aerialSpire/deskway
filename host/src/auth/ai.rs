//! Local AI Stop holds through a restart until an enable authenticates its resume nonce.

#[derive(Debug, PartialEq, Eq)]
pub enum AiState {
    Off,
    On { admin: bool },
    Stopped,
}

pub(super) fn state(allowed: bool, admin: bool, stopped: bool) -> AiState {
    if !allowed {
        AiState::Off
    } else if stopped {
        AiState::Stopped
    } else {
        AiState::On { admin }
    }
}
