//! H.264 in software for the virtual desktop: Cisco's OpenH264 build, which the desktop
//! downloads and installs (`platform::linux::openh264`).
//!
//! It behaves like the hardware encoders of the other hosts: one encoder per size, the level
//! asked for written into the stream, bit rate changes taking effect at the next frame,
//! keyframes only on demand (the first frame and whenever the viewer asks), never periodically.
//! OpenH264 writes Constrained Baseline, which every decoder of the High profile the session
//! prefers also decodes. Each IDR carries the SPS and PPS in the same access unit.

use std::cell::Cell;
use std::time::Instant;

use anyhow::{ensure, Context, Result};
use openh264::encoder::{
    BitRate, EncoderConfig, FrameRate, IntraFramePeriod, Level, Profile, RateControlMode, SpsPpsStrategy, UsageType, VuiConfig,
};
use openh264::formats::YUVSlices;
use openh264::Timestamp;
use openh264_sys2::{SBitrateInfo, ENCODER_OPTION_BITRATE, ENCODER_OPTION_MAX_BITRATE, SPATIAL_LAYER_0};

use crate::video::Encoder as VideoEncoder;

/// OpenH264 refuses larger pictures (its level 5.2 limit, either way round).
const MAX_LONG_SIDE: u32 = 3840;
const MAX_SHORT_SIDE: u32 = 2160;

pub struct Encoder {
    inner: openh264::encoder::Encoder,
    w: usize,
    h: usize,
    /// The frame as OpenH264 takes it: planar I420.
    i420: Vec<u8>,
    /// A bit rate set since the last frame, applied before the next one.
    bitrate: Cell<Option<u32>>,
    /// The bit rate the encoder has now.
    current: u32,
    force_keyframe: Cell<bool>,
    /// A frame has gone in: before it, the first frame is an IDR anyway.
    started: bool,
    start: Instant,
}

/// OpenH264's name for an H.264 `level_idc`: the lowest of its levels that is not below it.
fn level(idc: u8) -> Level {
    match idc {
        ..=9 => Level::Level_1_B,
        10 => Level::Level_1_0,
        11 => Level::Level_1_1,
        12 => Level::Level_1_2,
        13 => Level::Level_1_3,
        14..=20 => Level::Level_2_0,
        21 => Level::Level_2_1,
        22 => Level::Level_2_2,
        23..=30 => Level::Level_3_0,
        31 => Level::Level_3_1,
        32 => Level::Level_3_2,
        33..=40 => Level::Level_4_0,
        41 => Level::Level_4_1,
        42 => Level::Level_4_2,
        43..=50 => Level::Level_5_0,
        51 => Level::Level_5_1,
        _ => Level::Level_5_2,
    }
}

/// Whether OpenH264 takes a `w`×`h` picture: even sides within its largest size.
fn takes(w: u32, h: u32) -> bool {
    w > 0 && h > 0 && w % 2 == 0 && h % 2 == 0 && w.max(h) <= MAX_LONG_SIDE && w.min(h) <= MAX_SHORT_SIDE
}

/// NV12 (a luma plane, then interleaved U and V) to I420 (luma, then the U plane, then V).
fn nv12_to_i420(nv12: &[u8], w: usize, h: usize, out: &mut Vec<u8>) {
    let luma = w * h;
    out.resize(luma * 3 / 2, 0);
    out[..luma].copy_from_slice(&nv12[..luma]);
    let (u, v) = out[luma..].split_at_mut(luma / 4);
    for ((pair, u), v) in nv12[luma..luma * 3 / 2].chunks_exact(2).zip(u.iter_mut()).zip(v.iter_mut()) {
        *u = pair[0];
        *v = pair[1];
    }
}

