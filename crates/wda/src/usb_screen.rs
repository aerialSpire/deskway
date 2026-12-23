//! The screen of a USB-connected iPhone or iPad as live video on macOS, the way QuickTime
//! Player shows it: CoreMediaIO is told to offer screen capture devices
//! (`kCMIOHardwarePropertyAllowScreenCaptureDevices`), the device then appears as an external
//! AVFoundation capture device, and an `AVCaptureVideoDataOutput` delivers its frames as NV12
//! pixel buffers at the device's own rate, much faster than WebDriverAgent's screenshots.
//! Public, stable interfaces only (macOS 14 for `AVCaptureDeviceTypeExternal`).
//!
//! macOS counts this as using a camera. It ends a program that asks for one without saying why
//! (`NSCameraUsageDescription` in its Info.plist), so this is offered only to a program that says
//! so or that the person already allowed; everyone else uses WebDriverAgent's stream.

use std::ffi::c_void;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use dispatch2::{DispatchQueue, DispatchRetained};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread as _, DefinedClass as _};
use objc2_av_foundation::{
    AVCaptureConnection, AVCaptureDevice, AVCaptureDeviceDiscoverySession, AVCaptureDeviceInput, AVCaptureDevicePosition, AVCaptureDeviceTypeExternal, AVCaptureOutput, AVCaptureSession,
    AVAuthorizationStatus, AVCaptureVideoDataOutput, AVCaptureVideoDataOutputSampleBufferDelegate, AVMediaTypeVideo,
};
use objc2_core_foundation::CFRetained;
use objc2_core_media::CMSampleBuffer;
use objc2_core_media_io::{kCMIOHardwarePropertyAllowScreenCaptureDevices, kCMIOObjectPropertyElementMain, kCMIOObjectPropertyScopeGlobal, kCMIOObjectSystemObject, CMIOObjectPropertyAddress, CMIOObjectSetPropertyData};
use objc2_core_video::{kCVPixelBufferPixelFormatTypeKey, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, CVPixelBuffer, CVPixelBufferGetHeight, CVPixelBufferGetWidth};
use objc2_foundation::{NSArray, NSBundle, NSDictionary, NSNumber, NSObject, NSObjectProtocol, NSString};

use crate::error::{Error, Result};
use crate::frame::Latest;
// Capture devices name iOS devices by their UDID, without the dash of newer models.
use crate::same_udid;

/// A captured picture. The capture's pool owns the memory until the last reference goes.
pub struct PixelBuffer(CFRetained<CVPixelBuffer>);

// CoreVideo buffers are reference counted atomically and may move between threads; only one
// thread at a time reads the pixels of a buffer it holds.
unsafe impl Send for PixelBuffer {}

impl PixelBuffer {
    pub fn into_inner(self) -> CFRetained<CVPixelBuffer> {
        self.0
    }

    pub fn size(&self) -> (usize, usize) {
        (CVPixelBufferGetWidth(&self.0), CVPixelBufferGetHeight(&self.0))
    }
}

define_class!(
    // A name of its own: the host defines other capture delegates in the same process.
    #[unsafe(super = NSObject)]
    #[name = "DeskwayWdaUsbScreenOutput"]
    #[ivars = Arc<Latest<PixelBuffer>>]
    struct Output;

    unsafe impl NSObjectProtocol for Output {}

    unsafe impl AVCaptureVideoDataOutputSampleBufferDelegate for Output {
        #[unsafe(method(captureOutput:didOutputSampleBuffer:fromConnection:))]
        fn did_output(&self, _output: &AVCaptureOutput, sample: &CMSampleBuffer, _connection: &AVCaptureConnection) {
            if let Some(image) = unsafe { sample.image_buffer() } {
                self.ivars().put(PixelBuffer(image));
            }
        }
    }
);

impl Output {
    fn new(latest: Arc<Latest<PixelBuffer>>) -> Retained<Self> {
        unsafe { msg_send![super(Self::alloc().set_ivars(latest)), init] }
    }
}

/// Whether macOS lets this process use a camera, or can be asked: opening the device asks.
fn check_camera_access() -> Result<()> {
    let video = unsafe { AVMediaTypeVideo }.ok_or_else(|| Error::Unsupported("no video media type".into()))?;
    let status = unsafe { AVCaptureDevice::authorizationStatusForMediaType(video) };
    let can_ask = || NSBundle::mainBundle().objectForInfoDictionaryKey(&NSString::from_str("NSCameraUsageDescription")).is_some();
    if status == AVAuthorizationStatus::Authorized || (status == AVAuthorizationStatus::NotDetermined && can_ask()) {
        return Ok(());
    }
    Err(Error::Unsupported("macOS does not let this program use a camera".into()))
}

