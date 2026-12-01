//! ZIP preflight, writing, and staged extraction for the shared file engine.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    mpsc::{self, Receiver, SyncSender},
    Arc,
};
use std::time::SystemTime;

use wire::file_manager::{Error, ItemKind};
use zip::{result::ZipError, write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

use super::engine::partial_name;
use super::jobs::{copy_bytes, item_kind, Node, WalkPolicy, MAX_DEPTH, MAX_ITEMS};
use super::manager::{check, io_error};
use crate::platform::file_metadata as native;

const NAMES_BYTES: usize = 8 * 1024 * 1024;
const CENTRAL_LIMIT: u64 = 32 * 1024 * 1024;
const INFLATE_LIMIT: u64 = 64 * 1024 * 1024 * 1024;
const MAX_RATIO: u64 = 1000;
const FRAME: usize = wire::file_transfer::CHUNK;

static ACTIVE: AtomicUsize = AtomicUsize::new(0);

pub(super) struct Slot;

impl Slot {
    pub fn acquire() -> Result<Self, Error> {
        ACTIVE
            .fetch_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                (count < 2).then_some(count + 1)
            })
            .map(|_| Self)
            .map_err(|_| Error::Busy)
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        ACTIVE.fetch_sub(1, Ordering::Release);
    }
}

pub(super) fn zip_error(error: ZipError) -> Error {
    match error {
        ZipError::Io(error) => io_error(error),
        _ => Error::UnsafeArchive,
    }
}

fn safe_part(part: &str) -> bool {
    if part.is_empty()
        || matches!(part, "." | "..")
        || part.len() > 255
        || part.ends_with(['.', ' '])
        || part.contains(['\\', '/', ':', '<', '>', '|', '?', '*', '"', '\u{fffd}'])
        || part.chars().any(char::is_control)
        || partial_name(std::ffi::OsStr::new(&part.to_ascii_lowercase()))
        || !native::valid_name(part)
    {
        return false;
    }
    let stem = part
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    !matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) && !["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|tail| {
            matches!(
                tail,
                "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    })
}

fn key(parts: &[String]) -> Vec<String> {
    // Reject case aliases for portability. Darwin also aliases canonical Unicode forms.
    parts
        .iter()
        .map(|part| {
            #[cfg(target_os = "macos")]
            let part = objc2::rc::autoreleasepool(|_| {
                objc2_foundation::NSString::from_str(part)
                    .precomposedStringWithCanonicalMapping()
                    .to_string()
            });
            part.to_uppercase()
        })
        .collect()
}

pub(super) struct Source {
    node: Node,
    name: String,
    kind: ItemKind,
    size: u64,
    modified: SystemTime,
}

pub(super) fn sources(
    mut pending: Vec<Node>,
    allowed: &dyn Fn() -> bool,
) -> Result<Vec<Source>, Error> {
    let mut sources = Vec::new();
    let mut names = HashSet::new();
    let mut name_bytes = 0;
    pending.reverse();
    while let Some(node) = pending.pop() {
        check(allowed)?;
        if sources.len() >= MAX_ITEMS {
            return Err(Error::Limit);
        }
        let pin = node.pin()?;
        let meta = pin.metadata().map_err(io_error)?;
        let kind = item_kind(&meta)?;
        let parts = node
            .relative
            .iter()
            .map(|part| {
                part.to_str()
                    .filter(|part| safe_part(part))
                    .map(str::to_owned)
                    .ok_or(Error::InvalidName)
            })
            .collect::<Result<Vec<_>, _>>()?;
        if !names.insert(key(&parts)) {
            return Err(Error::UnsafeArchive);
        }
        let name = parts.join("/");
        name_bytes += name.len();
        if name_bytes > NAMES_BYTES {
            return Err(Error::Limit);
        }
        if kind == ItemKind::Folder {
            pending.extend(node.children(WalkPolicy::Browser, allowed)?.into_iter().rev());
        }
        sources.push(Source {
            node,
            name,
            kind,
            size: meta.len(),
            modified: meta.modified().map_err(io_error)?,
        });
    }
    Ok(sources)
}

pub(super) fn write<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    sources: &[Source],
    method: CompressionMethod,
    allowed: &dyn Fn() -> bool,
    progress: &dyn Fn(u64),
) -> Result<(), Error> {
    for source in sources {
        check(allowed)?;
        let pin = source.node.pin()?;
        if source.kind == ItemKind::Folder {
            zip.add_directory(&source.name, SimpleFileOptions::default())
                .map_err(zip_error)?;
            continue;
        }
        let mut reader = native::open_pinned(&pin).map_err(io_error)?;
        let verify = |file: &File| -> Result<(), Error> {
            let meta = file.metadata().map_err(io_error)?;
            if meta.len() != source.size || meta.modified().map_err(io_error)? != source.modified {
                return Err(Error::Changed);
            }
            Ok(())
        };
        verify(&reader)?;
        let options = SimpleFileOptions::default()
            .compression_method(method)
            .large_file(source.size >= 0xf000_0000);
        zip.start_file(&source.name, options).map_err(zip_error)?;
        if copy_bytes(&mut reader, zip, source.size, allowed, progress)? != source.size {
            return Err(Error::Changed);
        }
        verify(&reader)?;
    }
    Ok(())
}