impl Encoder {
    fn new(w: u32, h: u32, fps: u32, bitrate: u32, level_idc: u8) -> Result<Self> {
        ensure!(takes(w, h), "OpenH264 cannot take {w}x{h}");
        let config = EncoderConfig::new()
            // OpenH264's screen-content mode turns scene change detection back on and starts an
            // IDR at every large change; the camera mode leaves keyframes to the pipeline.
            .usage_type(UsageType::CameraVideoRealTime)
            .rate_control_mode(RateControlMode::Bitrate)
            .bitrate(BitRate::from_bps(bitrate))
            .max_frame_rate(FrameRate::from_hz(fps as f32))
            // A frame the pipeline sends is wanted: the first keyframe and the refinements of a
            // still screen must never be dropped to meet the rate.
            .skip_frames(false)
            .profile(Profile::Baseline)
            .level(level(level_idc))
            .intra_frame_period(IntraFramePeriod::from_num_frames(0))
            // A new window or page would otherwise start an IDR by itself.
            .scene_change_detect(false)
            .sps_pps_strategy(SpsPpsStrategy::ConstantId)
            // The capture converts to limited-range BT.709 (`video::bgra`).
            .vui(VuiConfig::bt709());
        let inner = openh264::encoder::Encoder::with_api_config(super::openh264::api()?, config).context("start OpenH264")?;
        Ok(Encoder {
            inner,
            w: w as usize,
            h: h as usize,
            i420: Vec::new(),
            bitrate: Cell::new(None),
            current: bitrate,
            force_keyframe: Cell::new(false),
            started: false,
            start: Instant::now(),
        })
    }

    /// Sets the target and the ceiling of the one spatial layer together. OpenH264 checks the
    /// target against the ceiling at each step, so a rise sets the ceiling first and a fall the
    /// target first.
    fn apply_bitrate(&mut self, bps: u32) -> Result<()> {
        let rate = |option| -> i32 {
            let mut info = SBitrateInfo { iLayer: SPATIAL_LAYER_0, iBitrate: bps.min(i32::MAX as u32) as i32 };
            // The encoder is initialized (a frame went in) and `info` outlives the call.
            unsafe { self.inner.raw_api().set_option(option, (&raw mut info).cast()) }
        };
        let order = if bps > self.current { [ENCODER_OPTION_MAX_BITRATE, ENCODER_OPTION_BITRATE] } else { [ENCODER_OPTION_BITRATE, ENCODER_OPTION_MAX_BITRATE] };
        let results = order.map(rate);
        ensure!(results == [0, 0], "OpenH264 refused bit rate {bps} ({results:?})");
        self.current = bps;
        Ok(())
    }
}

impl VideoEncoder for Encoder {
    type Frame = [u8];
    type Catalog = ();
    /// OpenH264's highest level.
    const MAX_LEVEL: u8 = 52;

    fn catalog() -> Result<()> {
        Ok(())
    }

    fn count(_: &()) -> usize {
        1
    }

    fn open(_: &mut (), _: usize, w: u32, h: u32, fps: u32, bitrate: u32, level: u8) -> Result<Self> {
        let encoder = Encoder::new(w, h, fps, bitrate, level)?;
        eprintln!("encoder: OpenH264 {w}x{h} level {level}");
        Ok(encoder)
    }

    fn set_bitrate(&self, bitrate: u32) {
        self.bitrate.set(Some(bitrate));
    }

    fn force_keyframe(&self) {
        self.force_keyframe.set(true);
    }

