//! Files over the `sync:` service. Each request is a 4-byte id, a little-endian u32 length and
//! the data; replies use the same framing. Devices with `stat_v2`/`ls_v2` (Android 8/11 and
//! later) report 64-bit sizes and follow symlinks on stat; older ones use the v1 records.

use std::io::{Read, Write};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{bail, ensure, Context, Result};

use crate::quote::quote;
use crate::server::Device;
use crate::stream::{Limit, Stream, TRANSFER_STALL};

/// adbd's largest DATA chunk.
const MAX_CHUNK: usize = 64 * 1024;
const MAX_PATH: usize = 1024;
const ENOENT: u32 = 2;
const ENOTDIR: u32 = 20;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileKind {
    File,
    Directory,
    Symlink,
    Other,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stat {
    pub kind: FileKind,
    /// Permission bits (`0o7777`).
    pub permissions: u32,
    pub size: u64,
    /// Seconds since the Unix epoch.
    pub mtime: i64,
}

impl Stat {
    fn from_mode(mode: u32, size: u64, mtime: i64) -> Self {
        let kind = match mode & 0o170000 {
            0o100000 => FileKind::File,
            0o040000 => FileKind::Directory,
            0o120000 => FileKind::Symlink,
            _ => FileKind::Other,
        };
        Stat { kind, permissions: mode & 0o7777, size, mtime }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub stat: Stat,
}

fn request(id: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(8 + data.len());
    bytes.extend_from_slice(id);
    bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(data);
    bytes
}

fn checked_path(path: &str) -> Result<&[u8]> {
    ensure!(!path.is_empty() && path.len() <= MAX_PATH && !path.contains('\0'), "invalid device path");
    Ok(path.as_bytes())
}

fn read_array<const N: usize>(r: &mut impl Read) -> Result<[u8; N]> {
    let mut bytes = [0u8; N];
    r.read_exact(&mut bytes).context("the device closed the file transfer")?;
    Ok(bytes)
}

/// Little-endian fields of a fixed record.
struct Fields<'a>(&'a [u8]);

impl Fields<'_> {
    fn u32(&mut self) -> u32 {
        let (value, rest) = self.0.split_at(4);
        self.0 = rest;
        u32::from_le_bytes(value.try_into().unwrap())
    }

    fn u64(&mut self) -> u64 {
        let (value, rest) = self.0.split_at(8);
        self.0 = rest;
        u64::from_le_bytes(value.try_into().unwrap())
    }
}

/// The text after `FAIL`.
fn read_failure(r: &mut impl Read) -> Result<String> {
    let length = u32::from_le_bytes(read_array(r)?) as usize;
    ensure!(length <= MAX_CHUNK, "sync failure of {length} bytes");
    let mut text = vec![0u8; length];
    r.read_exact(&mut text)?;
    Ok(String::from_utf8_lossy(&text).into_owned())
}

/// v1 record after the id: mode, size, mtime (u32 each).
fn parse_v1(record: &[u8; 12]) -> (u32, u64, i64) {
    let mut f = Fields(record);
    (f.u32(), f.u32() as u64, f.u32() as i64)
}

/// v2 record after the id: error, dev, ino, mode, nlink, uid, gid, size, atime, mtime, ctime.
fn parse_v2(record: &[u8; 68]) -> (u32, Stat) {
    let mut f = Fields(record);
    let error = f.u32();
    let (_dev, _ino) = (f.u64(), f.u64());
    let mode = f.u32();
    let (_nlink, _uid, _gid) = (f.u32(), f.u32(), f.u32());
    let size = f.u64();
    let _atime = f.u64();
    let mtime = f.u64() as i64;
    (error, Stat::from_mode(mode, size, mtime))
}

/// One `sync:` connection.
struct Sync<S: Write> {
    stream: S,
    v2_stat: bool,
    v2_list: bool,
}

