//! BGRA images (Windows desktop duplication, X11 ZPixmap at depth 24) into what the pipeline
//! needs: NV12 for the encoder, scaled on the way, and box-filtered RGB stills.

use super::{fit, Still};

/// A BGRA image whose rows are `stride` bytes apart.
#[derive(Clone, Copy)]
#[cfg(any(windows, target_os = "linux"))]
pub struct Bgra<'a> {
    pub px: &'a [u8],
    pub stride: usize,
    pub w: usize,
    pub h: usize,
}

#[cfg(any(windows, target_os = "linux"))]
/// Frames smaller than this convert on the calling thread: starting threads would cost more
/// than they save.
const PARALLEL_FROM: usize = 640 * 360;

#[cfg(any(windows, target_os = "linux"))]
/// Converts `src` to NV12 (BT.709, limited range) at `w`×`h`, which are even. When the sizes
/// differ the image is scaled bilinearly through `scaled` first. A few threads each take a band
/// of rows and scale and convert it in one go, while those rows are still in cache.
pub fn to_nv12(src: Bgra, w: usize, h: usize, scaled: &mut Vec<u8>, out: &mut [u8]) {
    debug_assert!(w % 2 == 0 && h % 2 == 0 && out.len() == w * h * 3 / 2);
    if w == 0 || h == 0 {
        return;
    }
    let scale = (w, h) != (src.w & !1, src.h & !1);
    let threads = if w * h < PARALLEL_FROM { 1 } else { std::thread::available_parallelism().map_or(1, |n| n.get()).min(4) };
    let band = h.div_ceil(threads).next_multiple_of(2);
    let columns = if scale { columns(src.w, w) } else { vec![] };
    scaled.resize(if scale { w * h * 4 } else { 0 }, 255);
    let (luma, chroma) = out.split_at_mut(w * h);
    let mut scaled_bands = scaled.chunks_mut(band * w * 4);
    let mut bands = luma.chunks_mut(band * w).zip(chroma.chunks_mut(band / 2 * w)).enumerate().map(|(i, (y, uv))| (i * band, y, uv, scaled_bands.next()));
    let convert = |(top, y, uv, rows): (usize, &mut [u8], &mut [u8], Option<&mut [u8]>)| {
        let n = y.len() / w;
        match rows {
            Some(rows) => {
                scale_rows(src, &columns, top, h, w, rows);
                nv12_rows(rows, w * 4, w, n, y, uv);
            }
            None => nv12_rows(&src.px[top * src.stride..], src.stride, w, n, y, uv),
        }
    };
    let first = bands.next().expect("at least one band");
    std::thread::scope(|scope| {
        for rest in bands {
            scope.spawn(|| convert(rest));
        }
        convert(first);
    });
}

#[cfg(any(windows, target_os = "linux"))]
/// NV12 for `n` (even) rows of BGRA `w` wide, a pair of rows at a time so both luma rows and
/// their chroma row are written while the pair is in cache. The luma loops are simple enough
/// for the compiler to vectorize.
fn nv12_rows(src: &[u8], stride: usize, w: usize, n: usize, luma: &mut [u8], chroma: &mut [u8]) {
    for pair in 0..n / 2 {
        let (s0, s1) = (&src[pair * 2 * stride..][..w * 4], &src[(pair * 2 + 1) * stride..][..w * 4]);
        let (y0, y1) = luma[pair * 2 * w..(pair * 2 + 2) * w].split_at_mut(w);
        for (s, d) in [(s0, y0), (s1, y1)] {
            for (px, y) in s.chunks_exact(4).zip(d.iter_mut()) {
                let (b, g, r) = (px[0] as u32, px[1] as u32, px[2] as u32);
                *y = (((47 * r + 157 * g + 16 * b + 128) >> 8) + 16) as u8;
            }
        }
        let uv = &mut chroma[pair * w..(pair + 1) * w];
        for ((a, b), c) in s0.chunks_exact(8).zip(s1.chunks_exact(8)).zip(uv.chunks_exact_mut(2)) {
            let b_ = (a[0] as i32 + a[4] as i32 + b[0] as i32 + b[4] as i32) / 4;
            let g = (a[1] as i32 + a[5] as i32 + b[1] as i32 + b[5] as i32) / 4;
            let r = (a[2] as i32 + a[6] as i32 + b[2] as i32 + b[6] as i32) / 4;
            c[0] = (((-26 * r - 86 * g + 112 * b_ + 128) >> 8) + 128) as u8;
            c[1] = (((112 * r - 102 * g - 10 * b_ + 128) >> 8) + 128) as u8;
        }
    }
}

