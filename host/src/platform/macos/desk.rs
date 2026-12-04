//! What the person at the Mac sees.
//!
//! The Window Server's session dictionary (`CGSessionCopyCurrentDictionary`) says whether this
//! user's session is on the console and whether its screen is locked. That is the signal; no
//! guessing from the frontmost application.

use std::ptr::{null, null_mut, NonNull};
use std::sync::{Arc, Mutex};

use objc2::rc::Retained;
use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass};
use objc2_app_kit::{NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceSessionDidBecomeActiveNotification, NSWorkspaceSessionDidResignActiveNotification};
use objc2_core_foundation::{CFArray, CFBoolean, CFDictionary, CFError, CFNumber, CFRetained, CFString, CFType};
use objc2_core_graphics::CGSessionCopyCurrentDictionary;
use objc2_foundation::{NSDistributedNotificationCenter, NSNotification, NSNotificationCenter, NSNotificationSuspensionBehavior, NSObject, NSObjectProtocol, NSString};

use crate::platform::{unix::programs, Desk, WorkspaceState};
use crate::signal::Control;
use crate::wake::Wake;
use crate::workspace::{self, Browser};

use super::programs::cwd;

/// This session's desktop: `Default` when it is on the console and unlocked; `Winlogon` when
/// the lock screen or the login window (another user, fast user switching) is showing.
pub fn current() -> Desk {
    session().map_or(Desk::Winlogon, |session| {
        classify(flag(&session, "kCGSSessionOnConsoleKey"), flag(&session, "CGSSessionScreenIsLocked"))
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

fn classify(on_console: bool, locked: bool) -> Desk {
    if on_console && !locked {
        Desk::Default
    } else {
        Desk::Winlogon
    }
}

fn workspace_state() -> WorkspaceState {
    session().as_deref().map_or(WorkspaceState::NO_USER, workspace_for_session)
}

fn workspace_for_session(session: &CFDictionary<CFString, CFType>) -> WorkspaceState {
    let user = session.get(&CFString::from_str("kCGSSessionUserIDKey"))
        .and_then(|value| value.downcast::<CFNumber>().ok()?.as_i64())
        .and_then(|uid| u64::try_from(uid).ok());
    let on_console = flag(session, "kCGSSessionOnConsoleKey") && flag(session, "kCGSessionLoginDoneKey");
    browser_state(user, on_console, flag(session, "CGSSessionScreenIsLocked"), unsafe { libc::getuid() }.into())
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
        let state = workspace_for_session(&session);
        if state.user != Some(user) || !state.locked { return None; }
        let name = session.get(&CFString::from_str("kCGSSessionUserNameKey"))?.downcast::<CFString>().ok()?.to_string();
        (!name.is_empty()).then_some(name)
    }

    fn verify(&self, user: u64, password: &str) -> workspace::unlock::Verification {
        use workspace::unlock::Verification;
        let Some(account) = self.account(user) else { return Verification::Unavailable; };
        let name = CFString::from_str(&account);
        let local = CFString::from_str("/Local/Default");
        let users = CFString::from_str("dsRecTypeStandard:Users");
        unsafe {
            let Some(node) = NonNull::new(ODNodeCreateWithName(null(), null(), &*local, null_mut())) else {
                return Verification::Unavailable;
            };
            let node = CFRetained::from_raw(node);
            let Some(record) = NonNull::new(ODNodeCopyRecord(&*node, &*users, &*name, null(), null_mut())) else {
                return Verification::Unavailable;
            };
            let record = CFRetained::from_raw(record);
            let password = CFString::from_str(password);
            let mut error = null_mut();
            let verified = ODRecordVerifyPassword(&*record, &*password, &mut error) != 0;
            drop(password);
            let error = NonNull::new(error).map(|error| CFRetained::from_raw(error));
            if self.account(user).as_deref() != Some(account.as_str()) {
                Verification::Unavailable
            } else if verified {
                Verification::Verified
            } else if error.as_deref().is_some_and(|error| CFErrorGetCode(error) == OD_CREDENTIALS_INVALID) {
                Verification::Wrong
            } else {
                Verification::Unavailable
            }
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

struct ObserverState {
    control: Wake<Control>,
    previous: Mutex<Option<WorkspaceState>>,
}

define_class!(
    #[unsafe(super = NSObject)]
    #[ivars = ObserverState]
    struct WorkspaceObserver;

    unsafe impl NSObjectProtocol for WorkspaceObserver {}

    impl WorkspaceObserver {
        #[unsafe(method(workspaceChanged:))]
        fn changed(&self, _: &NSNotification) {
            self.refresh(false);
        }

        #[unsafe(method(workspaceRevoked:))]
        fn revoked(&self, _: &NSNotification) {
            self.refresh(true);
        }
    }
);

impl WorkspaceObserver {
    fn refresh(&self, revoked: bool) {
        let mut previous = self.ivars().previous.lock().unwrap();
        let next = workspace_state();
        if revoked {
            // The screen may have unlocked by the time the run loop handles the lock.
            let locked = WorkspaceState { locked: true, ..next };
            *previous = Some(locked);
            let _ = self.ivars().control.send(Control::WorkspaceChanged(locked));
        }
        if *previous != Some(next) {
            *previous = Some(next);
            let _ = self.ivars().control.send(Control::WorkspaceChanged(next));
        }
    }
}

pub(crate) struct WorkspaceWatch {
    distributed: Retained<NSDistributedNotificationCenter>,
    workspace: Retained<NSNotificationCenter>,
    observer: Retained<WorkspaceObserver>,
}

impl WorkspaceWatch {
    fn new(control: Wake<Control>) -> Self {
        let distributed = NSDistributedNotificationCenter::defaultCenter();
        let workspace = NSWorkspace::sharedWorkspace().notificationCenter();
        // The panel's main run loop receives distributed notifications, even while hidden.
        let observer: Retained<WorkspaceObserver> = unsafe {
            msg_send![super(WorkspaceObserver::alloc().set_ivars(ObserverState { control, previous: Mutex::default() })), init]
        };
        let selector = sel!(workspaceChanged:);
        let revoke = sel!(workspaceRevoked:);
        for (name, handler) in [("com.apple.screenIsLocked", revoke), ("com.apple.screenIsUnlocked", selector)] {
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
            workspace.addObserver_selector_name_object(&observer, revoke, Some(NSWorkspaceSessionDidResignActiveNotification), None);
        }
        observer.refresh(false);
        Self { distributed, workspace, observer }
    }
}

impl Drop for WorkspaceWatch {
    fn drop(&mut self) {
        unsafe {
            self.distributed.removeObserver_name_object(&self.observer, None, None);
            self.workspace.removeObserver(&self.observer);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
