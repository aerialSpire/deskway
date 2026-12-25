//! Owns the computer's terminal PTYs and their browser and local attachments.

use std::borrow::Cow;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};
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
use crate::platform::shells::{BindPtys, BrowserPtys, OpenedPty, PtyRequest, ShellSnapshot};
use crate::settings::Settings;
use wire::control::Control;
use crate::platform::pty::{PtyEvent, PtyEvents, OUTPUT_FRAMES};
use crate::platform::WorkspaceState;
use crate::workspace::BrowserState;
use crate::session::SessionUpdate;
use super::{osc::{OutputScanner, ScannedOutput}, replay::{History, Presentation}, Notify, Replay};
use super::groups::{Assignment, Change, GroupSettings, Workspace};
use super::status_rules::{RuleEvent, Rules, StatusTracker};
use crate::terminal_send::{PendingOffers, Token};

#[path = "sampler.rs"]
mod sampler;
use sampler::{Sample as SampleResult, Target as SampleTarget};

#[cfg(test)]
pub(in crate::session) use tests::{fake_pty, fake_pty_with_shell, seed_replay};

const RETURN_GRACE: Duration = Duration::from_secs(60);
const PRESENTATION_INTERVAL: Duration = Duration::from_millis(250);
/// How long fewer terminals must last before they are kept for reopening: shells that end as the
/// computer shuts down or the person signs out never replace the list (reopen.rs).
const SHRINK_DELAY: Duration = Duration::from_secs(30);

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
        }), #[cfg(windows)] None, None, access, initial, view_only, updates)
    }

    /// A program in the terminal reports its state, as OSC 7501 output would.
    #[cfg(test)]
    pub(crate) fn report_program(&self, terminal: u64, report: &str) {
        self.shared.state.lock().unwrap().terminals.get_mut(&terminal).unwrap().shell.status.report(report);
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
        ptys: BindPtys, #[cfg(windows)] recover: Option<super::runtime::Recover>, settings: Option<Arc<Settings>>, access: Arc<BrowserState>,
        initial: WorkspaceState, view_only: bool, updates: Wake<SessionUpdate>,
    ) -> Self {
        let (wake, ready) = mpsc::sync_channel(1);
        let (sample_wake, sample_ready) = mpsc::sync_channel(1);
        let groups = settings.as_ref().and_then(|settings| settings.load()
            .inspect_err(|error| eprintln!("read terminal group settings: {error:#}"))
            .ok().map(|config| config.terminal_groups)).unwrap_or_default();
        let rules = Arc::new(super::status_loader::load(settings.as_ref().map(|settings| settings.directory())));
        let state = Mutex::new(State {
            workspace: Some(initial), owner: initial.user, groups,
            epoch: wire::crypto::hex(&wire::crypto::random::<16>()),
            ..State::default()
        });
        let shared = Arc::new(Shared {
            #[cfg(windows)] edits: Mutex::new(()),
            reopen: AtomicBool::new(settings.as_ref().is_some_and(|settings| settings.reopen_terminals())),
            ptys, #[cfg(windows)] recover, settings, access, view_only, updates, state, wake, sample_wake, rules,
        });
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
        self.admit_user(id, name, cred, WorkspaceState::READY.user.unwrap())
    }

    #[cfg(test)]
    pub fn admit_user(&self, id: String, name: String, cred: String, user: u64) -> Lease {
        self.admit_browser(BrowserAdmission { id, name, cred, user: Some(user) })
    }

    pub fn admit_browser(&self, admission: BrowserAdmission) -> Lease {
        let BrowserAdmission { id, name, cred, user } = admission;
        let mut state = self.shared.state.lock().unwrap();
        let cred = Some(cred).filter(|cred| !cred.is_empty());
        let unlock = cred.clone().map_or_else(|| UnlockKey::Session(id.clone()), UnlockKey::Login);
        let identity = Attacher::Device { name, cred };
        let user = Arc::new(user.map_or_else(Default::default, OnceLock::from));
        state.browsers.insert(id.clone(), Admitted { lost_at: None, user: user.clone(), unlock });
        Lease { shared: self.shared.clone(), holder: Holder::Browser(id), identity, user }
    }

    pub fn path_changed(&self, id: &str, lost_at: Option<Instant>) {
        let mut state = self.shared.state.lock().unwrap();
        if let Some(browser) = state.browsers.get_mut(id) {
            browser.lost_at = lost_at;
        }
    }

    pub fn contains(&self, id: &str) -> bool {
        self.shared.state.lock().unwrap().browsers.contains_key(id)
    }

    pub fn browser_user(&self, id: &str) -> Option<u64> {
        self.shared.state.lock().unwrap().browsers.get(id)?.user.get().copied()
    }

    pub fn workspace_changed(&self, next: WorkspaceState, locked_access: bool) {
        let mut state = self.shared.state.lock().unwrap();
        if state.workspace != Some(next) || state.locked_access != locked_access {
            state.workspace = Some(next);
            state.workspace_revision += 1;
            state.locked_access = locked_access;
            state.unlocked.clear();
            #[cfg(desktop_host)]
            for kept in state.terminals.values_mut() {
                let remote = matches!(&kept.place, Place::Attached { holder: Holder::Browser(_), .. });
                kept.shell.pty.set_workspace_unlock(remote && locked_access);
            }
        }
        if let Some(user) = next.user {
            for browser in state.browsers.values() { let _ = browser.user.set(user); }
        }
        let owner = state.owner;
        if next.user.is_some() { state.owner = next.user; }
        let reason = if owner.is_some() && next.user.is_some() && owner != next.user {
            state.close_all(Closed::UserChanged);
            None
        } else {
            next.refusal(self.shared.view_only)
        };
        if let Some(reason) = reason {
            let refused: Vec<_> = state.terminals.iter().filter_map(|(&id, kept)| {
                let Place::Attached { holder, .. } = &kept.place else { return None };
                let unlocked = match holder {
                    Holder::Browser(session) => state.browsers.get(session).is_some_and(|browser| state.locked_access || state.unlocked.contains(&browser.unlock)),
                    #[cfg(any(desktop_host, test))]
                    Holder::Pane(_) => false,
                    // Access while locked is for browsers: it never extends to AI clients.
                    Holder::Ai(_) => false,
                };
                (reason != Reason::Locked || !unlocked).then_some(id)
            }).collect();
            for id in refused {
                state.detach(id, Release::Explicit(reason), Instant::now(), SystemTime::now(), Some(reason));
            }
        }
        self.shared.changed();
    }

    pub fn end(&self, id: &str, why: Release) {
        self.shared.end_session(id, why);
    }

    // Removed admissions can no longer complete a password check.
    pub fn retain_unlocks(&self, trusted: impl Fn(&str) -> bool) {
        self.shared.state.lock().unwrap().unlocked.retain(|key| {
            match key { UnlockKey::Login(login) => trusted(login), UnlockKey::Session(_) => true }
        });
    }

    #[cfg(any(desktop_host, test))]
    pub fn local_handle(&self) -> LocalTerminals {
        LocalTerminals(self.shared.clone())
    }

    pub fn ai_handle(&self) -> AiTerminals {
        AiTerminals(self.shared.clone())
    }

    pub fn status(&self) -> Vec<TerminalStatus> {
        self.shared.state.lock().unwrap().status()
    }

    /// The terminals that need someone, by ID (`TerminalStatus::attention`).
    pub fn attention(&self) -> Vec<(u64, wire::types::Attention)> {
        self.shared.state.lock().unwrap().attention()
    }

    /// The panel's Reopen terminals after a restart switch: on keeps the terminals' folders from
    /// now on, off forgets them.
    pub fn set_reopen(&self, on: bool) {
        self.shared.reopen.store(on, Ordering::Relaxed);
        let mut state = self.shared.state.lock().unwrap();
        state.remembered = None;
        if on {
            self.shared.remember(&mut state, Instant::now());
        } else if let Some(settings) = &self.shared.settings {
            super::reopen::forget(settings.directory());
        }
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

/// Metadata of reopened terminals, saved once the state is released (Windows only).
#[cfg(windows)]
type ReopenWrites = Vec<super::runtime::Save>;
#[cfg(not(windows))]
type ReopenWrites = ();

struct Shared {
    // Keep metadata writes ordered without blocking output or workspace changes on IPC.
    #[cfg(windows)]
    edits: Mutex<()>,
    #[cfg(windows)]
    recover: Option<super::runtime::Recover>,
    ptys: BindPtys,
    settings: Option<Arc<Settings>>,
    access: Arc<BrowserState>,
    view_only: bool,
    updates: Wake<SessionUpdate>,
    state: Mutex<State>,
    wake: SyncSender<()>,
    sample_wake: SyncSender<()>,
    rules: Arc<Rules>,
    /// Reopen terminals after a restart (reopen.rs): the panel's switch, as last applied.
    reopen: AtomicBool,
}

impl Shared {
    fn sampling_stopped(&self) -> bool {
        self.state.lock().unwrap().stopping
    }

    fn sample_targets(&self, now: Instant) -> Option<(u64, Vec<SampleTarget>)> {
        let state = self.state.lock().unwrap();
        if state.stopping { return None; }
        let targets = state.terminals.iter().filter_map(|(&id, kept)| {
            let programs = kept.shell.samples_programs(now).then(|| kept.shell.pty.program_source()).flatten();
            // A quiet shell can change directory without producing output.
            let directory = kept.shell.pty.directory_use();
            if programs.is_none() && directory.is_none() { return None; }
            Some(SampleTarget { terminal: TerminalSample::new(id, kept), programs, directory })
        }).collect();
        Some((state.workspace_revision, targets))
    }

    fn apply_samples(&self, revision: u64, results: Vec<SampleResult>) {
        let mut state = self.state.lock().unwrap();
        if state.workspace_revision != revision || state.stopping { return; }
        let mut changed = false;
        let mut moved = false;
        let State { terminals, groups, last_join, .. } = &mut *state;
        for result in results {
            let Some(kept) = result.terminal.current(terminals) else { continue };
            if let Some(cwd) = result.cwd {
                moved |= kept.sync_workspace(cwd, groups, last_join);
            }
            if let Some(programs) = result.programs {
                changed |= kept.shell.status.update_programs(&programs, &kept.shell.presentation);
            }
        }
        if moved {
            self.refresh_group_order(&mut state);
            self.publish_presentation(&mut state, Instant::now());
        } else if changed {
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
        #[cfg(windows)]
        if self.recover.is_some() && state.restored.is_none() { return; }
        let mut groups = state.groups.clone();
        self.save_groups(&state.groups, &mut groups, &state.group_members(&state.groups, None));
        state.groups = groups;
    }

    fn sync_workspaces(&self, state: &mut State) -> bool {
        let mut moved = false;
        for kept in state.terminals.values_mut() {
            if let Some(directory) = kept.shell.reported_directory.take() {
                moved |= kept.sync_workspace(directory.into(), &state.groups, &mut state.last_join);
            }
        }
        if moved { self.refresh_group_order(state); }
        moved
    }

    fn publish_presentation(&self, state: &mut State, now: Instant) {
        self.remember(state, now);
        state.presentation_at = Some(now);
        state.presentation_pending = false;
        let _ = self.updates.send(SessionUpdate::TerminalPresentation);
    }

    fn changed(&self) {
        let _ = self.updates.send(SessionUpdate::TerminalChanged);
        self.notify();
    }

    fn end_session(&self, id: &str, why: Release) {
        let mut state = self.state.lock().unwrap();
        if state.end_session(id, why, Instant::now(), SystemTime::now()) {
            self.changed();
        }
    }

    fn notify(&self) {
        let _ = self.wake.try_send(());
        let _ = self.sample_wake.try_send(());
    }

    #[cfg(windows)]
    fn recover(&self, state: &mut State, user: u64, unlocked: bool) -> io::Result<()> {
        let Some(recover) = &self.recover else { return Ok(()) };
        if state.restored == Some(user) { return Ok(()); }
        let snapshot = recover(user, unlocked)?;
        let now = Instant::now();
        let wall = unix_seconds(SystemTime::now());
        let mut terminals = BTreeMap::new();
        for (record, token, opened) in snapshot.shells {
            let mut shell = Shell::new(opened, self.wake.clone(), self.rules.clone(), token)?;
            shell.read = record.read;
            state.last_join = state.last_join.max(record.joined);
            let kept = Kept {
                number: record.number, since: record.since, shell, joined: record.joined,
                assignment: record.assignment, custom_name: record.name,
                last: record.device.map_or(Attacher::Here, |name| Attacher::Device { name, cred: None }),
                holder_rev: record.holder_rev,
                pane: None, send_unavailable: false,
                place: Place::Left(Left { at: now, wall, reserved_until: None, reserved_session: None, replay_owner: None }),
            };
            if record.id == 0 || record.id > snapshot.last_id || terminals.insert(record.id, kept).is_some() {
                return Err(io::ErrorKind::InvalidData.into());
            }
        }
        state.epoch = snapshot.epoch;
        state.last_id = snapshot.last_id;
        state.terminals = terminals;
        state.holder_version += 1;
        self.changed();
        state.restored = Some(user);
        self.refresh_group_order(state);
        Ok(())
    }

    /// Keeps the terminals' folders for reopening after a restart, once this run has looked for
    /// ones to reopen (so a restart with no terminals yet does not forget them) and while the
    /// person's workspace is ready. Fewer terminals are kept only after SHRINK_DELAY.
    fn remember(&self, state: &mut State, now: Instant) {
        if !state.reopen_checked || !self.reopen.load(Ordering::Relaxed) { return; }
        let ready = state.workspace.is_some_and(|workspace| workspace.refusal(self.view_only).is_none());
        let (true, Some(settings), Some(user)) = (ready, &self.settings, state.owner.map(super::reopen::person)) else { return };
        let mut kept: Vec<_> = state.terminals.values().collect();
        kept.sort_by_key(|kept| kept.number);
        let terminals: Vec<_> = kept.into_iter().map(|kept| super::reopen::Entry {
            dir: kept.shell.workspace.root.clone(),
            shell: kept.shell.pty.shell_choice().map(|shell| shell.id.clone()),
            assignment: kept.assignment.clone(),
            name: kept.custom_name.clone(),
        }).collect();
        if state.remembered.as_ref() == Some(&terminals) { state.shrinking = None; return; }
        if state.remembered.as_ref().is_some_and(|kept| terminals.len() < kept.len()) {
            let since = *state.shrinking.get_or_insert(now);
            if now < since + SHRINK_DELAY { return; }
        }
        state.shrinking = None;
        match super::reopen::save(settings.directory(), &super::reopen::Snapshot { user, terminals: terminals.clone() }) {
            Ok(()) => state.remembered = Some(terminals),
            Err(error) => eprintln!("save terminals to reopen: {error:#}"),
        }
    }

    /// The first time this run the person's workspace is ready (and, on Windows, the user
    /// runtime's live shells are recovered), opens the remembered terminals if none is running.
    fn reopen_once(&self, state: &mut State) -> ReopenWrites {
        #[cfg_attr(not(windows), allow(unused_mut))]
        let mut writes = ReopenWrites::default();
        let Some(user) = state.workspace.filter(|workspace| workspace.refusal(self.view_only).is_none()).and_then(|workspace| workspace.user) else { return writes };
        #[cfg(windows)]
        if self.recover.is_some() && state.restored != Some(user) { return writes; }
        if state.reopen_checked { return writes; }
        state.reopen_checked = true;
        let snapshot = self.settings.as_ref().filter(|_| self.reopen.load(Ordering::Relaxed) && state.terminals.is_empty())
            .and_then(|settings| super::reopen::load(settings.directory())).filter(|snapshot| snapshot.user == super::reopen::person(user));
        let Some(snapshot) = snapshot else { return writes };
        let Some(ptys) = (self.ptys)(user, false) else { return writes };
        let separator = super::reopen::separator();
        let (now, wall) = (Instant::now(), SystemTime::now());
        for entry in snapshot.terminals {
            let token = wire::crypto::random();
            let request = |start: Option<&Path>| PtyRequest {
                preferred: entry.shell.clone(), start: start.map(|dir| dir.as_os_str().to_owned()), rows: 24, cols: 80, unlocked: false, token,
            };
            // A folder that is gone starts the shell where new terminals start.
            let shell = (ptys.open)(request(Some(&entry.dir))).or_else(|_| (ptys.open)(request(None)))
                .and_then(|opened| Shell::new(opened, self.wake.clone(), self.rules.clone(), token));
            let id = shell.and_then(|mut shell| {
                shell.replay.append(separator.as_bytes());
                state.insert(shell, entry.assignment, &Attacher::Here, now, wall)
            });
            match id {
                Ok(id) => {
                    let kept = state.terminals.get_mut(&id).unwrap();
                    kept.custom_name = entry.name;
                    #[cfg(windows)]
                    writes.push(kept.metadata(id));
                }
                Err(error) => eprintln!("reopen a terminal: {error}"),
            }
        }
        self.refresh_group_order(state);
        self.changed();
        writes
    }

    // Detached output drains independently of signaling. An attached terminal's session
    // applies browser credit before consuming output.
    fn drain(&self, ready: Receiver<()>) {
        let mut cohort = (0, 0);
        loop {
            let (more, deadline, reopened) = {
                let mut state = self.state.lock().unwrap();
                if state.stopping {
                    #[cfg(not(windows))]
                    self.refresh_group_order(&mut state);
                    break;
                }
                #[cfg(windows)]
                let retry = state.workspace.and_then(|s| s.user).is_some_and(|user| {
                    let unlocked = state.locked_access || state.browsers.values().any(|b| {
                        b.user.get() == Some(&user) && state.unlocked.contains(&b.unlock)
                    });
                    if !unlocked && state.workspace.is_some_and(|s| s.locked) { return false; }
                    self.recover(&mut state, user, unlocked).is_err()
                });
                #[cfg(not(windows))]
                let retry = false;
                let count = state.terminals.len();
                let now = Instant::now();
                let (more, deadline, changed) = state.drain_left(now);
                let moved = more && self.sync_workspaces(&mut state);
                let mut writing = false;
                for kept in state.terminals.values_mut() {
                    if matches!(kept.place, Place::Attached { .. }) {
                        writing |= kept.shell.write_replies().unwrap_or(false);
                    }
                }
                let live = (state.last_id, state.terminals.len());
                let shrink_due = state.shrinking.is_some_and(|at| now >= at + SHRINK_DELAY);
                if live != cohort || shrink_due {
                    if live != cohort { self.refresh_group_order(&mut state); }
                    self.remember(&mut state, now);
                    cohort = live;
                }
                let reopened = self.reopen_once(&mut state);
                state.presentation_pending |= more;
                let presentation = state.presentation_pending.then(|| {
                    if moved { now } else { state.presentation_at.map_or(now, |last| last + PRESENTATION_INTERVAL) }
                });
                let presentation_deadline = match presentation {
                    Some(at) if at <= now => {
                        self.publish_presentation(&mut state, now);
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
                (more || writing, deadline.into_iter().chain(presentation_deadline).chain(retry.then(|| now + Duration::from_secs(1)))
                    .chain(state.shrinking.map(|at| at + SHRINK_DELAY)).min(), reopened)
            };
            // Metadata goes to the user runtime over IPC: never while holding the state.
            #[cfg(windows)]
            for write in reopened {
                if let Err(error) = write(false) { eprintln!("save reopened terminal metadata: {error}"); }
            }
            #[cfg(not(windows))]
            let () = reopened;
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
    #[cfg(windows)]
    pub(crate) fn runtime_disconnected(&self) {
        let mut state = self.0.state.lock().unwrap();
        state.restored = None;
        state.close_all(Closed::Io);
        self.0.changed();
    }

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
            shared: self.0.clone(), holder: Holder::Pane(state.last_pane), identity: Attacher::Here, user: Arc::new(OnceLock::from(user)),
        })
    }

    pub fn status(&self, user: u64) -> Result<(String, Vec<crate::signal::PanelTerminal>, Vec<TerminalGroup>), Reason> {
        let state = self.0.state.lock().unwrap();
        if let Some(reason) = self.0.refusal(&state, user) { return Err(reason); }
        #[cfg(windows)]
        if self.0.recover.is_some() && state.restored != Some(user) { return Err(Reason::Failed); }
        let rows = state.ordered_terminals().map(|(id, kept)| {
            crate::signal::PanelTerminal { row: kept.present(kept.status(id, state.present()), None, &state.groups), holder_rev: kept.holder_rev }
        }).collect();
        Ok((state.epoch.clone(), rows, state.group_definitions(true)))
    }
}

/// The terminals as AI clients reach them (`tools/terminal.rs`). An AI session takes a terminal
/// as a person's device does: the same holder rules, and whoever had it sees it taken.
#[derive(Clone)]
pub struct AiTerminals(Arc<Shared>);

/// The size an AI client's terminal is set to when it takes one, and its screen is read at.
pub const AI_SIZE: (u16, u16) = (30, 120);

impl AiTerminals {
    /// One AI session, as the workspace user signed in now. It is named to people as its client.
    pub fn lease(&self, session: &str, name: &str) -> Result<Lease, Reason> {
        let state = self.0.state.lock().unwrap();
        let user = state.workspace.and_then(|workspace| workspace.user).ok_or(Reason::NoUserSession)?;
        if let Some(reason) = self.0.refusal(&state, user) { return Err(reason); }
        Ok(Lease {
            shared: self.0.clone(), holder: Holder::Ai(session.into()),
            identity: Attacher::Device { name: name.into(), cred: None }, user: Arc::new(OnceLock::from(user)),
        })
    }
}

/// A terminal as an AI client lists it.
pub struct AiTerminal {
    pub id: u64,
    pub row: TerminalPresentation,
    /// This AI session holds it.
    pub yours: bool,
}

/// Whether an AI client may take the terminal from whoever has it, to type into it or to close it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Take { No, Yes, Force }

#[derive(Debug)]
pub enum AiError {
    Refused(Reason),
    /// No such terminal in this run of the registry.
    Gone,
    /// Someone else has it (named): taking it needs `take`.
    Held(String),
    /// Its holder typed in the last seconds (named): taking it needs `force`.
    Typing(String),
    Io(io::Error),
    /// A new terminal's shell did not start.
    Start(io::Error),
    /// The terminal took only this many bytes before the deadline.
    Timeout(usize),
}

#[derive(PartialEq)]
pub(in crate::session) struct PresentationList {
    /// This run of the registry: terminal IDs start over with the next one.
    pub epoch: String,
    pub terminals: Vec<TerminalPresentation>,
    pub groups: Vec<TerminalGroup>,
    pub holder_version: u64,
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
    Browser(String),
    #[cfg(any(desktop_host, test))]
    Pane(u64),
    /// An AI session (`tools/terminal.rs`): it takes terminals as a person's device does.
    Ai(String),
}

impl Holder {
    fn pane(&self) -> Option<u64> {
        match self {
            Self::Browser(_) | Self::Ai(_) => None,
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
    user: Arc<OnceLock<u64>>,
}

impl Lease {
    pub(in crate::session) fn user(&self) -> Option<u64> {
        self.user.get().copied()
    }

    pub(in crate::session) fn unlocked(&self) -> bool {
        self.unlocked_in(&self.shared.state.lock().unwrap())
    }

    fn browser<'a>(&self, state: &'a State) -> Option<&'a Admitted> {
        match &self.holder {
            Holder::Browser(id) => state.browsers.get(id).filter(|browser| Arc::ptr_eq(&browser.user, &self.user)),
            #[cfg(any(desktop_host, test))]
            Holder::Pane(_) => None,
            Holder::Ai(_) => None,
        }
    }

    fn unlocked_in(&self, state: &State) -> bool {
        self.browser(state).is_some_and(|browser| state.locked_access || state.unlocked.contains(&browser.unlock))
    }

    pub(in crate::session) fn workspace_access(&self) -> Option<Reason> {
        let state = self.shared.state.lock().unwrap();
        let reported = state.workspace.unwrap_or(WorkspaceState { user: None, locked: false });
        reported.refusal_with_unlock(self.shared.view_only, self.unlocked_in(&state))
            .or_else(|| (reported.user != self.user()).then_some(Reason::NoUserSession))
    }

    #[cfg(desktop_host)]
    pub(crate) fn unlock_check(&self) -> Option<UnlockCheck> {
        let state = self.shared.state.lock().unwrap();
        self.locked_user(&state).map(|(user, _)| UnlockCheck { user, revision: state.workspace_revision })
    }

    #[cfg(desktop_host)]
    fn locked_user<'a>(&self, state: &'a State) -> Option<(u64, &'a UnlockKey)> {
        let user = self.user()?;
        let key = &self.browser(state)?.unlock;
        let workspace = WorkspaceState { user: Some(user), locked: true };
        (!state.stopping && state.workspace == Some(workspace) && !self.shared.view_only
            && !state.locked_access && !state.unlocked.contains(key) && (self.shared.access)() == workspace).then_some((user, key))
    }

    #[cfg(desktop_host)]
    pub(crate) fn checking_unlock(&self, check: UnlockCheck) -> bool {
        let state = self.shared.state.lock().unwrap();
        state.workspace_revision == check.revision && self.locked_user(&state).is_some_and(|(user, _)| user == check.user)
    }

    #[cfg(desktop_host)]
    pub(crate) fn grant_unlock(&self, check: UnlockCheck) -> bool {
        let mut state = self.shared.state.lock().unwrap();
        if state.workspace_revision != check.revision { return false; }
        let Some((_, key)) = self.locked_user(&state).filter(|(user, _)| *user == check.user) else { return false; };
        let key = key.clone();
        state.unlocked.insert(key);
        #[cfg(windows)]
        self.shared.notify();
        let _ = self.shared.updates.send(SessionUpdate::WorkspaceUnlocked);
        true
    }

    pub(in crate::session) fn registered(&self) -> bool {
        self.browser(&self.shared.state.lock().unwrap()).is_some()
    }

    pub(in crate::session) fn id(&self) -> &str {
        match &self.holder {
            Holder::Browser(id) | Holder::Ai(id) => id,
            #[cfg(any(desktop_host, test))]
            Holder::Pane(_) => unreachable!("files require a browser session"),
        }
    }

    #[cfg(desktop_host)]
    pub(in crate::session) fn credential(&self) -> Option<String> { self.identity.cred() }

    pub(in crate::session) fn name(&self) -> Cow<'_, str> {
        self.identity.name()
    }

    pub(in crate::session) fn is_admitted(&self) -> bool {
        self.while_admitted(|| ()).is_some()
    }

    pub(in crate::session) fn while_admitted<T>(&self, run: impl FnOnce() -> T) -> Option<T> {
        let state = self.shared.state.lock().unwrap();
        self.admitted(&state).then(run)
    }

    // Only desktop hosts have holders other than browser sessions.
    #[cfg_attr(not(desktop_host), allow(irrefutable_let_patterns))]
    fn refusal(&self, state: &State) -> Option<Reason> {
        if let Holder::Browser(_) = &self.holder {
            if self.browser(state).is_none() { return Some(Reason::Taken); }
        }
        let reported = state.workspace.unwrap_or(WorkspaceState { user: None, locked: false });
        let unlocked = self.unlocked_in(state);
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
        kept.pane = Some(PaneBinding { id, notify, focused: false });
        true
    }

    /// The local pane bound to the terminal gained or lost the person's focus.
    #[cfg(any(desktop_host, test))]
    pub(super) fn pane_focus(&self, terminal: u64, focused: bool) {
        let mut state = self.shared.state.lock().unwrap();
        let Some(id) = self.holder.pane() else { return };
        let Some(pane) = state.terminals.get_mut(&terminal).and_then(|kept| kept.pane.as_mut()) else { return };
        if pane.id == id && pane.focused != focused {
            pane.focused = focused;
            let _ = self.shared.updates.send(SessionUpdate::TerminalPresentation);
        }
    }

    #[cfg(desktop_host)]
    pub(super) fn pane_ready(&self, terminal: u64) -> Option<bool> {
        let state = self.shared.state.lock().unwrap();
        let kept = state.terminals.get(&terminal)?;
        Some(self.admitted(&state) && kept.available().is_some())
    }

    #[cfg(windows)]
    fn persist(&self, state: std::sync::MutexGuard<'_, State>, writes: impl IntoIterator<Item = super::runtime::Save>) -> bool {
        let unlocked = self.unlocked_in(&state);
        drop(state);
        writes.into_iter().all(|write| write(unlocked)
            .inspect_err(|error| eprintln!("save terminal metadata: {error}")).is_ok())
    }

    pub(in crate::session) fn rename(&self, terminal: u64, name: &str) {
        #[cfg(windows)]
        let _edit = self.shared.edits.lock().unwrap();
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return; }
        let Some(kept) = state.terminals.get_mut(&terminal) else { return };
        if self.holder.pane().is_some_and(|id| kept.pane.as_ref().is_none_or(|pane| pane.id != id)) { return; }
        let name = terminal_name(name);
        if kept.custom_name != name {
            kept.custom_name = name;
            let _ = self.shared.updates.send(SessionUpdate::TerminalPresentation);
            #[cfg(windows)]
            {
                let write = kept.metadata(terminal);
                self.persist(state, [write]);
            }
        }
    }

    pub(in crate::session) fn seen(&self, terminal: u64) {
        #[cfg(windows)]
        let _edit = self.shared.edits.lock().unwrap();
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return; }
        let Some(kept) = state.terminals.get_mut(&terminal) else { return };
        if matches!(&kept.place, Place::Attached { holder, .. } if *holder == self.holder)
            && (kept.shell.clear_alerts() | kept.shell.status.acknowledge()) {
            #[cfg(windows)]
            {
                kept.shell.read.seen = kept.shell.received;
                let write = kept.metadata(terminal);
                self.persist(state, [write]);
            }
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

    pub(in crate::session) fn presentation(&self, unchanged_holder: Option<u64>) -> Option<PresentationList> {
        let state = self.shared.state.lock().unwrap();
        #[cfg(windows)]
        if self.shared.recover.is_some() && state.restored != self.user() { return None; }
        if unchanged_holder == Some(state.holder_version) { return None; }
        if !self.admitted(&state) { return None; }
        let now = Instant::now();
        let terminals = state.ordered_terminals().map(|(id, kept)| {
            kept.present(kept.status(id, state.present()), Some(kept.closable_by(self.id(), now)), &state.groups)
        }).collect();
        Some(PresentationList { epoch: state.epoch.clone(), terminals, groups: state.group_definitions(false),
            holder_version: state.holder_version })
    }

    pub(in crate::session) fn terminal_cwd(&self, id: u64) -> Option<PathBuf> {
        let state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return None; }
        Some(state.terminals.get(&id)?.shell.workspace.root.clone())
    }

    /// The Windows pipe checks the host's reported workspace as well as its live state before forwarding output.
    #[cfg(windows)]
    pub(crate) fn pane_output_allowed(&self) -> bool {
        self.user().is_some_and(|user| self.shared.refusal(&self.shared.state.lock().unwrap(), user).is_none())
    }

    pub(in crate::session) fn edit_group(&self, op: TerminalGroupOp) -> bool {
        let revision = {
            let state = self.shared.state.lock().unwrap();
            if !self.admitted(&state) { return false; }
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
        #[cfg(windows)]
        let _edit = self.shared.edits.lock().unwrap();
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
                    groups.assign_terminal(id, terminal, &kept.assignment, &kept.shell.workspace))
            }
            TerminalGroupOp::Assign { id, member: GroupMember::Workspace { workspace } } => {
                state.group_workspace(&workspace).and_then(|workspace| groups.assign_workspace(id, workspace))
            }
            TerminalGroupOp::Unassign { terminal } => state.terminals.get(&terminal)
                .map(|kept| groups.unassign(terminal, &kept.shell.workspace)),
            _ => None,
        };
        let Some(change) = change else { return false };
        let members = state.group_members(&groups, Some(&change));
        groups.append_moved(&state.ordered_group_members(), &members);
        if let Change::Terminal(id, _) = &change {
            let target = &members[id];
            let ordered = groups.ordered(members.iter().filter_map(|(&id, group)| {
                (group == target).then(|| (id, state.terminals[&id].joined, group.as_str()))
            }));
            if !groups.position(target.clone(), *id, before, ordered) { return false; }
        }
        if !self.shared.save_groups(&state.groups, &mut groups, &members) { return false; }
        state.groups = groups;
        #[cfg(windows)]
        let mut writes = Vec::new();
        match change {
            Change::Saved => {}
            Change::Delete(id) => {
                for (&_terminal, kept) in state.terminals.iter_mut().filter(|(_, kept)| matches!(&kept.assignment, Assignment::Custom(group) if *group == id)) {
                    kept.assignment = Assignment::Inherit;
                    #[cfg(windows)]
                    writes.push(kept.metadata(_terminal));
                }
            }
            Change::Terminal(id, assignment) => {
                let kept = state.terminals.get_mut(&id).unwrap();
                kept.assignment = assignment;
                #[cfg(windows)]
                writes.push(kept.metadata(id));
            }
        }
        self.shared.publish_presentation(&mut state, Instant::now());
        #[cfg(windows)]
        return self.persist(state, writes);
        #[cfg(not(windows))]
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
        if state.workspace_revision == revision && self.admitted(&state) {
            send(&reply.json)
        } else {
            send(&ShellReply::failed(None).json)
        }
    }

    fn shell_workspace(&self) -> io::Result<(u64, &Settings, BrowserPtys)> {
        let revision = {
            let state = self.shared.state.lock().unwrap();
            if !self.admitted(&state) { return Err(io::ErrorKind::PermissionDenied.into()); }
            state.workspace_revision
        };
        let settings = self.shared.settings.as_deref().ok_or(io::ErrorKind::Unsupported)?;
        let ptys = (self.shared.ptys)(self.user().ok_or(io::ErrorKind::PermissionDenied)?, self.unlocked()).ok_or(io::ErrorKind::PermissionDenied)?;
        Ok((revision, settings, ptys))
    }

    fn lock_shell_workspace(&self, revision: u64) -> io::Result<std::sync::MutexGuard<'_, State>> {
        let state = self.shared.state.lock().unwrap();
        if state.workspace_revision != revision || !self.admitted(&state) {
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
    pub(super) fn pane_bound(&self, id: u64) -> Option<wire::terminal::PaneEvent> {
        let state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return None; }
        let kept = state.terminals.get(&id)?;
        Some(wire::terminal::PaneEvent::Bound { id, number: kept.number, shell: kept.shell.pty.shell_choice().map(|shell| shell.name.clone()) })
    }

    pub(super) fn attach(&self, target: Selection, rows: u16, cols: u16, notify: Notify, gzip: bool, replay_limit: Option<usize>) -> Result<Option<Attachment>, AttachError> {
        #[cfg(windows)]
        let _edit = self.shared.edits.lock().unwrap();
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) {
            return Ok(None);
        }
        #[cfg(windows)]
        {
            let unlocked = self.unlocked_in(&state);
            self.shared.recover(&mut state, self.user().ok_or_else(|| io::Error::from(io::ErrorKind::PermissionDenied))?, unlocked)?;
        }
        let before = state.terminals.len();
        let (start, assignment) = match &target {
            Selection::Group(id) => {
                let Some(start) = state.groups.start(id, state.group_workspace(id)) else { return Ok(None) };
                start
            }
            // A folder the person chose: the shell starts there, or fails to start if it is not one.
            Selection::In(dir) => (Some(dir.clone()), Assignment::Inherit),
            _ => (None, Assignment::Inherit),
        };
        let unlocked = self.unlocked_in(&state);
        let info = state.attach(&self.holder, &self.identity, target, (Instant::now(), SystemTime::now()), notify, || {
            let ptys = (self.shared.ptys)(self.user().ok_or(io::ErrorKind::PermissionDenied)?, unlocked).ok_or(io::ErrorKind::PermissionDenied)?;
            let preferred = self.shared.settings.as_ref().and_then(|settings| {
                settings.interactive_shell()
                    .inspect_err(|error| eprintln!("read interactive shell preference: {error:#}"))
                    .ok().flatten()
            });
            let token = wire::crypto::random();
            let opened = (ptys.open)(PtyRequest { preferred, start: start.map(PathBuf::into_os_string), rows, cols, unlocked, token })?;
            let mut shell = Shell::new(opened, self.shared.wake.clone(), self.shared.rules.clone(), token)?;
            shell.size = (rows, cols);
            Ok((shell, assignment))
        }).map(|attached| attached.map(|(key, kept, returned)| {
            #[cfg(desktop_host)]
            kept.shell.pty.set_workspace_unlock(unlocked);
            Attachment { key, number: kept.number, replay: returned.then(|| Replay::new(&kept.shell.replay, gzip, replay_limit)) }
        }));
        self.shared.sync_workspaces(&mut state);
        if matches!(info, Ok(Some(_))) || before != state.terminals.len() {
            self.shared.changed();
        }
        #[cfg(windows)]
        if let Ok(Some(attached)) = &info {
            let id = attached.key.terminal;
            let write = state.terminals[&id].metadata(id);
            self.persist(state, [write]);
        }
        info
    }

    pub(super) fn record_input(&self, key: &AttachmentId, now: Instant) {
        let mut state = self.shared.state.lock().unwrap();
        if self.admitted(&state) { state.record_input(key, now); }
    }

    pub(super) fn with_shell<T>(&self, key: &AttachmentId, f: impl FnOnce(&mut Shell, &dyn Fn() -> bool) -> (T, Option<Closed>)) -> Option<T> {
        let mut state = self.shared.state.lock().unwrap();
        if !self.admitted(&state) { return None; }
        let unlocked = self.unlocked_in(&state);
        let accessible = || self.user().is_some_and(|user| self.shared.live_refusal(user, unlocked).is_none());
        let shell = state.attached(key)?;
        let output_serial = shell.presentation.serial;
        let (result, closed) = f(shell, &accessible);
        let reported = shell.reported_directory.is_some();
        let output = output_serial != shell.presentation.serial;
        if let Some(why) = closed {
            state.close(key.terminal, why);
            self.shared.changed();
        } else if reported && self.shared.sync_workspaces(&mut state) {
            self.shared.publish_presentation(&mut state, Instant::now());
        } else if output {
            state.presentation_pending = true;
            self.shared.notify();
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
        self.shared.end_session(self.id(), why);
    }

    pub(super) fn terminate(&self, key: &AttachmentId) -> Option<io::Result<bool>> {
        let mut state = self.shared.state.lock().unwrap();
        let result = self.admitted(&state).then(|| state.terminate(key)).flatten();
        if matches!(result, Some(Ok(true))) { self.shared.changed(); }
        result
    }

    pub(in crate::session) fn terminate_by_id(&self, id: u64) -> Option<io::Result<bool>> {
        let mut state = self.shared.state.lock().unwrap();
        let session = self.id();
        if !self.admitted(&state)
            || !state.terminals.get(&id)?.closable_by(session, Instant::now()) {
            return None;
        }
        #[cfg(desktop_host)]
        {
            let unlocked = self.unlocked_in(&state);
            state.terminals.get_mut(&id)?.shell.pty.set_workspace_unlock(unlocked);
        }
        let result = state.terminate_terminal(id);
        #[cfg(desktop_host)]
        if let Some(kept) = state.terminals.get_mut(&id).filter(|kept| matches!(kept.place, Place::Left(_))) {
            kept.shell.pty.set_workspace_unlock(false);
        }
        if matches!(result, Some(Ok(true))) { self.shared.changed(); }
        result
    }
}

