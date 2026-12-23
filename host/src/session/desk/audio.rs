//! The outgoing audio track and its session policy.

use std::time::{Duration, Instant};

use str0m::format::Codec;
use str0m::media::{Frequency, MediaTime, Mid, Pt};
use str0m::Rtc;

use crate::platform::{audio_samples, AUDIO_BITRATE, AUDIO_RATE as RATE};

pub(super) struct Sound {
    pub wanted: bool,
    pub allowed: bool,
    mid: Option<Mid>,
    payload: Option<Pt>,
    clock: Option<CaptureClock>,
}

impl Sound {
    pub fn new(offer: &str, allowed: bool) -> Self {
        Self {
            wanted: false,
            allowed,
            mid: audio_mid(offer),
            payload: None,
            clock: None,
        }
    }

    pub fn negotiate(&mut self, rtc: &mut Rtc) {
        self.payload = self.mid.and_then(|mid| {
            if !rtc.media(mid)?.direction().is_sending() {
                return None;
            }
            rtc.writer(mid)?
                .payload_params()
                .find(|p| p.spec().codec == Codec::Opus)
                .map(|p| p.pt())
        });
    }

    pub fn enabled(&self) -> bool {
        should_capture(self.wanted, self.allowed, self.payload.is_some())
    }

    pub fn update(&mut self, elapsed: Duration, capturing: bool) -> Option<bool> {
        let enabled = capturing && self.enabled();
        if enabled == self.clock.is_some() {
            return None;
        }
        self.clock = enabled.then(|| CaptureClock {
            offset: audio_samples(elapsed),
            last_pts: None,
        });
        Some(enabled)
    }

    pub fn bitrate(&self) -> u32 {
        if self.clock.is_some() {
            AUDIO_BITRATE
        } else {
            0
        }
    }

    pub fn write(&mut self, rtc: &mut Rtc, started: Instant, pts: u64, data: Vec<u8>) {
        let (Some(mid), Some(pt), Some(clock)) = (self.mid, self.payload, &mut self.clock) else {
            return;
        };
        if let Some(w) = rtc.writer(mid) {
            let now = Instant::now();
            let time = clock.time(pts, now - started);
            if let Err(e) = w.write(pt, now, time, data) {
                eprintln!("audio write failed: {e}");
            }
        }
    }
}

struct CaptureClock {
    offset: u64,
    last_pts: Option<u64>,
}

impl CaptureClock {
    fn time(&mut self, pts: u64, elapsed: Duration) -> MediaTime {
        if let Some(last) = self.last_pts.filter(|&last| pts <= last) {
            // The Windows agent can reconnect and start capture afresh within this session.
            self.offset = audio_samples(elapsed).max(self.offset + last + 1) - pts;
        }
        self.last_pts = Some(pts);
        media_time(self.offset + pts)
    }
}

fn should_capture(wanted: bool, allowed: bool, negotiated: bool) -> bool {
    wanted && allowed && negotiated
}

fn media_time(pts: u64) -> MediaTime {
    MediaTime::new(pts, Frequency::new(RATE).expect("nonzero sample rate"))
}

