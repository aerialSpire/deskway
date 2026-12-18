use windows::core::Interface;
use windows::Win32::Foundation::HMODULE;
use windows::Win32::Graphics::Direct3D::*;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;

use super::displays;
use crate::display::{self, DisplayInfo};
use crate::platform::Desk;
use crate::video::{fit, CaptureChanges, Capturer, CursorShape, Done, NoDisplay, Still, CURSOR_MAX};
use std::sync::mpsc::{Receiver, Sender};
use std::time::{Duration, Instant};

pub struct Duplication {
    frame: Vec<u8>,
    nv12: Vec<u8>,
    scaled: Vec<u8>,
    info: DisplayInfo,
    ctx: ID3D11DeviceContext,
    dup: IDXGIOutputDuplication,
    staging: ID3D11Texture2D,
    w: usize,
    h: usize,
    /// A display turned to portrait (or upside down) is duplicated as the panel scans it, not
    /// as the desktop stands: the staging texture has the panel's size and the image is turned
    /// upright when read.
    rotation: DXGI_MODE_ROTATION,
    tw: usize,
    th: usize,
    /// The staging texture holds a real desktop image.
    has_frame: bool,
    /// Duplication delivers nothing usable until the screen changes, so a GDI copy
    /// stands in for a static screen until then.
    seed: Option<Vec<u8>>,
}

/// Copies one display with GDI into tightly packed BGRA. The screen DC spans the whole
/// virtual desktop with the primary display at its origin.
fn gdi_capture(x: i32, y: i32, w: usize, h: usize) -> Option<Vec<u8>> {
    use windows::Win32::Graphics::Gdi::*;
    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() {
            return None;
        }
        let dc = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, w as i32, h as i32);
        let old = SelectObject(dc, bmp.into());
        let copied = BitBlt(dc, 0, 0, w as i32, h as i32, Some(screen), x, y, SRCCOPY | CAPTUREBLT).is_ok();
        let mut info = BITMAPINFO::default();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = w as i32;
        info.bmiHeader.biHeight = -(h as i32); // negative: rows run top to bottom
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB.0;
        let mut out = vec![0u8; w * h * 4];
        let rows = GetDIBits(dc, bmp, 0, h as u32, Some(out.as_mut_ptr() as _), &mut info, DIB_RGB_COLORS);
        SelectObject(dc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        (copied && rows == h as i32).then_some(out)
    }
}

#[derive(Default)]
pub struct Pointer {
    visible: bool,
    x: i32,
    y: i32,
    shape: Vec<u8>,
    info: DXGI_OUTDUPL_POINTER_SHAPE_INFO,
}

/// Opens the wanted display, or the primary one when it is not attached. No attached output
/// at all is [`NoDisplay`].
fn open_display(want: Option<&str>) -> anyhow::Result<Duplication> {
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        let ids = displays::stable_ids();
        let mut found = Vec::new();
        for i in 0.. {
            let Ok(adapter) = factory.EnumAdapters1(i) else { break };
            for j in 0.. {
                let Ok(output) = adapter.EnumOutputs(j) else { break };
                let desc = output.GetDesc()?;
                if let Some(info) = displays::from_desc(&desc, &ids) {
                    found.push((info, adapter.clone(), output));
                }
            }
        }
        let infos: Vec<DisplayInfo> = found.iter().map(|f| f.0.clone()).collect();
        let Some(target) = display::choose(&infos, want).cloned() else {
            return Err(NoDisplay.into());
        };
        let (_, adapter, output) = found.into_iter().find(|f| f.0 == target).unwrap();
        let mut device = None;
        let mut ctx = None;
        D3D11CreateDevice(&adapter, D3D_DRIVER_TYPE_UNKNOWN, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut ctx))?;
        let (device, ctx): (ID3D11Device, _) = (device.unwrap(), ctx.unwrap());
        let out1: IDXGIOutput1 = output.cast()?;
        let dup = out1.DuplicateOutput(&device)?;
        let (w, h) = (target.w as usize, target.h as usize);
        let dd = dup.GetDesc();
        let rotation = dd.Rotation;
        let (tw, th) = match rotation {
            DXGI_MODE_ROTATION_ROTATE90 | DXGI_MODE_ROTATION_ROTATE270 => (h, w),
            _ => (w, h),
        };
        let td = D3D11_TEXTURE2D_DESC {
            Width: tw as u32,
            Height: th as u32,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: D3D11_USAGE_STAGING,
            BindFlags: 0,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            MiscFlags: 0,
        };
        let mut staging = None;
        device.CreateTexture2D(&td, None, Some(&mut staging))?;
        let seed = gdi_capture(target.x, target.y, w, h);
        Ok(Duplication { frame: vec![], nv12: vec![], scaled: vec![], info: target, ctx, dup, staging: staging.unwrap(), w, h, rotation, tw, th, has_frame: false, seed })
    }
}