/// What AI clients do with the terminals (`AiTerminals`).
impl Lease {
    /// The state, once the lease may use the terminals and (on Windows) they are recovered.
    fn ai_state(&self) -> Result<std::sync::MutexGuard<'_, State>, AiError> {
        #[cfg(windows)]
        let _edit = self.shared.edits.lock().unwrap();
        #[cfg_attr(not(windows), allow(unused_mut))]
        let mut state = self.shared.state.lock().unwrap();
        if let Some(reason) = self.refusal(&state) { return Err(AiError::Refused(reason)); }
        if state.stopping { return Err(AiError::Refused(Reason::Failed)); }
        #[cfg(windows)]
        self.shared.recover(&mut state, self.user().ok_or(AiError::Refused(Reason::NoUserSession))?, false).map_err(AiError::Io)?;
        Ok(state)
    }

    /// The terminals in the order people see them, and this run's epoch.
    pub fn ai_list(&self) -> Result<(String, Vec<AiTerminal>), AiError> {
        let state = self.ai_state()?;
        let rows = state.ordered_terminals().map(|(id, kept)| self.ai_terminal(&state, id, kept)).collect();
        Ok((state.epoch.clone(), rows))
    }

    fn ai_terminal(&self, state: &State, id: u64, kept: &Kept) -> AiTerminal {
        AiTerminal {
            id, row: kept.present(kept.status(id, state.present()), None, &state.groups),
            yours: matches!(&kept.place, Place::Attached { holder, .. } if *holder == self.holder),
        }
    }

    /// One terminal as `ai_list` gives it, and this run's epoch.
    fn ai_row(&self, id: u64) -> Result<(String, AiTerminal), AiError> {
        let state = self.ai_state()?;
        let kept = state.terminals.get(&id).ok_or(AiError::Gone)?;
        Ok((state.epoch.clone(), self.ai_terminal(&state, id, kept)))
    }

    /// Opens a terminal as a person's device does, in `dir` or where new ones start, and holds it.
    pub fn ai_open(&self, dir: Option<PathBuf>) -> Result<(String, AiTerminal), AiError> {
        drop(self.ai_state()?);
        let (rows, cols) = AI_SIZE;
        match self.attach(dir.map_or(Selection::New, Selection::In), rows, cols, Arc::new(|| {}), false, None) {
            Ok(Some(attachment)) => self.ai_row(attachment.key.terminal),
            // The workspace changed since the check above.
            Ok(None) => Err(self.ai_state().err().unwrap_or(AiError::Gone)),
            Err(AttachError::Typing(name)) => Err(AiError::Typing(name)),
            Err(AttachError::Start(e)) => Err(AiError::Start(e)),
        }
    }

    /// Names the terminal for everyone, as a person's device does without holding it; an empty
    /// name gives it its own title again.
    pub fn ai_rename(&self, epoch: &str, id: u64, name: &str) -> Result<(String, AiTerminal), AiError> {
        drop(self.ai_run(epoch)?);
        self.rename(id, name);
        self.ai_row(id)
    }

    /// Ends the terminal's shell and what runs in it, taking it first as `take` allows.
    pub fn ai_close(&self, epoch: &str, id: u64, take: Take) -> Result<(), AiError> {
        drop(self.ai_run(epoch)?);
        let key = self.ai_hold(id, take)?;
        match self.terminate(&key) {
            // False: its shell was exiting already.
            Some(Ok(_)) => Ok(()),
            Some(Err(e)) => Err(AiError::Io(e)),
            None => Err(self.ai_state()?.not_held(id)),
        }
    }

    /// The state, once `epoch` (the start of one) is this run's: terminal IDs start over with
    /// the next run.
    fn ai_run(&self, epoch: &str) -> Result<std::sync::MutexGuard<'_, State>, AiError> {
        let state = self.ai_state()?;
        if epoch.is_empty() || !state.epoch.starts_with(epoch) { return Err(AiError::Gone); }
        Ok(state)
    }

    /// At most `most` bytes of output from offset `from` on (`History::since`).
    pub fn ai_output(&self, epoch: &str, id: u64, from: u64, most: usize) -> Result<(Vec<u8>, u64, bool), AiError> {
        let state = self.ai_run(epoch)?;
        Ok(state.terminals.get(&id).ok_or(AiError::Gone)?.shell.replay.since(from, most))
    }

    /// What redraws the terminal's screen, as a returning browser's replay does, and its size.
    pub fn ai_replay(&self, epoch: &str, id: u64) -> Result<(Vec<u8>, (u16, u16)), AiError> {
        let state = self.ai_run(epoch)?;
        let shell = &state.terminals.get(&id).ok_or(AiError::Gone)?.shell;
        let (head, offset) = shell.replay.start(wire::terminal::REPLAY_HISTORY);
        Ok((shell.replay.parts(&head, offset).concat(), shell.size))
    }

    /// Types into the terminal, taking it first as `take` allows. Returns where its output
    /// after the input starts.
    pub fn ai_write(&self, epoch: &str, id: u64, bytes: &[u8], take: Take, deadline: Instant) -> Result<u64, AiError> {
        drop(self.ai_run(epoch)?);
        let key = self.ai_hold(id, take)?;
        let mut written = 0;
        loop {
            {
                let mut state = self.ai_state()?;
                if state.attached(&key).is_none() { return Err(state.not_held(id)); }
                let shell = state.attached(&key).unwrap();
                if !shell.reply_pending() {
                    match io::Write::write(&mut *shell.pty, &bytes[written..]) {
                        Ok(n) => written += n,
                        Err(e) if super::retry(&e) => {}
                        Err(e) => { shell.typed = 0; return Err(AiError::Io(e)); }
                    }
                }
                // A colour reply must not land inside the input.
                shell.typed = usize::from(written < bytes.len());
                if written == bytes.len() {
                    let next = shell.replay.total();
                    state.record_input(&key, Instant::now());
                    self.shared.notify();
                    return Ok(next);
                }
                if Instant::now() >= deadline {
                    shell.typed = 0;
                    return Err(AiError::Timeout(written));
                }
            }
            thread::sleep(Duration::from_millis(5));
        }
    }

    /// The attachment this session holds the terminal by, taking it as `take` allows.
    fn ai_hold(&self, id: u64, take: Take) -> Result<AttachmentId, AiError> {
        {
            let state = self.ai_state()?;
            match &state.terminals.get(&id).ok_or(AiError::Gone)?.place {
                Place::Attached { holder, key, .. } if *holder == self.holder => return Ok(key.clone()),
                _ => {}
            }
        }
        let mode = match take { Take::No => OpenMode::Return, Take::Yes => OpenMode::Choose, Take::Force => OpenMode::Force };
        let (rows, cols) = AI_SIZE;
        match self.attach(Selection::Id { id, mode }, rows, cols, Arc::new(|| {}), false, None) {
            Ok(Some(attachment)) => {
                let mut state = self.ai_state()?;
                if let Some(shell) = state.attached(&attachment.key) {
                    // Programs draw for the new size, which the screen is read at.
                    shell.redraw(rows, cols).map_err(AiError::Io)?;
                }
                Ok(attachment.key)
            }
            Ok(None) => Err(self.ai_state()?.not_held(id)),
            Err(AttachError::Typing(name)) => Err(AiError::Typing(name)),
            Err(AttachError::Start(e)) => Err(AiError::Io(e)),
        }
    }
}