#[cfg(any(windows, target_os = "linux"))]
/// For each output column, the source column to its left and the weight of the one to its right
/// (out of 256).
fn columns(sw: usize, dw: usize) -> Vec<(usize, u32)> {
    (0..dw)
        .map(|x| {
            let pos = x * (sw - 1) * 256 / (dw - 1).max(1);
            let x0 = (pos >> 8).min(sw - 2);
            (x0, (pos - x0 * 256) as u32)
        })
        .collect()
}

#[cfg(any(windows, target_os = "linux"))]
/// Bilinearly scales the output rows from `top` on, `dh` rows in all, into `out`.
fn scale_rows(src: Bgra, columns: &[(usize, u32)], top: usize, dh: usize, dw: usize, out: &mut [u8]) {
    for (i, row) in out.chunks_exact_mut(dw * 4).enumerate() {
        let pos = (top + i) * (src.h - 1) * 256 / (dh - 1).max(1);
        let y0 = (pos >> 8).min(src.h - 2);
        let fy = (pos - y0 * 256) as u32;
        let (upper, lower) = (&src.px[y0 * src.stride..][..src.w * 4], &src.px[(y0 + 1) * src.stride..][..src.w * 4]);
        for (px, &(x0, fx)) in row.chunks_exact_mut(4).zip(columns) {
            let o = x0 * 4;
            for c in 0..3 {
                let a = upper[o + c] as u32 * (256 - fx) + upper[o + 4 + c] as u32 * fx;
                let b = lower[o + c] as u32 * (256 - fx) + lower[o + 4 + c] as u32 * fx;
                px[c] = ((a * (256 - fy) + b * fy + 32768) >> 16) as u8;
            }
        }
    }
}

