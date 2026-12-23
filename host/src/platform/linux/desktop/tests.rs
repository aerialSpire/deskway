//! The desktop against real programs. Needs the packages `scripts/install-linux-desktop.sh`
//! installs, plus xterm and ffprobe, and a writable `/tmp/.X11-unix`; never run on a machine's
//! own desktop session's display (the desktop picks a free display of its own anyway):
//!
//! ```sh
//! cargo test -p deskway-host platform::linux::desktop::tests -- --ignored --test-threads=1
//! ```

use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

use x11rb::protocol::xproto::{AtomEnum, ConnectionExt as _, Window};

use super::capture::Capture;
use super::clipboard::Clipboard;
use super::input::XTest;
use super::supervise::{Config, DisplayWatch, Status, VirtualDesktop};
use super::x11::{Display, Endpoint};
use crate::input::{keys, AppliedInput, Backend};
use crate::platform::linux::encoder::Encoder;
use crate::platform::{Bytes, Constraints, PlatformEvent};
use crate::video::{self, Capturer};

fn until<T>(what: &str, timeout: Duration, mut f: impl FnMut() -> Option<T>) -> T {
    let end = Instant::now() + timeout;
    loop {
        if let Some(v) = f() {
            return v;
        }
        assert!(Instant::now() < end, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn running(vd: &VirtualDesktop) -> (u32, (u32, u32)) {
    until("the desktop to run", Duration::from_secs(20), || match vd.status() {
        Status::Running { display, size } => Some((display, size)),
        Status::NeedsSetup { missing, codec } => panic!("install first: {missing:?} {codec:?}"),
        _ => None,
    })
}

struct Desk {
    dir: PathBuf,
    vd: VirtualDesktop,
}

impl Desk {
    fn new(name: &str) -> Desk {
        let dir = std::env::temp_dir().join(format!("deskway-vd-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Desk { vd: VirtualDesktop::new(dir.clone(), Config::default()), dir }
    }

    fn connect(&self) -> Display {
        Display::current().expect("a connection to the running desktop")
    }

    /// A program on the desktop, in the environment the dock starts programs with.
    fn run(&self, display: u32, program: &str, args: &[&str]) -> Child {
        let input_method = self.vd.diagnose().input_method;
        let (vars, unset) = super::shell::environment(display, &self.dir.join("Xauthority"), &self.dir.join("bus"), input_method);
        let mut c = Command::new(program);
        c.args(args).envs(vars).env("LANG", "C.UTF-8").env("LC_ALL", "C.UTF-8");
        for k in unset {
            c.env_remove(k);
        }
        c.spawn().unwrap_or_else(|e| panic!("{program}: {e}"))
    }
}

impl Drop for Desk {
    fn drop(&mut self) {
        self.vd.stop();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn root_windows(d: &Display, property: &str) -> Vec<Window> {
    let atom = d.atom(property).unwrap();
    d.conn.get_property(false, d.root, atom, AtomEnum::WINDOW, 0, 1024).unwrap().reply().unwrap().value32().map(Iterator::collect).unwrap_or_default()
}

fn title(d: &Display, w: Window) -> String {
    let reply = d.conn.get_property(false, w, AtomEnum::WM_NAME, AtomEnum::ANY, 0, 256).unwrap().reply();
    reply.map(|r| String::from_utf8_lossy(&r.value).into_owned()).unwrap_or_default()
}

/// The managed window titled `name`, once Openbox lists it.
fn window(d: &Display, name: &str) -> Window {
    until(name, Duration::from_secs(10), || root_windows(d, "_NET_CLIENT_LIST").into_iter().find(|&w| title(d, w) == name))
}

/// The pid of the desktop's program `name` (its command line names the desktop's folder).
fn pid_of(name: &str, dir: &Path) -> Option<i32> {
    let dir = dir.to_str()?;
    std::fs::read_dir("/proc").ok()?.flatten().find_map(|e| {
        let pid: i32 = e.file_name().to_str()?.parse().ok()?;
        let cmd = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
        let args: Vec<String> = cmd.split(|&b| b == 0).map(|a| String::from_utf8_lossy(a).into_owned()).collect();
        (args.first().is_some_and(|a| a.ends_with(name)) && args.iter().any(|a| a.contains(dir))).then_some(pid)
    })
}

/// Collects what the capture loop sends: frames and encoder sizes.
fn frames(events: &Receiver<PlatformEvent>, for_: Duration) -> (Vec<Vec<u8>>, Vec<(u32, u32)>) {
    let (mut aus, mut sizes) = (Vec::new(), Vec::new());
    let end = Instant::now() + for_;
    while let Ok(e) = events.recv_timeout(end.saturating_duration_since(Instant::now())) {
        if let PlatformEvent::CaptureUpdate { event, .. } = e {
            match *event {
                PlatformEvent::Frame(Bytes(au)) => aus.push(au),
                PlatformEvent::EncodedSize { w, h, .. } => sizes.push((w, h)),
                _ => {}
            }
        }
    }
    (aus, sizes)
}

fn nal_types(au: &[u8]) -> Vec<u8> {
    au.windows(4).filter(|w| w[..3] == [0, 0, 1]).map(|w| w[3] & 0x1f).collect()
}

/// ffprobe's codec, size and decoded frame count of an Annex B file.
fn probe(path: &Path) -> String {
    let out = Command::new("ffprobe")
        .args(["-v", "error", "-f", "h264", "-count_frames", "-show_entries", "stream=codec_name,profile,width,height,nb_read_frames", "-of", "csv=p=0"])
        .arg(path)
        .output()
        .expect("ffprobe");
    assert!(out.status.success(), "ffprobe: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

#[test]
#[ignore]
fn the_desktop_runs_programs_streams_takes_input_and_survives_its_own_crashes() {
    let desk = Desk::new("main");
    desk.vd.start();
    let (display, size) = running(&desk.vd);
    assert_eq!(size, (1920, 1080));
    assert!(Endpoint { display, cookie: [0; 16] }.socket().exists(), "listens on its Unix socket");
    let d = desk.connect();
    assert_eq!(d.size().unwrap(), (1920, 1080), "RandR set the default size");

    // A program that keeps changing the screen, and one that writes what is typed to a file.
    let typed = desk.dir.join("typed.txt");
    let mut clock = desk.run(display, "xterm", &["-T", "clock", "-geometry", "60x10+40+40", "-e", "sh", "-c", "while :; do date +%T.%N; sleep 0.05; done"]);
    let mut typing = desk.run(display, "xterm", &["-u8", "-T", "typing", "-geometry", "60x10+700+300", "-e", "sh", "-c", &format!("cat > {}", typed.display())]);
    let (clock_w, typing_w) = (window(&d, "clock"), window(&d, "typing"));

    // Three seconds of H.264, the first access unit an IDR with its parameter sets.
    let (tx, events) = channel();
    let video = video::spawn::<Capture, Encoder>(tx, AppliedInput::default());
    // As `platform::Local` passes the system's notice on: the desktop came, went or resized.
    let to_video = video.clone();
    let _watch = DisplayWatch::start(move || {
        let _ = to_video.send(video::Command::DisplaysChanged);
    });
    video.send(video::Command::Start { view: Constraints::default(), display: None, stamp: ("s".into(), 1), bitrate: 4_000_000, behind: false }).unwrap();
    let (aus, sizes) = frames(&events, Duration::from_secs(3));
    assert_eq!(sizes.first(), Some(&(1920, 1080)));
    // A debug build encodes 1080p slowly: a few frames a second are enough to show it streams.
    assert!(aus.len() >= 10, "a changing screen streams: {} frames", aus.len());
    assert!(nal_types(&aus[0]).starts_with(&[7, 8, 5]), "{:?}", nal_types(&aus[0]));
    assert_eq!(aus.iter().filter(|au| nal_types(au).contains(&5)).count(), 1, "keyframes only when asked");
    let file = desk.dir.join("stream.h264");
    std::fs::write(&file, aus.concat()).unwrap();
    let probed = probe(&file);
    println!("ffprobe: {probed}");
    assert!(probed.starts_with("h264,") && probed.contains(",1920,1080,"), "{probed}");
    let decoded: usize = probed.rsplit(',').next().unwrap().parse().unwrap();
    assert_eq!(decoded, aus.len(), "every access unit decodes");

    // A click raises and focuses the typing window; keys and text land in it.
    let mut input = XTest::new();
    let g = d.conn.get_geometry(typing_w).unwrap().reply().unwrap();
    let at = d.conn.translate_coordinates(typing_w, d.root, (g.width / 2) as i16, (g.height / 2) as i16).unwrap().reply().unwrap();
    input.mouse_move(f64::from(at.dst_x) / 1919.0, f64::from(at.dst_y) / 1079.0);
    input.mouse_button(0, true);
    input.mouse_button(0, false);
    until("the click to focus the typing window", Duration::from_secs(5), || (root_windows(&d, "_NET_ACTIVE_WINDOW") == [typing_w]).then_some(()));
    let key_a = keys::find("KeyA").unwrap();
    assert!(input.key(key_a, true, false) && input.key(key_a, false, false));
    input.text("bé 你好 ∑ Ω\n");
    let content = until("the typed text", Duration::from_secs(5), || std::fs::read_to_string(&typed).ok().filter(|t| t.ends_with('\n')));
    assert_eq!(content, "abé 你好 ∑ Ω\n");
    assert_eq!(input.layout_name(), "us");
    assert!(input.layout_id().is_some());

    // The clipboard, set by one owner and read through another connection.
    let (a_events, a_heard) = channel();
    let (a, b) = (Clipboard::start(a_events), Clipboard::start(channel().0));
    a.set_text("剪贴板 clipboard".into()).unwrap();
    assert_eq!(b.text().unwrap().as_deref(), Some("剪贴板 clipboard"));
    b.set_text("taken over".into()).unwrap();
    assert_eq!(a.text().unwrap().as_deref(), Some("taken over"), "the first owner let go");
    // Shared with a browser: a program's copy is announced, the browser's copy is asked for
    // when a program pastes it.
    use crate::clipboard::{Data, Format, Native};
    use wire::types::FormatKind;
    a.share(true);
    b.set_text("copied on the desktop".into()).unwrap();
    let heard = |what: &str| until(what, Duration::from_secs(5), || a_heard.try_recv().ok());
    assert!(matches!(heard("the copy"), PlatformEvent::ClipboardChanged { text: Some(t), .. } if t == "copied on the desktop"));
    a.announce(9, vec![Format::of(FormatKind::Text)]);
    assert_eq!(heard("the announcement"), PlatformEvent::ClipboardAnnounced { gen: 9, why: None });
    let paste = std::thread::spawn(move || b.text());
    // Every program that pastes is answered (fcitx5's clipboard reads each copy too).
    while !paste.is_finished() {
        let Ok(PlatformEvent::ClipboardRender { gen: 9, format: FormatKind::Text, id }) = a_heard.recv_timeout(Duration::from_millis(100)) else { continue };
        assert!(!a.provide(&id, 8, FormatKind::Text, Some(Data::Text("stale".into()))), "another generation");
        assert!(a.provide(&id, 9, FormatKind::Text, Some(Data::Text("从浏览器 from the browser".into()))));
    }
    let pasted = paste.join().unwrap().map_err(|e| format!("{e:#}"));
    assert_eq!(pasted, Ok(Some("从浏览器 from the browser".to_string())));
    assert_eq!(a.read(FormatKind::Image, None), Err(wire::types::ClipboardError::Unsupported));
    a.share(false);

    // A new size: the windows stay, the capture follows.
    desk.vd.set_resolution(1280, 800).unwrap();
    assert!(desk.vd.set_resolution(1281, 800).is_err(), "not a multiple of 8");
    assert_eq!(d.size().unwrap(), (1280, 800));
    assert_eq!(Capture::displays()[0].w, 1280);
    let (_, sizes) = frames(&events, Duration::from_secs(2));
    assert!(sizes.contains(&(1280, 800)), "the encoder follows: {sizes:?}");
    let listed = root_windows(&d, "_NET_CLIENT_LIST");
    assert!(listed.contains(&clock_w) && listed.contains(&typing_w), "windows survive the change");
    assert!(d.conn.get_geometry(typing_w).unwrap().reply().is_ok());

    // Following the desk holder's viewport, once it settles.
    desk.vd.set_adaptive(true);
    desk.vd.viewport(1600, 900);
    until("the screen to follow the viewport", Duration::from_secs(5), || (d.size().unwrap() == (1600, 896)).then_some(()));
    assert!(matches!(desk.vd.status(), Status::Running { size: (1600, 896), .. }));
    assert!(root_windows(&d, "_NET_CLIENT_LIST").contains(&typing_w));
    desk.vd.set_resolution(1280, 800).unwrap();
    desk.vd.viewport(1024, 768);
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!(d.size().unwrap(), (1280, 800), "a size set by hand ends following");

    // The dock crashing comes back by itself, the windows untouched.
    let tint2 = until("tint2", Duration::from_secs(5), || pid_of("tint2", &desk.dir));
    unsafe { libc::kill(tint2, libc::SIGKILL) };
    until("tint2 to start again", Duration::from_secs(10), || pid_of("tint2", &desk.dir).filter(|&p| p != tint2));
    assert!(root_windows(&d, "_NET_CLIENT_LIST").contains(&typing_w));

    // Xvfb crashing: the display goes, and the desktop starts again by itself.
    let xvfb = pid_of("Xvfb", &desk.dir).expect("Xvfb runs");
    unsafe { libc::kill(xvfb, libc::SIGKILL) };
    until("the desktop to notice", Duration::from_secs(5), || matches!(desk.vd.status(), Status::Restarting { .. }).then_some(()));
    let (again, size) = running(&desk.vd);
    assert_eq!(size, (1280, 800), "the size set is kept");
    println!("restarted on :{again}");
    let _ = (clock.kill(), typing.kill(), clock.wait(), typing.wait());

    // The capture opens on the new desktop.
    let (aus, _) = frames(&events, Duration::from_secs(3));
    assert!(!aus.is_empty() && nal_types(&aus.iter().find(|au| nal_types(au).contains(&5)).expect("an IDR on the new desktop")[..]).starts_with(&[7, 8, 5]));

    // Stop, then start by request.
    desk.vd.stop();
    until("the desktop to stop", Duration::from_secs(10), || (desk.vd.status() == Status::Stopped).then_some(()));
    assert!(Capture::displays().is_empty() && super::supervise::endpoint().is_none());
    assert!(pid_of("Xvfb", &desk.dir).is_none() && pid_of("openbox", &desk.dir).is_none(), "nothing of it is left");
    desk.vd.restart();
    running(&desk.vd);
    let diagnosis = desk.vd.diagnose();
    assert!(diagnosis.missing.is_empty() && diagnosis.codec, "the packages and Cisco's encoder are there");
    let state = super::control::read_state(&desk.dir).expect("the host records its state");
    assert!(matches!(state.status, Status::Running { .. }), "{state:?}");
    assert!(!diagnosis.log.is_empty(), "the programs' output is kept");
    if diagnosis.input_method {
        let config = format!("XDG_CONFIG_HOME={}", desk.dir.join("fcitx5").display());
        until("fcitx5 with the desktop's settings", Duration::from_secs(10), || {
            std::fs::read_dir("/proc").ok()?.flatten().find(|e| {
                let comm = std::fs::read_to_string(e.path().join("comm")).unwrap_or_default();
                let environ = std::fs::read(e.path().join("environ")).unwrap_or_default();
                comm.trim() == "fcitx5" && environ.split(|&b| b == 0).any(|v| v == config.as_bytes())
            })
        });
        assert!(desk.dir.join("fcitx5/fcitx5/profile").is_file());
    }
    println!("input method installed: {}", diagnosis.input_method);
    drop(video);
}

/// Needs fcitx5 with Pinyin (`fcitx5-chinese-addons`) on top of the above.
#[test]
#[ignore]
fn pinyin_types_chinese_into_a_program() {
    let desk = Desk::new("pinyin");
    desk.vd.start();
    let (display, _) = running(&desk.vd);
    assert!(desk.vd.diagnose().input_method, "install fcitx5 first");
    let d = desk.connect();
    let typed = desk.dir.join("typed.txt");
    // A GTK terminal: its input method module talks to fcitx5 over the session bus.
    let mut terminal = desk.run(display, "lxterminal", &["--title=typing", "-e", &format!("sh -c 'cat > {}'", typed.display())]);
    let w = window(&d, "typing");
    until("the window to take the focus", Duration::from_secs(5), || (root_windows(&d, "_NET_ACTIVE_WINDOW") == [w]).then_some(()));
    // fcitx5 needs a moment to attach to the new window.
    std::thread::sleep(Duration::from_secs(2));
    let mut input = XTest::new();
    let press = |input: &mut XTest, code: &str| {
        let key = keys::find(code).unwrap();
        input.key(key, true, false);
        input.key(key, false, false);
        std::thread::sleep(Duration::from_millis(30));
    };
    let ctrl = keys::find("ControlLeft").unwrap();
    input.key(ctrl, true, false);
    press(&mut input, "Space");
    input.key(ctrl, false, false);
    // Pinyin loads when first switched to.
    std::thread::sleep(Duration::from_millis(1500));
    for code in ["KeyN", "KeyI", "KeyH", "KeyA", "KeyO", "Space", "Enter"] {
        press(&mut input, code);
    }
    let content = until("the committed text", Duration::from_secs(5), || std::fs::read_to_string(&typed).ok().filter(|t| t.ends_with('\n')));
    assert_eq!(content, "你好\n");
    let _ = (terminal.kill(), terminal.wait());
}

/// Without Cisco's encoder the desktop does not start, and says why. The download goes to a
/// proxy on a closed loopback port, so it fails at once.
#[test]
#[ignore]
fn a_desktop_that_cannot_download_its_encoder_needs_setup() {
    let desk = Desk::new("no-codec");
    std::env::set_var("HTTPS_PROXY", "http://127.0.0.1:9");
    desk.vd.start();
    let status = until("the start to give up", Duration::from_secs(20), || match desk.vd.status() {
        s @ Status::NeedsSetup { .. } => Some(s),
        _ => None,
    });
    std::env::remove_var("HTTPS_PROXY");
    let Status::NeedsSetup { missing, codec: Some(why) } = status else { panic!("{status:?}") };
    assert!(missing.is_empty() && why.contains("ciscobinary.openh264.org"), "{why}");
    assert!(super::supervise::endpoint().is_none() && pid_of("Xvfb", &desk.dir).is_none(), "nothing started");
    assert!(!desk.vd.diagnose().codec);
}
