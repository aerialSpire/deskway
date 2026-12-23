//! What an H.264 access unit holds (Annex B byte stream, as every encoder here returns it).

const IDR: u8 = 5;

/// The NAL unit types in `au`, in order.
fn nal_types(au: &[u8]) -> impl Iterator<Item = u8> + '_ {
    // Every NAL unit follows a 00 00 01 start code (a four-byte 00 00 00 01 ends the same way).
    au.windows(4).filter(|w| w[..3] == [0, 0, 1]).map(|w| w[3] & 0x1f)
}

/// Whether `au` is a key frame.
pub fn has_idr(au: &[u8]) -> bool {
    nal_types(au).any(|t| t == IDR)
}

/// Whether a viewer can start decoding at `au`: an IDR picture with SPS and PPS before it.
#[cfg(any(target_os = "android", test))]
pub fn starts_stream(au: &[u8]) -> bool {
    const SPS: u8 = 7;
    const PPS: u8 = 8;
    let (mut sps, mut pps) = (false, false);
    for t in nal_types(au) {
        match t {
            SPS => sps = true,
            PPS => pps = true,
            IDR => return sps && pps,
            _ => {}
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPS_NAL: &[u8] = &[0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f];
    const PPS_NAL: &[u8] = &[0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80];
    const IDR_NAL: &[u8] = &[0, 0, 1, 0x65, 0x88, 0x84];
    const P_NAL: &[u8] = &[0, 0, 0, 1, 0x41, 0x9a];

    #[test]
    fn a_key_frame_is_told_by_its_idr() {
        assert!(has_idr(&[SPS_NAL, PPS_NAL, IDR_NAL].concat()) && has_idr(IDR_NAL));
        assert!(!has_idr(P_NAL) && !has_idr(&[0, 0, 1, 0x67, 0, 0, 1, 0x41, 0x65]) && !has_idr(&[0, 0, 1]));
    }

    #[test]
    fn only_an_idr_after_its_parameter_sets_starts_a_stream() {
        let au = |parts: &[&[u8]]| parts.concat();
        assert!(starts_stream(&au(&[SPS_NAL, PPS_NAL, IDR_NAL])));
        assert!(!starts_stream(&au(&[IDR_NAL])), "no parameter sets");
        assert!(!starts_stream(&au(&[PPS_NAL, IDR_NAL])), "no SPS");
        assert!(!starts_stream(&au(&[IDR_NAL, SPS_NAL, PPS_NAL])), "parameter sets after the picture");
        assert!(!starts_stream(&au(&[SPS_NAL, PPS_NAL, P_NAL])), "not an IDR");
        assert!(!starts_stream(&[]));
    }
}
