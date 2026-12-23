//! The desk role: a person's browser controlling the computer. It sends picture and sound, and hears
//! the browser's three channels: "control" (reliable, ordered: `Control`; the session's control
//! channel), "move" (neither: `Move`) and "file" (`File` and the bytes of transfers). The
//! clipboard and file transfers go both ways.

use std::sync::Arc;
use std::time::{Duration, Instant};

use str0m::bwe::{Bitrate, BweKind};
use str0m::channel::{ChannelData, ChannelId};
use str0m::media::{MediaTime, Mid, Pt};
use str0m::{Event, Rtc};

use crate::wake::Wake;
use crate::session::{send, send_message, Cx, SessionUpdate};
use crate::clipboard::{self, Act, Out};
use crate::platform::{Bytes, DeskParams as Params, Platform, PlatformEvent};
use crate::video::size::ProfileLevelId;
use wire::control::{Control, DeskCloseReason, RateStrategy, SendState};
use wire::types::View;
use crate::signal::DeskActivity;

mod audio;
pub(crate) mod channels;
mod media;
mod rate;

pub(super) use rate::START;

use channels::{FileQueue, Incoming};

/// The desktop capabilities this host announces in both hellos (signaling and control). A
/// view-only host takes no input and no files.
pub fn caps(view_only: bool) -> Vec<String> {
    let caps: &[&str] = if view_only { &[wire::caps::DESK, wire::caps::CLIPBOARD, wire::caps::REPROBE] }
        else { &[wire::caps::INPUT, wire::caps::DESK, wire::caps::CLIPBOARD, wire::caps::FILES, wire::caps::REPROBE] };
    caps.iter().map(|c| c.to_string()).collect()
}

const DESK_HOLD: Duration = Duration::from_secs(30);

pub(super) struct Desktop {
    params: Params,
    role: Option<Desk>,
    lossy: Option<ChannelId>,
    file: Option<ChannelId>,
    generation: u32,
    strategy: RateStrategy,
    requested: bool,
    pending_reply: Option<Control>,
    pending_layout: Option<PlatformEvent>,
}

impl Desktop {
    pub fn new(params: Params) -> Self {
        Self { params, role: None, lossy: None, file: None, generation: 0, strategy: RateStrategy::Standard,
            requested: false, pending_reply: None, pending_layout: None }
    }

    pub fn request(&mut self) { self.requested = true; }

    pub fn owns_desk(&self) -> bool { self.role.is_some() }

    // Only the latest seat state is valid. A close must supersede a grant still waiting for SCTP space.
    pub fn reply(&mut self, cx: &mut Cx, message: Control) {
        self.pending_reply = (!cx.try_send_control(&message)).then_some(message);
    }

    pub fn opened(&mut self, cx: &mut Cx, view: View, display: Option<String>, clip_share: bool, activity: DeskActivity) {
        self.reply(cx, Control::DeskOpened {});
        let fresh = self.role.is_none();
        let desk = self.role.get_or_insert_with(|| Desk::new(&self.params, activity, clip_share, self.generation));
        let View { w, h, max_w, max_h, fps } = view;
        desk.view = (w, h, max_w, max_h, fps);
        if display.is_some() { desk.display = display; }
        let restart = fresh || desk.held_until.take().is_some();
        desk.lossy = self.lossy;
        desk.file_ch = self.file;
        if !self.requested {
            self.close(cx);
            return;
        }
        if restart {
            desk.feed_rate(cx, rate::Input::Strategy(self.strategy));
            desk.start(cx);
        }
        if restart { desk.clipboard_do(cx, desk.clip.start()); }
        if let Some(layout) = self.pending_layout.take() { desk.platform(cx, layout); }
    }

    pub fn close(&mut self, cx: &mut Cx) {
        self.requested = false;
        if let Some(desk) = &mut self.role {
            if desk.hold(cx, Instant::now()) {
                cx.update(SessionUpdate::DeskHeld(self.params.session.clone()));
                self.reply(cx, Control::DeskClosed { reason: DeskCloseReason::Held, by: None });
            }
        }
    }

    pub fn end(&mut self) {
        if let Some(desk) = self.role.take() { self.generation = desk.capture_generation; }
    }

    pub fn channel_open(&mut self, cx: &mut Cx, id: ChannelId, label: &str) {
        if label == "move" && self.lossy.is_none() {
            self.lossy = Some(id);
            if let Some(desk) = &mut self.role { desk.lossy = Some(id); }
        } else if label == "file" && self.file.is_none() {
            self.file = Some(id);
            if let Some(desk) = &mut self.role { desk.file_ch = Some(id); }
            if let Some(mut ch) = cx.rtc.channel(id) { ch.set_buffered_amount_low_threshold(channels::FILE_AHEAD / 4); }
        } else {
            cx.rtc.direct_api().close_data_channel(id);
        }
    }

