//! A client of scrcpy-server, pinned to one release: the device screen as H.264 Annex B access
//! units, input injected through the control socket, the clipboard and the names of the apps. The
//! protocol is internal to scrcpy and changes between versions, so everything here follows the
//! pinned version's `doc/develop.md` and sources exactly.

mod control;
mod release;
mod session;
mod tools;
mod video;

pub use control::{
    meta, ControlMessage, CopyKey, DeviceMessage, KeyAction, Keycode, Position, TouchAction, BUTTON_PRIMARY, CLIPBOARD_TEXT_MAX,
    INJECT_TEXT_MAX, POINTER_FINGER, POINTER_MOUSE,
};
pub use release::{SERVER, VERSION};
pub use session::{End, Event, Session};
pub use tools::{apps, clipboard, set_clipboard, App};
pub use video::AccessUnit;

use crate::quote::{command, quote};

/// What a session does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Options {
    /// Capture the screen. Without it the session is for the clipboard only, and leaves a screen
    /// that is off as it is.
    pub video: bool,
    /// The longer side in pixels, at most (0: the screen's size).
    pub max_size: u16,
    pub video_bit_rate: u32,
    /// Frames a second, at most (0: as many as the screen changes).
    pub max_fps: u32,
    /// Whether the device sends its clipboard on every change, besides when asked.
    pub clipboard_autosync: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { video: true, max_size: 1920, video_bit_rate: 8_000_000, max_fps: 30, clipboard_autosync: false }
    }
}

/// The abstract socket the server listens on for `scid`.
fn socket_name(scid: u32) -> String {
    format!("scrcpy_{scid:08x}")
}

/// The command that starts the server: H.264 video and control, no audio, the device listening
/// (`tunnel_forward`) so the host connects through the transport without a local port, a dummy
/// byte to show the connection reached the server, no device name, and frame headers.
fn server_command(remote: &str, scid: u32, options: &Options) -> String {
    let mut words = vec![
        VERSION.into(),
        format!("scid={scid:08x}"),
        "log_level=info".into(),
        "video_codec=h264".into(),
        "audio=false".into(),
        "control=true".into(),
        "tunnel_forward=true".into(),
        "send_device_meta=false".into(),
        "send_dummy_byte=true".into(),
        "send_stream_meta=true".into(),
        "send_frame_meta=true".into(),
        format!("clipboard_autosync={}", options.clipboard_autosync),
    ];
    if !options.video {
        words.extend(["video=false".into(), "power_on=false".into()]);
        return start_line(remote, &words);
    }
    words.push(format!("video_bit_rate={}", options.video_bit_rate));
    if options.max_size > 0 {
        words.push(format!("max_size={}", options.max_size));
    }
    if options.max_fps > 0 {
        words.push(format!("max_fps={}", options.max_fps));
    }
    start_line(remote, &words)
}

/// The command that runs the server pushed to `remote` with `args`.
fn start_line(remote: &str, args: &[String]) -> String {
    // The assignment is the one word that must stay unquoted.
    format!("CLASSPATH={} app_process / com.genymobile.scrcpy.Server {}", quote(remote), command(args))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_command_matches_the_pinned_version() {
        assert_eq!(
            server_command("/data/local/tmp/s.jar", 0x2a, &Options::default()),
            "CLASSPATH=/data/local/tmp/s.jar app_process / com.genymobile.scrcpy.Server 5.2 'scid=0000002a' \
             'log_level=info' 'video_codec=h264' 'audio=false' 'control=true' 'tunnel_forward=true' 'send_device_meta=false' \
             'send_dummy_byte=true' 'send_stream_meta=true' 'send_frame_meta=true' \
             'clipboard_autosync=false' 'video_bit_rate=8000000' 'max_size=1920' 'max_fps=30'"
        );
        let unlimited = Options { max_size: 0, max_fps: 0, clipboard_autosync: true, video_bit_rate: 2_000_000, video: true };
        let line = server_command("/s.jar", 0x7fff_ffff, &unlimited);
        assert!(line.contains("'scid=7fffffff'") && line.ends_with("'clipboard_autosync=true' 'video_bit_rate=2000000'"), "{line}");
        let line = server_command("/s.jar", 1, &Options { video: false, ..Options::default() });
        assert!(line.ends_with("'clipboard_autosync=false' 'video=false' 'power_on=false'"), "{line}");
        assert_eq!(socket_name(0x2a), "scrcpy_0000002a");
    }
}
