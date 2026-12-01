//! Lease-scoped file jobs. Each pull advances a bounded set of filesystem steps.

use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::{OsStr, OsString};
use std::fs::{File, Metadata};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc::{self, Receiver, TryRecvError},
    Arc,
};
use std::time::{Instant, SystemTime};

use sha2::{Digest, Sha256};
use wire::file_manager::{
    Choice, DeleteMode, Error, FileConflict, FileCounts, FileIssue, FileRef, ItemKind, JobOp,
    JobState, Reply, TreeItem,
};

use super::archive;
use super::engine::partial_name;
use super::engine::{encode, new_name};
use super::manager::{browse_error, check, io_error, BoundDir, Manager, Search};
use super::transfer::Staged;
use crate::platform::file_metadata as native;
use crate::workspace::Upload;

pub(super) const MAX_ITEMS: usize = 20_000;
pub(super) const MAX_DEPTH: usize = 64;
const MAX_SELECTION: usize = 128;
const STEP_BYTES: usize = 1024 * 1024;

pub(super) fn validate_selection(entries: &[FileRef]) -> Result<(), Error> {
    if entries.is_empty() || entries.len() > MAX_SELECTION {
        return Err(Error::Limit);
    }
    let mut seen = HashSet::new();
    if !entries
        .iter()
        .all(|entry| seen.insert((&entry.dir.stamp, &entry.entry)))
    {
        return Err(Error::InvalidPath);
    }
    Ok(())
}

pub(super) struct Directory {
    pub file: File,
    pub identity: native::Identity,
    pub path: PathBuf,
    // Keep the ancestors pinned while a descendant is in use.
    _parent: Option<Arc<Self>>,
}

impl From<BoundDir> for Directory {
    fn from(dir: BoundDir) -> Self {
        Self {
            file: dir.file,
            identity: dir.identity,
            path: dir.path,
            _parent: None,
        }
    }
}

impl Directory {
    pub fn path(&self) -> Result<PathBuf, Error> {
        let path = native::pinned_path(&self.file).map_err(io_error)?;
        #[cfg(not(target_os = "linux"))]
        {
            let pin = native::pin_directory(&path).map_err(io_error)?;
            if native::identity(&pin).map_err(io_error)? != self.identity {
                return Err(Error::Stale);
            }
        }
        Ok(path)
    }

    pub fn child(
        self: &Arc<Self>,
        name: &OsStr,
        create: bool,
        reuse: bool,
        allowed: &dyn Fn() -> bool,
    ) -> Result<Arc<Self>, Error> {
        let file = if create {
            native::make_child_dir(&self.file, name, reuse, allowed)
        } else {
            native::pin_child_dir(&self.file, name)
        }
        .map_err(io_error)?;
        let identity = native::identity(&file).map_err(io_error)?;
        if !native::same_mount(&self.file, &file).map_err(io_error)? {
            return Err(Error::Unsupported);
        }
        Ok(Arc::new(Self {
            file,
            identity,
            path: self.path.join(name),
            _parent: Some(self.clone()),
        }))
    }
}

#[derive(Clone)]
pub(super) struct Node {
    pub parent: Arc<Directory>,
    pub name: OsString,
    pub relative: Vec<OsString>,
    pub expected: native::Identity,
}

#[derive(Clone, Copy)]
pub(super) enum WalkPolicy {
    Browser,
    Ai,
}

impl Node {
    pub fn path(&self) -> Result<PathBuf, Error> {
        Ok(self.parent.path()?.join(&self.name))
    }

    pub fn pin(&self) -> Result<File, Error> {
        let file = native::pin_child(&self.parent.file, &self.name).map_err(io_error)?;
        if native::identity(&file).map_err(io_error)? != self.expected {
            return Err(Error::Stale);
        }
        Ok(file)
    }

    pub fn children(&self, policy: WalkPolicy, allowed: &dyn Fn() -> bool) -> Result<Vec<Self>, Error> {
        let browser = matches!(policy, WalkPolicy::Browser);
        if browser && self.relative.len() >= MAX_DEPTH {
            return Err(Error::Limit);
        }
        let parent = self.parent.child(&self.name, false, true, allowed)?;
        if parent.identity != self.expected {
            return Err(Error::Stale);
        }
        let mut children = Vec::new();
        let mut failure = None;
        let path = parent.path()?;
        native::read_names(&path, |name, _| {
            let result = (|| {
                check(allowed)?;
                if browser && children.len() >= MAX_ITEMS {
                    return Err(Error::Limit);
                }
                if browser && partial_name(&native::canonical_name(name)) {
                    return Err(Error::InUse);
                }
                let pin = native::pin_child(&parent.file, name).map_err(io_error)?;
                let mut relative = self.relative.clone();
                relative.push(name.to_os_string());
                children.push(Self {
                    parent: parent.clone(),
                    name: name.to_os_string(),
                    relative,
                    expected: native::identity(&pin).map_err(io_error)?,
                });
                Ok(())
            })();
            if let Err(error) = result {
                failure = Some(error);
                return Err(io::ErrorKind::Interrupted.into());
            }
            Ok(())
        })
        .map_err(|error| failure.unwrap_or_else(|| io_error(error)))?;
        Ok(children)
    }

