
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

use windows::core::{w, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{HLOCAL, HWND, LPARAM, LRESULT, LocalFree, WPARAM};
use windows::Win32::Security::{EqualSid, LookupAccountNameW, LookupAccountSidW, PSID, SID_NAME_USE};
use windows::Win32::Security::Authorization::ConvertStringSidToSidW;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::*;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::platform::{Desk, WorkspaceState};
use crate::service::ipc::{self, WorkspaceIdentity};
use crate::workspace::{self, Browser, BrowserState};

fn session_id() -> Option<u32> {
    static SESSION: OnceLock<Option<u32>> = OnceLock::new();
    *SESSION.get_or_init(|| {
        let mut id = 0;
        unsafe { ProcessIdToSessionId(std::process::id(), &mut id) }.ok().map(|()| id)
    })
}

fn ordinary() -> bool {
    static ORDINARY: OnceLock<bool> = OnceLock::new();
    *ORDINARY.get_or_init(|| matches!(super::programs::token_elevation(), Ok(false))
        && !crate::service::ipc::running_as_system())
}

fn session_info(id: u32) -> Option<WTSINFOEX_LEVEL1_W> {
    let mut buf = PWSTR::null();
    let mut len = 0;
    unsafe {
        WTSQuerySessionInformationW(None, id, WTSSessionInfoEx, &mut buf, &mut len).ok()?;
        let info = if len as usize >= size_of::<WTSINFOEXW>() && !buf.is_null() {
            let info = buf.0.cast::<WTSINFOEXW>().read_unaligned();
            (info.Level == 1).then(|| info.Data.WTSInfoExLevel1)
        } else { None };
        WTSFreeMemory(buf.0.cast());
        info
    }
}

fn with_sid<T>(text: &str, read: impl FnOnce(PSID) -> Option<T>) -> Option<T> {
    let mut sid = PSID::default();
    unsafe { ConvertStringSidToSidW(&HSTRING::from(text), &mut sid) }.ok()?;
    let value = read(sid);
    let _ = unsafe { LocalFree(Some(HLOCAL(sid.0))) };
    value
}

fn own_console_user(info: &WTSINFOEX_LEVEL1_W) -> bool {
    let domain = String::from_utf16_lossy(info.DomainName.split(|&c| c == 0).next().unwrap_or_default());
    let name = String::from_utf16_lossy(info.UserName.split(|&c| c == 0).next().unwrap_or_default());
    let name = HSTRING::from(format!("{domain}\\{name}"));
    ipc::own_sid().ok().and_then(|own| with_sid(&own, |own| unsafe {
        let mut sid_len = 0;
        let mut domain_len = 0;
        let mut use_kind = SID_NAME_USE::default();
        let _ = LookupAccountNameW(PCWSTR::null(), &name, None, &mut sid_len, None, &mut domain_len, &mut use_kind);
        if sid_len == 0 { return None; }
        let mut sid = vec![0u32; (sid_len as usize).div_ceil(4)];
        let mut domain = vec![0u16; domain_len as usize];
        let sid = PSID(sid.as_mut_ptr().cast());
        LookupAccountNameW(PCWSTR::null(), &name, Some(sid), &mut sid_len,
            Some(PWSTR(domain.as_mut_ptr())), &mut domain_len, &mut use_kind).ok()?;
        Some(EqualSid(own, sid).is_ok())
    })).unwrap_or(false)
}

fn account_name(identity: &WorkspaceIdentity) -> Option<(String, String)> {
    with_sid(identity.sid(), |sid| unsafe {
        let (mut name_len, mut domain_len) = (0, 0);
        let mut use_kind = SID_NAME_USE::default();
        let _ = LookupAccountSidW(PCWSTR::null(), sid, None, &mut name_len, None, &mut domain_len, &mut use_kind);
        if name_len == 0 { return None; }
        let mut name = vec![0u16; name_len as usize];
        let mut domain = vec![0u16; domain_len as usize];
        LookupAccountSidW(PCWSTR::null(), sid, Some(PWSTR(name.as_mut_ptr())), &mut name_len,
            Some(PWSTR(domain.as_mut_ptr())), &mut domain_len, &mut use_kind).ok()?;
        let name = String::from_utf16(&name[..name_len as usize]).ok()?;
        let domain = String::from_utf16(&domain[..domain_len as usize]).ok()?;
        (!name.trim().is_empty()).then_some((name, domain))
    })
}

pub(crate) struct ConsoleVerifier {
    snapshot: Box<dyn Fn() -> (WorkspaceState, Option<WorkspaceIdentity>) + Send + Sync>,
}

impl ConsoleVerifier {
    pub(crate) fn new(snapshot: impl Fn() -> (WorkspaceState, Option<WorkspaceIdentity>) + Send + Sync + 'static) -> Self {
        Self { snapshot: Box::new(snapshot) }
    }

    fn locked_identity(&self, user: u64) -> Option<WorkspaceIdentity> {
        let (state, identity) = (self.snapshot)();
        identity.filter(|_| state.locked && state.user == Some(user))
    }

    fn still_locked(&self, user: u64, identity: &WorkspaceIdentity) -> bool {
        self.locked_identity(user).is_some_and(|current| current.matches(identity))
    }
}

impl workspace::unlock::Verifier for ConsoleVerifier {
    fn account(&self, user: u64) -> Option<String> {
        let identity = self.locked_identity(user)?;
        let (name, _) = account_name(&identity)?;
        self.still_locked(user, &identity).then_some(name)
    }

    fn verify(&self, user: u64, password: &str) -> Option<workspace::unlock::Verification> {
        use windows::Win32::Foundation::{CloseHandle, ERROR_LOGON_FAILURE, HANDLE};
        use windows::Win32::Security::{LogonUserW, LOGON32_LOGON_INTERACTIVE, LOGON32_PROVIDER_DEFAULT};
        use workspace::unlock::Verification;
        use zeroize::Zeroizing;

        let identity = self.locked_identity(user)?;
        let (name, domain) = account_name(&identity)?;
        if !self.still_locked(user, &identity) { return None; }
        let password = Zeroizing::new(password.encode_utf16().chain([0]).collect::<Vec<_>>());
        let mut token = HANDLE::default();
        let result = unsafe {
            LogonUserW(&HSTRING::from(name.as_str()), &HSTRING::from(domain.as_str()), PCWSTR(password.as_ptr()),
                LOGON32_LOGON_INTERACTIVE, LOGON32_PROVIDER_DEFAULT, &mut token)
        };
        drop(password);
        let outcome = match result {
            Ok(()) => {
                let verified = ipc::token_sid(token).is_ok_and(|actual| actual == identity.sid());
                let _ = unsafe { CloseHandle(token) };
                if verified { Verification::Verified } else { Verification::Unavailable }
            }
            Err(error) if error.code() == ERROR_LOGON_FAILURE.to_hresult() => Verification::Wrong,
            Err(_) => Verification::Unavailable,
        };
        Some(if self.still_locked(user, &identity) { outcome } else { Verification::Unavailable })
    }
}

pub fn current() -> WorkspaceState {
    let Some(id) = session_id() else { return WorkspaceState::NO_USER; };
    if !ordinary() {
        return WorkspaceState::NO_USER;
    }
    let console = unsafe { WTSGetActiveConsoleSessionId() };
    if console != id && console != u32::MAX {
        return WorkspaceState::NO_USER;
    }
    static LOGON: OnceLock<u64> = OnceLock::new();
    let info = session_info(id);
    if LOGON.get().is_none() {
        if let Some(info) = info.as_ref().filter(|info| info.UserName[0] != 0 && info.LogonTime > 0) {
            if own_console_user(info) {
                let _ = LOGON.set(info.LogonTime as u64);
            }
        }
    }
    classify(id, console, LOGON.get().copied(), info.as_ref().map(|info| {
        let logon = (info.UserName[0] != 0 && info.LogonTime > 0).then_some(info.LogonTime as u64);
        let unlocked = console == id && info.SessionFlags == WTS_SESSIONSTATE_UNLOCK as i32
            && super::desktop::input() == Desk::Default;
        (logon, unlocked)
    }))
}

fn classify(id: u32, console: u32, user: Option<u64>, status: Option<(Option<u64>, bool)>) -> WorkspaceState {
    if (console != id && console != u32::MAX) || user.is_none() {
        return WorkspaceState::NO_USER;
    }
    match status {
        Some((logon, _)) if logon != user => WorkspaceState::NO_USER,
        _ => WorkspaceState { user, locked: console != id || !status.is_some_and(|(_, unlocked)| unlocked) },
    }
}

pub fn sweep_user_files() {
    if current().refusal(false).is_none() {
        workspace::sweep_user_files(&|| current().refusal(false).is_none());
    }
}

pub fn browser(test_lock: Option<PathBuf>, powershell_init: Option<String>) -> Browser {
    let profile = test_lock.as_ref().and_then(|lock| lock.parent().map(std::path::Path::to_path_buf))
        .or_else(super::interactive_profile);
    let state = Arc::new(move || {
        let mut state = current();
        if test_lock.as_ref().is_some_and(|path| std::fs::read_to_string(path).is_ok_and(|s| s.trim() == "locked")) {
            state.locked = true;
        }
        state
    });
    let current = state.clone();
    let ptys = super::programs::browser_shells(profile, powershell_init, Arc::new(move |unlocked| current().refusal_with_unlock(false, unlocked).is_none()));
    workspace::local_browser(ptys, state)
}

thread_local! {
    static CHANGED: std::cell::RefCell<Option<Box<dyn FnMut(WatchEvent)>>> = const { std::cell::RefCell::new(None) };
}

const WM_WORKSPACE_USE: u32 = WM_APP;
const DESKTOP_TIMER: usize = 1;

// A secure prompt can close without a WTS event. Recheck it even if the last attachment
// has gone away, then stop polling once the idle workspace is available again.
fn poll_interval(in_use: bool, state: WorkspaceState) -> u32 {
    if in_use { 100 } else if state.locked && state.user.is_some() { 1000 } else { 0 }
}

enum WatchEvent {
    Timer,
    Session(Option<u32>),
    Activity(bool),
}

fn check(event: WatchEvent) {
    CHANGED.with(|slot| {
        if let Some(changed) = slot.borrow_mut().as_mut() { changed(event); }
    });
}

/// The user worker is in use while answering a request or holding an open browser resource.
#[derive(Default)]
pub struct WorkspaceActivity {
    state: Mutex<UseState>,
}

#[derive(Default)]
struct UseState {
    count: usize,
    changed: Option<Box<dyn Fn(bool) + Send>>,
}

impl UseState {
    fn set_count(&mut self, count: usize) {
        let was_in_use = self.count != 0;
        self.count = count;
        let in_use = count != 0;
        if was_in_use != in_use {
            if let Some(changed) = &self.changed { changed(in_use); }
        }
    }
}

impl WorkspaceActivity {
    pub fn begin(self: &Arc<Self>) -> WorkspaceUse {
        let mut state = self.state.lock().unwrap();
        let count = state.count + 1;
        state.set_count(count);
        WorkspaceUse(self.clone())
    }

    pub(crate) fn watch(&self, changed: impl Fn(bool) + Send + 'static) -> bool {
        let mut state = self.state.lock().unwrap();
        state.changed = Some(Box::new(changed));
        state.count != 0
    }
}

pub struct WorkspaceUse(Arc<WorkspaceActivity>);

impl Drop for WorkspaceUse {
    fn drop(&mut self) {
        let mut state = self.0.state.lock().unwrap();
        let count = state.count - 1;
        state.set_count(count);
    }
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_TIMER if wparam.0 == DESKTOP_TIMER => check(WatchEvent::Timer),
        WM_WTSSESSION_CHANGE => {
            check(WatchEvent::Session((session_id() == Some(lparam.0 as u32)).then_some(wparam.0 as u32)));
        }
        _ => return unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
    LRESULT(0)
}

pub struct WorkspaceWatch {
    thread: u32,
    activity: Option<Arc<WorkspaceActivity>>,
}

impl WorkspaceWatch {
    /// WTS covers lock and sign-in transitions. The input desktop is also sampled for secure
    /// prompts, which do not generate a WTS lock event.
    pub fn start(state: Arc<BrowserState>, mut changed: impl FnMut(WorkspaceState) + Send + 'static) -> std::io::Result<Self> {
        let mut previous = None;
        Self::watch(move || state(), None, move |next| {
            if Some(next) != previous {
                previous = Some(next);
                changed(next);
            }
        })
    }

    pub fn for_worker(activity: Arc<WorkspaceActivity>, changed: impl FnMut(WorkspaceState) + Send + 'static) -> std::io::Result<Self> {
        Self::watch(current, Some(activity), changed)
    }

    fn watch(
        state: impl Fn() -> WorkspaceState + Send + 'static,
        activity: Option<Arc<WorkspaceActivity>>,
        mut changed: impl FnMut(WorkspaceState) + Send + 'static,
    ) -> std::io::Result<Self> {
        let (ready, thread) = std::sync::mpsc::channel();
        let watched = activity.clone();
        std::thread::Builder::new().name("workspace-watch".into()).spawn(move || unsafe {
            let instance = GetModuleHandleW(None).unwrap_or_default();
            let class = WNDCLASSW {
                lpfnWndProc: Some(proc), hInstance: instance.into(),
                lpszClassName: w!("DeskwayWorkspaceWatch"), ..Default::default()
            };
            RegisterClassW(&class);
            let Ok(hwnd) = CreateWindowExW(WINDOW_EX_STYLE(0), w!("DeskwayWorkspaceWatch"), w!(""),
                WS_OVERLAPPED, 0, 0, 0, 0, None, None, Some(instance.into()), None) else { return; };
            let registered = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION).is_ok();
            let thread = GetCurrentThreadId();
            let worker = watched.is_some();
            // Without WTS notifications, poll continuously for lock and sign-in changes.
            let initially_in_use = !registered || watched.is_none_or(|activity| activity.watch(move |in_use| {
                let _ = PostThreadMessageW(thread, WM_WORKSPACE_USE, WPARAM(usize::from(in_use)), LPARAM(0));
            }));
            let mut in_use = false;
            let mut interval = 0;
            CHANGED.with(|slot| *slot.borrow_mut() = Some(Box::new(move |event| {
                let session = match event {
                    WatchEvent::Timer if interval == 0 => return,
                    WatchEvent::Timer => None,
                    WatchEvent::Session(event) => event,
                    WatchEvent::Activity(active) => {
                        in_use = active;
                        None
                    }
                };
                // Pausing a locked workspace releases resources. That changes polling, never access.
                let mut next = state();
                match session {
                    Some(WTS_SESSION_LOCK) => next.locked = true,
                    // The desktop read may already see the next lock.
                    Some(WTS_SESSION_UNLOCK) if next.locked && next.user.is_some() => {
                        changed(WorkspaceState { locked: false, ..next });
                    }
                    Some(WTS_SESSION_LOGOFF) => next = WorkspaceState::NO_USER,
                    Some(WTS_CONSOLE_DISCONNECT) if worker => next = WorkspaceState::NO_USER,
                    _ => {}
                }
                let wanted = poll_interval(in_use, next);
                if interval != wanted {
                    interval = wanted;
                    if interval == 0 {
                        let _ = KillTimer(Some(hwnd), DESKTOP_TIMER);
                    } else {
                        SetTimer(Some(hwnd), DESKTOP_TIMER, interval, None);
                    }
                }
                changed(next);
            })));
            check(WatchEvent::Activity(initially_in_use));
            let _ = ready.send(thread);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                if msg.message == WM_WORKSPACE_USE {
                    check(WatchEvent::Activity(msg.wParam.0 != 0));
                } else {
                    DispatchMessageW(&msg);
                }
            }
            if registered { let _ = WTSUnRegisterSessionNotification(hwnd); }
            let _ = DestroyWindow(hwnd);
        })?;
        thread.recv().map(|thread| Self { thread, activity }).map_err(std::io::Error::other)
    }
}