    /// One NV12 frame of the encoder's size in, its access unit out.
    fn encode(&mut self, frame: &[u8]) -> Result<Vec<Vec<u8>>> {
        ensure!(frame.len() == self.w * self.h * 3 / 2, "frame is not {}x{} NV12", self.w, self.h);
        if self.started {
            if let Some(bps) = self.bitrate.take() {
                self.apply_bitrate(bps)?;
            }
            if self.force_keyframe.take() {
                self.inner.force_intra_frame();
            }
        }
        nv12_to_i420(frame, self.w, self.h, &mut self.i420);
        let luma = self.w * self.h;
        let (y, chroma) = self.i420.split_at(luma);
        let (u, v) = chroma.split_at(luma / 4);
        let source = YUVSlices::new((y, u, v), (self.w, self.h), (self.w, self.w / 2, self.w / 2));
        let at = Timestamp::from_millis(self.start.elapsed().as_millis() as u64);
        let au = self.inner.encode_at(&source, at).context("OpenH264 encode")?.to_vec();
        if !self.started {
            self.started = true;
            // Asked for before the first frame, which is an IDR in any case.
            self.force_keyframe.set(false);
            if let Some(bps) = self.bitrate.take() {
                self.apply_bitrate(bps)?;
            }
        }
        Ok(if au.is_empty() { Vec::new() } else { vec![au] })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// NAL unit types of an Annex B access unit, in order.
    fn nal_types(au: &[u8]) -> Vec<u8> {
        au.windows(4).filter(|w| w[..3] == [0, 0, 1]).map(|w| w[3] & 0x1f).collect()
    }

    /// A picture with something to encode: a ramp that moves with `t`.
    fn frame(w: usize, h: usize, t: usize) -> Vec<u8> {
        let mut nv12 = vec![128u8; w * h * 3 / 2];
        for (i, px) in nv12[..w * h].iter_mut().enumerate() {
            *px = ((i % w + t * 7) % 220 + 16) as u8;
        }
        nv12
    }

    #[test]
    fn nv12_splits_into_planes() {
        let nv12 = [1, 2, 3, 4, 5, 6, 7, 8, 10, 20, 11, 21];
        let mut out = Vec::new();
        nv12_to_i420(&nv12, 4, 2, &mut out);
        assert_eq!(out, [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 20, 21]);
    }

    #[test]
    fn levels_never_go_below_the_one_asked_for() {
        for (idc, want) in [(9, "1_B"), (10, "1_0"), (13, "1_3"), (30, "3_0"), (31, "3_1"), (40, "4_0"), (42, "4_2"), (51, "5_1"), (52, "5_2"), (60, "5_2")] {
            assert_eq!(format!("{:?}", level(idc)), format!("Level_{want}"), "{idc}");
        }
    }

    #[test]
    fn only_sizes_openh264_takes_are_opened() {
        assert!(takes(1920, 1080) && takes(3840, 2160) && takes(2160, 3840) && takes(2, 2));
        assert!(!takes(1921, 1080) && !takes(4096, 2160) && !takes(0, 2) && !takes(3840, 2162));
        assert!(Encoder::open(&mut (), 0, 4096, 2304, 30, 1_000_000, 52).is_err());
    }

    /// Downloads Cisco's build into a temporary folder (network):
    /// `cargo test -p deskway-host platform::linux::encoder -- --ignored`
    #[test]
    #[ignore]
    fn the_first_frame_and_requested_ones_are_idrs_with_parameter_sets() {
        let dir = std::env::temp_dir().join(format!("deskway-openh264-{}", std::process::id()));
        super::super::openh264::install(&dir).unwrap();
        assert!(super::super::openh264::is_installed(&dir));
        let (w, h) = (322, 182);
        let mut e = Encoder::open(&mut (), 0, w as u32, h as u32, 30, 1_000_000, 30).unwrap();
        let mut kinds = Vec::new();
        let mut first = Vec::new();
        for t in 0..12 {
            if t == 8 {
                e.force_keyframe();
            }
            // A fall, then a rise above where it started.
            if t == 4 {
                e.set_bitrate(300_000);
            }
            if t == 6 {
                e.set_bitrate(2_500_000);
            }
            let aus = e.encode(&frame(w, h, t)).unwrap();
            assert_eq!(aus.len(), 1, "every frame is encoded, none skipped");
            kinds.push(nal_types(&aus[0]));
            if t == 0 {
                first = aus[0].clone();
            }
        }
        let idr = |types: &Vec<u8>| types.contains(&5);
        assert!(idr(&kinds[0]) && kinds[0].starts_with(&[7, 8]), "first AU starts with SPS, PPS: {:?}", kinds[0]);
        let sps = &first[first.windows(4).position(|w| w == [0, 0, 1, 0x67]).unwrap() + 4..];
        assert_eq!((sps[0], sps[2]), (66, 30), "Baseline profile at the level asked for");
        assert!(idr(&kinds[8]) && kinds[8].starts_with(&[7, 8]), "a requested keyframe carries SPS, PPS: {:?}", kinds[8]);
        let others: Vec<usize> = (0..12).filter(|&i| idr(&kinds[i])).collect();
        assert_eq!(others, [0, 8], "no periodic keyframes");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
