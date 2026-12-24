//! The virtual screen's size. Xvfb starts at the largest size the desktop offers, which is its
//! RandR limit, and RandR then sets the size wanted (a mode made for it when Xvfb has none):
//! windows stay open, and those larger than the new screen are clipped until moved.
//!
//! The size is fixed unless the person sets another or turns on following the viewer: then it
//! follows the viewport of the session holding the desk (only its view reaches the platform),
//! once that has stayed the same for a moment, so a window being resized or a phone turning
//! changes it once, at the end.

use std::time::{Duration, Instant};

use anyhow::{ensure, Context, Result};
use x11rb::connection::Connection;
use x11rb::protocol::randr::{self, ConnectionExt as _, ModeFlag, ModeInfo};

use super::x11::Display;

/// The largest size: OpenH264's, and the framebuffer Xvfb is started with.
pub const MAX: (u32, u32) = (3840, 2160);
pub const MIN: (u32, u32) = (640, 480);
pub const DEFAULT: (u32, u32) = (1920, 1080);

/// How long a viewport must stay the same before the screen follows it.
const SETTLE: Duration = Duration::from_millis(1500);
/// Pixels per millimetre the screen reports (96 dpi).
const DPI: f64 = 96.0;

/// A size the screen can take: within the limits, sides a multiple of 8 (whole pixels of
/// 4:2:0 chroma, and the sizes RandR modes are usually given). A viewport larger than the
/// limit keeps its shape.
pub fn fit(w: u32, h: u32) -> (u32, u32) {
    let scale = (MAX.0 as f64 / w.max(1) as f64).min(MAX.1 as f64 / h.max(1) as f64).min(1.0);
    let side = |v: u32, min: u32, max: u32| (((v as f64 * scale) as u32).clamp(min, max) / 8) * 8;
    (side(w, MIN.0, MAX.0), side(h, MIN.1, MAX.1))
}

/// Following the desk holder's viewport: the size it settles on, once.
#[derive(Default)]
pub struct Follow {
    wanted: Option<((u32, u32), Instant)>,
}

impl Follow {
    pub fn viewport(&mut self, w: u32, h: u32, now: Instant) {
        if w == 0 || h == 0 {
            return;
        }
        let size = fit(w, h);
        if self.wanted.is_none_or(|(s, _)| s != size) {
            self.wanted = Some((size, now));
        }
    }

    /// When the wanted size will have settled.
    pub fn due_at(&self) -> Option<Instant> {
        self.wanted.map(|(_, since)| since + SETTLE)
    }

    /// The settled size, taken once; `None` while it is still changing, or if the screen
    /// already has it.
    pub fn take(&mut self, now: Instant, current: (u32, u32)) -> Option<(u32, u32)> {
        let (size, since) = self.wanted?;
        if now < since + SETTLE {
            return None;
        }
        self.wanted = None;
        (size != current).then_some(size)
    }
}

/// Sets the screen to `w`×`h`: the output's mode for that size (made when missing), and the
/// screen size, in the order RandR accepts when growing or shrinking.
pub fn set(d: &Display, (w, h): (u32, u32)) -> Result<()> {
    ensure!((MIN.0..=MAX.0).contains(&w) && (MIN.1..=MAX.1).contains(&h), "{w}x{h} is outside {}x{} to {}x{}", MIN.0, MIN.1, MAX.0, MAX.1);
    let res = d.conn.randr_get_screen_resources(d.root)?.reply()?;
    let (&output, &crtc) = res.outputs.first().zip(res.crtcs.first()).context("the virtual screen has no RandR output")?;
    let name = format!("{w}x{h}");
    let existing = res.modes.iter().zip(mode_names(&res)).find(|(m, n)| u32::from(m.width) == w && u32::from(m.height) == h && *n == name.as_bytes()).map(|(m, _)| m.id);
    let mode = match existing {
        Some(id) => id,
        None => {
            let info = ModeInfo { width: w as u16, height: h as u16, hsync_start: w as u16, hsync_end: w as u16, htotal: w as u16, vsync_start: h as u16, vsync_end: h as u16, vtotal: h as u16, name_len: name.len() as u16, mode_flags: ModeFlag::default(), ..Default::default() };
            let id = d.conn.randr_create_mode(d.root, info, name.as_bytes())?.reply()?.mode;
            d.conn.randr_add_output_mode(output, id)?.check()?;
            id
        }
    };
    let (cw, ch) = d.size()?;
    let mm = |px: u32| (px as f64 * 25.4 / DPI) as u32;
    let grow = w > u32::from(cw) || h > u32::from(ch);
    if grow {
        d.conn.randr_set_screen_size(d.root, w.max(cw.into()) as u16, h.max(ch.into()) as u16, mm(w.max(cw.into())), mm(h.max(ch.into())))?.check()?;
    }
    let reply = d.conn.randr_set_crtc_config(crtc, x11rb::CURRENT_TIME, res.config_timestamp, 0, 0, mode, randr::Rotation::ROTATE0, &[output])?.reply()?;
    ensure!(reply.status == randr::SetConfig::SUCCESS, "RandR refused {name}: {:?}", reply.status);
    d.conn.randr_set_screen_size(d.root, w as u16, h as u16, mm(w), mm(h))?.check()?;
    d.conn.flush()?;
    Ok(())
}

/// Each mode's name, in the order of `res.modes`.
fn mode_names(res: &randr::GetScreenResourcesReply) -> Vec<&[u8]> {
    let mut rest = &res.names[..];
    res.modes
        .iter()
        .map(|m| {
            let (name, tail) = rest.split_at(usize::from(m.name_len).min(rest.len()));
            rest = tail;
            name
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_fit_the_limits_and_keep_a_large_viewports_shape() {
        assert_eq!(fit(1920, 1080), (1920, 1080));
        assert_eq!(fit(1366, 769), (1360, 768), "multiples of 8");
        assert_eq!(fit(320, 200), MIN);
        assert_eq!(fit(7680, 4320), (3840, 2160), "8K halves to the limit");
        assert_eq!(fit(5120, 1440), (3840, 1080), "an ultra-wide keeps its shape");
    }

    #[test]
    fn the_screen_follows_once_the_viewport_settles() {
        let t0 = Instant::now();
        let mut f = Follow::default();
        assert_eq!(f.take(t0 + SETTLE * 4, (1920, 1080)), None, "nothing wanted");
        f.viewport(1280, 800, t0);
        f.viewport(1290, 805, t0 + SETTLE / 2);
        assert_eq!(f.due_at(), Some(t0 + SETTLE / 2 + SETTLE), "a change restarts the wait");
        assert_eq!(f.take(t0 + SETTLE, (1920, 1080)), None, "still changing");
        // The same size again does not restart the wait.
        f.viewport(1290, 805, t0 + SETTLE);
        assert_eq!(f.take(t0 + SETTLE / 2 + SETTLE, (1920, 1080)), Some((1288, 800)));
        assert_eq!(f.take(t0 + SETTLE * 4, (1920, 1080)), None, "taken once");
        f.viewport(1920, 1080, t0);
        assert_eq!(f.take(t0 + SETTLE, (1920, 1080)), None, "the screen already has it");
        f.viewport(0, 0, t0);
        assert_eq!(f.due_at(), None, "an unknown viewport is no size");
    }
}
