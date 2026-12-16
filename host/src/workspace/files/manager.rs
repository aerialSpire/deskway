//! Bounded per-lease metadata and search state.

use std::cmp::Ordering;
use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io::{self, Read};

use base64::{engine::general_purpose::STANDARD, Engine};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use wire::crypto::{hex, random, sha256};
use wire::file_manager::{
    ContentPurpose, Error, FileCounts, FileDir, FileEntry, FileKind, FilePlace, FileRef, FileRow, FileSort, JobOp,
    JobState, NeighborDirection, PlaceKind, Preview, Reply, Request, SearchHit, SearchStop, SortBy,
    SortDirection, JS_MAX, MAX_BYTES,
};

use super::engine::partial_name;
use super::engine::{component, describe, directory, encode, io_error, lock_partial, new_name, MAX_DEPTH};
use super::transfer::Staged;
use super::{archive, jobs::Job};
use crate::platform::file_metadata as native;
use crate::workspace::{ContentResult, ContentWork, StampedFile, StampedRequest, Upload};

const PAGE: usize = 128;
const INDEX_ENTRIES: usize = 200_000;
const INDEX_BYTES: usize = 32 * 1024 * 1024;
const INDEX_TTL: Duration = Duration::from_secs(90);
const JOB_LIMIT: usize = 8;
const CONTENT_LIMIT: usize = 12;
const EDIT_TTL: Duration = Duration::from_secs(3600);
const TEXT_LIMIT: u64 = 1024 * 1024;
const PDF_LIMIT: u64 = 32 * 1024 * 1024;
/// How long the places wait for a drive: a slow or dead network drive is left out instead of holding up the list.
const DRIVE_TIME: Duration = Duration::from_millis(1500);

pub(crate) struct Manager {
    key: [u8; 32],
    indexes: HashMap<String, Index>,
    jobs: HashMap<u32, Job>,
    files: HashMap<String, Content>,
    zips: HashMap<String, archive::Stream>,
    next_job: u32,
    closed: bool,
}

pub(super) struct BoundDir {
    pub(super) wire: FileDir,
    pub(super) file: File,
    pub(super) path: PathBuf,
    pub(super) identity: native::Identity,
}

struct Content {
    file: Option<File>,
    size: u64,
    modified: std::time::SystemTime,
    last_used: Instant,
    editing: Option<Editing>,
}

impl Content {
    fn ttl(&self) -> Duration {
        if self.editing.is_some() {
            EDIT_TTL
        } else {
            INDEX_TTL
        }
    }
}

struct Editing {
    parent: File,
    name: OsString,
    bytes: Vec<u8>,
    revision: String,
}

#[derive(Clone, PartialEq)]
struct Options {
    sort: FileSort,
    hidden: bool,
    folders_only: bool,
}

struct Index {
    dir: FileDir,
    options: Options,
    rows: Vec<FileRow>,
    next: usize,
    bytes: usize,
    used: Instant,
}

impl Default for Manager {
    fn default() -> Self {
        Self {
            key: random(),
            indexes: HashMap::new(),
            jobs: HashMap::new(),
            files: HashMap::new(),
            zips: HashMap::new(),
            next_job: 0,
            closed: false,
        }
    }
}

impl Manager {
    pub fn close(&mut self) {
        self.closed = true;
        self.jobs.clear();
        self.indexes.clear();
        self.files.clear();
        self.zips.clear();
    }

    pub fn call(&mut self, request: Request, allowed: &dyn Fn() -> bool) -> Reply {
        let r = request.id();
        if self.closed {
            return Reply::Error { r, why: Error::Cancelled };
        }
        self.indexes
            .retain(|_, index| index.used.elapsed() < INDEX_TTL);
        self.jobs
            .retain(|_, job| job.last_used.elapsed() < INDEX_TTL);
        self.files
            .retain(|_, file| file.last_used.elapsed() < file.ttl());
        check(allowed)
            .and_then(|()| self.request(request, allowed))
            .unwrap_or_else(|why| Reply::Error { r, why })
    }

