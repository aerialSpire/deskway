//! The video socket: the codec id, then a 12-byte session packet whenever capture restarts
//! (rotation, a reset) and media packets with a 12-byte header (flags and PTS in a u64, the size
//! in a u32). MediaCodec hands H.264 out in Annex B, with SPS/PPS in a config packet of their
//! own; the assembler puts them in front of the next key frame, so every key frame delivered
//! can start a decoder.

use std::io::{self, Read};

use anyhow::{bail, ensure, Result};

/// `"h264"`.
pub(crate) const CODEC_H264: u32 = 0x6832_3634;
const FLAG_SESSION: u64 = 1 << 63;
const FLAG_CONFIG: u64 = 1 << 62;
const FLAG_KEY: u64 = 1 << 61;
const PTS_MASK: u64 = FLAG_KEY - 1;
/// A 4K key frame at a high bitrate stays well below this.
const MAX_PACKET: usize = 32 << 20;

/// One H.264 access unit in Annex B.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccessUnit {
    pub data: Vec<u8>,
    /// Microseconds, from the device's encoder.
    pub pts_us: u64,
    /// An IDR with SPS/PPS in front.
    pub key: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Packet {
    Session { width: u32, height: u32 },
    Media { config: bool, key: bool, pts_us: u64, data: Vec<u8> },
}

/// The codec id at the start of the stream. The server writes 0 when it disables video and 1
/// when its configuration failed.
pub(crate) fn read_codec(r: &mut impl Read) -> Result<()> {
    let mut id = [0u8; 4];
    r.read_exact(&mut id)?;
    match u32::from_be_bytes(id) {
        CODEC_H264 => Ok(()),
        0 => bail!("the device could not capture its screen"),
        1 => bail!("the scrcpy server could not be configured"),
        other => bail!("unexpected video codec {other:#010x}"),
    }
}

/// The next packet, or `None` when the stream ends between packets.
pub(crate) fn read_packet(r: &mut impl Read) -> Result<Option<Packet>> {
    let mut header = [0u8; 12];
    match r.read_exact(&mut header[..1]) {
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        result => result?,
    }
    r.read_exact(&mut header[1..])?;
    let word = u64::from_be_bytes(header[..8].try_into().unwrap());
    let last = u32::from_be_bytes(header[8..].try_into().unwrap());
    if word & FLAG_SESSION != 0 {
        return Ok(Some(Packet::Session { width: (word & 0xffff_ffff) as u32, height: last }));
    }
    let size = last as usize;
    ensure!(size <= MAX_PACKET, "video packet of {size} bytes");
    let mut data = vec![0u8; size];
    r.read_exact(&mut data)?;
    Ok(Some(Packet::Media { config: word & FLAG_CONFIG != 0, key: word & FLAG_KEY != 0, pts_us: word & PTS_MASK, data }))
}