    pub fn channel_data(&mut self, cx: &mut Cx, d: &ChannelData) -> bool {
        let control = cx.control() == Some(d.id);
        if control && !d.binary {
            if let Ok(Control::RateStrategy { strategy }) = serde_json::from_slice(&d.data) { self.strategy = strategy; }
        }
        let file = self.file == Some(d.id);
        if !file && !control && self.lossy != Some(d.id) { return false; }
        if let Some(desk) = &mut self.role {
            if file {
                if cx.active() { desk.on_file_channel(cx.rtc, d); }
            } else if !d.binary {
                if let Some(message) = channels::incoming(&d.data) { desk.on_message(cx, message, control); }
            }
        }
        !control
    }

    pub fn rtc_event(&mut self, cx: &mut Cx, e: &Event) {
        if let Event::ChannelClose(id) = *e {
            if Some(id) == self.lossy {
                self.lossy = None;
                if let Some(desk) = &mut self.role { desk.lossy = None; }
            }
            if Some(id) == self.file {
                self.file = None;
                if let Some(desk) = &mut self.role { desk.file_ch = None; }
            }
        }
        if let Some(desk) = &mut self.role { desk.rtc_event(cx, e); }
    }

    pub fn platform(&mut self, cx: &mut Cx, event: PlatformEvent) {
        if let Some(desk) = &mut self.role { desk.platform(cx, event); }
        else if matches!(event, PlatformEvent::LayoutChanged { .. }) { self.pending_layout = Some(event); }
    }

    pub fn clip_share(&mut self, cx: &mut Cx, on: bool) {
        if let Some(desk) = &mut self.role { desk.clip_share(cx, on); }
    }

    pub fn sound(&mut self, cx: &mut Cx, on: bool) {
        self.params.sound &= on;
        if let Some(desk) = &mut self.role {
            desk.sound.allowed &= on;
            desk.update_sound(cx);
        }
    }

    pub fn releaser(&self) -> Box<dyn Fn() + Send> {
        let (platform, id) = (self.params.platform.clone(), self.params.session.clone());
        Box::new(move || platform.release_all(&id))
    }

    pub fn before_wait(&mut self, cx: &mut Cx, queued: usize) -> Option<Instant> {
        if let Some(reply) = self.pending_reply.take() { self.reply(cx, reply); }
        let retry = self.pending_reply.as_ref().map(|_| Instant::now() + Duration::from_millis(50));
        self.poll_desk(cx, queued).into_iter().chain(retry).min()
    }

    fn poll_desk(&mut self, cx: &mut Cx, queued: usize) -> Option<Instant> {
        let desk = self.role.as_mut()?;
        desk.files.flush(cx.rtc, desk.file_ch);
        if let Some(until) = desk.held_until {
            if until > Instant::now() { return Some(until); }
            cx.update(SessionUpdate::DeskRelease(self.params.session.clone()));
            self.end();
            return None;
        }
        desk.before_wait(cx, queued)
    }
}

struct Desk {
    id: String,
    offer: String,
    display: Option<String>,
    share: Option<Wake<bool>>,
    platform: Arc<dyn Platform>,
    view_only: bool,
    takes_files: bool,
    lossy: Option<ChannelId>,
    file_ch: Option<ChannelId>,
    clip: clipboard::Sync,
    input: crate::input::Decoder,
    files: FileQueue,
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
    needs_first_idr: bool,
    /// No display can be captured: input waits until one can.
    capture_unavailable: bool,
    held_until: Option<Instant>,
    activity: DeskActivity,
    capture_generation: u32,
    local_cursor: bool,
}

impl Desk {
    fn new(p: &Params, activity: DeskActivity, clip_share: bool, generation: u32) -> Self {
        Self {
            id: p.session.clone(), offer: p.offer.clone(), platform: p.platform.clone(), share: p.share.clone(),
            view_only: p.view_only, takes_files: p.takes_files, mid: media::video_mid(&p.offer), sound: audio::Sound::new(&p.offer, p.sound),
            display: None, lossy: None, file_ch: None, clip: clipboard::Sync::new(clip_share),
            input: crate::input::Decoder::default(), files: FileQueue::default(), pt: None, view: (0, 0, 0, 0, 0),
            level: 0, rate: rate::Rate::default(), needs_first_idr: true,
            capture_unavailable: false, held_until: None, activity,
            capture_generation: generation, local_cursor: false,
        }
    }

    fn showing(&self) -> bool { self.held_until.is_none() }

    fn start(&mut self, cx: &mut Cx) {
        self.pt = self.mid.and_then(|m| media::choose_payload(cx.rtc, m));
        self.level = self.pt.and_then(|p| ProfileLevelId::from_sdp(&self.offer, *p)).map_or(0, |id| id.level.idc);
        self.sound.negotiate(cx.rtc);
        if self.pt.is_some() { self.start_video(cx); }
        else { send_message(cx.rtc, cx.control(), &channels::capture_status(false)); }
        self.tell_audience(cx);
    }