/// Waits for the next desktop update and reports what changed.
fn acquire(d: &mut Duplication, ptr: &mut Pointer, wait_ms: u32) -> windows::core::Result<CaptureChanges> {
    let mut changes = CaptureChanges::default();
    unsafe {
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut res = None;
        match d.dup.AcquireNextFrame(wait_ms, &mut info, &mut res) {
            Ok(()) => {}
            Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(changes),
            Err(e) => return Err(e),
        }
        if info.LastPresentTime != 0 {
            let tex: ID3D11Texture2D = res.unwrap().cast()?;
            d.ctx.CopyResource(&d.staging, &tex);
            d.has_frame = true;
            d.seed = None;
            changes.image = true;
        }
        if info.LastMouseUpdateTime != 0 {
            ptr.visible = info.PointerPosition.Visible.as_bool();
            ptr.x = info.PointerPosition.Position.x;
            ptr.y = info.PointerPosition.Position.y;
            changes.pointer = true;
        }
        if info.PointerShapeBufferSize > 0 {
            ptr.shape.resize(info.PointerShapeBufferSize as usize, 0);
            let mut used = 0;
            d.dup.GetFramePointerShape(info.PointerShapeBufferSize, ptr.shape.as_mut_ptr() as _, &mut used, &mut ptr.info)?;
            changes.shape = true;
            changes.pointer = true;
        }
        d.dup.ReleaseFrame()?;
    }
    Ok(changes)
}

/// Copies the latest image out of the staging texture with tightly packed rows.
fn read_frame(d: &mut Duplication) -> windows::core::Result<()> {
    let turn = d.turn();
    let frame = &mut d.frame;
    if let Some(seed) = &d.seed {
        frame.clear();
        frame.extend_from_slice(seed);
        return Ok(());
    }
    unsafe {
        let mut m = D3D11_MAPPED_SUBRESOURCE::default();
        d.ctx.Map(&d.staging, 0, D3D11_MAP_READ, 0, Some(&mut m))?;
        let row = d.w * 4;
        frame.resize(row * d.h, 0);
        if turn == Turn::None {
            for y in 0..d.h {
                let src = (m.pData as *const u8).add(y * m.RowPitch as usize);
                std::ptr::copy_nonoverlapping(src, frame.as_mut_ptr().add(y * row), row);
            }
        } else {
            let src = std::slice::from_raw_parts(m.pData as *const u8, m.RowPitch as usize * (d.th - 1) + d.tw * 4);
            turn_upright(src, m.RowPitch as usize, d.tw, d.th, turn, frame, d.w, d.h);
        }
        d.ctx.Unmap(&d.staging, 0);
    }
    Ok(())
}

impl Duplication {
    fn turn(&self) -> Turn {
        match self.rotation {
            DXGI_MODE_ROTATION_ROTATE90 => Turn::Quarter,
            DXGI_MODE_ROTATION_ROTATE180 => Turn::Half,
            DXGI_MODE_ROTATION_ROTATE270 => Turn::ThreeQuarters,
            _ => Turn::None,
        }
    }