    fn request(&mut self, request: Request, allowed: &dyn Fn() -> bool) -> Result<Reply, Error> {
        let r = request.id();
        let reply = match request {
            Request::List {
                path,
                sort,
                hidden,
                folders_only,
                cursor,
                ..
            } => {
                return self.list(
                    r,
                    path.as_deref(),
                    Options {
                        sort,
                        hidden,
                        folders_only,
                    },
                    cursor,
                    allowed,
                );
            }
            Request::ResolveDir { text, dir, .. } => {
                let dir = match (text, dir) {
                    (Some(text), None) if text.len() <= 8192 && Path::new(&text).is_absolute() => {
                        self.open_dir(Path::new(&text))?
                    }
                    (None, Some(dir)) => self.bound_dir(&dir)?,
                    _ => return Err(Error::InvalidPath),
                };
                Reply::Directory {
                    r,
                    dir: dir.wire,
                    absolute: dir.path.to_str().map(str::to_owned),
                }
            }
            Request::ResolveTerminalPath { text, .. } => self.resolve_terminal_path(r, &text)?,
            Request::ImageCache { .. } => {
                let (path, file) = super::image_cache::open(true, allowed).map_err(io_error)?;
                self.image_cache_dir(r, path, file, allowed)?
            }
            Request::Places { .. } => Reply::Places {
                r,
                items: self.places(allowed)?,
            },
            Request::Mkdir { dir, name, .. } => {
                let parent = self.bound_dir(&dir)?;
                let child = self.make_dir(parent, &[name], false, allowed)?;
                self.indexes.clear();
                Reply::Directory { r, dir: child.wire, absolute: None }
            }
            Request::EnsureDir { dir, parts, .. } => {
                let parent = self.bound_dir(&dir)?;
                let child = self.make_dir(parent, &parts, true, allowed)?;
                self.indexes.clear();
                Reply::Directory { r, dir: child.wire, absolute: None }
            }
            Request::Rename { entry, name, .. } => {
                let (dir, name_before, pinned) = self.bound_entry(&entry)?;
                let name = new_name(&name)?;
                let from = native::pinned_path(&dir.file)
                    .map_err(io_error)?
                    .join(name_before);
                let _lock = lock_partial(&from)?;
                verify_entry(&from, &pinned)?;
                check(allowed)?;
                super::move_entry(&from, &from.with_file_name(name), super::RenamePolicy::New)
                    .map_err(io_error)?;
                self.indexes.clear();
                Reply::Ok { r }
            }
            Request::OpenFolder { dir, .. } => {
                let folder = self.bound_dir(&dir)?;
                let path = native::pinned_path(&folder.file).map_err(io_error)?;
                check(allowed)?;
                native::open_folder(&path).map_err(io_error)?;
                Reply::Ok { r }
            }
            Request::RevealEntry { entry, .. } => {
                let (dir, name, pinned) = self.bound_entry(&entry)?;
                let path = native::pinned_path(&dir.file).map_err(io_error)?.join(name);
                verify_entry(&path, &pinned)?;
                check(allowed)?;
                native::reveal_entry(&path).map_err(io_error)?;
                Reply::Ok { r }
            }
            Request::OpenDefault { entry, .. } => {
                let (dir, name, pinned) = self.bound_entry(&entry)?;
                let path = native::pinned_path(&dir.file)
                    .map_err(io_error)?
                    .join(&name);
                if !can_open(&name, &pinned).map_err(io_error)? {
                    return Err(Error::Unsupported);
                }
                check(allowed)?;
                verify_entry(&path, &pinned)?;
                native::open_default(&path, native::identity(&pinned).map_err(io_error)?)
                    .map_err(io_error)?;
                Reply::Ok { r }
            }
            Request::Neighbor {
                entry,
                sort,
                hidden,
                direction,
                ..
            } => {
                let (dir, _, _) = self.bound_entry(&entry)?;
                let options = Options {
                    sort,
                    hidden,
                    folders_only: false,
                };
                let (rows, _) = self.scan(&dir, &options, allowed)?;
                let offset = rows
                    .iter()
                    .position(|row| row.stamp == entry.stamp && row.entry.name == entry.entry)
                    .ok_or(Error::Stale)?;
                let target = match direction {
                    NeighborDirection::Previous => {
                        (0..offset).rev().find(|&i| rows[i].preview.is_some())
                    }
                    NeighborDirection::Next => {
                        (offset + 1..rows.len()).find(|&i| rows[i].preview.is_some())
                    }
                };
                Reply::NeighborResult {
                    r,
                    row: target.map(|i| rows[i].clone()),
                    index: target.map(|i| i as u64 + 1),
                    total: Some(rows.len() as u64),
                }
            }
            Request::ContentOpen { entry, purpose, .. } => {
                if self.files.len() >= CONTENT_LIMIT {
                    return Err(Error::Busy);
                }
                let (dir, name, pinned) = self.bound_entry(&entry)?;
                let metadata = pinned.metadata().map_err(io_error)?;
                if !native::is_regular(&metadata) {
                    return Err(Error::NotRegular);
                }
                let size = metadata.len();
                let (preview, mime) = format(&name)
                    .map_or((None, "application/octet-stream"), |(kind, mime)| {
                        (Some(kind), mime)
                    });
                let limit = match (purpose, preview) {
                    (ContentPurpose::Edit, Some(Preview::Text))
                    | (ContentPurpose::Preview, Some(Preview::Text)) => TEXT_LIMIT,
                    (ContentPurpose::Preview, Some(Preview::Pdf)) => PDF_LIMIT,
                    (ContentPurpose::Thumbnail, Some(Preview::Image)) => 4 * 1024 * 1024,
                    (ContentPurpose::Preview, Some(Preview::Image)) => 32 * 1024 * 1024,
                    (ContentPurpose::Preview, Some(Preview::Video | Preview::Audio))
                    | (ContentPurpose::Relay, _) => JS_MAX,
                    _ => return Err(Error::Unsupported),
                };
                if size > limit {
                    return Err(Error::Limit);
                }
                check(allowed)?;
                let modified = metadata.modified().map_err(io_error)?;
                let editing = if purpose == ContentPurpose::Edit {
                    let (bytes, revision) = self.text_revision(&pinned)?;
                    std::str::from_utf8(&bytes).map_err(|_| Error::NotUtf8)?;
                    Some(Editing {
                        parent: dir.file,
                        name,
                        bytes,
                        revision,
                    })
                } else {
                    None
                };
                let file = if editing.is_none() {
                    Some(native::open_pinned(&pinned).map_err(io_error)?)
                } else {
                    None
                };
                let size = editing
                    .as_ref()
                    .map_or(size, |edit| edit.bytes.len() as u64);
                let revision = editing
                    .as_ref()
                    .map_or(entry.stamp, |edit| edit.revision.clone());
                let handle = hex(&random::<16>());
                self.files.insert(
                    handle.clone(),
                    Content {
                        file,
                        size,
                        modified,
                        last_used: Instant::now(),
                        editing,
                    },
                );
                Reply::Content {
                    r,
                    handle,
                    revision,
                    size,
                    mime: mime.into(),
                    preview,
                }
            }
            Request::ContentClose { handle, .. } => {
                self.files.remove(&handle);
                Reply::Ok { r }
            }
            Request::Inspect { entries, .. } => {
                let mut items = Vec::new();
                super::jobs::validate_selection(&entries)?;
                for entry in entries {
                    let (dir, name, pin) = self.bound_entry(&entry)?;
                    let path = native::pinned_path(&dir.file)
                        .map_err(io_error)?
                        .join(&name);
                    items.push(wire::file_manager::FileHint {
                        entry,
                        trash: native::trash_available(&path),
                        open_default: can_open(&name, &pin).map_err(io_error)?,
                    });
                }
                Reply::Inspected { r, items }
            }
            Request::ArchiveInfo { entry, .. } => {
                let (_, _, file) = self.bound_entry(&entry)?;
                let revision = self.archive_revision(&file)?;
                let info = archive::Extraction::open(&file, allowed)?;
                Reply::ArchiveInfo {
                    r,
                    revision,
                    items: info.items(),
                    bytes: info.bytes(),
                }
            }
            Request::JobStart { op, .. } => {
                if self.jobs.len() >= JOB_LIMIT {
                    return Err(Error::Busy);
                }
                let operation = match op {
                    JobOp::Search { dir, query, hidden } => {
                        if query.trim().is_empty() || query.len() > 1024 {
                            return Err(Error::InvalidName);
                        }
                        Job::search(Search::new(self.bound_dir(&dir)?, &query, hidden)?)
                    }
                    op => Job::new(self, op, allowed)?,
                };
                let job = self.next_job.checked_add(1).ok_or(Error::Limit)?;
                self.next_job = job;
                self.jobs.insert(job, operation);
                Reply::JobStarted { r, job }
            }
            Request::JobNext { job, .. } => {
                let mut operation = self.jobs.remove(&job).ok_or(Error::Stale)?;
                let update = operation.advance(self, r, job, allowed);
                if matches!(
                    update,
                    Reply::JobUpdate {
                        state: JobState::Running
                            | JobState::Conflict
                            | JobState::Queued
                            | JobState::Cancelling,
                        ..
                    }
                ) {
                    self.jobs.insert(job, operation);
                } else {
                    self.indexes.clear();
                }
                update
            }
            Request::JobAnswer {
                job,
                seq,
                choice,
                rest,
                ..
            } => {
                self.jobs.get_mut(&job).ok_or(Error::Stale)?.answer(
                    seq,
                    choice,
                    rest.unwrap_or(false),
                )?;
                Reply::Ok { r }
            }
            Request::JobCancel { job, .. } => {
                if let Some(mut operation) = self.jobs.remove(&job) {
                    if !operation.is_search() {
                        operation.cancel();
                        self.jobs.insert(job, operation);
                    }
                }
                Reply::Ok { r }
            }
        };
        Ok(reply)
    }

    pub(crate) fn read(
        &mut self,
        handle: &str,
        offset: u64,
        length: usize,
        allowed: &dyn Fn() -> bool,
    ) -> Result<Vec<u8>, Error> {
        check(allowed)?;
        let stream = self.files.get_mut(handle).ok_or(Error::Stale)?;
        if stream.last_used.elapsed() >= stream.ttl() {
            return Err(Error::Expired);
        }
        if length > wire::file_transfer::CHUNK
            || offset
                .checked_add(length as u64)
                .is_none_or(|end| end > stream.size)
        {
            return Err(Error::Size);
        }
        stream.last_used = Instant::now();
        if let Some(edit) = &stream.editing {
            return Ok(edit.bytes[offset as usize..offset as usize + length].to_vec());
        }
        let file = stream.file.as_mut().ok_or(Error::Protocol)?;
        let bytes = super::read_at(file, offset, length as u64).map_err(io_error)?;
        let current = file.metadata().map_err(io_error)?;
        if bytes.len() != length
            || current.len() != stream.size
            || current.modified().map_err(io_error)? != stream.modified
        {
            return Err(Error::Changed);
        }
        check(allowed)?;
        Ok(bytes)
    }

    pub(crate) fn content(
        &mut self,
        request: ContentWork,
        allowed: &dyn Fn() -> bool,
    ) -> Result<ContentResult, Error> {
        if let ContentWork::ZipClose(handle) = request {
            self.zips.remove(&handle);
            return Ok(ContentResult::Closed);
        }
        if self.closed { return Err(Error::Cancelled); }
        check(allowed)?;
        match request {
            ContentWork::ZipOpen(entries) => {
                if self.zips.len() >= 2 {
                    return Err(Error::Busy);
                }
                let sources = archive::sources(super::jobs::roots(self, &entries)?, allowed)?;
                let handle = hex(&random::<16>());
                self.zips
                    .insert(handle.clone(), archive::Stream::new(sources)?);
                Ok(ContentResult::Handle(handle))
            }
            ContentWork::ZipRead { handle, offset } => {
                let stream = self.zips.get_mut(&handle).ok_or(Error::Stale)?;
                if stream.offset != offset {
                    return Err(Error::Protocol);
                }
                let bytes = stream.next()?;
                Ok(ContentResult::Chunk(STANDARD.encode(bytes)))
            }
            ContentWork::ZipClose(_) => unreachable!(),
            ContentWork::TextCheck {
                handle,
                base,
                overwrite,
            } => {
                let edit = self.edit(&handle)?;
                let file = native::pin_child(&edit.parent, &edit.name).map_err(io_error)?;
                let (_, revision) = self.text_revision(&file)?;
                if overwrite.as_ref().unwrap_or(&base) != &revision {
                    return Ok(ContentResult::Changed(revision));
                }
                Ok(ContentResult::Current(revision))
            }
            ContentWork::TextCommit {
                handle,
                revision,
                data,
            } => {
                if data.len() as u64 > TEXT_LIMIT.div_ceil(3) * 4 {
                    return Err(Error::Limit);
                }
                let data = STANDARD.decode(data).map_err(|_| Error::Protocol)?;
                if data.len() as u64 > TEXT_LIMIT {
                    return Err(Error::Limit);
                }
                std::str::from_utf8(&data).map_err(|_| Error::NotUtf8)?;
                let edit = self.edit(&handle)?;
                let parent = edit.parent.try_clone().map_err(io_error)?;
                let name = edit.name.clone();
                let (old, current) =
                    self.text_revision(&native::pin_child(&parent, &name).map_err(io_error)?)?;
                if current != revision {
                    return Ok(ContentResult::Changed(current));
                }
                if old == data {
                    return Ok(ContentResult::Saved(current));
                }
                let mut output = Staged::new(
                    parent.try_clone().map_err(io_error)?,
                    name.clone(),
                    data.len() as u64,
                );
                let transfer = Error::from;
                output.prepare(allowed).map_err(transfer)?;
                output.write(&data, allowed).map_err(transfer)?;
                output
                    .verify(&hex(&sha256(&data)), allowed)
                    .map_err(transfer)?;
                let (_, current) =
                    self.text_revision(&native::pin_child(&parent, &name).map_err(io_error)?)?;
                if current != revision {
                    return Ok(ContentResult::Changed(current));
                }
                check(allowed)?;
                let displaced = output.replace_preserving().map_err(transfer)?;
                let pin = native::pin_child(&parent, &displaced).map_err(|_| Error::Unconfirmed)?;
                let (_, previous) = self.text_revision(&pin).map_err(|_| Error::Unconfirmed)?;
                let file = native::pin_child(&parent, &name).map_err(|_| Error::Unconfirmed)?;
                let (current_bytes, revision_after) =
                    self.text_revision(&file).map_err(|_| Error::Unconfirmed)?;
                if previous != revision || current_bytes != data {
                    return Err(Error::Unconfirmed);
                }
                let displaced_id = native::identity(&pin).map_err(|_| Error::Unconfirmed)?;
                drop(pin);
                native::remove_checked(&parent, &displaced, displaced_id, &|| true)
                    .map_err(|_| Error::Unconfirmed)?;
                self.indexes.clear();
                Ok(ContentResult::Saved(revision_after))
            }
        }
    }