    fn remove(&self, allowed: &dyn Fn() -> bool) -> Result<(), Error> {
        let file = self.pin()?;
        let meta = file.metadata().map_err(io_error)?;
        if !native::is_link(&meta)
            && !native::same_mount(&self.parent.file, &file).map_err(io_error)?
        {
            return Err(Error::Unsupported);
        }
        drop(file);
        native::remove_checked(&self.parent.file, &self.name, self.expected, allowed).map_err(io_error)
    }

    fn tree_item(&self, manager: &Manager, pin: &File, meta: &Metadata) -> Result<TreeItem, Error> {
        let relative = self
            .relative
            .iter()
            .map(|part| part.to_str().ok_or(Error::InvalidName).map(str::to_owned))
            .collect::<Result<_, _>>()?;
        let dir = manager.bind_dir(
            self.parent.path.clone(),
            self.parent.file.try_clone().map_err(io_error)?,
            self.parent.identity,
        );
        let entry = encode(&self.name);
        let stamp = manager.entry_stamp(&dir, &entry, pin).map_err(io_error)?;
        let kind = item_kind(meta)?;
        Ok(TreeItem {
            entry: FileRef {
                dir: dir.wire,
                entry,
                stamp,
            },
            relative,
            kind,
            size: (kind == ItemKind::File).then(|| meta.len()),
        })
    }
}

pub(super) fn roots(manager: &Manager, entries: &[FileRef]) -> Result<Vec<Node>, Error> {
    validate_selection(entries)?;
    entries
        .iter()
        .map(|entry| {
            let (parent, name, file) = manager.bound_entry(entry)?;
            Ok(Node {
                parent: Arc::new(parent.into()),
                relative: vec![name.clone()],
                name,
                expected: native::identity(&file).map_err(io_error)?,
            })
        })
        .collect()
}

pub(super) fn remove_recursive(path: &Path, policy: WalkPolicy) -> io::Result<()> {
    let name = path
        .file_name()
        .ok_or(io::ErrorKind::InvalidInput)?
        .to_os_string();
    let parent_path = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
        .canonicalize()?;
    let parent = native::pin_directory(&parent_path)?;
    let identity = native::identity(&parent)?;
    let pin = native::pin(&native::pinned_path(&parent)?.join(&name))?;
    let root = Node {
        parent: Arc::new(Directory {
            file: parent,
            identity,
            path: parent_path,
            _parent: None,
        }),
        relative: vec![name.clone()],
        name,
        expected: native::identity(&pin)?,
    };
    drop(pin);
    let result = (|| {
        let mut pending = vec![(root, false)];
        while let Some((node, visited)) = pending.pop() {
            let meta = node.pin()?.metadata().map_err(io_error)?;
            if !visited && meta.is_dir() && !native::is_link(&meta) {
                let children = node.children(policy, &|| true)?;
                pending.push((node, true));
                pending.extend(children.into_iter().map(|child| (child, false)));
            } else {
                node.remove(&|| true)?;
            }
        }
        Ok(())
    })();
    result.map_err(|why| match why {
        Error::NotFound => io::ErrorKind::NotFound.into(),
        Error::NotEmpty => io::ErrorKind::DirectoryNotEmpty.into(),
        Error::Denied => io::ErrorKind::PermissionDenied.into(),
        Error::Unsupported => io::ErrorKind::Unsupported.into(),
        _ => io::Error::other(why.as_str()),
    })
}

pub(super) fn item_kind(meta: &Metadata) -> Result<ItemKind, Error> {
    if native::is_regular(meta) {
        Ok(ItemKind::File)
    } else if meta.is_dir() && !native::is_link(meta) {
        Ok(ItemKind::Folder)
    } else {
        Err(Error::Unsupported)
    }
}

pub(super) fn transfer_error(error: wire::file_transfer::Error) -> Error {
    serde_json::to_value(error)
        .ok()
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or(Error::Io)
}

pub(super) fn copy_bytes(
    reader: &mut impl Read,
    writer: &mut impl Write,
    size: u64,
    allowed: &dyn Fn() -> bool,
    progress: &dyn Fn(u64),
) -> Result<u64, Error> {
    let mut buffer = vec![0; 128 * 1024];
    let mut total = 0u64;
    loop {
        check(allowed)?;
        let length = reader.read(&mut buffer).map_err(io_error)?;
        if length == 0 {
            return Ok(total);
        }
        total += length as u64;
        if total > size {
            return Err(Error::Size);
        }
        writer.write_all(&buffer[..length]).map_err(io_error)?;
        progress(length as u64);
    }
}

#[derive(Clone, PartialEq, Eq)]
struct Snapshot {
    id: native::Identity,
    kind: Option<ItemKind>,
    size: u64,
    modified: std::time::SystemTime,
    modified_ms: i64,
}

