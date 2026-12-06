//! The desk role: a person's browser controlling the computer. It sends picture and sound, and hears
//! the browser's three channels: "input" (reliable, ordered: `Control`; the session's control
//! channel), "move" (neither: `Move`) and "file" (`File` and the bytes of transfers). The
//! clipboard and file transfers go both ways.

use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::{Duration, Instant};

use str0m::bwe::{Bitrate, BweKind};
use str0m::channel::{ChannelData, ChannelId};
use str0m::media::{MediaTime, Mid, Pt};
use str0m::{Event, Rtc};

use crate::wake::Wake;
use crate::session::{self, send, send_message, Cx, Role};
use crate::clipboard::{self, Act, Out};
use crate::platform::{Bytes, DeskParams as Params, Platform, PlatformEvent};
use crate::video::size::ProfileLevelId;
use peer::state::Signal;
use wire::control::{Control, DesktopVideoState, SendState};
use super::data::Data;

mod audio;
pub(crate) mod channels;
mod media;
mod rate;

use channels::{FileQueue, Incoming};

/// The desktop capabilities this host announces in both hellos (signaling and control). A
/// view-only host takes no input and no files.
pub fn caps(view_only: bool) -> Vec<String> {
    let caps: &[&str] = if view_only { &[wire::caps::DESK, wire::caps::REPROBE] } else { &[wire::caps::INPUT, wire::caps::DESK, wire::caps::REPROBE] };
    caps.iter().map(|c| c.to_string()).collect()
}

pub fn spawn(mut params: session::Params, mut desk: Params) -> Sender<session::SessionEvent> {
    let workspace = desk.workspace.take();
    let greeting = workspace.as_ref().map(|_| std::mem::take(&mut params.greeting));
    session::spawn(params, |own| {
        let mut role = Desk::new(desk);
        if let Some(workspace) = workspace {
            role.workspace = Some(Data::unified(workspace, own, greeting.unwrap()));
            role.video = Some(VideoState { seq: None, showing: false });
        }
        role
    })
}

/// However the session ends, an error included: the computer is given up if this session still
/// holds it (nothing held, no half transfer, capture stops). A session taken over leaves its
/// successor's video, input and transfers alone.
struct Cleanup {
    platform: Arc<dyn Platform>,
    session: String,
    started: bool,
}

impl Drop for Cleanup {
    fn drop(&mut self) {
        if self.started {
            self.platform.video_stop(&self.session);
        }
    }
}

pub struct Desk {
    id: String,
    offer: String,
    display: Option<String>,
    share: Wake<bool>,
    platform: Arc<dyn Platform>,
    view_only: bool,
    lossy: Option<ChannelId>,
    file_ch: Option<ChannelId>,
    clip: clipboard::Sync,
    input: crate::input::Decoder,
    files: FileQueue,
    cleanup: Cleanup,
    /// The video's mid, from the offer: str0m reports the media only once DTLS is connected,
    /// too late to start the picture early.
    mid: Option<Mid>,
    pt: Option<Pt>,
    sound: audio::Sound,
    /// The viewer's constraints: the offer's, then each `view` from the browser, and the level
    /// its offer names for the payload type in use.
    view: (u32, u32, u32, u32, u32),
    level: u8,
    /// How fast this computer sends: every rate decision is made there.
    rate: rate::Rate,
    connected: bool,
    needs_first_idr: bool,
    // Initial platform state can arrive before the control channel opens. Keep the latest
    // display list, keyboard layout and desktop state for the channel greeting.
    displays_msg: Option<String>,
    layout_msg: Option<String>,
    desktop_msg: Option<String>,
    /// No display can be captured: input waits until one can.
    capture_unavailable: bool,
    workspace: Option<Data>,
    video: Option<VideoState>,
    capture_generation: u32,
    local_cursor: bool,
}

struct VideoState {
    seq: Option<u32>,
    showing: bool,
}