/// Whether Annex B `data` has a NAL unit of `kind` (7: SPS, 5: IDR slice).
pub(crate) fn has_nal(data: &[u8], kind: u8) -> bool {
    data.windows(4).any(|w| w[..3] == [0, 0, 1] && w[3] & 0x1f == kind)
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Output {
    /// A capture session started at this size; the next unit is a key frame.
    Size { width: u32, height: u32 },
    Unit(AccessUnit),
}

/// Turns packets into self-contained access units.
pub(crate) struct Assembler {
    config: Vec<u8>,
    /// Nothing but a key frame may follow a new session.
    need_key: bool,
}

impl Default for Assembler {
    fn default() -> Self {
        Self { config: Vec::new(), need_key: true }
    }
}

impl Assembler {
    pub(crate) fn push(&mut self, packet: Packet) -> Option<Output> {
        match packet {
            Packet::Session { width, height } => {
                self.config.clear();
                self.need_key = true;
                Some(Output::Size { width, height })
            }
            Packet::Media { config: true, data, .. } => {
                self.config = data;
                None
            }
            Packet::Media { key: true, pts_us, data, .. } => {
                let data = if has_nal(&data, 7) {
                    data
                } else if self.config.is_empty() {
                    // Cannot start a decoder; wait for a key frame that can.
                    return None;
                } else {
                    [&self.config[..], &data].concat()
                };
                self.need_key = false;
                Some(Output::Unit(AccessUnit { data, pts_us, key: true }))
            }
            Packet::Media { pts_us, data, .. } => {
                (!self.need_key).then_some(Output::Unit(AccessUnit { data, pts_us, key: false }))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPS_PPS: &[u8] = &[0, 0, 0, 1, 0x67, 0x64, 0, 0x1f, 0, 0, 0, 1, 0x68, 0xee];
    const IDR: &[u8] = &[0, 0, 0, 1, 0x65, 0x88, 0x84];
    const P: &[u8] = &[0, 0, 0, 1, 0x41, 0x9a];

    fn media_header(flags: u64, pts: u64, size: u32) -> Vec<u8> {
        [(flags | pts).to_be_bytes().to_vec(), size.to_be_bytes().to_vec()].concat()
    }

    #[test]
    fn the_codec_id_must_be_h264() {
        assert!(read_codec(&mut &b"h264"[..]).is_ok());
        assert_eq!(read_codec(&mut &[0u8, 0, 0, 0][..]).unwrap_err().to_string(), "the device could not capture its screen");
        assert_eq!(read_codec(&mut &[0u8, 0, 0, 1][..]).unwrap_err().to_string(), "the scrcpy server could not be configured");
        assert!(read_codec(&mut &b"h265"[..]).is_err());
    }

    #[test]
    fn packets_follow_the_pinned_layout() {
        // Session packet: MSB set, client-resized bit in byte 3, width and height.
        let session = [0x80, 0, 0, 1, 0, 0, 0x04, 0x38, 0, 0, 0x09, 0x60];
        assert_eq!(read_packet(&mut &session[..]).unwrap(), Some(Packet::Session { width: 1080, height: 2400 }));

        let mut stream = media_header(FLAG_CONFIG, 0, SPS_PPS.len() as u32);
        stream.extend(SPS_PPS);
        stream.extend(media_header(FLAG_KEY, 0x1234_5678_9abc, IDR.len() as u32));
        stream.extend(IDR);
        stream.extend(media_header(0, PTS_MASK, P.len() as u32));
        stream.extend(P);
        let mut r = &stream[..];
        assert_eq!(read_packet(&mut r).unwrap(), Some(Packet::Media { config: true, key: false, pts_us: 0, data: SPS_PPS.to_vec() }));
        assert_eq!(read_packet(&mut r).unwrap(), Some(Packet::Media { config: false, key: true, pts_us: 0x1234_5678_9abc, data: IDR.to_vec() }));
        assert_eq!(read_packet(&mut r).unwrap(), Some(Packet::Media { config: false, key: false, pts_us: PTS_MASK, data: P.to_vec() }));
        assert_eq!(read_packet(&mut r).unwrap(), None);

        assert!(read_packet(&mut &media_header(0, 0, 4)[..]).is_err(), "cut in the data");
        assert!(read_packet(&mut &session[..5]).is_err(), "cut in the header");
        assert!(read_packet(&mut &media_header(0, 0, u32::MAX)[..]).is_err(), "too large");
    }

    fn media(config: bool, key: bool, pts_us: u64, data: &[u8]) -> Packet {
        Packet::Media { config, key, pts_us, data: data.to_vec() }
    }

    #[test]
    fn config_is_merged_into_every_key_frame() {
        let mut a = Assembler::default();
        assert_eq!(a.push(Packet::Session { width: 1080, height: 2400 }), Some(Output::Size { width: 1080, height: 2400 }));
        assert_eq!(a.push(media(false, false, 1, P)), None, "nothing before the first key frame");
        assert_eq!(a.push(media(true, false, 0, SPS_PPS)), None);
        let first = AccessUnit { data: [SPS_PPS, IDR].concat(), pts_us: 2, key: true };
        assert_eq!(a.push(media(false, true, 2, IDR)), Some(Output::Unit(first.clone())));
        assert!(has_nal(&first.data, 7) && has_nal(&first.data, 5));
        assert_eq!(a.push(media(false, false, 3, P)), Some(Output::Unit(AccessUnit { data: P.to_vec(), pts_us: 3, key: false })));
        // A later key frame (a sync frame request) without config gets the same SPS/PPS.
        assert_eq!(a.push(media(false, true, 4, IDR)), Some(Output::Unit(AccessUnit { data: [SPS_PPS, IDR].concat(), pts_us: 4, key: true })));
    }

    #[test]
    fn a_new_session_needs_new_config_and_a_key_frame() {
        let mut a = Assembler::default();
        a.push(media(true, false, 0, SPS_PPS));
        a.push(media(false, true, 1, IDR));
        assert_eq!(a.push(Packet::Session { width: 2400, height: 1080 }), Some(Output::Size { width: 2400, height: 1080 }));
        assert_eq!(a.push(media(false, false, 2, P)), None, "old-session frames are dropped");
        assert_eq!(a.push(media(false, true, 3, IDR)), None, "a key frame without the new session's SPS/PPS");
        let sps2 = [0, 0, 0, 1, 0x67, 0x42, 0, 0, 0, 1, 0x68, 0xce];
        a.push(media(true, false, 0, &sps2));
        assert_eq!(a.push(media(false, true, 4, IDR)), Some(Output::Unit(AccessUnit { data: [&sps2[..], IDR].concat(), pts_us: 4, key: true })));
    }

    #[test]
    fn a_key_frame_with_its_own_sps_is_kept_as_is() {
        let mut a = Assembler::default();
        let unit = [SPS_PPS, IDR].concat();
        assert_eq!(a.push(media(false, true, 5, &unit)), Some(Output::Unit(AccessUnit { data: unit, pts_us: 5, key: true })));
    }
}