fn snapshot(path: &Path) -> Result<Option<Snapshot>, Error> {
    let file = match native::pin(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(io_error(error)),
    };
    let meta = file.metadata().map_err(io_error)?;
    Ok(Some(Snapshot {
        id: native::identity(&file).map_err(io_error)?,
        kind: item_kind(&meta).ok(),
        size: meta.len(),
        modified: meta.modified().map_err(io_error)?,
        modified_ms: native::modified(&meta).saturating_mul(1000),
    }))
}

type Class = (bool, Option<bool>);

struct Pending {
    conflict: FileConflict,
    observed: Snapshot,
    choice: Option<Choice>,
    class: Class,
}

#[derive(Clone)]
enum Action {
    Visit(Node, Option<Arc<Directory>>),
    Remove(Node),
    ExtractRoot(Arc<Directory>, OsString),
    Extract(archive::Member),
    Zip(Arc<Directory>, OsString),
}

impl Action {
    fn name(&self) -> String {
        match self {
            Self::Visit(node, _) | Self::Remove(node) => node.name.to_string_lossy().into_owned(),
            Self::Extract(member) => member.name.clone(),
            Self::ExtractRoot(_, name) | Self::Zip(_, name) => name.to_string_lossy().into_owned(),
        }
    }
}

enum Work {
    Copy {
        moving: bool,
    },
    Delete(DeleteMode),
    Tree,
    Zip(Arc<Vec<archive::Source>>),
    Extract {
        archive: Option<archive::Extraction>,
        folders: HashMap<Vec<String>, Arc<Directory>>,
    },
}

struct Copying {
    file: File,
    source: Node,
    expected: Metadata,
    output: Staged,
    digest: Sha256,
    remaining: u64,
    phase: CopyPhase,
    moving: bool,
    action: Action,
}

struct Batch {
    work: Work,
    actions: VecDeque<Action>,
    pending: Option<Pending>,
    copying: Option<Copying>,
    background: Option<Background>,
    defaults: HashMap<Class, Choice>,
    seq: u32,
    fresh_choice: bool,
    visited: usize,
    counts: FileCounts,
    why: Option<Error>,
}

enum Operation {
    Search(Search),
    Batch(Box<Batch>),
}

pub(super) struct Job {
    operation: Operation,
    pub last_used: Instant,
    cancelled: bool,
}

impl Job {
    pub fn search(search: Search) -> Self {
        Self {
            operation: Operation::Search(search),
            last_used: Instant::now(),
            cancelled: false,
        }
    }

    pub fn new(manager: &Manager, op: JobOp, allowed: &dyn Fn() -> bool) -> Result<Self, Error> {
        let mut actions = VecDeque::new();
        let moving = matches!(op, JobOp::Move { .. });
        let (work, extracted) = match op {
            JobOp::Copy { entries, target } | JobOp::Move { entries, target } => {
                let target = Arc::new(Directory::from(manager.bound_dir(&target)?));
                for source in roots(manager, &entries)? {
                    let meta = source.pin()?.metadata().map_err(io_error)?;
                    item_kind(&meta)?;
                    if moving && source.parent.identity == target.identity {
                        return Err(Error::InvalidPath);
                    }
                    if meta.is_dir() {
                        for ancestor in target.path.ancestors() {
                            let pin = native::pin_directory(ancestor).map_err(io_error)?;
                            if native::identity(&pin).map_err(io_error)? == source.expected {
                                return Err(Error::InvalidPath);
                            }
                        }
                    }
                    actions.push_back(Action::Visit(source, Some(target.clone())));
                }
                (Work::Copy { moving }, None)
            }
            JobOp::Delete { entries, mode } => {
                actions.extend(
                    roots(manager, &entries)?
                        .into_iter()
                        .map(|node| Action::Visit(node, None)),
                );
                (Work::Delete(mode), None)
            }
            JobOp::Tree { entries } => {
                actions.extend(
                    roots(manager, &entries)?
                        .into_iter()
                        .map(|node| Action::Visit(node, None)),
                );
                (Work::Tree, None)
            }
            JobOp::Zip {
                entries,
                target,
                name,
            } => {
                let name = new_name(&name).map_err(browse_error)?.to_os_string();
                if !name
                    .to_str()
                    .is_some_and(|name| name.to_ascii_lowercase().ends_with(".zip"))
                {
                    return Err(Error::InvalidName);
                }
                let target = Arc::new(Directory::from(manager.bound_dir(&target)?));
                let sources = archive::sources(roots(manager, &entries)?, allowed)?;
                actions.push_back(Action::Zip(target, name));
                (Work::Zip(Arc::new(sources)), None)
            }
            JobOp::Extract {
                entry,
                revision,
                target,
                new_folder,
            } => {
                let target = Arc::new(Directory::from(manager.bound_dir(&target)?));
                let (_, _, pin) = manager.bound_entry(&entry)?;
                if manager.archive_revision(&pin)? != revision {
                    return Err(Error::Changed);
                }
                let archive = archive::Extraction::open(&pin, allowed)?;
                archive.check_space(&target.path()?)?;
                let new_folder = new_folder
                    .as_deref()
                    .map(new_name)
                    .transpose()
                    .map_err(browse_error)?;
                let mut folders = HashMap::new();
                if let Some(name) = new_folder {
                    actions.push_back(Action::ExtractRoot(target, name.to_os_string()));
                } else {
                    folders.insert(Vec::new(), target);
                }
                actions.extend(archive.members().iter().cloned().map(Action::Extract));
                let counts = (archive.items(), archive.bytes());
                (
                    Work::Extract {
                        archive: Some(archive),
                        folders,
                    },
                    Some(counts),
                )
            }
            JobOp::Search { .. } => return Err(Error::Protocol),
        };
        let counts = FileCounts {
            items: 0,
            bytes: 0,
            items_total: extracted.map(|pair| pair.0),
            bytes_total: extracted.map(|pair| pair.1),
            checked: None,
            skipped: 0,
            failed: 0,
        };
        Ok(Self {
            operation: Operation::Batch(Box::new(Batch {
                work,
                actions,
                pending: None,
                copying: None,
                background: None,
                defaults: HashMap::new(),
                seq: 0,
                fresh_choice: false,
                visited: 0,
                counts,
                why: None,
            })),
            last_used: Instant::now(),
            cancelled: false,
        })
    }

