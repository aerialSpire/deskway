//! The platform in this process: the shared pipelines on top of this computer's native pieces
//! (on Linux, those of its virtual desktop).
//!
//! It is the one place that decides which session's acts reach the computer (see the module
//! docs of `platform`). The desk holder can use every session call. Admitted AI sessions can
//! use input calls, serialized on the host. A held call from anyone else is ignored.

use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

use super::{obeyed, take, AiHand, Call, Forward, Hand, Platform, PlatformEvent};
use crate::clipboard::{self, Data, Native};
use crate::{input, transfer, video};

pub struct Local {
    video: Sender<video::Command>,
    /// A Linux host captures no sound.
    #[cfg(desktop_host)]
    audio: Sender<crate::audio::Command>,
    input: Sender<(Hand, input::Command)>,
    files: Sender<transfer::Command>,
    clipboard: Arc<super::NativeClipboard>,
    events: Sender<PlatformEvent>,
    state: Mutex<State>,
    #[cfg(windows)]
    dev: bool,
    /// The virtual desktop a Linux host shows, started when a session needs the screen.
    #[cfg(target_os = "linux")]
    desktop: Arc<super::desktop::supervise::VirtualDesktop>,
    /// The system's notice that displays changed, passed to the capture loop.
    _displays: super::DisplayWatch,
}

#[derive(Default)]
struct State {
    /// The session that holds the desk, including while its capture is paused.
    owner: Option<String>,
    capture_generation: Option<u32>,
    ai: AiHand,
    /// Lock the computer when a session ends without its controlling side (`Drop`).
    auto_lock: bool,
}

impl Local {
    /// Starts the pipelines. They report through `events`, and end when this is dropped.
    pub fn new(events: Sender<PlatformEvent>, #[cfg(windows)] dev: bool, #[cfg(target_os = "linux")] desktop: Arc<super::desktop::supervise::VirtualDesktop>) -> Local {
        // Capture observes applied input independently of the session transport.
        let applied = input::AppliedInput::default();
        let video = video::spawn::<super::NativeCapture, super::NativeEncoder>(events.clone(), applied.clone());
        let to_video = Mutex::new(video.clone());
        let displays = super::DisplayWatch::start(move || {
            let _ = to_video.lock().unwrap().send(video::Command::DisplaysChanged);
        });
        let clipboard = Arc::new(super::NativeClipboard::start(events.clone()));
        Local {
            #[cfg(desktop_host)]
            audio: super::spawn_audio(events.clone(), &video),
            video,
            input: input::spawn(super::NativeInput::new, events.clone(), applied),
            files: transfer::spawn(super::NativeFiles::new, clipboard.clone(), events.clone()),
            clipboard,
            events,
            state: Mutex::new(State::default()),
            #[cfg(windows)]
            dev,
            #[cfg(target_os = "linux")]
            desktop,
            _displays: displays,
        }
    }

    /// What a session leaves behind when it gives the computer up, or loses it to another.
    fn clear_session(&self) {
        self.sound(None);
        let _ = self.input.send((Hand::Person, input::Command::ReleaseAll));
        let _ = self.files.send(transfer::Command::Stop);
        let _ = self.video.send(video::Command::LocalCursor(false));
        // A paste waiting for that session's browser gets nothing now; its placeholders go.
        self.clipboard.share(false);
    }

    /// Starts sound for a session's capture, or stops it.
    fn sound(&self, start: Option<(String, u32)>) {
        #[cfg(desktop_host)]
        let _ = self.audio.send(match start {
            Some((session, generation)) => crate::audio::Command::Start { session, generation },
            None => crate::audio::Command::Stop,
        });
        #[cfg(not(desktop_host))]
        let _ = start;
    }

    /// Reads one clipboard format for the browser, off the caller's thread: reading a file can
    /// take a while.
    fn clipboard_read(&self, gen: u64, format: wire::types::FormatKind, id: String, i: Option<u32>) {
        let (native, events, files) = (self.clipboard.clone(), self.events.clone(), self.files.clone());
        std::thread::spawn(move || {
            let e = match native.read(format, i) {
                Ok(clipboard::Read::Text(text)) => PlatformEvent::ClipboardData { gen, format, id, name: None, text: Some(text), html: None, size: None },
                Ok(clipboard::Read::Html(html)) => PlatformEvent::ClipboardData { gen, format, id, name: None, text: None, html: Some(html), size: None },
                Ok(clipboard::Read::Bytes { name, mime, data }) => {
                    let size = Some(data.len() as u64);
                    let e = PlatformEvent::ClipboardData { gen, format, id: id.clone(), name: Some(name.clone()), text: None, html: None, size };
                    let _ = events.send(e);
                    let _ = files.send(transfer::Command::Send { id, gen, name, mime, data });
                    return;
                }
                Err(why) => PlatformEvent::ClipboardFailed { gen, id, why },
            };
            let _ = events.send(e);
        });
    }
}

