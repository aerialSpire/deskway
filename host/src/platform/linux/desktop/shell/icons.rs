//! The apps' pictures: an app's icon from the icon folders, a window's own, or the first letter
//! of its name on a tile.

use std::path::{Path, PathBuf};
use std::process::Command;

use super::font::Fonts;
use super::paint::{Canvas, Image, ACCENT, INK, PRESSED, QUIET, SURFACE};
use crate::platform::linux::desktop::session;
use crate::platform::linux::desktop::windows::Rect;

/// Themes looked through before the others: where apps put their own icons, then the plain set.
const FIRST: [&str; 2] = ["hicolor", "Adwaita"];

/// The picture of the icon called `name`, fitted into `size` pixels.
pub fn named(name: &str, size: usize) -> Option<Image> {
    if name.is_empty() {
        return None;
    }
    let path = if Path::new(name).is_absolute() { PathBuf::from(name) } else { find(&session::data_dirs(), name, size)? };
    load(&path, size)
}

fn load(path: &Path, size: usize) -> Option<Image> {
    let image = match path.extension()?.to_str()? {
        "png" => decode(&std::fs::read(path).ok()?)?,
        // Drawn by librsvg's own program: a drawing is another program's data.
        "svg" => {
            let size = size.to_string();
            let out = Command::new("rsvg-convert").args(["--keep-aspect-ratio", "--width", &size, "--height", &size]).arg(path).output().ok()?;
            decode(&out.stdout)?
        }
        _ => return None,
    };
    Some(image.fitted(size))
}

fn decode(bytes: &[u8]) -> Option<Image> {
    /// Larger than any icon: refused.
    const MOST: usize = 64 << 20;
    let mut decoder = png::Decoder::new_with_limits(bytes, png::Limits { bytes: MOST });
    decoder.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
    let mut reader = decoder.read_info().ok()?;
    let mut data = vec![0; Some(reader.output_buffer_size()).filter(|&n| n <= MOST)?];
    let info = reader.next_frame(&mut data).ok()?;
    let argb = |r: u8, g: u8, b: u8, a: u8| u32::from_be_bytes([a, r, g, b]);
    let (w, h) = (info.width as usize, info.height as usize);
    match info.color_type {
        png::ColorType::Rgba => Image::straight(w, h, data.chunks_exact(4).map(|p| argb(p[0], p[1], p[2], p[3]))),
        png::ColorType::GrayscaleAlpha => Image::straight(w, h, data.chunks_exact(2).map(|p| argb(p[0], p[0], p[0], p[1]))),
        _ => None,
    }
}

/// The best file for the icon `name`: the smallest picture at least `size` wide, else a drawing,
/// else the largest picture; of the first theme that has one.
fn find(data_dirs: &[PathBuf], name: &str, size: usize) -> Option<PathBuf> {
    let mut themes: Vec<PathBuf> = data_dirs.iter().flat_map(|dir| folders(&dir.join("icons"))).collect();
    let rank = |theme: &PathBuf| FIRST.iter().position(|first| theme.ends_with(first)).unwrap_or(FIRST.len());
    themes.sort_by_key(|theme| (rank(theme), theme.clone()));
    let in_theme = |theme: &PathBuf| {
        // `48x48/apps` in most themes, `apps/48` in some.
        let folders = folders(theme).into_iter().flat_map(|a| folders(&a)).flat_map(|dir| {
            let size = sized(&dir);
            ["png", "svg"].map(|kind| (size, dir.join(format!("{name}.{kind}"))))
        });
        folders.filter(|(_, file)| file.is_file()).min_by_key(|(have, file)| match (file.extension().is_some_and(|e| e == "png"), *have) {
            (true, have) if have >= size => (0, have),
            (false, _) => (1, 0),
            (true, have) => (2, usize::MAX - have),
        })
    };
    let pixmap = || data_dirs.iter().flat_map(|dir| ["png", "svg"].map(|kind| dir.join(format!("pixmaps/{name}.{kind}")))).find(|file| file.is_file());
    themes.iter().find_map(in_theme).map(|(_, file)| file).or_else(pixmap)
}

/// The size an icon folder's path says: `…/48x48/apps`, `…/apps/48`; 0 when it says none.
fn sized(dir: &Path) -> usize {
    let number = |part: &std::ffi::OsStr| part.to_str()?.split(['x', '@']).next()?.parse().ok();
    dir.iter().rev().take(2).find_map(number).unwrap_or(0)
}