    pub fn is_search(&self) -> bool {
        matches!(self.operation, Operation::Search(_))
    }

    pub fn cancel(&mut self) {
        self.cancelled = true;
        if let Operation::Batch(batch) = &mut self.operation {
            batch.actions.clear();
            if batch.copying.take().is_some_and(|copy| copy.phase.published()) {
                batch.counts.items += 1;
            }
            batch.background = None;
            batch.pending = None;
        }
    }

    pub fn answer(&mut self, seq: u32, choice: Choice, rest: bool) -> Result<(), Error> {
        let Operation::Batch(batch) = &mut self.operation else {
            return Err(Error::Protocol);
        };
        let pending = batch.pending.as_mut().ok_or(Error::Stale)?;
        if pending.conflict.seq != seq || pending.choice.is_some() {
            return Err(Error::Stale);
        }
        if !pending.conflict.choices.contains(&choice) {
            return Err(Error::Protocol);
        }
        pending.choice = Some(choice);
        if rest {
            batch.defaults.insert(pending.class, choice);
        }
        self.last_used = Instant::now();
        Ok(())
    }

    pub fn advance(
        &mut self,
        manager: &Manager,
        r: u32,
        job: u32,
        allowed: &dyn Fn() -> bool,
    ) -> Reply {
        self.last_used = Instant::now();
        match &mut self.operation {
            Operation::Search(search) => search.advance(manager, r, job, allowed),
            Operation::Batch(batch) => batch.advance(manager, r, job, self.cancelled, allowed),
        }
    }
}

impl Batch {
    fn advance(
        &mut self,
        manager: &Manager,
        r: u32,
        job: u32,
        cancelled: bool,
        allowed: &dyn Fn() -> bool,
    ) -> Reply {
        let mut tree = None;
        let mut issues = Vec::new();
        let mut state = JobState::Running;
        if cancelled {
            state = JobState::Cancelled;
        } else if self.visited >= MAX_ITEMS * 2 {
            self.why = Some(Error::Limit);
            state = if self.counts.items > 0 {
                JobState::Partial
            } else {
                JobState::Failed
            };
        } else if let Some(mut background) = self.background.take() {
            let bytes = background.progress();
            self.counts.bytes += bytes;
            match background.complete.try_recv() {
                Ok((archive, result)) => {
                    if let Work::Extract {
                        archive: active, ..
                    } = &mut self.work
                    {
                        *active = archive;
                    }
                    let finished = result.and_then(|mut output| {
                        output.publish_checked(allowed).map_err(transfer_error)?;
                        Ok(())
                    });
                    match finished {
                        Ok(()) => self.counts.items += 1,
                        Err(Error::Exists) => {
                            self.fresh_choice = true;
                            self.actions.push_front(background.action.clone());
                        }
                        Err(why) => self.issue(&mut issues, background.action.name(), why),
                    }
                }
                Err(TryRecvError::Empty) => self.background = Some(background),
                Err(TryRecvError::Disconnected) => {
                    self.issue(&mut issues, background.action.name(), Error::Io);
                    self.actions.clear();
                }
            }
        } else if let Some(mut copying) = self.copying.take() {
            match copying.step(&mut self.counts, allowed) {
                Ok(true) => self.counts.items += 1,
                Ok(false) => self.copying = Some(copying),
                Err(Error::Exists) if copying.remaining == 0 => {
                    self.fresh_choice = true;
                    self.actions.push_front(copying.action);
                }
                Err(why) => {
                    if why == Error::Unconfirmed {
                        // The new copy was published. Source removal could not be confirmed.
                        self.counts.items += 1;
                    }
                    self.issue(&mut issues, copying.action.name(), why);
                }
            }
        } else if let Some(action) = self.actions.pop_front() {
            if self
                .pending
                .as_ref()
                .is_some_and(|pending| pending.choice.is_none())
            {
                self.actions.push_front(action);
            } else {
                self.visited += 1;
                match self.step(manager, &action, &mut tree, allowed) {
                    Ok(Step::Pending) => self.actions.push_front(action),
                    Ok(Step::Copying(copying)) => self.copying = Some(*copying),
                    Ok(Step::Background(background)) => self.background = Some(background),
                    Err(Error::Busy) => self.actions.push_front(action),
                    Err(Error::Exists) => {
                        self.fresh_choice = true;
                        self.actions.push_front(action);
                    }
                    Ok(Step::Done) => self.counts.items += 1,
                    Ok(Step::Skip) => self.counts.skipped += 1,
                    Ok(Step::Expand) => {}
                    Err(why) => self.issue(&mut issues, action.name(), why),
                }
            }
            if self.pending.is_some() {
                state = JobState::Conflict;
            }
        }
        if state == JobState::Running
            && self.actions.is_empty()
            && self.copying.is_none()
            && self.background.is_none()
        {
            state = if self.counts.failed == 0 {
                JobState::Done
            } else if self.counts.items > 0 {
                JobState::Partial
            } else {
                JobState::Failed
            };
        }
        Reply::JobUpdate {
            r,
            job,
            state,
            counts: self.counts.clone(),
            hits: None,
            tree,
            conflict: self
                .pending
                .as_ref()
                .map(|pending| pending.conflict.clone()),
            issues: (!issues.is_empty()).then_some(issues),
            stop: None,
            why: self.why,
        }
    }

