//! The desktop against real programs. `scripts/test-linux-desktop.sh` installs what they need,
//! builds the host whose Shell the desktop starts, and runs them; never on a machine's own
//! desktop session's display (the desktop picks a free display of its own anyway).

use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

use x11rb::connection::Connection;
use x11rb::protocol::xproto::{
    AtomEnum, ConnectionExt as _, CreateWindowAux, EventMask, GrabMode, GrabStatus, PropMode, SelectionNotifyEvent, Window, WindowClass, SELECTION_NOTIFY_EVENT,
};
use x11rb::protocol::Event;
use x11rb::wrapper::ConnectionExt as _;

use super::auth;
use super::capture::Capture;
use super::clipboard::Clipboard;
use super::control;
use super::input::XTest;
use super::processes;
use super::session::Paths;
use super::supervise::{self, Config, DisplayWatch, Status, VirtualDesktop};
use super::windows::{Managed, Rect, Windows, SHELL_CLASS};
use super::x11::{Display, Endpoint};
use crate::input::{keys, AppliedInput, Backend};
use crate::platform::linux::desk::DesktopWorkspace;
use crate::platform::linux::encoder::Encoder;
use crate::platform::{Bytes, Call, Constraints, PlatformEvent};
use crate::video::{self, Capturer};
use crate::workspace::{self, Code, DesktopOp, UiAction, WindowAction, Workspace as _};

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
    vd: Arc<VirtualDesktop>,
    /// The Wayland display of a person's desktop, as the host would inherit it. Nothing the
    /// virtual desktop starts may look for it; nor can a test reach a real one.
    persons: UnixListener,
}