/// A BGRA frame `w`×`h`, box-filtered down to at most `max` wide, as RGB.
pub fn still_of(frame: &[u8], w: usize, h: usize, max: usize) -> Option<Still> {
    let (tw, th) = fit(w, h, max)?;
    let mut rgb = Vec::with_capacity(tw * th * 3);
    for ty in 0..th {
        let (y0, y1) = (ty * h / th, ((ty + 1) * h / th).max(ty * h / th + 1));
        for tx in 0..tw {
            let (x0, x1) = (tx * w / tw, ((tx + 1) * w / tw).max(tx * w / tw + 1));
            let (mut b, mut g, mut r) = (0u32, 0u32, 0u32);
            let mut n = 0u32;
            for y in y0..y1 {
                for x in x0..x1 {
                    let o = (y * w + x) * 4;
                    b += frame[o] as u32;
                    g += frame[o + 1] as u32;
                    r += frame[o + 2] as u32;
                    n += 1;
                }
            }
            rgb.extend_from_slice(&[(r / n) as u8, (g / n) as u8, (b / n) as u8]);
        }
    }
    Some(Still { rgb, w: tw, h: th })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn scale_keeps_corners_and_interpolates() {
        // A horizontal ramp 0, 100, 200 on two rows.
        let row: Vec<u8> = [0u8, 100, 200].iter().flat_map(|v| [*v, *v, *v, 255]).collect();
        let px = [row.clone(), row].concat();
        let src = Bgra { px: &px, stride: 12, w: 3, h: 2 };
        let mut out = vec![0u8; 2 * 2 * 4];
        scale_rows(src, &columns(3, 2), 0, 2, 2, &mut out);
        assert_eq!((out[0], out[4]), (0, 200));
        let mut out = vec![0u8; 3 * 4];
        scale_rows(src, &columns(3, 3), 0, 1, 3, &mut out);
        assert_eq!((out[0], out[4], out[8]), (0, 100, 200));
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn nv12_black_and_white() {
        let (w, h) = (4, 2);
        let mut px = vec![255u8; w * h * 4];
        px[..4].copy_from_slice(&[0, 0, 0, 255]);
        let mut out = vec![0u8; w * h * 3 / 2];
        to_nv12(Bgra { px: &px, stride: w * 4, w, h }, w, h, &mut Vec::new(), &mut out);
        assert_eq!(out[0], 16, "black maps to limited-range Y 16");
        assert_eq!(out[1], 235, "white maps to limited-range Y 235");
        assert_eq!(out[w * h + 2], 128, "white has neutral chroma");
    }

    /// The conversion one pixel and one 2×2 block at a time, to check the banded one against.
    #[cfg(any(windows, target_os = "linux"))]
    fn nv12_reference(px: &[u8], stride: usize, w: usize, h: usize) -> Vec<u8> {
        let at = |x: usize, y: usize| {
            let o = y * stride + x * 4;
            (px[o] as i32, px[o + 1] as i32, px[o + 2] as i32)
        };
        let mut out = vec![0u8; w * h * 3 / 2];
        for y in 0..h {
            for x in 0..w {
                let (b, g, r) = at(x, y);
                out[y * w + x] = (((47 * r + 157 * g + 16 * b + 128) >> 8) + 16) as u8;
            }
        }
        for y in 0..h / 2 {
            for x in 0..w / 2 {
                let block = [at(2 * x, 2 * y), at(2 * x + 1, 2 * y), at(2 * x, 2 * y + 1), at(2 * x + 1, 2 * y + 1)];
                let (b, g, r) = block.iter().fold((0, 0, 0), |a, p| (a.0 + p.0, a.1 + p.1, a.2 + p.2));
                let (b, g, r) = (b / 4, g / 4, r / 4);
                out[w * h + y * w + 2 * x] = (((-26 * r - 86 * g + 112 * b + 128) >> 8) + 128) as u8;
                out[w * h + y * w + 2 * x + 1] = (((112 * r - 102 * g - 10 * b + 128) >> 8) + 128) as u8;
            }
        }
        out
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn banded_nv12_matches_the_reference_across_padded_rows() {
        // Large enough to run on several threads, odd source size, rows padded like a mapped
        // texture's RowPitch.
        let (w, h, stride) = (1281, 721, 1281 * 4 + 64);
        let px: Vec<u8> = (0..stride * h).map(|i| (i * 31 % 251) as u8).collect();
        let (ew, eh) = (w & !1, h & !1);
        let mut out = vec![0u8; ew * eh * 3 / 2];
        to_nv12(Bgra { px: &px, stride, w, h }, ew, eh, &mut Vec::new(), &mut out);
        assert_eq!(out, nv12_reference(&px, stride, ew, eh));
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn scaled_nv12_converts_the_scaled_image() {
        let (w, h, stride) = (1920, 1080, 1920 * 4);
        let px: Vec<u8> = (0..stride * h).map(|i| (i * 7 % 253) as u8).collect();
        let src = Bgra { px: &px, stride, w, h };
        let (dw, dh) = (1280, 720);
        let mut scaled = vec![255u8; dw * dh * 4];
        scale_rows(src, &columns(w, dw), 0, dh, dw, &mut scaled);
        let mut out = vec![0u8; dw * dh * 3 / 2];
        to_nv12(src, dw, dh, &mut Vec::new(), &mut out);
        assert_eq!(out, nv12_reference(&scaled, dw * 4, dw, dh));
    }

    #[test]
    fn a_still_is_box_filtered_down_to_its_width_as_rgb() {
        // Left half blue, right half red (BGRA); halved, each side keeps its colour.
        let mut frame = vec![0u8; 4 * 2 * 4];
        for (i, px) in frame.chunks_mut(4).enumerate() {
            px.copy_from_slice(if i % 4 < 2 { &[255, 0, 0, 255] } else { &[0, 0, 255, 255] });
        }
        let s = still_of(&frame, 4, 2, 2).unwrap();
        assert_eq!((s.w, s.h), (2, 1));
        assert_eq!(s.rgb, vec![0, 0, 255, 255, 0, 0]);
    }
}
