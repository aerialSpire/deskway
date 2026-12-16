//! COM on the calling thread, for the shell calls that require it: shell execution, which can
//! hand an operation to Explorer, and shell items.

use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};

/// Keeps COM initialized on this thread while alive, and undoes only its own initialization.
pub(super) struct Apartment(bool);

impl Drop for Apartment {
    fn drop(&mut self) {
        if self.0 { unsafe { CoUninitialize() }; }
    }
}

/// A single-threaded apartment, unless the thread already joined the multithreaded one, which
/// the shell also accepts.
pub(super) fn apartment() -> windows::core::Result<Apartment> {
    let result = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if result == RPC_E_CHANGED_MODE { return Ok(Apartment(false)); }
    result.ok().map(|()| Apartment(true))
}