    /// Converts the staging texture straight from its mapped rows, skipping the copy into
    /// `frame`, when nothing has to be drawn into or turned in the image first.
    fn nv12_from_staging(&mut self, w: usize, h: usize) -> windows::core::Result<()> {
        unsafe {
            let mut m = D3D11_MAPPED_SUBRESOURCE::default();
            self.ctx.Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut m))?;
            let stride = m.RowPitch as usize;
            let px = std::slice::from_raw_parts(m.pData as *const u8, stride * (self.h - 1) + self.w * 4);
            to_nv12(Bgra { px, stride, w: self.w, h: self.h }, w, h, &mut self.scaled, &mut self.nv12);
            self.ctx.Unmap(&self.staging, 0);
        }
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Turn {
    None,
    Quarter,
    Half,
    ThreeQuarters,
}

/// Turns a panel-oriented image (`tw`×`th`, rows `pitch` bytes apart) into the desktop's
/// orientation (`w`×`h`, tightly packed), the way the display shows it.
fn turn_upright(src: &[u8], pitch: usize, tw: usize, th: usize, turn: Turn, dst: &mut [u8], w: usize, h: usize) {
    debug_assert!(match turn { Turn::Quarter | Turn::ThreeQuarters => tw == h && th == w, _ => tw == w && th == h });
    for y in 0..h {
        for x in 0..w {
            let (sx, sy) = match turn {
                Turn::None => (x, y),
                Turn::Quarter => (y, w - 1 - x),
                Turn::Half => (w - 1 - x, h - 1 - y),
                Turn::ThreeQuarters => (h - 1 - y, x),
            };
            let s = sy * pitch + sx * 4;
            let o = (y * w + x) * 4;
            dst[o..o + 4].copy_from_slice(&src[s..s + 4]);
        }
    }
}

/// DXGI captures exclude the hardware cursor, so it is drawn into the frame here.
fn draw_pointer(frame: &mut [u8], w: usize, h: usize, p: &Pointer) {
    if !p.visible || p.shape.is_empty() {
        return;
    }
    let (sw, pitch) = (p.info.Width as usize, p.info.Pitch as usize);
    let typ = p.info.Type as i32;
    let mono = typ == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME.0;
    let sh = if mono { p.info.Height as usize / 2 } else { p.info.Height as usize };
    for sy in 0..sh {
        let dy = p.y + sy as i32;
        if dy < 0 || dy as usize >= h {
            continue;
        }
        for sx in 0..sw {
            let dx = p.x + sx as i32;
            if dx < 0 || dx as usize >= w {
                continue;
            }
            let o = (dy as usize * w + dx as usize) * 4;
            let Some(px) = frame.get_mut(o..o + 4) else { continue };
            if mono {
                let bit = 0x80u8 >> (sx % 8);
                let Some(&and) = p.shape.get(sy * pitch + sx / 8) else { continue };
                let Some(&xor) = p.shape.get((sy + sh) * pitch + sx / 8) else { continue };
                for c in &mut px[..3] {
                    if and & bit == 0 {
                        *c = 0;
                    }
                    if xor & bit != 0 {
                        *c ^= 0xff;
                    }
                }
            } else {
                let Some(s) = p.shape.get(sy * pitch + sx * 4..sy * pitch + sx * 4 + 4) else { continue };
                if typ == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_COLOR.0 {
                    let a = s[3] as u32;
                    for c in 0..3 {
                        px[c] = ((s[c] as u32 * a + px[c] as u32 * (255 - a)) / 255) as u8;
                    }
                } else if s[3] == 0 {
                    px[..3].copy_from_slice(&s[..3]);
                } else {
                    for c in 0..3 {
                        px[c] ^= s[c];
                    }
                }
            }
        }
    }
}