pub struct BrowserAdmission {
    pub id: String,
    pub name: String,
    pub cred: String,
    pub user: Option<u64>,
}

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
enum UnlockKey { Login(String), Session(String) }

#[cfg(desktop_host)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct UnlockCheck {
    pub(crate) user: u64,
    revision: u64,
}

/// An admitted browser session, as the terminals know it.
struct Admitted {
    lost_at: Option<Instant>,
    user: Arc<OnceLock<u64>>,
    unlock: UnlockKey,
}

#[derive(Default)]
struct State {
    epoch: String,
    #[cfg(windows)]
    restored: Option<u64>,
    workspace: Option<WorkspaceState>,
    /// The person whose shells these are: the last user the workspace reported. While nobody is
    /// signed in (a sign-in screen, a disconnected session) the shells wait for them; a different
    /// person ends them.
    owner: Option<u64>,
    workspace_revision: u64,
    locked_access: bool,
    unlocked: BTreeSet<UnlockKey>,
    browsers: BTreeMap<String, Admitted>,
    terminals: BTreeMap<u64, Kept>,
    groups: GroupSettings,
    last_id: u64,
    last_join: u64,
    holder_version: u64,
    #[cfg(any(desktop_host, test))]
    last_pane: u64,
    stopping: bool,
    presentation_pending: bool,
    presentation_at: Option<Instant>,
    /// Whether this run has looked for terminals to reopen; until then nothing is remembered.
    reopen_checked: bool,
    /// The terminals last written for reopening, and since when there have been fewer.
    remembered: Option<Vec<super::reopen::Entry>>,
    shrinking: Option<Instant>,
}