// The producer runs in the workspace user process. Its only output is the bounded credit queue.
pub(super) struct Stream {
    receiver: Receiver<Result<Vec<u8>, Error>>,
    alive: Arc<AtomicBool>,
    pub offset: u64,
}

impl Stream {
    pub fn new(sources: Vec<Source>) -> Result<Self, Error> {
        let slot = Slot::acquire()?;
        let (sender, receiver) = mpsc::sync_channel(2);
        let alive = Arc::new(AtomicBool::new(true));
        let permit = alive.clone();
        std::thread::Builder::new()
            .name("workspace-zip".into())
            .spawn(move || {
                let _slot = slot;
                let allowed = || permit.load(Ordering::Acquire);
                let result = (|| {
                    let output = Output {
                        sender: sender.clone(),
                        bytes: Vec::with_capacity(FRAME),
                    };
                    let mut writer = ZipWriter::new_stream(output);
                    write(
                        &mut writer,
                        &sources,
                        CompressionMethod::Stored,
                        &allowed,
                        &|_| {},
                    )?;
                    let mut output = writer.finish().map_err(zip_error)?.into_inner();
                    output.flush().map_err(io_error)?;
                    Ok(Vec::new())
                })();
                let _ = sender.send(result);
            })
            .map_err(io_error)?;
        Ok(Self {
            receiver,
            alive,
            offset: 0,
        })
    }

    pub fn next(&mut self) -> Result<Vec<u8>, Error> {
        let bytes = self
            .receiver
            .recv_timeout(std::time::Duration::from_secs(10))
            .map_err(|_| Error::Expired)??;
        self.offset += bytes.len() as u64;
        Ok(bytes)
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.alive.store(false, Ordering::Release);
    }
}

struct Output {
    sender: SyncSender<Result<Vec<u8>, Error>>,
    bytes: Vec<u8>,
}

impl Write for Output {
    fn write(&mut self, mut bytes: &[u8]) -> io::Result<usize> {
        let len = bytes.len();
        while !bytes.is_empty() {
            let count = bytes.len().min(FRAME - self.bytes.len());
            self.bytes.extend_from_slice(&bytes[..count]);
            bytes = &bytes[count..];
            if self.bytes.len() == FRAME {
                self.flush()?;
            }
        }
        Ok(len)
    }

    fn flush(&mut self) -> io::Result<()> {
        if !self.bytes.is_empty() {
            let bytes = std::mem::replace(&mut self.bytes, Vec::with_capacity(FRAME));
            self.sender
                .send(Ok(bytes))
                .map_err(|_| io::ErrorKind::BrokenPipe)?;
        }
        Ok(())
    }
}

#[derive(Clone)]
pub(super) struct Member {
    pub parent: Vec<String>,
    pub name: String,
    pub kind: ItemKind,
    pub size: u64,
    index: Option<usize>,
}

impl Member {
    pub fn parts(&self) -> Vec<String> {
        let mut parts = self.parent.clone();
        parts.push(self.name.clone());
        parts
    }
}

