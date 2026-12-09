//! Owns the computer's terminal PTYs and their desk and local attachments.

use std::borrow::Cow;
use std::cmp::Reverse;
use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc::{self, Receiver, SyncSender, TryRecvError}, Arc, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::wake::Wake;

use wire::types::{GroupMember, Reason, TerminalGroup, TerminalGroupOp, TerminalPresentation, TerminalStatus};

use crate::i18n::{t, tf};
use crate::platform::Pty;
use crate::platform::shells::{BindPtys, BrowserPtys, PtyRequest, ShellSnapshot};
use crate::settings::Settings;
use wire::control::Control;
use crate::platform::pty::{PtyEvent, PtyEvents, OUTPUT_FRAMES};
use crate::platform::WorkspaceState;
use crate::workspace::BrowserState;
use crate::session::SessionUpdate;
use super::{replay::{History, Presentation}, Notify, Replay};
use super::groups::{Assignment, Change, GroupSettings, Workspace};
use super::status_rules::{Rules, StatusTracker};
use crate::terminal_send::{PendingOffers, Token};

#[path = "sampler.rs"]
mod sampler;
use sampler::{Sample as SampleResult, Target as SampleTarget};

#[cfg(test)]
pub(in crate::session) use tests::{fake_pty, fake_pty_with_shell, seed_replay};

const RETURN_GRACE: Duration = Duration::from_secs(60);
const PRESENTATION_INTERVAL: Duration = Duration::from_millis(250);

pub struct Registry {
    shared: Arc<Shared>,
    worker: Option<JoinHandle<()>>,
}

impl Registry {
    #[cfg(test)]
    pub fn new(open: impl Fn(u16, u16) -> io::Result<Box<dyn Pty>> + Send + Sync + 'static, updates: Wake<SessionUpdate>) -> Self {
        Self::test_guarded(Arc::new(move |_, rows, cols| open(rows, cols)), Arc::new(|| WorkspaceState::READY), WorkspaceState::READY, false, updates)
    }

    #[cfg(test)]
    fn test_guarded(
        open: Arc<dyn Fn(u64, u16, u16) -> io::Result<Box<dyn Pty>> + Send + Sync>,
        access: Arc<BrowserState>, initial: WorkspaceState, view_only: bool, updates: Wake<SessionUpdate>,
    ) -> Self {
        Self::guarded(Arc::new(move |user, _| {
            let open = open.clone();
            Some(crate::platform::shells::BrowserPtys::testing(move |rows, cols| open(user, rows, cols)))
        }), None, access, initial, view_only, updates)
    }

    /// A registry holding a browser terminal and one open at the computer.
    #[cfg(test)]
    pub(crate) fn with_test_terminals(session: &str, updates: Wake<SessionUpdate>) -> Self {
        let registry = Self::new(|_, _| Ok(fake_pty()), updates);
        let desk = registry.admit(session.into(), "Phone".into(), "phone".into());
        let local = registry.local_handle().lease(WorkspaceState::READY.user.unwrap()).unwrap();
        for lease in [desk, local] {
            assert!(lease.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().is_some());
        }
        registry
    }

    pub fn guarded(
        ptys: BindPtys, settings: Option<Arc<Settings>>, access: Arc<BrowserState>,
        initial: WorkspaceState, view_only: bool, updates: Wake<SessionUpdate>,
    ) -> Self {
        let (wake, ready) = mpsc::sync_channel(1);
        let (sample_wake, sample_ready) = mpsc::sync_channel(1);
        let groups = settings.as_ref().and_then(|settings| settings.load()
            .inspect_err(|error| eprintln!("read terminal group settings: {error:#}"))
            .ok().map(|config| config.terminal_groups)).unwrap_or_default();
        let rules = Arc::new(super::status_loader::load(settings.as_ref().map(|settings| settings.directory())));
        let state = Mutex::new(State { workspace: Some(initial), owner: initial.user, groups, ..State::default() });
        let shared = Arc::new(Shared {
            ptys, settings, access, view_only, updates, state, wake, sample_wake, rules,
            #[cfg(any(desktop_host, test))]
            epoch: {
                let mut epoch = [0; 16];
                getrandom::getrandom(&mut epoch).expect("terminal registry incarnation");
                wire::crypto::hex(&epoch)
            },
        });
        // Terminal IDs belong to this registry. After a restart there are no kept PTYs.
        shared.refresh_group_order(&mut shared.state.lock().unwrap());
        let runner = shared.clone();
        let worker = thread::Builder::new().name("terminal".into()).spawn(move || runner.drain(ready))
            .expect("spawn terminal thread");
        let runner = shared.clone();
        thread::Builder::new().name("terminal-sampler".into()).spawn(move || sampler::run(&runner, sample_ready))
            .expect("spawn terminal sampler");
        Self { shared, worker: Some(worker) }
    }

    #[cfg(test)]
    pub fn admit(&self, id: String, name: String, cred: String) -> Lease {
        self.admit_user(id, name, cred, String::new(), WorkspaceState::READY.user.unwrap())
    }

    #[cfg(test)]
    pub fn admit_user(&self, id: String, name: String, cred: String, page: String, user: u64) -> Lease {
        self.admit_desk(id, name, cred, page, Some(user), false)
    }

    pub fn admit_desk(&self, id: String, name: String, cred: String, page: String, user: Option<u64>, unified: bool) -> Lease {
        let mut state = self.shared.state.lock().unwrap();
        if let Some(old) = state.seat.clone().filter(|old| old != &id) {
            if state.end_desk(&old, Release::Explicit(Reason::Taken), Instant::now(), SystemTime::now()) {
                self.shared.changed();
            }
        }
        state.seat = Some(id.clone());
        state.desk_page = page;
        state.desk_loss = None;
        let identity = Attacher::Device { name, cred: Some(cred).filter(|cred| !cred.is_empty()) };
        let permit = unified.then(|| Arc::new(DeskPermit {
            user: user.map_or_else(Default::default, std::sync::OnceLock::from),
            unlocked: Default::default(),
        }));
        state.desk_permit = permit.clone();
        Lease { shared: self.shared.clone(), holder: Holder::Desk(id), identity, user, permit }
    }

    pub fn path_changed(&self, id: &str, lost_at: Option<Instant>) {
        let mut state = self.shared.state.lock().unwrap();
        if state.seat.as_deref() == Some(id) {
            state.desk_loss = lost_at;
        }
    }

    pub fn resuming(&self, id: &str, page: &str, now: Instant) -> bool {
        let state = self.shared.state.lock().unwrap();
        state.seat.as_deref() == Some(id) && !page.is_empty() && state.desk_page == page
            && state.desk_loss.is_some_and(|at| now < at + RETURN_GRACE)
    }

    pub fn holds(&self, id: &str) -> bool {
        self.shared.state.lock().unwrap().seat.as_deref() == Some(id)
    }

    pub fn resuming_terminal(&self, session: &str, page: &str, cred: &str, id: u64) -> bool {
        let state = self.shared.state.lock().unwrap();
        state.seat.as_deref() == Some(session) && !page.is_empty() && state.desk_page == page
            && !cred.is_empty() && state.terminals.get(&id).is_some_and(|kept| {
                matches!(&kept.place, Place::Attached { holder: Holder::Desk(owner), .. } if owner == session)
                    && matches!(&kept.last, Attacher::Device { cred: Some(owner), .. } if owner == cred)
            })
    }

    pub fn unified(&self, id: &str) -> bool {
        let state = self.shared.state.lock().unwrap();
        state.seat.as_deref() == Some(id) && state.desk_permit.is_some()
    }

    pub fn unified_user(&self, id: &str) -> Option<u64> {
        let state = self.shared.state.lock().unwrap();
        if state.seat.as_deref() != Some(id) { return None; }
        state.desk_permit.as_ref()?.user.get().copied()
    }

    pub fn workspace_changed(&self, next: WorkspaceState) {
        let mut state = self.shared.state.lock().unwrap();
        if let Some(permit) = &state.desk_permit {
            if let Some(user) = next.user { let _ = permit.user.set(user); }
            if permit.user.get().copied() != next.user {
                permit.unlocked.store(false, std::sync::atomic::Ordering::Release);
            }
        }
        let owner = state.owner;
        if next.user.is_some() { state.owner = next.user; }
        let reason = if owner.is_some() && next.user.is_some() && owner != next.user {
            state.close_all(Closed::UserChanged);
            None
        } else {
            next.refusal(self.shared.view_only)
        };
        if state.workspace != Some(next) {
            state.workspace = Some(next);
            state.workspace_revision += 1;
        }
        if let Some(reason) = reason {
            let local: Vec<_> = state.terminals.iter().filter_map(|(&id, kept)| {
                let desk_refused = reason != Reason::Locked || !state.desk_permit.as_ref().is_some_and(|permit| permit.unlocked());
                matches!(&kept.place, Place::Attached { holder, .. } if holder.pane().is_some() || desk_refused).then_some(id)
            }).collect();
            for id in local {
                state.detach(id, Release::Explicit(reason), Instant::now(), SystemTime::now(), Some(reason));
            }
        }
        self.shared.changed();
    }

    pub fn end(&self, id: &str, why: Release) {
        self.shared.end_desk(id, why);
    }

    #[cfg(any(desktop_host, test))]
    pub fn local_handle(&self) -> LocalTerminals {
        LocalTerminals(self.shared.clone())
    }

    pub fn status(&self) -> Vec<TerminalStatus> {
        self.shared.state.lock().unwrap().status()
    }

    /// Remote access can be switched off even during a controller's reconnect grace.
    pub fn release_reservations(&self) {
        let mut state = self.shared.state.lock().unwrap();
        if state.release_reservations(|_| true) {
            self.shared.changed();
        }
    }

    pub fn stop(&mut self) {
        if let Some(worker) = self.worker.take() {
            let mut state = self.shared.state.lock().unwrap();
            state.stop();
            self.shared.notify();
            drop(state);
            worker.join().expect("join terminal thread");
        }
    }
}

impl Drop for Registry {
    fn drop(&mut self) {
        self.stop();
    }
}

struct Shared {
    ptys: BindPtys,
    settings: Option<Arc<Settings>>,
    access: Arc<BrowserState>,
    view_only: bool,
    updates: Wake<SessionUpdate>,
    state: Mutex<State>,
    wake: SyncSender<()>,
    sample_wake: SyncSender<()>,
    rules: Arc<Rules>,
    #[cfg(any(desktop_host, test))]
    epoch: String,
}

impl Shared {
    fn sampling_stopped(&self) -> bool {
        self.state.lock().unwrap().stopping
    }

    fn sample_targets(&self, now: Instant) -> Option<(u64, Option<u64>, bool, Vec<SampleTarget>)> {
        let state = self.state.lock().unwrap();
        if state.stopping { return None; }
        let targets = state.terminals.iter().filter_map(|(&id, kept)| {
            let programs = kept.shell.samples_programs(now).then(|| kept.shell.pty.program_source()).flatten();
            let directory = kept.shell.pty.directory_use();
            if programs.is_none() && directory.is_none() && !kept.cwd_changed() { return None; }
            Some(SampleTarget { terminal: TerminalSample::new(id, kept), programs, directory })
        }).collect();
        let unlocked = state.desk_permit.as_ref().is_some_and(|permit| permit.unlocked());
        Some((state.workspace_revision, state.workspace.and_then(|workspace| workspace.user), unlocked, targets))
    }

    fn apply_samples(&self, revision: u64, results: Vec<SampleResult>) -> Vec<TerminalSample> {
        let mut state = self.state.lock().unwrap();
        if state.workspace_revision != revision || state.stopping { return Vec::new(); }
        let mut changed = false;
        let mut targets = Vec::new();
        for result in results {
            let Some(kept) = result.terminal.current(&mut state) else { continue };
            if let Some(cwd) = result.cwd {
                changed |= kept.shell.cwd() != Some(&cwd);
                kept.shell.presentation.cwd = Some(cwd);
            }
            if let Some(programs) = result.programs {
                changed |= kept.shell.status.update_programs(&programs, &kept.shell.presentation);
            }
            if kept.cwd_changed() {
                targets.push(TerminalSample::new(result.terminal.id, kept));
            }
        }
        if changed {
            state.presentation_pending = true;
            let _ = self.wake.try_send(());
        }
        targets
    }

    fn apply_workspaces(&self, revision: u64, results: Vec<(TerminalSample, Result<Option<Workspace>, io::ErrorKind>)>) {
        let mut state = self.state.lock().unwrap();
        if state.workspace_revision != revision || state.stopping || results.is_empty() { return; }
        let previous = state.ordered_group_members();
        let mut changed = false;
        for (terminal, result) in results {
            let Some(kept) = terminal.current(&mut state) else { continue };
            match result {
                Ok(workspace) => {
                    kept.group_cwd = terminal.cwd;
                    kept.workspace = workspace;
                    changed = true;
                }
                Err(_) => {
                    // Keep the location dirty so a transient probe error is retried on the next tick.
                    kept.group_cwd = None;
                    changed |= kept.workspace.take().is_some();
                }
            }
        }
        if changed {
            let mut groups = state.groups.clone();
            let members = state.group_members(&groups, None);
            groups.append_moved(&previous, &members);
            self.save_groups(&state.groups, &mut groups, &members);
            state.groups = groups;
            state.presentation_pending = true;
            let _ = self.wake.try_send(());
        }
    }

    fn save_groups(&self, previous: &GroupSettings, groups: &mut GroupSettings, members: &BTreeMap<u64, String>) -> bool {
        groups.reconcile_order(members);
        previous == groups || self.settings.as_ref().is_none_or(|settings| {
            settings.set_terminal_groups(groups.clone())
                .inspect_err(|error| eprintln!("save terminal groups: {error:#}"))
                .is_ok()
        })
    }

    fn refresh_group_order(&self, state: &mut State) {
        let mut groups = state.groups.clone();
        self.save_groups(&state.groups, &mut groups, &state.group_members(&state.groups, None));
        state.groups = groups;
    }