impl Desk {
    fn new(name: &str) -> Desk {
        let dir = std::env::temp_dir().join(format!("deskway-vd-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // The programs start with no settings and no work left from before, and leave none.
        let home = dir.join("home");
        std::fs::create_dir_all(&home).unwrap();
        std::env::set_var("HOME", home);
        let session = dir.join("person");
        std::fs::create_dir_all(&session).unwrap();
        let persons = UnixListener::bind(session.join("wayland-0")).unwrap();
        persons.set_nonblocking(true).unwrap();
        std::env::set_var("XDG_RUNTIME_DIR", session);
        std::env::set_var("WAYLAND_DISPLAY", "wayland-0");
        std::env::remove_var("DISPLAY");
        Desk { vd: Arc::new(VirtualDesktop::new(dir.clone(), Config::default())), dir, persons }
    }

    fn diagnose(&self) -> control::Diagnosis {
        control::diagnose(&self.dir, Some(self.vd.status()))
    }

    fn connect(&self) -> Display {
        Display::current().expect("a connection to the running desktop")
    }

    /// A program on the desktop, in the environment its own programs have.
    fn run(&self, program: &str, args: &[&str]) -> Child {
        supervise::env().expect("the desktop runs").command(program).args(args).spawn().unwrap_or_else(|e| panic!("{program}: {e}"))
    }

    /// The desktop's AI tools, as the host serves them.
    fn tools(&self) -> DesktopWorkspace {
        DesktopWorkspace { user: Arc::new(workspace::Local::default()), desktop: self.vd.clone() }
    }
}

impl Drop for Desk {
    fn drop(&mut self) {
        let failed = std::thread::panicking();
        if failed {
            println!("the desktop's log:\n{}", self.diagnose().log);
        }
        self.vd.stop();
        // The runtime folder goes with the session; what is mounted in it must not go with ours.
        let gone = (0..200).any(|_| !self.dir.join("runtime").exists() || { std::thread::sleep(Duration::from_millis(100)); false });
        if gone {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
        if !failed {
            assert!(gone, "the session's runtime folder is left");
            assert_eq!(self.persons.accept().map(drop).map_err(|e| e.kind()), Err(std::io::ErrorKind::WouldBlock), "a program looked for the person's desktop");
        }
    }
}

fn root_windows(d: &Display, property: &str) -> Vec<Window> {
    let atom = d.atom(property).unwrap();
    d.conn.get_property(false, d.root, atom, AtomEnum::WINDOW, 0, 1024).unwrap().reply().unwrap().value32().map(Iterator::collect).unwrap_or_default()
}

fn managed(d: &Display) -> Vec<Managed> {
    Windows::new(d).unwrap().list().unwrap()
}

/// The managed window titled `name`, once Openbox lists it.
fn window(d: &Display, name: &str) -> Window {
    until(name, Duration::from_secs(10), || managed(d).into_iter().find(|w| w.title == name)).id
}

/// The pid of the desktop's program `name` (its arguments or its environment name the desktop's
/// folder).
fn pid_of(name: &str, dir: &Path) -> Option<i32> {
    let ours = dir.to_str()?.as_bytes();
    std::fs::read_dir("/proc").ok()?.flatten().find_map(|e| {
        let pid: i32 = e.file_name().to_str()?.parse().ok()?;
        let read = |file: &str| std::fs::read(e.path().join(file)).unwrap_or_default();
        let command = read("cmdline");
        let named = command.split(|&b| b == 0).next()?.ends_with(name.as_bytes());
        (named && [command, read("environ")].iter().any(|text| text.windows(ours.len()).any(|w| w == ours))).then_some(pid)
    })
}

fn press(input: &mut XTest, codes: &[&str]) {
    let keys: Vec<_> = codes.iter().map(|code| keys::find(code).unwrap()).collect();
    keys.iter().for_each(|&k| assert!(input.key(k, true, false)));
    keys.iter().rev().for_each(|&k| assert!(input.key(k, false, false)));
    std::thread::sleep(Duration::from_millis(30));
}

/// Clicks the middle of `at`, a place on the screen.
fn click(d: &Display, input: &mut XTest, at: Rect, button: u8) {
    let (w, h) = d.size().unwrap();
    input.mouse_move(f64::from(at.x + at.w / 2) / f64::from(w - 1), f64::from(at.y + at.h / 2) / f64::from(h - 1));
    input.mouse_button(button, true);
    input.mouse_button(button, false);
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
    // Another host of the same user: a display of its own, and this one stays reachable.
    let second = Paths::new(&desk.dir.join("second"));
    second.write().unwrap();
    auth::write(&second.xauthority, &[7; 16]).unwrap();
    let (other, other_display) = processes::start_xvfb(&second).unwrap();
    assert_ne!(other_display, display);
    assert_eq!(desk.connect().size().unwrap(), (1920, 1080));
    processes::end(other);

    // A program that keeps changing the screen, and one that writes what is typed to a file.
    let typed = desk.dir.join("typed.txt");
    let mut clock = desk.run("xterm", &["-T", "clock", "-geometry", "60x10+40+40", "-e", "sh", "-c", "while :; do date +%T.%N; sleep 0.05; done"]);
    let mut typing = desk.run("xterm", &["-u8", "-T", "typing", "-geometry", "60x10+700+300", "-e", "sh", "-c", &format!("cat > {}", typed.display())]);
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
    let at = managed(&d).into_iter().find(|w| w.id == typing_w).unwrap().client;
    click(&d, &mut input, at, 0);
    until("the click to focus the typing window", Duration::from_secs(5), || (root_windows(&d, "_NET_ACTIVE_WINDOW") == [typing_w]).then_some(()));
    press(&mut input, &["KeyA"]);
    input.text("bé 你好 ∑ Ω\n");
    let content = until("the typed text", Duration::from_secs(5), || std::fs::read_to_string(&typed).ok().filter(|t| t.ends_with('\n')));
    assert_eq!(content, "abé 你好 ∑ Ω\n");
    assert_eq!(input.layout_name(), "us");
    // Another layout is typed on as it is.
    let layout = |name: &str| assert!(desk.run("setxkbmap", &[name]).wait().unwrap().success());
    let us = input.layout_id();
    layout("de");
    until("the new layout", Duration::from_secs(5), || (input.layout_name() == "de" && input.layout_id() != us).then_some(()));
    input.text("yz{@}ß\n");
    until("the text typed on it", Duration::from_secs(5), || std::fs::read_to_string(&typed).ok().filter(|t| t.ends_with("\nyz{@}ß\n")));
    layout("us");

    // The clipboard, set by one owner and read through another connection.
    let (a_events, a_heard) = channel();
    let (a, b) = (Clipboard::start(a_events), Clipboard::start(channel().0));
    a.set_text("剪贴板 clipboard".into()).unwrap();
    assert_eq!(b.text().unwrap().as_deref(), Some("剪贴板 clipboard"));
    b.set_text("taken over".into()).unwrap();
    assert_eq!(a.text().unwrap().as_deref(), Some("taken over"), "the first owner let go");
    // Taken back before the news of losing it was read: it holds the new text all the same.
    a.set_text("ours".into()).unwrap();
    b.set_text("taken back".into()).unwrap();
    assert_eq!(a.text().unwrap().as_deref(), Some("taken back"));
    // Shared with a browser: a program's copy is announced, the browser's copy is asked for
    // when a program pastes it.
    use crate::clipboard::{Data, Format, Native};
    use wire::types::FormatKind;
    a.share(true);
    // Answered once it shares: the copy that follows is heard.
    a.text().unwrap();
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
    let sized = |w: u16, h: u16| until("the new size", Duration::from_secs(5), || (d.size().unwrap() == (w, h)).then_some(()));
    desk.vd.configure(Config { size: (1280, 800), adaptive: false });
    sized(1280, 800);
    desk.vd.configure(Config { size: (1281, 800), adaptive: false });
    assert_eq!(Capture::displays()[0].w, 1280);
    let (_, sizes) = frames(&events, Duration::from_secs(2));
    assert!(sizes.contains(&(1280, 800)), "the encoder follows: {sizes:?}");
    let listed = root_windows(&d, "_NET_CLIENT_LIST");
    assert!(listed.contains(&clock_w) && listed.contains(&typing_w), "windows survive the change");
    assert!(d.conn.get_geometry(typing_w).unwrap().reply().is_ok());

    // Following the desk holder's viewport, once it settles.
    assert_eq!(d.size().unwrap(), (1280, 800), "1281 is not a multiple of 8");
    let view = |session: &str, w, h| Call::VideoStart { session: session.into(), generation: 1, view: Constraints { w, h, ..Constraints::default() }, display: None, bitrate: 1, behind: false };
    desk.vd.configure(Config { size: (1280, 800), adaptive: true });
    desk.vd.follow(&view("watching", 800, 640), Some("holder"));
    desk.vd.follow(&view("holder", 1600, 900), Some("holder"));
    desk.vd.follow(&view("watching", 800, 640), Some("holder"));
    sized(1600, 896);
    until("the status to say so", Duration::from_secs(2), || matches!(desk.vd.status(), Status::Running { size: (1600, 896), .. }).then_some(()));
    assert!(root_windows(&d, "_NET_CLIENT_LIST").contains(&typing_w));
    desk.vd.configure(Config { size: (1280, 800), adaptive: false });
    desk.vd.follow(&view("holder", 1024, 768), Some("holder"));
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!(d.size().unwrap(), (1280, 800), "a size set by hand ends following");

    // Openbox and the Shell come back by themselves, the windows untouched.
    for name in ["openbox", processes::SHELL] {
        let pid = until(name, Duration::from_secs(5), || pid_of(name, &desk.dir));
        unsafe { libc::kill(pid, libc::SIGKILL) };
        until("it to start again", Duration::from_secs(10), || pid_of(name, &desk.dir).filter(|&p| p != pid));
        until("the windows to be listed", Duration::from_secs(5), || managed(&d).iter().any(|w| w.id == typing_w).then_some(()));
    }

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

    // Stopped, it stays so for whoever only looks; it starts when its screen is opened.
    desk.vd.stop();
    until("the desktop to stop", Duration::from_secs(10), || (desk.vd.status() == Status::Stopped).then_some(()));
    assert!(Capture::displays().is_empty() && supervise::endpoint().is_none());
    assert!(pid_of("Xvfb", &desk.dir).is_none() && pid_of("openbox", &desk.dir).is_none(), "nothing of it is left");
    desk.vd.follow(&Call::Thumbnails { on: true }, None);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(desk.vd.status(), Status::Stopped);
    desk.vd.follow(&Call::DeskClaim { session: "s".into() }, Some("s"));
    running(&desk.vd);
    let diagnosis = desk.diagnose();
    assert!(diagnosis.missing.is_empty() && diagnosis.codec, "the packages and Cisco's encoder are there");
    let state = control::read_state(&desk.dir).expect("the host records its state");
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

    // An X server that answers nothing does not keep the desktop from being stopped.
    let xvfb = pid_of("Xvfb", &desk.dir).expect("Xvfb runs");
    unsafe { libc::kill(xvfb, libc::SIGSTOP) };
    desk.vd.configure(Config { size: (1024, 768), adaptive: false });
    desk.vd.stop();
    until("the desktop to stop", Duration::from_secs(25), || (desk.vd.status() == Status::Stopped).then_some(()));
    assert!(pid_of("Xvfb", &desk.dir).is_none());
}

#[test]
#[ignore]
fn a_copy_handed_over_for_ever_is_given_up_and_holds_no_one_else_up() {
    let desk = Desk::new("slow-copy");
    desk.vd.start();
    running(&desk.vd);
    // A program that hands its copy over a character at a time and never ends it.
    let d = desk.connect();
    let (clipboard, incr, owner) = (d.atom("CLIPBOARD").unwrap(), d.atom("INCR").unwrap(), d.conn.generate_id().unwrap());
    d.conn.create_window(0, owner, d.root, 0, 0, 1, 1, 0, WindowClass::INPUT_ONLY, 0, &CreateWindowAux::new()).unwrap();
    d.conn.set_selection_owner(owner, clipboard, x11rb::CURRENT_TIME).unwrap().check().unwrap();
    let (stop, stopped) = channel::<()>();
    let program = std::thread::spawn(move || {
        let mut readers = Vec::new();
        while stopped.recv_timeout(Duration::from_millis(100)) == Err(RecvTimeoutError::Timeout) {
            readers.iter().for_each(|&(window, property)| drop(d.conn.change_property8(PropMode::REPLACE, window, property, AtomEnum::STRING, b"x").unwrap()));
            while let Some(e) = d.conn.poll_for_event().unwrap() {
                let Event::SelectionRequest(r) = e else { continue };
                d.conn.change_property32(PropMode::REPLACE, r.requestor, r.property, incr, &[0]).unwrap();
                let answer = SelectionNotifyEvent { response_type: SELECTION_NOTIFY_EVENT, sequence: 0, time: r.time, requestor: r.requestor, selection: r.selection, target: r.target, property: r.property };
                d.conn.send_event(false, r.requestor, EventMask::NO_EVENT, answer).unwrap();
                readers.push((r.requestor, r.property));
            }
            d.conn.flush().unwrap();
        }
    });
    let ours = Arc::new(Clipboard::start(channel().0));
    let started = Instant::now();
    let reading = std::thread::spawn({ let ours = ours.clone(); move || ours.text() });
    std::thread::sleep(Duration::from_millis(500));
    // The browser's answers come with the desk locked: they never wait for that read.
    use crate::clipboard::Native;
    assert!(!ours.provide("none", 1, wire::types::FormatKind::Text, None));
    assert!(!reading.is_finished() && started.elapsed() < Duration::from_secs(1));
    let given_up = reading.join().unwrap().unwrap_err();
    assert!(given_up.to_string().contains("did not hand its text over") && started.elapsed() < Duration::from_secs(8), "{given_up:#}");
    stop.send(()).unwrap();
    program.join().unwrap();
}

/// A tool's answer; panics with what an AI client would be told.
fn done(answer: workspace::Answer) -> serde_json::Value {
    answer.unwrap_or_else(|e| panic!("{e:?}"))
}

/// The first element, its own first, that `wanted` takes.
fn element(node: &serde_json::Value, wanted: &dyn Fn(&serde_json::Value) -> bool) -> Option<serde_json::Value> {
    if wanted(node) {
        return Some(node.clone());
    }
    node["children"].as_array()?.iter().find_map(|child| element(child, wanted))
}

#[test]
#[ignore]
fn ai_tools_work_with_the_desktops_windows_apps_and_controls() {
    let desk = Desk::new("tools");
    let tools = desk.tools();
    let refused = tools.desktop(DesktopOp::Windows).unwrap_err();
    assert!(refused.code == Code::Failed && refused.next.contains("app_open"), "{refused:?}");
    let apps = done(tools.desktop(DesktopOp::AppList));
    assert!(apps.as_array().unwrap().iter().any(|a| a["name"] == "LXTerminal"), "{apps}");
    assert_eq!(desk.vd.status(), Status::Stopped, "looking starts nothing");

    // Opening an app starts the desktop.
    tools.ready("app_open").unwrap();
    done(tools.desktop(DesktopOp::AppOpen { name: "mousepad".into(), args: vec![] }));
    let find = |app: &str| until(app, Duration::from_secs(15), || done(tools.desktop(DesktopOp::Windows)).as_array().unwrap().iter().find(|w| w["app"] == app && w["title"] != "").cloned());
    let id = find("mousepad")["id"].as_u64().unwrap();
    let act = |action, place: Option<[i32; 4]>| {
        let at = |i: usize| place.map(|p| p[i]);
        done(tools.desktop(DesktopOp::WindowAct { id, action, x: at(0), y: at(1), w: at(2), h: at(3) }));
        find("mousepad")
    };
    let moved = act(WindowAction::Move, Some([100, 60, 800, 600]));
    assert_eq!(["x", "y", "w", "h"].map(|k| moved[k].as_i64().unwrap()), [100, 60, 800, 600]);
    for (action, state, want) in [
        (WindowAction::Maximize, "maximized", true), (WindowAction::Restore, "maximized", false),
        (WindowAction::Minimize, "minimized", true), (WindowAction::Restore, "minimized", false), (WindowAction::Focus, "focused", true),
    ] {
        assert_eq!(act(action, None)[state], want, "{action:?}");
    }

    // A GTK editor's text, then a Qt one's: set and read back through what it is.
    let tree = |window: u64| done(tools.desktop(DesktopOp::UiTree { window, depth: 30, max_nodes: 1500 }))["root"].clone();
    let sets_text = |window: u64| {
        let edit = until("the text box", Duration::from_secs(10), || element(&tree(window), &|n| n["role"] == "edit" && n["h"].as_i64() > Some(100)));
        done(tools.desktop(DesktopOp::UiAct { window, element: edit["id"].as_str().unwrap().into(), action: UiAction::SetValue, value: Some("第一行\nsecond line".into()) }));
        let after = element(&tree(window), &|n| n["id"] == edit["id"]).unwrap();
        assert_eq!(after["value"], "第一行\nsecond line");
        edit
    };
    let edit = sets_text(id);
    let window = find("mousepad");
    let inside = |axis: &str, size: &str| edit[axis].as_i64() >= window[axis].as_i64() && edit[axis].as_i64().unwrap() + edit[size].as_i64().unwrap() <= window[axis].as_i64().unwrap() + window[size].as_i64().unwrap();
    assert!(inside("x", "w") && inside("y", "h"), "elements are placed on the screen: {edit} in {window}");
    let menu = element(&tree(id), &|n| n["role"] == "menu").expect("a menu");
    done(tools.desktop(DesktopOp::UiAct { window: id, element: menu["id"].as_str().unwrap().into(), action: UiAction::Invoke, value: None }));
    until("the menu to open", Duration::from_secs(5), || element(&tree(id), &|n| n["role"] == "menu_item" && n["h"].as_i64() > Some(0)));
    let mut input = XTest::new();
    press(&mut input, &["Escape"]);
    let missing = tools.desktop(DesktopOp::UiAct { window: id, element: "999999".into(), action: UiAction::Invoke, value: None }).unwrap_err();
    assert_eq!(missing.code, Code::NotFound, "{missing:?}");
    done(tools.desktop(DesktopOp::AppOpen { name: "featherpad".into(), args: vec![] }));
    let qt = find("featherpad")["id"].as_u64().unwrap();
    sets_text(qt);

    // A program with nothing to describe says to use its picture.
    let mut plain = desk.run("xterm", &["-T", "plain"]);
    let xterm = find("xterm")["id"].as_u64().unwrap();
    let silent = tools.desktop(DesktopOp::UiTree { window: xterm, depth: 5, max_nodes: 50 }).unwrap_err();
    assert!(silent.message.contains("take a screenshot"), "{silent:?}");

    // A copy too large for one property, which GTK hands over in parts.
    let large = "剪贴板 clipboard\n".repeat(60_000);
    done(tools.desktop(DesktopOp::UiAct { window: id, element: edit["id"].as_str().unwrap().into(), action: UiAction::SetValue, value: Some(large.clone()) }));
    done(tools.desktop(DesktopOp::UiAct { window: id, element: edit["id"].as_str().unwrap().into(), action: UiAction::Focus, value: None }));
    act(WindowAction::Focus, None);
    press(&mut input, &["ControlLeft", "KeyA"]);
    press(&mut input, &["ControlLeft", "KeyC"]);
    until("the large copy", Duration::from_secs(10), || (done(tools.desktop(DesktopOp::ClipboardGet))["text"] == large).then_some(()));
    done(tools.desktop(DesktopOp::ClipboardSet { text: "从工具 set".into() }));
    assert_eq!(done(tools.desktop(DesktopOp::ClipboardGet))["text"], "从工具 set");
    let quit = |name: &str, force| done(tools.desktop(DesktopOp::AppQuit { name: Some(name.into()), pid: None, force }));
    assert_eq!(quit("xterm", false)["still_running"], serde_json::json!([]));
    // Unsaved text: it asks, and stays.
    assert_ne!(quit("mousepad", false)["still_running"], serde_json::json!([]));
    assert_eq!(quit("mousepad", true)["still_running"], serde_json::json!([]));
    quit("featherpad", true);
    let _ = plain.wait();
}

#[test]
#[ignore]
fn the_shell_finds_starts_and_switches_apps_on_every_screen() {
    let desk = Desk::new("shell");
    desk.vd.start();
    running(&desk.vd);
    let d = desk.connect();
    let mut input = XTest::new();
    // The Dock is not among the managed windows an AI client sees; it is found by its class.
    let dock = || {
        root_windows(&d, "_NET_CLIENT_LIST").into_iter().find(|&w| {
            d.conn.get_property(false, w, AtomEnum::WM_CLASS, AtomEnum::ANY, 0, 64).unwrap().reply().is_ok_and(|r| r.value.starts_with(SHELL_CLASS.as_bytes()))
        }).and_then(|w| {
            let g = d.conn.get_geometry(w).ok()?.reply().ok()?;
            let at = d.conn.translate_coordinates(w, d.root, 0, 0).ok()?.reply().ok()?;
            Some(Rect { x: at.dst_x.into(), y: at.dst_y.into(), w: g.width.into(), h: g.height.into() })
        })
    };
    for (w, h) in [(1280, 720), (720, 1280)] {
        desk.vd.configure(Config { size: (w, h), adaptive: false });
        let centred = |r: &Rect| (r.x * 2 + r.w - w as i32).abs() <= 1 && r.y + r.h < h as i32 && r.y > h as i32 - 80;
        let at = until("the Dock at the bottom centre", Duration::from_secs(10), || dock().filter(centred));

        // Closed, the search does not open again for keys that were on their way to it.
        press(&mut input, &["MetaLeft", "Space"]);
        std::thread::sleep(Duration::from_millis(300));
        for key in ["Escape", "KeyA", "KeyB"].map(|code| keys::find(code).unwrap()) {
            assert!(input.key(key, true, false) && input.key(key, false, false));
        }
        std::thread::sleep(Duration::from_millis(300));
        let grab = d.conn.grab_keyboard(false, d.root, x11rb::CURRENT_TIME, GrabMode::ASYNC, GrabMode::ASYNC).unwrap().reply().unwrap();
        assert_eq!(grab.status, GrabStatus::SUCCESS, "the search has the keyboard");
        d.conn.ungrab_keyboard(x11rb::CURRENT_TIME).unwrap().check().unwrap();

        // Super+Space, part of a name, Enter: the editor opens, in front.
        press(&mut input, &["MetaLeft", "Space"]);
        std::thread::sleep(Duration::from_millis(300));
        input.text("mousep");
        press(&mut input, &["Enter"]);
        let editor = until("the editor", Duration::from_secs(10), || managed(&d).into_iter().find(|w| w.class.0.eq_ignore_ascii_case("mousepad") && w.focused));

        // Its icon is the Dock's last pinned one: a click minimizes it, another brings it back.
        let last = Rect { x: at.x + at.w - 6 - 46, w: 46, ..at };
        for minimized in [true, false] {
            // As soon as a person could.
            std::thread::sleep(Duration::from_millis(300));
            click(&d, &mut input, last, 0);
            until("the click to act", Duration::from_secs(5), || managed(&d).into_iter().find(|w| w.id == editor.id && w.minimized == minimized));
        }
        // Maximized, a window leaves the Dock its room.
        Windows::new(&d).unwrap().act(&editor, WindowAction::Maximize, None).unwrap();
        let full = managed(&d).into_iter().find(|w| w.id == editor.id).unwrap().frame;
        assert!(full.w == w as i32 && full.y + full.h <= at.y, "{full:?} above {at:?}");
        // The menu's last row closes it.
        click(&d, &mut input, last, 2);
        std::thread::sleep(Duration::from_millis(300));
        click(&d, &mut input, Rect { y: at.y - 6 - 6 - 40, h: 40, ..last }, 0);
        until("the editor to close", Duration::from_secs(5), || managed(&d).iter().all(|w| w.id != editor.id).then_some(()));
    }
}

/// Needs fcitx5 with Pinyin (`fcitx5-chinese-addons`) and Firefox ESR on top of the above.
#[test]
#[ignore]
fn pinyin_types_chinese_into_the_terminal_the_editor_and_the_browser() {
    let desk = Desk::new("pinyin");
    let tools = desk.tools();
    let page = desk.dir.join("page.html");
    std::fs::write(&page, "<!doctype html><title>page</title><textarea autofocus rows=9></textarea>").unwrap();
    // Past what Firefox asks on its first start, which would take the keys.
    let profile = desk.dir.join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    let settings = [("browser.aboutwelcome.enabled", false), ("termsofuse.bypassNotification", true), ("datareporting.policy.dataSubmissionPolicyBypassNotification", true)];
    std::fs::write(profile.join("user.js"), settings.map(|(name, value)| format!("user_pref({name:?}, {value});\n")).concat()).unwrap();
    let browser = vec!["--profile".into(), profile.display().to_string(), format!("file://{}", page.display())];
    let mut input = XTest::new();
    tools.ready("app_open").unwrap();
    for (name, args) in [("lxterminal", vec![]), ("mousepad", vec![]), ("firefox-esr", browser)] {
        done(tools.desktop(DesktopOp::AppOpen { name: name.into(), args }));
        let id = until(name, Duration::from_secs(40), || {
            managed(&desk.connect()).into_iter().find(|w| w.focused && [&w.class.0, &w.class.1].iter().any(|c| c.eq_ignore_ascii_case(name)))
        }).id;
        let holds = |want: &dyn Fn(&serde_json::Value) -> bool| {
            let tree = done(tools.desktop(DesktopOp::UiTree { window: id.into(), depth: 30, max_nodes: 1500 }));
            element(&tree["root"], want)
        };
        until("a field to type in", Duration::from_secs(20), || holds(&|n| n["focused"] == true && (n["role"] == "edit" || n["role"] == "terminal")));
        // The program needs a moment to attach to fcitx5, and Pinyin to load.
        std::thread::sleep(Duration::from_secs(2));
        press(&mut input, &["ControlLeft", "Space"]);
        std::thread::sleep(Duration::from_millis(1500));
        let compose = |input: &mut XTest| ["KeyN", "KeyI", "KeyH", "KeyA", "KeyO", "Space"].iter().for_each(|code| press(input, &[code]));
        let written = |text: &str| until(text, Duration::from_secs(10), || holds(&|n| n["value"].as_str().is_some_and(|v| v.contains(text))));
        compose(&mut input);
        written("你好");
        // Text sent as text stays what it is, and Pinyin stays on for the keys after it.
        input.text("Hi, it's \"1+1\" <ok>; 好.");
        written("你好Hi, it's \"1+1\" <ok>; 好.");
        compose(&mut input);
        written("好.你好");
    }
    assert!(desk.diagnose().input_method);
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
    assert!(supervise::endpoint().is_none() && pid_of("Xvfb", &desk.dir).is_none(), "nothing started");
    assert!(!desk.diagnose().codec);
}
