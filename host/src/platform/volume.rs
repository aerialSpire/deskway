//! What kind of volume a file system is, from its name, and which mount holds a path in Linux's mount table.
//! Pure, so every platform's tests cover it.

use wire::file_manager::VolumeKind;

/// The kind of a volume by its file system's name: network shares and optical discs; the rest are local.
pub fn kind_of(system: &str) -> VolumeKind {
    let system = system.to_ascii_lowercase();
    let base = system.strip_prefix("fuse.").unwrap_or(&system);
    const NETWORK: &[&str] = &["nfs", "nfs4", "cifs", "smb", "smb2", "smb3", "smbfs", "afpfs", "webdav", "davfs", "9p", "afs", "ceph", "glusterfs", "sshfs", "rclone"];
    const OPTICAL: &[&str] = &["iso9660", "cd9660", "udf", "cdfs"];
    if NETWORK.contains(&base) { VolumeKind::Network } else if OPTICAL.contains(&base) { VolumeKind::Optical } else { VolumeKind::Local }
}

/// The file system of the mount that holds `path`, read from `/proc/self/mountinfo`: the longest mount point that
/// leads to it. Mount points escape space, tab, newline and backslash as octal.
#[cfg(any(target_os = "linux", target_os = "android", test))]
pub fn mount_system(mountinfo: &str, path: &[u8]) -> Option<String> {
    let mut best: Option<(usize, &str)> = None;
    for line in mountinfo.lines() {
        let Some((fields, rest)) = line.split_once(" - ") else { continue };
        let (Some(point), Some(system)) = (fields.split(' ').nth(4), rest.split(' ').next()) else { continue };
        let point = unescape(point);
        let holds = path == point.as_slice()
            || (path.starts_with(&point) && (point.ends_with(b"/") || path.get(point.len()) == Some(&b'/')));
        if holds && best.is_none_or(|(length, _)| point.len() >= length) {
            best = Some((point.len(), system));
        }
    }
    best.map(|(_, system)| system.to_owned())
}

#[cfg(any(target_os = "linux", target_os = "android", test))]
fn unescape(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let octal = bytes.get(i + 1..i + 4).filter(|digits| bytes[i] == b'\\' && digits.iter().all(|d| (b'0'..=b'7').contains(d)));
        match octal {
            Some(digits) => {
                out.push(digits.iter().fold(0u8, |value, d| value.wrapping_mul(8) + (d - b'0')));
                i += 4;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const TABLE: &str = "\
22 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw
40 22 0:35 / /home rw,relatime shared:20 - btrfs /dev/sda3 rw
41 22 0:36 / /mnt/team\\040share rw,relatime shared:21 - cifs //nas/team rw
42 22 0:37 / /media/disc rw shared:22 - iso9660 /dev/sr0 ro
43 40 0:38 / /home/lin/remote rw shared:23 - fuse.sshfs lin@box: rw
";

    #[test]
    fn a_path_takes_the_file_system_of_its_longest_mount() {
        for (path, system) in [
            ("/", "ext4"), ("/etc/hosts", "ext4"), ("/home", "btrfs"), ("/home/lin", "btrfs"),
            ("/homework", "ext4"), ("/mnt/team share/plan.txt", "cifs"), ("/home/lin/remote/x", "fuse.sshfs"),
        ] {
            assert_eq!(mount_system(TABLE, path.as_bytes()).as_deref(), Some(system), "{path}");
        }
        assert_eq!(mount_system("", b"/"), None);
        assert_eq!(mount_system("broken line\n22 1 8:2 / / rw - ext4 /dev/sda2 rw", b"/x").as_deref(), Some("ext4"));
    }

    #[test]
    fn file_systems_name_their_kind() {
        for (system, kind) in [
            ("ext4", VolumeKind::Local), ("NTFS", VolumeKind::Local), ("apfs", VolumeKind::Local), ("exFAT", VolumeKind::Local),
            ("cifs", VolumeKind::Network), ("nfs4", VolumeKind::Network), ("fuse.sshfs", VolumeKind::Network), ("smbfs", VolumeKind::Network),
            ("iso9660", VolumeKind::Optical), ("cd9660", VolumeKind::Optical), ("UDF", VolumeKind::Optical),
        ] {
            assert_eq!(kind_of(system), kind, "{system}");
        }
    }
}
