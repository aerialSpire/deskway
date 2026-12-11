//! What the person at the Mac sees.
//!
//! The Window Server's session dictionary (`CGSessionCopyCurrentDictionary`) says whether this
//! user's session is on the console and whether its screen is locked. That is the signal; no
//! guessing from the frontmost application.

use std::ptr::{null, null_mut, NonNull};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use objc2::rc::Retained;
use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass};
use objc2_app_kit::{NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceSessionDidBecomeActiveNotification, NSWorkspaceSessionDidResignActiveNotification};
use objc2_core_foundation::{CFArray, CFBoolean, CFDictionary, CFError, CFNumber, CFRetained, CFRunLoop, CFRunLoopTimer, CFString, CFType, kCFRunLoopCommonModes};
use objc2_core_graphics::CGSessionCopyCurrentDictionary;
use objc2_foundation::{NSDistributedNotificationCenter, NSNotification, NSNotificationCenter, NSNotificationSuspensionBehavior, NSObject, NSObjectProtocol, NSString, NSSystemClockDidChangeNotification, NSTimer};

use crate::platform::{unix::programs, Desk, WorkspaceState};
use crate::signal::Control;
use crate::wake::Wake;
use crate::workspace::{self, Browser};

use super::programs::cwd;

/// This session's desktop: `Default` when it is on the console and unlocked; `Winlogon` when
/// the lock screen or the login window (another user, fast user switching) is showing.
pub fn current() -> Desk {
    session().map_or(Desk::Winlogon, |session| {
        classify(flag(&session, "kCGSSessionOnConsoleKey"), screen_lock(&session, wall_time()).locked())
    })
}

fn session() -> Option<CFRetained<CFDictionary<CFString, CFType>>> {
    let session = CGSessionCopyCurrentDictionary()?;
    // The session dictionary is keyed by CFString.
    Some(unsafe { CFRetained::cast_unchecked(session) })
}

fn flag(session: &CFDictionary<CFString, CFType>, key: &str) -> bool {
    session.get(&CFString::from_str(key))
        .and_then(|value| value.downcast::<CFBoolean>().ok())
        .is_some_and(|value| value.as_bool())
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum ScreenLock {
    Unlocked,
    Delayed(f64),
    Locked,
}

impl ScreenLock {
    fn locked(self) -> bool { self == Self::Locked }
}

fn wall_time() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(f64::NAN, |elapsed| elapsed.as_secs_f64())
}

fn lock_at(marked: Result<bool, ()>, deadline: Result<Option<f64>, ()>, now: f64) -> ScreenLock {
    match (marked, deadline) {
        (Ok(_), Ok(Some(time))) if !time.is_finite() => ScreenLock::Locked,
        (Ok(false), Ok(_)) => ScreenLock::Unlocked,
        (Ok(true), Ok(Some(time))) if now < time => ScreenLock::Delayed(time),
        _ => ScreenLock::Locked,
    }
}

fn screen_lock(session: &CFDictionary<CFString, CFType>, now: f64) -> ScreenLock {
    let marked = session.get(&CFString::from_str("CGSSessionScreenIsLocked"))
        .map_or(Ok(false), |value| value.downcast::<CFBoolean>().map(|flag| flag.as_bool()).map_err(|_| ()));
    let deadline = session.get(&CFString::from_str("CGSSessionScreenLockedTime")).map(|value|
        value.downcast::<CFNumber>().ok().and_then(|number| number.as_f64()).ok_or(())).transpose();
    lock_at(marked, deadline, now)
}

fn classify(on_console: bool, locked: bool) -> Desk {
    if on_console && !locked {
        Desk::Default
    } else {
        Desk::Winlogon
    }
}

fn workspace_state() -> WorkspaceState {
    session().as_deref().map_or(WorkspaceState::NO_USER, |session| {
        workspace_for_session(session, screen_lock(session, wall_time()))
    })
}

fn workspace_for_session(session: &CFDictionary<CFString, CFType>, lock: ScreenLock) -> WorkspaceState {
    let user = session.get(&CFString::from_str("kCGSSessionUserIDKey"))
        .and_then(|value| value.downcast::<CFNumber>().ok()?.as_i64())
        .and_then(|uid| u64::try_from(uid).ok());
    let on_console = flag(session, "kCGSSessionOnConsoleKey") && flag(session, "kCGSessionLoginDoneKey");
    browser_state(user, on_console, lock.locked(), unsafe { libc::getuid() }.into())
}

fn browser_state(user: Option<u64>, on_console: bool, locked: bool, own_uid: u64) -> WorkspaceState {
    if on_console && user == Some(own_uid) {
        WorkspaceState { user, locked }
    } else {
        WorkspaceState::NO_USER
    }
}

#[link(name = "OpenDirectory", kind = "framework")]
unsafe extern "C" {
    fn ODNodeCreateWithName(allocator: *const std::ffi::c_void, session: *const CFType, node: *const CFString, error: *mut *mut CFError) -> *mut CFType;
    fn ODNodeCopyRecord(node: *const CFType, kind: *const CFString, name: *const CFString, attributes: *const CFArray, error: *mut *mut CFError) -> *mut CFType;
    fn ODRecordVerifyPassword(record: *const CFType, password: *const CFString, error: *mut *mut CFError) -> u8;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFErrorGetCode(error: *const CFError) -> isize;
}