    fn edit(&mut self, handle: &str) -> Result<&Editing, Error> {
        let content = self.files.get_mut(handle).ok_or(Error::Stale)?;
        if content.last_used.elapsed() >= content.ttl() {
            return Err(Error::Expired);
        }
        content.last_used = Instant::now();
        content.editing.as_ref().ok_or(Error::Unsupported)
    }

    pub(crate) fn stamped(
        &self,
        request: StampedRequest,
        allowed: &dyn Fn() -> bool,
    ) -> Result<(PathBuf, StampedFile), wire::file_transfer::Error> {
        use wire::file_transfer::Error as Transfer;
        let conflict = |_| Transfer::Changed;
        if !allowed() {
            return Err(Transfer::Denied);
        }
        match request {
            StampedRequest::Upload {
                path,
                stamp,
                name,
                size,
            } => {
                let dir = self.bound_dir(&FileDir { path, stamp }).map_err(conflict)?;
                let name = new_name(&name)
                    .map_err(|_| Transfer::InvalidName)?
                    .to_os_string();
                let path = dir.path.join(&name);
                let file = StampedFile::Upload(Box::new(Staged::new(dir.file, name, size)));
                Ok((path, file))
            }
            StampedRequest::Download { path, stamp, entry } => {
                let dir = self
                    .open_dir(&directory(Some(&path)).map_err(|_| Transfer::InvalidPath)?)
                    .map_err(conflict)?;
                let (dir, name, pinned) = self
                    .bound_entry(&FileRef {
                        dir: dir.wire,
                        entry,
                        stamp,
                    })
                    .map_err(conflict)?;
                let file = super::transfer::download_pinned(&pinned, allowed)?;
                Ok((dir.path.join(name), StampedFile::Download(file)))
            }
        }
    }