    fn issue(&mut self, issues: &mut Vec<FileIssue>, name: String, why: Error) {
        self.counts.failed += 1;
        self.why = Some(why);
        self.pending = None;
        issues.push(FileIssue {
            entry: None,
            name: Some(name),
            why,
        });
    }

    fn step(
        &mut self,
        manager: &Manager,
        action: &Action,
        tree: &mut Option<Vec<TreeItem>>,
        allowed: &dyn Fn() -> bool,
    ) -> Result<Step, Error> {
        check(allowed)?;
        match action {
            Action::Remove(node) => {
                node.remove(allowed)?;
                Ok(Step::Done)
            }
            Action::Visit(node, target) => {
                let pin = node.pin()?;
                let meta = pin.metadata().map_err(io_error)?;
                if matches!(self.work, Work::Delete(DeleteMode::Trash)) {
                    let path = node.path()?;
                    check(allowed)?;
                    native::trash(&path, node.expected, allowed).map_err(|error| {
                        if error.kind() == io::ErrorKind::Unsupported {
                            Error::TrashUnavailable
                        } else {
                            io_error(error)
                        }
                    })?;
                    return Ok(Step::Done);
                }
                if matches!(self.work, Work::Delete(DeleteMode::Permanent)) {
                    if meta.is_dir() && !native::is_link(&meta) {
                        let children = node.children(WalkPolicy::Browser, allowed)?;
                        self.actions.push_front(Action::Remove(node.clone()));
                        self.prepend(children, None)?;
                        return Ok(Step::Expand);
                    }
                    node.remove(allowed)?;
                    return Ok(Step::Done);
                }
                let kind = item_kind(&meta)?;
                if matches!(self.work, Work::Tree) {
                    if kind == ItemKind::Folder {
                        self.prepend(node.children(WalkPolicy::Browser, allowed)?, None)?;
                    }
                    *tree = Some(vec![node.tree_item(manager, &pin, &meta)?]);
                    return Ok(Step::Done);
                }
                let Work::Copy { moving } = self.work else {
                    return Err(Error::Protocol);
                };
                let target = target.as_ref().ok_or(Error::Protocol)?;
                let Some(dest) = self.destination(target, &node.name, kind, Some(node.expected))?
                else {
                    return Ok(Step::Pending);
                };
                let Some((name, replaced)) = dest else {
                    return Ok(Step::Skip);
                };
                if moving && replaced.is_none() && node.expected.0 == target.identity.0 {
                    node.pin()?;
                    match native::rename_at(&node.parent.file, &node.name, &target.file, &name, allowed) {
                        Ok(()) => {
                            if kind == ItemKind::File {
                                self.counts.bytes += meta.len();
                            }
                            return Ok(Step::Done);
                        }
                        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                            return Err(Error::Exists)
                        }
                        Err(err) if err.kind() == io::ErrorKind::CrossesDevices => {}
                        Err(err) => return Err(io_error(err)),
                    }
                }
                if kind == ItemKind::Folder {
                    let child_target = target.child(&name, replaced.is_none(), false, allowed)?;
                    if let Some(approved) = replaced {
                        if child_target.identity != approved.id {
                            return Ok(Step::Pending);
                        }
                    }
                    let children = node.children(WalkPolicy::Browser, allowed)?;
                    if moving {
                        self.actions.push_front(Action::Remove(node.clone()));
                    }
                    self.prepend(children, Some(child_target))?;
                    return Ok(Step::Done);
                }
                let file = native::open_pinned(&pin).map_err(io_error)?;
                let output = stage(target, name, meta.len(), replaced.as_ref(), allowed)?;
                Ok(Step::Copying(Box::new(Copying {
                    file,
                    source: node.clone(),
                    remaining: meta.len(),
                    expected: meta,
                    output,
                    digest: Sha256::new(),
                    phase: CopyPhase::Write,
                    moving,
                    action: action.clone(),
                })))
            }
            Action::Zip(target, name) => {
                let Some(dest) = self.destination(target, name, ItemKind::File, None)? else {
                    return Ok(Step::Pending);
                };
                let Some((name, replaced)) = dest else {
                    return Ok(Step::Skip);
                };
                let Work::Zip(sources) = &self.work else {
                    return Err(Error::Protocol);
                };
                let slot = archive::Slot::acquire()?;
                let sources = sources.clone();
                let output = stage(target, name, 0, replaced.as_ref(), allowed)?;
                let background = Background::start(
                    action.clone(),
                    slot,
                    None,
                    output,
                    move |_, output, allowed, progress| {
                        let mut writer =
                            zip::ZipWriter::new(output.file().map_err(transfer_error)?);
                        archive::write(
                            &mut writer,
                            &sources,
                            zip::CompressionMethod::Deflated,
                            allowed,
                            progress,
                        )?;
                        let file = writer.finish().map_err(archive::zip_error)?;
                        file.sync_all().map_err(io_error)
                    },
                )?;
                Ok(Step::Background(background))
            }
            Action::ExtractRoot(root, name) => {
                let Some(dest) = self.destination(root, name, ItemKind::Folder, None)? else {
                    return Ok(Step::Pending);
                };
                let Some((name, observed)) = dest else {
                    return Ok(Step::Skip);
                };
                let folder = root.child(&name, observed.is_none(), false, allowed)?;
                if observed.is_some_and(|approved| approved.id != folder.identity) {
                    return Ok(Step::Pending);
                }
                let Work::Extract { folders, .. } = &mut self.work else {
                    return Err(Error::Protocol);
                };
                folders.insert(Vec::new(), folder);
                Ok(Step::Expand)
            }
            Action::Extract(member) => self.extract(action, member, allowed),
        }
    }

    fn prepend(
        &mut self,
        children: Vec<Node>,
        target: Option<Arc<Directory>>,
    ) -> Result<(), Error> {
        if children.len() + self.actions.len() > MAX_ITEMS {
            return Err(Error::Limit);
        }
        for node in children.into_iter().rev() {
            self.actions.push_front(Action::Visit(node, target.clone()));
        }
        Ok(())
    }

    fn extract(
        &mut self,
        action: &Action,
        member: &archive::Member,
        allowed: &dyn Fn() -> bool,
    ) -> Result<Step, Error> {
        let Work::Extract { folders, .. } = &self.work else {
            return Err(Error::Protocol);
        };
        let Some(target) = folders.get(&member.parent).cloned() else {
            return Ok(Step::Skip);
        };
        let Some(dest) = self.destination(&target, OsStr::new(&member.name), member.kind, None)?
        else {
            return Ok(Step::Pending);
        };
        let Some((name, replaced)) = dest else {
            return Ok(Step::Skip);
        };
        let Work::Extract { archive, folders } = &mut self.work else {
            unreachable!()
        };
        check(allowed)?;
        archive.as_ref().ok_or(Error::Protocol)?.verify()?;
        if member.kind == ItemKind::Folder {
            let folder = target.child(&name, replaced.is_none(), false, allowed)?;
            if replaced.is_some_and(|approved| approved.id != folder.identity) {
                return Ok(Step::Pending);
            }
            folders.insert(member.parts(), folder);
        } else {
            let slot = archive::Slot::acquire()?;
            let output = stage(&target, name, member.size, replaced.as_ref(), allowed)?;
            let member = member.clone();
            let background = Background::start(
                action.clone(),
                slot,
                archive.take(),
                output,
                move |archive, output, allowed, progress| {
                    let file = output.file().map_err(transfer_error)?;
                    archive
                        .as_mut()
                        .ok_or(Error::Protocol)?
                        .inflate(&member, file, allowed, progress)?;
                    file.sync_all().map_err(io_error)
                },
            )?;
            return Ok(Step::Background(background));
        }
        Ok(Step::Done)
    }

    fn destination(
        &mut self,
        folder: &Directory,
        name: &OsStr,
        incoming: ItemKind,
        source: Option<native::Identity>,
    ) -> Result<Option<Option<(OsString, Option<Snapshot>)>>, Error> {
        let folder = folder.path()?;
        let current = snapshot(&folder.join(name))?;
        let pending = self.pending.take();
        let changed = std::mem::take(&mut self.fresh_choice)
            || pending
                .as_ref()
                .is_some_and(|pending| current.as_ref() != Some(&pending.observed));
        let Some(observed) = current else {
            return Ok(Some(Some((name.into(), None))));
        };
        let existing = (Some(observed.id) != source)
            .then_some(observed.kind)
            .flatten();
        let class = (
            incoming == ItemKind::Folder,
            existing.map(|kind| kind == ItemKind::Folder),
        );
        let mut choices = vec![Choice::KeepBoth, Choice::Skip];
        if existing == Some(incoming) {
            choices.insert(
                0,
                if incoming == ItemKind::Folder {
                    Choice::Merge
                } else {
                    Choice::Replace
                },
            );
        }
        let chosen = if changed {
            None
        } else {
            pending
                .and_then(|pending| pending.choice)
                .or_else(|| self.defaults.get(&class).copied())
        };
        match chosen {
            Some(Choice::Skip) => Ok(Some(None)),
            Some(Choice::Replace | Choice::Merge) => Ok(Some(Some((name.into(), Some(observed))))),
            Some(Choice::KeepBoth) => Ok(Some(Some((keep_both(&folder, name)?, None)))),
            None => {
                self.seq = self.seq.checked_add(1).ok_or(Error::Limit)?;
                self.pending = Some(Pending {
                    conflict: FileConflict {
                        seq: self.seq,
                        name: name.to_string_lossy().into_owned(),
                        incoming,
                        existing: observed.kind.unwrap_or(ItemKind::File),
                        size: Some(observed.size),
                        modified_ms: Some(observed.modified_ms),
                        changed,
                        choices,
                    },
                    observed,
                    choice: None,
                    class,
                });
                Ok(None)
            }
        }
    }
}