    fn changed(&self) {
        let _ = self.updates.send(SessionUpdate::TerminalChanged);
        self.notify();
    }

    fn end_desk(&self, id: &str, why: Release) {
        let mut state = self.state.lock().unwrap();
        if state.end_desk(id, why, Instant::now(), SystemTime::now()) {
            self.changed();
        }
    }

    fn notify(&self) {
        let _ = self.wake.try_send(());
        let _ = self.sample_wake.try_send(());
    }

    // Detached output drains independently of signaling. An attached terminal's session
    // applies browser credit before consuming output.
    fn drain(&self, ready: Receiver<()>) {
        let mut cohort = (0, 0);
        loop {
            let (more, deadline) = {
                let mut state = self.state.lock().unwrap();
                if state.stopping {
                    self.refresh_group_order(&mut state);
                    break;
                }
                let count = state.terminals.len();
                let now = Instant::now();
                let (more, deadline, changed) = state.drain_left(now);
                let live = (state.last_id, state.terminals.len());
                if live != cohort {
                    self.refresh_group_order(&mut state);
                    cohort = live;
                }
                state.presentation_pending |= more;
                let presentation = state.presentation_pending.then(|| {
                    state.presentation_at.map_or(now, |last| last + PRESENTATION_INTERVAL)
                });
                let presentation_deadline = match presentation {
                    Some(at) if at <= now => {
                        state.presentation_at = Some(now);
                        state.presentation_pending = false;
                        let _ = self.updates.send(SessionUpdate::TerminalPresentation);
                        None
                    }
                    at => at,
                };
                if changed || count != state.terminals.len() { self.changed(); }
                for kept in state.terminals.values() {
                    if let Place::Attached { notify, .. } = &kept.place {
                        if kept.shell.ready.swap(false, Ordering::Relaxed) {
                            notify();
                        }
                    }
                }
                (more, deadline.into_iter().chain(presentation_deadline).min())
            };
            if more {
                thread::yield_now();
                continue;
            }
            if let Some(deadline) = deadline {
                let _ = ready.recv_timeout(deadline.saturating_duration_since(Instant::now()));
            } else if ready.recv().is_err() {
                break;
            }
        }
    }
}

#[cfg(any(desktop_host, test))]
#[derive(Clone)]
pub struct LocalTerminals(Arc<Shared>);

#[cfg(any(desktop_host, test))]
impl LocalTerminals {
    #[cfg(any(target_os = "macos", test))]
    pub fn user(&self) -> Option<u64> {
        let state = self.0.state.lock().unwrap();
        if state.stopping { return None; }
        state.workspace?.user
    }

    pub fn lease(&self, user: u64) -> Option<Lease> {
        let mut state = self.0.state.lock().unwrap();
        if self.0.refusal(&state, user).is_some() {
            return None;
        }
        state.last_pane += 1;
        Some(Lease {
            shared: self.0.clone(), holder: Holder::Pane(state.last_pane), identity: Attacher::Here, user: Some(user), permit: None,
        })
    }

    pub fn status(&self, user: u64) -> Result<(String, Vec<LocalStatus>, Vec<TerminalGroup>), Reason> {
        let state = self.0.state.lock().unwrap();
        if let Some(reason) = self.0.refusal(&state, user) { return Err(reason); }
        let rows = state.ordered_terminals().map(|(id, kept)| {
            let terminal = kept.present(kept.status(id), None, &state.groups);
            LocalStatus { terminal, holder_rev: kept.holder_rev, cwd: kept.shell.cwd().cloned(),
                program: kept.shell.status.program().map(str::to_owned),
                workspace_group: kept.workspace.as_ref().map(|workspace| workspace.id.clone()) }
        }).collect();
        Ok((self.0.epoch.clone(), rows, state.group_definitions(true)))
    }
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct LocalStatus {
    #[serde(flatten)]
    pub terminal: TerminalPresentation,
    pub holder_rev: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub program: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_group: Option<String>,
}

#[derive(PartialEq)]
pub(in crate::session) struct PresentationList {
    pub terminals: Vec<TerminalPresentation>,
    pub groups: Vec<TerminalGroup>,
}

#[derive(Clone)]
enum Attacher {
    Device { name: String, cred: Option<String> },
    Here,
}

impl Attacher {
    fn name(&self) -> Cow<'_, str> {
        match self {
            Self::Device { name, .. } => name.into(),
            Self::Here => t("device.this_computer").into(),
        }
    }

    fn name_for_log(&self) -> String {
        self.name().escape_debug().to_string()
    }

    fn cred(&self) -> Option<String> {
        match self {
            Self::Device { cred, .. } => cred.clone(),
            Self::Here => None,
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
enum Holder {
    Desk(String),
    #[cfg(any(desktop_host, test))]
    Pane(u64),
}

impl Holder {
    fn pane(&self) -> Option<u64> {
        match self {
            Self::Desk(_) => None,
            #[cfg(any(desktop_host, test))]
            Self::Pane(id) => Some(*id),
        }
    }
}

impl Shared {
    fn live_refusal(&self, user: u64, unlocked: bool) -> Option<Reason> {
        let workspace = (self.access)();
        workspace.refusal_with_unlock(self.view_only, unlocked).or_else(|| (workspace.user != Some(user)).then_some(Reason::UserChanged))
    }

    fn refusal(&self, state: &State, user: u64) -> Option<Reason> {
        if state.stopping { return Some(Reason::Failed); }
        if state.workspace.and_then(|workspace| workspace.user) != Some(user) { return Some(Reason::UserChanged); }
        self.live_refusal(user, false)
    }
}

pub struct ShellReply {
    revision: Option<u64>,
    json: String,
}

impl ShellReply {
    fn new(revision: Option<u64>, reply: Control) -> Self {
        Self { revision, json: serde_json::to_string(&reply).expect("shell reply serializes") }
    }

    pub(in crate::session) fn failed(seq: Option<u32>) -> Self {
        let reply = match seq {
            Some(seq) => Control::SetShellResult { seq, ok: false },
            None => Control::ShellSettings { shells: Vec::new(), current: None, directory: None },
        };
        Self::new(None, reply)
    }

    #[cfg(desktop_host)]
    pub(super) fn into_json(self) -> String {
        self.json
    }
}

#[derive(Clone)]
pub struct Lease {
    shared: Arc<Shared>,
    holder: Holder,
    identity: Attacher,
    user: Option<u64>,
    permit: Option<Arc<DeskPermit>>,
}

struct DeskPermit {
    user: std::sync::OnceLock<u64>,
    unlocked: std::sync::atomic::AtomicBool,
}

impl DeskPermit {
    fn unlocked(&self) -> bool {
        self.unlocked.load(std::sync::atomic::Ordering::Acquire)
    }
}

impl Lease {
    pub(in crate::session) fn user(&self) -> Option<u64> {
        self.user.or_else(|| self.permit.as_ref()?.user.get().copied())
    }

    pub(in crate::session) fn unlocked(&self) -> bool {
        self.permit.as_ref().is_some_and(|permit| permit.unlocked())
    }

    #[cfg(desktop_host)]
    pub(in crate::session) fn workspace_access(&self) -> Option<Reason> {
        let state = self.shared.state.lock().unwrap();
        let reported = state.workspace.unwrap_or(WorkspaceState { user: None, locked: false });
        reported.refusal_with_unlock(self.shared.view_only, self.unlocked())
            .or_else(|| (reported.user != self.user()).then_some(Reason::NoUserSession))
    }

    #[cfg(desktop_host)]
    pub(in crate::session) fn unlock(&self, user: u64) -> bool {
        let state = self.shared.state.lock().unwrap();
        if self.user() != Some(user) || self.refusal(&state) != Some(Reason::Locked) { return false; }
        let Some(permit) = &self.permit else { return false; };
        permit.unlocked.store(true, std::sync::atomic::Ordering::Release);
        true
    }

    pub(in crate::session) fn seated(&self) -> bool {
        self.shared.state.lock().unwrap().seat.as_deref() == Some(self.id())
    }

    pub(in crate::session) fn id(&self) -> &str {
        match &self.holder {
            Holder::Desk(id) => id,
            #[cfg(any(desktop_host, test))]
            Holder::Pane(_) => unreachable!("files require the desk seat"),
        }
    }

    pub(in crate::session) fn name(&self) -> Cow<'_, str> {
        self.identity.name()
    }

    pub(in crate::session) fn holds_seat(&self) -> bool {
        self.while_seated(|| ()).is_some()
    }

    pub(in crate::session) fn while_seated<T>(&self, run: impl FnOnce() -> T) -> Option<T> {
        let state = self.shared.state.lock().unwrap();
        (state.seat.as_deref() == Some(self.id()) && self.admitted(&state)).then(run)
    }

    // Only desktop hosts have holders other than a desk session.
    #[cfg_attr(not(desktop_host), allow(irrefutable_let_patterns))]
    fn refusal(&self, state: &State) -> Option<Reason> {
        if let Holder::Desk(id) = &self.holder {
            if state.seat.as_ref() != Some(id) { return Some(Reason::Taken); }
        }
        let reported = state.workspace.unwrap_or(WorkspaceState { user: None, locked: false });
        let unlocked = self.unlocked();
        reported.refusal_with_unlock(self.shared.view_only, unlocked).or_else(|| {
            if reported.user != self.user() { return Some(Reason::UserChanged); }
            self.user().and_then(|user| self.shared.live_refusal(user, unlocked))
        })
    }

    fn admitted(&self, state: &State) -> bool {
        !state.stopping && self.refusal(state).is_none()
    }

    #[cfg(desktop_host)]
    pub(super) fn bind(&self, terminal: u64, notify: Notify) -> bool {
        let mut state = self.shared.state.lock().unwrap();
        let Some(id) = self.holder.pane() else { return false };
        if !self.admitted(&state) { return false; }
        let Some(kept) = state.terminals.get_mut(&terminal) else { return false };
        if kept.pane.as_ref().is_some_and(|pane| pane.id != id) { return false; }
        kept.pane = Some(PaneBinding { id, notify });
        true
    }

    #[cfg(desktop_host)]
    pub(super) fn pane_ready(&self, terminal: u64) -> Option<bool> {
        let state = self.shared.state.lock().unwrap();
        let kept = state.terminals.get(&terminal)?;
        Some(self.admitted(&state) && kept.available().is_some())
    }

    #[cfg(desktop_host)]
    pub(super) fn rename(&self, terminal: u64, name: &str) {
        let mut state = self.shared.state.lock().unwrap();
        let Some(id) = self.holder.pane() else { return };
        if !self.admitted(&state) { return; }
        let Some(kept) = state.terminals.get_mut(&terminal) else { return };
        if kept.pane.as_ref().is_none_or(|pane| pane.id != id) { return; }
        let name = terminal_name(name);
        if kept.custom_name != name {
            kept.custom_name = name;
            let _ = self.shared.updates.send(SessionUpdate::TerminalPresentation);
        }
    }

    #[cfg(desktop_host)]
    pub(super) fn focus_pane(&self, terminal: u64) {
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return; }
        let Some(kept) = state.terminals.get_mut(&terminal) else { return };
        if matches!(&kept.place, Place::Attached { holder, .. } if *holder == self.holder)
            && kept.shell.clear_alerts() {
            let _ = self.shared.updates.send(SessionUpdate::TerminalPresentation);
        }
    }

    #[cfg(desktop_host)]
    pub(super) fn unbind(&self, terminal: u64) {
        let mut state = self.shared.state.lock().unwrap();
        if let Some(kept) = state.terminals.get_mut(&terminal) {
            if kept.pane.as_ref().is_some_and(|pane| Some(pane.id) == self.holder.pane()) {
                kept.pane = None;
                self.shared.changed();
            }
        }
    }

    pub(in crate::session) fn presentation(&self) -> Option<PresentationList> {
        let state = self.shared.state.lock().unwrap();
        if state.seat.as_deref() != Some(self.id()) || !self.admitted(&state) { return None; }
        let now = Instant::now();
        let terminals = state.ordered_terminals().map(|(id, kept)| {
            kept.present(kept.status(id), Some(kept.closable_by(self.id(), now)), &state.groups)
        }).collect();
        Some(PresentationList { terminals, groups: state.group_definitions(false) })
    }

    pub(in crate::session) fn terminal_cwd(&self, id: u64) -> Option<PathBuf> {
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return None; }
        state.terminals.get_mut(&id)?.shell.cwd().map(PathBuf::from)
    }

    pub(super) fn accessible(&self) -> bool {
        self.user().is_some_and(|user| self.shared.live_refusal(user, self.unlocked()).is_none())
    }

    /// The Windows pipe checks the host's reported workspace as well as its live state before forwarding output.
    #[cfg(windows)]
    pub(crate) fn pane_output_allowed(&self) -> bool {
        self.user().is_some_and(|user| self.shared.refusal(&self.shared.state.lock().unwrap(), user).is_none())
    }

    fn settings_allowed(&self, state: &State) -> bool {
        self.admitted(state) && match &self.holder {
            Holder::Desk(id) => state.seat.as_ref() == Some(id),
            #[cfg(any(desktop_host, test))]
            Holder::Pane(_) => true,
        }
    }