#[derive(Clone)]
pub(in crate::session) struct AttachmentId {
    pub(in crate::session) terminal: u64,
    pub(super) holder_rev: u64,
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
    pub(super) number: u64,
    pub(super) replay: Option<Replay>,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Selection {
    Id { id: u64, mode: OpenMode },
    New,
    Group(String),
    // A new terminal that starts in this folder.
    In(PathBuf),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum OpenMode { Return, Choose, Force, Earlier(u64), #[cfg(desktop_host)] Confirmed(u64) }

#[derive(Debug)]
pub(super) enum AttachError {
    Typing(String),
    Start(io::Error),
}

impl From<io::Error> for AttachError {
    fn from(error: io::Error) -> Self { Self::Start(error) }
}

struct TerminalSample {
    id: u64,
    workspace: String,
    // Each shell has its own ready flag through all its attachment changes.
    identity: Arc<AtomicBool>,
}

impl TerminalSample {
    fn new(id: u64, kept: &Kept) -> Self {
        Self { id, workspace: kept.shell.workspace.id.clone(), identity: kept.shell.ready.clone() }
    }

    fn current<'a>(&self, terminals: &'a mut BTreeMap<u64, Kept>) -> Option<&'a mut Kept> {
        terminals.get_mut(&self.id).filter(|kept| {
            Arc::ptr_eq(&self.identity, &kept.shell.ready) && kept.shell.workspace.id == self.workspace
        })
    }
}

struct Kept {
    number: u64,
    shell: Shell,
    assignment: Assignment,
    joined: u64,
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
    /// The person at the computer is looking at it: no attention is reported.
    focused: bool,
}

enum Place {
    Attached { holder: Holder, key: AttachmentId, notify: Notify, last_input: Option<Instant> },
    Left(Left),
}

struct Left {
    at: Instant,
    wall: u64,
    reserved_until: Option<Instant>,
    reserved_session: Option<String>,
    replay_owner: Option<String>,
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
        self.terminals.values().map(|kept| &kept.shell.workspace).find(|workspace| workspace.id == id)
    }

    fn group_definitions(&self, local: bool) -> Vec<TerminalGroup> {
        self.groups.definitions(self.terminals.values().map(|kept| &kept.shell.workspace), local)
    }

    fn ordered_terminals(&self) -> impl Iterator<Item = (u64, &Kept)> {
        self.groups.ordered(self.terminals.iter().map(|(&id, kept)| {
            (id, kept.joined, self.groups.group(&kept.assignment, &kept.shell.workspace))
        })).into_iter().map(|id| (id, &self.terminals[&id]))
    }

    fn ordered_group_members(&self) -> Vec<(u64, String)> {
        self.ordered_terminals().map(|(id, kept)| {
            (id, self.groups.group(&kept.assignment, &kept.shell.workspace).to_owned())
        }).collect()
    }

    fn group_members(&self, groups: &GroupSettings, change: Option<&Change>) -> BTreeMap<u64, String> {
        self.terminals.iter().map(|(&id, kept)| {
            let assignment = match change {
                Some(Change::Terminal(terminal, assignment)) if *terminal == id => assignment,
                _ => &kept.assignment,
            };
            (id, groups.group(assignment, &kept.shell.workspace).to_owned())
        }).collect()
    }

    // The newest departure comes first on the lightweight signaling status list.
    fn status(&self) -> Vec<TerminalStatus> {
        let present = self.present();
        let mut terminals: Vec<_> = self.terminals.iter().collect();
        terminals.sort_by_key(|(&id, kept)| Reverse(kept.available().map(|left| (left.at, id))));
        terminals.into_iter().map(|(&id, kept)| kept.status(id, present)).collect()
    }

    /// Someone can be at the computer: a person is signed in and the screen is unlocked.
    fn present(&self) -> bool {
        self.workspace.is_some_and(|workspace| workspace.user.is_some() && !workspace.locked)
    }

    fn attention(&self) -> Vec<(u64, wire::types::Attention)> {
        let present = self.present();
        self.terminals.iter().filter_map(|(&id, kept)| Some((id, kept.attention(present)?))).collect()
    }

    /// A new terminal, not attached: the smallest free number, the next ID.
    fn insert(&mut self, shell: Shell, assignment: Assignment, identity: &Attacher, now: Instant, wall: SystemTime) -> io::Result<u64> {
        let used: BTreeSet<_> = self.terminals.values().map(|kept| kept.number).collect();
        let number = (1..).find(|number| !used.contains(number)).unwrap();
        let id = self.last_id + 1;
        #[cfg(windows)]
        let id = shell.pty.runtime_id().unwrap_or(id);
        if id <= self.last_id { return Err(io::ErrorKind::InvalidData.into()); }
        self.last_id = id;
        self.last_join += 1;
        self.terminals.insert(id, Kept {
            number, shell, assignment, joined: self.last_join,
            custom_name: None, place: Place::Left(Left { at: now, wall: unix_seconds(wall), reserved_until: None,
                reserved_session: None, replay_owner: None }),
            since: unix_seconds(wall), last: identity.clone(), holder_rev: 0, pane: None, send_unavailable: false,
        });
        Ok(id)
    }

