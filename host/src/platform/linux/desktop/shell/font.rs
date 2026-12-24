//! The Shell's text: the fonts fontconfig names (the interface's own, and another for a
//! character it lacks), drawn from their outlines.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::File;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStringExt;
use std::process::Command;

use ab_glyph::{Font as _, FontRef, Glyph, PxScale, ScaleFont};
use anyhow::{Context, Result};

use super::paint::{Canvas, Colour};
use crate::i18n::Lang;

/// Families that show Latin and Chinese in one style, before the system's choice.
const FAMILIES: &str = "Noto Sans,Noto Sans CJK SC,sans-serif";

pub struct Fonts {
    /// The interface's font first.
    fonts: Vec<FontRef<'static>>,
    /// The font for a character the first lacks; `None`: no font here has it.
    others: HashMap<char, Option<usize>>,
    language: &'static str,
}

impl Fonts {
    pub fn load(lang: Lang) -> Result<Fonts> {
        // Chinese and Japanese draw the same characters differently.
        let language = match lang {
            Lang::ZhHans => "zh-cn",
            Lang::ZhHant => "zh-tw",
            other => other.code(),
        };
        let first = matching(&format!("{FAMILIES}:lang={language}")).context("no font: install fonts-noto-cjk")?;
        Ok(Fonts { fonts: vec![first], others: HashMap::new(), language })
    }

    fn font_of(&mut self, c: char) -> usize {
        if self.fonts[0].glyph_id(c).0 != 0 || c.is_control() {
            return 0;
        }
        if let Some(known) = self.others.get(&c) {
            return known.unwrap_or(0);
        }
        let known = self.fonts.iter().position(|f| f.glyph_id(c).0 != 0).or_else(|| {
            let font = matching(&format!("{FAMILIES}:charset={:x}:lang={}", c as u32, self.language)).filter(|f| f.glyph_id(c).0 != 0)?;
            self.fonts.push(font);
            Some(self.fonts.len() - 1)
        });
        self.others.insert(c, known);
        known.unwrap_or(0)
    }

    /// The glyphs of `text` on a line that starts at (0, 0), their fonts, and the line's width.
    fn line(&mut self, text: &str, size: f32) -> (Vec<(usize, Glyph)>, f32) {
        let mut x = 0.0;
        let mut out = Vec::new();
        for c in text.chars().filter(|c| !c.is_control()) {
            let font = self.font_of(c);
            let scale = scale_of(&self.fonts[font], size);
            let scaled = self.fonts[font].as_scaled(scale);
            let id = scaled.glyph_id(c);
            let advance = scaled.h_advance(id);
            out.push((font, id.with_scale_and_position(scale, ab_glyph::point(x, 0.0))));
            x += advance;
        }
        (out, x)
    }

    pub fn width(&mut self, text: &str, size: f32) -> i32 {
        self.line(text, size).1.ceil() as i32
    }

    /// Draws one line of text, centred on `middle`, cut to `most` pixels with an ellipsis.
    /// Returns how wide it is.
    pub fn draw(&mut self, canvas: &mut Canvas, x: i32, middle: i32, most: i32, text: &str, size: f32, colour: Colour) -> i32 {
        let text = self.cut(text, size, most);
        let (glyphs, width) = self.line(&text, size);
        // Capital letters stand evenly around the middle.
        let baseline = middle as f32 + (size * 0.36).round();
        for (font, mut glyph) in glyphs {
            glyph.position.x += x as f32;
            glyph.position.y += baseline;
            let Some(outline) = self.fonts[font].outline_glyph(glyph) else { continue };
            let at = outline.px_bounds().min;
            outline.draw(|gx, gy, coverage| canvas.dot(at.x as i32 + gx as i32, at.y as i32 + gy as i32, colour, coverage));
        }
        width.ceil() as i32
    }

    /// `text`, or as much of its beginning as fits in `most` pixels with an ellipsis.
    fn cut(&mut self, text: &str, size: f32, most: i32) -> String {
        if self.width(text, size) <= most {
            return text.to_string();
        }
        let room = most as f32 - self.line("…", size).1;
        let (glyphs, _) = self.line(text, size);
        // A character fits when the next one begins within the room.
        let fits = glyphs.iter().skip(1).take_while(|(_, g)| g.position.x <= room).count();
        let start: String = text.chars().filter(|c| !c.is_control()).take(fits).collect();
        format!("{}…", start.trim_end())
    }
}

/// The scale that makes an em `size` pixels (ab_glyph's own counts a line's height).
fn scale_of(font: &FontRef, size: f32) -> PxScale {
    PxScale::from(font.units_per_em().map_or(size, |em| size * font.height_unscaled() / em))
}

/// The font fontconfig answers `pattern` with.
fn matching(pattern: &str) -> Option<FontRef<'static>> {
    let out = Command::new("fc-match").args(["--format", "%{index}\n%{file}", pattern]).output().ok()?;
    let split = out.stdout.iter().position(|&b| b == b'\n')?;
    let index: u32 = std::str::from_utf8(&out.stdout[..split]).ok()?.parse().ok()?;
    let file = OsString::from_vec(out.stdout[split + 1..].to_vec());
    let data = mapped(&File::open(file).ok()?)?;
    // The upper half names a variable font's instance.
    FontRef::try_from_slice_and_index(data, index & 0xffff).ok()
}

/// A font file in memory for as long as the Shell runs: only the pages it draws from are read.
fn mapped(file: &File) -> Option<&'static [u8]> {
    let len = usize::try_from(file.metadata().ok()?.len()).ok().filter(|&n| n > 0)?;
    // A private, read-only map of an installed font, which package managers replace, never
    // rewrite; it is never unmapped.
    unsafe {
        let at = libc::mmap(std::ptr::null_mut(), len, libc::PROT_READ, libc::MAP_PRIVATE, file.as_raw_fd(), 0);
        (at != libc::MAP_FAILED).then(|| std::slice::from_raw_parts(at.cast(), len))
    }
}