    fn text_revision(&self, pinned: &File) -> Result<(Vec<u8>, String), Error> {
        let meta = pinned.metadata().map_err(io_error)?;
        if !native::is_regular(&meta) {
            return Err(Error::NotRegular);
        }
        if meta.len() > TEXT_LIMIT {
            return Err(Error::Limit);
        }
        let mut bytes = Vec::new();
        native::open_pinned(pinned)
            .map_err(io_error)?
            .take(TEXT_LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        if bytes.len() as u64 != meta.len()
            || pinned
                .metadata()
                .map_err(io_error)?
                .modified()
                .map_err(io_error)?
                != meta.modified().map_err(io_error)?
        {
            return Err(Error::Changed);
        }
        let identity = native::identity(pinned).map_err(io_error)?;
        let revision = self.stamp(&format!("text {identity:?} {}", hex(&sha256(&bytes))));
        Ok((bytes, revision))
    }

    fn list(
        &mut self,
        r: u32,
        path: Option<&[String]>,
        options: Options,
        cursor: Option<String>,
        allowed: &dyn Fn() -> bool,
    ) -> Result<Reply, Error> {
        if path.is_some_and(|parts| parts.len() > MAX_DEPTH) {
            return Err(Error::InvalidPath);
        }
        let local = directory(path)?;
        if local.as_os_str().is_empty() {
            if cursor.is_some() {
                return Err(Error::Stale);
            }
            let rows: Vec<_> = native::roots()
                .map_err(io_error)?
                .into_iter()
                .map(|name| FileRow {
                    entry: FileEntry {
                        name: encode(&name),
                        kind: FileKind::Folder,
                        size: 0,
                        modified: None,
                        created: None,
                        mode: None,
                        owner: None,
                        attributes: None,
                        target: None,
                        opens: None,
                    },
                    stamp: String::new(),
                    preview: None,
                    open_default: None,
                })
                .collect();
            return Ok(Reply::Listing {
                r,
                dir: None,
                count: rows.len() as u64,
                rows,
                roots: true,
                volume: None,
                cursor: None,
            });
        }
        let dir = self.open_dir(&local)?;
        let mut index = if let Some(cursor) = cursor {
            let index = self
                .indexes
                .get(&cursor)
                .filter(|index| index.dir == dir.wire && index.options == options)
                .ok_or(Error::Stale)?;
            if index.next >= index.rows.len() {
                return Err(Error::Stale);
            }
            self.indexes.remove(&cursor).expect("the index was checked")
        } else {
            let (rows, bytes) = self.scan(&dir, &options, allowed)?;
            Index {
                dir: dir.wire.clone(),
                options,
                rows,
                next: 0,
                bytes,
                used: Instant::now(),
            }
        };
        let mut rows = Vec::new();
        let mut bytes = serde_json::to_vec(&dir.wire).map_err(|_| Error::Io)?.len() + 4096;
        while rows.len() < PAGE {
            let Some(row) = index.rows.get(index.next) else {
                break;
            };
            bytes += serde_json::to_vec(row).map_err(|_| Error::Io)?.len() + 1;
            if bytes > MAX_BYTES {
                if rows.is_empty() {
                    return Err(Error::Limit);
                }
                break;
            }
            rows.push(row.clone());
            index.next += 1;
        }
        let count = index.rows.len() as u64;
        let cursor = if index.next < index.rows.len() {
            while self.indexes.len() >= 4
                || self
                    .indexes
                    .values()
                    .map(|index| index.bytes)
                    .sum::<usize>()
                    + index.bytes
                    > INDEX_BYTES
            {
                let oldest = self
                    .indexes
                    .iter()
                    .min_by_key(|(_, index)| index.used)
                    .map(|(id, _)| id.clone())
                    .ok_or(Error::Limit)?;
                self.indexes.remove(&oldest);
            }
            let token = hex(&random::<16>());
            index.used = Instant::now();
            self.indexes.insert(token.clone(), index);
            Some(token)
        } else {
            None
        };
        Ok(Reply::Listing {
            r,
            dir: Some(dir.wire),
            rows,
            roots: false,
            count,
            volume: native::volume_info(&dir.path).ok(),
            cursor,
        })
    }

    fn scan(
        &self,
        dir: &BoundDir,
        options: &Options,
        allowed: &dyn Fn() -> bool,
    ) -> Result<(Vec<FileRow>, usize), Error> {
        let mut rows = Vec::new();
        let mut owners = native::Owners::default();
        let mut bytes = 0usize;
        let mut checked = 0usize;
        let mut limited = false;
        native::read_names(&dir.path, |name, _| {
            if checked % 64 == 0 && !allowed() {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            checked += 1;
            if checked > INDEX_ENTRIES {
                limited = true;
                return Err(io::ErrorKind::OutOfMemory.into());
            }
            if let Some(row) = self.row(dir, name, options, &mut owners)? {
                // Budget both owned allocations and the encoded row, including platform names.
                bytes += serde_json::to_vec(&row)?.len() + 2 * size_of::<FileRow>();
                if bytes > INDEX_BYTES {
                    limited = true;
                    return Err(io::ErrorKind::OutOfMemory.into());
                }
                rows.push((name.to_os_string(), row));
            }
            Ok(())
        })
        .map_err(|error| {
            if limited {
                Error::Limit
            } else {
                io_error(error)
            }
        })?;
        rows.sort_unstable_by(|a, b| compare(a, b, &options.sort));
        check(allowed)?;
        Ok((rows.into_iter().map(|(_, row)| row).collect(), bytes))
    }

    fn row(
        &self,
        dir: &BoundDir,
        name: &OsStr,
        options: &Options,
        owners: &mut native::Owners,
    ) -> io::Result<Option<FileRow>> {
        if partial_name(&native::canonical_name(name)) {
            return Ok(None);
        }
        let mut entry = match describe(&dir.path, name, owners) {
            Ok(entry) => entry,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        let hidden = name.as_encoded_bytes().starts_with(b".")
            || entry
                .attributes
                .as_ref()
                .is_some_and(|all| all.iter().any(|a| a == "hidden"));
        if (options.folders_only && entry.kind != FileKind::Folder) || (!options.hidden && hidden) {
            return Ok(None);
        }
        // What the computer will not let it open (Windows' own files at a drive's top, in use or closed to people) cannot
        // be acted on: it is left out, and the rest of the folder lists.
        let Ok(file) = native::pin(&dir.path.join(name)) else { return Ok(None) };
        entry.size = entry.size.min(JS_MAX);
        let stamp = self.entry_stamp(dir, &entry.name, &file)?;
        let preview = (entry.kind == FileKind::File)
            .then(|| format(name).map(|(kind, _)| kind))
            .flatten();
        Ok(Some(FileRow {
            entry,
            stamp,
            preview,
            open_default: can_open(name, &file)?.then_some(true),
        }))
    }

    fn places(&self, allowed: &dyn Fn() -> bool) -> Result<Vec<FilePlace>, Error> {
        let places = native::places();
        // Each drive is opened and measured on a thread of its own, all at once.
        let mut drives = answered_in_time(places.iter().enumerate().filter(|(_, (kind, _))| *kind == PlaceKind::Drive).map(|(index, (_, path))| {
            let path = path.clone();
            (index, move || -> io::Result<_> {
                let resolved = path.canonicalize()?;
                let file = native::pin_directory(&resolved)?;
                let volume = native::volume_info(&resolved).ok();
                Ok((resolved, file, volume))
            })
        }), DRIVE_TIME);
        let mut items = Vec::new();
        for (index, (kind, path)) in places.into_iter().enumerate() {
            check(allowed)?;
            let opened = if kind == PlaceKind::Drive {
                drives.remove(&index).and_then(Result::ok)
                    .and_then(|(resolved, file, volume)| Some((self.checked_dir(resolved, file).ok()?, volume)))
            } else {
                self.open_dir(&path).ok().map(|dir| (dir, None))
            };
            if let Some((dir, volume)) = opened {
                items.push(FilePlace { kind, path: dir.wire.path, volume });
            }
        }
        Ok(items)
    }

    fn make_dir(
        &self,
        mut parent: BoundDir,
        parts: &[String],
        reuse: bool,
        allowed: &dyn Fn() -> bool,
    ) -> Result<BoundDir, Error> {
        if parts.len() + parent.wire.path.len() > MAX_DEPTH {
            return Err(Error::Limit);
        }
        let names = parts
            .iter()
            .map(|name| new_name(name))
            .collect::<Result<Vec<_>, _>>()?;
        let volume = parent.identity.0;
        for name in names {
            check(allowed)?;
            let file = native::make_child_dir(&parent.file, name, reuse, allowed).map_err(io_error)?;
            let identity = native::identity(&file).map_err(io_error)?;
            if identity.0 != volume {
                return Err(Error::Unsupported);
            }
            parent = self.bind_dir(parent.path.join(name), file, identity);
        }
        Ok(parent)
    }

    pub(super) fn archive_revision(&self, file: &File) -> Result<String, Error> {
        let identity = native::identity(file).map_err(io_error)?;
        let meta = file.metadata().map_err(io_error)?;
        if !native::is_regular(&meta) {
            return Err(Error::NotRegular);
        }
        let modified = meta.modified().map_err(io_error)?;
        Ok(self.stamp(&format!("archive {identity:?} {} {modified:?}", meta.len())))
    }

    fn stamp(&self, data: &str) -> String {
        let mut bytes = data.as_bytes().to_vec();
        bytes.extend_from_slice(&self.key);
        hex(&sha256(&bytes))
    }

    fn open_dir(&self, path: &Path) -> Result<BoundDir, Error> {
        let resolved = path.canonicalize().map_err(io_error)?;
        let file = native::pin_directory(&resolved).map_err(io_error)?;
        self.checked_dir(resolved, file)
    }

    fn resolve_terminal_path(&self, r: u32, text: &str) -> Result<Reply, Error> {
        let source = crate::workspace::terminal_path::workspace_path(text, std::env::home_dir)?;
        let resolved = source.canonicalize().map_err(io_error)?;
        let path = resolved.to_str().ok_or(Error::NotUtf8)?.to_owned();
        let metadata = fs::metadata(&resolved).map_err(io_error)?;
        if metadata.is_dir() {
            let dir = self.open_dir(&resolved)?.wire;
            return Ok(Reply::ResolvedTerminalPath { r, path, kind: FileKind::Folder, size: 0, dir, row: None });
        }
        if !metadata.is_file() { return Err(Error::NotRegular); }
        let parent = resolved.parent().ok_or(Error::NoDirectory)?;
        let name = resolved.file_name().ok_or(Error::NotFound)?;
        let dir = self.open_dir(parent)?;
        let options = Options { sort: FileSort { by: wire::file_manager::SortBy::Name, direction: wire::file_manager::SortDirection::Asc }, hidden: true, folders_only: false };
        let row = self.row(&dir, name, &options, &mut native::Owners::default()).map_err(io_error)?.ok_or(Error::NotFound)?;
        if row.entry.kind != FileKind::File { return Err(Error::NotRegular); }
        Ok(Reply::ResolvedTerminalPath { r, path, kind: FileKind::File, size: row.entry.size, dir: dir.wire, row: Some(row) })
    }

    fn image_cache_dir(&self, r: u32, path: PathBuf, file: File, allowed: &dyn Fn() -> bool) -> Result<Reply, Error> {
        super::image_cache::sweep(&file, allowed);
        let dir = self.open_dir(&path)?.wire;
        let absolute = path.into_os_string().into_string().map_err(|_| Error::InvalidPath)?;
        Ok(Reply::ImageCacheDir { r, dir, absolute })
    }

    fn checked_dir(&self, resolved: PathBuf, file: File) -> Result<BoundDir, Error> {
        let identity = native::identity(&file).map_err(io_error)?;
        let dir = self.bind_dir(resolved, file, identity);
        if dir.wire.path.len() > MAX_DEPTH
            || serde_json::to_vec(&dir.wire).map_err(|_| Error::Io)?.len() > MAX_BYTES / 8
        {
            return Err(Error::Limit);
        }
        Ok(dir)
    }

    pub(super) fn bind_dir(
        &self,
        path: PathBuf,
        file: File,
        identity: native::Identity,
    ) -> BoundDir {
        let parts: Vec<_> = native::path_parts(&path)
            .iter()
            .map(|part| encode(part))
            .collect();
        let stamp = self.stamp(&format!("directory {identity:?} {parts:?}"));
        BoundDir {
            wire: FileDir { path: parts, stamp },
            file,
            path,
            identity,
        }
    }

    pub(super) fn bound_dir(&self, dir: &FileDir) -> Result<BoundDir, Error> {
        if dir.path.len() > MAX_DEPTH {
            return Err(Error::InvalidPath);
        }
        let local = directory(Some(&dir.path))?;
        if local.as_os_str().is_empty() {
            return Err(Error::InvalidPath);
        }
        let current = self.open_dir(&local)?;
        if current.wire != *dir {
            return Err(Error::Stale);
        }
        Ok(current)
    }

    pub(super) fn entry_stamp(
        &self,
        dir: &BoundDir,
        name: &str,
        pinned: &File,
    ) -> io::Result<String> {
        let identity = native::identity(pinned)?;
        Ok(self.stamp(&format!("entry {} {name} {identity:?}", dir.wire.stamp)))
    }

    pub(super) fn bound_entry(
        &self,
        entry: &FileRef,
    ) -> Result<(BoundDir, std::ffi::OsString, File), Error> {
        let dir = self.bound_dir(&entry.dir)?;
        let name = component(&entry.entry)?;
        if partial_name(&native::canonical_name(&name)) {
            return Err(Error::InUse);
        }
        let file = native::pin_child(&dir.file, &name).map_err(io_error)?;
        if self
            .entry_stamp(&dir, &entry.entry, &file)
            .map_err(io_error)?
            != entry.stamp
        {
            return Err(Error::Stale);
        }
        Ok((dir, name, file))
    }
}

fn compare(
    (a_name, a): &(OsString, FileRow),
    (b_name, b): &(OsString, FileRow),
    sort: &FileSort,
) -> Ordering {
    let a = &a.entry;
    let b = &b.entry;
    let rank = (a.kind != FileKind::Folder).cmp(&(b.kind != FileKind::Folder));
    let key = |entry: &FileEntry| match sort.by {
        SortBy::Size => (entry.kind == FileKind::File).then_some(i128::from(entry.size)),
        SortBy::Modified => entry.modified.map(i128::from),
        SortBy::Name => None,
    };
    let (left, right) = (key(a), key(b));
    let unknown = left.is_none().cmp(&right.is_none());
    let order = left.cmp(&right).then_with(|| a_name.cmp(b_name));
    rank.then(unknown)
        .then(if sort.direction == SortDirection::Desc {
            order.reverse()
        } else {
            order
        })
}

pub(super) fn verify_entry(path: &Path, file: &File) -> Result<(), Error> {
    let current = native::pin(path).map_err(io_error)?;
    if native::identity(&current).map_err(io_error)? != native::identity(file).map_err(io_error)? {
        return Err(Error::Stale);
    }
    Ok(())
}

pub(super) fn check(allowed: &dyn Fn() -> bool) -> Result<(), Error> {
    if allowed() {
        Ok(())
    } else {
        Err(Error::Denied)
    }
}

fn format(name: &OsStr) -> Option<(Preview, &'static str)> {
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => (Preview::Image, "image/png"),
        "jpg" | "jpeg" => (Preview::Image, "image/jpeg"),
        "gif" => (Preview::Image, "image/gif"),
        "webp" => (Preview::Image, "image/webp"),
        "bmp" => (Preview::Image, "image/bmp"),
        "avif" => (Preview::Image, "image/avif"),
        "heic" => (Preview::Image, "image/heic"),
        "txt" | "md" | "json" | "yaml" | "yml" | "toml" | "ini" | "csv" | "log" | "xml"
        | "html" | "htm" | "css" | "js" | "ts" | "rs" | "go" | "py" | "sh" | "ps1" | "c" | "cpp" | "h"
        | "java" | "sql" => (Preview::Text, "text/plain"),
        "pdf" => (Preview::Pdf, "application/pdf"),
        "mp4" | "m4v" => (Preview::Video, "video/mp4"),
        "webm" => (Preview::Video, "video/webm"),
        "mov" => (Preview::Video, "video/quicktime"),
        "mp3" => (Preview::Audio, "audio/mpeg"),
        "m4a" => (Preview::Audio, "audio/mp4"),
        "wav" => (Preview::Audio, "audio/wav"),
        "ogg" => (Preview::Audio, "audio/ogg"),
        "flac" => (Preview::Audio, "audio/flac"),
        _ => return None,
    })
}

fn can_open(name: &OsStr, file: &File) -> io::Result<bool> {
    if !cfg!(desktop_host) {
        return Ok(false);
    }
    let ext = Path::new(name)
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let supported = matches!(
        ext.as_str(),
        "html" | "htm" | "txt" | "md" | "csv" | "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "rtf" | "zip"
    ) || format(name).is_some_and(|(kind, _)| kind != Preview::Text);
    Ok(supported && native::is_regular(&file.metadata()?))
}

pub(super) struct Search {
    stack: Vec<(BoundDir, fs::ReadDir)>,
    query: String,
    options: Options,
    started: Instant,
    last_used: Instant,
    checked: u64,
    found: u64,
    unreadable: u64,
}

impl Search {
    fn new(dir: BoundDir, query: &str, hidden: bool) -> Result<Self, Error> {
        let iter = fs::read_dir(&dir.path).map_err(io_error)?;
        let options = Options {
            sort: FileSort {
                by: SortBy::Name,
                direction: SortDirection::Asc,
            },
            hidden,
            folders_only: false,
        };
        Ok(Self {
            stack: vec![(dir, iter)],
            // Search is a substring match on the lowercase query and filename.
            query: query.to_lowercase(),
            options,
            started: Instant::now(),
            last_used: Instant::now(),
            checked: 0,
            found: 0,
            unreadable: 0,
        })
    }

