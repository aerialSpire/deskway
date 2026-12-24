# Cisco's OpenH264 binary

The optional virtual desktop of the Linux host encodes H.264 with Cisco's prebuilt OpenH264
library. It is not part of any Deskway release: each computer downloads it from Cisco
(`https://ciscobinary.openh264.org/`) when its virtual desktop first starts, and the host checks
the checksums pinned in `host/src/platform/linux/openh264.rs` before it uses it.

| File | SHA-256 of the download (`.bz2`) | SHA-256 of the library |
|---|---|---|
| `libopenh264-2.7.0-linux64.8.so` | `44ad0dd2c5af2bac84d26f89f2eb4e268708b8739323d15d33837f7221ce4980` | `1522f873a482923c5ec018a4415e1866898197528828c50f90fd300c94620df3` |
| `libopenh264-2.7.0-linux-arm64.8.so` | `74c7a1d02003d80daf2b4bc7bbb02f73e5548debd4c158b495e1f83d80ebd136` | `9ac664b0154fd0868491c2a904397b8a05779874c0603b8b1f16ad15de1ffd82` |

`BINARY_LICENSE.txt` is Cisco's licence for that binary, as published at
`http://www.openh264.org/BINARY_LICENSE.txt`. Its conditions ask that the text
"OpenH264 Video Codec provided by Cisco Systems, Inc." is shown where the person controls the
binary's use, and that the licence text is reproduced where licensing information is presented.

OpenH264 Video Codec provided by Cisco Systems, Inc.
