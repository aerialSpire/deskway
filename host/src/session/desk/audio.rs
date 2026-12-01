//! The outgoing audio track and its session policy.

use std::time::{Duration, Instant};

use str0m::format::Codec;
use str0m::media::{Frequency, MediaTime, Mid, Pt};
use str0m::Rtc;

use crate::audio::{self, RATE};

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

    pub fn update(&mut self, elapsed: Duration) -> Option<bool> {
        let enabled = self.enabled();
        if enabled == self.clock.is_some() {
            return None;
        }
        self.clock = enabled.then(|| CaptureClock {
            offset: audio::samples(elapsed),
            last_pts: None,
        });
        Some(enabled)
    }

    pub fn bitrate(&self) -> u32 {
        if self.clock.is_some() {
            audio::BITRATE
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
            self.offset = audio::samples(elapsed).max(self.offset + last + 1) - pts;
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
    use str0m::config::DtlsCert;
    use str0m::crypto::{from_feature_flags, CryptoProvider};
    use str0m::media::{Direction, MediaKind};

    use str0m::net::Receive;
    use str0m::{Candidate, Event, Input, Output};
    use wire::control::Control;

    use super::super::Desk;
    use crate::platform::{Bytes, Call, DeskParams, Forward, PlatformEvent};
    use crate::session::{send_message, Answered, Cx, Peer, Role, Session};
    use crate::wake::Waker;

    #[derive(Default)]
    struct CaptureCalls(Mutex<Vec<bool>>);

    impl Forward for CaptureCalls {
        fn forward(&self, call: Call) {
            if let Call::Audio { on, .. } = call {
                self.0.lock().unwrap().push(on);
            }
        }
    }

    /// Connect two real str0m peers by delivering their datagrams directly.
    struct Link {
        now: Instant,
        session: Session<Desk>,
        host: Rtc,
        browser: Rtc,
        audio_frames: usize,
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

        fn packet(&mut self, packet: &[u8], pts: u64) {
            self.session.role.platform(
                &mut Cx {
                    rtc: &mut self.host,
                    peer: &mut self.session.peer,
                },
                PlatformEvent::Audio {
                    data: Bytes(packet.to_vec()),
                    pts,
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

    #[test]
    fn separate_opus_stream_sends_only_while_the_browser_wants_it() {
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
        let control = api.add_channel("input".into());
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
        let role = Desk::new(DeskParams {
            session: "desk".into(),
            offer: text.clone(),
            view: None,
            display: None,
            platform: capture.clone(),
            view_only: false,
            clip_share: false,
            sound: true,
            share,
        });
        let peer = Peer {
            session: "desk".into(),
            out: out.clone(),
            updates,
            established: false,
            machine: peer::state::Machine::new(now),
            control: None,
            release: role.releaser(),
            started: now,
        };
        let session = Session {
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
        };
        link.until(|link| link.session.peer.machine.active());
        assert!(capture.0.lock().unwrap().is_empty());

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
        let packet = &packet[..size];

        send_message(
            &mut link.browser,
            Some(control),
            &Control::Audio { on: true },
        );
        link.until(|_| *capture.0.lock().unwrap() == [true]);
        link.packet(packet, 0);
        link.until(|link| link.audio_frames == 1);

        send_message(
            &mut link.browser,
            Some(control),
            &Control::Audio { on: false },
        );
        link.until(|_| *capture.0.lock().unwrap() == [true, false]);
        // An already encoded frame that was queued before the stop must be dropped.
        link.packet(packet, 960);
        for _ in 0..50 {
            link.tick();
        }
        assert_eq!(link.audio_frames, 1);
        assert!(audio_mid("m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:1\r\n").is_none());
    }
}
