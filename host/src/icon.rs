// Deskway's D mark, shared by the host, browser client and README.
// Plain Rust with no dependencies, so build.rs can include it too.

const ACCENT: [u8; 3] = [0x25, 0x63, 0xEB]; // design.css --accent
const BADGE_CONTROLLED: [u8; 3] = [0x3B, 0x82, 0xF6]; // Lighter than --accent for a dark taskbar.
const BADGE_ATTENTION: [u8; 3] = [0xD9, 0x8A, 0x1C];
const WHITE: [f32; 3] = [255.0; 3];
const APP_SCALE: f32 = 1.12;
const TRAY_TEMPLATE_SCALE: f32 = 1.44; // The mark spans 320 of 512 units, filling 90% of the slot.
const RADIUS: f32 = 0.225;
const HOST_OUTLINE: [u8; 3] = [0xD5, 0xD9, 0xDF];
const HOST_OUTLINE_WIDTH: f32 = 1.0 / 128.0;

// Android shows the central 72 of 108 units, so multiply APP_SCALE by the visible fraction.
#[cfg(test)]
const MASKABLE_SCALE: f32 = APP_SCALE * 72.0 / 108.0;

enum Region {
    Screen,
    RightHalf,
    Overlap,
}

impl Region {
    fn opacity(self) -> f32 {
        match self {
            Self::Screen => 0.62,
            Self::RightHalf => 0.36,
            Self::Overlap => 1.0,
        }
    }

    fn colour(self) -> [f32; 3] {
        let rgb = match self {
            Self::Screen => ACCENT,
            Self::RightHalf => [0x8D, 0xB8, 0xFF],
            Self::Overlap => [0x17, 0x3B, 0xB0],
        };
        rgb.map(f32::from)
    }
}

/// The circle's left half lies entirely inside the screen. Only the screen's left corners round.
fn mark(x: f32, y: f32, scale: f32) -> Option<Region> {
    let x = ((x - 0.5) / scale + 0.5) * 512.0;
    let y = ((y - 0.5) / scale + 0.5) * 512.0;
    const JOIN: f32 = 266.0;
    const CIRCLE_RADIUS: f32 = 150.0;
    const CORNER_RADIUS: f32 = 44.0;
    if (x - JOIN).powi(2) + (y - 256.0).powi(2) <= CIRCLE_RADIUS.powi(2) {
        return Some(if x <= JOIN { Region::Overlap } else { Region::RightHalf });
    }
    let cx = x.max(140.0);
    let cy = y.clamp(150.0, 362.0);
    ((96.0..=JOIN).contains(&x) && (x - cx).powi(2) + (y - cy).powi(2) <= CORNER_RADIUS.powi(2))
        .then_some(Region::Screen)
}

#[cfg(test)]
fn blue_gradient(x: f32, y: f32) -> [f32; 3] {
    const LIGHT: [u8; 3] = [0x5A, 0x9B, 0xFF];
    const DARK: [u8; 3] = [0x1A, 0x45, 0xC8];
    const STOP: f32 = 0.52;
    let t = (x + y) / 2.0;
    let (from, to, t) = if t <= STOP {
        (LIGHT, ACCENT, t / STOP)
    } else {
        (ACCENT, DARK, (t - STOP) / (1.0 - STOP))
    };
    std::array::from_fn(|i| f32::from(from[i]) + (f32::from(to[i]) - f32::from(from[i])) * t)
}

enum Tile {
    Host,
    #[cfg(test)]
    Controller { rounded: bool, scale: f32 },
}

fn tile_pixel(x: f32, y: f32, tile: Tile) -> Option<([f32; 3], f32)> {
    let (rounded, scale) = match tile {
        Tile::Host => (true, APP_SCALE),
        #[cfg(test)]
        Tile::Controller { rounded, scale } => (rounded, scale),
    };
    let cx = x.clamp(RADIUS, 1.0 - RADIUS);
    let cy = y.clamp(RADIUS, 1.0 - RADIUS);
    let distance = (x - cx).powi(2) + (y - cy).powi(2);
    if rounded && distance > RADIUS.powi(2) {
        return None;
    }
    let region = mark(x, y, scale);
    let rgb = match tile {
        Tile::Host => {
            if distance >= (RADIUS - HOST_OUTLINE_WIDTH).powi(2) {
                HOST_OUTLINE.map(f32::from)
            } else {
                region.map_or(WHITE, Region::colour)
            }
        }
        #[cfg(test)]
        Tile::Controller { .. } => {
            let opacity = region.map_or(0.0, Region::opacity);
            blue_gradient(x, y).map(|base| base + (255.0 - base) * opacity)
        }
    };
    Some((rgb, 1.0))
}

/// Straight RGBA pixels for the white Host tile or the white menu bar template. The build script
/// and the Windows tray draw with it; the macOS app does not.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn rgba(size: u32, template: bool) -> Vec<u8> {
    rgba_with_badge(size, template, None)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(dead_code)] // The build script and iconset example draw only the unbadged mark.
pub enum TrayBadge {
    Controlled,
    Attention,
}

