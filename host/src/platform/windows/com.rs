//! COM on the calling thread for the shell calls that need it, and the values COM calls take.

use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::Variant::{VARIANT, VT_I4, VT_UI4};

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

pub(super) fn variant_i32(v: i32) -> VARIANT {
    let mut var = VARIANT::default();
    unsafe {
        let inner = &mut *var.Anonymous.Anonymous;
        inner.vt = VT_I4;
        inner.Anonymous.lVal = v;
    }
    var
}

pub(super) fn variant_u32(v: u32) -> VARIANT {
    let mut var = VARIANT::default();
    unsafe {
        let inner = &mut *var.Anonymous.Anonymous;
        inner.vt = VT_UI4;
        inner.Anonymous.ulVal = v;
    }
    var
}
