//! The Shell's drawing: a picture in memory, with rounded boxes, pictures and text blended onto
//! it, shown by a window as its background, so the server repaints it without asking.

use anyhow::Result;
use x11rb::connection::Connection;
use x11rb::protocol::shape::{ConnectionExt as _, SK, SO};
use x11rb::protocol::xproto::{ChangeWindowAttributesAux, ClipOrdering, ConnectionExt as _, CreateGCAux, ImageFormat, Rectangle, Window};

use crate::platform::linux::desktop::windows::Rect;
use crate::platform::linux::desktop::x11::Display;

/// A colour: `0xAARRGGBB`, not premultiplied.
pub type Colour = u32;

/// Deskway's dark surfaces (docs/design.md).
pub const SCREEN: Colour = 0xff1e_2226;
pub const SURFACE: Colour = 0xff2b_3037;
pub const LINE: Colour = 0x2bf1_f3f6;
pub const HOVER: Colour = 0x1cf1_f3f6;
pub const PRESSED: Colour = 0x30f1_f3f6;
pub const INK: Colour = 0xfff1_f3f6;
pub const QUIET: Colour = 0xffb9_c1cb;
pub const FAINT: Colour = 0xff89_94a1;
pub const ACCENT: Colour = 0xff8b_adff;

/// A picture with transparency, its colours premultiplied (`0xAARRGGBB`).
#[derive(Clone, Debug, PartialEq)]
pub struct Image {
    pub w: usize,
    pub h: usize,
    pub px: Vec<u32>,
}

impl Image {
    /// From straight (not premultiplied) pixels.
    pub fn straight(w: usize, h: usize, px: impl Iterator<Item = u32>) -> Option<Image> {
        let px: Vec<u32> = px.take(w * h).map(|p| scale(p | 0xff00_0000, p >> 24)).collect();
        (w > 0 && h > 0 && px.len() == w * h).then_some(Image { w, h, px })
    }

    /// Fitted into a square of `size`, each pixel the average of what it covers.
    pub fn fitted(&self, size: usize) -> Image {
        let longest = self.w.max(self.h);
        let (w, h) = ((self.w * size / longest).max(1), (self.h * size / longest).max(1));
        let (left, top) = ((size - w) / 2, (size - h) / 2);
        let mut px = vec![0; size * size];
        let spans = |from: usize, to: usize| (0..to).map(move |i| (i * from / to, ((i + 1) * from).div_ceil(to))).collect::<Vec<_>>();
        let columns = spans(self.w, w);
        for (y, (y0, y1)) in spans(self.h, h).into_iter().enumerate() {
            for (x, &(x0, x1)) in columns.iter().enumerate() {
                let mut sum = [0u32; 4];
                for row in y0..y1 {
                    for p in &self.px[row * self.w + x0..row * self.w + x1] {
                        for (s, b) in sum.iter_mut().zip(p.to_le_bytes()) {
                            *s += u32::from(b);
                        }
                    }
                }
                let n = ((y1 - y0) * (x1 - x0)) as u32;
                px[(top + y) * size + left + x] = u32::from_le_bytes(sum.map(|s| (s / n) as u8));
            }
        }
        Image { w: size, h: size, px }
    }
}

/// Every channel of `p` times `by`/255.
fn scale(p: u32, by: u32) -> u32 {
    u32::from_le_bytes(p.to_le_bytes().map(|c| ((u32::from(c) * by + 127) / 255) as u8))
}

/// `over`, premultiplied, on the opaque `under`.
fn blend(under: u32, over: u32) -> u32 {
    let rest = scale(under, 255 - (over >> 24));
    0xff00_0000 | u32::from_le_bytes(std::array::from_fn(|i| over.to_le_bytes()[i].saturating_add(rest.to_le_bytes()[i])))
}

/// What a window shows.
#[derive(Clone, PartialEq)]
pub struct Canvas {
    pub w: i32,
    pub h: i32,
    px: Vec<u32>,
}

impl Canvas {
    pub fn new(w: i32, h: i32, colour: Colour) -> Canvas {
        let (w, h) = (w.max(1), h.max(1));
        Canvas { w, h, px: vec![colour | 0xff00_0000; (w * h) as usize] }
    }

    /// Blends `colour` onto a pixel, `coverage` (0 to 1) of it.
    pub fn dot(&mut self, x: i32, y: i32, colour: Colour, coverage: f32) {
        let alpha = ((colour >> 24) as f32 * coverage.clamp(0.0, 1.0)).round() as u32;
        self.put(x, y, scale(colour | 0xff00_0000, alpha));
    }

    fn put(&mut self, x: i32, y: i32, premultiplied: u32) {
        if premultiplied != 0 && (0..self.w).contains(&x) && (0..self.h).contains(&y) {
            let p = &mut self.px[(y * self.w + x) as usize];
            *p = if premultiplied >> 24 == 0xff { premultiplied } else { blend(*p, premultiplied) };
        }
    }

    /// Fills a box with corners of `radius`.
    pub fn fill(&mut self, r: Rect, radius: f32, colour: Colour) {
        let whole = scale(colour | 0xff00_0000, colour >> 24);
        let corner = radius.ceil() as i32;
        for y in r.y..r.y + r.h {
            let beside_corners = (r.y + corner..r.y + r.h - corner).contains(&y);
            for x in r.x..r.x + r.w {
                if beside_corners || (r.x + corner..r.x + r.w - corner).contains(&x) {
                    self.put(x, y, whole);
                } else {
                    self.dot(x, y, colour, inside(r, radius, x, y));
                }
            }
        }
    }