fn folders(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir).map(|entries| entries.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect()).unwrap_or_default()
}

/// A window's own icon (`_NET_WM_ICON`: sizes, each followed by its pixels), the smallest at
/// least `size` wide or the largest.
pub fn of_window(data: &[u32], size: usize) -> Option<Image> {
    let mut rest = data;
    let mut best: Option<(usize, usize, &[u32])> = None;
    while let [w, h, tail @ ..] = rest {
        let (w, h) = (*w as usize, *h as usize);
        let Some(px) = w.checked_mul(h).filter(|&n| n > 0).and_then(|n| tail.get(..n)) else { break };
        let better = match best {
            None => true,
            Some((have, ..)) if have >= size => w >= size && w < have,
            Some((have, ..)) => w > have,
        };
        if better {
            best = Some((w, h, px));
        }
        rest = &tail[w * h..];
    }
    let (w, h, px) = best?;
    Some(Image::straight(w, h, px.iter().copied())?.fitted(size))
}

/// Draws a tile with the first letter of `name`, for an app without a picture.
pub fn letter(canvas: &mut Canvas, at: Rect, name: &str, fonts: &mut Fonts) {
    let letter: String = name.chars().next().unwrap_or('?').to_uppercase().collect();
    let size = at.h as f32 * 0.5;
    let width = fonts.width(&letter, size);
    canvas.fill(at, 6.0, PRESSED);
    fonts.draw(canvas, at.x + (at.w - width) / 2, at.y + at.h / 2, at.w, &letter, size, INK);
}

/// Draws a folder, for a file manager without a picture.
pub fn folder(canvas: &mut Canvas, at: Rect) {
    let part = |x: i32, y: i32, w: i32, h: i32| Rect { x: at.x + at.w * x / 32, y: at.y + at.h * y / 32, w: at.w * w / 32, h: at.h * h / 32 };
    canvas.fill(part(3, 5, 13, 10), 2.0, ACCENT);
    canvas.fill(part(3, 8, 26, 19), 3.0, ACCENT);
    canvas.fill(part(3, 12, 26, 1), 0.0, SURFACE);
}

/// Draws the sign of all apps: nine dots.
pub fn apps(canvas: &mut Canvas, at: Rect) {
    let dot = (at.w / 6).max(3);
    let step = (at.w - 8 - dot) / 2;
    for i in 0..9 {
        canvas.fill(Rect { x: at.x + 4 + i % 3 * step, y: at.y + 4 + i / 3 * step, w: dot, h: dot }, 1.5, QUIET);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_nearest_larger_picture_is_taken_then_a_drawing() {
        let root = std::env::temp_dir().join(format!("deskway-icons-{}", std::process::id()));
        let add = |file: &str| {
            let path = root.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        };
        for file in [
            "icons/hicolor/16x16/apps/pad.png", "icons/hicolor/48x48/apps/pad.png", "icons/hicolor/256x256/apps/pad.png",
            "icons/hicolor/16x16/apps/draw.png", "icons/hicolor/scalable/apps/draw.svg", "icons/hicolor/22x22/apps/small.png",
            "icons/Other/apps/48/folder.svg", "icons/Other/apps/48/pad.png", "pixmaps/old.png",
        ] {
            add(file);
        }
        for (name, want) in [
            ("pad", Some("icons/hicolor/48x48/apps/pad.png")), ("draw", Some("icons/hicolor/scalable/apps/draw.svg")),
            ("small", Some("icons/hicolor/22x22/apps/small.png")), ("folder", Some("icons/Other/apps/48/folder.svg")),
            ("old", Some("pixmaps/old.png")), ("none", None),
        ] {
            assert_eq!(find(&[root.clone()], name, 32), want.map(|w| root.join(w)), "{name}");
        }
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_windows_icon_is_the_size_that_fits_and_never_read_past_its_end() {
        let icon = |size: u32, colour: u32| [vec![size, size], vec![colour; (size * size) as usize]].concat();
        let data = [icon(16, 0xff00_0001), icon(64, 0xff00_0002), icon(32, 0xff00_0003)].concat();
        for (size, want) in [(32, 3), (40, 2), (100, 2), (8, 1)] {
            assert_eq!(of_window(&data, size).unwrap().px[size * size / 2] & 0xff, want, "{size}");
        }
        assert_eq!(of_window(&data[..100], 32), None);
        assert_eq!(of_window(&[u32::MAX, u32::MAX, 1], 32), None);
    }
}