impl Desk {
    pub fn new(p: Params) -> Desk {
        let Params { session, offer, view, display, platform, view_only, clip_share, sound, share, workspace: _ } = p;
        Desk {
            mid: media::video_mid(&offer),
            sound: audio::Sound::new(&offer, sound),
            offer,
            display,
            share,
            platform: platform.clone(),
            view_only,
            lossy: None,
            file_ch: None,
            clip: clipboard::Sync::new(clip_share),
            input: crate::input::Decoder::default(),
            files: FileQueue::default(),
            cleanup: Cleanup { platform, session: session.clone(), started: false },
            id: session,
            pt: None,
            view: view.map_or((0, 0, 0, 0, 0), |v| (v.w, v.h, v.max_w, v.max_h, v.fps)),
            level: 0,
            rate: rate::Rate::default(),
            connected: false,
            needs_first_idr: true,
            displays_msg: None,
            layout_msg: None,
            desktop_msg: None,
            capture_unavailable: false,
            workspace: None,
            video: None,
            capture_generation: 0,
            local_cursor: false,
        }
    }

    fn showing(&self) -> bool {
        self.video.as_ref().is_none_or(|video| video.showing)
    }

    fn video_state(&self, cx: &mut Cx, state: DesktopVideoState) {
        if let Some(seq) = self.video.as_ref().and_then(|video| video.seq) {
            send_message(cx.rtc, cx.control(), &Control::DesktopVideoState { seq, state });
        }
    }

    fn start_video(&mut self, cx: &mut Cx) {
        let (w, h, max_w, max_h, fps) = self.view;
        self.needs_first_idr = true;
        self.capture_unavailable = false;
        self.capture_generation = self.capture_generation.wrapping_add(1);
        self.platform.video_start(self.id.clone(), self.capture_generation, crate::video::Constraints { w, h, max_w, max_h, fps, level: self.level }, self.display.clone(), self.rate.video(), self.rate.held());
        cx.desktop_video(true);
        // A browser can request its cursor before it starts unified video. Each new
        // capture resets the platform cursor mode.
        if self.local_cursor {
            self.platform.local_cursor(&self.id, true);
        }
        self.update_sound(cx);
    }

    fn video_request(&mut self, cx: &mut Cx, seq: u32, show: bool) {
        if !cx.active() || !self.workspace.as_ref().is_some_and(Data::authenticated) { return; }
        let Some(video) = &mut self.video else { return };
        if video.seq.is_some_and(|last| seq == last || seq.wrapping_sub(last) >= 1 << 31) { return; }
        let changed = video.showing != show;
        video.seq = Some(seq);
        video.showing = show;
        if show {
            let state = if changed { DesktopVideoState::Starting }
                else if self.capture_unavailable { DesktopVideoState::NoDisplay }
                else if self.needs_first_idr { DesktopVideoState::Starting }
                else { DesktopVideoState::Ready };
            self.video_state(cx, state);
            if changed && self.pt.is_some() { self.start_video(cx); }
        } else {
            if changed {
                self.platform.release_all(&self.id);
                self.update_sound(cx);
                self.platform.video_pause(&self.id);
                cx.desktop_video(false);
            }
            self.video_state(cx, DesktopVideoState::Paused);
        }
        if changed { self.tell_audience(cx); }
    }

    /// Carries out what the clipboard state asks: messages to the browser, calls to the platform.
    fn clipboard_do(&self, cx: &mut Cx, outs: Vec<Out>) {
        for o in outs {
            match o {
                Out::Browser(c) => send_message(cx.rtc, cx.control(), &c),
                Out::Platform(Act::Share(on)) => self.platform.clipboard_share(&self.id, on),
                Out::Platform(Act::Announce { gen, formats }) => self.platform.clipboard_announce(&self.id, gen, formats),
                Out::Platform(Act::Provide { gen, format, id, text, html }) => self.platform.clipboard_provide(&self.id, gen, format, id, text, html),
                Out::Platform(Act::Read { gen, format, id, i }) => self.platform.clipboard_read(&self.id, gen, format, id, i),
            }
        }
    }

    fn on_file_channel(&mut self, rtc: &mut Rtc, d: &ChannelData) {
        if let Some(id) = channels::cancelled(&d.data, d.binary) {
            // Clipboard data on its way to the browser stops here too.
            self.files.cancel(&id);
        }
        // Watching only: nothing but clipboard answers reaches this computer.
        let refusal = if self.view_only { channels::refuse_file(&d.data, d.binary) } else { None };
        if let Some(refusal) = refusal {
            self.files.push(refusal);
            self.files.flush(rtc, self.file_ch);
        } else if d.binary {
            self.platform.file_data(&self.id, Bytes(d.data.to_vec()));
        } else if let Ok(text) = std::str::from_utf8(&d.data) {
            self.platform.file_message(&self.id, text.to_string());
        }
    }