impl<S: Read + Write> Sync<S> {
    fn stat(&mut self, path: &str) -> Result<Option<Stat>> {
        let path = checked_path(path)?;
        let id = if self.v2_stat { b"STA2" } else { b"STAT" };
        self.stream.write_all(&request(id, path))?;
        ensure!(&read_array::<4>(&mut self.stream)? == id, "unexpected stat reply");
        if self.v2_stat {
            return match parse_v2(&read_array(&mut self.stream)?) {
                (0, stat) => Ok(Some(stat)),
                (ENOENT | ENOTDIR, _) => Ok(None),
                (errno, _) => bail!("stat failed with errno {errno}"),
            };
        }
        // v1 reports a missing file (or any error) as all zeroes.
        let (mode, size, mtime) = parse_v1(&read_array(&mut self.stream)?);
        Ok((mode != 0).then(|| Stat::from_mode(mode, size, mtime)))
    }

    fn list(&mut self, path: &str) -> Result<Vec<Entry>> {
        let path = checked_path(path)?;
        let (id, dent) = if self.v2_list { (b"LIS2", b"DNT2") } else { (b"LIST", b"DENT") };
        self.stream.write_all(&request(id, path))?;
        let mut entries = Vec::new();
        loop {
            let reply = read_array::<4>(&mut self.stream)?;
            let (stat, name_length) = if self.v2_list {
                let record = read_array::<72>(&mut self.stream)?;
                let (error, stat) = parse_v2(record[..68].try_into().unwrap());
                ensure!(error == 0 || &reply != dent, "list entry failed with errno {error}");
                (stat, Fields(&record[68..]).u32())
            } else {
                let record = read_array::<16>(&mut self.stream)?;
                let (mode, size, mtime) = parse_v1(record[..12].try_into().unwrap());
                (Stat::from_mode(mode, size, mtime), Fields(&record[12..]).u32())
            };
            match &reply {
                b"DONE" => return Ok(entries),
                r if r == dent => {
                    ensure!(name_length as usize <= MAX_PATH, "list entry name of {name_length} bytes");
                    let mut name = vec![0u8; name_length as usize];
                    self.stream.read_exact(&mut name)?;
                    let name = String::from_utf8_lossy(&name).into_owned();
                    if name != "." && name != ".." {
                        entries.push(Entry { name, stat });
                    }
                }
                _ => bail!("unexpected list reply"),
            }
        }
    }

    fn push(&mut self, source: &mut dyn Read, path: &str, mode: u32, mtime: u32) -> Result<u64> {
        let target = format!("{},{}", std::str::from_utf8(checked_path(path)?)?, mode);
        self.stream.write_all(&request(b"SEND", target.as_bytes()))?;
        let mut total = 0u64;
        let mut chunk = vec![0u8; MAX_CHUNK];
        loop {
            let length = source.read(&mut chunk)?;
            if length == 0 {
                break;
            }
            self.stream.write_all(&request(b"DATA", &chunk[..length]))?;
            total += length as u64;
        }
        let mut done = b"DONE".to_vec();
        done.extend_from_slice(&mtime.to_le_bytes());
        self.stream.write_all(&done)?;
        match &read_array::<4>(&mut self.stream)? {
            b"OKAY" => {
                read_array::<4>(&mut self.stream)?;
                Ok(total)
            }
            b"FAIL" => bail!("push failed: {}", read_failure(&mut self.stream)?),
            _ => bail!("unexpected push reply"),
        }
    }
}

impl<S: Write> Drop for Sync<S> {
    fn drop(&mut self) {
        let _ = self.stream.write_all(&request(b"QUIT", &[]));
    }
}

/// How much one [`Device::read_range`] reads at most.
const MAX_RANGE: u64 = 16 << 20;
const BLOCK: u64 = 4096;

/// The whole blocks a range is in.
struct Blocks {
    skip: u64,
    count: u64,
    /// Where in them the range starts.
    before: usize,
}

impl Blocks {
    fn holding(offset: u64, length: u64) -> Blocks {
        let before = offset % BLOCK;
        Blocks { skip: offset / BLOCK, count: (before + length).div_ceil(BLOCK), before: before as usize }
    }

