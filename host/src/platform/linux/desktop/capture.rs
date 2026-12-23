//! Capture of the virtual display: XDamage says when the screen changed, MIT-SHM copies it
//! into memory shared with the server when a frame or still is taken, XFixes gives the pointer.
//! The connection is opened only while a capture runs; with no desktop running, opening says
//! [`NoDisplay`] and the pipeline waits for `DisplayWatch`.

use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::time::Duration;

use anyhow::{ensure, Context, Result};
use x11rb::connection::Connection;
use x11rb::protocol::damage::{self, ConnectionExt as _};
use x11rb::protocol::shm::{self, ConnectionExt as _};
use x11rb::protocol::xfixes::{self, ConnectionExt as _};
use x11rb::protocol::xproto::{ChangeWindowAttributesAux, ConnectionExt as _, EventMask, ImageFormat};
use x11rb::protocol::Event;

use super::x11::Display;
use crate::display::DisplayInfo;
use crate::video::bgra::{still_of, to_nv12, Bgra};
use crate::video::{CaptureChanges, Capturer, CursorShape, Done, CURSOR_MAX};

/// The virtual display's id: there is one, the same across restarts.
pub const DISPLAY_ID: &str = "virtual";

/// The pointer image, premultiplied ARGB as XFixes gives it.
#[derive(Default)]
struct Cursor {
    w: usize,
    h: usize,
    hx: i32,
    hy: i32,
    argb: Vec<u32>,
}

pub struct Capture {
    d: Display,
    info: DisplayInfo,
    w: usize,
    h: usize,
    shm: Shared,
    _damage: damage::Damage,
    /// Where the pointer was at the last look, and whether it is on the screen.
    pointer: (i16, i16),
    cursor: Cursor,
    /// The image with the pointer drawn in.
    composed: Vec<u8>,
    scaled: Vec<u8>,
    nv12: Vec<u8>,
}

/// Memory the server writes the screen into: a memfd it maps, mapped here too.
struct Shared {
    seg: shm::Seg,
    ptr: *mut u8,
    len: usize,
    _fd: OwnedFd,
}

impl Shared {
    fn new(d: &Display, len: usize) -> Result<Shared> {
        // A new anonymous file, sized and mapped here; the server maps its duplicate.
        let fd = unsafe { libc::memfd_create(c"deskway-capture".as_ptr(), libc::MFD_CLOEXEC) };
        ensure!(fd >= 0, "memfd_create: {}", std::io::Error::last_os_error());
        let fd = unsafe { OwnedFd::from_raw_fd(fd) };
        ensure!(unsafe { libc::ftruncate(fd.as_raw_fd(), len as libc::off_t) } == 0, "size the capture memory: {}", std::io::Error::last_os_error());
        let ptr = unsafe { libc::mmap(std::ptr::null_mut(), len, libc::PROT_READ, libc::MAP_SHARED, fd.as_raw_fd(), 0) };
        ensure!(ptr != libc::MAP_FAILED, "map the capture memory: {}", std::io::Error::last_os_error());
        let seg = d.conn.generate_id()?;
        let dup = fd.try_clone()?;
        d.conn.shm_attach_fd(seg, dup, false)?.check().context("MIT-SHM attach")?;
        Ok(Shared { seg, ptr: ptr.cast(), len, _fd: fd })
    }

    fn bytes(&self) -> &[u8] {
        // Mapped for `len` bytes for as long as `self` lives.
        unsafe { std::slice::from_raw_parts(self.ptr, self.len) }
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        // The mapping made in `new`, unmapped once.
        unsafe { libc::munmap(self.ptr.cast(), self.len) };
    }
}

impl Capture {
    fn open_current() -> Result<Capture> {
        let d = Display::current()?;
        d.conn.xfixes_query_version(5, 0)?.reply().context("XFixes")?;
        d.conn.damage_query_version(1, 1)?.reply().context("XDamage")?;
        d.conn.shm_query_version()?.reply().context("MIT-SHM")?;
        let (w, h) = d.size()?;
        let (w, h) = (usize::from(w), usize::from(h));
        let shm = Shared::new(&d, w * h * 4)?;
        let damage = d.conn.generate_id()?;
        d.conn.damage_create(damage, d.root, damage::ReportLevel::NON_EMPTY)?;
        d.conn.xfixes_select_cursor_input(d.root, xfixes::CursorNotifyMask::DISPLAY_CURSOR)?;
        // A resolution change resizes the root window.
        d.conn.change_window_attributes(d.root, &ChangeWindowAttributesAux::new().event_mask(EventMask::STRUCTURE_NOTIFY))?.check()?;
        let info = DisplayInfo { id: DISPLAY_ID.into(), x: 0, y: 0, w: w as i32, h: h as i32, primary: true };
        let mut c = Capture { d, info, w, h, shm, _damage: damage, pointer: (-1, -1), cursor: Cursor::default(), composed: Vec::new(), scaled: Vec::new(), nv12: Vec::new() };
        c.read_cursor();
        Ok(c)
    }