/// The pointer shape as straight RGBA for a browser to draw, with its hotspot, scaled
/// down to at most `CURSOR_MAX` pixels a side. Pixels that invert the screen have no
/// RGBA equivalent and become black; the browser outlines the pointer so it stays visible.
fn pointer_rgba(p: &Pointer) -> Option<(usize, usize, i32, i32, Vec<u8>)> {
    if p.shape.is_empty() || p.info.Width == 0 {
        return None;
    }
    let (w, pitch) = (p.info.Width as usize, p.info.Pitch as usize);
    let typ = p.info.Type as i32;
    let mono = typ == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME.0;
    let h = if mono { p.info.Height as usize / 2 } else { p.info.Height as usize };
    if h == 0 {
        return None;
    }
    let mut rgba = vec![0u8; w * h * 4];
    for y in 0..h {
        for x in 0..w {
            let px: [u8; 4] = if mono {
                let bit = 0x80u8 >> (x % 8);
                let and = p.shape.get(y * pitch + x / 8).copied().unwrap_or(0xff) & bit != 0;
                let xor = p.shape.get((y + h) * pitch + x / 8).copied().unwrap_or(0) & bit != 0;
                match (and, xor) {
                    (false, false) => [0, 0, 0, 255],
                    (false, true) => [255, 255, 255, 255],
                    (true, false) => [0, 0, 0, 0],
                    (true, true) => [0, 0, 0, 255],
                }
            } else {
                let o = y * pitch + x * 4;
                let Some(s) = p.shape.get(o..o + 4) else { continue };
                if typ == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_COLOR.0 {
                    [s[2], s[1], s[0], s[3]]
                } else if s[3] == 0 {
                    [s[2], s[1], s[0], 255]
                } else if s[..3] == [0, 0, 0] {
                    [0, 0, 0, 0]
                } else {
                    [0, 0, 0, 255]
                }
            };
            rgba[(y * w + x) * 4..(y * w + x) * 4 + 4].copy_from_slice(&px);
        }
    }
    let (hx, hy) = (p.info.HotSpot.x, p.info.HotSpot.y);
    let f = w.max(h).div_ceil(CURSOR_MAX);
    if f <= 1 {
        return Some((w, h, hx, hy, rgba));
    }
    let (sw, sh) = (w.div_ceil(f), h.div_ceil(f));
    let mut small = vec![0u8; sw * sh * 4];
    for y in 0..sh {
        for x in 0..sw {
            let o = ((y * f).min(h - 1) * w + (x * f).min(w - 1)) * 4;
            small[(y * sw + x) * 4..(y * sw + x) * 4 + 4].copy_from_slice(&rgba[o..o + 4]);
        }
    }
    Some((sw, sh, hx / f as i32, hy / f as i32, small))
}

/// A BGRA image whose rows are `stride` bytes apart.
#[derive(Clone, Copy)]
struct Bgra<'a> {
    px: &'a [u8],
    stride: usize,
    w: usize,
    h: usize,
}

/// Frames smaller than this convert on the calling thread: starting threads would cost more
/// than they save.
const PARALLEL_FROM: usize = 640 * 360;