    pub(super) fn advance(
        &mut self,
        manager: &Manager,
        r: u32,
        job: u32,
        allowed: &dyn Fn() -> bool,
    ) -> Reply {
        self.last_used = Instant::now();
        let mut owners = native::Owners::default();
        let mut hits = Vec::new();
        let mut stop = None;
        let mut state = JobState::Running;
        let mut bytes = 1024;
        let volume = self.stack.first().map(|(root, _)| root.identity.0);
        for _ in 0..256 {
            if !allowed() {
                state = JobState::Cancelled;
                break;
            }
            stop = if self.started.elapsed() >= Duration::from_secs(15) {
                Some(SearchStop::Time)
            } else if self.checked >= 100_000 {
                Some(SearchStop::Entries)
            } else if self.found >= 500 {
                Some(SearchStop::Results)
            } else {
                None
            };
            if stop.is_some() {
                state = JobState::Partial;
                break;
            }
            let depth = self.stack.len();
            let Some((dir, iter)) = self.stack.last_mut() else {
                if self.unreadable > 0 {
                    state = JobState::Partial;
                    stop = Some(SearchStop::Unreadable);
                } else {
                    state = JobState::Done;
                }
                break;
            };
            let Some(item) = iter.next() else {
                self.stack.pop();
                continue;
            };
            self.checked += 1;
            let Ok(item) = item else {
                self.unreadable += 1;
                continue;
            };
            let name = item.file_name();
            let row = match manager.row(dir, &name, &self.options, &mut owners) {
                Ok(Some(row)) => row,
                Ok(None) => continue,
                Err(_) => {
                    self.unreadable += 1;
                    continue;
                }
            };
            let folder = row.entry.kind == FileKind::Folder;
            if name.to_string_lossy().to_lowercase().contains(&self.query) {
                self.found += 1;
                let hit = SearchHit {
                    dir: dir.wire.clone(),
                    row,
                };
                bytes += serde_json::to_vec(&hit).map_or(MAX_BYTES, |encoded| encoded.len() + 1);
                hits.push(hit);
            }
            if folder {
                let child = dir.path.join(&name);
                let next = (|| {
                    if depth >= MAX_DEPTH {
                        return Err(io::ErrorKind::InvalidInput.into());
                    }
                    let file = native::pin_directory(&child)?;
                    let identity = native::identity(&file)?;
                    if Some(identity.0) != volume {
                        return Ok(None);
                    }
                    let entries = fs::read_dir(&child)?;
                    Ok::<_, io::Error>(Some((manager.bind_dir(child, file, identity), entries)))
                })();
                match next {
                    Ok(Some(next)) => self.stack.push(next),
                    Ok(None) => {}
                    Err(_) => self.unreadable += 1,
                }
            }
            if bytes >= MAX_BYTES / 2
                || hits.len() >= 16
                || self.last_used.elapsed() >= Duration::from_millis(50)
            {
                break;
            }
        }
        Reply::JobUpdate {
            r,
            job,
            state,
            tree: None,
            conflict: None,
            issues: None,
            hits: Some(hits),
            stop,
            why: None,
            counts: FileCounts {
                items: self.found,
                bytes: 0,
                items_total: None,
                bytes_total: None,
                checked: Some(self.checked),
                skipped: 0,
                failed: self.unreadable,
            },
        }
    }
}

/// Runs each job on a thread of its own and keeps the answers that come within `limit`, by key. A job still
/// running then is left to finish alone.
fn answered_in_time<K, T, F>(jobs: impl IntoIterator<Item = (K, F)>, limit: Duration) -> HashMap<K, T>
where K: Eq + std::hash::Hash + Send + 'static, T: Send + 'static, F: FnOnce() -> T + Send + 'static {
    let (sender, answers) = std::sync::mpsc::channel();
    for (key, job) in jobs {
        let sender = sender.clone();
        std::thread::spawn(move || { let _ = sender.send((key, job())); });
    }
    drop(sender);
    let deadline = Instant::now() + limit;
    let mut answered = HashMap::new();
    while let Ok((key, answer)) = answers.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        answered.insert(key, answer);
    }
    answered
}

#[cfg(test)]
mod tests {
    use super::*;