    /// The screen as it is now, into the shared memory.
    fn grab(&mut self) -> Result<()> {
        let reply = self.d.conn.shm_get_image(self.d.root, 0, 0, self.w as u16, self.h as u16, !0, ImageFormat::Z_PIXMAP.into(), self.shm.seg, 0)?.reply()?;
        ensure!(reply.depth == 24 && reply.size as usize == self.w * self.h * 4, "unexpected image: depth {}, {} bytes", reply.depth, reply.size);
        Ok(())
    }

    fn read_cursor(&mut self) {
        let Ok(Ok(c)) = self.d.conn.xfixes_get_cursor_image().map(|c| c.reply()) else { return };
        self.cursor = Cursor { w: c.width.into(), h: c.height.into(), hx: c.xhot.into(), hy: c.yhot.into(), argb: c.cursor_image };
    }

    fn pointer_on_screen(&self) -> bool {
        let (x, y) = self.pointer;
        x >= 0 && y >= 0 && (x as usize) < self.w && (y as usize) < self.h
    }
}

/// Draws the premultiplied ARGB pointer, hot spot at `(x, y)`, over a BGRX image.
fn draw_cursor(frame: &mut [u8], w: usize, h: usize, c: &Cursor, (x, y): (i32, i32)) {
    for cy in 0..c.h {
        let dy = y - c.hy + cy as i32;
        if dy < 0 || dy as usize >= h {
            continue;
        }
        for cx in 0..c.w {
            let dx = x - c.hx + cx as i32;
            if dx < 0 || dx as usize >= w {
                continue;
            }
            let p = c.argb[cy * c.w + cx];
            let a = p >> 24;
            if a == 0 {
                continue;
            }
            let o = (dy as usize * w + dx as usize) * 4;
            for (i, shift) in [0, 8, 16].into_iter().enumerate() {
                let src = (p >> shift) & 0xff;
                frame[o + i] = (src + u32::from(frame[o + i]) * (255 - a) / 255).min(255) as u8;
            }
        }
    }
}

/// The pointer as the browser draws it: straight RGBA, at most `CURSOR_MAX` on a side.
fn cursor_rgba(c: &Cursor) -> Option<CursorShape> {
    if c.w == 0 || c.h == 0 || c.argb.len() < c.w * c.h {
        return None;
    }
    let f = c.w.max(c.h).div_ceil(CURSOR_MAX).max(1);
    let (w, h) = (c.w.div_ceil(f), c.h.div_ceil(f));
    let mut rgba = Vec::with_capacity(w * h * 4);
    for y in 0..h {
        for x in 0..w {
            let p = c.argb[(y * f).min(c.h - 1) * c.w + (x * f).min(c.w - 1)];
            let a = p >> 24;
            let straight = |v: u32| if a == 0 { 0 } else { (v * 255 / a).min(255) as u8 };
            rgba.extend_from_slice(&[straight((p >> 16) & 0xff), straight((p >> 8) & 0xff), straight(p & 0xff), a as u8]);
        }
    }
    Some(CursorShape { w, h, hx: c.hx / f as i32, hy: c.hy / f as i32, rgba })
}

impl Capturer for Capture {
    type Frame = [u8];
    type Context = ();

    fn open(_: Option<&str>, _: bool) -> Result<Self> {
        Capture::open_current()
    }

    fn display(&self) -> &DisplayInfo {
        &self.info
    }

    fn displays() -> Vec<DisplayInfo> {
        let Ok(d) = Display::current() else { return Vec::new() };
        d.size().map(|(w, h)| vec![DisplayInfo { id: DISPLAY_ID.into(), x: 0, y: 0, w: w.into(), h: h.into(), primary: true }]).unwrap_or_default()
    }

    fn pixel_size(&self) -> (usize, usize) {
        (self.w, self.h)
    }