/// Whatever drove this platform is gone (the Windows network service stopped, or the host it
/// ran for ended) without ending the session: the session ends here, and "lock when it ends"
/// still holds as far as it can. On Windows this is the SYSTEM agent, which Windows may not let
/// lock the person's session; it never disconnects the session instead.
impl Drop for Local {
    fn drop(&mut self) {
        let (owner, auto_lock) = {
            let s = self.state.lock().unwrap();
            (s.owner.clone(), s.auto_lock)
        };
        if let Some(session) = owner {
            if auto_lock {
                eprintln!("the controlling side is gone during a session; locking");
                super::lock_screen();
            }
            self.video_stop(&session);
        }
    }
}

impl Forward for Local {
    /// Carries out a call. The state stays locked throughout, so a session that takes the
    /// computer is in place before anything after it is weighed.
    fn forward(&self, call: Call) {
        let mut state = self.state.lock().unwrap();
        let s = &mut *state;
        let Some(hand) = obeyed(s.owner.as_deref(), &mut s.ai, &call, &self.events) else { return };
        #[cfg(target_os = "linux")]
        self.desktop.follow(&call, s.owner.as_deref());
        let input = |c: input::Command| {
            let _ = self.input.send((hand, c));
        };
        match call {
            Call::DeskClaim { session } => {
                if take(&mut s.owner, session) {
                    s.capture_generation = None;
                    self.clear_session();
                    let _ = self.video.send(video::Command::Stop);
                }
                // While a session runs the computer neither sleeps nor turns its display off.
                super::keep_awake(true);
                // Each session starts from the computer's own key state, not the last session's.
                input(input::Command::Reset);
            }
            Call::VideoStart { session, generation, view, display, bitrate, behind } => {
                if s.owner.as_deref() == Some(session.as_str()) {
                    s.capture_generation = Some(generation);
                    let _ = self.video.send(video::Command::Start { view, display, stamp: (session, generation), bitrate, behind });
                }
            }
            Call::VideoPause { .. } => {
                s.capture_generation = None;
                let _ = self.video.send(video::Command::Stop);
            }
            Call::VideoStop { .. } => {
                s.owner = None;
                s.capture_generation = None;
                self.clear_session();
                super::keep_awake(false);
                let _ = self.video.send(video::Command::Stop);
            }
            Call::Audio { session, on } => {
                if !on {
                    self.sound(None);
                } else if let Some(generation) = s.capture_generation {
                    self.sound(Some((session, generation)));
                }
            }
            Call::Keyframe { .. } => {
                let _ = self.video.send(video::Command::Keyframe);
            }
            Call::NetworkBehind { behind, .. } => {
                let _ = self.video.send(video::Command::Behind(behind));
            }
            Call::Bitrate { bps, .. } => {
                let _ = self.video.send(video::Command::Bitrate(bps));
            }
            Call::ViewConstraints { w, h, max_w, max_h, fps, level, .. } => {
                let _ = self.video.send(video::Command::View(video::Constraints { w, h, max_w, max_h, fps, level }));
            }
            Call::LocalCursor { on, .. } => {
                let _ = self.video.send(video::Command::LocalCursor(on));
            }
            Call::ChooseDisplay { id, .. } => {
                let _ = self.video.send(video::Command::Display(id));
            }
            Call::Thumbnails { on } => {
                let _ = self.video.send(video::Command::Thumbs(on));
            }
            Call::AiSessions { sessions } => {
                if s.ai.allow(sessions, &self.events).is_some() {
                    let _ = self.input.send((Hand::Ai, input::Command::ReleaseAll));
                }
            }
            Call::Snapshot { id, display, max } => {
                let _ = self.video.send(video::Command::Snapshot { id, display, max: max as usize });
            }

            Call::MouseMove { x, y, seq, .. } => input(input::Command::Move(x, y, seq)),
            Call::MouseMoveBy { dx, dy, seq, .. } => input(input::Command::MoveBy(dx, dy, seq)),
            Call::MouseButton { button, down, .. } => input(input::Command::Button(button, down)),
            Call::Wheel { dx, dy, .. } => input(input::Command::Wheel(dx, dy)),
            Call::Key { code, down, .. } => input(input::Command::Key(code, down)),
            Call::Char { ch, mods, .. } => input(input::Command::Char(ch, mods)),
            Call::Text { text, .. } => input(input::Command::Text(text)),
            Call::SyncKeys { locks, mods, .. } => input(input::Command::Sync(locks, mods)),
            // No desktop here offers `touch`.
            Call::Touch { .. } => {}
            Call::PointerDisplay { display, .. } => input(input::Command::Display(display)),
            Call::ReleaseAll { .. } => input(input::Command::ReleaseAll),
            Call::InputDone { id, .. } => {
                // A secure desktop can interrupt a combination before its release gets through.
                if hand == Hand::Ai {
                    input(input::Command::ReleaseAll);
                }
                input(input::Command::Done(id));
            }

            Call::ClipboardShare { on, .. } => self.clipboard.share(on),
            Call::ClipboardAnnounce { gen, formats, .. } => self.clipboard.announce(gen, formats),
            Call::ClipboardProvide { gen, format, id, text, html, .. } => {
                self.clipboard.provide(&id, gen, format, text.map(Data::Text).or(html.map(Data::Html)));
            }
            Call::ClipboardRead { gen, format, id, i, .. } => self.clipboard_read(gen, format, id, i),

            Call::FileMessage { text, .. } => {
                let _ = self.files.send(transfer::Command::Message(text));
            }
            Call::FileData { data, .. } => {
                let _ = self.files.send(transfer::Command::Data(data.0));
            }

            Call::AutoLock { on } => s.auto_lock = on,
            Call::AutoStart { on } => {
                if let Err(e) = super::set_autostart(on) {
                    eprintln!("cannot change automatic start: {e:#}");
                }
            }
            Call::Language { code } => crate::i18n::set(code.as_deref()),
            Call::SyncServerRoot {} => {
                #[cfg(windows)]
                {
                    let dir = if self.dev { crate::config::dir() } else { Ok(crate::service::machine_dir()) };
                    let error = dir.and_then(|dir| super::sync_server_root(dir, self.dev)).err().map(|e| {
                        eprintln!("server root: {e:#}");
                        format!("{e:#}")
                    });
                    let _ = self.events.send(PlatformEvent::ServerRootSynced { error });
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;

    use super::*;

    #[test]
    fn the_session_that_starts_video_last_holds_the_computer() {
        let mut owner = None;
        assert!(!take(&mut owner, "old".into()));
        // A takeover: the new session starts before the old one's cleanup runs.
        assert!(take(&mut owner, "new".into()), "the old session loses the computer");
        assert!(!take(&mut owner, "new".into()), "taking it again replaces nobody");
        assert_eq!(owner.as_deref(), Some("new"));
    }

    fn ai_hand(sessions: &[&str]) -> AiHand {
        let mut ai = AiHand::default();
        ai.allow(ids(sessions), &channel().0);
        ai
    }

    fn ids(sessions: &[&str]) -> Vec<String> {
        sessions.iter().map(|id| id.to_string()).collect()
    }

    /// Whose act it is, whatever is answered to it.
    fn whose(owner: Option<&str>, ai: &mut AiHand, call: &Call) -> Option<Hand> {
        obeyed(owner, ai, call, &channel().0)
    }

    #[test]
    fn acts_of_a_session_not_holding_the_computer_are_ignored() {
        let act = |session: &str| [Call::ReleaseAll { session: session.into() }, Call::NetworkBehind { session: session.into(), behind: true }, Call::Key { session: session.into(), code: "KeyA".into(), down: true }, Call::VideoStop { session: session.into() }];
        // A replaced session's late acts (its network backed up) never reach its successor.
        for c in act("old") {
            assert_eq!(whose(Some("new"), &mut ai_hand(&["ai"]), &c), None, "{c:?}");
            assert_eq!(whose(None, &mut ai_hand(&[]), &c), None, "nobody holds it: {c:?}");
        }
        for c in act("new") {
            assert_eq!(whose(Some("new"), &mut ai_hand(&["ai"]), &c), Some(Hand::Person), "{c:?}");
        }
        // What concerns the whole computer is not a session's.
        assert!(whose(Some("new"), &mut ai_hand(&[]), &Call::VideoStart { session: "next".into(), generation: 1, view: Default::default(), display: None, bitrate: 1, behind: false }).is_some());
        assert!(whose(Some("new"), &mut ai_hand(&[]), &Call::AutoLock { on: true }).is_some());
        assert!(whose(None, &mut ai_hand(&[]), &Call::Thumbnails { on: true }).is_some());
    }

    /// The AI client's session beside the person's: its input is carried out as the AI client's
    /// hand, nothing else of it (it never stops the person's picture or touches the clipboard).
    #[test]
    fn the_ai_clients_session_makes_input_and_nothing_else() {
        let ai = |c: Call| whose(Some("person"), &mut ai_hand(&["ai", "other"]), &c);
        for c in [
            Call::Key { session: "ai".into(), code: "KeyA".into(), down: true },
            Call::MouseMove { session: "ai".into(), x: 0.5, y: 0.5, seq: 0 },
            Call::Text { session: "ai".into(), text: "hi".into() },
            Call::ReleaseAll { session: "ai".into() },
            Call::InputDone { session: "ai".into(), id: "q1".into() },
        ] {
            assert_eq!(ai(c.clone()), Some(Hand::Ai), "{c:?}");
        }
        for c in [Call::VideoStop { session: "ai".into() }, Call::Keyframe { session: "ai".into() }, Call::ClipboardShare { session: "ai".into(), on: true }, Call::Audio { session: "ai".into(), on: true }, Call::SyncKeys { session: "ai".into(), locks: wire::types::Locks { caps: false, num: false, scroll: false }, mods: crate::input::no_mods() }] {
            assert_eq!(ai(c.clone()), None, "{c:?}");
        }
        assert_eq!(whose(Some("person"), &mut ai_hand(&["other"]), &Call::Key { session: "ai".into(), code: "KeyA".into(), down: true }), None, "an AI client that left");
    }

    /// AI sessions share one hand: only the one that used it last takes what it does along.
    #[test]
    fn the_ai_hand_lets_go_only_for_the_session_that_used_it() {
        let (events, _told) = channel();
        let mut ai = AiHand::default();
        let mut left = |acts: &str, stay: &[&str]| {
            ai.allow(ids(&["a1", "a2"]), &events);
            for call in [Call::Key { session: acts.into(), code: "KeyA".into(), down: true }, Call::InputDone { session: acts.into(), id: "q".into() }] {
                assert_eq!(whose(None, &mut ai, &call), Some(Hand::Ai));
            }
            ai.allow(ids(stay), &events)
        };
        assert_eq!(left("a2", &["a2"]), None);
        assert_eq!(left("a2", &["a1"]), Some("a2".into()));
        assert_eq!(left("a1", &[]), Some("a1".into()));
        assert_eq!(ai.allow(Vec::new(), &events), None, "once");
    }

    /// A session stopped in a call hears that the call was not done, and none of its rest is
    /// carried out, even when the session may act again before the call is over.
    #[test]
    fn a_stopped_call_stays_stopped_and_is_never_said_done() {
        let key = Call::Key { session: "ai".into(), code: "KeyA".into(), down: true };
        let asks = |id: &str| Call::InputDone { session: "ai".into(), id: id.into() };
        let (events, told) = channel();
        let failed = || told.try_iter().map(|e| if let PlatformEvent::InputFailed { id } = e { id } else { panic!("{e:?}") }).collect::<Vec<_>>();
        let mut ai = AiHand::default();
        ai.allow(ids(&["ai"]), &events);
        let mut stopped = |calls: &[&Call], resumed: bool, rest: &[(&Call, Option<Hand>)]| {
            for call in calls {
                assert_eq!(obeyed(None, &mut ai, call, &events), Some(Hand::Ai), "{call:?}");
            }
            assert_eq!(ai.allow(Vec::new(), &events), Some("ai".into()));
            assert!(!ai.in_use());
            if resumed {
                ai.allow(ids(&["ai"]), &events);
            }
            for (call, hand) in rest {
                assert_eq!(obeyed(None, &mut ai, call, &events), *hand, "{call:?}");
            }
            ai.allow(ids(&["ai"]), &events);
            failed()
        };
        let ai = Some(Hand::Ai);
        let release = Call::ReleaseAll { session: "ai".into() };
        assert_eq!(stopped(&[&release], true, &[(&key, ai), (&asks("0"), ai)]), Vec::<String>::new(), "stopped before a call sent anything: the next one is carried out");
        assert_eq!(stopped(&[&key], false, &[(&key, None), (&asks("1"), None)]), ["1"]);
        assert_eq!(stopped(&[&key], true, &[(&key, None), (&asks("2"), None), (&key, ai), (&asks("3"), ai)]), ["2"], "the next call is carried out");
        assert_eq!(stopped(&[&key, &asks("4")], true, &[(&key, ai), (&asks("5"), ai)]), ["4"], "stopped while it waited for the word");
    }
}