const OD_CREDENTIALS_INVALID: isize = 5000;

pub(crate) struct ConsoleVerifier;

impl workspace::unlock::Verifier for ConsoleVerifier {
    fn account(&self, user: u64) -> Option<String> {
        let session = session()?;
        let state = workspace_for_session(&session, screen_lock(&session, wall_time()));
        if state.user != Some(user) || !state.locked { return None; }
        let name = session.get(&CFString::from_str("kCGSSessionUserNameKey"))?.downcast::<CFString>().ok()?.to_string();
        (!name.is_empty()).then_some(name)
    }

    fn verify(&self, user: u64, password: &str) -> Option<workspace::unlock::Verification> {
        use workspace::unlock::Verification;
        let account = self.account(user)?;
        let name = CFString::from_str(&account);
        let local = CFString::from_str("/Local/Default");
        let users = CFString::from_str("dsRecTypeStandard:Users");
        unsafe {
            let node = NonNull::new(ODNodeCreateWithName(null(), null(), &*local, null_mut()))?;
            let node = CFRetained::from_raw(node);
            let record = NonNull::new(ODNodeCopyRecord(&*node, &*users, &*name, null(), null_mut()))?;
            let record = CFRetained::from_raw(record);
            let password = CFString::from_str(password);
            let mut error = null_mut();
            let verified = ODRecordVerifyPassword(&*record, &*password, &mut error) != 0;
            drop(password);
            let error = NonNull::new(error).map(|error| CFRetained::from_raw(error));
            Some(if self.account(user).as_deref() != Some(account.as_str()) {
                Verification::Unavailable
            } else if verified {
                Verification::Verified
            } else if error.as_deref().is_some_and(|error| CFErrorGetCode(error) == OD_CREDENTIALS_INVALID) {
                Verification::Wrong
            } else {
                Verification::Unavailable
            })
        }
    }
}

pub(crate) fn workspace_browser(control: Wake<Control>) -> (Browser, WorkspaceWatch) {
    let browser = workspace::local_browser(
        programs::browser_shells(super::programs::DEFAULT_SHELL, std::convert::identity, cwd, |unlocked| workspace_state().refusal_with_unlock(false, unlocked).is_none()),
        Arc::new(workspace_state),
    );
    workspace::sweep_user_files(&|| !workspace_state().locked);

    (browser, WorkspaceWatch::new(control))
}

enum WorkspaceEvent { Refresh, Lock, Unlock, Resign }

struct ObserverState {
    control: Wake<Control>,
    published: Mutex<Published>,
}

#[derive(Default)]
struct Published {
    state: Option<WorkspaceState>,
    timer: Option<Retained<NSTimer>>,
}

define_class!(
    #[unsafe(super = NSObject)]
    #[ivars = ObserverState]
    struct WorkspaceObserver;

    unsafe impl NSObjectProtocol for WorkspaceObserver {}

    impl WorkspaceObserver {
        #[unsafe(method(workspaceChanged:))]
        fn changed(&self, _: &NSNotification) {
            self.refresh(WorkspaceEvent::Refresh);
        }

        #[unsafe(method(workspaceLocked:))]
        fn locked(&self, _: &NSNotification) {
            self.refresh(WorkspaceEvent::Lock);
        }

        #[unsafe(method(workspaceUnlocked:))]
        fn unlocked(&self, _: &NSNotification) {
            self.refresh(WorkspaceEvent::Unlock);
        }

        #[unsafe(method(workspaceResigned:))]
        fn resigned(&self, _: &NSNotification) {
            self.refresh(WorkspaceEvent::Resign);
        }

        #[unsafe(method(workspaceLockDeadline:))]
        fn lock_deadline(&self, _: &NSTimer) {
            self.refresh(WorkspaceEvent::Refresh);
        }
    }
);

impl WorkspaceObserver {
    fn refresh(&self, event: WorkspaceEvent) {
        let mut published = self.ivars().published.lock().unwrap();
        if let Some(timer) = published.timer.take() { AsRef::<CFRunLoopTimer>::as_ref(&*timer).invalidate(); }
        let (next, lock) = session().as_deref().map_or((WorkspaceState::NO_USER, ScreenLock::Locked), |session| {
            let lock = screen_lock(session, wall_time());
            (workspace_for_session(session, lock), lock)
        });
        if let ScreenLock::Delayed(deadline) = lock {
            if next.user.is_some() {
                let timer = unsafe { NSTimer::timerWithTimeInterval_target_selector_userInfo_repeats(
                    (deadline - wall_time()).max(0.001), self, sel!(workspaceLockDeadline:), None, false,
                ) };
                CFRunLoop::main().expect("main run loop")
                    .add_timer(Some((*timer).as_ref()), unsafe { kCFRunLoopCommonModes });
                published.timer = Some(timer);
            }
        }
        // The screen or console user may have changed again before the notification arrived.
        let reported = match event {
            WorkspaceEvent::Lock if next.user.is_some() && !matches!(lock, ScreenLock::Delayed(_)) => WorkspaceState { locked: true, ..next },
            WorkspaceEvent::Unlock => WorkspaceState { locked: false, ..next },
            WorkspaceEvent::Resign => WorkspaceState::NO_USER,
            _ => next,
        };
        for state in [reported, next] {
            if published.state != Some(state) {
                published.state = Some(state);
                let _ = self.ivars().control.send(Control::WorkspaceChanged(state));
            }
        }
    }
}