    /// A panel over the whole canvas: its surface, and a line one pixel wide around it.
    pub fn panel(&mut self, radius: f32) {
        let all = Rect { x: 0, y: 0, w: self.w, h: self.h };
        let within = Rect { x: 1, y: 1, w: self.w - 2, h: self.h - 2 };
        self.fill(all, radius, SURFACE);
        self.fill(all, radius, LINE);
        self.fill(within, radius - 1.0, SURFACE);
    }

    pub fn image(&mut self, x: i32, y: i32, image: &Image) {
        for (row, line) in image.px.chunks(image.w).enumerate() {
            for (column, &p) in line.iter().enumerate() {
                self.put(x + column as i32, y + row as i32, p);
            }
        }
    }

    /// Makes the canvas what `window` shows, and the window its shape: a panel with corners of
    /// `radius`.
    pub fn show(&self, d: &Display, window: Window, radius: f32) -> Result<()> {
        let c = &d.conn;
        let (w, h) = (self.w as u16, self.h as u16);
        let depth = c.setup().roots[0].root_depth;
        let (pixmap, gc) = (c.generate_id()?, c.generate_id()?);
        c.create_pixmap(depth, pixmap, d.root, w, h)?;
        c.create_gc(gc, pixmap, &CreateGCAux::new())?;
        let bytes: Vec<u8> = self.px.iter().flat_map(|p| p.to_le_bytes()).collect();
        c.put_image(ImageFormat::Z_PIXMAP, pixmap, gc, w, h, 0, 0, 0, depth, &bytes)?;
        c.change_window_attributes(window, &ChangeWindowAttributesAux::new().background_pixmap(pixmap))?;
        c.clear_area(false, window, 0, 0, 0, 0)?;
        c.free_gc(gc)?;
        c.free_pixmap(pixmap)?;
        let shape = outline(self.w, self.h, radius);
        for kind in [SK::BOUNDING, SK::INPUT] {
            c.shape_rectangles(SO::SET, kind, ClipOrdering::UNSORTED, window, 0, 0, &shape)?;
        }
        Ok(())
    }
}

/// How much of the pixel at (x, y) is inside a box with corners of `radius`.
fn inside(r: Rect, radius: f32, x: i32, y: i32) -> f32 {
    let (px, py) = ((x - r.x) as f32 + 0.5, (y - r.y) as f32 + 0.5);
    // How far into a corner's square the pixel is, along each side.
    let dx = (radius - px).max(px - (r.w as f32 - radius));
    let dy = (radius - py).max(py - (r.h as f32 - radius));
    if dx <= 0.0 || dy <= 0.0 { 1.0 } else { (radius + 0.5 - dx.hypot(dy)).clamp(0.0, 1.0) }
}

/// The pixels a panel touches, row by row at its corners and whole between them.
fn outline(w: i32, h: i32, radius: f32) -> Vec<Rectangle> {
    let all = Rect { x: 0, y: 0, w, h };
    let corner = (radius.ceil() as i32).min(h / 2);
    let mut out = vec![Rectangle { x: 0, y: corner as i16, width: w as u16, height: (h - 2 * corner) as u16 }];
    for y in 0..corner {
        let inset = (0..w / 2).find(|&x| inside(all, radius, x, y) > 0.0).unwrap_or(0);
        for y in [y, h - 1 - y] {
            out.push(Rectangle { x: inset as i16, y: y as i16, width: (w - 2 * inset) as u16, height: 1 });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_blend_by_their_transparency() {
        let mut c = Canvas::new(4, 1, 0xff00_0000);
        c.dot(0, 0, 0xffff_ffff, 1.0);
        c.dot(1, 0, 0xffff_ffff, 0.5);
        c.dot(2, 0, 0x80ff_0000, 1.0);
        c.dot(9, 0, 0xffff_ffff, 1.0);
        assert_eq!(c.px, [0xffff_ffff, 0xff80_8080, 0xff80_0000, 0xff00_0000]);
    }

    #[test]
    fn a_picture_is_averaged_into_its_square() {
        let image = Image::straight(4, 2, [0xffff_ffff, 0xff00_0000, 0x00ff_ffff, 0x0000_0000].into_iter().cycle()).unwrap();
        let small = image.fitted(2);
        assert_eq!((small.w, small.h), (2, 2));
        assert_eq!(small.px, [0xff7f_7f7f, 0, 0, 0], "opaque grey, then nothing; half as high as wide");
        assert!(Image::straight(4, 4, [0u32; 3].into_iter()).is_none(), "too few pixels");
    }

    #[test]
    fn a_panels_shape_leaves_its_corners_out() {
        let shape = outline(40, 20, 6.0);
        let area: i32 = shape.iter().map(|r| i32::from(r.width) * i32::from(r.height)).sum();
        assert!(area < 800 && area > 800 - 4 * 36, "{area}");
        assert_eq!((shape[0].y, shape[0].width, shape[0].height), (6, 40, 8), "whole between the corners");
        assert_eq!(inside(Rect { x: 0, y: 0, w: 40, h: 20 }, 6.0, 0, 0), 0.0);
        assert_eq!(inside(Rect { x: 0, y: 0, w: 40, h: 20 }, 6.0, 20, 0), 1.0);
    }
}