    fn cut(&self, mut data: Vec<u8>, length: u64) -> Vec<u8> {
        data.drain(..self.before.min(data.len()));
        data.truncate(length as usize);
        data
    }
}

impl Device {
    fn sync(&self) -> Result<Sync<Stream>> {
        let features = self.features()?;
        let has = |name: &str| features.iter().any(|f| f == name);
        Ok(Sync { v2_stat: has("stat_v2"), v2_list: has("ls_v2"), stream: self.open("sync:", Limit::Stall(TRANSFER_STALL))? })
    }

    /// The file at `path`, or `None` when there is none.
    pub fn stat(&self, path: &str) -> Result<Option<Stat>> {
        self.sync()?.stat(path)
    }

    /// The entries of the directory at `path`, without `.` and `..`.
    pub fn list(&self, path: &str) -> Result<Vec<Entry>> {
        self.sync()?.list(path)
    }

    /// At most `length` bytes of the device file at `path` from `offset` on, fewer at its end.
    /// The sync service only gives whole files, from the start, so this asks `dd` for the blocks
    /// they are in: a part of a large file costs no more than that part.
    pub fn read_range(&self, path: &str, offset: u64, length: u64) -> Result<Vec<u8>> {
        ensure!(length <= MAX_RANGE, "a range of {length} bytes");
        let blocks = Blocks::holding(offset, length);
        let output = self.shell(&format!(
            "dd if={} bs={BLOCK} skip={} count={}",
            quote(std::str::from_utf8(checked_path(path)?)?), blocks.skip, blocks.count
        ))?;
        Ok(blocks.cut(output.checked("reading the file")?.stdout, length))
    }