fn audio_mid(sdp: &str) -> Option<Mid> {
    let mut audio = false;
    for line in sdp.lines().map(str::trim) {
        if let Some(m) = line.strip_prefix("m=") {
            audio = m.starts_with("audio ");
        } else if let (true, Some(id)) = (audio, line.strip_prefix("a=mid:")) {
            return Some(Mid::from(id));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use str0m::change::{SdpAnswer, SdpOffer};
    use str0m::channel::ChannelId;
    use str0m::config::DtlsCert;
    use str0m::crypto::{from_feature_flags, CryptoProvider};
    use str0m::media::{Direction, MediaKind};

    use str0m::net::Receive;
    use str0m::{Candidate, Event, Input, Output};
    use wire::control::Control;

    use crate::platform::{Bytes, Call, DeskParams, Forward, PlatformEvent};
    use crate::session::{browser::Browser, send_message, Answered, Cx, Peer, Role, Session};
    use crate::wake::Waker;

    #[derive(Default)]
    struct CaptureCalls(Mutex<Vec<Call>>);

    impl Forward for CaptureCalls {
        fn forward(&self, call: Call) {
            if matches!(call, Call::Audio { .. } | Call::VideoStart { .. } | Call::VideoPause { .. } | Call::ReleaseAll { .. }) {
                self.0.lock().unwrap().push(call);
            }
        }
    }

    /// Connect two real str0m peers by delivering their datagrams directly.
    struct Link {
        now: Instant,
        session: Session<Browser>,
        host: Rtc,
        browser: Rtc,
        audio_frames: usize,
        desk_replies: Vec<Control>,
    }

    impl Link {
        fn tick(&mut self) {
            loop {
                match self.host.poll_output().unwrap() {
                    Output::Timeout(_) => break,
                    Output::Transmit(t) => self
                        .browser
                        .handle_input(Input::Receive(
                            self.now,
                            Receive::new(t.proto, t.source, t.destination, &t.contents).unwrap(),
                        ))
                        .unwrap(),
                    Output::Event(e) => {
                        self.session.on_rtc(&mut self.host, e);
                    }
                }
            }
            self.session.role.after_output(&mut Cx {
                rtc: &mut self.host,
                peer: &mut self.session.peer,
            });
            loop {
                match self.browser.poll_output().unwrap() {
                    Output::Timeout(_) => break,
                    Output::Transmit(t) => self
                        .host
                        .handle_input(Input::Receive(
                            self.now,
                            Receive::new(t.proto, t.source, t.destination, &t.contents).unwrap(),
                        ))
                        .unwrap(),
                    Output::Event(Event::MediaData(d)) if d.params.spec().codec == Codec::Opus => {
                        self.audio_frames += 1
                    }
                    Output::Event(Event::ChannelData(data)) if !data.binary => {
                        if let Ok(reply @ (Control::DeskOpened {} | Control::DeskClosed { .. })) = serde_json::from_slice(&data.data) {
                            self.desk_replies.push(reply);
                        }
                    }
                    Output::Event(_) => {}
                }
            }
            self.now += Duration::from_millis(10);
            self.host.handle_input(Input::Timeout(self.now)).unwrap();
            self.browser.handle_input(Input::Timeout(self.now)).unwrap();
        }

        fn until(&mut self, ready: impl Fn(&Self) -> bool) {
            for _ in 0..500 {
                if ready(self) {
                    return;
                }
                self.tick();
            }
            assert!(ready(self), "the link did not reach the expected state");
        }

        fn grant_desk(&mut self, control: ChannelId) -> crate::signal::DeskActivity {
            let view = wire::types::View { w: 800, h: 600, max_w: 800, max_h: 600, fps: 30 };
            send_message(&mut self.browser, Some(control), &Control::DeskOpen { view: view.clone(), display: None, force: None });
            for _ in 0..20 { self.tick(); }
            let activity = crate::signal::DeskActivity::default();
            self.session.role.desk_granted(&mut Cx { rtc: &mut self.host, peer: &mut self.session.peer },
                view, None, false, activity.clone());
            activity
        }

        fn packet(&mut self, generation: u32, packet: &[u8], pts: u64) {
            self.session.role.platform(
                &mut Cx {
                    rtc: &mut self.host,
                    peer: &mut self.session.peer,
                },
                PlatformEvent::CaptureUpdate {
                    session: "desk".into(),
                    generation,
                    event: Box::new(PlatformEvent::Audio { data: Bytes(packet.to_vec()), pts }),
                },
            );
        }
    }

    #[test]
    fn capture_requires_browser_want_host_permission_and_opus() {
        for bits in 0..8 {
            assert_eq!(
                should_capture(bits & 1 != 0, bits & 2 != 0, bits & 4 != 0),
                bits == 7
            );
        }
    }

    #[test]
    fn pts_uses_the_opus_clock() {
        assert_eq!(media_time(960).numer(), 960);
        assert_eq!(media_time(960).denom(), 48_000);
    }

    #[test]
    fn a_restarted_agent_keeps_the_stream_clock_moving_forward() {
        let mut clock = CaptureClock {
            offset: 100,
            last_pts: None,
        };
        assert_eq!(clock.time(960, Duration::from_millis(20)).numer(), 1060);
        assert_eq!(clock.time(0, Duration::from_millis(200)).numer(), 9600);
        assert_eq!(clock.time(960, Duration::from_millis(220)).numer(), 10560);
    }

    fn connect() -> (Link, Arc<CaptureCalls>, ChannelId) {
        connect_with_buffer(Rtc::builder().sctp_max_buffered_amount())
    }

    fn connect_with_buffer(bytes: usize) -> (Link, Arc<CaptureCalls>, ChannelId) {
        let provider = CryptoProvider::get_default().cloned().unwrap_or_else(from_feature_flags);
        let provider = Arc::new(provider);
        let now = Instant::now();
        let build_peer = || {
            let rcgen::CertifiedKey { cert, signing_key } =
                rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
            let cert = DtlsCert {
                certificate: cert.der().to_vec(),
                private_key: signing_key.serialize_der(),
            };
            Rtc::builder()
                .set_sctp_max_buffered_amount(bytes)
                .set_crypto_provider(provider.clone())
                .set_dtls_cert(cert)
                .build(now)
        };
        let mut browser = build_peer();
        let mut host = build_peer();
        browser.add_local_candidate(
            Candidate::host("192.0.2.1:4000".parse().unwrap(), "udp").unwrap(),
        );
        host.add_local_candidate(
            Candidate::host("192.0.2.2:4000".parse().unwrap(), "udp").unwrap(),
        );
        let mut api = browser.sdp_api();
        let control = api.add_channel("control".into());
        api.add_media(MediaKind::Video, Direction::RecvOnly, None, None, None);
        let mid = api.add_media(MediaKind::Audio, Direction::RecvOnly, None, None, None);
        let (offer, pending) = api.apply().unwrap();
        let text = offer.to_sdp_string();
        assert_eq!(audio_mid(&text), Some(mid));
        let answer = host
            .sdp_api()
            .accept_offer(SdpOffer::from_sdp_string(&text).unwrap())
            .unwrap()
            .to_sdp_string();
        let stream_id = |media: &str| -> String {
            let section = answer
                .split("\r\nm=")
                .find(|section| section.starts_with(media))
                .unwrap();
            section
                .lines()
                .find_map(|line| line.strip_prefix("a=msid:"))
                .unwrap()
                .split_whitespace()
                .next()
                .unwrap()
                .into()
        };
        assert_ne!(stream_id("audio "), stream_id("video "));
        assert!(answer.contains("opus/48000/2"), "{answer}");
        browser
            .sdp_api()
            .accept_answer(pending, SdpAnswer::from_sdp_string(&answer).unwrap())
            .unwrap();
        let capture = Arc::new(CaptureCalls::default());
        let (share, _shares) = Waker::default().channel();
        let (out, _sent) = Waker::default().channel();
        let (updates, _heard) = Waker::default().channel();
        let role = Browser::new("desk".into(), None, std::sync::mpsc::channel().0,
            vec![Control::Hello { version: wire::PROTOCOL_VERSION, caps: vec![wire::caps::AUDIO.into()] }],
            Some(DeskParams { session: "desk".into(), offer: text.clone(), platform: capture.clone(),
                view_only: false, takes_files: true, sound: true, share: Some(share) }), None);
        let peer = Peer {
            session: "desk".into(),
            out: out.clone(),
            updates,
            established: false,
            machine: peer::state::Machine::new(now),
            control: None,
            release: role.releaser(),
            started: now,
            lost_at: None,
        };
        let session = Session {
            reported_here: false,
            id: "desk".into(),
            offer: text,
            answered: Answered {
                epoch: 0,
                text: answer,
            },
            out,
            sign: Box::new(|_, _| unreachable!()),
            greeting: Vec::new(),
            peer,
            role,
        };
        let mut link = Link {
            now,
            host,
            browser,
            session,
            audio_frames: 0,
            desk_replies: Vec::new(),
        };
        link.until(|link| link.session.peer.machine.active());
        send_message(&mut link.browser, Some(control), &Control::Hello { version: wire::PROTOCOL_VERSION, caps: Vec::new() });
        for _ in 0..20 { link.tick(); }
        (link, capture, control)
    }

    #[cfg(desktop_host)]
    fn opus_packet() -> Vec<u8> {
        let mut encoder = opusic_c::Encoder::new(
            opusic_c::Channels::Stereo,
            opusic_c::SampleRate::Hz48000,
            opusic_c::Application::Audio,
        )
        .unwrap();
        let pcm: Vec<_> = (0..1920)
            .map(|i| ((i / 2) as f32 * 0.1).sin() * 0.1)
            .collect();
        let mut packet = [0; 1275];
        let size = encoder.encode_float_to_slice(&pcm, &mut packet).unwrap();
        packet[..size].to_vec()
    }

    #[cfg(desktop_host)]
    #[test]
    fn separate_opus_stream_sends_only_while_the_browser_wants_it() {
        let (mut link, capture, control) = connect();
        link.grant_desk(control);
        let sound_calls = || capture.0.lock().unwrap().iter().filter_map(|call| match call {
            Call::Audio { on, .. } => Some(*on),
            _ => None,
        }).collect::<Vec<_>>();
        assert!(sound_calls().is_empty());

        let packet = opus_packet();
        send_message(
            &mut link.browser,
            Some(control),
            &Control::Audio { on: true },
        );
        link.until(|_| sound_calls() == [true]);
        link.packet(1, &packet, 0);
        link.until(|link| link.audio_frames == 1);

        send_message(
            &mut link.browser,
            Some(control),
            &Control::Audio { on: false },
        );
        link.until(|_| sound_calls() == [true, false]);
        // An already encoded frame that was queued before the stop must be dropped.
        link.packet(1, &packet, 960);
        for _ in 0..50 {
            link.tick();
        }
        assert_eq!(link.audio_frames, 1);
        assert!(audio_mid("m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:1\r\n").is_none());
    }

    #[test]
    fn a_full_control_channel_delivers_only_the_latest_seat_reply_when_writable() {
        let (mut link, _, _) = connect_with_buffer(4096);
        let control = link.session.peer.control.unwrap();
        let mut channel = link.host.channel(control).unwrap();
        assert!(channel.write(true, &[0; 4096]).unwrap());
        assert!(!channel.write(false, br#"{"t":"desk-opened"}"#).unwrap());
        let mut cx = Cx { rtc: &mut link.host, peer: &mut link.session.peer };
        link.session.role.desk_message(&mut cx, Control::DeskOpened {});
        link.session.role.desk_message(&mut cx, Control::DeskClosed { reason: wire::control::DeskCloseReason::Taken, by: None });
        assert!(link.session.role.before_wait(&mut cx, 0).is_some());
        for _ in 0..500 {
            link.tick();
            link.session.role.before_wait(&mut Cx { rtc: &mut link.host, peer: &mut link.session.peer }, 0);
            if !link.desk_replies.is_empty() { break; }
        }
        assert!(matches!(link.desk_replies.as_slice(), [Control::DeskClosed { reason: wire::control::DeskCloseReason::Taken, .. }]));
    }

    #[cfg(desktop_host)]
    #[test]
    fn holding_the_desk_stops_capture_and_resume_rejects_old_frames() {
        let (mut link, capture, control) = connect();
        assert!(capture.0.lock().unwrap().is_empty());
        let activity = link.grant_desk(control);
        send_message(&mut link.browser, Some(control), &Control::Audio { on: true });
        link.until(|_| capture.0.lock().unwrap().len() == 2);
        let packet = opus_packet();
        link.packet(1, &packet, 0);
        link.until(|link| link.audio_frames == 1);

        let input = Instant::now();
        activity.record(input);
        assert!(activity.recent(input));
        send_message(&mut link.browser, Some(control), &Control::DeskClose {});
        link.until(|_| capture.0.lock().unwrap().len() == 5);
        assert!(!activity.recent(input), "the next device can take the held seat without asking");
        assert!(matches!(&capture.0.lock().unwrap()[2..], [
            Call::ReleaseAll { .. }, Call::Audio { on: false, .. }, Call::VideoPause { .. },
        ]));
        let deadline = link.session.role.before_wait(&mut Cx { rtc: &mut link.host, peer: &mut link.session.peer }, 0).unwrap();
        assert!((Duration::from_secs(29)..=super::super::DESK_HOLD).contains(&deadline.saturating_duration_since(Instant::now())));
        link.packet(1, &packet, 960);
        for _ in 0..50 { link.tick(); }
        assert_eq!(link.audio_frames, 1);

        link.grant_desk(control);
        link.until(|_| capture.0.lock().unwrap().len() == 7);
        assert!(matches!(&capture.0.lock().unwrap()[5..], [
            Call::VideoStart { generation: 2, .. }, Call::Audio { on: true, .. },
        ]));
        link.packet(1, &packet, 1920);
        for _ in 0..50 { link.tick(); }
        assert_eq!(link.audio_frames, 1);
        link.packet(2, &packet, 0);
        link.until(|link| link.audio_frames == 2);
    }
}