    /// A message on the "input" channel (`control`) or the "move" channel. True once the
    /// session is over.
    fn on_message(&mut self, cx: &mut Cx, m: Incoming, control: bool) -> bool {
        match m {
            // Clipboard messages follow sharing, not view-only or the display state; they count
            // only while the session is Active.
            Incoming::Control(c) if control && channels::is_clipboard(&c) => {
                if cx.active() {
                    self.on_clipboard(cx, c);
                }
            }
            Incoming::Control(Control::Audio { on }) if control => {
                self.sound.wanted = on;
                self.update_sound(cx);
            }
            // The browser's goodbye, with its reason.
            Incoming::Control(Control::End { reason, .. }) if control => return cx.signal(Signal::PeerEnded(reason)),
            Incoming::Control(Control::ChooseDisplay { id }) if !id.is_empty() => {
                self.display = Some(id.clone());
                self.platform.choose_display(&self.id, id);
            }
            Incoming::Control(Control::LocalCursor { on }) => {
                self.local_cursor = on;
                if self.showing() {
                    self.platform.local_cursor(&self.id, on);
                }
            }
            Incoming::Control(Control::View { w, h, max_w, max_h, fps }) => {
                cx.log(format_args!("view {w}x{h}, decodes {max_w}x{max_h} at {fps}"));
                self.view = (w, h, max_w, max_h, fps);
                self.platform.view_constraints(&self.id, w, h, max_w, max_h, fps, self.level);
            }
            // The browser lost the picture while no display was attached.
            Incoming::Control(Control::CaptureKeyframe {}) if control => self.platform.keyframe(&self.id),
            Incoming::Control(Control::Reprobe {}) if control => self.feed_rate(cx, rate::Input::Reprobe),
            // Input (keys, sync, kc, moves) reaches the computer only while Active.
            m if self.showing() && !self.view_only && !self.capture_unavailable && cx.active() => match m {
                Incoming::Move(m) => self.input.pointer(m, &self.id, &*self.platform),
                Incoming::Control(c) => self.input.control(c, &self.id, &*self.platform),
            },
            _ => {}
        }
        false
    }

    fn update_sound(&mut self, cx: &mut Cx) {
        let capturing = self.showing() && self.pt.is_some();
        if let Some(on) = self.sound.update(cx.started().elapsed(), capturing) {
            self.platform.audio(&self.id, on);
            let audio = self.sound.bitrate();
            self.feed_rate(cx, rate::Input::Audio(audio));
        }
    }

    /// The browser hears the send rate while its control channel is open and the picture shown.
    fn tell_audience(&mut self, cx: &mut Cx) {
        let audience = cx.control().is_some() && self.showing();
        self.feed_rate(cx, rate::Input::Audience(audience));
    }

    /// Feeds the send rate and carries out what it decides.
    fn feed_rate(&mut self, cx: &mut Cx, input: rate::Input) {
        for action in self.rate.handle(input, Instant::now()) {
            match action {
                rate::Action::Video(bps) => {
                    cx.log(format_args!("bitrate {} kbps", bps / 1000));
                    self.platform.bitrate(&self.id, bps);
                }
                rate::Action::Hold(behind) => {
                    cx.log(format_args!("{}", if behind { "network behind: encoding waits" } else { "network caught up" }));
                    self.platform.network_behind(&self.id, behind);
                }
                rate::Action::Probe(bps) => cx.rtc.bwe().set_bitrate(Bitrate::bps(0), Bitrate::bps(u64::from(bps))),
                rate::Action::Reset(bps) => cx.rtc.bwe().reset(Bitrate::bps(u64::from(bps))),
                rate::Action::Report(rate::Report { congested, estimate }) => {
                    let state = if congested { SendState::Congested } else { SendState::Ok };
                    send_message(cx.rtc, cx.control(), &Control::SendRate { state, estimate });
                }
            }
        }
    }

    fn on_clipboard(&mut self, cx: &mut Cx, c: Control) {
        let outs = match c {
            Control::ClipShare { on } => {
                let _ = self.share.send(on);
                Vec::new()
            }
            Control::Clipboard { formats, id, .. } => self.clip.browser_announced(formats.into_iter().map(Into::into).collect(), id),
            Control::ClipboardRequest { gen, format, id, i } => self.clip.browser_request(gen, format, id, i),
            Control::ClipboardData { gen, format, id, text, html, size } => self.clip.browser_data(gen, format, &id, text, html, size),
            Control::ClipboardFailed { gen, id, .. } => self.clip.browser_failed(gen, &id),
            _ => Vec::new(),
        };
        self.clipboard_do(cx, outs);
    }

