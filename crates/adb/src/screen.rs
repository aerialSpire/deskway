//! Screenshots with `screencap`, which works without the scrcpy server.

use anyhow::{bail, ensure, Result};

use crate::server::Device;

const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

impl Device {
    /// The screen as a PNG.
    pub fn screenshot(&self) -> Result<Vec<u8>> {
        let png = self.exec("screencap -p")?;
        ensure!(png.starts_with(PNG_SIGNATURE), "screencap did not return a PNG: {}", excerpt(&png));
        Ok(png)
    }

    /// The screen as raw pixels, which is faster than a PNG: nothing to compress or decode.
    pub fn frame(&self) -> Result<Frame> {
        parse_frame(self.exec("screencap")?)
    }
}

/// A screen as `screencap` gives it without `-p`: RGBA, four bytes a pixel, row after row.
#[derive(Debug, PartialEq, Eq)]
pub struct Frame {
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
}

/// `PIXEL_FORMAT_RGBA_8888` and `PIXEL_FORMAT_RGBX_8888`.
const RGBA: u32 = 1;
const RGBX: u32 = 2;

/// screencap writes width, height and format (u32, little-endian), then since Android 8 a color
/// space, then the pixels.
fn parse_frame(mut raw: Vec<u8>) -> Result<Frame> {
    let word = |i: usize| raw.get(i * 4..i * 4 + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()));
    let (Some(width), Some(height), Some(format)) = (word(0), word(1), word(2)) else { bail!("screencap gave no header: {}", excerpt(&raw)) };
    ensure!(format == RGBA || format == RGBX, "screencap gave pixel format {format}");
    let (width, height) = (width as usize, height as usize);
    let pixels = width.checked_mul(height).and_then(|n| n.checked_mul(4)).filter(|n| *n > 0);
    let Some(pixels) = pixels else { bail!("screencap gave a {width}x{height} screen") };
    let header = match raw.len().checked_sub(pixels) {
        Some(h @ (12 | 16)) => h,
        _ => bail!("screencap gave {} bytes for a {width}x{height} screen", raw.len()),
    };
    raw.drain(..header);
    Ok(Frame { width, height, rgba: raw })
}

/// The start of a reply that should have been binary, for the error message.
fn excerpt(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[..bytes.len().min(200)]).trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(header: &[u32], pixels: usize) -> Vec<u8> {
        let mut out: Vec<u8> = header.iter().flat_map(|w| w.to_le_bytes()).collect();
        out.extend((0..pixels * 4).map(|i| i as u8));
        out
    }

    #[test]
    fn a_raw_screen_is_read_with_either_header() {
        for header in [&[2u32, 3, RGBA][..], &[2, 3, RGBX, 0][..]] {
            let frame = parse_frame(raw(header, 6)).unwrap();
            assert_eq!((frame.width, frame.height, frame.rgba.len(), frame.rgba[0]), (2, 3, 24, 0));
        }
        assert!(parse_frame(raw(&[2, 3, 4], 6)).is_err(), "another pixel format");
        assert!(parse_frame(raw(&[2, 3, RGBA], 5)).is_err(), "too few pixels");
        assert!(parse_frame(raw(&[0, 3, RGBA], 0)).is_err(), "no pixels");
        assert!(parse_frame(b"/system/bin/sh: screencap: not found".to_vec()).is_err());
    }
}