/// Draws the tray badge in the same samples as the mark.
pub fn rgba_with_badge(size: u32, template: bool, badge: Option<TrayBadge>) -> Vec<u8> {
    draw(size, |x, y| {
        if let Some(badge) = badge {
            const CENTRE: f32 = 0.79;
            const DOT: f32 = 0.21;
            const CUTOUT: f32 = 0.30;
            const RING_HOLE: f32 = 0.11;
            let distance = (x - CENTRE).powi(2) + (y - CENTRE).powi(2);
            if distance <= CUTOUT.powi(2) {
                let dot = distance <= DOT.powi(2);
                let controlled = badge == TrayBadge::Controlled;
                if template {
                    return (dot && (controlled || distance >= RING_HOLE.powi(2))).then_some((WHITE, 1.0));
                }
                let rgb = if controlled { BADGE_CONTROLLED } else { BADGE_ATTENTION };
                return dot.then_some((rgb.map(f32::from), 1.0));
            }
        }
        if template {
            return mark(x, y, TRAY_TEMPLATE_SCALE).map(|region| (WHITE, region.opacity()));
        }
        tile_pixel(x, y, Tile::Host)
    })
}

/// The host tile with the terminal window's prompt badge, sampled together at each size.
#[cfg(any(windows, test))]
#[allow(dead_code)] // The build script and iconset example draw only the unbadged mark.
pub fn terminal_rgba(size: u32) -> Vec<u8> {
    draw(size, |x, y| {
        let px = x * 512.0;
        let py = y * 512.0;
        let distance = (px - px.clamp(344.0, 452.0)).powi(2)
            + (py - py.clamp(344.0, 452.0)).powi(2);
        if distance > 52.0_f32.powi(2) {
            return tile_pixel(x, y, Tile::Host);
        }

        let stroke = |(ax, ay): (f32, f32), (bx, by): (f32, f32)| {
            let (dx, dy) = (bx - ax, by - ay);
            let t = (((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
            (px - ax - t * dx).powi(2) + (py - ay - t * dy).powi(2) <= 11.0_f32.powi(2)
        };
        let white = distance >= 36.0_f32.powi(2)
            || stroke((346.0, 360.0), (386.0, 398.0))
            || stroke((386.0, 398.0), (346.0, 436.0))
            || stroke((400.0, 440.0), (444.0, 440.0));
        Some((if white { WHITE } else { [30.0, 34.0, 38.0] }, 1.0))
    })
}

/// The Deskway mark without its app tile, for the Windows tray menu.
#[cfg(windows)]
#[allow(dead_code)] // This file is also included by build.rs and the iconset example.
pub(crate) fn tray_menu_mark(x: f32, y: f32) -> Option<([f32; 3], f32)> {
    mark(x, y, APP_SCALE).map(|region| (region.colour(), 1.0))
}

pub(crate) fn draw(size: u32, sample_pixel: impl Fn(f32, f32) -> Option<([f32; 3], f32)>) -> Vec<u8> {
    const N: u32 = 4;
    let mut out = vec![0u8; (size * size * 4) as usize];
    for py in 0..size {
        for px in 0..size {
            let mut rgb = [0.0; 3];
            let mut alpha = 0.0;
            for sy in 0..N {
                for sx in 0..N {
                    let x = (px as f32 + (sx as f32 + 0.5) / N as f32) / size as f32;
                    let y = (py as f32 + (sy as f32 + 0.5) / N as f32) / size as f32;
                    if let Some((color, opacity)) = sample_pixel(x, y) {
                        for (sum, channel) in rgb.iter_mut().zip(color) {
                            *sum += channel * opacity;
                        }
                        alpha += opacity;
                    }
                }
            }
            let o = ((py * size + px) * 4) as usize;
            if alpha > 0.0 {
                // Average premultiplied samples, then store straight RGBA.
                for (channel, sum) in out[o..o + 3].iter_mut().zip(rgb) {
                    *channel = (sum / alpha).round() as u8;
                }
                out[o + 3] = (alpha * 255.0 / (N * N) as f32).round() as u8;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn colour_rgba(size: u32) -> Vec<u8> {
        draw(size, |x, y| mark(x, y, 1.0).map(|region| (region.colour(), 1.0)))
    }

    fn controller_rgba(size: u32, rounded: bool, scale: f32) -> Vec<u8> {
        draw(size, |x, y| tile_pixel(x, y, Tile::Controller { rounded, scale }))
    }

    fn png(rgba: &[u8], size: u32) -> Vec<u8> {
        let mut out = Vec::new();
        let mut e = png::Encoder::new(&mut out, size, size);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        e.write_header().unwrap().write_image_data(rgba).unwrap();
        out
    }

    #[test]
    fn the_template_fills_ninety_percent_of_the_retina_slot_and_keeps_its_opacities() {
        let size = 36;
        let pixels = rgba(size, true);
        let size = size as usize;
        assert_eq!(pixels.len(), size * size * 4);
        let pixel = |x: usize, y: usize| {
            let offset = (y * size + x) * 4;
            &pixels[offset..offset + 4]
        };
        // Count the centre row's solid mark, ignoring the antialiased fringe.
        let mut mark = (0..size).filter(|&x| pixel(x, 18)[3] >= 92);
        assert_eq!(mark.next(), Some(2));
        assert_eq!(mark.next_back(), Some(33));
        assert_eq!(pixel(0, 0), &[0, 0, 0, 0]);
        assert_eq!(pixel(2, 18), &[255, 255, 255, 158]);
        assert_eq!(pixel(13, 18), &[255, 255, 255, 255]);
        assert_eq!(pixel(26, 18), &[255, 255, 255, 92]);
    }

    #[test]
    fn tray_badges_cut_out_the_mark_and_show_control_or_attention() {
        for (size, template) in [(16, false), (20, false), (24, false), (32, false), (36, true)] {
            let pixel = |pixels: &[u8], x: f32, y: f32| -> [u8; 4] {
                let offset = ((y * size as f32) as usize * size as usize + (x * size as f32) as usize) * 4;
                pixels[offset..offset + 4].try_into().unwrap()
            };
            for (badge, centre, edge) in if template {
                [(TrayBadge::Controlled, [255; 4], [255; 4]), (TrayBadge::Attention, [0; 4], [255; 4])]
            } else {
                [(TrayBadge::Controlled, [0x3B, 0x82, 0xF6, 255], [0x3B, 0x82, 0xF6, 255]),
                 (TrayBadge::Attention, [0xD9, 0x8A, 0x1C, 255], [0xD9, 0x8A, 0x1C, 255])]
            } {
                let unbadged = rgba(size, template);
                let badged = rgba_with_badge(size, template, Some(badge));
                assert_eq!(pixel(&badged, 0.79, 0.79), centre);
                assert_eq!(pixel(&badged, 0.64, 0.74), edge);
                assert_eq!(pixel(&badged, 0.54, 0.79), [0; 4]);
                assert_ne!(pixel(&unbadged, 0.54, 0.79)[3], 0);
                assert_eq!(pixel(&badged, 0.40, 0.40), pixel(&unbadged, 0.40, 0.40));
            }
        }
    }

    #[test]
    fn the_unbadged_tray_rasters_match_the_approved_rasters() {
        use wire::crypto::{hex, sha256};
        for (size, approved_hash) in [
            (16, "462a82ff1af55c4e6cf22028450b700c2d8c238e4fd447424f9388e893ef439e"),
            (20, "79ed3ff7c17594a4fe667b26f36b2baea3aafb484be6356d86e05743008091e9"),
            (24, "e6eab6f865183471aa2bae45db63761d7a4d84c48390c3e41a257917a671c320"),
            (32, "becf2b8506b6c839e514f3ba081b635eedbcaf014a569e55efc3d897995f75f1"),
        ] {
            assert_eq!(hex(&sha256(&rgba(size, false))), approved_hash);
        }
    }

    #[test]
    fn terminal_tile_keeps_the_mark_and_draws_the_prompt_badge() {
        for size in [16, 32, 64] {
            let plain = rgba(size, false);
            let terminal = terminal_rgba(size);
            let pixel = |pixels: &[u8], x: u32, y: u32| {
                let i = ((y * size + x) * 4) as usize;
                <[u8; 4]>::try_from(&pixels[i..i + 4]).unwrap()
            };
            assert_eq!(pixel(&terminal, size / 2, size / 2), pixel(&plain, size / 2, size / 2));
            assert_eq!(pixel(&terminal, size * 13 / 16, size * 12 / 16), [30, 34, 38, 255]);
            let underscore = pixel(&terminal, size * 13 / 16, size * 27 / 32);
            assert!(underscore[0] > 100, "{size}: {underscore:?}");
        }
    }

    /// Run with DESKWAY_WRITE_ICONS=1 to regenerate the browser icons and README logo.
    #[test]
    fn the_pngs_are_these_drawings() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let write = std::env::var_os("DESKWAY_WRITE_ICONS").is_some();
        for (name, size, pixels) in [
            ("web/static/icons/icon-192.png", 192, &controller_rgba(192, true, APP_SCALE)),
            ("web/static/icons/icon-512.png", 512, &controller_rgba(512, true, APP_SCALE)),
            // The scaled mark fits inside the maskable safe zone (a centred circle with radius 40% of the side).
            ("web/static/icons/maskable-512.png", 512, &controller_rgba(512, false, MASKABLE_SCALE)),
            // iOS rounds the corners and shows the rest of the full-bleed tile at APP_SCALE.
            ("web/static/icons/apple-touch-icon.png", 180, &controller_rgba(180, false, APP_SCALE)),
            ("docs/images/logo.png", 192, &colour_rgba(192)),
        ] {
            let bytes = png(pixels, size);
            let path = root.join(name);
            if write {
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(&path, &bytes).unwrap();
            }
            assert!(std::fs::read(&path).ok().as_deref() == Some(&bytes[..]), "{name} is not icon.rs's drawing: run this test with DESKWAY_WRITE_ICONS=1");
        }
    }
}
