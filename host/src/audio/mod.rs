//! The desktop sound pipeline. Native capturers deliver stereo PCM from the current output.
//! The capture thread owns both the capturer and encoder, and drops both on Stop.

use std::collections::VecDeque;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::time::{Duration, Instant};

use opusic_c::{Application, Bitrate, Channels, Encoder, InbandFec, SampleRate};

use crate::platform::{Bytes, PlatformEvent};

pub const RATE: u32 = 48_000;
pub const BITRATE: u32 = 64_000;
const FRAME: usize = RATE as usize / 50;
const POLL: Duration = Duration::from_millis(10);
const RETRY: Duration = Duration::from_millis(250);

/// Interleaved stereo float PCM at the given sample rate. At is the first sample's time.
pub struct Pcm {
    pub data: Vec<f32>,
    pub rate: u32,
    pub at: Instant,
}

pub trait Capturer: Sized {
    type Context: Send + 'static;

    fn open(context: &Self::Context) -> anyhow::Result<Self>;
    /// Waits at most timeout when no PCM is available. A changed device may start a new PCM
    /// sequence. After an error the pipeline reopens the source.
    fn read(&mut self, timeout: Duration) -> anyhow::Result<Option<Pcm>>;
}

pub enum Command {
    Start { session: String, generation: u32 },
    Stop,
}

pub fn spawn<C: Capturer>(context: C::Context, events: Sender<PlatformEvent>) -> Sender<Command> {
    let (tx, rx) = mpsc::channel();
    std::thread::Builder::new()
        .name("audio capture".into())
        .spawn(move || {
            while let Ok(cmd) = rx.recv() {
                if let Command::Start { session, generation } = cmd {
                    if let Err(e) = run::<C>(&context, &rx, &events, &session, generation) {
                        eprintln!("audio capture: {e:#}");
                    }
                }
            }
        })
        .expect("spawn audio capture thread");
    tx
}

fn run<C: Capturer>(
    context: &C::Context,
    rx: &Receiver<Command>,
    events: &Sender<PlatformEvent>,
    session: &str,
    generation: u32,
) -> anyhow::Result<()> {
    let mut encoder = Encoder::new(Channels::Stereo, SampleRate::Hz48000, Application::Audio)
        .map_err(|e| anyhow::anyhow!("open Opus: {e:?}"))?;
    encoder
        .set_bitrate(Bitrate::Value(BITRATE))
        .and_then(|()| encoder.set_force_channels(Some(Channels::Stereo)))
        .and_then(|()| encoder.set_dtx(true))
        .and_then(|()| encoder.set_inband_fec(InbandFec::Mode1))
        .and_then(|()| encoder.set_packet_loss(5))
        .map_err(|e| anyhow::anyhow!("configure Opus: {e:?}"))?;
    let mut frames = Frames::new(Instant::now());
    let mut source = None::<C>;
    loop {
        match rx.try_recv() {
            Ok(Command::Stop) | Err(TryRecvError::Disconnected) => return Ok(()),
            Ok(Command::Start { .. }) | Err(TryRecvError::Empty) => {}
        }
        if source.is_none() {
            match C::open(context) {
                Ok(open) => source = Some(open),
                Err(_) => match rx.recv_timeout(RETRY) {
                    Ok(Command::Start { .. }) | Err(RecvTimeoutError::Timeout) => continue,
                    Ok(Command::Stop) | Err(RecvTimeoutError::Disconnected) => return Ok(()),
                },
            }
        }
        match source.as_mut().unwrap().read(POLL) {
            Ok(Some(pcm)) => {
                frames.push(pcm);
                while let Some((pts, data)) = frames.take() {
                    if data.iter().all(|&x| x == 0.0) {
                        continue;
                    }
                    let mut packet = vec![0; 1275];
                    let size = encoder
                        .encode_float_to_slice(&data, &mut packet)
                        .map_err(|e| anyhow::anyhow!("encode Opus: {e:?}"))?;
                    // A one-byte DTX packet need not go on the wire.
                    if size > 1 {
                        packet.truncate(size);
                        if events
                            .send(PlatformEvent::CaptureUpdate {
                                session: session.to_owned(),
                                generation,
                                event: Box::new(PlatformEvent::Audio { data: Bytes(packet), pts }),
                            })
                            .is_err()
                        {
                            return Ok(());
                        }
                    }
                }
            }
            Ok(None) => {}
            Err(e) => {
                eprintln!("audio source changed or stopped: {e:#}");
                source = None;
            }
        }
    }
}

pub fn samples(duration: Duration) -> u64 {
    (duration.as_nanos() * u128::from(RATE) / 1_000_000_000) as u64
}