pub(super) struct Extraction {
    zip: ZipArchive<File>,
    file: File,
    len: u64,
    modified: SystemTime,
    bytes: u64,
    members: Vec<Member>,
}

impl Extraction {
    pub fn open(pin: &File, allowed: &dyn Fn() -> bool) -> Result<Self, Error> {
        let mut file = native::open_pinned(pin).map_err(io_error)?;
        let meta = file.metadata().map_err(io_error)?;
        let count = bound_central_directory(&mut file, meta.len())?;
        let mut zip = ZipArchive::new(file.try_clone().map_err(io_error)?).map_err(zip_error)?;
        if zip.len() as u64 != count
            || zip.offset() != 0
            || zip.has_overlapping_entries().map_err(zip_error)?
        {
            return Err(Error::UnsafeArchive);
        }
        let mut seen = HashMap::<Vec<String>, (Vec<String>, ItemKind, bool)>::new();
        let mut members = Vec::new();
        let mut bytes = 0u64;
        let mut names = 0usize;
        for index in 0..zip.len() {
            check(allowed)?;
            let entry = zip.by_index_raw(index).map_err(zip_error)?;
            let raw = std::str::from_utf8(entry.name_raw()).map_err(|_| Error::UnsafeArchive)?;
            let name = entry.name().map_err(zip_error)?;
            if raw != name.as_ref() {
                return Err(Error::UnsafeArchive);
            }
            let folder = raw.ends_with('/');
            let entry_type = entry.unix_mode().map(|mode| mode & 0o170000).unwrap_or(0);
            if entry.encrypted()
                || entry.is_symlink()
                || entry.is_dir() != folder
                || !matches!(entry_type, 0 | 0o040000 | 0o100000)
                || (entry_type != 0 && folder != (entry_type == 0o040000))
                || !matches!(
                    entry.compression(),
                    CompressionMethod::Stored | CompressionMethod::Deflated
                )
                || (folder && entry.size() != 0)
                || (entry.compression() == CompressionMethod::Stored
                    && entry.size() != entry.compressed_size())
            {
                return Err(Error::UnsafeArchive);
            }
            let parts = raw
                .strip_suffix('/')
                .unwrap_or(raw)
                .split('/')
                .collect::<Vec<_>>();
            if parts.len() > MAX_DEPTH || !parts.iter().all(|part| safe_part(part)) {
                return Err(Error::UnsafeArchive);
            }
            names += raw.len();
            let size = entry.size();
            bytes = bytes.checked_add(size).ok_or(Error::Limit)?;
            if names > NAMES_BYTES
                || bytes > INFLATE_LIMIT
                || size
                    > entry
                        .compressed_size()
                        .saturating_mul(MAX_RATIO)
                        .saturating_add(1024 * 1024)
            {
                return Err(Error::Limit);
            }
            let mut parent = Vec::new();
            for (depth, part) in parts.iter().enumerate() {
                let last = depth + 1 == parts.len();
                let kind = if last && !folder {
                    ItemKind::File
                } else {
                    ItemKind::Folder
                };
                let mut path = parent.clone();
                path.push((*part).into());
                match seen.entry(key(&path)) {
                    std::collections::hash_map::Entry::Occupied(mut known) => {
                        let (existing, original, explicit) = known.get_mut();
                        if *existing != path || *original != kind || (last && *explicit) {
                            return Err(Error::UnsafeArchive);
                        }
                        *explicit |= last;
                    }
                    std::collections::hash_map::Entry::Vacant(slot) => {
                        slot.insert((path.clone(), kind, last));
                        if members.len() >= MAX_ITEMS {
                            return Err(Error::Limit);
                        }
                        members.push(Member {
                            parent,
                            name: (*part).into(),
                            kind,
                            size: if last { size } else { 0 },
                            index: last.then_some(index),
                        });
                    }
                }
                parent = path;
            }
        }
        let out = Self {
            zip,
            file,
            len: meta.len(),
            modified: meta.modified().map_err(io_error)?,
            bytes,
            members,
        };
        out.verify()?;
        Ok(out)
    }

    pub fn items(&self) -> u64 {
        self.members.len() as u64
    }
    pub fn bytes(&self) -> u64 {
        self.bytes
    }
    pub fn members(&self) -> &[Member] {
        &self.members
    }