    // The top of the system drive holds what Windows keeps to itself (System Volume Information, the paging file):
    // the folder lists without them.
    #[cfg(windows)]
    #[test]
    fn the_system_drive_lists_without_what_windows_will_not_open() {
        let mut fixture = Fixture::new();
        let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
        for hidden in [false, true] {
            let options = Options { sort: FileSort { by: wire::file_manager::SortBy::Name, direction: wire::file_manager::SortDirection::Asc }, hidden, folders_only: false };
            let listed = fixture.manager.list(1, Some(&[encode(OsStr::new(&drive))]), options, None, &|| true);
            assert!(matches!(listed, Ok(Reply::Listing { .. })), "hidden {hidden}: {listed:?}");
        }
    }

    #[test]
    fn a_drive_that_does_not_answer_in_time_is_left_out() {
        let started = Instant::now();
        let answered = answered_in_time([
            (1, Box::new(|| "fast") as Box<dyn FnOnce() -> &'static str + Send>),
            (2, Box::new(|| { std::thread::sleep(Duration::from_secs(5)); "dead network drive" })),
        ], Duration::from_millis(300));
        assert_eq!(answered, HashMap::from([(1, "fast")]));
        assert!(started.elapsed() < Duration::from_secs(2), "the list waits no longer than its limit");
    }

    #[test]
    fn places_name_each_drive_with_its_kind_and_file_system_and_entries_their_creation() {
        let mut fixture = Fixture::new();
        let Reply::Places { items, .. } = fixture.manager.call(Request::Places { r: 1 }, &|| true) else { panic!("places") };
        let drives: Vec<_> = items.iter().filter(|place| place.kind == PlaceKind::Drive).collect();
        assert!(!drives.is_empty(), "{items:?}");
        let volumes: Vec<_> = drives.iter().filter_map(|drive| drive.volume.as_ref()).collect();
        assert!(volumes.iter().all(|volume| volume.kind.is_some()), "{volumes:?}");
        assert!(volumes.iter().any(|volume| volume.total.is_some_and(|total| total > 0) && volume.system.is_some()), "{volumes:?}");
        fs::write(fixture.path.join("made.txt"), b"x").unwrap();
        let entry = describe(&fixture.path, OsStr::new("made.txt"), &mut native::Owners::default()).unwrap();
        // Linux keeps a birth time only where the file system and kernel give one through statx.
        if cfg!(any(windows, target_os = "macos")) { assert!(entry.created.is_some_and(|created| created > 0)); }
    }

    #[test]
    fn html_opens_as_a_document_but_previews_only_as_source() {
        let fixture = Fixture::new();
        let file = File::create(fixture.path.join("page.html")).unwrap();
        for name in ["page.html", "PAGE.HTM"].map(OsStr::new) {
            assert_eq!(can_open(name, &file).unwrap(), cfg!(desktop_host));
            assert!(matches!(format(name), Some((Preview::Text, "text/plain"))));
        }
        for name in ["script.js", "script.ps1", "page.html.exe"].map(OsStr::new) {
            assert!(!can_open(name, &file).unwrap());
        }
    }

    #[test]
    fn resolving_a_terminal_path_returns_a_stamped_file_or_directory() {
        let fixture = Fixture::new();
        let manager = &fixture.manager;
        let directory = &fixture.path;
        let path = directory.join("artifact.txt");
        fs::write(&path, b"terminal fixture").unwrap();
        let Reply::ResolvedTerminalPath { dir, row: Some(row), size, kind: FileKind::File, .. } =
            manager.resolve_terminal_path(1, path.to_str().unwrap()).unwrap() else { panic!("expected file") };
        assert!(size > 0);
        assert!(!row.stamp.is_empty());
        assert_eq!(manager.bound_dir(&dir).unwrap().path, directory.canonicalize().unwrap());
        for text in [directory.to_str().unwrap().to_owned(), format!("{}{}", directory.display(), std::path::MAIN_SEPARATOR)] {
            assert!(matches!(manager.resolve_terminal_path(2, &text).unwrap(),
                Reply::ResolvedTerminalPath { kind: FileKind::Folder, row: None, .. }));
        }
        let missing = directory.join("missing-deskway-terminal-path-fixture");
        assert!(matches!(manager.resolve_terminal_path(3, missing.to_str().unwrap()), Err(Error::NotFound)));
    }

    use wire::file_manager::{Choice, DeleteMode};

    struct Fixture {
        path: PathBuf,
        manager: Manager,
    }

    impl Fixture {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("deskway-manager-{}", hex(&random::<8>())));
            fs::create_dir(&path).unwrap();
            Self {
                path: path.canonicalize().unwrap(),
                manager: Manager::default(),
            }
        }

        fn dir(&self, path: &str) -> FileDir {
            self.manager.open_dir(&self.path.join(path)).unwrap().wire
        }

        fn entry(&self, path: &str, name: &str) -> FileRef {
            let dir = self.manager.open_dir(&self.path.join(path)).unwrap();
            let pin = native::pin(&dir.path.join(name)).unwrap();
            let entry = encode(OsStr::new(name));
            let stamp = self.manager.entry_stamp(&dir, &entry, &pin).unwrap();
            FileRef {
                dir: dir.wire,
                entry,
                stamp,
            }
        }

        fn start(&mut self, op: JobOp) -> u32 {
            let reply = self.manager.call(Request::JobStart { r: 1, op }, &|| true);
            let Reply::JobStarted { job, .. } = reply else {
                panic!("{reply:?}")
            };
            job
        }

        fn next(&mut self, job: u32) -> Reply {
            self.manager.call(Request::JobNext { r: 2, job }, &|| true)
        }