type BackgroundResult = (Option<archive::Extraction>, Result<Staged, Error>);

struct Background {
    action: Action,
    complete: Receiver<BackgroundResult>,
    alive: Arc<AtomicBool>,
    bytes: Arc<AtomicU64>,
    reported: u64,
}

impl Background {
    fn start(
        action: Action,
        slot: archive::Slot,
        mut archive: Option<archive::Extraction>,
        mut output: Staged,
        work: impl FnOnce(
                &mut Option<archive::Extraction>,
                &mut Staged,
                &dyn Fn() -> bool,
                &dyn Fn(u64),
            ) -> Result<(), Error>
            + Send
            + 'static,
    ) -> Result<Self, Error> {
        let (send, complete) = mpsc::sync_channel(1);
        let alive = Arc::new(AtomicBool::new(true));
        let bytes = Arc::new(AtomicU64::new(0));
        let running = alive.clone();
        let written = bytes.clone();
        std::thread::Builder::new()
            .name("workspace-archive".into())
            .spawn(move || {
                let allowed = || running.load(Ordering::Acquire);
                let progress = |count| {
                    written.fetch_add(count, Ordering::Relaxed);
                };
                let result = work(&mut archive, &mut output, &allowed, &progress).map(|()| output);
                drop(slot);
                let _ = send.send((archive, result));
            })
            .map_err(io_error)?;
        Ok(Self {
            action,
            complete,
            alive,
            bytes,
            reported: 0,
        })
    }