pub(crate) struct WorkspaceWatch {
    distributed: Retained<NSDistributedNotificationCenter>,
    workspace: Retained<NSNotificationCenter>,
    clock: Retained<NSNotificationCenter>,
    observer: Retained<WorkspaceObserver>,
}

impl WorkspaceWatch {
    fn new(control: Wake<Control>) -> Self {
        let distributed = NSDistributedNotificationCenter::defaultCenter();
        let workspace = NSWorkspace::sharedWorkspace().notificationCenter();
        let clock = NSNotificationCenter::defaultCenter();
        // The panel's main run loop receives distributed notifications, even while hidden.
        let observer: Retained<WorkspaceObserver> = unsafe {
            msg_send![super(WorkspaceObserver::alloc().set_ivars(ObserverState { control, published: Mutex::default() })), init]
        };
        let selector = sel!(workspaceChanged:);
        for (name, handler) in [("com.apple.screenIsLocked", sel!(workspaceLocked:)), ("com.apple.screenIsUnlocked", sel!(workspaceUnlocked:))] {
            unsafe {
                distributed.addObserver_selector_name_object_suspensionBehavior(
                    &observer, handler, Some(&NSString::from_str(name)), None, NSNotificationSuspensionBehavior::DeliverImmediately,
                );
            }
        }
        unsafe {
            for name in [NSWorkspaceSessionDidBecomeActiveNotification, NSWorkspaceDidWakeNotification] {
                workspace.addObserver_selector_name_object(&observer, selector, Some(name), None);
            }
            workspace.addObserver_selector_name_object(&observer, sel!(workspaceResigned:), Some(NSWorkspaceSessionDidResignActiveNotification), None);
            clock.addObserver_selector_name_object(&observer, selector, Some(NSSystemClockDidChangeNotification), None);
        }
        observer.refresh(WorkspaceEvent::Refresh);
        Self { distributed, workspace, clock, observer }
    }
}

impl Drop for WorkspaceWatch {
    fn drop(&mut self) {
        unsafe {
            self.distributed.removeObserver_name_object(&self.observer, None, None);
            self.workspace.removeObserver(&self.observer);
            self.clock.removeObserver(&self.observer);
        }
        if let Some(timer) = self.observer.ivars().published.lock().unwrap().timer.take() {
            AsRef::<CFRunLoopTimer>::as_ref(&*timer).invalidate();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_delay_starts_at_the_window_server_deadline() {
        use ScreenLock::*;
        let never = 100.0 + f64::from(i32::MAX);
        for (marked, deadline, now, expected) in [
            (Ok(false), Ok(None), 100.0, Unlocked),
            (Ok(true), Ok(Some(110.0)), 100.0, Delayed(110.0)),
            (Ok(true), Ok(Some(110.0)), 110.0, Locked),
            (Ok(true), Ok(Some(110.0)), 120.0, Locked),
            (Ok(true), Ok(Some(never)), 100.0, Delayed(never)),
            // Control-Command-Q records the time of the lock even with a four-hour delay.
            (Ok(true), Ok(Some(100.0)), 100.0, Locked),
            (Ok(true), Ok(None), 100.0, Locked),
            (Err(()), Ok(None), 100.0, Locked),
            (Ok(true), Err(()), 100.0, Locked),
            (Ok(false), Err(()), 100.0, Locked),
            (Ok(true), Ok(Some(f64::NAN)), 100.0, Locked),
        ] {
            assert_eq!(lock_at(marked, deadline, now), expected);
        }
    }

    #[test]
    fn only_an_unlocked_session_on_the_console_is_the_desktop() {
        use wire::types::Reason;

        for (on_console, locked, desk) in [
            (true, false, Desk::Default),
            (true, true, Desk::Winlogon),
            (false, false, Desk::Winlogon),
            (false, true, Desk::Winlogon),
        ] {
            assert_eq!(classify(on_console, locked), desk);
            let workspace = browser_state(Some(501), on_console, locked, 501);
            assert_eq!(workspace.user, on_console.then_some(501));
            let refusal = if !on_console { Some(Reason::NoUserSession) } else { locked.then_some(Reason::Locked) };
            assert_eq!(workspace.refusal(false), refusal);
            assert_eq!(browser_state(Some(502), true, locked, 501), WorkspaceState::NO_USER);
            assert_eq!(workspace.refusal(true), Some(Reason::ViewOnly));
        }
    }
}
