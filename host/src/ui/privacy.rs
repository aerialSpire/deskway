//! Owns the local full-display covers and keeps them in step with the desktop.

use std::time::{Duration, Instant};

use tao::event_loop::EventLoopWindowTarget;
use tao::window::{Window, WindowId};

use crate::platform::ui as native;

// Poll only while covering the desktop. Display changes need not move or resize a Tao
// window, and on Windows the panel need not be open to receive display events.
const REFRESH: Duration = Duration::from_millis(250);

pub(super) fn supported() -> bool {
    #[cfg(windows)]
    { native::privacy_supported() }
    #[cfg(target_os = "macos")]
    { true }
}

#[derive(Default)]
pub(super) struct Privacy {
    windows: native::PrivacyWindows,
    panel: Option<(WindowId, bool)>,
    strip: Option<WindowId>,
    pub wake: Option<Instant>,
}

impl Privacy {
    pub fn sync<T: 'static>(&mut self, on: bool, refresh: bool, target: &EventLoopWindowTarget<T>, panel: Option<&Window>, strip: Option<&Window>) {
        let was_on = self.wake.is_some();
        if !on {
            if was_on {
                self.windows = native::PrivacyWindows::default();
                native::privacy_order(panel, strip, false);
                self.panel = None;
                self.strip = None;
                self.wake = None;
            }
            return;
        }

        let now = Instant::now();
        let mut moved = false;
        if refresh || self.wake.is_none_or(|due| now >= due) {
            moved = self.windows.sync(target);
            self.wake = Some(now + REFRESH);
        }
        let panel_state = panel.map(|window| (window.id(), window.is_visible()));
        let strip_id = strip.map(Window::id);
        if moved || refresh || !was_on || self.panel != panel_state || self.strip != strip_id {
            native::privacy_order(panel, strip, true);
            self.panel = panel_state;
            self.strip = strip_id;
        }
    }
}