    fn attach(
        &mut self, holder: &Holder, identity: &Attacher, selection: Selection,
        (now, wall): (Instant, SystemTime), notify: Notify,
        open: impl FnOnce() -> io::Result<(Shell, Assignment)>,
    ) -> Result<Option<(AttachmentId, &mut Kept, bool)>, AttachError> {
        if self.stopping || matches!(holder, Holder::Browser(session) if !self.browsers.contains_key(session)) {
            return Ok(None);
        }
        let pane = holder.pane();
        let target = match selection {
            Selection::Id { id, mode } => {
                let Some(kept) = self.terminals.get(&id) else { return Ok(None) };
                #[cfg(desktop_host)]
                let mode = match mode {
                    OpenMode::Confirmed(rev) if pane.is_some() && kept.pane.as_ref().map(|p| p.id) == pane
                        && kept.holder_rev == rev => OpenMode::Force,
                    OpenMode::Confirmed(_) => return Ok(None),
                    other => other,
                };
                if let Place::Attached { holder: current, last_input, .. } = &kept.place {
                    if !matches!(mode, OpenMode::Choose | OpenMode::Force) || current == holder { return Ok(None); }
                    if mode == OpenMode::Choose && last_input.is_some_and(|at| now - at < Duration::from_secs(10)) {
                        return Err(AttachError::Typing(kept.last.name().into_owned()));
                    }
                    self.detach(id, Release::Explicit(Reason::Taken), now, wall, Some(Reason::Taken));
                } else {
                    let left = kept.left().unwrap();
                    let reserved = left.reserved_until.is_some_and(|until| now < until);
                    let same_device = identity.cred().is_some_and(|cred| kept.last.cred().as_ref() == Some(&cred));
                    match mode {
                        OpenMode::Return if reserved && !same_device
                            || !reserved && kept.pane.as_ref().is_some_and(|p| Some(p.id) != pane) => return Ok(None),
                        OpenMode::Earlier(revision) if revision != kept.holder_rev
                            || !matches!(holder, Holder::Browser(session) if left.replay_owner.as_ref() == Some(session)) => return Ok(None),
                        _ => {}
                    }
                    if !self.prepare_return(id) {
                        return Ok(None);
                    }
                }
                Some(id)
            }
            Selection::New | Selection::Group(_) | Selection::In(_) => None,
        };
        let id = match target {
            Some(id) => id,
            None => {
                let (shell, assignment) = open()?;
                self.insert(shell, assignment, identity, now, wall)?
            }
        };
        let kept = self.terminals.get_mut(&id).unwrap();
        kept.holder_rev += 1;
        let key = AttachmentId { terminal: id, holder_rev: kept.holder_rev, revoked: Arc::new(OnceLock::new()) };
        if let Some(id) = pane {
            kept.pane = Some(PaneBinding { id, notify: notify.clone(), focused: false });
        }
        kept.place = Place::Attached { holder: holder.clone(), key: key.clone(), notify, last_input: None };
        self.holder_version += 1;
        kept.last = identity.clone();
        if !matches!(selection, Selection::Id { mode: OpenMode::Return, .. } if pane.is_some()) {
            kept.shell.clear_alerts();
        }
        kept.shell.pty.set_attached(true);
        let event = if target.is_some() { "terminal.returned" } else { "terminal.opened" };
        eprintln!("{}", tf(event, &[("name", identity.name_for_log())]));
        Ok(Some((key, kept, target.is_some())))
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

    /// Why an AI session does not hold the terminal: it is gone, or someone else has it.
    fn not_held(&self, id: u64) -> AiError {
        self.terminals.get(&id).map_or(AiError::Gone, |kept| AiError::Held(kept.last.name().into_owned()))
    }

    fn attached(&mut self, key: &AttachmentId) -> Option<&mut Shell> {
        let kept = self.terminals.get_mut(&key.terminal)?;
        matches!(&kept.place, Place::Attached { key: current, .. } if Arc::ptr_eq(&current.revoked, &key.revoked))
            .then_some(&mut kept.shell)
    }

    fn record_input(&mut self, key: &AttachmentId, now: Instant) {
        if let Some(Kept { place: Place::Attached { key: current, last_input, .. }, .. }) = self.terminals.get_mut(&key.terminal) {
            if Arc::ptr_eq(&current.revoked, &key.revoked) { *last_input = Some(now); }
        }
    }

    /// A browser or AI session ended: its terminals are left.
    fn end_session(&mut self, session: &str, why: Release, now: Instant, wall: SystemTime) -> bool {
        let lost_at = match self.browsers.remove(session) {
            Some(browser) => {
                if matches!(browser.unlock, UnlockKey::Session(_)) {
                    self.unlocked.remove(&browser.unlock);
                }
                browser.lost_at
            }
            None => None,
        };
        let why = match (why, lost_at) {
            (Release::Lost(at), Some(first)) => Release::Lost(at.min(first)),
            (why, _) => why,
        };
        let attached: Vec<_> = self.terminals.iter().filter_map(|(&id, kept)| {
            matches!(&kept.place, Place::Attached { holder: Holder::Browser(owner) | Holder::Ai(owner), .. } if owner == session).then_some(id)
        }).collect();
        let mut changed = !attached.is_empty();
        for id in attached {
            self.detach(id, why, now, wall, Some(why.reason()));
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
                    self.holder_version += 1;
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
            (Place::Attached { holder: Holder::Browser(session), .. }, Release::Lost(at), Some(_)) if at + RETURN_GRACE > now => {
                (Some(at + RETURN_GRACE), Some(session.clone()))
            }
            _ => (None, None),
        };
        let replay_owner = match (&kept.place, why) {
            (Place::Attached { holder: Holder::Browser(session), .. }, Release::Explicit(Reason::Left)) => Some(session.clone()),
            _ => None,
        };
        #[cfg(desktop_host)]
        kept.shell.pty.set_workspace_unlock(false);
        kept.shell.typed = 0;
        kept.shell.pty.set_attached(false);
        eprintln!("{}", tf("terminal.left", &[("name", kept.last.name_for_log()), ("reason", why.reason().as_str().into())]));
        kept.place = Place::Left(Left { at: now, wall: unix_seconds(wall), reserved_until, reserved_session, replay_owner });
        kept.holder_rev += 1;
        self.holder_version += 1;
        if reserved_until.is_none() {
            kept.wake_pane();
        }
    }

    /// Drains the terminals nobody reads a stream of: those left, and those an AI session holds
    /// (it reads the replay).
    fn drain_left(&mut self, now: Instant) -> (bool, Option<Instant>, bool) {
        let mut more = false;
        let mut deadline = None;
        let mut changed = false;
        self.terminals.retain(|_, kept| {
            match &mut kept.place {
                Place::Left(left) => if let Some(expiry) = left.reserved_until {
                    if now >= expiry {
                        left.reserved_until = None;
                        left.reserved_session = None;
                        kept.holder_rev += 1;
                        self.holder_version += 1;
                        kept.wake_pane();
                        changed = true;
                    } else {
                        deadline = Some(deadline.map_or(expiry, |earliest: Instant| earliest.min(expiry)));
                    }
                },
                Place::Attached { holder: Holder::Ai(_), .. } => {}
                Place::Attached { .. } => return true,
            }
            match kept.drain() {
                Ok(progress) => {
                    more |= progress;
                    true
                }
                Err(why) => {
                    if kept.available().is_none() {
                        self.holder_version += 1;
                        changed = true;
                    }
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
        self.unlocked.clear();
        self.close_all(Closed::Stop);
    }

    fn close(&mut self, id: u64, why: Closed) {
        if let Some(kept) = self.terminals.remove(&id) {
            if kept.available().is_none() { self.holder_version += 1; }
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
            if kept.available().is_none() { self.holder_version += 1; }
            kept.revoke(reason);
            why.log();
        }
    }
}

impl Kept {
    #[cfg(windows)]
    fn metadata(&self, id: u64) -> super::runtime::Save {
        self.shell.pty.metadata(super::runtime::Record {
            read: self.shell.read, id, number: self.number, since: self.since, joined: self.joined,
            name: self.custom_name.clone(), assignment: self.assignment.clone(), holder_rev: self.holder_rev,
            device: match &self.last { Attacher::Here => None, Attacher::Device { name, .. } => Some(name.clone()) },
        })
    }

    fn sync_workspace(&mut self, directory: PathBuf, groups: &GroupSettings, last_join: &mut u64) -> bool {
        let workspace = Workspace::new(directory);
        if workspace.id == self.shell.workspace.id { return false; }
        let previous = groups.group(&self.assignment, &self.shell.workspace).to_owned();
        self.shell.workspace = workspace;
        if matches!(self.assignment, Assignment::Except(_)) { self.assignment = Assignment::Inherit; }
        if groups.group(&self.assignment, &self.shell.workspace) != previous {
            *last_join += 1;
            self.joined = *last_join;
        }
        true
    }

    fn progress(&self) -> Option<wire::types::TerminalProgress> {
        self.shell.status.progress_with_title(self.shell.presentation.title.as_deref())
    }

    /// What it asks of someone. Not while the person at the computer looks at it: its local pane
    /// has focus and the screen is unlocked (a locked screen may keep a pane focused).
    fn attention(&self, present: bool) -> Option<wire::types::Attention> {
        if present && self.pane.as_ref().is_some_and(|pane| pane.focused) { return None; }
        self.progress()?.attention()
    }

    fn status(&self, id: u64, present: bool) -> TerminalStatus {
        TerminalStatus {
            id, number: self.number, since: self.since, attached: self.available().is_none(),
            name: self.last.name().into(), cred: self.last.cred(), left: self.available().map(|left| left.wall),
            here: matches!(self.last, Attacher::Here).then_some(true),
            attention: self.attention(present),
        }
    }

    fn closable_by(&self, session: &str, now: Instant) -> bool {
        match &self.place {
            Place::Attached { holder, .. } => matches!(holder, Holder::Browser(owner) if owner == session),
            Place::Left(left) => left.reserved_until.is_none_or(|until| now >= until)
                || left.reserved_session.as_deref() == Some(session),
        }
    }

    fn present(&self, mut status: TerminalStatus, closable: Option<bool>, groups: &GroupSettings) -> TerminalPresentation {
        status.cred = None;
        let cwd = self.shell.workspace.root.to_string_lossy();
        TerminalPresentation {
            group: groups.group(&self.assignment, &self.shell.workspace).into(),
            workspace_group: self.shell.workspace.id.clone(),
            shell: self.shell.pty.shell_choice().map(|shell| shell.name.clone()),
            program: self.shell.status.program().map(str::to_owned),
            cwd: serde_json::to_vec(&cwd).is_ok_and(|bytes| bytes.len() <= wire::terminal::CWD_MAX).then(|| cwd.into_owned()),
            status,
            title: self.shell.presentation.title.clone(),
            custom_name: self.custom_name.clone(),
            closable,
            last_output: self.shell.presentation.last_output,
            bell: self.shell.presentation.bell.then_some(true),
            notice: self.shell.presentation.notice.clone(),
            progress: self.progress(),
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
        let output = self.shell.write_replies().and_then(|wrote| {
            self.shell.output(usize::MAX, |_| Ok(true)).map(|(bytes, exit)| (wrote || bytes > 0, exit))
        });
        if self.shell.offers.clear() && self.pane.is_some() {
            self.send_unavailable = true;
            self.wake_pane();
        }
        match output {
            Ok((progress, None)) => Ok(progress),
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

fn terminal_name(name: &str) -> Option<String> {
    let clean: String = name.chars().filter(|c| !c.is_control()).collect();
    let mut name: String = clean.trim().chars().take(64).collect();
    name.truncate(name.trim_end().len());
    (!name.is_empty()).then_some(name)
}

pub(super) fn unix_seconds(wall: SystemTime) -> u64 {
    wall.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

enum OutputEvent {
    Bytes(ScannedOutput, Option<String>, #[cfg(windows)] u64, #[cfg(windows)] Option<u64>),
    End(Vec<u8>, Option<PtyEvent>),
}

pub(super) struct Shell {
    // Drop the receiver before the PTY so a reader blocked on the bounded queue can exit.
    events: Receiver<OutputEvent>,
    replies: Receiver<Vec<u8>>,
    reply: Vec<u8>,
    reply_offset: usize,
    pub(super) typed: usize,
    ready: Arc<AtomicBool>,
    pending: Option<OutputEvent>,
    offset: usize,
    pub(super) pty: Box<dyn Pty>,
    pub(super) replay: History,
    presentation: Presentation,
    #[cfg(windows)]
    received: u64,
    #[cfg(windows)]
    read: super::runtime::ReadMarks,
    status: StatusTracker,
    pub(super) offers: PendingOffers,
    workspace: Workspace,
    reported_directory: Option<String>,
    output_at: Option<Instant>,
    /// The PTY's size as last set here (rows, columns), which an AI client's screen is read at.
    size: (u16, u16),
}

impl Shell {
    fn new(OpenedPty { mut pty, directory }: OpenedPty, wake: SyncSender<()>, rules: Arc<Rules>, token: Token) -> io::Result<Self> {
        let (sender, events) = mpsc::sync_channel(OUTPUT_FRAMES);
        let (send_reply, replies) = mpsc::sync_channel(OUTPUT_FRAMES);
        let mut scanner = OutputScanner::default();
        let writable = wake.clone();
        let ready = Arc::new(AtomicBool::new(false));
        #[cfg(windows)]
        let mut received = 0;
        let (output_ready, write_ready) = (ready.clone(), ready.clone());
        pty.listen(PtyEvents {
            output: Box::new(move |event| {
                let event = match event {
                    PtyEvent::Bytes(bytes, cwd) => {
                        let mut reply = String::new();
                        let output = scanner.scan(&bytes, &mut reply);
                        if !reply.is_empty() {
                            // A program that asks without reading its input must not stop its own output.
                            let _ = send_reply.try_send(reply.into_bytes());
                            let _ = wake.try_send(());
                        }
                        #[cfg(windows)]
                        { received += bytes.len() as u64; }
                        OutputEvent::Bytes(output, cwd, #[cfg(windows)] received, #[cfg(windows)] None)
                    }
                    #[cfg(windows)]
                    PtyEvent::History(bytes, cwd, end, wall) => {
                        received = end;
                        // Rebuild the presentation without sending old query responses.
                        let mut output = scanner.scan(&bytes, &mut String::new());
                        output.signals.retain(|(_, signal)| !matches!(signal,
                            super::osc::Signal::Osc(text) if text.starts_with("7799;")));
                        OutputEvent::Bytes(output, cwd, end, (wall != 0).then_some(wall))
                    }
                    end => OutputEvent::End(scanner.finish(), Some(end)),
                };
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
        let workspace = Workspace::new(directory);
        Ok(Self { events, replies, reply: Vec::new(), reply_offset: 0, typed: 0, ready, pending: None, offset: 0, pty, replay: History::default(),
            #[cfg(windows)] received: 0,
            #[cfg(windows)] read: Default::default(),
            presentation: Presentation::default(), status: StatusTracker::new(rules), offers: PendingOffers::new(token),
            workspace, reported_directory: None, output_at: None, size: (24, 80) })
    }

    pub(super) fn resize(&mut self, rows: u16, cols: u16) -> io::Result<()> {
        self.pty.resize(rows, cols)?;
        self.size = (rows, cols);
        Ok(())
    }

    pub(super) fn redraw(&mut self, rows: u16, cols: u16) -> io::Result<()> {
        self.pty.redraw(rows, cols)?;
        self.size = (rows, cols);
        Ok(())
    }

    fn clear_alerts(&mut self) -> bool {
        if !self.presentation.clear_alerts() { return false; }
        #[cfg(windows)]
        { self.read.cleared = self.received; }
        self.status.observe(&self.presentation, RuleEvent::Acknowledged);
        true
    }

    fn samples_programs(&self, now: Instant) -> bool {
        self.status.is_active() || self.output_at.is_some_and(|at| now.saturating_duration_since(at) < Duration::from_secs(10))
    }

    pub(super) fn write_replies(&mut self) -> anyhow::Result<bool> {
        if self.typed != 0 { return Ok(false); }
        if self.reply.is_empty() {
            let Ok(reply) = self.replies.try_recv() else { return Ok(false) };
            self.reply = reply;
        }
        match self.pty.write_reply(&self.reply[self.reply_offset..]) {
            Ok(n) => {
                self.reply_offset += n;
                if self.reply_offset == self.reply.len() {
                    self.reply.clear();
                    self.reply_offset = 0;
                }
                Ok(n != 0)
            }
            Err(e) if super::retry(&e) => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    pub(super) fn reply_pending(&self) -> bool { !self.reply.is_empty() }

    pub(super) fn output(&mut self, capacity: usize, mut send: impl FnMut(&[u8]) -> anyhow::Result<bool>) -> anyhow::Result<(usize, Option<i32>)> {
        loop {
            if self.pending.is_none() {
                self.pending = match self.events.try_recv() {
                    Ok(event) => Some(event),
                    Err(TryRecvError::Empty) => return Ok((0, None)),
                    Err(TryRecvError::Disconnected) => return Err(io::Error::from(io::ErrorKind::BrokenPipe).into()),
                };
            }
            let event = self.pending.as_mut().unwrap();
            #[cfg(windows)]
            let replay_wall = match event {
                OutputEvent::Bytes(_, _, _, wall) => *wall,
                _ => None,
            };
            #[cfg(not(windows))]
            let replay_wall = None;
            let (data, signals) = match event {
                OutputEvent::Bytes(output, ..) => (&output.bytes, Some(&mut output.signals)),
                OutputEvent::End(tail, _) => (&*tail, None),
            };
            let end = self.offset + capacity.min(data.len() - self.offset);
            let bytes = &data[self.offset..end];
            if bytes.is_empty() && end < data.len() { return Ok((0, None)); }
            if !bytes.is_empty() {
                if !send(bytes)? { return Ok((0, None)); }
                if replay_wall.is_none() { self.output_at = Some(Instant::now()); }
                let signals = signals.into_iter().flat_map(|signals| {
                    std::iter::from_fn(move || {
                        signals.front().is_some_and(|(at, _)| *at <= end).then(|| signals.pop_front().unwrap().1)
                    })
                });
                self.presentation.append(signals, replay_wall.unwrap_or_else(|| unix_seconds(SystemTime::now())),
                    &mut self.status,
                    |raw| self.offers.observe(raw),
                );
                self.replay.append(bytes);
            }
            let sent = bytes.len();
            self.offset = end;
            if end == data.len() {
                #[cfg(windows)]
                if let OutputEvent::Bytes(_, _, position, wall) = event {
                    self.received = *position;
                    if wall.is_some() && *position != 0 {
                        if self.read.cleared == *position && self.presentation.clear_alerts() {
                            self.status.observe(&self.presentation, RuleEvent::Acknowledged);
                        }
                        if self.read.seen == *position { self.status.acknowledge(); }
                    }
                }
                match event {
                    OutputEvent::Bytes(_, cwd, ..) => {
                        if cwd.is_some() { self.reported_directory = cwd.take(); }
                        self.pending = None;
                        self.offset = 0;
                        self.pty.consumed();
                    }
                    OutputEvent::End(_, event) if sent == 0 => {
                        return match event.take().unwrap() {
                            PtyEvent::Exit(code) => Ok((0, Some(code))),
                            PtyEvent::Error(error) => Err(error.into()),
                            #[cfg(windows)]
                            PtyEvent::History(..) => unreachable!(),
                            PtyEvent::Bytes(..) => unreachable!(),
                        };
                    }
                    OutputEvent::End(..) => {}
                }
            }
            if sent != 0 { return Ok((sent, None)); }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::{FakePort, PumpError, Stream, Terminal, HIGH};
    use crate::wake::Waker;
    use crate::platform::shells::BrowserPtys;
    use std::io::Write;
    use wire::terminal::{FRAME, OUTPUT_WINDOW};

    #[test]
    fn idle_shells_keep_sampling_only_while_a_plugin_is_active() {
        use super::super::status_rules::Rule;

        let mut rules = Rules::default();
        rules.insert(Rule::parse(r#"{"version":1,"id":"build","name":"Builder","detect":{"process":["builder"]},"states":[]}"#).unwrap());
        // A registry's sampler would report the fake shell's programs at any moment.
        let mut state = State::default();
        register(&mut state, "one");
        let now = Instant::now();
        let (id, _) = open_fake(&mut state, now);
        let presented = |state: &State| {
            let kept = &state.terminals[&id];
            kept.present(kept.status(id, state.present()), None, &state.groups)
        };
        let shell = &mut state.terminals.get_mut(&id).unwrap().shell;
        shell.status = StatusTracker::new(Arc::new(rules));
        assert!(!shell.samples_programs(now));
        shell.output_at = Some(now);
        assert!(shell.samples_programs(now + Duration::from_secs(9)));
        assert!(!shell.samples_programs(now + Duration::from_secs(10)));
        assert!(shell.status.update_programs(&["builder.exe".into()], &shell.presentation));
        assert!(shell.samples_programs(now + Duration::from_secs(60)));
        let idle = presented(&state);
        assert_eq!(idle.program.as_deref(), Some("build"));
        assert!(idle.progress.is_none());
        let shell = &mut state.terminals.get_mut(&id).unwrap().shell;
        assert!(shell.status.update_programs(&[], &shell.presentation));
        assert!(!shell.samples_programs(now + Duration::from_secs(60)));
        assert!(presented(&state).program.is_none());
    }

    #[test]
    fn a_terminal_opened_in_a_folder_starts_its_shell_there_in_that_folder_s_group() {
        let (updates, _) = Waker::default().channel();
        let starts = Arc::new(Mutex::new(Vec::<Option<PathBuf>>::new()));
        let open = starts.clone();
        let mut ptys = BrowserPtys::testing(|_, _| unreachable!());
        ptys.open = Arc::new(move |PtyRequest { start, .. }| {
            let start = start.map(PathBuf::from);
            open.lock().unwrap().push(start.clone());
            Ok(OpenedPty { pty: fake_pty(), directory: start.unwrap_or_else(|| std::env::home_dir().unwrap()) })
        });
        let registry = Registry::guarded(Arc::new(move |_, _| Some(ptys.clone())), #[cfg(windows)] None, None, Arc::new(|| WorkspaceState::READY),
            WorkspaceState::READY, false, updates);
        let lease = registry.admit("live".into(), "Browser".into(), "new".into());
        let directory = std::env::current_dir().unwrap();
        assert!(lease.attach(Selection::In(directory.clone()), 24, 80, Arc::new(|| {}), false, None).unwrap().is_some());
        assert_eq!(*starts.lock().unwrap(), [Some(directory.clone())]);
        assert_eq!(lease.presentation(None).unwrap().terminals[0].group, Workspace::new(directory).id);
    }

    #[test]
    fn group_edits_require_workspace_admission_and_launch_in_the_saved_directory() {
        use wire::types::GroupColor;

        let (updates, _) = Waker::default().channel();
        let directories = Arc::new(Mutex::new(Vec::<Option<PathBuf>>::new()));
        let open = directories.clone();
        let mut ptys = BrowserPtys::testing(|_, _| unreachable!());
        ptys.open = Arc::new(move |PtyRequest { start, .. }| {
            let start = start.map(PathBuf::from);
            let directory = match &start {
                Some(path) => path.clone(),
                None => std::env::home_dir().unwrap(),
            };
            open.lock().unwrap().push(start);
            Ok(OpenedPty { pty: fake_pty(), directory })
        });
        let registry = Registry::guarded(Arc::new(move |_, _| Some(ptys.clone())), #[cfg(windows)] None, None, Arc::new(|| WorkspaceState::READY),
            WorkspaceState::READY, false, updates);
        let stale = registry.admit("stale".into(), "Old browser".into(), "old".into());
        registry.end("stale", Release::Explicit(Reason::Ended));
        let lease = registry.admit("live".into(), "Browser".into(), "new".into());
        let directory = std::env::current_dir().unwrap();
        let create = |directory: &Path| TerminalGroupOp::Create {
            name: "Build".into(), color: GroupColor::Green,
            directory: Some(directory.to_string_lossy().into_owned()), terminal: None,
        };
        assert!(!stale.edit_group(create(&directory)));
        assert!(lease.attach(Selection::Group("missing".into()), 24, 80, Arc::new(|| {}), false, None).unwrap().is_none());
        assert!(!lease.edit_group(create(&directory.join("Cargo.toml"))));
        assert!(lease.edit_group(create(&directory)));
        let id = lease.presentation(None).unwrap().groups[0].id.clone();
        let first = lease.attach(Selection::Group(id.clone()), 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key.terminal;
        assert_eq!(*directories.lock().unwrap(), [Some(directory.clone())]);
        let snapshot = lease.presentation(None).unwrap();
        assert_eq!(snapshot.terminals[0].group, id);
        assert_eq!(snapshot.groups[0].directory.as_deref().map(Path::new), Some(directory.as_path()));
        let workspace_id = Workspace::new(directory.clone()).id;
        let local = registry.local_handle();
        let (_, terminals, _) = local.status(local.user().unwrap()).unwrap();
        let rows: Vec<_> = terminals.into_iter().map(|t| t.row).collect();
        assert_eq!(rows[0].group, id);
        assert_eq!(rows[0].workspace_group, workspace_id);
        let unassign = TerminalGroupOp::Unassign { terminal: first };
        assert!(lease.edit_group(unassign));
        assert_eq!(lease.presentation(None).unwrap().terminals[0].group, workspace_id);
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
            assert_eq!(lease.presentation(None).unwrap().terminals.into_iter()
                .filter_map(|row| (row.group == group).then_some(row.status.id)).collect::<Vec<_>>(), ids);
            assert_eq!(local.status(user).unwrap().1.into_iter().map(|t| t.row).filter_map(|row|
                (row.group == group).then_some(row.status.id)).collect::<Vec<_>>(), ids);
        };
        let first = start(Selection::New);
        let snapshot = lease.presentation(None).unwrap();
        assert_eq!(snapshot.terminals[0].group, Workspace::new(std::env::current_dir().unwrap()).id);
        let second = start(Selection::New);
        assert!(lease.edit_group(TerminalGroupOp::Create {
            name: "Build".into(), color: wire::types::GroupColor::Blue, directory: None, terminal: Some(second),
        }));
        let group = lease.presentation(None).unwrap().groups[0].id.clone();
        assert!(assign(&group, first, Some(second)));
        let third = start(Selection::Group(group.clone()));
        expect(&group, &[first, second, third]);
        assert!(assign(&group, third, Some(first)));
        assert!(!assign(&group, first, Some(first)));
        assert!(!assign(&group, first, Some(100)));
        expect(&group, &[third, first, second]);

        let workspace_id = Workspace::new(std::env::current_dir().unwrap()).id;
        assert!(assign(&workspace_id, first, None));
        assert!(assign(&workspace_id, second, Some(first)));
        expect(&workspace_id, &[second, first]);
        expect(&group, &[third]);
        assert!(lease.terminate_by_id(third).unwrap().unwrap());
        expect(&group, &[]);
        let fourth = start(Selection::Group(group.clone()));
        expect(&group, &[fourth]);
    }

    #[test]
    fn folder_groups_follow_sampled_directories_in_both_presentations() {
        let (updates, published) = Waker::default().channel();
        let path = |name: &str| PathBuf::from(if cfg!(windows) { format!("C:/Work/{name}") } else { format!("/Work/{name}") });
        let initial = Workspace::new(path("initial"));
        let destination = Workspace::new(path("destination"));
        let launches = Mutex::new([initial.root.clone(), destination.root.clone()].into_iter());
        let mut ptys = BrowserPtys::testing(|_, _| unreachable!());
        ptys.open = Arc::new(move |PtyRequest { start, .. }| {
            let directory = start.map(PathBuf::from).unwrap_or_else(|| launches.lock().unwrap().next().unwrap());
            Ok(OpenedPty { pty: fake_pty(), directory })
        });
        let registry = Registry::guarded(Arc::new(move |_, _| Some(ptys.clone())), #[cfg(windows)] None, None, Arc::new(|| WorkspaceState::READY),
            WorkspaceState::READY, false, updates);
        let lease = registry.admit("live".into(), "Browser".into(), "new".into());
        let local = registry.local_handle();
        let user = local.user().unwrap();
        let start = |selection| lease.attach(selection, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key;
        let first = start(Selection::New);
        let second = start(Selection::New);
        let expect = |workspace: &Workspace, group: &str, ids: &[u64]| {
            let snapshot = lease.presentation(None).unwrap();
            let row = snapshot.terminals.iter().find(|row| row.status.id == first.terminal).unwrap();
            assert_eq!(row.workspace_group, workspace.id);
            assert_eq!(row.group, group);
            assert_eq!(row.cwd.as_deref().map(Path::new), Some(workspace.root.as_path()));
            assert!(row.last_output.is_none());
            assert!(snapshot.groups.iter().any(|group| group.id == workspace.id));
            assert_eq!(snapshot.terminals.iter().filter_map(|row| (row.group == group).then_some(row.status.id)).collect::<Vec<_>>(), ids);
            let rows: Vec<_> = local.status(user).unwrap().1.into_iter().map(|t| t.row).collect();
            let local_row = &rows.iter().find(|row| row.status.id == first.terminal).unwrap();
            assert_eq!(local_row.workspace_group, row.workspace_group);
            assert_eq!(local_row.cwd, row.cwd);
            assert_eq!(rows.into_iter().filter_map(|row|
                (row.group == group).then_some(row.status.id)).collect::<Vec<_>>(), ids);
        };
        let sample = |cwd: Option<&Path>, changed| {
            published.try_iter().for_each(drop);
            let (revision, terminal) = {
                let state = registry.shared.state.lock().unwrap();
                let kept = &state.terminals[&first.terminal];
                assert!(!kept.shell.samples_programs(Instant::now()));
                (state.workspace_revision, TerminalSample::new(first.terminal, kept))
            };
            registry.shared.apply_samples(revision, vec![SampleResult { terminal, programs: None, cwd: cwd.map(Path::to_path_buf) }]);
            if changed { assert!(matches!(published.try_recv(), Ok(SessionUpdate::TerminalPresentation))); }
            assert!(published.try_recv().is_err());
        };
        let saved = || serde_json::to_value(&registry.shared.state.lock().unwrap().groups).unwrap();
        expect(&initial, &initial.id, &[first.terminal]);
        assert_eq!(saved()["order"], serde_json::json!({}));
        assert!(lease.edit_group(TerminalGroupOp::Assign {
            id: initial.id.clone(), member: GroupMember::Terminal { terminal: first.terminal, before: None },
        }));
        assert_eq!(saved()["order"][&initial.id], serde_json::json!([first.terminal]));
        sample(Some(&destination.root), true);
        expect(&destination, &destination.id, &[second.terminal, first.terminal]);
        assert!(!lease.presentation(None).unwrap().groups.iter().any(|group| group.id == initial.id));
        assert_eq!(saved()["order"], serde_json::json!({}));
        let joins = registry.shared.state.lock().unwrap().last_join;
        let alias = Path::new(if cfg!(windows) { "c:/Work/destination/" } else { "/Work//destination/" });
        sample(Some(alias), false);
        sample(None, false);
        expect(&destination, &destination.id, &[second.terminal, first.terminal]);
        assert_eq!(registry.shared.state.lock().unwrap().last_join, joins);
        let third = start(Selection::Group(destination.id.clone()));
        expect(&destination, &destination.id, &[second.terminal, first.terminal, third.terminal]);
        assert_eq!(saved()["order"], serde_json::json!({}));

        assert!(lease.edit_group(TerminalGroupOp::Create {
            name: "Build".into(), color: wire::types::GroupColor::Blue, directory: None, terminal: Some(second.terminal),
        }));
        let custom = lease.presentation(None).unwrap().groups[0].id.clone();
        assert!(lease.edit_group(TerminalGroupOp::Assign {
            id: custom.clone(), member: GroupMember::Workspace { workspace: destination.id.clone() },
        }));
        expect(&destination, &custom, &[second.terminal, first.terminal]);
        assert!(lease.edit_group(TerminalGroupOp::Unassign { terminal: first.terminal }));
        sample(Some(alias), false);
        expect(&destination, &destination.id, &[third.terminal, first.terminal]);
        sample(Some(&initial.root), true);
        expect(&initial, &initial.id, &[first.terminal]);
        sample(Some(&destination.root), true);
        expect(&destination, &custom, &[second.terminal, first.terminal]);
        assert!(lease.edit_group(TerminalGroupOp::Create {
            name: "Review".into(), color: wire::types::GroupColor::Teal, directory: None, terminal: Some(first.terminal),
        }));
        let review = lease.presentation(None).unwrap().groups[1].id.clone();
        let saved_position = saved();
        sample(Some(&initial.root), true);
        expect(&initial, &review, &[first.terminal]);
        assert_eq!(saved(), saved_position);
    }

    #[test]
    fn terminal_presentation_omits_a_working_directory_that_will_not_fit_on_the_wire() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let lease = registry.admit("live".into(), "Browser".into(), "cred".into());
        let key = lease.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key;
        let cwd = PathBuf::from("/".to_owned() + &"\u{1}".repeat(3000));
        lease.with_shell(&key, |shell, _| {
            shell.workspace = Workspace::new(cwd.clone());
            ((), None)
        }).unwrap();
        let snapshot = lease.presentation(None).unwrap();
        assert_eq!(snapshot.terminals.len(), 1);
        assert_eq!(snapshot.terminals[0].cwd, None);
        assert_eq!(lease.terminal_cwd(key.terminal), Some(cwd));
    }

    #[derive(Default)]
    struct Process {
        events: Option<PtyEvents>,
        input: Vec<u8>,
        write_limit: Option<usize>,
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
    #[cfg(windows)]
    #[test]
    fn a_locked_restart_recovers_only_after_verification_and_does_not_restore_grants() {
        use crate::session::terminal::runtime::Runtime;
        let runtime = Arc::new(Runtime::new());
        let owner = runtime.clone();
        let (updates, _) = Waker::default().channel();
        let first = Registry::guarded(Arc::new(move |_, _| {
            let owner = owner.clone();
            let mut ptys = BrowserPtys::testing(|_, _| Ok(fake_pty()));
            let open = ptys.open;
            ptys.open = Arc::new(move |request| owner.open(request.token, || open(request)));
            Some(ptys)
        }), None, None, Arc::new(|| WorkspaceState::READY), WorkspaceState::READY, false, updates);
        // A rejected open consumes an ID only in the runtime.
        drop(runtime.open([0; 16], || Ok(OpenedPty { pty: fake_pty(), directory: PathBuf::new() })).unwrap());
        assert!(runtime.recover().shells.is_empty());
        let lease = first.admit("first".into(), "Phone".into(), "phone".into());
        let id = lease.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap().key.terminal;
        assert_eq!(id, 2);
        drop(lease);
        drop(first);

        let locked = WorkspaceState { locked: true, ..WorkspaceState::READY };
        let saved = runtime.clone();
        let epoch = runtime.epoch.clone();
        let (updates, notices) = Waker::default().channel();
        let restored = Registry::guarded(Arc::new(|_, _| unreachable!()), Some(Arc::new(move |_, verified| {
            assert!(verified);
            Ok(runtime.recover())
        })), None, Arc::new(move || locked), locked, false, updates);
        let phone = restored.admit("next".into(), "Phone".into(), "phone".into());
        let other = restored.admit("other".into(), "Laptop".into(), "laptop".into());
        assert!(phone.presentation(None).is_none());
        assert!(phone.grant_unlock(phone.unlock_check().unwrap()));
        let deadline = Instant::now() + Duration::from_secs(5);
        let list = loop {
            if let Some(list) = phone.presentation(None) { break list; }
            notices.recv_timeout(deadline.saturating_duration_since(Instant::now())).unwrap();
        };
        assert_eq!(list.epoch, epoch);
        assert_eq!(list.terminals.len(), 1);
        let row = &list.terminals[0].status;
        assert_eq!(row.id, id);
        assert_eq!(row.name, "Phone");
        assert!(!row.attached && row.cred.is_none());
        assert!(other.presentation(None).is_none());
        phone.rename(id, "Build");
        assert_eq!(saved.recover().shells[0].0.name.as_deref(), Some("Build"));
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
        desk.with_shell(&key, |shell, _| {
            shell.presentation.append([super::super::osc::Signal::Osc("2;Program title".into())], 10, &mut shell.status, |_| {});
            ((), None)
        }).unwrap();

        pane.rename(key.terminal, "Build");
        other.rename(key.terminal, "Other pane");
        let browser = desk.presentation(None).unwrap().terminals.remove(0);
        assert_eq!(local.status(user).unwrap().1[0].row, TerminalPresentation {
            closable: None, ..browser.clone()
        });
        let json = serde_json::to_value(&browser).unwrap();
        assert_eq!(json["name"], "Phone");
        assert_eq!(json["title"], "Program title");
        assert_eq!(json["custom_name"], "Build");

        pane.rename(key.terminal, "");
        let json = serde_json::to_value(&desk.presentation(None).unwrap().terminals[0]).unwrap();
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
        lease.with_shell(&attachment.key, |shell, _| {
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
            let mut process = self.0.lock().unwrap();
            let n = buf.len().min(process.write_limit.unwrap_or(usize::MAX));
            process.input.extend_from_slice(&buf[..n]);
            Ok(n)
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
        Holder::Browser(id.into())
    }

    fn held_by(state: &State, session: &str) -> Option<u64> {
        state.terminals.iter().find_map(|(&id, kept)| {
            matches!(&kept.place, Place::Attached { holder, .. } if *holder == desk(session)).then_some(id)
        })
    }

    fn key(state: &State, session: &str) -> AttachmentId {
        let id = held_by(state, session).unwrap();
        let Place::Attached { key, .. } = &state.terminals[&id].place else { unreachable!() };
        key.clone()
    }

    fn shell<'a>(state: &'a mut State, session: &str) -> &'a mut Shell {
        state.attached(&key(state, session)).unwrap()
    }

    fn opened(now: Instant) -> (State, Arc<Mutex<Process>>) {
        let mut state = State::default();
        register(&mut state, "one");
        let (_, process) = open_fake(&mut state, now);
        (state, process)
    }

    fn register(state: &mut State, session: &str) {
        state.browsers.insert(session.into(), Admitted { lost_at: None,
            user: Arc::new(OnceLock::from(0)), unlock: UnlockKey::Session(session.into()) });
    }

    fn open_fake(state: &mut State, now: Instant) -> (u64, Arc<Mutex<Process>>) {
        let process = Arc::new(Mutex::new(Process::default()));
        let (key, _, returned) = state.attach(&desk("one"), &device("Phone", "cred1"), Selection::New, (now, UNIX_EPOCH + Duration::from_secs(100)), Arc::new(|| {}),
            || Ok((Shell::new(OpenedPty { pty: Box::new(FakePty(process.clone(), None)), directory: std::env::current_dir()? }, mpsc::sync_channel(1).0, Arc::default(), [0; 16])?, Assignment::Inherit)))
            .unwrap().unwrap();
        assert!(!returned);
        (key.terminal, process)
    }

    #[test]
    fn display_numbers_reuse_the_smallest_free_slots_without_reusing_ids() {
        let now = Instant::now();
        let (mut state, _) = opened(now);
        for _ in 2..=8 { open_fake(&mut state, now); }
        assert_eq!(state.status().iter().map(|row| (row.id, row.number)).collect::<Vec<_>>(),
            (1..=8).map(|id| (id, id)).collect::<Vec<_>>());
        for id in 1..=3 { state.close(id, Closed::Person); }
        for number in 1..=3 {
            let (id, _) = open_fake(&mut state, now);
            assert_eq!(id, number + 8);
            assert_eq!(state.terminals[&id].status(id, true).number, number);
            assert!(state.terminate_terminal(number).is_none());
            assert!(state.terminals.contains_key(&id));
        }
    }

    #[test]
    fn color_queries_reach_the_pty_with_no_attachment_or_output_credit() {
        let now = Instant::now();
        let (mut state, process) = opened(now);
        let id = key(&state, "one").terminal;
        let mut stream = Stream::new(24, 80, None);
        stream.input.receive(b"typed".to_vec());
        stream.input.receive(b"later".to_vec());
        process.lock().unwrap().write_limit = Some(2);
        stream.pump(shell(&mut state, "one"), HIGH, |binary, _| {
            assert!(!binary);
            Ok(true)
        }).unwrap();
        process.lock().unwrap().emit(PtyEvent::Bytes(b"first\x1b]10;?".to_vec(), None));
        process.lock().unwrap().emit(PtyEvent::Bytes(b"\x07last".to_vec(), None));
        for _ in 0..20 {
            stream.pump(shell(&mut state, "one"), HIGH, |binary, _| {
                assert!(!binary);
                Ok(true)
            }).unwrap();
        }
        assert_eq!(process.lock().unwrap().input, b"typed\x1b]10;rgb:ffff/ffff/ffff\x07later");
        let mut sent = Vec::new();
        while stream.pump(shell(&mut state, "one"), 0, |binary, bytes| {
            if binary { sent.extend_from_slice(bytes); }
            Ok(true)
        }).unwrap().0 {}
        assert_eq!(sent, b"firstlast");

        state.detach(id, Release::Explicit(Reason::Left), now, UNIX_EPOCH, None);
        process.lock().unwrap().write_limit = None;
        process.lock().unwrap().emit(PtyEvent::Bytes(b"\x1b]11;?\x1b\\detached".to_vec(), None));
        state.drain_left(now);
        assert!(process.lock().unwrap().input.ends_with(b"\x1b]11;rgb:0e0e/1111/1616\x1b\\"));
        let history = &state.terminals[&id].shell.replay;
        let (prefix, offset) = history.start(usize::MAX);
        assert_eq!(history.parts(&prefix, offset).concat(), b"firstlastdetached");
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

            assert_eq!(viewer.presentation(None).unwrap().terminals[0].closable, Some(allowed));
            assert_eq!(viewer.terminate_by_id(id).map(Result::unwrap), allowed.then_some(true));
            assert_eq!(registry.status().is_empty(), allowed);
            assert_eq!(process.lock().unwrap().drops, usize::from(allowed));
        }
    }


    /// A registry with one terminal a phone holds, and the terminal's fake process.
    fn held_by_a_phone() -> (Registry, Lease, Attachment, Arc<Mutex<Process>>) {
        let (updates, _) = Waker::default().channel();
        let (opened, processes) = mpsc::channel();
        let registry = Registry::new(move |_, _| {
            let process = Arc::new(Mutex::new(Process::default()));
            let _ = opened.send(process.clone());
            Ok(Box::new(FakePty(process, None)))
        }, updates);
        let phone = registry.admit("phone".into(), "Phone".into(), "cred".into());
        let attachment = phone.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
        (registry, phone, attachment, processes.try_recv().unwrap())
    }

    fn soon() -> Instant { Instant::now() + Duration::from_secs(2) }

    #[test]
    fn an_ai_session_takes_a_terminal_as_a_device_does() {
        let (registry, phone, held, process) = held_by_a_phone();
        let id = held.key.terminal;
        let ai = registry.ai_handle().lease("ai", "Claude").unwrap();
        let (epoch, rows) = ai.ai_list().unwrap();
        assert_eq!(rows.len(), 1);
        assert!(rows[0].row.status.attached && !rows[0].yours);
        assert_eq!(rows[0].row.status.name, "Phone");

        // Someone else has it: the AI client must ask to take it, and a recent typist must be overridden.
        assert!(matches!(ai.ai_write(&epoch, id, b"ls\r", Take::No, soon()), Err(AiError::Held(name)) if name == "Phone"));
        phone.record_input(&held.key, Instant::now());
        assert!(matches!(ai.ai_write(&epoch, id, b"ls\r", Take::Yes, soon()), Err(AiError::Typing(name)) if name == "Phone"));
        assert!(process.lock().unwrap().input.is_empty());
        ai.ai_write(&epoch, id, b"ls\r", Take::Force, soon()).unwrap();
        assert_eq!(held.key.revoked(), Some(Reason::Taken));
        assert_eq!(process.lock().unwrap().input, b"ls\r");
        assert_eq!(process.lock().unwrap().redraw.last(), Some(&(AI_SIZE.0, AI_SIZE.1)));
        let (_, rows) = ai.ai_list().unwrap();
        assert!(rows[0].yours);
        assert_eq!(rows[0].row.status.name, "Claude");
        // Holding it, the AI client types without taking it again.
        ai.ai_write(&epoch, id, b"pwd", Take::No, soon()).unwrap();
        assert_eq!(process.lock().unwrap().input, b"ls\rpwd");

        // The phone sees it taken by the AI client and takes it back as from any device.
        assert!(phone.attach(Selection::Id { id, mode: OpenMode::Return }, 24, 80, Arc::new(|| {}), false, None).unwrap().is_none());
        assert!(matches!(phone.attach(Selection::Id { id, mode: OpenMode::Choose }, 24, 80, Arc::new(|| {}), false, None),
            Err(AttachError::Typing(name)) if name == "Claude"));
        let back = phone.attach(Selection::Id { id, mode: OpenMode::Force }, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
        assert!(matches!(ai.ai_write(&epoch, id, b"x", Take::No, soon()), Err(AiError::Held(name)) if name == "Phone"));
        assert_eq!(process.lock().unwrap().input, b"ls\rpwd");

        // The AI session's end leaves the terminals it holds.
        ai.ai_write(&epoch, id, b"", Take::Force, soon()).unwrap();
        assert_eq!(back.key.revoked(), Some(Reason::Taken));
        registry.end("ai", Release::Explicit(Reason::Ended));
        assert!(!registry.status()[0].attached);
        // A terminal of another run, or none, is not found.
        assert!(matches!(ai.ai_write("00000000", id, b"x", Take::Force, soon()), Err(AiError::Gone)));
        assert!(matches!(ai.ai_write(&epoch, id + 1, b"x", Take::Force, soon()), Err(AiError::Gone)));
    }

    #[test]
    fn an_ai_session_reads_output_by_offset_and_drains_what_it_holds() {
        let (registry, phone, held, process) = held_by_a_phone();
        let id = held.key.terminal;
        phone.with_shell(&held.key, |shell, _| { shell.replay.append(b"hello"); ((), None) }).unwrap();
        let ai = registry.ai_handle().lease("ai", "Claude").unwrap();
        let (epoch, _) = ai.ai_list().unwrap();
        assert_eq!(ai.ai_output(&epoch, id, 0, 1 << 20).unwrap(), (b"hello".to_vec(), 5, false));
        assert_eq!(ai.ai_output(&epoch, id, 3, 1 << 20).unwrap(), (b"lo".to_vec(), 5, false));
        assert_eq!(ai.ai_output(&epoch, id, 0, 2).unwrap(), (b"he".to_vec(), 2, false));
        assert_eq!(ai.ai_replay(&epoch, id).unwrap(), (b"hello".to_vec(), (24, 80)));

        // What the program prints while the AI client holds it reaches the replay without a stream.
        let next = ai.ai_write(&epoch, id, b"x", Take::Yes, soon()).unwrap();
        assert_eq!(next, 5);
        process.lock().unwrap().emit(PtyEvent::Bytes(b" world".to_vec(), None));
        let deadline = soon();
        while ai.ai_output(&epoch, id, next, 1 << 20).unwrap().0.is_empty() {
            assert!(Instant::now() < deadline, "the held terminal was not drained");
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(ai.ai_output(&epoch, id, next, 1 << 20).unwrap(), (b" world".to_vec(), 11, false));
        assert_eq!(ai.ai_replay(&epoch, id).unwrap().1, AI_SIZE);
    }

    #[test]
    fn an_ai_session_opens_names_and_closes_terminals_people_see() {
        let (registry, phone, held, _process) = held_by_a_phone();
        let ai = registry.ai_handle().lease("ai", "Claude").unwrap();
        let (epoch, opened) = ai.ai_open(None).unwrap();
        assert!(opened.yours && opened.row.status.number == 2);
        let (_, named) = ai.ai_rename(&epoch, opened.id, " Build ").unwrap();
        assert_eq!(named.row.custom_name.as_deref(), Some("Build"));
        let seen = phone.presentation(None).unwrap().terminals;
        assert_eq!(seen.iter().map(|row| (row.status.name.as_str(), row.custom_name.as_deref())).collect::<Vec<_>>(),
            [("Phone", None), ("Claude", Some("Build"))]);

        // Its end leaves what it opened to people; another session closes it.
        registry.end("ai", Release::Explicit(Reason::Ended));
        let ai = registry.ai_handle().lease("later", "Claude").unwrap();
        ai.ai_close(&epoch, opened.id, Take::No).unwrap();
        assert!(matches!(ai.ai_close(&epoch, opened.id, Take::No), Err(AiError::Gone)));

        // One a person has open ends only when taken, and they see it taken.
        let id = held.key.terminal;
        assert!(matches!(ai.ai_close(&epoch, id, Take::No), Err(AiError::Held(name)) if name == "Phone"));
        assert!(held.key.revoked().is_none());
        ai.ai_close(&epoch, id, Take::Yes).unwrap();
        assert_eq!(held.key.revoked(), Some(Reason::Taken));
        assert!(ai.ai_list().unwrap().1.is_empty());
    }

    #[test]
    fn a_lock_leaves_ai_held_terminals_even_with_access_while_locked() {
        let (registry, _phone, held, _process) = held_by_a_phone();
        let id = held.key.terminal;
        let ai = registry.ai_handle().lease("ai", "Claude").unwrap();
        let (epoch, _) = ai.ai_list().unwrap();
        ai.ai_write(&epoch, id, b"x", Take::Yes, soon()).unwrap();
        registry.workspace_changed(WorkspaceState { locked: true, ..WorkspaceState::READY }, true);
        assert!(!registry.status()[0].attached);
        assert!(matches!(ai.ai_list(), Err(AiError::Refused(Reason::Locked))));
        assert!(matches!(ai.ai_open(None), Err(AiError::Refused(Reason::Locked))));
        assert!(matches!(ai.ai_write(&epoch, id, b"x", Take::Yes, soon()), Err(AiError::Refused(Reason::Locked))));
    }

    #[test]
    fn recent_input_guards_each_attachment_until_ten_seconds_or_force() {
        for (elapsed, mode, refused) in [
            (9_999, OpenMode::Choose, true), (10_000, OpenMode::Choose, false), (100, OpenMode::Force, false),
        ] {
            let now = Instant::now();
            let (mut state, _) = opened(now);
            let key = key(&state, "one");
            register(&mut state, "two");
            state.record_input(&key, now);
            let choose = |state: &mut State, holder: Holder, identity: Attacher, mode, at| {
                state.attach(&holder, &identity, Selection::Id { id: 1, mode }, (at, UNIX_EPOCH),
                    Arc::new(|| {}), || panic!("unexpected shell")).map(|attached| attached.map(|(key, _, _)| key))
            };
            let at = now + Duration::from_millis(elapsed);
            let result = choose(&mut state, Holder::Pane(1), Attacher::Here, mode, at);
            if refused {
                assert!(matches!(result, Err(AttachError::Typing(name)) if name == "Phone"));
                assert!(key.revoked().is_none());
                continue;
            }
            let local = result.unwrap().unwrap();
            assert_eq!(key.revoked(), Some(Reason::Taken));
            state.record_input(&key, at);
            state.record_input(&local, at);
            assert!(matches!(choose(&mut state, desk("two"), device("Laptop", "cred2"), OpenMode::Choose, at),
                Err(AttachError::Typing(name)) if name == Attacher::Here.name()));
            let later = at + Duration::from_secs(10);
            let browser = choose(&mut state, desk("two"), device("Laptop", "cred2"), OpenMode::Choose, later).unwrap().unwrap();
            state.record_input(&local, later);
            assert!(choose(&mut state, Holder::Pane(1), Attacher::Here, OpenMode::Choose, later).unwrap().is_some());
            assert_eq!(browser.revoked(), Some(Reason::Taken));
        }
    }

    #[cfg(windows)]
    #[test]
    fn runtime_replay_keeps_read_results_and_later_alerts_separate() {
        use super::super::runtime::{ReadMarks, Record, Runtime};
        let runtime = Runtime::new();
        let process = Arc::new(Mutex::new(Process::default()));
        let mut opened = runtime.open([0; 16], || Ok(OpenedPty {
            pty: Box::new(FakePty(process.clone(), None)), directory: std::env::current_dir()?,
        })).unwrap();
        let (events, _rx) = crate::platform::pty::test_events();
        opened.pty.listen(events).unwrap();
        let done = b"\x1b]7501;state=done:app=codex\x07\x07";
        process.lock().unwrap().emit(PtyEvent::Bytes(done.to_vec(), None));
        let seen = done.len() as u64;
        opened.pty.metadata(Record {
            id: 1, number: 1, since: 1, joined: 1, name: None, device: None,
            assignment: Assignment::Inherit, holder_rev: 1, read: ReadMarks { seen, cleared: seen },
        })(false).unwrap();
        drop(opened);
        process.lock().unwrap().emit(PtyEvent::Bytes(b"later\x07".to_vec(), None));

        let (record, token, opened) = runtime.recover().shells.pop().unwrap();
        let (wake, ready) = mpsc::sync_channel(2);
        let mut shell = Shell::new(opened, wake, Arc::default(), token).unwrap();
        shell.read = record.read;
        for bell in [false, true] {
            ready.recv_timeout(Duration::from_secs(5)).unwrap();
            shell.output(FRAME, |_| Ok(true)).unwrap();
            assert_eq!(shell.presentation.bell, bell);
            assert!(!shell.status.progress().unwrap().unread);
        }
    }

    #[test]
    fn attaching_for_replay_does_not_acknowledge_unseen_output() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let lease = registry.admit("browser".into(), "Phone".into(), "cred".into());
        let attach = |selection| lease.attach(selection, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
        let first = attach(Selection::New);
        let id = first.key.terminal;
        lease.with_shell(&first.key, |shell, _| {
            shell.status.report("state=done:app=codex");
            ((), None)
        }).unwrap();
        lease.detach(&first.key, Release::Explicit(Reason::Left));
        let next = attach(Selection::Id { id, mode: OpenMode::Choose });
        let unread = || lease.with_shell(&next.key, |shell, _| (shell.status.progress().unwrap().unread, None)).unwrap();
        assert!(unread());
        lease.seen(id);
        assert!(!unread());
    }

    #[test]
    fn earlier_replay_can_reopen_a_released_terminal_with_a_bound_pane() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let browser = registry.admit("browser".into(), "Phone".into(), "cred".into());
        let local = registry.local_handle().lease(WorkspaceState::READY.user.unwrap()).unwrap();
        let attach = |lease: &Lease, selection| lease.attach(selection, 24, 80, Arc::new(|| {}), false, None).unwrap();
        let pane = attach(&local, Selection::New).unwrap();
        let id = pane.key.terminal;
        let first = attach(&browser, Selection::Id { id, mode: OpenMode::Choose }).unwrap();
        let reopen = Selection::Id { id, mode: OpenMode::Earlier(first.key.holder_rev + 1) };
        browser.detach(&first.key, Release::Explicit(Reason::Left));
        assert!(attach(&browser, Selection::Id { id, mode: OpenMode::Return }).is_none());
        let earlier = attach(&browser, reopen).unwrap();
        assert!(earlier.replay.is_some());
        browser.detach(&earlier.key, Release::Explicit(Reason::Left));
        let current = attach(&local, Selection::Id { id, mode: OpenMode::Return }).unwrap();
        assert!(attach(&browser, Selection::Id { id, mode: OpenMode::Earlier(earlier.key.holder_rev + 1) }).is_none());
        assert!(current.key.revoked().is_none());
    }

    #[test]
    fn reopening_starts_a_shell_for_each_remembered_terminal_once() {
        use super::super::reopen::{self, Entry, Snapshot};
        let dir = std::env::temp_dir().join(format!("deskway-reopen-registry-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("host.json"), r#"{"server":"https://s.example","id":"H1","token":"t","name":"","reopen_terminals":true}"#).unwrap();
        let user = WorkspaceState::READY.user.unwrap();
        let entry = |name: Option<&str>| Entry { dir: dir.clone(), shell: None, assignment: Assignment::Inherit, name: name.map(str::to_owned) };
        reopen::save(&dir, &Snapshot { user: reopen::person(user), terminals: vec![entry(Some("Logs")), entry(None)] }).unwrap();
        let (control, _) = Waker::default().channel();
        let (settings, _) = Settings::start(dir.clone(), &crate::config::Config::load_from(&dir).unwrap(), None, control);
        let (updates, _) = Waker::default().channel();
        let registry = Registry::guarded(Arc::new(|_, _| Some(BrowserPtys::testing(|_, _| Ok(fake_pty())))),
            #[cfg(windows)] None, Some(Arc::new(settings)), Arc::new(|| WorkspaceState::READY), WorkspaceState::READY, false, updates);
        let deadline = Instant::now() + Duration::from_secs(5);
        while registry.status().len() < 2 && Instant::now() < deadline { thread::sleep(Duration::from_millis(20)); }
        let mut state = registry.shared.state.lock().unwrap();
        let kept: Vec<_> = state.terminals.values().collect();
        assert_eq!(kept.iter().map(|kept| (kept.number, kept.custom_name.as_deref())).collect::<Vec<_>>(), [(1, Some("Logs")), (2, None)]);
        assert!(kept.iter().all(|kept| kept.available().is_some() && matches!(kept.last, Attacher::Here)));
        let (prefix, offset) = kept[0].shell.replay.start(usize::MAX);
        let replay = kept[0].shell.replay.parts(&prefix, offset).concat();
        assert!(String::from_utf8_lossy(&replay).contains(&t("terminal.reopened")), "the separator comes first");
        assert!(state.reopen_checked);
        // Shells ending (the computer shutting down) do not shrink the list at once.
        let start = Instant::now();
        registry.shared.remember(&mut state, start);
        state.terminals.pop_first();
        registry.shared.remember(&mut state, start);
        assert_eq!(reopen::load(&dir).unwrap().terminals.len(), 2);
        registry.shared.remember(&mut state, start + SHRINK_DELAY);
        assert_eq!(reopen::load(&dir).unwrap().terminals.len(), 1);
        drop(state);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn attention_follows_the_program_and_hides_while_the_local_pane_has_focus() {
        use wire::types::Attention;
        let (mut state, _) = opened(Instant::now());
        state.workspace = Some(WorkspaceState::READY);
        let attention = |state: &State| state.status()[0].attention;
        assert_eq!(attention(&state), None);
        let kept = state.terminals.get_mut(&1).unwrap();
        kept.shell.status.report("state=blocked:kind=question:app=codex");
        assert_eq!(attention(&state), Some(Attention::Waiting));
        let kept = state.terminals.get_mut(&1).unwrap();
        kept.pane = Some(PaneBinding { id: 1, notify: Arc::new(|| {}), focused: true });
        assert_eq!(attention(&state), None);
        // A locked screen can keep the pane focused while nobody looks.
        state.workspace = Some(WorkspaceState { locked: true, ..WorkspaceState::READY });
        assert_eq!(attention(&state), Some(Attention::Waiting));
        state.workspace = Some(WorkspaceState::READY);
        let kept = state.terminals.get_mut(&1).unwrap();
        kept.pane.as_mut().unwrap().focused = false;
        kept.shell.status.report("state=error:app=codex");
        assert_eq!(attention(&state), Some(Attention::Failed));
        state.terminals.get_mut(&1).unwrap().shell.status.acknowledge();
        assert_eq!(attention(&state), None);
    }

    #[test]
    fn a_release_or_grace_deadline_wakes_the_bound_pane() {
        for explicit in [true, false] {
            let now = Instant::now();
            let (mut state, _) = opened(now);
            let (wake, ready) = mpsc::sync_channel(1);
            state.terminals.get_mut(&1).unwrap().pane = Some(PaneBinding {
                id: 1, notify: Arc::new(move || { let _ = wake.try_send(()); }), focused: false,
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
        assert_eq!(lease.while_admitted(|| registry.shared.state.try_lock().is_err()), Some(true));
        registry.end("first", Release::Explicit(Reason::Taken));
        registry.admit("next".into(), "browser".into(), "device".into());
        assert_eq!(lease.while_admitted(|| panic!("lost the seat")), None::<()>);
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
            assert!(local.status(user).unwrap().1.iter().all(|t| t.row.status.cred.is_none()));

            if exiting {
                let process = processes.try_recv().unwrap();
                let mut process = process.lock().unwrap();
                process.emit(PtyEvent::Bytes(b"last output".to_vec(), None));
                process.exit(17);
            }
            let result = to.attach(Selection::Id { id, mode: if take { OpenMode::Choose } else { OpenMode::Return } }, 24, 80, Arc::new(|| {}), false, None).unwrap();
            assert_eq!(result.is_some(), take);
            if let Some(result) = result {
                let status = registry.status();
                let taken = status.iter().find(|t| t.id == id).unwrap();
                let left = status.iter().find(|t| t.id == second.key.terminal).unwrap();
                assert_eq!((taken.attached, taken.here), (true, (!from_here).then_some(true)));
                assert_eq!((left.attached, left.here), (true, (!from_here).then_some(true)));
                assert!(result.replay.is_some());
                assert_eq!(ready.recv_timeout(Duration::from_secs(2)), Ok(()));
                assert_eq!(first.key.revoked(), Some(Reason::Taken));
                assert_eq!(second.key.revoked(), None);
                assert!(from.with_shell(&first.key, |_, _| ((), None)).is_none());
                assert!(from.terminate(&first.key).is_none());
                assert!(from.with_shell(&first.key, |_, _| ((), Some(Closed::Person))).is_none());
                from.detach(&first.key, Release::Explicit(Reason::Left));
                assert_eq!(to.with_shell(&result.key, |_, _| ((), None)), Some(()));
                if exiting {
                    assert_eq!(to.with_shell(&result.key, |shell, _| {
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
                assert_eq!(from.with_shell(&first.key, |_, _| ((), None)), Some(()));
                assert_eq!(to.with_shell(&second.key, |_, _| ((), None)), Some(()));
            }
            assert!(desk.is_admitted());
        }
    }

    #[test]
    fn locked_access_only_applies_to_admitted_browsers_of_the_current_user() {
        let locked = WorkspaceState { user: Some(15), locked: true };
        let (updates, _) = Waker::default().channel();
        let native = Arc::new(Mutex::new(locked));
        let access = native.clone();
        let registry = Registry::test_guarded(Arc::new(|_, _, _| Ok(fake_pty())),
            Arc::new(move || *access.lock().unwrap()), locked, false, updates);
        let lease = registry.admit_user("one".into(), "Phone".into(), "login".into(), 15);
        let state = native.clone();
        let browser = crate::workspace::local_browser(
            crate::platform::shells::BrowserPtys::testing(|_, _| Ok(fake_pty())),
            Arc::new(move || *state.lock().unwrap()),
        );
        let files = || (browser.bind)(15, lease.unlocked());
        assert_eq!(lease.workspace_access(), Some(Reason::Locked));
        assert!(files().is_none());
        registry.workspace_changed(locked, true);
        assert!(files().is_some());
        assert_eq!(lease.workspace_access(), None);
        assert!(lease.unlocked());
        assert!(registry.local_handle().lease(15).is_none());
        let pane = lease.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
        registry.workspace_changed(locked, false);
        assert!(files().is_none());
        assert_eq!(lease.workspace_access(), Some(Reason::Locked));
        assert!(!lease.is_admitted());
        assert!(pane.key.revoked().is_some());
        registry.workspace_changed(locked, true);
        *native.lock().unwrap() = WorkspaceState { user: Some(16), ..locked };
        assert!(!lease.is_admitted());
        registry.workspace_changed(WorkspaceState::NO_USER, true);
        assert_eq!(lease.workspace_access(), Some(Reason::NoUserSession));
    }

    #[cfg(desktop_host)]
    #[test]
    fn a_locked_workspace_unlock_follows_the_login_and_current_lock() {
        let locked = WorkspaceState { user: Some(15), locked: true };
        let ready = WorkspaceState { locked: false, ..locked };
        let changed_user = WorkspaceState { user: Some(16), ..locked };
        for (name, reports, revoked, shared, refusal) in [
            ("new session", &[][..], false, true, None),
            ("repeated lock report", &[locked, locked][..], false, true, None),
            ("unlock", &[ready][..], false, false, None),
            ("unlock and relock", &[ready, locked][..], false, false, Some(Reason::Locked)),
            ("no user", &[WorkspaceState::NO_USER][..], false, false, Some(Reason::NoUserSession)),
            ("returning user", &[WorkspaceState::NO_USER, locked][..], false, false, Some(Reason::Locked)),
            ("different user", &[changed_user][..], false, false, Some(Reason::Locked)),
            ("revoked login", &[][..], true, false, Some(Reason::Locked)),
        ] {
            let (updates, _) = crate::wake::Waker::default().channel();
            let native = Arc::new(Mutex::new(locked));
            let access = native.clone();
            let mut registry = Registry::test_guarded(
                Arc::new(|_, _, _| Ok(fake_pty())), Arc::new(move || *access.lock().unwrap()), locked, false, updates,
            );
            let admit = |id: &str, login: &str| {
                let user = native.lock().unwrap().user.unwrap();
                registry.admit_user(id.into(), id.into(), login.into(), user)
            };
            let first = admit("first", "phone");
            let connected = admit("connected", "phone");
            let other = admit("other device", "laptop");
            let racing = admit("checking", "tablet");
            let mut check = first.unlock_check().unwrap();
            let late = racing.unlock_check().unwrap();
            check.user += 1;
            assert!(!first.grant_unlock(check), "{name}");
            assert!(first.grant_unlock(first.unlock_check().unwrap()), "{name}");
            assert!(first.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().is_some(), "{name}");
            assert!(connected.is_admitted(), "{name}");
            assert!(registry.local_handle().lease(15).is_none(), "{name}");
            assert_eq!(other.workspace_access(), Some(Reason::Locked), "{name}");
            assert!(other.grant_unlock(other.unlock_check().unwrap()), "{name}");

            let unbound = admit("no login", "");
            assert!(unbound.grant_unlock(unbound.unlock_check().unwrap()), "{name}");
            assert!(!admit("another session without a login", "").is_admitted(), "{name}");
            registry.end("no login", Release::Lost(Instant::now()));
            assert!(!admit("no login", "").is_admitted(), "{name}");
            registry.end("first", Release::Lost(Instant::now()));

            for &next in reports {
                *native.lock().unwrap() = next;
                registry.workspace_changed(next, false);
            }
            if revoked {
                registry.end("connected", Release::Explicit(Reason::Ended));
                registry.retain_unlocks(|login| login != "phone");
                assert!(other.is_admitted(), "{name}");
            } else {
                assert_eq!(connected.unlocked(), shared, "{name}");
                assert_eq!(connected.is_admitted(), refusal.is_none(), "{name}");
            }
            assert_eq!(racing.grant_unlock(late), reports.iter().all(|&state| state == locked), "{name}");
            let next = if refusal == Some(Reason::NoUserSession) { connected } else { admit("after", "phone") };
            assert_eq!(next.workspace_access(), refusal, "{name}");
            assert_eq!(next.unlocked(), shared, "{name}");
            registry.stop();
            assert!(!next.unlocked(), "{name}");
            assert!(!racing.grant_unlock(late), "{name}");
        }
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
        registry.workspace_changed(WorkspaceState::NO_USER, false);
        assert!(!lease.pane_output_allowed());
        registry.workspace_changed(WorkspaceState::READY, false);
        assert!(lease.pane_output_allowed());
        *live.lock().unwrap() = WorkspaceState::NO_USER;
        assert!(!lease.pane_output_allowed());
    }

    #[test]
    fn browser_revocation_keeps_here_attached_and_workspace_changes_revoke_it() {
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
            let second = desk.attach(Selection::New, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
            assert_ne!(first.key.terminal, second.key.terminal);
            registry.end("one", Release::Explicit(Reason::Taken));
            assert!(desk.with_shell(&second.key, |_, _| ((), None)).is_none());
            assert_eq!(here.with_shell(&first.key, |_, _| ((), None)), Some(()));
            registry.workspace_changed(next, false);
            assert!(here.with_shell(&first.key, |_, _| ((), None)).is_none());
            assert!(first.key.revoked().is_some());
            assert_eq!(registry.status().len(), remaining);
        }
    }

    #[test]
    fn a_displaced_stream_reports_that_it_was_taken() {
        let (updates, _) = Waker::default().channel();
        let registry = Registry::new(|_, _| Ok(fake_pty()), updates);
        let mut terminal = Terminal::new(registry.admit("one".into(), "Phone".into(), "cred".into()), || {});
        terminal.open(24, 80, Selection::New, None);
        let local = registry.local_handle();
        let here = local.lease(local.user().unwrap()).unwrap();
        assert!(here.attach(Selection::Id { id: 1, mode: OpenMode::Choose }, 24, 80, Arc::new(|| {}), false, None).unwrap().is_some());

        terminal.message(true, false, br#"{"t":"close"}"#.to_vec());
        let mut port = FakePort::default();
        while terminal.pump(&mut port).unwrap() {}
        let messages: Vec<serde_json::Value> = port.writes.iter().map(|(binary, bytes)| {
            assert!(!binary);
            serde_json::from_slice(bytes).unwrap()
        }).collect();
        assert_eq!(messages, [serde_json::json!({"t":"opened","id":1,"number":1}), serde_json::json!({"t":"detached","reason":"taken"})]);
    }

    #[test]
    fn ending_a_browser_detaches_its_shells_and_another_user_closes_them() {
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
            registry.end("one", Release::Explicit(Reason::Taken));
            let new = registry.admit("two".into(), "Laptop".into(), "other".into());
            assert!(!lease.is_admitted());
            let status = registry.status();
            assert_eq!(status.len(), 2);
            assert!(status.iter().all(|terminal| !terminal.attached && terminal.left.is_some() && terminal.name == "Phone"));
            let attachment = new.attach(Selection::Id { id: 2, mode: OpenMode::Return }, 24, 80, Arc::new(|| {}), false, None).unwrap().unwrap();
            assert_eq!(attachment.key.terminal, 2);
            state.lock().unwrap().locked = true;
            assert!(new.with_shell(&attachment.key, |_, _| ((), None)).is_none());
            registry.end("two", Release::Explicit(Reason::Locked));
            assert_eq!(registry.status()[0].name, "Laptop");
            assert!(processes.iter().all(|process| process.lock().unwrap().drops == 0));
            for &gap in gaps {
                *state.lock().unwrap() = gap;
                registry.workspace_changed(gap, false);
                assert_eq!(registry.status().len(), 2);
            }
            *state.lock().unwrap() = next;
            registry.workspace_changed(next, false);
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
            let target = if id == "live" { Selection::New } else { Selection::Id { id: 1, mode: OpenMode::Return } };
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
            assert_eq!(port.writes, [(false, br#"{"t":"opened","id":1,"number":1}"#.to_vec())]);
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
    fn terminal_selection_returns_a_detached_id_and_refuses_an_attached_id() {
        let now = Instant::now();
        let (mut state, _) = opened(now);
        open_fake(&mut state, now + Duration::from_secs(1));
        for (step, detached, target, expected) in [
            (2, None, Selection::Id { id: 2, mode: OpenMode::Return }, None),
            (3, Some(1), Selection::Id { id: 1, mode: OpenMode::Return }, Some(1)),
            (5, Some(2), Selection::Id { id: 2, mode: OpenMode::Return }, Some(2)),
        ] {
            let at = now + Duration::from_secs(step);
            if let Some(id) = detached {
                state.detach(id, Release::Explicit(Reason::Left), at - Duration::from_secs(1), UNIX_EPOCH, None);
            }
            let attachment = state.attach(&desk("one"), &device("Phone", "cred1"), target, (at, UNIX_EPOCH), Arc::new(|| {}), || panic!("unexpected shell"))
                .unwrap().map(|(key, _, _)| key.terminal);
            assert_eq!(attachment, expected);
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
                    id: 1, number: 1, since: 100, name: "Phone".into(), cred: Some("cred1".into()), attached: false, left: Some(123), here: None, attention: None,
                }));
                assert!(state.terminate(&old).is_none());
                let (_, other) = open_fake(&mut state, now + Duration::from_secs(1));
                let later = Duration::from_secs(2);
                assert!(state.end_session("one", Release::Explicit(Reason::Left), now + later, wall + later));
                assert!(!state.end_session("one", Release::Lost(now), now + later, wall + later));
                (1, first, other)
            } else {
                let (id, process) = open_fake(&mut state, now + Duration::from_secs(1));
                (id, process, first)
            };
            let attached = (!detached).then(|| {
                let Place::Attached { key, .. } = &state.terminals[&id].place else { unreachable!() };
                key.clone()
            });
            match why {
                Closed::Exit(code) if detached => {
                    process.lock().unwrap().exit(code);
                    state.drain_left(now);
                }
                Closed::Exit(code) => {
                    process.lock().unwrap().exit(code);
                    let mut stream = Stream::new(24, 80, None);
                    let shell = state.attached(attached.as_ref().unwrap()).unwrap();
                    let (_, exit) = stream.pump(shell, 0, |_, _| Ok(true)).unwrap();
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
            assert!(held_by(&state, "one").is_some());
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
            terminal.negotiate(true, gzip);
            terminal.message(true, false, serde_json::to_vec(&Msg::Open {
                rows: 24, cols: 80, id: Some(id), new: None, take: None, force: None, holder_rev: None, group: None, dir: None, replay_limit,
            }).unwrap());
            if wrapped {
                let key = terminal.attachment.as_ref().unwrap();
                terminal.lease.with_shell(key, |shell, _| {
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
                id: Some(id), number: 1, replay: Some(replay.len()), encoding,
                truncated: replay_limit.filter(|&limit| limit < history.len()).map(|_| true),
                holder_rev: replay_limit.filter(|&limit| limit < history.len()).map(|_| 3),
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
        assert!(state.end_session("one", Release::Explicit(Reason::Taken), now, UNIX_EPOCH));
        assert!(held_by(&state, "one").is_none());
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

        register(&mut state, "two");
        assert!(state.attach(&desk("two"), &device("Laptop", "cred2"), Selection::Id { id: 99, mode: OpenMode::Return }, (now, UNIX_EPOCH), Arc::new(|| {}), || panic!("unexpected shell"))
            .unwrap().is_none());
        let (key, kept, returned) = state.attach(&desk("two"), &device("Laptop", "cred2"), Selection::Id { id: 1, mode: OpenMode::Return }, (now, UNIX_EPOCH), Arc::new(|| {}), || panic!("unexpected shell"))
            .unwrap().unwrap();
        assert_eq!(key.terminal, 1);
        assert!(returned);
        let shell = &mut kept.shell;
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