    /// One encoded access unit into the video track.
    fn write_frame(&mut self, cx: &mut Cx, data: Vec<u8>) {
        // A capture started before DTLS can still have delta frames on the way when we request
        // the first keyframe. They cannot start a new decoder.
        if !self.showing() || !self.connected || (self.needs_first_idr && !media::has_idr(&data)) {
            return;
        }
        let (Some(m), Some(payload)) = (self.mid, self.pt) else { return };
        let started = cx.started();
        let Some(w) = cx.rtc.writer(m) else { return };
        let now = Instant::now();
        let ticks = (now - started).as_micros() as u64 * 9 / 100;
        match w.write(payload, now, MediaTime::from_90khz(ticks), data) {
            Ok(()) => {
                if std::mem::replace(&mut self.needs_first_idr, false) {
                    self.video_state(cx, DesktopVideoState::Ready);
                }
            }
            Err(e) => eprintln!("video write failed: {e}"),
        }
    }
}

impl Role for Desk {
    fn accepts(&self, sdp: &str) -> bool {
        self.workspace.is_none() || super::data::unified_offer(sdp)
    }

    fn ended(&mut self, reason: wire::types::Reason, lost_at: Option<Instant>) {
        if let Some(workspace) = &mut self.workspace {
            workspace.ended(reason, lost_at);
        }
    }

    fn terminal_url_result(&mut self, cx: &mut Cx, seq: u32, ok: bool) {
        if self.workspace.as_ref().is_some_and(Data::authenticated) {
            send_message(cx.rtc, cx.control(), &Control::OpenTerminalUrlResult { seq, ok });
        }
    }

    fn shell_reply(&mut self, channel: ChannelId, reply: super::terminal::registry::ShellReply) {
        if let Some(workspace) = &mut self.workspace { workspace.shell_reply(channel, reply); }
    }

    fn workspace_unlock_result(&mut self, result: Control) {
        if let Some(workspace) = &mut self.workspace { workspace.unlock_result(result); }
    }

    fn file_manager_reply(&mut self, channel: ChannelId, text: Vec<u8>) {
        if let Some(workspace) = &mut self.workspace {
            workspace.file_manager_reply(channel, text);
        }
    }
    // Bandwidth estimation also turns on pacing, which spreads each frame out over time.
    fn bandwidth(&self) -> Option<u32> {
        Some(rate::START)
    }

    fn releaser(&self) -> Box<dyn Fn() + Send> {
        let (platform, id) = (self.platform.clone(), self.id.clone());
        Box::new(move || platform.release_all(&id))
    }

    fn channel_open(&mut self, cx: &mut Cx, id: ChannelId, label: &str) -> bool {
        match label {
            "file" => {
                self.file_ch = Some(id);
                if let Some(mut ch) = cx.rtc.channel(id) {
                    ch.set_buffered_amount_low_threshold(channels::FILE_AHEAD / 4);
                }
                false
            }
            "move" => {
                self.lossy = Some(id);
                false
            }
            "input" if cx.control().is_none() => true,
            label => {
                if let Some(workspace) = &mut self.workspace {
                    if label != "control" { return workspace.channel_open(cx, id, label); }
                }
                cx.rtc.direct_api().close_data_channel(id);
                false
            }
        }
    }

    fn control_open(&mut self, cx: &mut Cx) {
        if let Some(workspace) = &mut self.workspace { workspace.control_open(cx); }
        self.tell_audience(cx);
        for m in [&self.displays_msg, &self.layout_msg, &self.desktop_msg].into_iter().flatten() {
            send(cx.rtc, cx.control(), m);
        }
        if self.capture_unavailable {
            send_message(cx.rtc, cx.control(), &channels::capture_status(false));
        }
        if self.workspace.is_none() {
            self.clipboard_do(cx, self.clip.start());
        }
    }