    pub fn check_space(&self, target: &Path) -> Result<(), Error> {
        if native::volume_info(target)
            .ok()
            .and_then(|volume| volume.free)
            .is_some_and(|free| free < self.bytes)
        {
            return Err(Error::NoSpace);
        }
        Ok(())
    }

    pub fn verify(&self) -> Result<(), Error> {
        let meta = self.file.metadata().map_err(io_error)?;
        if meta.len() != self.len || meta.modified().map_err(io_error)? != self.modified {
            return Err(Error::Changed);
        }
        Ok(())
    }

    pub fn inflate(
        &mut self,
        member: &Member,
        file: &mut File,
        allowed: &dyn Fn() -> bool,
        progress: &dyn Fn(u64),
    ) -> Result<(), Error> {
        let mut decoded = self
            .zip
            .by_index(member.index.ok_or(Error::Protocol)?)
            .map_err(zip_error)?;
        // The ZIP reader checks CRC when it reaches EOF, before publication.
        let total = copy_bytes(&mut decoded, file, member.size, allowed, progress)?;
        drop(decoded);
        if total != member.size {
            return Err(Error::Integrity);
        }
        self.verify()
    }
}

// Read the directory dimensions before allocating anything proportional to untrusted ZIP metadata.
fn bound_central_directory(file: &mut File, len: u64) -> Result<u64, Error> {
    const END: usize = 22;
    let size = len.min(65535 + END as u64) as usize;
    let mut tail = vec![0; size];
    let start = len - size as u64;
    file.seek(SeekFrom::Start(start)).map_err(io_error)?;
    file.read_exact(&mut tail).map_err(io_error)?;
    let u16_at =
        |bytes: &[u8], at: usize| u16::from_le_bytes(bytes[at..at + 2].try_into().unwrap());
    let u32_at =
        |bytes: &[u8], at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let u64_at =
        |bytes: &[u8], at: usize| u64::from_le_bytes(bytes[at..at + 8].try_into().unwrap());
    if size < END {
        return Err(Error::UnsafeArchive);
    }
    let at = (0..=size - END)
        .rev()
        .find(|&at| {
            &tail[at..at + 4] == b"PK\x05\x06" && at + END + u16_at(&tail, at + 20) as usize == size
        })
        .ok_or(Error::UnsafeArchive)?;
    let end = &tail[at..];
    if u16_at(end, 4) != 0 || u16_at(end, 6) != 0 || u16_at(end, 8) != u16_at(end, 10) {
        return Err(Error::UnsafeArchive);
    }
    let end_offset = start + at as u64;
    let mut dimensions = (
        u16_at(end, 10) as u64,
        u32_at(end, 12) as u64,
        u32_at(end, 16) as u64,
        end_offset,
    );
    if end_offset >= 20 {
        let mut locator = [0; 20];
        file.seek(SeekFrom::Start(end_offset - 20))
            .map_err(io_error)?;
        file.read_exact(&mut locator).map_err(io_error)?;
        if &locator[..4] == b"PK\x06\x07" {
            let position = u64_at(&locator, 8);
            if u32_at(&locator, 4) != 0
                || u32_at(&locator, 16) != 1
                || position > end_offset.saturating_sub(76)
            {
                return Err(Error::UnsafeArchive);
            }
            let mut record = [0; 56];
            file.seek(SeekFrom::Start(position)).map_err(io_error)?;
            file.read_exact(&mut record).map_err(io_error)?;
            if &record[..4] != b"PK\x06\x06"
                || u32_at(&record, 16) != 0
                || u32_at(&record, 20) != 0
                || u64_at(&record, 24) != u64_at(&record, 32)
            {
                return Err(Error::UnsafeArchive);
            }
            dimensions = (
                u64_at(&record, 32),
                u64_at(&record, 40),
                u64_at(&record, 48),
                position,
            );
        }
    }
    let (count, central_size, offset, central_end) = dimensions;
    if count > MAX_ITEMS as u64
        || central_size > CENTRAL_LIMIT
        || offset.checked_add(central_size) != Some(central_end)
    {
        return Err(Error::UnsafeArchive);
    }
    Ok(count)
}