    pub(in crate::session) fn edit_group(&self, op: TerminalGroupOp) -> bool {
        let revision = {
            let state = self.shared.state.lock().unwrap();
            if !self.settings_allowed(&state) { return false; }
            state.workspace_revision
        };
        let directory = match &op {
            TerminalGroupOp::Create { directory, .. } | TerminalGroupOp::Update { directory, .. } => directory.as_deref(),
            _ => None,
        };
        if let Some(directory) = directory.filter(|path| !path.is_empty()) {
            if directory.len() > 4096 || directory.chars().any(char::is_control) || !Path::new(directory).is_absolute() {
                return false;
            }
            let Some(ptys) = self.user().and_then(|user| (self.shared.ptys)(user, self.unlocked())) else { return false };
            if (ptys.check_directory)(PathBuf::from(directory)).is_err() { return false; }
        }
        let Ok(mut state) = self.lock_shell_workspace(revision) else { return false };
        let mut groups = state.groups.clone();
        let live = |id| state.terminals.contains_key(&id);
        let before = match &op {
            TerminalGroupOp::Assign { member: GroupMember::Terminal { before, .. }, .. } => *before,
            _ => None,
        };
        let change = match op {
            TerminalGroupOp::Create { name, color, directory, terminal } if terminal.is_none_or(live) => {
                groups.create(&name, color, directory, terminal, || format!("custom:{}", wire::crypto::hex(&wire::crypto::random::<16>())))
            }
            TerminalGroupOp::Update { id, name, color, directory } => groups.update(&id, name, color, directory),
            TerminalGroupOp::Delete { id } => groups.delete(id),
            TerminalGroupOp::Assign { id, member: GroupMember::Terminal { terminal, .. } } => {
                state.terminals.get(&terminal).and_then(|kept|
                    groups.assign_terminal(id, terminal, &kept.assignment, kept.workspace.as_ref()))
            }
            TerminalGroupOp::Assign { id, member: GroupMember::Workspace { workspace } } => {
                state.group_workspace(&workspace).and_then(|workspace| groups.assign_workspace(id, workspace))
            }
            TerminalGroupOp::Unassign { terminal } => state.terminals.get(&terminal)
                .map(|kept| groups.unassign(terminal, kept.workspace.as_ref())),
            _ => None,
        };
        let Some(change) = change else { return false };
        let members = state.group_members(&groups, Some(&change));
        groups.append_moved(&state.ordered_group_members(), &members);
        if let Change::Terminal(id, _) = &change {
            let target = &members[id];
            let ordered = groups.ordered(members.iter().filter_map(|(&id, group)| {
                (group == target).then_some((id, group.as_str()))
            }));
            if !groups.position(target.clone(), *id, before, ordered) { return false; }
        }
        if !self.shared.save_groups(&state.groups, &mut groups, &members) { return false; }
        state.groups = groups;
        match change {
            Change::Saved => {}
            Change::Delete(id) => {
                for kept in state.terminals.values_mut().filter(|kept| matches!(&kept.assignment, Assignment::Custom(group) if *group == id)) {
                    kept.assignment = Assignment::Inherit;
                }
            }
            Change::Terminal(id, assignment) => state.terminals.get_mut(&id).unwrap().assignment = assignment,
        }
        let _ = self.shared.updates.send(SessionUpdate::TerminalPresentation);
        true
    }

    pub(in crate::session) fn shell_reply(&self, request: Option<(u32, String)>) -> ShellReply {
        if let Some((seq, id)) = request {
            let ok = self.set_shell(id).is_ok();
            return ShellReply::new(None, Control::SetShellResult { seq, ok });
        }
        let Ok((revision, ShellSnapshot { shells, current, directory })) = self.shell_settings() else {
            return ShellReply::failed(None);
        };
        let reply = ShellReply::new(Some(revision), Control::ShellSettings { shells, current: Some(current), directory });
        if reply.json.len() > wire::DATA_CHUNK { ShellReply::failed(None) } else { reply }
    }

    pub(in crate::session) fn publish_shell_reply<T>(&self, reply: &ShellReply, send: impl FnOnce(&str) -> T) -> T {
        let Some(revision) = reply.revision else { return send(&reply.json); };
        let state = self.shared.state.lock().unwrap();
        if state.workspace_revision == revision && self.settings_allowed(&state) {
            send(&reply.json)
        } else {
            send(&ShellReply::failed(None).json)
        }
    }

    fn shell_workspace(&self) -> io::Result<(u64, &Settings, BrowserPtys)> {
        let revision = {
            let state = self.shared.state.lock().unwrap();
            if !self.settings_allowed(&state) { return Err(io::ErrorKind::PermissionDenied.into()); }
            state.workspace_revision
        };
        let settings = self.shared.settings.as_deref().ok_or(io::ErrorKind::Unsupported)?;
        let ptys = (self.shared.ptys)(self.user().ok_or(io::ErrorKind::PermissionDenied)?, self.unlocked()).ok_or(io::ErrorKind::PermissionDenied)?;
        Ok((revision, settings, ptys))
    }

    fn lock_shell_workspace(&self, revision: u64) -> io::Result<std::sync::MutexGuard<'_, State>> {
        let state = self.shared.state.lock().unwrap();
        if state.workspace_revision != revision || !self.settings_allowed(&state) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(state)
    }

    fn shell_settings(&self) -> io::Result<(u64, ShellSnapshot)> {
        let (revision, settings, ptys) = self.shell_workspace()?;
        let preferred = settings.interactive_shell()
            .inspect_err(|error| eprintln!("read interactive shell preference: {error:#}"))
            .map_err(io::Error::other)?;
        let snapshot = (ptys.shells)(preferred)
            .inspect_err(|error| eprintln!("read workspace shell settings: {error}"))?;
        let _state = self.lock_shell_workspace(revision)?;
        Ok((revision, snapshot))
    }

    fn set_shell(&self, id: String) -> io::Result<()> {
        let (revision, settings, ptys) = self.shell_workspace()?;
        (ptys.check_shell)(id.clone())
            .inspect_err(|error| eprintln!("check workspace shell choice: {error}"))?;
        let _state = self.lock_shell_workspace(revision)?;
        settings.set_interactive_shell(id)
            .inspect_err(|error| eprintln!("save interactive shell preference: {error:#}"))
            .map_err(io::Error::other)
    }

    #[cfg(desktop_host)]
    pub(super) fn shell_name(&self, id: u64) -> Option<String> {
        let state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return None; }
        state.terminals.get(&id)?.shell.pty.shell_choice().map(|shell| shell.name.clone())
    }

    pub(super) fn attach(&self, target: Selection, rows: u16, cols: u16, notify: Notify, gzip: bool, replay_limit: Option<usize>) -> io::Result<Option<Attachment>> {
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) {
            return Ok(None);
        }
        let before = state.terminals.len();
        let (start, assignment) = if let Selection::Group(id) = &target {
            let Some(start) = state.groups.start(id, state.group_workspace(id)) else { return Ok(None) };
            start
        } else {
            (None, Assignment::Inherit)
        };
        let info = state.attach(&self.holder, &self.identity, target, (Instant::now(), SystemTime::now()), notify, || {
            let ptys = (self.shared.ptys)(self.user().ok_or(io::ErrorKind::PermissionDenied)?, self.unlocked()).ok_or(io::ErrorKind::PermissionDenied)?;
            let preferred = self.shared.settings.as_ref().and_then(|settings| {
                settings.interactive_shell()
                    .inspect_err(|error| eprintln!("read interactive shell preference: {error:#}"))
                    .ok().flatten()
            });
            let token = wire::crypto::random();
            let pty = (ptys.open)(PtyRequest { preferred, start: start.map(PathBuf::into_os_string), rows, cols, unlocked: self.unlocked(), token })?;
            let shell = Shell::new(pty, self.shared.wake.clone(), self.shared.rules.clone(), token)?;
            Ok((shell, assignment))
        }).map(|attached| attached.map(|(key, shell, returned)| {
            #[cfg(desktop_host)]
            shell.pty.set_workspace_unlock(self.unlocked());
            Attachment { key, replay: returned.then(|| Replay::new(&shell.replay, gzip, replay_limit)) }
        }));
        if matches!(info, Ok(Some(_))) || before != state.terminals.len() {
            self.shared.changed();
        }
        info
    }

    pub(super) fn with_shell<T>(&self, key: &AttachmentId, f: impl FnOnce(&mut Shell) -> (T, Option<Closed>)) -> Option<T> {
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return None; }
        let shell = state.attached(key)?;
        let output_serial = shell.presentation.serial;
        let (result, closed) = f(shell);
        if output_serial != shell.presentation.serial {
            state.presentation_pending = true;
            self.shared.notify();
        }
        if let Some(why) = closed {
            state.close(key.terminal, why);
            self.shared.changed();
        }
        Some(result)
    }

    #[cfg(desktop_host)]
    pub(super) fn take_send_unavailable(&self, id: u64) -> bool {
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return false; }
        let Some(kept) = state.terminals.get_mut(&id) else { return false };
        if kept.pane.as_ref().map(|pane| pane.id) != self.holder.pane() { return false; }
        let held_here = matches!(&kept.place, Place::Attached { holder, .. } if holder == &self.holder);
        let pending = held_here && kept.shell.offers.clear();
        pending | std::mem::take(&mut kept.send_unavailable)
    }

    pub(super) fn detach(&self, key: &AttachmentId, why: Release) {
        let mut state = self.shared.state.lock().unwrap();
        if state.attached(key).is_some() {
            state.detach(key.terminal, why, Instant::now(), SystemTime::now(), None);
            self.shared.changed();
        }
    }

    pub(in crate::session) fn end(&self, why: Release) {
        self.shared.end_desk(self.id(), why);
    }

    pub(super) fn terminate(&self, key: &AttachmentId) -> Option<io::Result<bool>> {
        let mut state = self.shared.state.lock().unwrap();
        let result = self.admitted(&state).then(|| state.terminate(key)).flatten();
        if matches!(result, Some(Ok(true))) { self.shared.changed(); }
        result
    }

    pub(super) fn terminate_by_id(&self, id: u64) -> Option<io::Result<bool>> {
        let mut state = self.shared.state.lock().unwrap();
        let session = self.id();
        if state.seat.as_deref() != Some(session) || !self.admitted(&state)
            || !state.terminals.get(&id)?.closable_by(session, Instant::now()) {
            return None;
        }
        #[cfg(desktop_host)]
        state.terminals.get_mut(&id)?.shell.pty.set_workspace_unlock(self.unlocked());
        let result = state.terminate_terminal(id);
        #[cfg(desktop_host)]
        if let Some(kept) = state.terminals.get_mut(&id).filter(|kept| matches!(kept.place, Place::Left(_))) {
            kept.shell.pty.set_workspace_unlock(false);
        }
        if matches!(result, Some(Ok(true))) { self.shared.changed(); }
        result
    }
}

#[derive(Default)]
struct State {
    workspace: Option<WorkspaceState>,
    /// The person whose shells these are: the last user the workspace reported. While nobody is
    /// signed in (a sign-in screen, a disconnected session) the shells wait for them; a different
    /// person ends them.
    owner: Option<u64>,
    workspace_revision: u64,
    seat: Option<String>,
    desk_permit: Option<Arc<DeskPermit>>,
    desk_page: String,
    desk_loss: Option<Instant>,
    terminals: BTreeMap<u64, Kept>,
    groups: GroupSettings,
    last_id: u64,
    #[cfg(any(desktop_host, test))]
    last_pane: u64,
    stopping: bool,
    presentation_pending: bool,
    presentation_at: Option<Instant>,
}

#[derive(Clone)]
pub(in crate::session) struct AttachmentId {
    pub(in crate::session) terminal: u64,
    // Each attachment gets its own token, even when returning to the same shell.
    revoked: Arc<OnceLock<Reason>>,
}

impl AttachmentId {
    pub(super) fn revoked(&self) -> Option<Reason> {
        self.revoked.get().copied()
    }
}

pub(super) struct Attachment {
    pub(super) key: AttachmentId,
    pub(super) replay: Option<Replay>,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Selection {
    LatestOrNew,
    Id { id: u64, take: bool },
    Take { id: u64, revision: u64 },
    #[cfg(desktop_host)]
    Pane { id: u64, revision: Option<u64> },
    New,
    Group(String),
}

struct TerminalSample {
    id: u64,
    cwd: Option<String>,
    // Each shell has its own ready flag through all its attachment changes.
    identity: Arc<AtomicBool>,
}

impl TerminalSample {
    fn new(id: u64, kept: &Kept) -> Self {
        Self { id, cwd: kept.shell.cwd().cloned(), identity: kept.shell.ready.clone() }
    }

    fn current<'a>(&self, state: &'a mut State) -> Option<&'a mut Kept> {
        state.terminals.get_mut(&self.id).filter(|kept| {
            Arc::ptr_eq(&self.identity, &kept.shell.ready) && kept.shell.cwd() == self.cwd.as_ref()
        })
    }
}

struct Kept {
    shell: Shell,
    assignment: Assignment,
    workspace: Option<Workspace>,
    group_cwd: Option<String>,
    custom_name: Option<String>,
    place: Place,
    since: u64,
    last: Attacher,
    holder_rev: u64,
    pane: Option<PaneBinding>,
    send_unavailable: bool,
}

struct PaneBinding {
    id: u64,
    notify: Notify,
}

enum Place {
    Attached { holder: Holder, key: AttachmentId, notify: Notify },
    Left(Left),
}

struct Left {
    at: Instant,
    wall: u64,
    reserved_until: Option<Instant>,
    reserved_session: Option<String>,
}

#[derive(Clone, Copy)]
pub enum Release {
    Explicit(Reason),
    Lost(Instant),
    Protocol,
}