    fn channel_data(&mut self, cx: &mut Cx, mut d: ChannelData) -> bool {
        if self.file_ch == Some(d.id) {
            self.on_file_channel(cx.rtc, &d);
            return false;
        }
        let control = cx.control() == Some(d.id);
        if let Some(workspace) = &mut self.workspace {
            if !control && self.lossy != Some(d.id) {
                return workspace.channel_data(cx, d);
            }
            if control && !d.binary {
                match serde_json::from_slice(&d.data) {
                    Ok(Control::WorkspaceUnlock { password }) => {
                        use zeroize::Zeroize;
                        d.data.zeroize();
                        workspace.unlock(cx, password);
                        return false;
                    }
                    Ok(Control::Hello { .. }) => {
                        let was_authenticated = workspace.authenticated();
                        let ended = workspace.channel_data(cx, d);
                        if !ended && !was_authenticated && workspace.authenticated() {
                            // Unified browsers accept the clipboard state after the host hello.
                            self.clipboard_do(cx, self.clip.start());
                        }
                        return ended;
                    }
                    Ok(Control::Shells {}) if !d.binary => {
                        workspace.request_shells(cx, d.id, None);
                        return false;
                    }
                    Ok(Control::SetShell { seq, id }) if !d.binary => {
                        workspace.request_shells(cx, d.id, Some((seq, id)));
                        return false;
                    }
                    Ok(Control::EndTerminal { id }) if !d.binary => {
                        workspace.end_terminal(cx, id);
                        return false;
                    }
                    Ok(Control::TerminalGroup { .. }) => return workspace.channel_data(cx, d),
                    Ok(Control::OpenTerminalUrl { seq, id, url })
                        if !d.binary && !self.view_only && cx.active() && workspace.authenticated() =>
                    {
                        workspace.open_terminal_url(seq, id, url);
                        return false;
                    }
                    Ok(Control::DesktopVideo { seq, show }) if !d.binary => {
                        self.video_request(cx, seq, show);
                        return false;
                    }
                    _ => {}
                }
            }
        }
        match channels::incoming(&d.data) {
            Some(m) => self.on_message(cx, m, control),
            None => false,
        }
    }

    fn rtc_event(&mut self, cx: &mut Cx, e: Event) {
        if let Some(workspace) = &mut self.workspace {
            match e {
                Event::ChannelClose(id) => workspace.rtc_event(cx, Event::ChannelClose(id)),
                Event::ChannelBufferedAmountLow(id) if cx.control() == Some(id) => workspace.rtc_event(cx, Event::ChannelBufferedAmountLow(id)),
                _ => {}
            }
        }
        match e {
            Event::Connected => {
                self.connected = true;
                self.sound.negotiate(cx.rtc);
                self.update_sound(cx);
                self.platform.keyframe(&self.id);
            }
            Event::KeyframeRequest(_) => self.platform.keyframe(&self.id),
            Event::EgressBitrateEstimate(BweKind::Twcc { estimate, .. }) => {
                let estimate = estimate.as_u64().min(u64::from(u32::MAX)) as u32;
                self.feed_rate(cx, rate::Input::Estimate(estimate));
            }
            Event::ChannelBufferedAmountLow(id) if self.file_ch == Some(id) => self.files.flush(cx.rtc, self.file_ch),
            _ => {}
        }
    }