    fn hold(&mut self, cx: &mut Cx, now: Instant) -> bool {
        if self.held_until.is_some() { return false; }
        self.held_until = Some(now + DESK_HOLD);
        self.activity.clear();
        self.platform.release_all(&self.id);
        self.update_sound(cx);
        self.platform.video_pause(&self.id);
        self.tell_audience(cx);
        true
    }

    fn start_video(&mut self, cx: &mut Cx) {
        let (w, h, max_w, max_h, fps) = self.view;
        self.needs_first_idr = true;
        self.capture_unavailable = false;
        self.capture_generation = self.capture_generation.wrapping_add(1);
        self.platform.video_start(self.id.clone(), self.capture_generation, crate::video::Constraints { w, h, max_w, max_h, fps, level: self.level }, self.display.clone(), self.rate.video(), self.rate.held());
        // A browser can request its cursor while the picture is paused. Each new
        // capture resets the platform cursor mode.
        if self.local_cursor {
            self.platform.local_cursor(&self.id, true);
        }
        self.update_sound(cx);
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
        // Nothing but clipboard answers reaches a computer only watched, or a device that takes no files.
        let refusal = if !self.takes_files { channels::refuse_file(&d.data, d.binary) } else { None };
        if let Some(refusal) = refusal {
            self.files.push(refusal);
            self.files.flush(rtc, self.file_ch);
        } else if d.binary {
            self.platform.file_data(&self.id, Bytes(d.data.to_vec()));
        } else if let Ok(text) = std::str::from_utf8(&d.data) {
            self.platform.file_message(&self.id, text.to_string());
        }
    }

    fn on_message(&mut self, cx: &mut Cx, m: Incoming, control: bool) {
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
            Incoming::Control(Control::RateStrategy { strategy }) if control => self.feed_rate(cx, rate::Input::Strategy(strategy)),
            Incoming::Control(Control::Reprobe {}) if control => self.feed_rate(cx, rate::Input::Reprobe),
            // Input (keys, sync, kc, moves) reaches the computer only while Active.
            m if self.showing() && !self.view_only && !self.capture_unavailable && cx.active() => {
                match m {
                    Incoming::Move(m) => {
                        self.activity.record(Instant::now());
                        self.input.pointer(m, &self.id, &*self.platform);
                    }
                    Incoming::Control(c) => {
                        if matches!(c, Control::Key { .. } | Control::Char { .. } | Control::Text { .. }
                            | Control::Button { .. } | Control::Wheel { .. } | Control::Touch { .. }) {
                            self.activity.record(Instant::now());
                        }
                        self.input.control(c, &self.id, &*self.platform);
                    }
                }
            }
            _ => {}
        }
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
                if let Some(share) = &self.share {
                    let _ = share.send(on);
                }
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
        if !self.showing() || !cx.rtc.is_connected() || (self.needs_first_idr && !crate::video::annexb::has_idr(&data)) {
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
                    send_message(cx.rtc, cx.control(), &channels::capture_status(true));
                }
            }
            Err(e) => eprintln!("video write failed: {e}"),
        }
    }
    fn rtc_event(&mut self, cx: &mut Cx, event: &Event) {
        match event {
            Event::KeyframeRequest(_) if self.showing() => self.platform.keyframe(&self.id),
            Event::PeerStats(stats) => self.feed_rate(cx, rate::Input::Link { loss: stats.egress_loss_fraction, rtt: stats.rtt }),
            Event::EgressBitrateEstimate(BweKind::Twcc { estimate, .. }) => {
                let estimate = estimate.as_u64().min(u64::from(u32::MAX)) as u32;
                self.feed_rate(cx, rate::Input::Estimate(estimate));
            }
            Event::ChannelBufferedAmountLow(id) if self.file_ch == Some(*id) => self.files.flush(cx.rtc, self.file_ch),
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
                if self.showing() && cx.active() {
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
                        self.platform.release_all(&self.id);
                    }
                    self.capture_unavailable = !available;
                }
                if let Some((r, text)) = channels::browser_message(&e) {
                    let control = cx.control();
                    send(cx.rtc, if r { control } else { self.lossy.or(control) }, &text);
                }
            }
        }
    }

    fn clip_share(&mut self, cx: &mut Cx, on: bool) {
        let outs = self.clip.set_share(on);
        self.clipboard_do(cx, outs);
    }

    /// What waits to be sent goes to the send rate, which holds the encoder while it drains
    /// (rate) and says when to look again.
    fn before_wait(&mut self, cx: &mut Cx, queued: usize) -> Option<Instant> {
        let now = Instant::now();
        let rtp = self.mid.and_then(|mid| {
            let mut api = cx.rtc.direct_api();
            let info = api.stream_tx_by_mid(mid, None)?.queue_info()?;
            Some((info.byte_size(), info.first_unsent()))
        });
        let (rtp_bytes, oldest) = rtp.unwrap_or_default();
        let age = oldest.map_or(Duration::ZERO, |t| now.saturating_duration_since(t));
        self.feed_rate(cx, rate::Input::Queue { bytes: queued.saturating_add(rtp_bytes), oldest: age });
        self.rate.deadline(now)
    }

}