struct Frames {
    start: Instant,
    expected: Option<Instant>,
    rate: u32,
    resampler: Resampler,
    pts: u64,
    pending: Vec<f32>,
    ready: VecDeque<(u64, Vec<f32>)>,
}

impl Frames {
    fn new(start: Instant) -> Self {
        Self {
            start,
            expected: None,
            rate: 0,
            resampler: Resampler::default(),
            pts: 0,
            pending: Vec::new(),
            ready: VecDeque::new(),
        }
    }

    fn push(&mut self, pcm: Pcm) {
        let gap = Duration::from_millis(8);
        if pcm.rate != self.rate
            || self
                .expected
                .is_none_or(|at| pcm.at > at + gap || at > pcm.at + gap)
        {
            // Finish any partial frame at its original timestamp before starting a new sequence.
            if !self.pending.is_empty() {
                self.pending.resize(FRAME * 2, 0.0);
                self.finish_frame();
            }
            self.pts = self
                .pts
                .max(samples(pcm.at.saturating_duration_since(self.start)));
            self.resampler = Resampler::default();
            self.rate = pcm.rate;
        }
        self.expected = Some(
            pcm.at + Duration::from_secs_f64((pcm.data.len() / 2) as f64 / f64::from(pcm.rate)),
        );
        self.resampler
            .append(&pcm.data, pcm.rate, &mut self.pending);
        while self.pending.len() >= FRAME * 2 {
            self.finish_frame();
        }
    }

    fn finish_frame(&mut self) {
        let data = self.pending.drain(..FRAME * 2).collect();
        self.ready.push_back((self.pts, data));
        self.pts += FRAME as u64;
    }

    fn take(&mut self) -> Option<(u64, Vec<f32>)> {
        self.ready.pop_front()
    }
}

/// Linear interpolation, keeping the phase and boundary sample across device packets.
#[derive(Default)]
struct Resampler {
    previous: Option<[f32; 2]>,
    phase: u32,
}

impl Resampler {
    fn append(&mut self, input: &[f32], rate: u32, out: &mut Vec<f32>) {
        if rate == RATE {
            out.extend_from_slice(input);
            return;
        }
        for &[left, right] in input.as_chunks::<2>().0 {
            if let Some([l, r]) = self.previous.replace([left, right]) {
                while self.phase < RATE {
                    let f = self.phase as f32 / RATE as f32;
                    out.extend_from_slice(&[l + (left - l) * f, r + (right - r) * f]);
                    self.phase += rate;
                }
                self.phase -= RATE;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampling_keeps_stereo_and_phase_across_packets() {
        let input = [0.0, 2.0, 2.0, 4.0, 4.0, 6.0];
        let mut result = Vec::new();
        let mut resampler = Resampler::default();
        resampler.append(&input[..4], 24_000, &mut result);
        resampler.append(&input[4..], 24_000, &mut result);
        assert_eq!(result, [0.0, 2.0, 1.0, 3.0, 2.0, 4.0, 3.0, 5.0]);
        result.clear();
        Resampler::default().append(&input, 96_000, &mut result);
        assert_eq!(result, [0.0, 2.0]);
        result.clear();
        Resampler::default().append(&input, RATE, &mut result);
        assert_eq!(result, input);
        let mut resampler = Resampler::default();
        result.clear();
        for _ in 0..100 {
            resampler.append(&[0.0; 882], 44_100, &mut result);
        }
        assert_eq!(result.len(), RATE as usize * 2 - 2);
    }

    #[test]
    fn a_gap_preserves_a_ten_millisecond_sound() {
        let start = Instant::now();
        let mut frames = Frames::new(start);
        frames.push(Pcm {
            data: vec![1.0; FRAME],
            rate: RATE,
            at: start,
        });
        assert!(frames.take().is_none());

        let next = vec![0.5; FRAME * 2];
        frames.push(Pcm {
            data: next.clone(),
            rate: RATE,
            at: start + Duration::from_millis(100),
        });

        let (pts, first) = frames.take().unwrap();
        assert_eq!(pts, 0);
        assert_eq!(first.len(), FRAME * 2);
        assert_eq!(&first[..FRAME], &[1.0; FRAME]);
        assert_eq!(&first[FRAME..], &[0.0; FRAME]);
        assert_eq!(frames.take(), Some((4_800, next)));
        assert!(frames.take().is_none());
    }

    #[test]
    fn frame_pts_advance_over_silence_and_unavailable_input() {
        let start = Instant::now();
        let mut frames = Frames::new(start);
        for (ms, sample) in [(0, 1.0), (20, 0.0), (1_000, 1.0)] {
            frames.push(Pcm {
                data: vec![sample; FRAME * 2],
                rate: RATE,
                at: start + Duration::from_millis(ms),
            });
            let (pts, _) = frames.take().unwrap();
            assert_eq!(pts, ms * 48);
        }
    }
}