    fn progress(&mut self) -> u64 {
        let bytes = self.bytes.load(Ordering::Relaxed);
        bytes - std::mem::replace(&mut self.reported, bytes)
    }
}

impl Drop for Background {
    fn drop(&mut self) {
        self.alive.store(false, Ordering::Release);
    }
}

enum Step {
    Pending,
    Done,
    Expand,
    Skip,
    Copying(Box<Copying>),
    Background(Background),
}

fn keep_both(folder: &Path, name: &OsStr) -> Result<OsString, Error> {
    let original = Path::new(name);
    for index in 2..=1000 {
        let mut name = original
            .file_stem()
            .ok_or(Error::InvalidName)?
            .to_os_string();
        name.push(format!(" ({index})"));
        if let Some(extension) = original.extension() {
            name.push(".");
            name.push(extension);
        }
        if snapshot(&folder.join(&name))?.is_none() {
            return Ok(name);
        }
    }
    Err(Error::Limit)
}

fn stage(
    folder: &Directory,
    name: OsString,
    size: u64,
    approved: Option<&Snapshot>,
    allowed: &dyn Fn() -> bool,
) -> Result<Staged, Error> {
    if let Some(approved) = approved {
        if snapshot(&folder.path()?.join(&name))?.as_ref() != Some(approved) {
            return Err(Error::Changed);
        }
    }
    let mut out = Staged::new(
        folder.file.try_clone().map_err(io_error)?,
        name.clone(),
        size,
    );
    if let Some(approved) = approved {
        if out.conflict(allowed).map_err(transfer_error)?.is_none()
            || snapshot(&folder.path()?.join(name))?.as_ref() != Some(approved)
        {
            return Err(Error::Changed);
        }
        out.accept_conflict(allowed).map_err(transfer_error)?;
    }
    out.prepare(allowed).map_err(transfer_error)?;
    Ok(out)
}