#[cfg(test)]
#[test]
fn console_account_requires_the_current_locked_sign_in() {
    use workspace::unlock::Verifier;

    let own = WorkspaceIdentity::own().unwrap();
    let (name, domain) = account_name(&own).unwrap();
    assert!(!name.contains('\0') && !domain.contains('\0'));
    let locked = WorkspaceState { user: Some(10), locked: true };
    let snapshot = Arc::new(Mutex::new((locked, Some(own.clone()))));
    let read = snapshot.clone();
    let verifier = ConsoleVerifier::new(move || read.lock().unwrap().clone());
    assert_eq!(verifier.account(10), Some(name));
    assert!(verifier.still_locked(10, &own));
    assert!(verifier.account(11).is_none());
    for next in [(locked, None), (WorkspaceState { locked: false, ..locked }, Some(own.clone())),
        (WorkspaceState { user: Some(11), ..locked }, Some(own.clone())), (WorkspaceState::NO_USER, None)] {
        *snapshot.lock().unwrap() = next;
        assert!(!verifier.still_locked(10, &own));
    }
}

#[cfg(test)]
#[test]
fn idle_workspace_keeps_checking_a_blocked_desktop_until_it_clears() {
    let locked = WorkspaceState { locked: true, ..WorkspaceState::READY };
    assert_eq!(poll_interval(true, locked), 100);
    assert_eq!(poll_interval(false, locked), 1000);
    assert_eq!(poll_interval(false, WorkspaceState::READY), 0);
    assert_eq!(poll_interval(false, WorkspaceState::NO_USER), 0);
}