/// Asks CoreMediaIO to offer iOS screens as capture devices; once per process.
fn allow_screen_capture_devices() -> Result<()> {
    static STATUS: OnceLock<i32> = OnceLock::new();
    let status = *STATUS.get_or_init(|| {
        let address = CMIOObjectPropertyAddress { mSelector: kCMIOHardwarePropertyAllowScreenCaptureDevices, mScope: kCMIOObjectPropertyScopeGlobal, mElement: kCMIOObjectPropertyElementMain };
        let allow: u32 = 1;
        unsafe { CMIOObjectSetPropertyData(kCMIOObjectSystemObject, &address, 0, std::ptr::null(), std::mem::size_of::<u32>() as u32, (&allow as *const u32).cast::<c_void>()) }
    });
    match status {
        0 => Ok(()),
        status => Err(Error::Unsupported(format!("CoreMediaIO refused screen capture devices (status {status})"))),
    }
}

/// The capture device of the iOS device `udid`, waiting up to `wait` for it to appear.
fn find_device(udid: &str, wait: Duration) -> Result<Retained<AVCaptureDevice>> {
    let types = NSArray::from_slice(&[unsafe { AVCaptureDeviceTypeExternal }]);
    let deadline = Instant::now() + wait;
    loop {
        let session = unsafe { AVCaptureDeviceDiscoverySession::discoverySessionWithDeviceTypes_mediaType_position(&types, None, AVCaptureDevicePosition::Unspecified) };
        let devices = unsafe { session.devices() };
        if let Some(device) = devices.iter().find(|d| same_udid(&unsafe { d.uniqueID() }.to_string(), udid)) {
            return Ok(device);
        }
        if Instant::now() >= deadline {
            return Err(Error::Unsupported("the device's screen is not offered as a capture device (connect it by USB, unlock it and trust this Mac)".into()));
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

pub struct UsbScreen {
    session: Retained<AVCaptureSession>,
    latest: Arc<Latest<PixelBuffer>>,
    // Kept alive while the session runs: the output holds its delegate weakly.
    _output: Retained<AVCaptureVideoDataOutput>,
    _delegate: Retained<Output>,
    _queue: DispatchRetained<DispatchQueue>,
}

// The session is started, polled and stopped from one owner at a time; AVFoundation allows
// that from any thread. Frames arrive on the capture queue through `Latest`.
unsafe impl Send for UsbScreen {}

impl UsbScreen {
    /// Starts capturing the screen of the USB device `udid`.
    pub fn open(udid: &str, wait: Duration) -> Result<Self> {
        check_camera_access()?;
        allow_screen_capture_devices()?;
        let device = find_device(udid, wait)?;
        let input = unsafe { AVCaptureDeviceInput::deviceInputWithDevice_error(&device) }.map_err(|e| Error::Unsupported(format!("cannot open the screen capture: {}", e.localizedDescription())))?;
        let session = unsafe { AVCaptureSession::new() };
        let output = unsafe { AVCaptureVideoDataOutput::new() };
        let latest = Arc::new(Latest::default());
        let delegate = Output::new(latest.clone());
        let queue = DispatchQueue::new("deskway.wda.usb-screen", None);
        unsafe {
            let key: &NSString = kCVPixelBufferPixelFormatTypeKey.as_ref();
            let nv12 = NSNumber::new_u32(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange);
            let value: &AnyObject = &nv12;
            output.setVideoSettings(Some(&NSDictionary::from_slices(&[key], &[value])));
            output.setAlwaysDiscardsLateVideoFrames(true);
            output.setSampleBufferDelegate_queue(Some(ProtocolObject::from_ref(&*delegate)), Some(&queue));
            session.beginConfiguration();
            let added = session.canAddInput(&input) && {
                session.addInput(&input);
                session.canAddOutput(&output)
            };
            if added {
                session.addOutput(&output);
            }
            session.commitConfiguration();
            if !added {
                return Err(Error::Unsupported("the screen capture cannot be connected".into()));
            }
            session.startRunning();
            if !session.isRunning() {
                return Err(Error::Unsupported("the screen capture did not start".into()));
            }
        }
        Ok(Self { session, latest, _output: output, _delegate: delegate, _queue: queue })
    }

    /// The newest frame not returned before, waiting up to `timeout`. A static screen may send
    /// no frames, so `None` is not a failure; a session that stopped (device unplugged) is.
    pub fn next_frame(&self, timeout: Duration) -> Result<Option<PixelBuffer>> {
        match self.latest.take(timeout)? {
            Some(frame) => Ok(Some(frame)),
            None if unsafe { self.session.isRunning() } => Ok(None),
            None => Err(Error::Transport("the USB screen capture stopped".into())),
        }
    }
}

impl Drop for UsbScreen {
    fn drop(&mut self) {
        unsafe { self.session.stopRunning() };
    }
}