/// Converts `src` to NV12 (BT.709, limited range) at `w`×`h`, which are even. When the sizes
/// differ the image is scaled bilinearly through `scaled` first. A few threads each take a band
/// of rows and scale and convert it in one go, while those rows are still in cache.
fn to_nv12(src: Bgra, w: usize, h: usize, scaled: &mut Vec<u8>, out: &mut [u8]) {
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
fn still_of(frame: &[u8], w: usize, h: usize, max: usize) -> Option<Still> {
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

impl Capturer for Duplication {
    type Frame = [u8];
    type Context = Pointer;

    fn open(want: Option<&str>, _: bool) -> anyhow::Result<Self> {
        open_display(want)
    }

    fn display(&self) -> &DisplayInfo {
        &self.info
    }

    fn displays() -> Vec<DisplayInfo> {
        displays::list()
    }

    fn input_desktop() -> Desk {
        super::desktop::input()
    }

    fn follow_input_desktop() {
        super::desktop::follow();
    }

    fn pixel_size(&self) -> (usize, usize) {
        (self.w, self.h)
    }

    fn wait(&mut self, pointer: &mut Pointer, timeout: Duration) -> anyhow::Result<CaptureChanges> {
        Ok(acquire(self, pointer, timeout.as_millis() as u32)?)
    }

    fn has_frame(&self) -> bool {
        self.has_frame || self.seed.is_some()
    }

    /// The duplicated display from its latest frame (the lock screen and UAC prompts too);
    /// another through GDI, which needs no second duplication and gives nothing back on a
    /// secure desktop.
    fn snapshot(&mut self, d: &DisplayInfo, max: usize, done: Done) {
        let still = if d.id == self.info.id {
            read_frame(self).ok().and_then(|_| still_of(&self.frame, self.w, self.h, max))
        } else {
            gdi_capture(d.x, d.y, d.w as usize, d.h as usize).and_then(|frame| still_of(&frame, d.w as usize, d.h as usize, max))
        };
        done(still);
    }

    fn frame(&mut self, pointer: &Pointer, draw_cursor: bool, (w, h): (usize, usize)) -> anyhow::Result<&Self::Frame> {
        self.nv12.resize(w * h * 3 / 2, 0);
        if !draw_cursor && self.seed.is_none() && self.turn() == Turn::None {
            self.nv12_from_staging(w, h)?;
            return Ok(&self.nv12);
        }
        read_frame(self)?;
        if draw_cursor {
            draw_pointer(&mut self.frame, self.w, self.h, pointer);
        }
        to_nv12(Bgra { px: &self.frame, stride: self.w * 4, w: self.w, h: self.h }, w, h, &mut self.scaled, &mut self.nv12);
        Ok(&self.nv12)
    }

    fn cursor_shape(&self, pointer: &Pointer) -> Option<CursorShape> {
        let (w, h, hx, hy, rgba) = pointer_rgba(pointer)?;
        Some(CursorShape { w, h, hx, hy, rgba })
    }

    fn cursor_position(&self, pointer: &Pointer) -> (f64, f64, bool) {
        let x = (pointer.x + pointer.info.HotSpot.x) as f64 / self.w.max(1) as f64;
        let y = (pointer.y + pointer.info.HotSpot.y) as f64 / self.h.max(1) as f64;
        let visible = pointer.visible && (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y);
        (x, y, visible)
    }
}

/// Counts border-coloured pixels along the top row, once per stage, for `border-test`.
pub fn border_pixel_test(stages: Receiver<u8>, done: Sender<()>) -> String {
    let count = |d: &mut Duplication| -> usize {
        let mut pointer = Pointer::default();
        let until = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < until {
            let _ = acquire(d, &mut pointer, 50);
        }
        if read_frame(d).is_err() {
            return 0;
        }
        let n = d.frame[..d.w * 4].chunks_exact(4).filter(|p| p[0] == 0x2A && p[1] == 0x61 && p[2] == 0xA8).count();
        d.frame.iter_mut().for_each(|b| *b = 0);
        n
    };
    let Ok(mut d) = open_display(None) else { return "capture unavailable".into() };
    let mut results = Vec::new();
    while let Ok(stage) = stages.recv_timeout(Duration::from_secs(10)) {
        results.push(count(&mut d));
        let _ = done.send(());
        if stage == 1 {
            break;
        }
    }
    let visible = results.first().copied().unwrap_or(0);
    let excluded = results.get(1).copied().unwrap_or(0);
    format!("top row width {}: border pixels captured without exclusion = {visible}, with exclusion = {excluded}", d.w)
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn portrait_panels_are_turned_upright() {
        // Desktop 2 wide, 3 tall; pixel value = 10*y + x (first byte).
        let want: Vec<u8> = (0..3).flat_map(|y| (0..2).map(move |x| (10 * y + x) as u8)).collect();
        let px = |v: &[u8]| v.chunks(4).map(|c| c[0]).collect::<Vec<_>>();
        let mk = |tw: usize, th: usize, f: &dyn Fn(usize, usize) -> usize| -> Vec<u8> {
            (0..th).flat_map(|ty| (0..tw).flat_map(move |tx| [f(tx, ty) as u8, 0, 0, 0])).collect::<Vec<_>>()
        };
        // Texture pixel (tx, ty) holds the desktop pixel that lands there on the panel.
        let q = mk(3, 2, &|tx, ty| 10 * tx + (1 - ty));
        let three = mk(3, 2, &|tx, ty| 10 * (2 - tx) + ty);
        let half = mk(2, 3, &|tx, ty| 10 * (2 - ty) + (1 - tx));
        for (src, tw, th, turn) in [(&q, 3, 2, Turn::Quarter), (&three, 3, 2, Turn::ThreeQuarters), (&half, 2, 3, Turn::Half)] {
            let mut out = vec![0u8; 2 * 3 * 4];
            turn_upright(src, tw * 4, tw, th, turn, &mut out, 2, 3);
            assert_eq!(px(&out), want, "{turn:?}");
        }
    }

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
    fn colour_pointer_is_blended_and_clipped() {
        let mut p = Pointer { visible: true, x: 1, y: 0, shape: vec![10, 20, 30, 255, 0, 0, 0, 0], info: DXGI_OUTDUPL_POINTER_SHAPE_INFO::default() };
        p.info.Type = DXGI_OUTDUPL_POINTER_SHAPE_TYPE_COLOR.0 as u32;
        p.info.Width = 2;
        p.info.Height = 1;
        p.info.Pitch = 8;
        let mut frame = vec![100u8; 2 * 4];
        draw_pointer(&mut frame, 2, 1, &p);
        assert_eq!(&frame[..4], &[100, 100, 100, 100], "pixel left of the pointer untouched");
        assert_eq!(&frame[4..7], &[10, 20, 30], "opaque pointer pixel replaces the image");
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
    #[test]
    fn mono_pointer_becomes_rgba_with_hotspot() {
        // 8x1 monochrome: AND row then XOR row. Pixels: black, white, transparent, inverted.
        let mut p = Pointer { visible: true, x: 0, y: 0, shape: vec![0b0011_1111, 0b0101_0000], info: DXGI_OUTDUPL_POINTER_SHAPE_INFO::default() };
        p.info.Type = DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME.0 as u32;
        p.info.Width = 8;
        p.info.Height = 2;
        p.info.Pitch = 1;
        p.info.HotSpot.x = 3;
        let (w, h, hx, hy, rgba) = pointer_rgba(&p).unwrap();
        assert_eq!((w, h, hx, hy), (8, 1, 3, 0));
        assert_eq!(&rgba[0..4], &[0, 0, 0, 255], "AND 0 XOR 0 is black");
        assert_eq!(&rgba[4..8], &[255, 255, 255, 255], "AND 0 XOR 1 is white");
        assert_eq!(rgba[11], 0, "AND 1 XOR 0 is transparent");
        assert_eq!(&rgba[12..16], &[0, 0, 0, 255], "AND 1 XOR 1 inverts, shown as black");
    }

    #[test]
    fn big_colour_pointer_is_scaled_down() {
        let mut p = Pointer { visible: true, x: 0, y: 0, shape: vec![0; 256 * 256 * 4], info: DXGI_OUTDUPL_POINTER_SHAPE_INFO::default() };
        p.info.Type = DXGI_OUTDUPL_POINTER_SHAPE_TYPE_COLOR.0 as u32;
        p.info.Width = 256;
        p.info.Height = 256;
        p.info.Pitch = 256 * 4;
        p.info.HotSpot.x = 100;
        p.info.HotSpot.y = 40;
        // Colour shapes are BGRA; the browser wants RGBA.
        p.shape[..4].copy_from_slice(&[10, 20, 30, 200]);
        let (w, h, hx, hy, rgba) = pointer_rgba(&p).unwrap();
        assert_eq!((w, h, hx, hy), (64, 64, 25, 10));
        assert_eq!(&rgba[..4], &[30, 20, 10, 200]);
    }
}