#[cfg(test)]
#[test]
fn activity_reports_the_first_and_last_resource() {
    let activity = Arc::new(WorkspaceActivity::default());
    let (tx, changes) = std::sync::mpsc::channel();
    assert!(!activity.watch(move |wanted| tx.send(wanted).unwrap()));
    let mut uses = [None, None, None];
    for (slot, active, wanted) in [
        (0, true, Some(true)),
        (1, true, None),
        (0, false, None),
        (2, true, None),
        (1, false, None),
        (2, false, Some(false)),
        (0, true, Some(true)),
        (0, false, Some(false)),
    ] {
        uses[slot] = active.then(|| activity.begin());
        assert_eq!(changes.try_recv().ok(), wanted, "slot={slot}, active={active}");
        assert!(changes.try_recv().is_err());
    }
}

#[cfg(test)]
#[test]
fn a_detached_console_preserves_only_a_live_sign_in() {
    let locked = WorkspaceState { user: Some(10), locked: true };
    for (console, info, expected) in [
        (1, Some((Some(10), true)), WorkspaceState { user: Some(10), locked: false }),
        (1, Some((Some(10), false)), locked),
        (1, None, locked),
        (u32::MAX, Some((Some(10), true)), locked),
        (u32::MAX, None, locked),
        (u32::MAX, Some((None, false)), WorkspaceState::NO_USER),
        (1, Some((Some(11), true)), WorkspaceState::NO_USER),
        (2, Some((Some(10), true)), WorkspaceState::NO_USER),
    ] {
        assert_eq!(classify(1, console, Some(10), info), expected);
    }
}

impl Drop for WorkspaceWatch {
    fn drop(&mut self) {
        if let Some(activity) = &self.activity {
            activity.state.lock().unwrap().changed = None;
        }
        let _ = unsafe { PostThreadMessageW(self.thread, WM_QUIT, WPARAM(0), LPARAM(0)) };
    }
}