    /// Writes `source` to the device file at `path`, replacing it; returns the byte count. `mode`
    /// (`0o644`) is a request: adbd may apply its own permissions to a new file.
    pub fn push(&self, source: &mut dyn Read, path: &str, mode: u32) -> Result<u64> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as u32);
        self.sync()?.push(source, path, 0o100000 | (mode & 0o7777), now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A device that answers with `input` and records what it was sent.
    struct Scripted {
        input: std::io::Cursor<Vec<u8>>,
        sent: Vec<u8>,
    }

    impl Read for Scripted {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.input.read(buf)
        }
    }

    impl Write for Scripted {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.sent.write(buf)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn sync(input: Vec<u8>, v2: bool) -> Sync<Scripted> {
        Sync { stream: Scripted { input: std::io::Cursor::new(input), sent: Vec::new() }, v2_stat: v2, v2_list: v2 }
    }

    fn v2_record(error: u32, mode: u32, size: u64, mtime: i64) -> Vec<u8> {
        let mut r = Vec::new();
        r.extend(error.to_le_bytes());
        r.extend([0u8; 16]); // dev, ino
        r.extend(mode.to_le_bytes());
        r.extend([0u8; 12]); // nlink, uid, gid
        r.extend(size.to_le_bytes());
        r.extend(0i64.to_le_bytes()); // atime
        r.extend(mtime.to_le_bytes());
        r.extend(0i64.to_le_bytes()); // ctime
        r
    }

    fn v1_record(mode: u32, size: u32, mtime: u32) -> Vec<u8> {
        [mode, size, mtime].iter().flat_map(|v| v.to_le_bytes()).collect()
    }

    #[test]
    fn stat_v1_and_v2() {
        let mut s = sync([b"STAT".to_vec(), v1_record(0o100644, 5, 1_700_000_000)].concat(), false);
        assert_eq!(
            s.stat("/sdcard/a").unwrap(),
            Some(Stat { kind: FileKind::File, permissions: 0o644, size: 5, mtime: 1_700_000_000 })
        );
        assert_eq!(s.stream.sent, b"STAT\x09\0\0\0/sdcard/a");

        let mut s = sync([b"STAT".to_vec(), v1_record(0, 0, 0)].concat(), false);
        assert_eq!(s.stat("/missing").unwrap(), None);

        let big = 5u64 << 32;
        let replies = [b"STA2".to_vec(), v2_record(0, 0o040771, big, 7), b"STA2".to_vec(), v2_record(ENOENT, 0, 0, 0)];
        let mut s = sync(replies.concat(), true);
        assert_eq!(
            s.stat("/sdcard").unwrap(),
            Some(Stat { kind: FileKind::Directory, permissions: 0o771, size: big, mtime: 7 })
        );
        assert_eq!(s.stat("/nope").unwrap(), None);
        assert_eq!(&s.stream.sent[..8], b"STA2\x07\0\0\0");

        let mut s = sync([b"STA2".to_vec(), v2_record(13, 0, 0, 0)].concat(), true);
        assert!(s.stat("/data").is_err(), "permission denied is an error, not a missing file");
    }

    #[test]
    fn list_v1_and_v2_skip_dot_entries() {
        let dent = |name: &str, mode| [b"DENT".to_vec(), v1_record(mode, 1, 2), (name.len() as u32).to_le_bytes().to_vec(), name.into()].concat();
        let input = [dent(".", 0o040755), dent("a b.txt", 0o100600), dent("link", 0o120777), b"DONE".to_vec(), vec![0; 16]].concat();
        let entries = sync(input, false).list("/sdcard").unwrap();
        let names: Vec<_> = entries.iter().map(|e| (e.name.as_str(), e.stat.kind)).collect();
        assert_eq!(names, [("a b.txt", FileKind::File), ("link", FileKind::Symlink)]);

        let dnt2 = |name: &str, mode| [b"DNT2".to_vec(), v2_record(0, mode, 9, 3), (name.len() as u32).to_le_bytes().to_vec(), name.into()].concat();
        let done = [b"DONE".to_vec(), vec![0; 72]].concat();
        let input = [dnt2("..", 0o040755), dnt2("Download", 0o040770), done].concat();
        let entries = sync(input, true).list("/sdcard").unwrap();
        assert_eq!(entries, [Entry { name: "Download".into(), stat: Stat { kind: FileKind::Directory, permissions: 0o770, size: 9, mtime: 3 } }]);
    }

    #[test]
    fn a_range_is_cut_out_of_its_blocks() {
        let file: Vec<u8> = (0..20_000u32).map(|i| (i % 251) as u8).collect();
        for (offset, length) in [(0, 10), (4095, 2), (5000, 9000), (4096, 4096), (19_990, 100), (50_000, 10), (7, 0)] {
            let blocks = Blocks::holding(offset, length);
            let part = |from: u64, n: u64| {
                let at = (from as usize).min(file.len());
                file[at..(at + n as usize).min(file.len())].to_vec()
            };
            let read = part(blocks.skip * BLOCK, blocks.count * BLOCK);
            assert_eq!(blocks.cut(read, length), part(offset, length), "{length} from {offset}");
        }
    }

    #[test]
    fn push_sends_mode_chunks_and_mtime() {
        let mut s = sync(b"OKAY\0\0\0\0".to_vec(), false);
        let data = vec![7u8; MAX_CHUNK + 3];
        assert_eq!(s.push(&mut &data[..], "/sdcard/x y", 0o100644, 0x01020304).unwrap(), data.len() as u64);
        let target = b"/sdcard/x y,33188";
        let mut expected = request(b"SEND", target);
        expected.extend(request(b"DATA", &data[..MAX_CHUNK]));
        expected.extend(request(b"DATA", &data[MAX_CHUNK..]));
        expected.extend(b"DONE\x04\x03\x02\x01");
        assert_eq!(s.stream.sent, expected);

        let mut s = sync(b"FAIL\x04\0\0\0full".to_vec(), false);
        assert_eq!(s.push(&mut &b""[..], "/x", 0o100644, 0).unwrap_err().to_string(), "push failed: full");
    }

    #[test]
    fn paths_are_checked() {
        for path in ["", "a\0b"] {
            assert!(checked_path(path).is_err());
        }
        assert!(checked_path(&"a".repeat(MAX_PATH + 1)).is_err());
    }
}
