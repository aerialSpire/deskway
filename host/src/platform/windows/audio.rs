//! WASAPI loopback lives in the same console session as Local.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc::Sender, Arc};
use std::time::{Duration, Instant};

use anyhow::{bail, ensure, Result};
use windows::core::{implement, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, PROPERTYKEY};
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::KernelStreaming::{KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE};
use windows::Win32::Media::Multimedia::{KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
    COINIT_MULTITHREADED,
};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

use crate::audio::{self, Capturer, Command, Pcm};
use crate::platform::PlatformEvent;
use crate::video;

pub(in crate::platform) fn spawn_audio(
    events: Sender<PlatformEvent>,
    _: &Sender<video::Command>,
) -> Sender<Command> {
    audio::spawn::<Loopback>((), events)
}

/// The default render endpoint may disappear or move while the stream is open. The callback
/// only marks it changed: the capture thread owns every WASAPI call.
#[implement(IMMNotificationClient)]
struct Notification(Arc<AtomicBool>);

#[allow(non_snake_case)]
impl IMMNotificationClient_Impl for Notification_Impl {
    fn OnDefaultDeviceChanged(
        &self,
        flow: EDataFlow,
        role: ERole,
        _: &PCWSTR,
    ) -> windows::core::Result<()> {
        if flow == eRender && role == eConsole {
            self.0.store(true, Ordering::Release);
        }
        Ok(())
    }

    fn OnDeviceStateChanged(&self, _: &PCWSTR, _: DEVICE_STATE) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnDeviceAdded(&self, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnDeviceRemoved(&self, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnPropertyValueChanged(&self, _: &PCWSTR, _: &PROPERTYKEY) -> windows::core::Result<()> {
        Ok(())
    }
}

struct Com;

impl Drop for Com {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

struct Ready(HANDLE);

impl Drop for Ready {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

struct DefaultDevice {
    devices: IMMDeviceEnumerator,
    notification: IMMNotificationClient,
    changed: Arc<AtomicBool>,
}

impl DefaultDevice {
    fn watch() -> Result<Self> {
        unsafe {
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let changed = Arc::new(AtomicBool::new(false));
            let notification: IMMNotificationClient = Notification(changed.clone()).into();
            devices.RegisterEndpointNotificationCallback(&notification)?;
            Ok(Self {
                devices,
                notification,
                changed,
            })
        }
    }
}

impl Drop for DefaultDevice {
    fn drop(&mut self) {
        let _ = unsafe {
            self.devices
                .UnregisterEndpointNotificationCallback(&self.notification)
        };
    }
}

struct Loopback {
    capture: IAudioCaptureClient,
    client: IAudioClient,
    ready: Ready,
    device: DefaultDevice,
    format: Format,
    qpc_hz: u64,
    _com: Com,
}

impl Capturer for Loopback {
    type Context = ();

    fn open(_: &()) -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let com = Com;
            let device = DefaultDevice::watch()?;
            let endpoint = device.devices.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let client: IAudioClient = endpoint.Activate(CLSCTX_ALL, None)?;
            let mix = client.GetMixFormat()?;
            let result = Format::read(mix).and_then(|format| {
                client.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                    0,
                    0,
                    mix,
                    None,
                )?;
                Ok(format)
            });
            CoTaskMemFree(Some(mix.cast()));
            let format = result?;
            let ready = Ready(CreateEventW(None, false, false, None)?);
            client.SetEventHandle(ready.0)?;
            let capture = client.GetService()?;
            let mut qpc_hz = 0;
            QueryPerformanceFrequency(&mut qpc_hz)?;
            client.Start()?;
            Ok(Self {
                capture,
                client,
                ready,
                device,
                format,
                qpc_hz: qpc_hz as u64,
                _com: com,
            })
        }
    }

    fn read(&mut self, timeout: Duration) -> Result<Option<Pcm>> {
        if self.device.changed.load(Ordering::Acquire) {
            bail!("default render endpoint changed");
        }
        unsafe {
            if self.capture.GetNextPacketSize()? == 0 {
                WaitForSingleObject(self.ready.0, timeout.as_millis() as u32);
                return Ok(None);
            }
            let mut buffer = std::ptr::null_mut();
            let (mut frames, mut flags, mut qpc) = (0, 0, 0);
            self.capture
                .GetBuffer(&mut buffer, &mut frames, &mut flags, None, Some(&mut qpc))?;
            if frames == 0 {
                return Ok(None);
            }
            let data = if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                vec![0.0; frames as usize * 2]
            } else {
                let bytes = std::slice::from_raw_parts(buffer, frames as usize * self.format.align);
                self.format.stereo(bytes)
            };
            self.capture.ReleaseBuffer(frames)?;

            // WASAPI reports the first frame's QPC in 100 ns units. Map it to the
            // monotonic clock used by the capture pipeline, even when draining a backlog.
            let now = Instant::now();
            let mut counter = 0;
            let delay = if flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 == 0
                && QueryPerformanceCounter(&mut counter).is_ok()
            {
                let current = (counter as u128 * 10_000_000 / u128::from(self.qpc_hz)) as u64;
                Duration::from_nanos(current.saturating_sub(qpc) * 100)
            } else {
                Duration::from_secs_f64(f64::from(frames) / f64::from(self.format.rate))
            };
            Ok(Some(Pcm {
                data,
                rate: self.format.rate,
                at: now - delay,
            }))
        }
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        let _ = unsafe { self.client.Stop() };
    }
}

