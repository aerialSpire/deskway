//! ScreenCaptureKit delivers system PCM through the running screen stream.

use std::mem::{size_of, MaybeUninit};
use std::ptr::{null_mut, NonNull};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use anyhow::{bail, Result};
use objc2_core_audio_types::{
    kAudioFormatFlagIsFloat, kAudioFormatLinearPCM, AudioBuffer, AudioBufferList,
};
use objc2_core_foundation::CFRetained;
use objc2_core_media::{
    kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
    CMAudioFormatDescriptionGetStreamBasicDescription, CMClock, CMSampleBuffer,
};

use crate::audio::{self, Capturer, Command, Pcm};
use crate::platform::PlatformEvent;
use crate::video;

pub(in crate::platform) fn spawn_audio(
    events: Sender<PlatformEvent>,
    video: &Sender<video::Command>,
) -> Sender<Command> {
    audio::spawn::<Loopback>(video.clone(), events)
}

struct Loopback {
    video: Sender<video::Command>,
    pcm: Receiver<Pcm>,
}

impl Capturer for Loopback {
    type Context = Sender<video::Command>;

    fn open(video: &Self::Context) -> Result<Self> {
        let (output, pcm) = mpsc::sync_channel(4);
        video
            .send(video::Command::Audio(Some(output)))
            .map_err(|_| anyhow::anyhow!("screen capture stopped"))?;
        Ok(Self {
            video: video.clone(),
            pcm,
        })
    }

    fn read(&mut self, timeout: Duration) -> Result<Option<Pcm>> {
        match self.pcm.recv_timeout(timeout) {
            Ok(pcm) => Ok(Some(pcm)),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(RecvTimeoutError::Disconnected) => bail!("screen capture stopped"),
        }
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        let _ = self.video.send(video::Command::Audio(None));
    }
}

#[repr(C)]
struct StereoBuffers {
    count: u32,
    buffers: [AudioBuffer; 2],
}

/// The stream is configured for stereo float PCM. Core Media can return either two planes or
/// a single interleaved buffer. Copy it while the retained block still owns its data.
pub(super) fn pcm(sample: &CMSampleBuffer) -> Option<Pcm> {
    unsafe {
        let format = sample.format_description()?;
        let desc = CMAudioFormatDescriptionGetStreamBasicDescription(&format).as_ref()?;
        if desc.mFormatID != kAudioFormatLinearPCM
            || desc.mFormatFlags & kAudioFormatFlagIsFloat == 0
            || desc.mBitsPerChannel != 32
            || desc.mChannelsPerFrame != 2
        {
            return None;
        }
        let frames = usize::try_from(sample.num_samples()).ok()?;
        let rate = desc.mSampleRate as u32;
        let mut buf = MaybeUninit::<StereoBuffers>::uninit();
        let mut block = null_mut();
        let status = sample.audio_buffer_list_with_retained_block_buffer(
            null_mut(),
            buf.as_mut_ptr().cast::<AudioBufferList>(),
            size_of::<StereoBuffers>(),
            None,
            None,
            kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
            &mut block,
        );
        let _block = NonNull::new(block).map(|block| CFRetained::from_raw(block));
        if status != 0 || frames == 0 {
            return None;
        }
        let buf = buf.as_ptr();
        // Core Media initializes only the reported number of buffers.
        let count = (*buf).count;
        let buffers = std::ptr::addr_of!((*buf).buffers).cast::<AudioBuffer>();
        let samples = |i: usize, len: usize| {
            let b = &*buffers.add(i);
            (!b.mData.is_null() && b.mDataByteSize as usize >= len * size_of::<f32>())
                .then(|| std::slice::from_raw_parts(b.mData.cast::<f32>(), len))
        };
        let data = match count {
            1 => samples(0, frames * 2)?.to_vec(),
            2 => samples(0, frames)?
                .iter()
                .zip(samples(1, frames)?)
                .flat_map(|(&l, &r)| [l, r])
                .collect(),
            _ => return None,
        };

        let now = Instant::now();
        let elapsed = CMClock::host_time_clock().time().seconds()
            - sample.presentation_time_stamp().seconds();
        let delay = Duration::try_from_secs_f64(elapsed).unwrap_or_default();
        Some(Pcm {
            data,
            rate,
            at: now.checked_sub(delay).unwrap_or(now),
        })
    }
}