enum CopyPhase {
    Write,
    VerifyOutput(Hashing),
    VerifySource { hash: Hashing, published: Option<native::Identity> },
    VerifyPublished { hash: Hashing, file: File, identity: native::Identity, modified: SystemTime },
}

impl CopyPhase {
    fn published(&self) -> bool {
        matches!(self, Self::VerifySource { published: Some(_), .. } | Self::VerifyPublished { .. })
    }
}

struct Hashing {
    digest: Sha256,
    remaining: u64,
}

impl Hashing {
    fn rewind(file: &mut File, size: u64) -> Result<Self, Error> {
        file.seek(SeekFrom::Start(0)).map_err(io_error)?;
        Ok(Self {
            digest: Sha256::new(),
            remaining: size,
        })
    }

    fn advance(&mut self, file: &mut File, expected: &Sha256) -> Result<bool, Error> {
        if self.remaining != 0 {
            let mut bytes = vec![0; self.remaining.min(STEP_BYTES as u64) as usize];
            file.read_exact(&mut bytes).map_err(io_error)?;
            self.digest.update(&bytes);
            self.remaining -= bytes.len() as u64;
            return Ok(false);
        }
        if self.digest.clone().finalize() != expected.clone().finalize() {
            return Err(Error::Integrity);
        }
        Ok(true)
    }
}

impl Copying {
    fn step(&mut self, counts: &mut FileCounts, allowed: &dyn Fn() -> bool) -> Result<bool, Error> {
        let published = self.phase.published();
        self.advance(counts, allowed)
            .map_err(|why| if published { Error::Unconfirmed } else { why })
    }

    fn advance(
        &mut self,
        counts: &mut FileCounts,
        allowed: &dyn Fn() -> bool,
    ) -> Result<bool, Error> {
        check(allowed)?;
        let size = self.expected.len();
        match &mut self.phase {
            CopyPhase::Write => {
                if self.remaining > 0 {
                    let mut bytes = vec![0; self.remaining.min(STEP_BYTES as u64) as usize];
                    self.file.read_exact(&mut bytes).map_err(io_error)?;
                    self.output.write(&bytes, allowed).map_err(transfer_error)?;
                    self.digest.update(&bytes);
                    self.remaining -= bytes.len() as u64;
                    counts.bytes += bytes.len() as u64;
                } else {
                    let output = self.output.file().map_err(transfer_error)?;
                    if output.metadata().map_err(io_error)?.len() != size {
                        return Err(Error::Size);
                    }
                    output.sync_all().map_err(io_error)?;
                    self.phase = CopyPhase::VerifyOutput(Hashing::rewind(output, size)?);
                }
            }
            CopyPhase::VerifyOutput(hash) => {
                if hash.advance(self.output.file().map_err(transfer_error)?, &self.digest)? {
                    self.check_source()?;
                    if self.moving {
                        self.phase = CopyPhase::VerifySource {
                            hash: Hashing::rewind(&mut self.file, size)?,
                            published: None,
                        };
                    } else {
                        self.output.publish_checked(allowed).map_err(transfer_error)?;
                        return Ok(true);
                    }
                }
            }
            CopyPhase::VerifySource { hash, published } => {
                let published = *published;
                if hash.advance(&mut self.file, &self.digest)? {
                    self.check_source()?;
                    check(allowed)?;
                    if let Some(identity) = published {
                        let pin = self.output.pin_published(identity).map_err(transfer_error)?;
                        let mut file = native::open_pinned(&pin).map_err(io_error)?;
                        self.phase = CopyPhase::VerifyPublished {
                            hash: Hashing::rewind(&mut file, size)?,
                            modified: file.metadata().and_then(|meta| meta.modified()).map_err(io_error)?,
                            file,
                            identity,
                        };
                    } else {
                        let identity = native::identity(self.output.file().map_err(transfer_error)?)
                            .map_err(io_error)?;
                        self.output.publish_checked(allowed).map_err(transfer_error)?;
                        self.phase = CopyPhase::VerifySource {
                            hash: Hashing::rewind(&mut self.file, size)
                                .map_err(|_| Error::Unconfirmed)?,
                            published: Some(identity),
                        };
                    }
                }
            }
            CopyPhase::VerifyPublished { hash, file, identity, modified } => {
                let (identity, modified) = (*identity, *modified);
                if hash.advance(file, &self.digest)? {
                    self.check_source()?;
                    let published = self.output.pin_published(identity).map_err(transfer_error)?;
                    if published.metadata().and_then(|meta| meta.modified()).map_err(io_error)? != modified {
                        return Err(Error::Changed);
                    }
                    self.source.remove(allowed)?;
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    fn check_source(&self) -> Result<(), Error> {
        let current = self.source.pin()?.metadata().map_err(io_error)?;
        if current.len() != self.expected.len()
            || current.modified().map_err(io_error)?
                != self.expected.modified().map_err(io_error)?
        {
            return Err(Error::Changed);
        }
        Ok(())
    }
}