        /// Archive jobs run on a background thread: a loaded machine can take a while.
        fn finish(&mut self, job: u32) -> Reply {
            let deadline = std::time::Instant::now() + Duration::from_secs(20);
            while std::time::Instant::now() < deadline {
                let reply = self.next(job);
                if !matches!(
                    reply,
                    Reply::JobUpdate {
                        state: JobState::Running,
                        ..
                    }
                ) {
                    return reply;
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            panic!("file job did not finish")
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            self.manager = Manager::default();
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn system_file_browser_rejects_revoked_access_and_stale_references() {
        let mut fixture = Fixture::new();
        fs::write(fixture.path.join("test.exe"), b"test").unwrap();
        let mut entry = fixture.entry("", "test.exe");
        let mut dir = fixture.dir("");
        for request in [
            Request::OpenFolder { r: 1, dir: dir.clone() },
            Request::RevealEntry { r: 2, entry: entry.clone() },
        ] {
            let id = request.id();
            assert!(matches!(fixture.manager.call(request, &|| false),
                Reply::Error { r, why: Error::Denied } if r == id));
        }
        dir.stamp.clear();
        entry.stamp.clear();
        for request in [
            Request::OpenFolder { r: 3, dir },
            Request::RevealEntry { r: 4, entry },
        ] {
            assert!(matches!(fixture.manager.call(request, &|| true),
                Reply::Error { why: Error::Stale, .. }));
        }
    }

    #[test]
    fn resolving_a_stamped_directory_preserves_its_native_path() {
        let mut fixture = Fixture::new();
        let path = fixture.path.join("build.");
        fs::create_dir(&path).unwrap();
        let dir = fixture.dir("build.");
        let reply = fixture.manager.call(Request::ResolveDir { r: 1, text: None, dir: Some(dir.clone()) }, &|| true);
        let Reply::Directory { dir: resolved, absolute: Some(absolute), .. } = reply else { panic!("{reply:?}") };
        assert_eq!(resolved, dir);
        assert_eq!(Path::new(&absolute), path);
        assert!(matches!(fixture.manager.call(Request::ResolveDir { r: 2, text: Some(absolute), dir: None }, &|| true),
            Reply::Directory { dir: reopened, .. } if reopened == dir));
        let stale = FileDir { stamp: "stale".into(), ..dir };
        assert!(matches!(fixture.manager.call(Request::ResolveDir { r: 3, text: None, dir: Some(stale) }, &|| true),
            Reply::Error { why: Error::Stale, .. }));
    }

    #[test]
    fn image_cache_directory_stamp_survives_reopening_for_upload() {
        let f = Fixture::new();
        let (path, cache) = super::super::image_cache::open_at(&f.path, &["Cache", "images"], true, &|| true).unwrap();
        let Reply::ImageCacheDir { dir, absolute, .. } = f.manager.image_cache_dir(1, path.clone(), cache, &|| true).unwrap() else {
            panic!("expected an image cache directory");
        };
        assert_eq!(Path::new(&absolute), path);
        assert_eq!(f.manager.bound_dir(&dir).unwrap().path, path.canonicalize().unwrap());
    }

    #[test]
    fn image_cache_only_expires_old_regular_files_at_its_top_level() {
        use super::super::image_cache;
        use std::time::SystemTime;

        let f = Fixture::new();
        let parts = &["Cache", "images"];
        assert!(image_cache::open_at(&f.path, parts, false, &|| true).is_err());
        let (path, cache) = image_cache::open_at(&f.path, parts, true, &|| true).unwrap();
        assert_eq!(path, f.path.join("Cache").join("images"));

        let old = SystemTime::now() - Duration::from_secs(4 * 24 * 60 * 60);
        let expired = path.join("expired.png");
        let outside = f.path.join("outside.png");
        let nested = path.join("nested");
        fs::create_dir(&nested).unwrap();
        for file in [&expired, &outside, &nested.join("old.png")] {
            File::create(file).unwrap().set_modified(old).unwrap();
        }
        fs::write(path.join("fresh.png"), b"fresh").unwrap();
        let link = path.join("link.png");
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&outside, &link);
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&outside, &link);

        image_cache::sweep(&cache, &|| false);
        assert!(expired.exists());
        image_cache::sweep(&cache, &|| true);
        assert!(!expired.exists());
        assert!(path.join("fresh.png").is_file());
        assert!(nested.join("old.png").is_file());
        assert!(outside.is_file());
        if linked.is_ok() {
            assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        }
    }

    #[test]
    fn cancelled_searches_release_their_slots_without_another_poll() {
        let mut f = Fixture::new();
        for _ in 0..JOB_LIMIT * 2 {
            let job = f.start(JobOp::Search { dir: f.dir(""), query: "note".into(), hidden: false });
            assert!(matches!(f.manager.call(Request::JobCancel { r: 2, job }, &|| true), Reply::Ok { .. }));
            assert!(matches!(f.next(job), Reply::Error { why: Error::Stale, .. }));
        }
    }

    #[test]
    fn a_staged_move_keeps_the_source_if_the_published_destination_changes() {
        for change in ["none", "missing", "replaced", "contents", "size"] {
            let mut f = Fixture::new();
            fs::create_dir(f.path.join("target")).unwrap();
            let source = f.path.join("note.txt");
            let destination = f.path.join("target/note.txt");
            fs::write(&source, b"source").unwrap();
            fs::write(&destination, b"old").unwrap();
            let job = f.start(JobOp::Move {
                entries: vec![f.entry("", "note.txt")],
                target: f.dir("target"),
            });
            // Replacement takes the staged copy-and-remove path even on a single volume.
            let Reply::JobUpdate { conflict: Some(conflict), .. } = f.next(job) else {
                panic!("expected a move conflict");
            };
            assert!(matches!(
                f.manager.call(Request::JobAnswer {
                    r: 3, job, seq: conflict.seq, choice: Choice::Replace, rest: None,
                }, &|| true),
                Reply::Ok { .. }
            ));
            for _ in 0..16 {
                if fs::read(&destination).unwrap() == b"source" {
                    break;
                }
                assert!(matches!(f.next(job), Reply::JobUpdate { state: JobState::Running, .. }));
            }
            assert_eq!(fs::read(&destination).unwrap(), b"source");
            assert!(source.exists());
            match change {
                "missing" => fs::rename(&destination, f.path.join("displaced")).unwrap(),
                "replaced" => {
                    fs::rename(&destination, f.path.join("displaced")).unwrap();
                    fs::write(&destination, b"source").unwrap();
                }
                "contents" => fs::write(&destination, b"edited").unwrap(),
                "size" => fs::write(&destination, b"new").unwrap(),
                _ => {}
            }
            let reply = f.finish(job);
            if change == "none" {
                assert!(matches!(reply, Reply::JobUpdate { state: JobState::Done, .. }));
                assert!(!source.exists());
                assert_eq!(fs::read(destination).unwrap(), b"source");
            } else {
                assert!(matches!(reply, Reply::JobUpdate { why: Some(Error::Unconfirmed), .. }), "{change}: {reply:?}");
                assert_eq!(fs::read(source).unwrap(), b"source");
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_unix_root_is_a_stamped_directory_for_search_and_transfers() {
        let mut f = Fixture::new();
        let Reply::Listing { dir: Some(root), rows, .. } = f.manager.call(Request::List {
            r: 1,
            path: Some(vec![]),
            sort: FileSort { by: SortBy::Name, direction: SortDirection::Asc },
            hidden: false,
            folders_only: true,
            cursor: None,
        }, &|| true) else {
            panic!("expected the Unix root listing");
        };
        assert!(root.path.is_empty());
        f.start(JobOp::Search { dir: root.clone(), query: "deskway".into(), hidden: false });
        let (path, file) = f.manager.stamped(StampedRequest::Upload {
            path: root.path.clone(), stamp: root.stamp, name: "deskway-test.txt".into(), size: 0,
        }, &|| true).unwrap();
        assert_eq!(path, Path::new("/deskway-test.txt"));
        assert!(matches!(file, StampedFile::Upload(_)));

        // A folder in / reaches the download kind check without needing a writable root.
        let row = rows.first().unwrap();
        assert!(matches!(f.manager.stamped(StampedRequest::Download {
            path: root.path, stamp: row.stamp.clone(), entry: row.entry.name.clone(),
        }, &|| true), Err(wire::file_transfer::Error::NotRegular)));
    }

    #[test]
    fn closing_manager_jobs_discards_unpublished_staging() {
        let mut f = Fixture::new();
        let target = f.path.join("target");
        fs::create_dir(&target).unwrap();
        fs::write(f.path.join("note.txt"), b"source").unwrap();
        let job = f.start(JobOp::Copy {
            entries: vec![f.entry("", "note.txt")], target: f.dir("target"),
        });
        assert!(matches!(f.next(job), Reply::JobUpdate { state: JobState::Running, .. }));
        assert_eq!(fs::read_dir(&target).unwrap().count(), 1);
        f.manager.close();
        assert_eq!(fs::read_dir(&target).unwrap().count(), 0);
        assert!(matches!(f.next(job), Reply::Error { why: Error::Cancelled, .. }));
    }

    #[test]
    fn an_empty_zip_is_accepted() {
        let mut f = Fixture::new();
        let file = File::create(f.path.join("empty.zip")).unwrap();
        drop(zip::ZipWriter::new(file).finish().unwrap());
        let entry = f.entry("", "empty.zip");
        assert!(matches!(
            f.manager.call(Request::ArchiveInfo { r: 1, entry }, &|| true),
            Reply::ArchiveInfo { items: 0, bytes: 0, .. }
        ));
    }

    #[test]
    fn a_changed_copy_destination_requires_a_new_choice() {
        let mut f = Fixture::new();
        fs::create_dir(f.path.join("target")).unwrap();
        fs::write(f.path.join("note.txt"), "source").unwrap();
        fs::write(f.path.join("target/note.txt"), "existing").unwrap();
        let job = f.start(JobOp::Copy {
            entries: vec![f.entry("", "note.txt")],
            target: f.dir("target"),
        });
        let Reply::JobUpdate {
            conflict: Some(conflict),
            state: JobState::Conflict,
            ..
        } = f.next(job)
        else {
            panic!("expected a conflict")
        };
        let answer = |f: &mut Fixture, seq, choice| {
            assert!(matches!(
                f.manager.call(
                    Request::JobAnswer {
                        r: 3,
                        job,
                        seq,
                        choice,
                        rest: Some(true),
                    },
                    &|| true
                ),
                Reply::Ok { .. }
            ));
        };
        answer(&mut f, conflict.seq, Choice::Replace);
        fs::write(f.path.join("target/note.txt"), "a newer version").unwrap();
        let Reply::JobUpdate {
            conflict: Some(conflict),
            state: JobState::Conflict,
            ..
        } = f.next(job)
        else {
            panic!("expected a new conflict")
        };
        assert!(conflict.changed);
        answer(&mut f, conflict.seq, Choice::KeepBoth);
        assert!(matches!(
            f.finish(job),
            Reply::JobUpdate {
                state: JobState::Done,
                ..
            }
        ));
        assert_eq!(
            fs::read(f.path.join("target/note.txt")).unwrap(),
            b"a newer version"
        );
        assert_eq!(
            fs::read(f.path.join("target/note (2).txt")).unwrap(),
            b"source"
        );
        assert_eq!(fs::read(f.path.join("note.txt")).unwrap(), b"source");
    }

    #[test]
    fn permanent_delete_removes_a_tree_without_following_links() {
        let mut f = Fixture::new();
        fs::create_dir_all(f.path.join("tree/inner")).unwrap();
        fs::write(f.path.join("tree/inner/note.txt"), "inside").unwrap();
        fs::create_dir(f.path.join("outside")).unwrap();
        fs::write(f.path.join("outside/keep.txt"), "outside").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(f.path.join("outside"), f.path.join("tree/link")).unwrap();
        #[cfg(windows)]
        {
            let link = f.path.join("tree/link");
            let destination = f.path.join("outside");
            let strip = |path: &Path| {
                path.to_string_lossy()
                    .trim_start_matches(r"\\?\")
                    .to_owned()
            };
            let junction = std::process::Command::new("cmd.exe")
                .args(["/C", "mklink", "/J", &strip(&link), &strip(&destination)])
                .output()
                .unwrap();
            assert!(
                junction.status.success(),
                "{}",
                String::from_utf8_lossy(&junction.stderr)
            );
        }
        let job = f.start(JobOp::Delete {
            entries: vec![f.entry("", "tree")],
            mode: DeleteMode::Permanent,
        });
        assert!(matches!(
            f.finish(job),
            Reply::JobUpdate {
                state: JobState::Done,
                ..
            }
        ));
        assert!(!f.path.join("tree").exists());
        assert!(f.path.join("outside/keep.txt").is_file());
    }

    #[test]
    fn text_save_checks_the_latest_revision_and_keeps_the_original_on_conflict() {
        let mut f = Fixture::new();
        let path = f.path.join("notes.txt");
        fs::write(&path, b"\\xef\\xbb\\xbfexample\\r\\n").unwrap();
        let reply = f.manager.call(
            Request::ContentOpen {
                r: 1,
                entry: f.entry("", "notes.txt"),
                purpose: ContentPurpose::Edit,
            },
            &|| true,
        );
        let Reply::Content {
            handle,
            revision: base,
            ..
        } = reply
        else {
            panic!("{reply:?}")
        };
        fs::write(&path, b"changed outside").unwrap();
        let result = f
            .manager
            .content(
                ContentWork::TextCheck {
                    handle: handle.clone(),
                    base: base.clone(),
                    overwrite: None,
                },
                &|| true,
            )
            .unwrap();
        let ContentResult::Changed(revision) = result else {
            panic!("expected a text conflict")
        };
        fs::write(&path, b"a second change").unwrap();
        let save = |f: &mut Fixture, revision| {
            f.manager
                .content(
                    ContentWork::TextCommit {
                        handle: handle.clone(),
                        revision,
                        data: STANDARD.encode(b"\\xef\\xbb\\xbfdraft\\r\\n"),
                    },
                    &|| true,
                )
                .unwrap()
        };
        let ContentResult::Changed(revision) = save(&mut f, revision) else {
            panic!("the second change also needs approval")
        };
        assert_eq!(fs::read(&path).unwrap(), b"a second change");
        assert!(matches!(save(&mut f, revision), ContentResult::Saved(_)));
        assert_eq!(fs::read(&path).unwrap(), b"\\xef\\xbb\\xbfdraft\\r\\n");
    }

    #[test]
    fn archive_preflight_refuses_unsafe_members_before_creating_a_destination() {
        use std::io::Write;
        use zip::write::SimpleFileOptions;

        let mut f = Fixture::new();
        for names in [
            vec!["../outside.txt"],
            vec!["/absolute.txt"],
            vec!["C:/absolute.txt"],
            vec!["folder\\\\file.txt"],
            vec!["folder/file:stream"],
            vec!["NUL.txt"],
            vec!["a//b.txt"],
            vec!["folder/../file.txt"],
            vec!["FILE.txt", "file.txt"],
            vec!["clash", "clash/file.txt"],
        ] {
            let path = f.path.join("unsafe.zip");
            let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
            for name in &names {
                zip.start_file(*name, SimpleFileOptions::default()).unwrap();
                zip.write_all(b"x").unwrap();
            }
            drop(zip.finish().unwrap());
            let entry = f.entry("", "unsafe.zip");
            assert!(
                matches!(
                    f.manager
                        .call(Request::ArchiveInfo { r: 1, entry }, &|| true),
                    Reply::Error {
                        why: Error::UnsafeArchive,
                        ..
                    }
                ),
                "{names:?}"
            );
        }
    }

    #[test]
    fn streamed_zip_is_stored_and_named_zip_extracts_with_empty_folders() {
        let mut f = Fixture::new();
        fs::create_dir_all(f.path.join("from/empty")).unwrap();
        fs::write(f.path.join("from/data.txt"), "zip me").unwrap();
        let entries = vec![f.entry("", "from")];
        let ContentResult::Handle(handle) = f
            .manager
            .content(ContentWork::ZipOpen(entries.clone()), &|| true)
            .unwrap()
        else {
            panic!("expected a ZIP handle")
        };
        let mut bytes = Vec::new();
        loop {
            let request = ContentWork::ZipRead {
                handle: handle.clone(),
                offset: bytes.len() as u64,
            };
            let ContentResult::Chunk(chunk) = f.manager.content(request, &|| true).unwrap() else {
                panic!("expected archive bytes")
            };
            if chunk.is_empty() {
                break;
            }
            bytes.extend(STANDARD.decode(chunk).unwrap());
        }
        f.manager
            .content(ContentWork::ZipClose(handle), &|| true)
            .unwrap();
        let mut zip = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
        assert_eq!(zip.len(), 3);
        assert_eq!(
            zip.by_name("from/data.txt").unwrap().compression(),
            zip::CompressionMethod::Stored
        );

        let job = f.start(JobOp::Zip {
            entries,
            name: "named.zip".into(),
            target: f.dir(""),
        });
        assert!(matches!(
            f.finish(job),
            Reply::JobUpdate {
                state: JobState::Done,
                ..
            }
        ));
        let entry = f.entry("", "named.zip");
        let info = f.manager.call(
            Request::ArchiveInfo {
                r: 4,
                entry: entry.clone(),
            },
            &|| true,
        );
        let Reply::ArchiveInfo { revision, .. } = info else {
            panic!("{info:?}")
        };
        let job = f.start(JobOp::Extract {
            entry,
            revision,
            target: f.dir(""),
            new_folder: Some("out".into()),
        });
        assert!(matches!(
            f.finish(job),
            Reply::JobUpdate {
                state: JobState::Done,
                ..
            }
        ));
        assert!(f.path.join("out/from/empty").is_dir());
        assert_eq!(
            fs::read(f.path.join("out/from/data.txt")).unwrap(),
            b"zip me"
        );
    }

    #[test]
    fn sorted_pages_freeze_order_and_bind_cursor_to_options_and_lease() {
        let folder = std::env::temp_dir().join(format!("deskway-index-{}", hex(&random::<8>())));
        fs::create_dir(&folder).unwrap();
        fs::create_dir(folder.join("folder")).unwrap();
        fs::write(folder.join(".hidden"), []).unwrap();
        for n in 0..PAGE {
            fs::write(folder.join(format!("file-{n:03}")), vec![0; n]).unwrap();
        }
        let folder = folder.canonicalize().unwrap();
        let path = native::path_parts(&folder)
            .iter()
            .map(|part| encode(part))
            .collect::<Vec<_>>();
        let sort = FileSort {
            by: SortBy::Size,
            direction: SortDirection::Desc,
        };
        let list = |sort, hidden, cursor| Request::List {
            r: 1,
            path: Some(path.clone()),
            sort,
            hidden,
            folders_only: false,
            cursor,
        };
        let mut manager = Manager::default();
        let Reply::Listing {
            rows,
            cursor: Some(cursor),
            count,
            ..
        } = manager.call(list(sort.clone(), false, None), &|| true)
        else {
            panic!("the first page needs a cursor");
        };
        assert_eq!(count, PAGE as u64 + 1);
        assert_eq!(rows[0].entry.kind, FileKind::Folder);
        assert_eq!(rows[1].entry.size, PAGE as u64 - 1);
        for (same_lease, hidden) in [(false, false), (true, true)] {
            let mut other = Manager::default();
            let executor = if same_lease { &mut manager } else { &mut other };
            assert!(matches!(
                executor.call(list(sort.clone(), hidden, Some(cursor.clone())), &|| true),
                Reply::Error {
                    why: Error::Stale,
                    ..
                }
            ));
        }
        fs::write(folder.join("file-000"), vec![0; PAGE + 1]).unwrap();
        let Reply::Listing {
            rows,
            cursor: None,
            count,
            ..
        } = manager.call(list(sort, false, Some(cursor)), &|| true)
        else {
            panic!("the second page should finish the index");
        };
        assert_eq!(count, PAGE as u64 + 1);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].entry.size, 0);
        fs::remove_dir_all(folder).unwrap();
    }
}