impl Release {
    fn reason(self) -> Reason {
        match self {
            Self::Explicit(reason) => reason,
            Self::Lost(_) | Self::Protocol => Reason::Failed,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub enum Closed {
    Exit(i32),
    Person,
    Stop,
    Io,
    UserChanged,
}

impl State {
    fn group_workspace(&self, id: &str) -> Option<&Workspace> {
        self.terminals.values().filter_map(|kept| kept.workspace.as_ref()).find(|workspace| workspace.id == id)
    }

    fn group_definitions(&self, local: bool) -> Vec<TerminalGroup> {
        self.groups.definitions(self.terminals.values().filter_map(|kept| kept.workspace.as_ref()), local)
    }

    fn ordered_terminals(&self) -> impl Iterator<Item = (u64, &Kept)> {
        self.groups.ordered(self.terminals.iter().map(|(&id, kept)| {
            (id, self.groups.group(&kept.assignment, kept.workspace.as_ref()))
        })).into_iter().map(|id| (id, &self.terminals[&id]))
    }

    fn ordered_group_members(&self) -> Vec<(u64, String)> {
        self.ordered_terminals().map(|(id, kept)| {
            (id, self.groups.group(&kept.assignment, kept.workspace.as_ref()).to_owned())
        }).collect()
    }

    fn group_members(&self, groups: &GroupSettings, change: Option<&Change>) -> BTreeMap<u64, String> {
        self.terminals.iter().map(|(&id, kept)| {
            let assignment = match change {
                Some(Change::Terminal(terminal, assignment)) if *terminal == id => assignment,
                _ => &kept.assignment,
            };
            (id, groups.group(assignment, kept.workspace.as_ref()).to_owned())
        }).collect()
    }

    // The newest departure comes first on the lightweight signaling status list.
    fn status(&self) -> Vec<TerminalStatus> {
        let mut terminals: Vec<_> = self.terminals.iter().collect();
        terminals.sort_by_key(|(&id, kept)| Reverse(kept.available().map(|left| (left.at, id))));
        terminals.into_iter().map(|(&id, kept)| kept.status(id)).collect()
    }

    fn attach(
        &mut self, holder: &Holder, identity: &Attacher, selection: Selection,
        (now, wall): (Instant, SystemTime), notify: Notify,
        open: impl FnOnce() -> io::Result<(Shell, Assignment)>,
    ) -> io::Result<Option<(AttachmentId, &mut Shell, bool)>> {
        if self.stopping || matches!(holder, Holder::Desk(session) if self.seat.as_ref() != Some(session)) {
            return Ok(None);
        }
        let pane = holder.pane();
        let (selection, expected_revision): (Selection, Option<u64>) = match selection {
            Selection::Take { id, revision } => (Selection::Id { id, take: true }, Some(revision)),
            #[cfg(desktop_host)]
            Selection::Pane { id, revision } => {
                let Some(kept) = self.terminals.get(&id) else { return Ok(None) };
                if kept.pane.as_ref().map(|p| p.id) != pane {
                    return Ok(None);
                }
                (Selection::Id { id, take: revision.is_some() }, revision)
            }
            selection => (selection, None),
        };
        let target = match selection {
            Selection::Id { id, take } => {
                let Some(kept) = self.terminals.get(&id) else { return Ok(None) };
                if expected_revision.is_some_and(|rev| rev != kept.holder_rev) {
                    return Ok(None);
                }
                if let Place::Attached { holder: current, .. } = &kept.place {
                    if !take || current == holder { return Ok(None); }
                    self.detach(id, Release::Explicit(Reason::Taken), now, wall, Some(Reason::Taken));
                } else {
                    let reserved = kept.left().is_some_and(|left| left.reserved_until.is_some_and(|until| now < until));
                    let same_device = identity.cred().is_some_and(|cred| kept.last.cred().as_ref() == Some(&cred));
                    if !take && (reserved && !same_device || !reserved && kept.pane.as_ref().is_some_and(|p| Some(p.id) != pane)) {
                        return Ok(None);
                    }
                    if !self.prepare_return(id) {
                        return Ok(None);
                    }
                }
                Some(id)
            }
            #[cfg(desktop_host)]
            Selection::Pane { .. } => unreachable!(),
            Selection::Take { .. } => unreachable!(),
            Selection::New | Selection::Group(_) => None,
            Selection::LatestOrNew => loop {
                let latest = self.terminals.iter()
                    .filter_map(|(&id, kept)| Some((kept.available().filter(|_| kept.pane.is_none())?.at, id)))
                    .max().map(|(_, id)| id);
                match latest {
                    Some(id) if !self.prepare_return(id) => {}
                    _ => break latest,
                }
            },
        };
        let id = match target {
            Some(id) => id,
            None => {
                let (shell, assignment) = open()?;
                self.last_id += 1;
                self.terminals.insert(self.last_id, Kept {
                    shell, assignment, workspace: None, group_cwd: None,
                    custom_name: None, place: Place::Left(Left { at: now, wall: unix_seconds(wall), reserved_until: None, reserved_session: None }),
                    since: unix_seconds(wall), last: identity.clone(), holder_rev: 0, pane: None, send_unavailable: false,
                });
                self.last_id
            }
        };
        if let Some(old) = self.held_by(holder) {
            self.detach(old, Release::Explicit(Reason::Left), now, wall, Some(Reason::Left));
        }
        let key = AttachmentId { terminal: id, revoked: Arc::new(OnceLock::new()) };
        let kept = self.terminals.get_mut(&id).unwrap();
        if let Some(id) = pane {
            kept.pane = Some(PaneBinding { id, notify: notify.clone() });
        }
        kept.place = Place::Attached { holder: holder.clone(), key: key.clone(), notify };
        kept.holder_rev += 1;
        kept.last = identity.clone();
        if !matches!(selection, Selection::Id { take: false, .. } if pane.is_some()) {
            kept.shell.clear_alerts();
        }
        kept.shell.pty.set_attached(true);
        let event = if target.is_some() { "terminal.returned" } else { "terminal.opened" };
        eprintln!("{}", tf(event, &[("name", identity.name_for_log())]));
        Ok(Some((key, &mut kept.shell, target.is_some())))
    }

    fn prepare_return(&mut self, id: u64) -> bool {
        let Some(kept) = self.terminals.get_mut(&id) else { return false };
        for _ in 0..=OUTPUT_FRAMES {
            match kept.drain() {
                Ok(true) => {}
                Ok(false) => return true,
                Err(why) => {
                    self.close(id, why);
                    return false;
                }
            }
        }
        true
    }

    fn held_by(&self, holder: &Holder) -> Option<u64> {
        self.terminals.iter().find_map(|(&id, kept)| {
            matches!(&kept.place, Place::Attached { holder: current, .. } if current == holder).then_some(id)
        })
    }

    fn attached(&mut self, key: &AttachmentId) -> Option<&mut Shell> {
        let kept = self.terminals.get_mut(&key.terminal)?;
        matches!(&kept.place, Place::Attached { key: current, .. } if Arc::ptr_eq(&current.revoked, &key.revoked))
            .then_some(&mut kept.shell)
    }

    fn end_desk(&mut self, session: &str, why: Release, now: Instant, wall: SystemTime) -> bool {
        if self.seat.as_deref() != Some(session) { return false; }
        self.seat = None;
        if let Some(permit) = self.desk_permit.take() {
            permit.unlocked.store(false, std::sync::atomic::Ordering::Release);
        }
        self.desk_page.clear();
        let first_loss = self.desk_loss.take();
        let why = match (why, first_loss) {
            (Release::Lost(at), Some(first)) => Release::Lost(at.min(first)),
            (why, _) => why,
        };
        let mut changed = false;
        if let Some(id) = self.held_by(&Holder::Desk(session.into())) {
            self.detach(id, why, now, wall, Some(why.reason()));
            changed = true;
        }
        if let Release::Explicit(_) = why {
            changed |= self.release_reservations(|owner| owner == session);
        }
        changed
    }

    fn release_reservations(&mut self, release: impl Fn(&str) -> bool) -> bool {
        let mut changed = false;
        for kept in self.terminals.values_mut() {
            if let Place::Left(left) = &mut kept.place {
                if left.reserved_session.as_deref().is_some_and(&release) {
                    left.reserved_until = None;
                    left.reserved_session = None;
                    kept.holder_rev += 1;
                    kept.wake_pane();
                    changed = true;
                }
            }
        }
        changed
    }

    fn detach(&mut self, id: u64, why: Release, now: Instant, wall: SystemTime, revoked: Option<Reason>) {
        let kept = self.terminals.get_mut(&id).unwrap();
        if let Some(reason) = revoked { kept.revoke(reason); }
        kept.shell.offers.clear();
        let (reserved_until, reserved_session) = match (&kept.place, why, kept.last.cred()) {
            (Place::Attached { holder: Holder::Desk(session), .. }, Release::Lost(at), Some(_)) if at + RETURN_GRACE > now => {
                (Some(at + RETURN_GRACE), Some(session.clone()))
            }
            _ => (None, None),
        };
        #[cfg(desktop_host)]
        kept.shell.pty.set_workspace_unlock(false);
        kept.shell.pty.set_attached(false);
        eprintln!("{}", tf("terminal.left", &[("name", kept.last.name_for_log()), ("reason", why.reason().as_str().into())]));
        kept.place = Place::Left(Left { at: now, wall: unix_seconds(wall), reserved_until, reserved_session });
        kept.holder_rev += 1;
        if reserved_until.is_none() {
            kept.wake_pane();
        }
    }

    fn drain_left(&mut self, now: Instant) -> (bool, Option<Instant>, bool) {
        let mut more = false;
        let mut deadline = None;
        let mut changed = false;
        self.terminals.retain(|_, kept| {
            let Place::Left(left) = &mut kept.place else { return true };
            if let Some(expiry) = left.reserved_until {
                if now >= expiry {
                    left.reserved_until = None;
                    left.reserved_session = None;
                    kept.holder_rev += 1;
                    kept.wake_pane();
                    changed = true;
                } else {
                    deadline = Some(deadline.map_or(expiry, |earliest: Instant| earliest.min(expiry)));
                }
            }
            match kept.drain() {
                Ok(progress) => {
                    more |= progress;
                    true
                }
                Err(why) => {
                    kept.wake_pane();
                    why.log();
                    false
                }
            }
        });
        (more, deadline, changed)
    }

    fn terminate(&mut self, key: &AttachmentId) -> Option<io::Result<bool>> {
        self.attached(key)?;
        self.terminate_terminal(key.terminal)
    }

    fn terminate_terminal(&mut self, id: u64) -> Option<io::Result<bool>> {
        let result = self.terminals.get_mut(&id)?.shell.pty.terminate();
        if matches!(result, Ok(true)) {
            self.close(id, Closed::Person);
        }
        Some(result)
    }

    fn stop(&mut self) {
        self.stopping = true;
        self.close_all(Closed::Stop);
    }

    fn close(&mut self, id: u64, why: Closed) {
        if let Some(kept) = self.terminals.remove(&id) {
            kept.wake_pane();
        }
        why.log();
    }

    fn close_all(&mut self, why: Closed) {
        let reason = match why {
            Closed::UserChanged => Reason::UserChanged,
            _ => Reason::Failed,
        };
        for (_, kept) in std::mem::take(&mut self.terminals) {
            kept.revoke(reason);
            why.log();
        }
    }
}

impl Kept {
    fn status(&self, id: u64) -> TerminalStatus {
        TerminalStatus {
            id, since: self.since, attached: self.available().is_none(),
            name: self.last.name().into(), cred: self.last.cred(), left: self.available().map(|left| left.wall),
            here: matches!(self.last, Attacher::Here).then_some(true),
        }
    }

    fn cwd_changed(&self) -> bool { self.shell.cwd() != self.group_cwd.as_ref() }

    fn closable_by(&self, session: &str, now: Instant) -> bool {
        match &self.place {
            Place::Attached { holder, .. } => matches!(holder, Holder::Desk(owner) if owner == session),
            Place::Left(left) => left.reserved_until.is_none_or(|until| now >= until)
                || left.reserved_session.as_deref() == Some(session),
        }
    }

    fn present(&self, mut status: TerminalStatus, closable: Option<bool>, groups: &GroupSettings) -> TerminalPresentation {
        status.cred = None;
        TerminalPresentation {
            group: groups.group(&self.assignment, self.workspace.as_ref()).into(),
            shell: self.shell.pty.shell_choice().map(|shell| shell.name.clone()),
            status,
            title: self.shell.presentation.title.clone(),
            custom_name: self.custom_name.clone(),
            closable,
            holder_rev: closable.map(|_| self.holder_rev),
            last_output: self.shell.presentation.last_output,
            bell: self.shell.presentation.bell.then_some(true),
            notice: self.shell.presentation.notice.clone(),
            progress: self.shell.status.progress(),
        }
    }

    fn wake_pane(&self) {
        if let Some(pane) = &self.pane {
            (pane.notify)();
        }
    }

    fn revoke(&self, reason: Reason) {
        self.wake_pane();
        if let Place::Attached { key, notify, .. } = &self.place {
            let _ = key.revoked.set(reason);
            notify();
        }
    }

    fn left(&self) -> Option<&Left> {
        match &self.place {
            Place::Left(left) => Some(left),
            Place::Attached { .. } => None,
        }
    }

    fn available(&self) -> Option<&Left> {
        self.left().filter(|left| left.reserved_until.is_none())
    }

    fn drain(&mut self) -> Result<bool, Closed> {
        let output = self.shell.output(usize::MAX, |_| Ok(true));
        if self.shell.offers.clear() && self.pane.is_some() {
            self.send_unavailable = true;
            self.wake_pane();
        }
        match output {
            Ok((bytes, None)) => Ok(bytes > 0),
            Ok((_, Some(code))) => Err(Closed::Exit(code)),
            Err(_) => Err(Closed::Io),
        }
    }
}

impl Closed {
    fn log(self) {
        let reason = match self {
            Self::Exit(code) => tf("terminal.exit", &[("code", code.to_string())]),
            Self::Person => t("terminal.person"),
            Self::Stop => t("terminal.stop"),
            Self::Io => t("terminal.io"),
            Self::UserChanged => t("terminal.user_changed"),
        };
        eprintln!("{}", tf("terminal.closed", &[("reason", reason)]));
    }
}

#[cfg(any(desktop_host, test))]
fn terminal_name(name: &str) -> Option<String> {
    let clean: String = name.chars().filter(|c| !c.is_control()).collect();
    let mut name: String = clean.trim().chars().take(64).collect();
    name.truncate(name.trim_end().len());
    (!name.is_empty()).then_some(name)
}

fn unix_seconds(wall: SystemTime) -> u64 {
    wall.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

pub(super) struct Shell {
    // Drop the receiver before the PTY so a reader blocked on the bounded queue can exit.
    events: Receiver<PtyEvent>,
    ready: Arc<AtomicBool>,
    pending: Option<PtyEvent>,
    offset: usize,
    pub(super) pty: Box<dyn Pty>,
    pub(super) replay: History,
    presentation: Presentation,
    status: StatusTracker,
    pub(super) offers: PendingOffers,
    observed_cwd: Option<String>,
    output_at: Option<Instant>,
}

impl Shell {
    fn new(mut pty: Box<dyn Pty>, wake: SyncSender<()>, rules: Arc<Rules>, token: Token) -> io::Result<Self> {
        let (sender, events) = mpsc::sync_channel(OUTPUT_FRAMES);
        let writable = wake.clone();
        let ready = Arc::new(AtomicBool::new(false));
        let (output_ready, write_ready) = (ready.clone(), ready.clone());
        pty.listen(PtyEvents {
            output: Box::new(move |event| {
                if sender.send(event).is_err() { return false; }
                output_ready.store(true, Ordering::Relaxed);
                let _ = wake.try_send(());
                true
            }),
            writable: Arc::new(move || {
                write_ready.store(true, Ordering::Relaxed);
                let _ = writable.try_send(());
            }),
        })?;
        let observed_cwd = pty.launch_directory().map(|path| path.to_string_lossy().into_owned());
        Ok(Self { events, ready, pending: None, offset: 0, pty, replay: History::default(),
            presentation: Presentation::default(), status: StatusTracker::new(rules), offers: PendingOffers::new(token),
            observed_cwd, output_at: None })
    }

    fn cwd(&self) -> Option<&String> {
        self.presentation.cwd.as_ref().or(self.observed_cwd.as_ref())
    }

    fn clear_alerts(&mut self) -> bool {
        if !self.presentation.clear_alerts() { return false; }
        self.status.observe(self.presentation.title.as_deref(), None, false, false);
        true
    }

    fn samples_programs(&self, now: Instant) -> bool {
        self.status.is_active() || self.output_at.is_some_and(|at| now.saturating_duration_since(at) < Duration::from_secs(10))
    }

    pub(super) fn output(&mut self, capacity: usize, send: impl FnOnce(&[u8]) -> anyhow::Result<bool>) -> anyhow::Result<(usize, Option<i32>)> {
        if self.pending.is_none() {
            self.pending = match self.events.try_recv() {
                Ok(event) => Some(event),
                Err(TryRecvError::Empty) => None,
                Err(TryRecvError::Disconnected) => return Err(io::Error::from(io::ErrorKind::BrokenPipe).into()),
            };
        }
        match self.pending.as_ref() {
            Some(PtyEvent::Bytes(data, cwd)) if capacity > 0 => {
                let end = self.offset + capacity.min(data.len() - self.offset);
                let bytes = &data[self.offset..end];
                if !send(bytes)? { return Ok((0, None)); }
                self.output_at = Some(Instant::now());
                self.presentation.append(bytes, unix_seconds(SystemTime::now()),
                    |title, notice, bell, new_notice| self.status.observe(title, notice, bell, new_notice),
                    |raw| self.offers.observe(raw),
                );
                self.replay.append(bytes);
                let sent = bytes.len();
                self.offset = end;
                if end == data.len() {
                    if cwd.is_some() { self.presentation.cwd.clone_from(cwd); }
                    self.pending = None;
                    self.offset = 0;
                    self.pty.consumed();
                }
                Ok((sent, None))
            }
            Some(PtyEvent::Exit(_)) => {
                let Some(PtyEvent::Exit(code)) = self.pending.take() else { unreachable!() };
                Ok((0, Some(code)))
            }
            Some(PtyEvent::Error(_)) => {
                let Some(PtyEvent::Error(error)) = self.pending.take() else { unreachable!() };
                Err(error.into())
            }
            _ => Ok((0, None)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::{FakePort, PumpError, Stream, Terminal, HIGH};
    use crate::wake::Waker;
    use std::io::Write;
    use wire::terminal::{FRAME, OUTPUT_WINDOW};

    #[test]
    fn idle_shells_keep_sampling_only_while_a_plugin_is_active() {
        use super::super::status_rules::Rule;

        let mut rules = Rules::default();
        rules.insert(Rule::parse(r#"{"version":1,"id":"builder","name":"Builder","detect":{"process":["builder"]},"states":[]}"#).unwrap());
        let mut shell = Shell::new(fake_pty(), mpsc::sync_channel(1).0, Arc::new(rules), [0; 16]).unwrap();
        let now = Instant::now();
        assert!(!shell.samples_programs(now));
        shell.output_at = Some(now);
        assert!(shell.samples_programs(now + Duration::from_secs(9)));
        assert!(!shell.samples_programs(now + Duration::from_secs(10)));
        assert!(shell.status.update_programs(&["builder.exe".into()], &shell.presentation));
        assert_eq!(shell.status.program(), Some("builder"));
        assert!(shell.samples_programs(now + Duration::from_secs(60)));
        assert!(shell.status.update_programs(&[], &shell.presentation));
        assert_eq!(shell.status.program(), None);
        assert!(!shell.samples_programs(now + Duration::from_secs(60)));
    }

    #[test]
    fn workspace_probes_leave_the_registry_available_and_discard_an_old_cwd() {
        let (updates, _) = Waker::default().channel();
        let (started, probing) = mpsc::channel();
        let (release, waiting) = mpsc::channel();
        let waiting = Mutex::new(waiting);
        let timeout = Duration::from_secs(5);
        let mut ptys = BrowserPtys::testing(|_, _| Ok(fake_pty()));
        ptys.workspace_root = Arc::new(move |directory| {
            started.send(directory.clone()).map_err(io::Error::other)?;
            waiting.lock().unwrap().recv_timeout(timeout).map_err(io::Error::other)?;
            Ok(Some(directory))
        });
        let registry = Registry::guarded(Arc::new(move |_, _| Some(ptys.clone())), None, Arc::new(|| WorkspaceState::READY),
            WorkspaceState::READY, false, updates);
        let desk = registry.admit("live".into(), "Browser".into(), "browser".into());
        let key = desk.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key;
        let directory = std::env::current_dir().unwrap();
        let first = directory.join("first");
        let second = directory.join("second");
        let change_cwd = |state: &mut State, path: &Path| {
            state.attached(&key).unwrap().presentation.cwd = Some(path.to_string_lossy().into_owned());
        };

        change_cwd(&mut registry.shared.state.lock().unwrap(), &first);
        registry.shared.notify();
        assert_eq!(probing.recv_timeout(timeout).unwrap(), first);
        // The registry stays available while the probe is blocked (the probe waits up to 5 s).
        let shared = registry.shared.clone();
        let (locked, acquired) = mpsc::channel();
        thread::spawn(move || { drop(shared.state.lock().unwrap()); let _ = locked.send(()); });
        acquired.recv_timeout(Duration::from_secs(2)).expect("probe held the registry lock");
        change_cwd(&mut registry.shared.state.lock().unwrap(), &second);
        release.send(()).unwrap();

        assert_eq!(probing.recv_timeout(timeout).unwrap(), second);
        assert!(registry.shared.state.lock().unwrap().terminals[&key.terminal].workspace.is_none());

        let (stopped, done) = mpsc::channel();
        let stop = thread::spawn(move || {
            let mut registry = registry;
            registry.stop();
            stopped.send(()).unwrap();
        });
        let finished = done.recv_timeout(Duration::from_secs(2));
        let _ = release.send(());
        stop.join().unwrap();
        finished.expect("registry stop waited for the workspace probe");
    }

    #[test]
    fn group_edits_require_workspace_admission_and_launch_in_the_saved_directory() {
        use wire::types::GroupColor;

        let (updates, _) = Waker::default().channel();
        let directories = Arc::new(Mutex::new(Vec::<Option<PathBuf>>::new()));
        let open = directories.clone();
        let mut ptys = BrowserPtys::testing(|_, _| unreachable!());
        ptys.open = Arc::new(move |PtyRequest { start, .. }| { open.lock().unwrap().push(start.map(PathBuf::from)); Ok(fake_pty()) });
        let registry = Registry::guarded(Arc::new(move |_, _| Some(ptys.clone())), None, Arc::new(|| WorkspaceState::READY),
            WorkspaceState::READY, false, updates);
        let stale = registry.admit("stale".into(), "Old browser".into(), "old".into());
        let lease = registry.admit("live".into(), "Browser".into(), "new".into());
        let directory = std::env::current_dir().unwrap();
        let create = |directory: &Path| TerminalGroupOp::Create {
            name: "Build".into(), color: GroupColor::Green,
            directory: Some(directory.to_string_lossy().into_owned()), terminal: None,
        };
        assert!(!stale.edit_group(create(&directory)));
        assert!(lease.attach(Selection::Group("other".into()), 24, 80, Arc::new(|| {}), false, None).unwrap().is_none());
        assert!(!lease.edit_group(create(&directory.join("Cargo.toml"))));
        assert!(lease.edit_group(create(&directory)));
        let id = lease.presentation().unwrap().groups[0].id.clone();
        let first = lease.attach(Selection::Group(id.clone()), 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key.terminal;
        assert_eq!(*directories.lock().unwrap(), [Some(directory.clone())]);
        let snapshot = lease.presentation().unwrap();
        assert_eq!(snapshot.terminals[0].group, id);
        assert_eq!(snapshot.groups[0].directory.as_deref().map(Path::new), Some(directory.as_path()));
        let workspace = Workspace::new(directory.clone());
        let workspace_id = workspace.id.clone();
        registry.shared.state.lock().unwrap().terminals.get_mut(&first).unwrap().workspace = Some(workspace);
        let local = registry.local_handle();
        let (_, rows, _) = local.status(local.user().unwrap()).unwrap();
        assert_eq!(rows[0].terminal.group, id);
        assert_eq!(rows[0].workspace_group.as_deref(), Some(workspace_id.as_str()));
        let unassign = TerminalGroupOp::Unassign { terminal: first };
        assert!(lease.edit_group(unassign));
        assert_eq!(lease.presentation().unwrap().terminals[0].group, workspace_id);
        let delete = TerminalGroupOp::Delete { id: id.clone() };
        assert!(lease.edit_group(delete));
        assert!(lease.attach(Selection::Group(id), 24, 80, Arc::new(|| {}), false, None).unwrap().is_none());
        assert_eq!(registry.status().iter().map(|row| row.id).collect::<Vec<_>>(), [first]);

        let (updates, _) = Waker::default().channel();
        let read_only = Registry::test_guarded(Arc::new(|_, _, _| unreachable!()), Arc::new(|| WorkspaceState::READY),
            WorkspaceState::READY, true, updates);
        assert!(!read_only.admit("viewer".into(), "Browser".into(), "viewer".into()).edit_group(create(&directory)));
    }

    #[test]
    fn positional_group_edits_publish_the_same_order_locally_and_to_the_controller() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let lease = registry.admit("live".into(), "Browser".into(), "new".into());
        let local = registry.local_handle();
        let user = local.user().unwrap();
        let start = |selection| lease.attach(selection, 24, 80, Arc::new(|| {}), false, None)
            .unwrap().unwrap().key.terminal;
        let assign = |id: &str, terminal, before| lease.edit_group(TerminalGroupOp::Assign {
            id: id.into(), member: GroupMember::Terminal { terminal, before },
        });
        let expect = |group: &str, ids: &[u64]| {
            assert_eq!(lease.presentation().unwrap().terminals.into_iter()
                .filter_map(|row| (row.group == group).then_some(row.status.id)).collect::<Vec<_>>(), ids);
            assert_eq!(local.status(user).unwrap().1.into_iter().filter_map(|row|
                (row.terminal.group == group).then_some(row.terminal.status.id)).collect::<Vec<_>>(), ids);
        };
        let first = start(Selection::New);
        let second = start(Selection::New);
        assert!(lease.edit_group(TerminalGroupOp::Create {
            name: "Build".into(), color: wire::types::GroupColor::Blue, directory: None, terminal: Some(second),
        }));
        let group = lease.presentation().unwrap().groups[0].id.clone();
        assert!(assign(&group, first, Some(second)));
        let third = start(Selection::Group(group.clone()));
        expect(&group, &[first, second, third]);
        assert!(assign(&group, third, Some(first)));
        assert!(!assign(&group, first, Some(first)));
        assert!(!assign(&group, first, Some(100)));
        expect(&group, &[third, first, second]);

        let workspace = Workspace::new(std::env::current_dir().unwrap());
        let workspace_id = workspace.id.clone();
        registry.shared.state.lock().unwrap().terminals.get_mut(&first).unwrap().workspace = Some(workspace);
        assert!(assign(&workspace_id, first, None));
        assert!(!assign(&workspace_id, second, None));
        assert!(!assign(super::super::groups::OTHER, second, Some(first)));
        assert!(assign(super::super::groups::OTHER, first, None));
        assert!(assign(super::super::groups::OTHER, second, Some(first)));
        expect(super::super::groups::OTHER, &[second, first]);
        expect(&group, &[third]);
        assert!(lease.terminate_by_id(third).unwrap().unwrap());
        expect(&group, &[]);
        let fourth = start(Selection::Group(group.clone()));
        expect(&group, &[fourth]);
    }

    #[test]
    fn group_order_tracks_terminals_cd_between_workspaces() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let lease = registry.admit("live".into(), "Browser".into(), "new".into());
        let start = || lease.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None)
            .unwrap().unwrap().key.terminal;
        let (first, second) = (start(), start());
        let root = std::env::current_dir().unwrap();
        let (a, b) = (Workspace::new(root.join("A")), Workspace::new(root.join("B")));
        let cd = |id, workspace: &Workspace| {
            let (revision, sample) = {
                let state = registry.shared.state.lock().unwrap();
                (state.workspace_revision, TerminalSample::new(id, &state.terminals[&id]))
            };
            registry.shared.apply_workspaces(revision, vec![(sample, Ok(Some(workspace.clone())))]);
        };
        let expect = |group: &str, ids: &[u64]| {
            let state = registry.shared.state.lock().unwrap();
            let saved = serde_json::to_value(&state.groups).unwrap();
            assert_eq!(saved["order"], serde_json::json!({ (group): ids }));
            assert_eq!(state.ordered_terminals().map(|(id, _)| id).collect::<Vec<_>>(), ids);
        };
        cd(second, &a);
        cd(first, &a);
        expect(&a.id, &[second, first]);

        for destination in [&b, &a, &b] {
            cd(second, destination);
            cd(first, destination);
            expect(&destination.id, &[second, first]);
            assert!(lease.edit_group(TerminalGroupOp::Assign {
                id: destination.id.clone(),
                member: GroupMember::Terminal { terminal: first, before: Some(second) },
            }));
            expect(&destination.id, &[first, second]);
        }

        assert!(lease.edit_group(TerminalGroupOp::Create {
            name: "Build".into(), color: wire::types::GroupColor::Blue, directory: None, terminal: None,
        }));
        let build = lease.presentation().unwrap().groups[0].id.clone();
        let third = lease.attach(Selection::Group(build.clone()), 24, 80, Arc::new(|| {}), false, None)
            .unwrap().unwrap().key.terminal;
        assert!(lease.edit_group(TerminalGroupOp::Assign {
            id: build.clone(), member: GroupMember::Workspace { workspace: b.id.clone() },
        }));
        expect(&build, &[third, first, second]);
    }

    #[derive(Default)]
    struct Process {
        events: Option<PtyEvents>,
        input: Vec<u8>,
        redraw: Vec<(u16, u16)>,
        redraw_error: bool,
        terminate_error: bool,
        exit: Option<i32>,
        drops: usize,
    }

    struct FakePty(Arc<Mutex<Process>>, Option<wire::types::ShellChoice>);

    #[test]
    fn terminal_peer_names_keep_diagnostics_to_one_record() {
        let peer = Attacher::Device { name: "Tablet\nRoom\r\u{1b}".into(), cred: None };
        let name = peer.name_for_log();
        assert_eq!(name, r"Tablet\nRoom\r\u{1b}");
        let line = tf("terminal.left", &[("name", name), ("reason", "taken".into())]);
        assert_eq!(line.lines().count(), 1);
        assert!(!line.chars().any(char::is_control));
    }

    #[test]
    fn terminal_names_strip_controls_trim_and_limit_unicode_characters() {
        assert_eq!(terminal_name("\x1b \u{3000}Build\0🚀 \u{85}").as_deref(), Some("Build🚀"));
        assert_eq!(terminal_name(" \t\x7f"), None);
        let full = "🚀".repeat(64);
        assert_eq!(terminal_name(&format!("{full} extra")).as_deref(), Some(full.as_str()));
        let nearly_full = "🚀".repeat(63);
        assert_eq!(terminal_name(&format!("{nearly_full} a")).as_deref(), Some(nearly_full.as_str()));
    }

    #[cfg(desktop_host)]
    #[test]
    fn the_bound_pane_renames_a_terminal_for_both_presentations() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let desk = registry.admit("session".into(), "Phone".into(), "phone".into());
        let key = desk.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key;
        let local = registry.local_handle();
        let user = local.user().unwrap();
        let pane = local.lease(user).unwrap();
        let other = local.lease(user).unwrap();
        assert!(pane.bind(key.terminal, Arc::new(|| {})));
        desk.with_shell(&key, |shell| {
            shell.presentation.append(b"\x1b]2;Program title\x07", 10, |_, _, _, _| {}, |_| {});
            ((), None)
        }).unwrap();

        pane.rename(key.terminal, "Build");
        other.rename(key.terminal, "Other pane");
        let browser = desk.presentation().unwrap().terminals.remove(0);
        assert_eq!(local.status(user).unwrap().1[0].terminal, TerminalPresentation {
            closable: None, holder_rev: None, ..browser.clone()
        });
        let json = serde_json::to_value(&browser).unwrap();
        assert_eq!(json["name"], "Phone");
        assert_eq!(json["title"], "Program title");
        assert_eq!(json["custom_name"], "Build");

        pane.rename(key.terminal, "");
        let json = serde_json::to_value(&desk.presentation().unwrap().terminals[0]).unwrap();
        assert_eq!(json["title"], "Program title");
        assert!(json.get("custom_name").is_none());
    }

    pub(in crate::session) fn fake_pty() -> Box<dyn Pty> {
        Box::new(FakePty(Arc::default(), None))
    }

    pub(in crate::session) fn fake_pty_with_shell(shell: wire::types::ShellChoice) -> Box<dyn Pty> {
        Box::new(FakePty(Arc::default(), Some(shell)))
    }

    pub(in crate::session) fn seed_replay(lease: &Lease, history: &[u8]) -> u64 {
        let attachment = lease.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
        lease.with_shell(&attachment.key, |shell| {
            shell.replay.append(history);
            ((), None)
        }).unwrap();
        lease.detach(&attachment.key, Release::Explicit(Reason::Left));
        attachment.key.terminal
    }

    impl Process {
        fn emit(&mut self, event: PtyEvent) {
            assert!((self.events.as_mut().unwrap().output)(event));
        }

        fn exit(&mut self, code: i32) {
            self.exit = Some(code);
            self.emit(PtyEvent::Exit(code));
        }
    }

    impl Write for FakePty {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().input.extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> { Ok(()) }
    }

    impl Pty for FakePty {
        fn shell_choice(&self) -> Option<&wire::types::ShellChoice> { self.1.as_ref() }
        fn listen(&mut self, events: PtyEvents) -> io::Result<()> {
            self.0.lock().unwrap().events = Some(events);
            Ok(())
        }
        fn resize(&mut self, _: u16, _: u16) -> io::Result<()> { Ok(()) }
        fn redraw(&mut self, rows: u16, cols: u16) -> io::Result<()> {
            let mut process = self.0.lock().unwrap();
            process.redraw.push((rows, cols));
            if process.redraw_error {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            Ok(())
        }
        fn terminate(&mut self) -> io::Result<bool> {
            let process = self.0.lock().unwrap();
            if process.terminate_error {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            Ok(process.exit.is_none())
        }
    }

    impl Drop for FakePty {
        fn drop(&mut self) { self.0.lock().unwrap().drops += 1; }
    }

    fn device(name: &str, cred: &str) -> Attacher {
        Attacher::Device { name: name.into(), cred: Some(cred.into()) }
    }

    fn desk(id: &str) -> Holder {
        Holder::Desk(id.into())
    }

    fn key(state: &State, session: &str) -> AttachmentId {
        let id = state.held_by(&desk(session)).unwrap();
        let Place::Attached { key, .. } = &state.terminals[&id].place else { unreachable!() };
        key.clone()
    }

    fn shell<'a>(state: &'a mut State, session: &str) -> &'a mut Shell {
        state.attached(&key(state, session)).unwrap()
    }

    fn opened(now: Instant) -> (State, Arc<Mutex<Process>>) {
        let mut state = State { seat: Some("one".into()), ..State::default() };
        let (_, process) = open_fake(&mut state, now);
        (state, process)
    }

    fn open_fake(state: &mut State, now: Instant) -> (u64, Arc<Mutex<Process>>) {
        let process = Arc::new(Mutex::new(Process::default()));
        let (key, _, returned) = state.attach(&desk("one"), &device("Phone", "cred1"), Selection::New, (now, UNIX_EPOCH + Duration::from_secs(100)), Arc::new(|| {}),
            || Ok((Shell::new(Box::new(FakePty(process.clone(), None)), mpsc::sync_channel(1).0, Arc::default(), [0; 16])?, Assignment::Inherit)))
            .unwrap().unwrap();
        assert!(!returned);
        (key.terminal, process)
    }

    #[test]
    fn the_browser_can_end_only_its_own_or_unreserved_terminals() {
        for (holder, release, allowed) in [
            (desk("one"), Some(Release::Explicit(Reason::Left)), true),
            (desk("one"), None, true),
            (desk("other"), None, false),
            (Holder::Pane(1), None, false),
            (desk("other"), Some(Release::Lost(Instant::now())), false),
            (desk("one"), Some(Release::Lost(Instant::now())), true),
        ] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
            let viewer = registry.admit("one".into(), "Phone".into(), "cred1".into());
            let now = Instant::now();
            let (id, process) = {
                let mut state = registry.shared.state.lock().unwrap();
                let (id, process) = open_fake(&mut state, now);
                let Place::Attached { holder: current, .. } = &mut state.terminals.get_mut(&id).unwrap().place
                    else { unreachable!() };
                *current = holder;
                if let Some(release) = release { state.detach(id, release, now, UNIX_EPOCH, None); }
                (id, process)
            };

            assert_eq!(viewer.presentation().unwrap().terminals[0].closable, Some(allowed));
            assert_eq!(viewer.terminate_by_id(id).map(Result::unwrap), allowed.then_some(true));
            assert_eq!(registry.status().is_empty(), allowed);
            assert_eq!(process.lock().unwrap().drops, usize::from(allowed));
        }
    }

    #[test]
    fn a_returning_page_replaces_only_its_exact_terminal_session() {
        for (session, page, cred, id, allowed) in [
            ("one", "page", "cred", 1, true),
            ("other", "page", "cred", 1, false),
            ("one", "page", "other", 1, false),
            ("one", "other", "cred", 1, false),
            ("one", "page", "cred", 2, false),
        ] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
            let user = WorkspaceState::READY.user.unwrap();
            let old = registry.admit_user("one".into(), "Phone".into(), "cred".into(), "page".into(), user);
            let attach = |lease: &Lease, selection| lease.attach(selection, 24, 80, Arc::new(|| {}), false, None).unwrap();
            let original = attach(&old, Selection::New).unwrap();
            let local = registry.local_handle().lease(user).unwrap();
            let pane = attach(&local, Selection::New).unwrap();
            assert_eq!(pane.key.terminal, 2);

            assert_eq!(registry.resuming_terminal(session, page, cred, id), allowed);
            if allowed {
                registry.end(session, Release::Lost(Instant::now()));
                assert_eq!(original.key.revoked(), Some(Reason::Failed));
                let next = registry.admit_user("two".into(), "Phone".into(), cred.into(), page.into(), user);
                let resumed = attach(&next, Selection::Id { id, take: false }).unwrap();
                assert_eq!(resumed.key.terminal, original.key.terminal);
                assert!(resumed.replay.is_some());
            } else {
                assert!(registry.holds("one"));
                assert!(original.key.revoked().is_none());
            }
            assert!(pane.key.revoked().is_none());
        }
    }

    #[test]
    fn takeover_requires_the_holder_revision_the_browser_saw() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let browser = registry.admit("browser".into(), "Phone".into(), "cred".into());
        let local = registry.local_handle().lease(WorkspaceState::READY.user.unwrap()).unwrap();
        let attach = |lease: &Lease, selection| lease.attach(selection, 24, 80, Arc::new(|| {}), false, None).unwrap();
        let first = attach(&local, Selection::New).unwrap();
        let id = first.key.terminal;
        let revision = || browser.presentation().unwrap().terminals[0].holder_rev.unwrap();
        let before = revision();
        local.detach(&first.key, Release::Explicit(Reason::Left));
        let current = attach(&local, Selection::Id { id, take: false }).unwrap();

        assert!(attach(&browser, Selection::Take { id, revision: before }).is_none());
        assert!(current.key.revoked().is_none());
        assert!(attach(&browser, Selection::Take { id, revision: revision() }).is_some());
        assert_eq!(current.key.revoked(), Some(Reason::Taken));
    }

    #[test]
    fn a_release_or_grace_deadline_wakes_the_bound_pane() {
        for explicit in [true, false] {
            let now = Instant::now();
            let (mut state, _) = opened(now);
            let (wake, ready) = mpsc::sync_channel(1);
            state.terminals.get_mut(&1).unwrap().pane = Some(PaneBinding {
                id: 1, notify: Arc::new(move || { let _ = wake.try_send(()); }),
            });
            let reason = if explicit { Release::Explicit(Reason::Left) } else { Release::Lost(now) };
            state.detach(1, reason, now + Duration::from_secs(30), UNIX_EPOCH, None);
            if !explicit {
                assert!(state.status()[0].attached);
                assert!(ready.try_recv().is_err());
                assert!(!state.drain_left(now + RETURN_GRACE - Duration::from_secs(1)).2);
                assert!(state.drain_left(now + RETURN_GRACE).2);
            }
            assert!(!state.status()[0].attached);
            assert!(ready.try_recv().is_ok());
        }
    }

    #[test]
    fn publishing_holds_the_same_guard_as_revocation() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| unreachable!(), updates);
        let lease = registry.admit("first".into(), "browser".into(), "device".into());
        assert_eq!(lease.while_seated(|| registry.shared.state.try_lock().is_err()), Some(true));
        registry.end("first", Release::Explicit(Reason::Taken));
        registry.admit("next".into(), "browser".into(), "device".into());
        assert_eq!(lease.while_seated(|| panic!("lost the seat")), None::<()>);
    }

    #[test]
    fn two_holders_can_take_an_attachment_without_taking_the_desk_seat() {
        for (from_here, take, exiting) in [
            (false, false, false), (false, true, false), (false, true, true),
            (true, false, false), (true, true, false), (true, true, true),
        ] {
            let (updates, _) = Waker::default().channel();
            let (opened, processes) = mpsc::channel();
            let registry = Registry::new(move |_, _| {
                let process = Arc::new(Mutex::new(Process::default()));
                opened.send(process.clone()).unwrap();
                Ok(Box::new(FakePty(process, None)))
            }, updates);
            let desk = registry.admit("one".into(), "Phone".into(), "cred".into());
            let local = registry.local_handle();
            let user = local.user().unwrap();
            let here = local.lease(user).unwrap();
            let (from, to) = if from_here { (&here, &desk) } else { (&desk, &here) };
            let (wake, ready) = mpsc::channel();
            let first = from.attach(Selection::New, 24, 80, Arc::new(move || { let _ = wake.send(()); }), false, None).unwrap().unwrap();
            let second = to.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
            let id = first.key.terminal;
            assert_eq!(registry.status().iter().filter(|t| t.attached).count(), 2);
            assert_eq!(registry.status().iter().find(|t| t.id == id).unwrap().here, from_here.then_some(true));
            assert!(local.status(user).unwrap().1.iter().all(|t| t.terminal.status.cred.is_none()));

            if exiting {
                let process = processes.try_recv().unwrap();
                let mut process = process.lock().unwrap();
                process.emit(PtyEvent::Bytes(b"last output".to_vec(), None));
                process.exit(17);
            }
            let result = to.attach(Selection::Id { id, take }, 24, 80, Arc::new(|| {}), false, None).unwrap();
            assert_eq!(result.is_some(), take);
            if let Some(result) = result {
                let status = registry.status();
                let taken = status.iter().find(|t| t.id == id).unwrap();
                let left = status.iter().find(|t| t.id == second.key.terminal).unwrap();
                assert_eq!((taken.attached, taken.here), (true, (!from_here).then_some(true)));
                assert_eq!((left.attached, left.here), (false, (!from_here).then_some(true)));
                assert!(result.replay.is_some());
                assert_eq!(ready.recv_timeout(Duration::from_secs(2)), Ok(()));
                assert_eq!(first.key.revoked(), Some(Reason::Taken));
                assert_eq!(second.key.revoked(), Some(Reason::Left));
                assert!(from.with_shell(&first.key, |_| ((), None)).is_none());
                assert!(from.terminate(&first.key).is_none());
                assert!(from.with_shell(&first.key, |_| ((), Some(Closed::Person))).is_none());
                from.detach(&first.key, Release::Explicit(Reason::Left));
                assert_eq!(to.with_shell(&result.key, |_| ((), None)), Some(()));
                if exiting {
                    assert_eq!(to.with_shell(&result.key, |shell| {
                        let output = shell.output(FRAME, |bytes| {
                            assert_eq!(bytes, b"last output");
                            Ok(true)
                        }).unwrap();
                        assert_eq!(output, (b"last output".len(), None));
                        let exit = shell.output(FRAME, |_| panic!("unexpected output")).unwrap();
                        assert_eq!(exit, (0, Some(17)));
                        ((), Some(Closed::Exit(17)))
                    }), Some(()));
                }
            } else {
                assert_eq!(first.key.revoked(), None);
                assert_eq!(second.key.revoked(), None);
                assert_eq!(from.with_shell(&first.key, |_| ((), None)), Some(()));
                assert_eq!(to.with_shell(&second.key, |_| ((), None)), Some(()));
            }
            assert!(desk.holds_seat());
        }
    }

    #[cfg(desktop_host)]
    #[test]
    fn locked_workspace_requires_this_seat_and_this_sign_in() {
        let (updates, _) = crate::wake::Waker::default().channel();
        let locked = WorkspaceState { user: Some(15), locked: true };
        let native = Arc::new(Mutex::new(locked));
        let access = native.clone();
        let registry = Registry::test_guarded(
            Arc::new(|_, _, _| Ok(fake_pty())), Arc::new(move || *access.lock().unwrap()),
            locked, false, updates,
        );
        let admit = |id: &str| registry.admit_desk(id.into(), "Phone".into(), "credential".into(), String::new(), locked.user, true);
        let first = admit("first");
        assert_eq!(first.workspace_access(), Some(Reason::Locked));
        assert!(!first.unlock(16));
        assert!(first.unlock(15));
        assert!(first.holds_seat());
        assert!(first.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().is_some());
        assert!(registry.local_handle().lease(15).is_none());

        let next = admit("next");
        assert!(!first.holds_seat());
        assert_eq!(next.workspace_access(), Some(Reason::Locked));
        assert!(next.unlock(15));
        let no_user = WorkspaceState { user: None, locked: false };
        *native.lock().unwrap() = no_user;
        registry.workspace_changed(no_user);
        assert_eq!(next.workspace_access(), Some(Reason::NoUserSession));
        assert!(!next.holds_seat());

        let changed = WorkspaceState { user: Some(16), locked: false };
        *native.lock().unwrap() = changed;
        registry.workspace_changed(changed);
        assert!(!next.holds_seat());
        assert!(!next.unlock(16));
    }

    #[cfg(windows)]
    #[test]
    fn pane_output_requires_both_the_reported_and_live_workspace() {
        let (updates, _) = crate::wake::Waker::default().channel();
        let live = Arc::new(Mutex::new(WorkspaceState::READY));
        let access = live.clone();
        let registry = Registry::test_guarded(
            Arc::new(|_, _, _| Ok(fake_pty())), Arc::new(move || *access.lock().unwrap()),
            WorkspaceState::READY, false, updates,
        );
        let lease = registry.local_handle().lease(WorkspaceState::READY.user.unwrap()).unwrap();
        assert!(lease.pane_output_allowed());
        registry.workspace_changed(WorkspaceState::NO_USER);
        assert!(!lease.pane_output_allowed());
        registry.workspace_changed(WorkspaceState::READY);
        assert!(lease.pane_output_allowed());
        *live.lock().unwrap() = WorkspaceState::NO_USER;
        assert!(!lease.pane_output_allowed());
    }

    #[test]
    fn seat_changes_keep_here_attached_and_workspace_changes_revoke_it() {
        for (next, remaining) in [
            (WorkspaceState { user: Some(0), locked: true }, 2),
            (WorkspaceState::NO_USER, 2),
            (WorkspaceState { user: Some(1), locked: false }, 0),
        ] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
            let desk = registry.admit("one".into(), "Phone".into(), "cred".into());
            let local = registry.local_handle();
            let here = local.lease(local.user().unwrap()).unwrap();
            let first = here.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
            let second = desk.attach(Selection::LatestOrNew, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
            assert_ne!(first.key.terminal, second.key.terminal);
            registry.admit("new".into(), "Laptop".into(), "next".into());
            assert!(desk.with_shell(&second.key, |_| ((), None)).is_none());
            assert_eq!(here.with_shell(&first.key, |_| ((), None)), Some(()));
            registry.workspace_changed(next);
            assert!(here.with_shell(&first.key, |_| ((), None)).is_none());
            assert!(first.key.revoked().is_some());
            assert_eq!(registry.status().len(), remaining);
        }
    }

    #[test]
    fn a_displaced_stream_reports_loss_with_the_negotiated_message() {
        for (takeover, expected) in [
            (false, serde_json::json!({"t":"error","why":"io"})),
            (true, serde_json::json!({"t":"detached","reason":"taken"})),
        ] {
            let (updates, _) = Waker::default().channel();
            let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
            let desk = registry.admit("one".into(), "Phone".into(), "cred".into());
            let mut terminal = Terminal::new(desk, || {});
            terminal.negotiate(takeover, true, false);
            terminal.open(24, 80, Selection::New, None);
            let local = registry.local_handle();
            let here = local.lease(local.user().unwrap()).unwrap();
            assert!(here.attach(Selection::Id { id: 1, take: true }, 24, 80, Arc::new(|| {}), false, None).unwrap().is_some());

            terminal.message(true, false, br#"{"t":"close"}"#.to_vec());
            let mut port = FakePort::default();
            while terminal.pump(&mut port).unwrap() {}
            let messages: Vec<serde_json::Value> = port.writes.iter().map(|(binary, bytes)| {
                assert!(!binary);
                serde_json::from_slice(bytes).unwrap()
            }).collect();
            assert_eq!(messages, [serde_json::json!({"t":"opened","id":1}), expected]);
        }
    }

    #[test]
    fn taking_the_seat_detaches_the_shell_and_another_user_closes_all_shells() {
        let (updates, _) = Waker::default().channel();
        // Nobody signed in for a while, as when the console session is disconnected, keeps the
        // shells for the person who comes back; another person ends them.
        for gaps in [&[][..], &[WorkspaceState::NO_USER, WorkspaceState::READY, WorkspaceState::NO_USER]] {
            let next = WorkspaceState { user: Some(2), locked: false };
            let state = Arc::new(Mutex::new(WorkspaceState::READY));
            let processes = [Arc::new(Mutex::new(Process::default())), Arc::new(Mutex::new(Process::default()))];
            let open = Mutex::new(processes.clone().into_iter());
            let native = state.clone();
            let registry = Registry::test_guarded(
                Arc::new(move |_, _, _| Ok(Box::new(FakePty(open.lock().unwrap().next().unwrap(), None)))),
                Arc::new(move || *native.lock().unwrap()), WorkspaceState::READY, false, updates.clone(),
            );
            let lease = registry.admit("one".into(), "Phone".into(), "cred".into());
            for id in [1, 2] {
                assert_eq!(lease.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key.terminal, id);
            }
            assert!(registry.status().iter().any(|terminal| terminal.id == 2 && terminal.attached));
            let new = registry.admit("two".into(), "Laptop".into(), "other".into());
            assert!(!lease.holds_seat());
            let status = registry.status();
            assert_eq!(status.len(), 2);
            assert!(status.iter().all(|terminal| !terminal.attached && terminal.left.is_some() && terminal.name == "Phone"));
            let attachment = new.attach(Selection::LatestOrNew, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
            assert_eq!(attachment.key.terminal, 2);
            state.lock().unwrap().locked = true;
            assert!(new.with_shell(&attachment.key, |_| ((), None)).is_none());
            registry.end("two", Release::Explicit(Reason::Locked));
            assert_eq!(registry.status()[0].name, "Laptop");
            assert!(processes.iter().all(|process| process.lock().unwrap().drops == 0));
            for &gap in gaps {
                *state.lock().unwrap() = gap;
                registry.workspace_changed(gap);
                assert_eq!(registry.status().len(), 2);
            }
            *state.lock().unwrap() = next;
            registry.workspace_changed(next);
            assert!(registry.status().is_empty());
            assert!(processes.iter().all(|process| process.lock().unwrap().drops == 1));
        }
    }

    #[test]
    fn revocation_before_queueing_live_output_or_replay_keeps_the_bytes() {
        use std::sync::atomic::{AtomicBool, Ordering};

        let (updates, _) = Waker::default().channel();
        let process = Arc::new(Mutex::new(Process::default()));
        let revoke = Arc::new(AtomicBool::new(false));
        let locked = Arc::new(AtomicBool::new(false));
        let access = {
            let (revoke, locked) = (revoke.clone(), locked.clone());
            Arc::new(move || {
                let state = WorkspaceState { locked: locked.load(Ordering::Relaxed), ..WorkspaceState::READY };
                if revoke.swap(false, Ordering::Relaxed) {
                    locked.store(true, Ordering::Relaxed);
                }
                state
            })
        };
        let open = process.clone();
        let registry = Registry::test_guarded(Arc::new(move |_, _, _| Ok(Box::new(FakePty(open.clone(), None)))), access, WorkspaceState::READY, false, updates);
        for (id, withhold) in [("live", true), ("replay", true), ("return", false)] {
            locked.store(false, Ordering::Relaxed);
            let mut terminal = Terminal::new(registry.admit(id.into(), "browser".into(), "device".into()), || {});
            let target = if id == "live" { Selection::New } else { Selection::Id { id: 1, take: false } };
            terminal.open(24, 80, target, None);
            if id == "live" {
                process.lock().unwrap().emit(PtyEvent::Bytes(b"kept output".to_vec(), None));
            }
            // The attachment check succeeds, then access is revoked before the frame is queued.
            revoke.store(withhold, Ordering::Relaxed);
            let mut port = FakePort::default();
            assert_eq!(terminal.pump(&mut port).unwrap(), !withhold);
            if withhold {
                assert!(locked.load(Ordering::Relaxed));
                assert_eq!(port.writes.len(), 1); // Opened only.
            } else {
                assert_eq!(port.writes[1..], [(true, b"kept output".to_vec())]);
            }
            assert!(!port.writes[0].0);
            registry.end(id, Release::Explicit(Reason::Locked));
        }
    }

    #[test]
    fn pump_classifies_pty_and_port_failures() {
        #[derive(Clone, Copy, Debug)]
        enum Outcome { Progress, Waiting, PtyFailed, TransportFailed }
        use Outcome::*;

        let broken = io::ErrorKind::BrokenPipe;
        for (buffered, write, event, expected) in [
            (0, Ok(true), PtyEvent::Bytes(b"output".to_vec(), None), Progress),
            (0, Ok(false), PtyEvent::Bytes(b"output".to_vec(), None), Waiting),
            (HIGH, Ok(true), PtyEvent::Bytes(b"output".to_vec(), None), Waiting),
            (0, Err(broken), PtyEvent::Bytes(b"output".to_vec(), None), TransportFailed),
            (0, Ok(true), PtyEvent::Error(broken.into()), PtyFailed),
        ] {
            let (updates, _) = Waker::default().channel();
            let process = Arc::new(Mutex::new(Process::default()));
            let open = process.clone();
            let registry = Registry::new(move |_, _| Ok(Box::new(FakePty(open.clone(), None))), updates);
            let lease = registry.admit("session".into(), "browser".into(), "device".into());
            let mut terminal = Terminal::new(lease, || {});
            terminal.open(24, 80, Selection::New, None);
            let mut port = FakePort::default();
            assert!(!terminal.pump(&mut port).unwrap());
            assert_eq!(port.writes, [(false, br#"{"t":"opened","id":1}"#.to_vec())]);
            port.writes.clear();

            process.lock().unwrap().emit(event);
            port.buffered = buffered;
            port.result = write;
            match (terminal.pump(&mut port), expected) {
                (Ok(true), Progress) => assert_eq!(port.writes, [(true, b"output".to_vec())]),
                (Ok(false), Waiting) => {
                    assert_eq!(port.writes.len(), usize::from(buffered == 0));
                    port = FakePort::default();
                    assert!(terminal.pump(&mut port).unwrap());
                    assert_eq!(port.writes, [(true, b"output".to_vec())]);
                }
                (Err(error @ PumpError::Terminal(_)), PtyFailed)
                | (Err(error @ PumpError::Transport(_)), TransportFailed) => {
                    terminal.pump_failed(error);
                    let status = registry.status();
                    assert_eq!(status.len(), usize::from(matches!(expected, TransportFailed)));
                    assert!(status.iter().all(|terminal| !terminal.attached));
                    port = FakePort::default();
                    assert!(terminal.pump(&mut port).unwrap());
                    assert_eq!(port.writes, [(false, br#"{"t":"error","why":"io"}"#.to_vec())]);
                }
                (actual, expected) => panic!("expected {expected:?}, got {actual:?}"),
            }
        }
    }

    #[test]
    fn terminal_selection_uses_departure_order_and_refuses_an_attached_id() {
        let now = Instant::now();
        let (mut state, _) = opened(now);
        open_fake(&mut state, now + Duration::from_secs(1));
        for (step, leave_first, target, expected) in [
            (2, false, Selection::Id { id: 2, take: false }, None),
            (3, false, Selection::LatestOrNew, Some(1)),
            (5, true, Selection::LatestOrNew, Some(1)),
        ] {
            let at = now + Duration::from_secs(step);
            if leave_first {
                let id = state.held_by(&desk("one")).unwrap();
                state.detach(id, Release::Explicit(Reason::Left), at - Duration::from_secs(1), UNIX_EPOCH, None);
            }
            let attachment = state.attach(&desk("one"), &device("Phone", "cred1"), target, (at, UNIX_EPOCH), Arc::new(|| {}), || panic!("unexpected shell"))
                .unwrap().map(|(key, _, _)| key.terminal);
            assert_eq!(attachment, expected);
            assert_eq!(state.held_by(&desk("one")), expected.or(Some(2)));
        }
    }

    #[test]
    fn shells_exit_close_and_expire_independently_until_stop() {
        for (why, detached) in [
            (Closed::Exit(17), false), (Closed::Exit(17), true), (Closed::Person, false),
            (Closed::Io, true), (Closed::Stop, false), (Closed::Stop, true),
        ] {
            let now = Instant::now();
            let wall = UNIX_EPOCH + Duration::from_secs(123);
            let (mut state, first) = opened(now);
            let (id, process, other) = if detached {
                let old = key(&state, "one");
                state.detach(1, Release::Explicit(Reason::Left), now, wall, None);
                assert!(state.status().contains(&TerminalStatus {
                    id: 1, since: 100, name: "Phone".into(), cred: Some("cred1".into()), attached: false, left: Some(123), here: None,
                }));
                assert!(state.terminate(&old).is_none());
                let (_, other) = open_fake(&mut state, now + Duration::from_secs(1));
                let later = Duration::from_secs(2);
                assert!(state.end_desk("one", Release::Explicit(Reason::Left), now + later, wall + later));
                assert!(!state.end_desk("one", Release::Lost(now), now + later, wall + later));
                (1, first, other)
            } else {
                let (id, process) = open_fake(&mut state, now + Duration::from_secs(1));
                (id, process, first)
            };
            let attached = if detached { None } else { Some(key(&state, "one")) };
            match why {
                Closed::Exit(code) if detached => {
                    process.lock().unwrap().exit(code);
                    state.drain_left(now);
                }
                Closed::Exit(code) => {
                    process.lock().unwrap().exit(code);
                    let mut stream = Stream::new(24, 80, None);
                    let (_, exit) = stream.pump(shell(&mut state, "one"), 0, |_, _| Ok(true)).unwrap();
                    assert_eq!(exit, Some(code));
                    state.close(attached.as_ref().unwrap().terminal, Closed::Exit(code));
                }
                Closed::Person => assert!(state.terminate(attached.as_ref().unwrap()).unwrap().unwrap()),
                Closed::Io => {
                    process.lock().unwrap().emit(PtyEvent::Error(io::ErrorKind::BrokenPipe.into()));
                    state.drain_left(now);
                }
                Closed::Stop => state.stop(),
                Closed::UserChanged => unreachable!(),
            }
            assert!(!state.terminals.contains_key(&id), "{why:?}, detached={detached}");
            assert_eq!(other.lock().unwrap().drops, usize::from(matches!(why, Closed::Stop)));
            assert_eq!(process.lock().unwrap().drops, 1, "{why:?}, detached={detached}");
        }
    }

    #[test]
    fn close_failure_and_prior_exit_keep_the_attachment() {
        for exited in [false, true] {
            let (mut state, process) = opened(Instant::now());
            {
                let mut process = process.lock().unwrap();
                process.exit = exited.then_some(17);
                process.terminate_error = !exited;
            }
            let attached = key(&state, "one");
            let result = state.terminate(&attached).unwrap();
            if exited {
                assert!(!result.unwrap());
            } else {
                assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
            }
            assert!(state.held_by(&desk("one")).is_some());
            assert_eq!(process.lock().unwrap().drops, 0);
            if !exited {
                process.lock().unwrap().terminate_error = false;
                assert!(state.terminate(&attached).unwrap().unwrap());
                assert_eq!(process.lock().unwrap().drops, 1);
            }
        }
    }

    #[test]
    fn a_slow_consumer_bounds_output_and_receives_one_exit_after_the_bytes() {
        let (mut state, process) = opened(Instant::now());
        let mut events = process.lock().unwrap().events.take().unwrap();
        let (attempt, attempts) = mpsc::channel();
        let (queued, done) = mpsc::channel();
        let reader = thread::spawn(move || {
            for sequence in 0..=OUTPUT_FRAMES {
                attempt.send(sequence).unwrap();
                assert!((events.output)(PtyEvent::Bytes(vec![sequence as u8; FRAME], None)));
                queued.send(sequence).unwrap();
            }
            assert!((events.output)(PtyEvent::Exit(17)));
        });
        let timeout = Duration::from_secs(2);
        for sequence in 0..OUTPUT_FRAMES {
            assert_eq!(attempts.recv_timeout(timeout).unwrap(), sequence);
            assert_eq!(done.recv_timeout(timeout).unwrap(), sequence);
        }
        assert_eq!(attempts.recv_timeout(timeout).unwrap(), OUTPUT_FRAMES);
        assert_eq!(done.recv_timeout(Duration::from_millis(30)), Err(mpsc::RecvTimeoutError::Timeout));

        let mut stream = Stream::new(24, 80, None);
        let mut sent = Vec::new();
        let attached = key(&state, "one");
        let deadline = Instant::now() + timeout;
        loop {
            let (progress, exit) = stream.pump(shell(&mut state, "one"), 0, |binary, data| {
                assert!(binary);
                sent.extend_from_slice(data);
                Ok(true)
            }).unwrap();
            if let Some(code) = exit {
                assert_eq!(code, 17);
                state.close(attached.terminal, Closed::Exit(code));
                assert!(state.attached(&attached).is_none());
                break;
            }
            if progress {
                let outstanding = stream.credit.window.outstanding();
                assert!(stream.credit.acknowledge(outstanding));
            } else {
                assert!(Instant::now() < deadline);
                thread::yield_now();
            }
        }
        reader.join().unwrap();
        assert_eq!(sent, (0..=OUTPUT_FRAMES).flat_map(|sequence| vec![sequence as u8; FRAME]).collect::<Vec<_>>());
    }

    #[test]
    fn terminal_replay_gzip_round_trips_and_keeps_live_output_raw() {
        use flate2::read::GzDecoder;
        use std::io::Read;
        use wire::terminal::{ReplayEncoding, Terminal as Msg, REPLAY_HISTORY};

        let line = b"\x1b[32moutput from a retained terminal\x1b[0m\r\n";
        let repeated = line.repeat(200);
        let modes = b"\x1b[?1h\x1b[?2004l".as_slice();
        let retained = repeated.repeat(REPLAY_HISTORY.div_ceil(repeated.len()));
        let retained = &retained[..REPLAY_HISTORY];
        let trimmed = [modes, b"older output", retained].concat();
        let restored = [modes, retained].concat();
        let bounded = [modes, b"older output", &repeated].concat();
        let short = [modes, &repeated[190 * line.len()..]].concat();
        for (gzip, history, decoded, encoding, wrapped, replay_limit) in [
            (true, &trimmed[..], &restored[..], Some(ReplayEncoding::Gzip), true, None),
            (true, &repeated[..], &repeated[..], Some(ReplayEncoding::Gzip), false, None),
            (false, &repeated[..], &repeated[..], None, false, None),
            (true, b"short", b"short", None, false, None),
            (false, b"short", b"short", None, false, Some(10)),
            (true, &bounded[..], &short[..], Some(ReplayEncoding::Gzip), false, Some(10 * line.len())),
            (false, &bounded[..], &short[..], None, false, Some(10 * line.len())),
        ] {
            let (updates, _) = Waker::default().channel();
            let process = Arc::new(Mutex::new(Process::default()));
            let open = process.clone();
            let registry = Registry::new(move |_, _| Ok(Box::new(FakePty(open.clone(), None))), updates);
            let lease = registry.admit("session".into(), "browser".into(), "device".into());
            let id = seed_replay(&lease, history);
            let mut terminal = Terminal::new(lease, || {});
            terminal.negotiate(false, true, gzip);
            terminal.message(true, false, serde_json::to_vec(&Msg::Open {
                rows: 24, cols: 80, id: Some(id), new: None, take: None, holder_rev: None, group: None, replay_limit,
            }).unwrap());
            if wrapped {
                let key = terminal.attachment.as_ref().unwrap();
                terminal.lease.with_shell(key, |shell| {
                    assert!(!shell.replay.bytes.as_slices().1.is_empty());
                    ((), None)
                }).unwrap();
            }
            process.lock().unwrap().emit(PtyEvent::Bytes(b"live output".to_vec(), None));

            let mut port = FakePort::default();
            while terminal.pump(&mut port).unwrap() {}
            let (binary, header) = &port.writes[0];
            assert!(!binary);
            let replay: Vec<_> = port.writes[1..].iter().flat_map(|(binary, bytes)| {
                assert!(*binary);
                bytes.iter().copied()
            }).collect();
            assert_eq!(serde_json::from_slice::<Msg>(header).unwrap(), Msg::Opened {
                id: Some(id), replay: Some(replay.len()), encoding,
                truncated: replay_limit.filter(|&limit| limit < history.len()).map(|_| true),
            });
            if encoding.is_some() {
                assert!(replay.len() < decoded.len());
                let mut inflated = Vec::new();
                GzDecoder::new(&replay[..]).read_to_end(&mut inflated).unwrap();
                assert_eq!(inflated, decoded);
            } else {
                assert_eq!(replay, decoded);
            }
            assert!(process.lock().unwrap().redraw.is_empty());
            terminal.message(true, false, serde_json::to_vec(&Msg::Ack { bytes: replay.len() }).unwrap());
            port.writes.clear();
            assert!(terminal.pump(&mut port).unwrap());
            assert_eq!(port.writes, [(true, b"live output".to_vec())]);
            assert_eq!(process.lock().unwrap().redraw, [(24, 80)]);
        }
    }

    #[test]
    fn a_new_attachment_has_fresh_credit_and_replays_before_live_io() {
        let now = Instant::now();
        let (mut state, process) = opened(now);
        let first = &mut Stream::new(24, 80, None);
        assert!(first.credit.window.take(OUTPUT_WINDOW, OUTPUT_WINDOW));
        assert!(first.input.receive(b"old input".to_vec()));
        let old = key(&state, "one");
        let (_, other) = open_fake(&mut state, now);
        assert!(state.end_desk("one", Release::Explicit(Reason::Taken), now, UNIX_EPOCH));
        assert!(state.held_by(&desk("one")).is_none());
        let detached = b'x';
        let live = b'y';
        let mode = b"\x1b[?2004h";
        process.lock().unwrap().emit(PtyEvent::Bytes(mode.to_vec(), None));
        assert!(state.drain_left(now).0);
        for _ in 0..2 * wire::terminal::REPLAY_HISTORY / FRAME {
            process.lock().unwrap().emit(PtyEvent::Bytes(vec![detached; FRAME], None));
            assert!(state.drain_left(now).0);
        }
        process.lock().unwrap().redraw_error = true;

        state.seat = Some("two".into());
        assert!(state.attach(&desk("two"), &device("Laptop", "cred2"), Selection::Id { id: 99, take: false }, (now, UNIX_EPOCH), Arc::new(|| {}), || panic!("unexpected shell"))
            .unwrap().is_none());
        let (key, shell, returned) = state.attach(&desk("two"), &device("Laptop", "cred2"), Selection::Id { id: 1, take: false }, (now, UNIX_EPOCH), Arc::new(|| {}), || panic!("unexpected shell"))
            .unwrap().unwrap();
        assert_eq!(key.terminal, 1);
        assert!(returned);
        let mut stream = Stream::new(25, 90, Some(Replay::new(&shell.replay, false, None)));
        let mut sent = Vec::new();
        let mut pump = |stream: &mut Stream, shell: &mut Shell| {
            stream.pump(shell, 0, |binary, bytes| {
                if binary { sent.extend_from_slice(bytes); }
                Ok(true)
            }).unwrap()
        };
        process.lock().unwrap().emit(PtyEvent::Bytes(vec![live], None));
        assert!(stream.input.receive(b"new input".to_vec()));
        while pump(&mut stream, shell).0 {}
        assert_eq!(stream.credit.window.outstanding(), OUTPUT_WINDOW);
        assert!(process.lock().unwrap().redraw.is_empty());
        assert!(process.lock().unwrap().input.is_empty());

        while stream.replay.is_some() {
            let outstanding = stream.credit.window.outstanding();
            assert!(stream.credit.acknowledge(outstanding));
            while pump(&mut stream, shell).0 {}
        }
        assert!(sent.starts_with(mode));
        assert_eq!(sent.len(), mode.len() + shell.replay.bytes.len() + 1);
        assert_eq!(sent.last(), Some(&live));
        assert_eq!(process.lock().unwrap().redraw, [(25, 90)]);
        assert_eq!(process.lock().unwrap().input, b"new input");
        assert!(state.terminals[&1].left().is_none());
        assert!(state.terminals[&2].left().is_some());
        assert_eq!(other.lock().unwrap().drops, 0);
        assert!(state.terminate(&old).is_none());
    }
}
