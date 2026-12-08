//! Native Shell window placement, kept separately from the webview's tab preferences.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tao::window::Window;

use super::native;

pub(crate) type Frame = [f64; 4];

pub(crate) struct Screen {
    pub key: String,
    pub id: String,
    pub restorable_bounds: Frame,
}

#[derive(Clone, PartialEq, Deserialize, Serialize)]
struct SavedFrame {
    screen: String,
    frame: Frame,
    maximized: bool,
}

fn fits([x, y, w, h]: Frame, [sx, sy, sw, sh]: Frame) -> bool {
    [x, y, w, h].into_iter().all(f64::is_finite)
        && w > 0.0 && h > 0.0 && x >= sx && y >= sy && x + w <= sx + sw && y + h <= sy + sh
}

fn is_restorable(saved: &SavedFrame, screens: &[Screen]) -> bool {
    screens.iter().any(|screen| screen.id == saved.screen && fits(saved.frame, screen.restorable_bounds))
}

pub(super) struct Placement {
    path: Option<PathBuf>,
    screens: Vec<Screen>,
    normal: Option<SavedFrame>,
    written: Option<SavedFrame>,
    deadline: Option<Instant>,
}

impl Placement {
    pub(super) fn restore(window: &Window) -> Self {
        let path = crate::config::dir().ok().map(|dir| dir.join("terminal-window-frame.json"));
        let screens = native::terminal_screens(window);
        let saved: Option<SavedFrame> = path.as_ref().and_then(|path| std::fs::read(path).ok())
            .filter(|bytes| bytes.len() <= 4096).and_then(|bytes| serde_json::from_slice(&bytes).ok());
        let normal = saved.clone().filter(|saved| is_restorable(saved, &screens))
            .filter(|saved| native::set_terminal_frame(window, saved.frame));
        let restore_maximized = normal.as_ref().is_some_and(|frame| frame.maximized);
        let mut placement = Self { path, screens, normal, written: saved, deadline: None };
        placement.sample(window);
        if restore_maximized {
            window.set_maximized(true);
            if let Some(normal) = &mut placement.normal { normal.maximized = true; }
            placement.schedule_write();
        }
        placement
    }

    pub(super) fn sample(&mut self, window: &Window) {
        if window.is_minimized() || window.fullscreen().is_some() { return; }
        let maximized = window.is_maximized();
        if maximized {
            if let Some(normal) = &mut self.normal { normal.maximized = true; }
        } else if let Some((key, frame)) = native::terminal_frame(window) {
            if !self.screens.iter().any(|screen| screen.key == key) {
                self.screens = native::terminal_screens(window);
            }
            if let Some(screen) = self.screens.iter().find(|screen| screen.key == key) {
                self.normal = Some(SavedFrame { screen: screen.id.clone(), frame, maximized });
            }
        }
        self.schedule_write();
    }

    fn schedule_write(&mut self) {
        if self.normal != self.written && self.normal.is_some() {
            self.deadline.get_or_insert_with(|| Instant::now() + Duration::from_millis(250));
        } else {
            self.deadline = None;
        }
    }

    pub(super) fn screens_changed(&mut self, window: &Window) {
        self.screens = native::terminal_screens(window);
        self.sample(window);
    }

    pub(super) fn deadline(&self) -> Option<Instant> { self.deadline }

    pub(super) fn flush(&mut self) {
        if self.deadline.take().is_none() { return; }
        let (Some(path), Some(frame)) = (&self.path, &self.normal) else { return };
        match serde_json::to_vec(frame).map_err(anyhow::Error::from)
            .and_then(|bytes| crate::config::write_private(path, &bytes))
        {
            Ok(()) => self.written.clone_from(&self.normal),
            Err(error) => eprintln!("terminal window placement: {error:#}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{fits, is_restorable, SavedFrame, Screen};

    #[test]
    fn saved_frame_must_fit_the_entire_work_area() {
        let screen = [-1920.0, 0.0, 1920.0, 1040.0];
        assert!(fits([-1880.0, 0.0, 1000.0, 800.0], screen));
        assert!(!fits([-1000.0, 0.0, 1100.0, 800.0], screen));
        assert!(!fits([-1880.0, 450.0, 1000.0, 600.0], screen));
        assert!(!fits([-1880.0, 0.0, 0.0, 600.0], screen));
        assert!(!fits([-1000.0, 0.0, f64::NAN, 800.0], screen));
    }

    #[test]
    fn reconnecting_a_different_screen_does_not_restore_its_predecessors_frame() {
        let screen = |id: &str| Screen { key: "display-2".into(), id: id.into(), restorable_bounds: [-1920.0, 0.0, 1920.0, 1040.0] };
        let saved = SavedFrame { screen: "external".into(), frame: [-1880.0, 0.0, 1000.0, 800.0], maximized: true };
        assert!(is_restorable(&saved, &[screen("external")]));
        assert!(!is_restorable(&saved, &[screen("replacement")]));
    }
}