    fn platform(&mut self, cx: &mut Cx, e: PlatformEvent) {
        let e = match e {
            PlatformEvent::CaptureUpdate { session, generation, event }
                if session == self.id && generation == self.capture_generation && self.showing() => *event,
            PlatformEvent::CaptureUpdate { .. } => return,
            other => other,
        };
        match e {
            PlatformEvent::Frame(Bytes(data)) => self.write_frame(cx, data),
            PlatformEvent::Audio { data: Bytes(data), pts } => {
                if self.connected && cx.active() {
                    let started = cx.started();
                    self.sound.write(cx.rtc, started, pts, data);
                }
            }
            PlatformEvent::Capturing { list, current } => {
                if !self.showing() { return; }
                self.display = Some(current.id.clone());
                self.platform.pointer_display(&self.id, current.clone());
                let msg = serde_json::to_string(&channels::displays_message(&list, &current.id)).expect("displays serialize");
                send(cx.rtc, cx.control(), &msg);
                self.displays_msg = Some(msg);
            }
            PlatformEvent::EncodedSize { w, h, max_bitrate } => {
                cx.log(format_args!("encoding {w}x{h}, up to {} kbps", max_bitrate / 1000));
                self.feed_rate(cx, rate::Input::Ceiling(max_bitrate));
            }
            PlatformEvent::FileMessage(t) => {
                if let Some(id) = channels::transfer_ended(&t) {
                    self.clip.transfer_ended(&id);
                }
                self.files.push(t);
                self.files.flush(cx.rtc, self.file_ch);
            }
            PlatformEvent::FileData(Bytes(b)) => {
                self.files.push_bytes(b);
                self.files.flush(cx.rtc, self.file_ch);
            }
            PlatformEvent::ClipboardChanged { formats, text } => {
                let outs = self.clip.host_changed(formats, text);
                self.clipboard_do(cx, outs);
            }
            PlatformEvent::ClipboardAnnounced { gen, why } => {
                let outs = self.clip.announced(gen, why);
                self.clipboard_do(cx, outs);
            }
            PlatformEvent::ClipboardRender { gen, format, id } => {
                // A browser that cannot hear now (recovering) cannot answer: the paste gets nothing.
                let outs = if cx.active() { self.clip.render(gen, format, id) } else { self.clip.decline(gen, format, id) };
                self.clipboard_do(cx, outs);
            }
            PlatformEvent::ClipboardData { gen, format, id, text, html, size, .. } => {
                let outs = self.clip.read_done(gen, format, id, text, html, size);
                self.clipboard_do(cx, outs);
            }
            PlatformEvent::ClipboardFailed { gen, id, why } => {
                let outs = self.clip.read_failed(gen, id, why);
                self.clipboard_do(cx, outs);
            }
            e => {
                if let PlatformEvent::CaptureAvailable(available) = e {
                    if !self.showing() { return; }
                    if !available {
                        self.video_state(cx, DesktopVideoState::NoDisplay);
                    }
                    if !available {
                        self.platform.release_all(&self.id);
                        self.displays_msg = None;
                    }
                    self.capture_unavailable = !available;
                }
                if let Some((r, text)) = channels::browser_message(&e) {
                    let control = cx.control();
                    send(cx.rtc, if r { control } else { self.lossy.or(control) }, &text);
                    match e {
                        PlatformEvent::LayoutChanged { .. } => self.layout_msg = Some(text),
                        PlatformEvent::Desktop(_) => self.desktop_msg = Some(text),
                        _ => {}
                    }
                }
            }
        }
    }

    fn clip_share(&mut self, cx: &mut Cx, on: bool) {
        let outs = self.clip.set_share(on);
        self.clipboard_do(cx, outs);
    }

    fn sound(&mut self, cx: &mut Cx, on: bool) {
        // The initial offer opens this gate. Only a new connection can reopen it.
        self.sound.allowed &= on;
        self.update_sound(cx);
        if !on {
            if let Some(workspace) = &mut self.workspace {
                workspace.withdraw_sound(cx);
            }
        }
    }

    /// The accepted offer settles the payload type: capture and the encoder start now, at the
    /// offer's display and view, while ICE and DTLS are still being set up. Frames are written
    /// once connected, starting from a keyframe.
    fn after_output(&mut self, cx: &mut Cx) {
        if self.pt.is_some() {
            return;
        }
        let Some(p) = self.mid.and_then(|m| media::choose_payload(cx.rtc, m)) else { return };
        self.pt = Some(p);
        self.level = ProfileLevelId::from_sdp(&self.offer, *p).map_or(0, |id| id.level.idc);
        cx.log(format_args!("payload {}, level {}", *p, self.level));
        self.cleanup.started = true;
        self.platform.desk_claim(self.id.clone());
        if self.showing() { self.start_video(cx); }
    }

    /// What waits to be sent goes to the send rate, which holds the encoder while it drains
    /// (rate.rs) and says when to look again.
    fn before_wait(&mut self, cx: &mut Cx, queued: usize) -> Option<Instant> {
        let workspace = self.workspace.as_mut().and_then(|work| work.before_wait(cx, queued));
        if !self.showing() { return workspace; }
        let now = Instant::now();
        let rtp = self.mid.and_then(|mid| {
            let mut api = cx.rtc.direct_api();
            let info = api.stream_tx_by_mid(mid, None)?.queue_info()?;
            Some((info.byte_size(), info.first_unsent()))
        });
        let (rtp_bytes, oldest) = rtp.unwrap_or_default();
        let age = oldest.map_or(Duration::ZERO, |t| now.saturating_duration_since(t));
        self.feed_rate(cx, rate::Input::Queue { bytes: queued.saturating_add(rtp_bytes), oldest: age });
        self.rate.deadline(now).into_iter().chain(workspace).min()
    }

    fn after_event(&mut self, cx: &mut Cx) {
        self.files.flush(cx.rtc, self.file_ch);
    }
}