    /// What changed since the last look: damage, the pointer's place and shape. A resolution
    /// change or a desktop that ended is an error, and the pipeline opens again.
    fn wait(&mut self, _: &mut (), timeout: Duration) -> Result<CaptureChanges> {
        let mut changes = CaptureChanges::default();
        let mut waited = false;
        loop {
            match self.d.conn.poll_for_event()? {
                Some(Event::DamageNotify(e)) => {
                    changes.image = true;
                    self.d.conn.damage_subtract(e.damage, x11rb::NONE, x11rb::NONE)?;
                }
                Some(Event::XfixesCursorNotify(_)) => {
                    self.read_cursor();
                    changes.shape = true;
                }
                Some(Event::ConfigureNotify(e)) if e.window == self.d.root && (usize::from(e.width), usize::from(e.height)) != (self.w, self.h) => {
                    anyhow::bail!("the virtual screen is now {}x{}", e.width, e.height);
                }
                Some(_) => {}
                None if waited || changes.image => break,
                None => {
                    self.d.conn.flush()?;
                    self.d.wait_readable(timeout)?;
                    waited = true;
                }
            }
        }
        ensure!(self.d.is_current(), "the virtual desktop ended");
        let p = self.d.conn.query_pointer(self.d.root)?.reply()?;
        if (p.root_x, p.root_y) != self.pointer {
            self.pointer = (p.root_x, p.root_y);
            changes.pointer = true;
        }
        self.d.conn.flush()?;
        Ok(changes)
    }

    fn has_frame(&self) -> bool {
        true
    }

    fn snapshot(&mut self, _: &DisplayInfo, max: usize, done: Done) {
        let still = self.grab().ok().and_then(|()| still_of(&self.shm.bytes()[..self.w * self.h * 4], self.w, self.h, max));
        done(still);
    }

    fn frame(&mut self, _: &(), draw_cursor_in: bool, (w, h): (usize, usize)) -> Result<&[u8]> {
        self.grab()?;
        self.nv12.resize(w * h * 3 / 2, 0);
        let screen = &self.shm.bytes()[..self.w * self.h * 4];
        let px = if draw_cursor_in && self.pointer_on_screen() {
            self.composed.clear();
            self.composed.extend_from_slice(screen);
            draw_cursor(&mut self.composed, self.w, self.h, &self.cursor, (self.pointer.0.into(), self.pointer.1.into()));
            &self.composed[..]
        } else {
            screen
        };
        to_nv12(Bgra { px, stride: self.w * 4, w: self.w, h: self.h }, w, h, &mut self.scaled, &mut self.nv12);
        Ok(&self.nv12)
    }

    fn cursor_position(&self, _: &()) -> (f64, f64, bool) {
        let (x, y) = (f64::from(self.pointer.0) / self.w.max(1) as f64, f64::from(self.pointer.1) / self.h.max(1) as f64);
        (x, y, self.pointer_on_screen())
    }

    fn cursor_shape(&self, _: &()) -> Option<CursorShape> {
        cursor_rgba(&self.cursor)
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.d.conn.shm_detach(self.shm.seg);
        let _ = self.d.conn.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pointer_is_blended_at_its_hot_spot_and_clipped() {
        // 2×1 pointer, hot spot at its right pixel: opaque red, then half-transparent white.
        let c = Cursor { w: 2, h: 1, hx: 1, hy: 0, argb: vec![0xffff0000, 0x80808080] };
        let mut frame = vec![100u8; 3 * 4];
        draw_cursor(&mut frame, 3, 1, &c, (1, 0));
        assert_eq!(&frame[..3], &[0, 0, 255], "opaque pixel replaces the image (BGRX)");
        assert_eq!(&frame[4..7], &[177, 177, 177], "premultiplied white over grey");
        assert_eq!(&frame[8..11], &[100, 100, 100], "beyond the pointer");
        let mut edge = vec![100u8; 4];
        draw_cursor(&mut edge, 1, 1, &c, (0, 0));
        assert_eq!(&edge[..3], &[177, 177, 177], "the part off the screen is left out");
    }

    #[test]
    fn the_pointer_shape_is_straight_rgba_within_the_limit() {
        let c = Cursor { w: 2, h: 1, hx: 1, hy: 0, argb: vec![0x80400000, 0] };
        let s = cursor_rgba(&c).unwrap();
        assert_eq!((s.w, s.h, s.hx, s.hy), (2, 1, 1, 0));
        assert_eq!(&s.rgba[..4], &[127, 0, 0, 128], "unpremultiplied");
        assert_eq!(s.rgba[7], 0);
        let big = Cursor { w: 256, h: 128, hx: 100, hy: 64, argb: vec![0xff000000; 256 * 128] };
        let s = cursor_rgba(&big).unwrap();
        assert_eq!((s.w, s.h, s.hx, s.hy), (64, 32, 25, 16));
        assert!(cursor_rgba(&Cursor::default()).is_none());
    }
}