struct Format {
    rate: u32,
    width: usize,
    align: usize,
    float: bool,
    mix: Vec<[f32; 2]>,
}

impl Format {
    // GetMixFormat returns WAVEFORMATEX or its extended form, both packed.
    unsafe fn read(format: *const WAVEFORMATEX) -> Result<Self> {
        let f = unsafe { *format };
        let tag = u32::from(f.wFormatTag);
        let (float, mask) = match tag {
            WAVE_FORMAT_EXTENSIBLE => {
                let ext = unsafe { *format.cast::<WAVEFORMATEXTENSIBLE>() };
                let subtype = ext.SubFormat;
                ensure!(
                    subtype == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT
                        || subtype == KSDATAFORMAT_SUBTYPE_PCM,
                    "unsupported render endpoint format"
                );
                (
                    subtype == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT,
                    ext.dwChannelMask,
                )
            }
            WAVE_FORMAT_IEEE_FLOAT => (true, 0),
            WAVE_FORMAT_PCM => (false, 0),
            _ => bail!("unsupported render endpoint format {tag}"),
        };
        let width = usize::from(f.wBitsPerSample / 8);
        let channels = usize::from(f.nChannels);
        let align = usize::from(f.nBlockAlign);
        ensure!(
            channels > 0
                && f.nSamplesPerSec > 0
                && align == width * channels
                && (if float {
                    width == 4
                } else {
                    matches!(width, 1..=4)
                }),
            "unsupported render endpoint PCM layout"
        );
        let mix = match channels {
            1 => vec![[1.0, 1.0]],
            2 => vec![[1.0, 0.0], [0.0, 1.0]],
            _ => {
                // WAVEFORMATEXTENSIBLE interleaves speakers in channel-mask order.
                // Fold the center and surround channels into stereo at -3 dB.
                let side = std::f32::consts::FRAC_1_SQRT_2;
                let mut speakers = (0..32).filter(|bit| mask & (1 << bit) != 0);
                (0..channels)
                    .map(|channel| match speakers.next() {
                        Some(0) => [1.0, 0.0],
                        Some(1) => [0.0, 1.0],
                        Some(3) => [0.0, 0.0], // LFE
                        Some(4 | 6 | 9 | 12 | 15) => [side, 0.0],
                        Some(5 | 7 | 10 | 14 | 17) => [0.0, side],
                        None if channel == 0 => [1.0, 0.0],
                        None if channel == 1 => [0.0, 1.0],
                        _ => [side, side],
                    })
                    .collect()
            }
        };
        Ok(Self {
            rate: f.nSamplesPerSec,
            width,
            align,
            float,
            mix,
        })
    }

    fn stereo(&self, bytes: &[u8]) -> Vec<f32> {
        let mut result = Vec::with_capacity(bytes.len() / self.align * 2);
        for frame in bytes.chunks_exact(self.align) {
            let mut stereo = [0.0, 0.0];
            for (sample, &[l, r]) in frame.chunks_exact(self.width).zip(&self.mix) {
                let v = if self.float {
                    f32::from_le_bytes(sample.try_into().unwrap())
                } else if let [byte] = sample {
                    (f32::from(*byte) - 128.0) / 128.0
                } else {
                    // PCM is signed and its valid bits are most significant in the container.
                    let mut word = [0; 4];
                    word[4 - self.width..].copy_from_slice(sample);
                    i32::from_le_bytes(word) as f32 / 2_147_483_648.0
                };
                stereo[0] += v * l;
                stereo[1] += v * r;
            }
            result.extend(stereo.map(|v| v.clamp(-1.0, 1.0)));
        }
        result
    }
}
