//! Installing the services. Runs elevated, once, with the person's approval (UAC).

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use windows::core::{HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Security::Authorization::*;
use windows::Win32::Security::*;
use windows::Win32::System::Registry::*;
use windows::Win32::System::Services::*;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Shell::*;
use windows_service::service::*;
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

use crate::i18n::t;
use super::net::{AGENT_SERVICE, NET_SERVICE};
use super::RUNTIME_SERVICE;

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
pub const TRUST_DIR: &str = "server-trust";
const SERVER: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/deskway-server.bin"));
const FIREWALL_RULE: &str = "Deskway Local Service";

pub fn program_dir() -> PathBuf {
    crate::platform::known_folder(crate::platform::KnownFolder::ProgramFiles).join("Deskway")
}

pub fn is_elevated() -> bool {
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut e = TOKEN_ELEVATION::default();
        let mut len = 0u32;
        let ok = GetTokenInformation(token, TokenElevation, Some(&mut e as *mut _ as _), size_of::<TOKEN_ELEVATION>() as u32, &mut len).is_ok();
        let _ = CloseHandle(token);
        ok && e.TokenIsElevated != 0
    }
}

/// A process started by `elevate_start`, kept as an integer so it can cross threads.
pub struct Elevated(isize);

/// Quotes one Windows command-line argument, including backslashes before a quote.
pub(crate) fn quote_arg(arg: &str) -> String {
    let mut quoted = String::from("\"");
    let mut slashes = 0;
    for ch in arg.chars() {
        if ch == '\\' {
            slashes += 1;
            continue;
        }
        if ch == '"' {
            slashes = slashes * 2 + 1;
        }
        quoted.extend(std::iter::repeat_n('\\', slashes));
        quoted.push(ch);
        slashes = 0;
    }
    quoted.extend(std::iter::repeat_n('\\', slashes * 2));
    quoted.push('"');
    quoted
}

/// The elevated copy answers in the same language as the window that asked.
fn elevated_args(args: &str) -> HSTRING {
    HSTRING::from(format!("{args} --lang {}", crate::i18n::current().code()))
}

/// Starts this program again as administrator: returns once the person answered the UAC
/// prompt. "cancelled" when they said no.
pub fn elevate_start(args: &str) -> Result<Elevated> {
    let exe = HSTRING::from(std::env::current_exe()?.as_os_str());
    let params = elevated_args(args);
    unsafe {
        let mut info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NO_CONSOLE,
            lpVerb: windows::core::w!("runas"),
            lpFile: PCWSTR(exe.as_ptr()),
            lpParameters: PCWSTR(params.as_ptr()),
            nShow: 0,
            ..Default::default()
        };
        if let Err(e) = ShellExecuteExW(&mut info) {
            if e.code() == ERROR_CANCELLED.to_hresult() {
                bail!("cancelled (1223)");
            }
            return Err(e.into());
        }
        Ok(Elevated(info.hProcess.0 as isize))
    }
}

/// Waits for an elevated process and returns its exit code.
pub fn wait_exit(p: Elevated) -> u32 {
    unsafe {
        let h = HANDLE(p.0 as _);
        WaitForSingleObject(h, INFINITE);
        let mut code = 0u32;
        let _ = GetExitCodeProcess(h, &mut code);
        let _ = CloseHandle(h);
        code
    }
}

/// Starts this program again as administrator (the UAC prompt) and waits for it.
pub fn elevate(args: &str) -> Result<u32> {
    let exe = HSTRING::from(std::env::current_exe()?.as_os_str());
    let params = elevated_args(args);
    unsafe {
        let mut info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NO_CONSOLE,
            lpVerb: windows::core::w!("runas"),
            lpFile: PCWSTR(exe.as_ptr()),
            lpParameters: PCWSTR(params.as_ptr()),
            nShow: 0,
            ..Default::default()
        };
        ShellExecuteExW(&mut info).with_context(|| t("err.no_admin"))?;
        WaitForSingleObject(info.hProcess, INFINITE);
        let mut code = 0u32;
        let _ = GetExitCodeProcess(info.hProcess, &mut code);
        let _ = CloseHandle(info.hProcess);
        Ok(code)
    }
}

fn sid_of(account: &str) -> Result<String> {
    unsafe {
        let mut sid = vec![0u8; 128];
        let mut sid_len = sid.len() as u32;
        let mut domain = vec![0u16; 128];
        let mut domain_len = domain.len() as u32;
        let mut kind = SID_NAME_USE::default();
        LookupAccountNameW(None, &HSTRING::from(account), Some(PSID(sid.as_mut_ptr() as _)), &mut sid_len, Some(PWSTR(domain.as_mut_ptr())), &mut domain_len, &mut kind)
            .with_context(|| format!("look up {account}"))?;
        let mut s = PWSTR::null();
        ConvertSidToStringSidW(PSID(sid.as_mut_ptr() as _), &mut s)?;
        let out = s.to_string()?;
        let _ = LocalFree(Some(HLOCAL(s.0 as _)));
        Ok(out)
    }
}

/// The SID that owns a file or folder.
pub fn owner_of(path: &Path) -> Result<String> {
    unsafe {
        let mut owner = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let r = GetNamedSecurityInfoW(&HSTRING::from(path.as_os_str()), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION, Some(&mut owner), None, None, None, &mut sd);
        if r != ERROR_SUCCESS {
            bail!("read owner of {}: {r:?}", path.display());
        }
        let mut s = PWSTR::null();
        let c = ConvertSidToStringSidW(owner, &mut s);
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        c?;
        let out = s.to_string()?;
        let _ = LocalFree(Some(HLOCAL(s.0 as _)));
        Ok(out)
    }
}

const ADMINS: &str = "S-1-5-32-544";
const SYSTEM: &str = "S-1-5-18";
const PROGRAM_SDDL: &str = "O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FRFX;;;BU)(A;OICI;FRFX;;;SU)";
const PROGRAM_FILE_SDDL: &str = "O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FRFX;;;BU)(A;;FRFX;;;SU)";

fn is_reparse_point(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
}

fn move_untrusted(path: &Path) -> Result<()> {
    let aside = path.with_extension(format!("untrusted-{}", std::process::id()));
    eprintln!("moving untrusted {path:?} to {aside:?}");
    std::fs::rename(path, aside).with_context(|| format!("move aside {}", path.display()))
}

/// A folder only SYSTEM or administrators could have made. Anything else found at that path
/// (for example made in advance by a normal user, with files they still own inside) is moved
/// aside, never adopted.
fn fresh_dir(path: &Path, sddl: &str) -> Result<()> {
    if let Ok(meta) = std::fs::symlink_metadata(path) {
        if is_reparse_point(&meta) || !meta.is_dir() || !matches!(owner_of(path)?.as_str(), ADMINS | SYSTEM) {
            move_untrusted(path)?;
        }
    }
    if std::fs::symlink_metadata(path).is_err() {
        // Created with its final permissions, so there is no moment when others could write.
        unsafe {
            let mut sd = PSECURITY_DESCRIPTOR::default();
            ConvertStringSecurityDescriptorToSecurityDescriptorW(&HSTRING::from(sddl), SDDL_REVISION_1, &mut sd, None)?;
            let sa = SECURITY_ATTRIBUTES { nLength: size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd.0, bInheritHandle: false.into() };
            let r = windows::Win32::Storage::FileSystem::CreateDirectoryW(&HSTRING::from(path.as_os_str()), Some(&sa));
            let _ = LocalFree(Some(HLOCAL(sd.0)));
            r.with_context(|| format!("create {}", path.display()))?;
        }
    }
    protect(path, sddl)
}

/// Replaces a folder's owner and permissions, dropping anything inherited, and pushes the new
/// permissions down to everything inside.
fn protect(path: &Path, sddl: &str) -> Result<()> {
    let meta = std::fs::symlink_metadata(path)?;
    if is_reparse_point(&meta) {
        bail!("{} is a link, refusing to use it", path.display());
    }
    unsafe {
        let mut sd = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&HSTRING::from(sddl), SDDL_REVISION_1, &mut sd, None)?;
        let (mut present, mut defaulted) = (windows::core::BOOL(0), windows::core::BOOL(0));
        let mut dacl: *mut ACL = std::ptr::null_mut();
        GetSecurityDescriptorDacl(sd, &mut present, &mut dacl, &mut defaulted)?;
        let mut owner = PSID::default();
        GetSecurityDescriptorOwner(sd, &mut owner, &mut defaulted)?;
        let r = SetNamedSecurityInfoW(
            &HSTRING::from(path.as_os_str()),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION | OWNER_SECURITY_INFORMATION,
            Some(owner),
            None,
            Some(dacl),
            None,
        );
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        if r != ERROR_SUCCESS {
            bail!("set permissions on {}: {:?}", path.display(), r);
        }
    }
    Ok(())
}

/// Both the directory and executable must deny ordinary users write and replacement access.
pub(crate) fn check_server_program(exe: &Path) -> Result<()> {
    let dir = program_dir();
    anyhow::ensure!(exe == dir.join(crate::local_server::SERVER_EXE), "unexpected local server path: {}", exe.display());
    check_program_acl(&dir, true)?;
    check_program_acl(exe, false)
}

fn check_program_acl(path: &Path, directory: bool) -> Result<()> {
    let meta = std::fs::symlink_metadata(path)?;
    anyhow::ensure!(
        !is_reparse_point(&meta) && if directory { meta.is_dir() } else { meta.is_file() },
        "unsafe local server path: {}", path.display()
    );
    unsafe {
        let mut owner = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let mut dacl = std::ptr::null_mut();
        let status = GetNamedSecurityInfoW(&HSTRING::from(path.as_os_str()), SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION, Some(&mut owner), None, Some(&mut dacl), None, &mut sd);
        anyhow::ensure!(status == ERROR_SUCCESS, "read permissions on {}: {status:?}", path.display());
        let safe = trusted_program_acl(owner, dacl);
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        anyhow::ensure!(safe?, "ordinary users can modify {}", path.display());
    }
    Ok(())
}

fn trusted_program_acl(owner: PSID, dacl: *const ACL) -> Result<bool> {
    use windows::Win32::Storage::FileSystem::{FILE_GENERIC_EXECUTE, FILE_GENERIC_READ};
    use windows::Win32::System::SystemServices::{ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE};
    unsafe {
        let trusted = |sid| IsWellKnownSid(sid, WinBuiltinAdministratorsSid).as_bool()
            || IsWellKnownSid(sid, WinLocalSystemSid).as_bool();
        if !trusted(owner) || dacl.is_null() {
            return Ok(false);
        }
        let read_execute = FILE_GENERIC_READ.0 | FILE_GENERIC_EXECUTE.0 | GENERIC_READ.0 | GENERIC_EXECUTE.0;
        for index in 0..(*dacl).AceCount {
            let mut ace = std::ptr::null_mut();
            GetAce(dacl, u32::from(index), &mut ace)?;
            let Some(ace) = std::ptr::NonNull::new(ace) else {
                return Ok(false);
            };
            match u32::from(ace.cast::<ACE_HEADER>().as_ref().AceType) {
                ACCESS_DENIED_ACE_TYPE => {}
                ACCESS_ALLOWED_ACE_TYPE => {
                    let ace = ace.cast::<ACCESS_ALLOWED_ACE>().as_ref();
                    let sid = PSID(std::ptr::addr_of!(ace.SidStart).cast_mut().cast());
                    if ace.Mask & !read_execute != 0 && !trusted(sid) {
                        return Ok(false);
                    }
                }
                _ => return Ok(false),
            }
        }
        Ok(true)
    }
}

#[cfg(test)]
#[test]
fn program_acl_requires_a_trusted_owner_and_blocks_write_and_replacement() {
    let safe = |sddl: &str| unsafe {
        let mut sd = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&HSTRING::from(sddl), SDDL_REVISION_1, &mut sd, None).unwrap();
        let mut owner = PSID::default();
        let mut dacl = std::ptr::null_mut();
        let mut defaulted = windows::core::BOOL(0);
        let mut present = windows::core::BOOL(0);
        GetSecurityDescriptorOwner(sd, &mut owner, &mut defaulted).unwrap();
        GetSecurityDescriptorDacl(sd, &mut present, &mut dacl, &mut defaulted).unwrap();
        let result = trusted_program_acl(owner, dacl).unwrap();
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        result
    };
    assert!(safe(PROGRAM_SDDL));
    assert!(safe(PROGRAM_FILE_SDDL));
    assert!(!safe("O:BUD:P(A;;FA;;;BA)(A;;FRFX;;;BU)"));
    assert!(!safe("O:BAD:P(A;;FA;;;BA)(A;;GW;;;BU)"));
    assert!(!safe("O:BAD:P(A;;FA;;;BA)(A;;0x40;;;AU)")); // FILE_DELETE_CHILD
    assert!(!safe("O:BAD:P(A;;FA;;;BA)(A;OIIO;WD;;;AU)")); // inherited WRITE_DAC
    assert!(!safe("O:BA")); // missing DACL
}

/// Data folder: SYSTEM and administrators full control, the network service may change files,
/// everyone else nothing.
fn data_sddl() -> Result<String> {
    let net = sid_of(&format!(r"NT SERVICE\{NET_SERVICE}"))?;
    Ok(format!("O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;{net})"))
}

fn service_sddl() -> Result<String> {
    let net = sid_of(&format!(r"NT SERVICE\{NET_SERVICE}"))?;
    Ok(format!("O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FR;;;{net})"))
}

/// The service's own folder: the network service may only read it, so it cannot plant a link
/// where the SYSTEM service writes.
/// Checked by the SYSTEM service at every start: it writes only into this folder, so the folder
/// must be one only SYSTEM or administrators made.
pub fn secure_service_dir() -> Result<()> {
    let dir = crate::service::machine_dir();
    for d in [dir.clone(), dir.join("service")] {
        let owner = owner_of(&d)?;
        if (owner != ADMINS && owner != SYSTEM) || std::fs::symlink_metadata(&d)?.file_type().is_symlink() {
            bail!("{} is owned by {owner}; reinstall {}", d.display(), crate::product::NAME);
        }
    }
    protect(&dir.join("service"), &service_sddl()?)
}

/// Only the elevated enrollment can authorize a root. The network service can read it for TLS.
pub fn check_trust_dir(dir: &Path) -> Result<()> {
    use std::os::windows::fs::MetadataExt;
    use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    let owner = owner_of(dir)?;
    let meta = std::fs::symlink_metadata(dir)?;
    anyhow::ensure!(
        (owner == ADMINS || owner == SYSTEM) && meta.is_dir() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 == 0,
        "invalid permissions on {}", dir.display()
    );
    Ok(())
}

fn set_sid_and_privileges(svc: &windows_service::service::Service, restricted: bool, privileges: &[&str]) -> Result<()> {
    unsafe {
        let h = SC_HANDLE(svc.raw_handle() as _);
        let sid = SERVICE_SID_INFO { dwServiceSidType: if restricted { 3 } else { SERVICE_SID_TYPE_UNRESTRICTED } };
        ChangeServiceConfig2W(h, SERVICE_CONFIG_SERVICE_SID_INFO, Some(&sid as *const _ as _)).context("service SID type")?;
        // A double-NUL-terminated list. Everything else is stripped when the service starts.
        let mut list: Vec<u16> = privileges.iter().flat_map(|p| p.encode_utf16().chain([0])).collect();
        list.push(0);
        let info = SERVICE_REQUIRED_PRIVILEGES_INFOW { pmszRequiredPrivileges: PWSTR(list.as_mut_ptr()) };
        ChangeServiceConfig2W(h, SERVICE_CONFIG_REQUIRED_PRIVILEGES_INFO, Some(&info as *const _ as _)).context("service privileges")?;
    }
    Ok(())
}

fn create_or_update(m: &ServiceManager, info: &ServiceInfo, description: &str) -> Result<windows_service::service::Service> {
    let mut access = ServiceAccess::QUERY_STATUS | ServiceAccess::START | ServiceAccess::STOP | ServiceAccess::CHANGE_CONFIG | ServiceAccess::DELETE;
    if info.name == NET_SERVICE {
        access |= ServiceAccess::READ_CONTROL | ServiceAccess::WRITE_DAC;
    }
    let svc = match m.open_service(&info.name, access) {
        Ok(s) => {
            s.change_config(info)?;
            s
        }
        Err(_) => m.create_service(info, access)?,
    };
    svc.set_description(description)?;
    if info.name == NET_SERVICE {
        restrict_network_controls(&svc)?;
    }
    restore_recovery(&svc)?;
    Ok(svc)
}

// The service's own access list: SYSTEM and Administrators control it; interactive and service
// logons can query it (the panel asks for its state and start type) and nothing else. The default
// list would let any signed-in account send the user-defined controls (`CLOSE_PANELS`,
// `CLOSE_WORKSPACES`).
const NET_SERVICE_DACL: &str = "D:(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLORC;;;IU)(A;;CCLCSWLORC;;;SU)";

fn restrict_network_controls(svc: &windows_service::service::Service) -> Result<()> {
    unsafe {
        let mut sd = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&HSTRING::from(NET_SERVICE_DACL), SDDL_REVISION_1, &mut sd, None)?;
        let result = SetServiceObjectSecurity(SC_HANDLE(svc.raw_handle()), DACL_SECURITY_INFORMATION, sd);
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        result.context("restrict DeskwayNet service controls")
    }
}

#[cfg(test)]
#[test]
fn only_system_and_administrators_get_the_custom_controls() {
    // Each entry is "(A;;<rights>;;;<who>)"; CR is the user-defined-control right, CC and LC the
    // two queries the panel needs.
    let entries: Vec<(&str, &str)> = NET_SERVICE_DACL.trim_start_matches("D:").split_terminator(')')
        .map(|entry| { let parts: Vec<&str> = entry.trim_start_matches('(').split(';').collect(); (parts[5], parts[2]) })
        .collect();
    assert_eq!(entries.iter().map(|(who, _)| *who).collect::<Vec<_>>(), ["SY", "BA", "IU", "SU"]);
    let has = |rights: &str, right: &str| rights.as_bytes().chunks(2).any(|pair| pair == right.as_bytes());
    for (who, rights) in entries {
        assert_eq!(has(rights, "CR"), matches!(who, "SY" | "BA"), "{who}");
        assert!(has(rights, "CC") && has(rights, "LC"), "{who}");
    }
    unsafe {
        let mut sd = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&HSTRING::from(NET_SERVICE_DACL), SDDL_REVISION_1, &mut sd, None).unwrap();
        let _ = LocalFree(Some(HLOCAL(sd.0)));
    }
}

fn recovery_actions() -> ServiceFailureActions {
    ServiceFailureActions {
        reset_period: ServiceFailureResetPeriod::After(Duration::from_secs(24 * 3600)),
        reboot_msg: None,
        command: None,
        actions: Some(vec![ServiceAction { action_type: ServiceActionType::Restart, delay: Duration::from_secs(5) }; 3]),
    }
}

fn restore_recovery(svc: &windows_service::service::Service) -> Result<()> {
    svc.update_failure_actions(recovery_actions()).context("restore service recovery actions")
}

fn restart_with_recovery(restore: impl FnOnce(ServiceFailureActions) -> Result<()>, start: impl FnOnce() -> Result<()>) -> Result<()> {
    restore(recovery_actions())?;
    start()
}

#[cfg(test)]
#[test]
fn reopening_stopped_services_restores_scm_recovery_before_starting() {
    let restored = std::cell::Cell::new(false);
    restart_with_recovery(|policy| {
        let actions = policy.actions.unwrap();
        assert_eq!(actions.len(), 3);
        assert!(actions.iter().all(|action| matches!(action.action_type, ServiceActionType::Restart)
            && action.delay == Duration::from_secs(5)));
        assert!(matches!(policy.reset_period, ServiceFailureResetPeriod::After(d) if d == Duration::from_secs(24 * 3600)));
        restored.set(true);
        Ok(())
    }, || {
        assert!(restored.get());
        Ok(())
    }).unwrap();
    assert!(restart_with_recovery(|_| anyhow::bail!("cannot restore"), || panic!("started without recovery")).is_err());
}

/// Stops a service and waits until it has. Its recovery actions go first: a version that ends
/// without reporting Stopped looks crashed, and the service manager would start it again 5 s
/// later, in the middle of an install or an uninstall. Installing sets them again.
fn stop_and_wait(m: &ServiceManager, name: &str) -> Result<()> {
    if let Some(service) = open_for_stop(m, name)? {
        stop_open_service(&service, name).result?;
    }
    Ok(())
}

// SERVICE_START is required for restoring recovery actions that restart the service.
const STOP_ACCESS: ServiceAccess = ServiceAccess::QUERY_STATUS.union(ServiceAccess::STOP)
    .union(ServiceAccess::START).union(ServiceAccess::CHANGE_CONFIG);

#[test]
fn planned_stop_can_restore_recovery() {
    assert!(STOP_ACCESS.contains(ServiceAccess::QUERY_STATUS | ServiceAccess::STOP
        | ServiceAccess::START | ServiceAccess::CHANGE_CONFIG));
}

fn open_for_stop(m: &ServiceManager, name: &str) -> Result<Option<windows_service::service::Service>> {
    match m.open_service(name, STOP_ACCESS) {
        Ok(s) => Ok(Some(s)),
        Err(windows_service::Error::Winapi(e)) if e.raw_os_error() == Some(ERROR_SERVICE_DOES_NOT_EXIST.0 as i32) => Ok(None),
        Err(e) => Err(e).with_context(|| format!("open {name}")),
    }
}

pub(super) struct StopOutcome {
    result: Result<()>,
    requested: bool,
    recovery_owed: bool,
}

impl StopOutcome {
    fn restore(&mut self, restore: impl FnOnce() -> Result<()>) -> Result<()> {
        if self.recovery_owed { restore()?; }
        self.recovery_owed = false;
        Ok(())
    }
}

fn stop_open_service(s: &Service, name: &str) -> StopOutcome {
    let (mut requested, mut recovery_owed) = (false, false);
    let result = (|| {
        let state = s.query_status()?.current_state;
        if state == ServiceState::Stopped { return Ok(()); }
        s.update_failure_actions(ServiceFailureActions { reset_period: ServiceFailureResetPeriod::Never,
            reboot_msg: None, command: None, actions: Some(Vec::new()) }).context("clear service recovery actions")?;
        recovery_owed = true;
        if state != ServiceState::StopPending {
            match s.stop() {
                Ok(_) => requested = true,
                Err(windows_service::Error::Winapi(e)) if e.raw_os_error() == Some(ERROR_SERVICE_NOT_ACTIVE.0 as i32) => {}
                Err(e) => return Err(e).with_context(|| format!("stop {name}")),
            }
        }
        wait_for_state(s, name, ServiceState::Stopped)
    })();
    StopOutcome { result, requested, recovery_owed }
}

fn wait_for_state(s: &windows_service::service::Service, name: &str, target: ServiceState) -> Result<()> {
    for _ in 0..50 {
        if s.query_status()?.current_state == target {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    bail!("{name} did not reach {target:?}");
}

const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Deskway";

fn set_string(key: &str, name: &str, value: &str) -> Result<()> {
    let data: Vec<u16> = value.encode_utf16().chain([0]).collect();
    let r = unsafe { RegSetKeyValueW(HKEY_LOCAL_MACHINE, &HSTRING::from(key), &HSTRING::from(name), REG_SZ.0, Some(data.as_ptr() as _), (data.len() * 2) as u32) };
    if r != ERROR_SUCCESS {
        bail!("registry {name}: {r:?}");
    }
    Ok(())
}

fn set_dword(key: &str, name: &str, value: u32) -> Result<()> {
    let r = unsafe { RegSetKeyValueW(HKEY_LOCAL_MACHINE, &HSTRING::from(key), &HSTRING::from(name), REG_DWORD.0, Some(&value as *const u32 as _), 4) };
    if r != ERROR_SUCCESS {
        bail!("registry {name}: {r:?}");
    }
    Ok(())
}

/// The entry in Settings → Apps, so Deskway is removed like any other program.
fn register_uninstall(exe: &Path) -> Result<()> {
    let quoted = format!("\"{}\"", exe.display());
    set_string(UNINSTALL_KEY, "DisplayName", crate::product::NAME)?;
    set_string(UNINSTALL_KEY, "DisplayVersion", env!("CARGO_PKG_VERSION"))?;
    set_string(UNINSTALL_KEY, "Publisher", "Deyrion")?;
    set_string(UNINSTALL_KEY, "DisplayIcon", &format!("{quoted},0"))?;
    set_string(UNINSTALL_KEY, "InstallLocation", &program_dir().display().to_string())?;
    // Opens the uninstall window, which asks for administrator rights itself.
    set_string(UNINSTALL_KEY, "UninstallString", &format!("{quoted} uninstall"))?;
    set_dword(UNINSTALL_KEY, "NoModify", 1)?;
    set_dword(UNINSTALL_KEY, "NoRepair", 1)?;
    let size_kb = std::fs::metadata(exe).map(|m| (m.len() / 1024) as u32).unwrap_or(0);
    set_dword(UNINSTALL_KEY, "EstimatedSize", size_kb)?;
    Ok(())
}

/// The Start menu entry for everyone on this computer, so the program can be found by searching.
fn start_menu_link() -> PathBuf {
    let dir = start_menu_dir();
    // Reuse the installed shortcut on upgrade so pinned links still resolve.
    let previous = dir.join("Deskway Host.lnk");
    if previous.is_file() { return previous; }
    dir.join(format!("{}.lnk", crate::product::NAME))
}

fn start_menu_dir() -> PathBuf {
    let base = unsafe {
        SHGetKnownFolderPath(&FOLDERID_CommonPrograms, KNOWN_FOLDER_FLAG(0), None)
            .ok()
            .map(|p| {
                let s = p.to_string().unwrap_or_default();
                windows::Win32::System::Com::CoTaskMemFree(Some(p.0 as _));
                PathBuf::from(s)
            })
            .unwrap_or_else(|| crate::platform::known_folder(crate::platform::KnownFolder::ProgramData).join(r"Microsoft\Windows\Start Menu\Programs"))
    };
    base
}

fn create_start_menu_link(exe: &Path) -> Result<()> {
    use windows::Win32::System::Com::*;
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(exe.as_os_str()))?;
        link.SetWorkingDirectory(&HSTRING::from(exe.parent().unwrap_or(exe).as_os_str()))?;
        link.SetDescription(&HSTRING::from(t("install.shortcut_desc")))?;
        link.SetIconLocation(&HSTRING::from(exe.as_os_str()), 0)?;
        let file: IPersistFile = windows::core::Interface::cast(&link)?;
        let target = start_menu_link();
        let _ = std::fs::remove_file(&target);
        // The entry under the program's earlier name, before it was Deskway Host.
        let _ = std::fs::remove_file(start_menu_dir().join("Deskway.lnk"));
        file.Save(&HSTRING::from(target.as_os_str()), true)?;
    }
    Ok(())
}

fn remove_legacy_run_entry() -> Result<()> {
    unsafe {
        let r = RegDeleteKeyValueW(HKEY_LOCAL_MACHINE, &HSTRING::from(RUN_KEY), &HSTRING::from("Deskway"));
        if r != ERROR_SUCCESS && r != ERROR_FILE_NOT_FOUND {
            bail!("autostart entry: {r:?}");
        }
    }
    Ok(())
}

/// Whether the services start with Windows. None when they are not installed or unreadable.
/// Reading needs no administrator.
pub fn autostart() -> Option<bool> {
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT).ok()?;
    let s = m.open_service(NET_SERVICE, ServiceAccess::QUERY_CONFIG).ok()?;
    Some(s.query_config().ok()?.start_type == ServiceStartType::AutoStart)
}

/// Starts with Windows, or only when opened. Only the start type changes. Needs the right to
/// change the services, which the SYSTEM agent and administrators have.
pub fn set_autostart(on: bool) -> Result<()> {
    unsafe {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT)?;
        let r = (|| -> Result<()> {
            for name in [NET_SERVICE, RUNTIME_SERVICE, AGENT_SERVICE] {
                let s = OpenServiceW(scm, &HSTRING::from(name), SERVICE_CHANGE_CONFIG)?;
                let start = if on { SERVICE_AUTO_START } else { SERVICE_DEMAND_START };
                let r = ChangeServiceConfigW(s, ENUM_SERVICE_TYPE(SERVICE_NO_CHANGE), start, SERVICE_ERROR(SERVICE_NO_CHANGE), PCWSTR::null(), PCWSTR::null(), None, PCWSTR::null(), PCWSTR::null(), PCWSTR::null(), PCWSTR::null());
                let _ = CloseServiceHandle(s);
                r.with_context(|| format!("change {name}"))?;
            }
            Ok(())
        })();
        let _ = CloseServiceHandle(scm);
        r
    }
}

fn install_local_firewall(exe: &Path) -> Result<()> {
    use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
    let mut buffer = [0u16; 260];
    let len = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
    anyhow::ensure!(len > 0 && len < buffer.len(), "find the Windows system directory");
    let netsh = PathBuf::from(String::from_utf16(&buffer[..len])?).join("netsh.exe");
    let program = format!("program={}", exe.display());
    let name = format!("name={FIREWALL_RULE}");
    let _ = Command::new(&netsh)
        .args(["advfirewall", "firewall", "delete", "rule", &name, &program])
        .output()?;
    let output = Command::new(netsh)
        .args(["advfirewall", "firewall", "add", "rule", &name, &program, "dir=in", "action=allow", "profile=private", "enable=yes"])
        .output()?;
    anyhow::ensure!(output.status.success(), "add the local service firewall rule: {}", String::from_utf8_lossy(&output.stdout).trim());
    Ok(())
}

fn remove_local_firewall(exe: &Path) -> Result<()> {
    use windows::core::BSTR;
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::NetworkManagement::WindowsFirewall::{INetFwPolicy2, NetFwPolicy2};
    use windows::Win32::System::Com::*;

    let remove = || -> Result<()> {
        let policy: INetFwPolicy2 = unsafe { CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)? };
        let name = BSTR::from(FIREWALL_RULE);
        let rules = unsafe { policy.Rules()? };
        let rule = match unsafe { rules.Item(&name) } {
            Ok(rule) => rule,
            Err(e) if e.code() == ERROR_FILE_NOT_FOUND.to_hresult() => return Ok(()),
            Err(e) => return Err(e.into()),
        };
        let program = unsafe { rule.ApplicationName()? }.to_string();
        if program.eq_ignore_ascii_case(&exe.to_string_lossy()) {
            unsafe { rules.Remove(&name)? };
        }
        Ok(())
    };
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
    let result = remove();
    unsafe { CoUninitialize() };
    result.context("remove the local service firewall rule")
}

/// Opened by hand after automatic start was turned off: it starts with Windows again, and
/// runs now. Administrator.
pub fn start_services() -> Result<()> {
    set_autostart(true)?;
    run_services(&ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?)
}

/// Quit from the tray: all services stop now, and start with Windows again as before. Their
/// recovery actions are cleared while they stop, so the stop does not restart them, and put
/// back afterwards in any case. Administrator.
pub fn stop_services_now() -> Result<()> {
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let services = [
        (AGENT_SERVICE, open_for_stop(&m, AGENT_SERVICE)?),
        (NET_SERVICE, open_for_stop(&m, NET_SERVICE)?),
        (RUNTIME_SERVICE, open_for_stop(&m, RUNTIME_SERVICE)?),
    ];
    let mut stops = Vec::new();
    let mut errors = Vec::new();
    for (name, service) in services {
        let Some(service) = service else { continue };
        let mut stop = stop_open_service(&service, name);
        if let Err(error) = &stop.result { errors.push(format!("stop {name}: {error:#}")); }
        if let Err(error) = stop.restore(|| restore_recovery(&service)) { errors.push(format!("restore {name} recovery: {error:#}")); }
        stops.push((name, service, stop));
        if !errors.is_empty() { break; }
    }
    if errors.is_empty() { return Ok(()); }
    recover_stops(stops, true, &mut errors, restore_recovery, start_if_stopped);
    Err(anyhow::anyhow!(errors.join("\n")))
}

fn recover_stops<S>(
    stops: Vec<(&str, S, StopOutcome)>,
    restart: bool,
    errors: &mut Vec<String>,
    restore: impl Fn(&S) -> Result<()>,
    start: impl Fn(&S, &str) -> Result<()>,
) {
    for (name, service, mut stop) in stops.into_iter().rev() {
        if let Err(error) = stop.restore(|| restore(&service)) {
            errors.push(format!("restore {name} recovery: {error:#}"));
            continue;
        }
        if restart && stop.requested {
            if let Err(error) = start(&service, name) {
                errors.push(format!("restart {name}: {error:#}"));
            }
        }
    }
}

#[test]
fn install_recovers_only_services_it_stopped_when_the_directory_is_trusted() {
    use std::cell::RefCell;

    for (stops, restart, fail_restore, expected) in [
        (&[(AGENT_SERVICE, true, true), (NET_SERVICE, false, false)][..], true,
            None, &[(AGENT_SERVICE, "restore"), (AGENT_SERVICE, "start")][..]),
        (&[], true, None, &[]),
        (&[(AGENT_SERVICE, true, true), (NET_SERVICE, true, true)], true, Some(NET_SERVICE),
            &[(NET_SERVICE, "restore"), (AGENT_SERVICE, "restore"), (AGENT_SERVICE, "start")]),
        (&[(AGENT_SERVICE, true, true), (NET_SERVICE, true, true)], false, None,
            &[(NET_SERVICE, "restore"), (AGENT_SERVICE, "restore")]),
    ] {
        let calls = RefCell::new(Vec::new());
        let mut errors = Vec::new();
        recover_stops(stops.iter().map(|&(name, requested, recovery_owed)| {
            (name, name, StopOutcome { result: Ok(()), requested, recovery_owed })
        }).collect(), restart, &mut errors, |name| {
            calls.borrow_mut().push((*name, "restore"));
            if Some(*name) == fail_restore { bail!("restore failed"); }
            Ok(())
        }, |name, _| {
            calls.borrow_mut().push((*name, "start"));
            Ok(())
        });
        assert_eq!(errors.len(), usize::from(fail_restore.is_some()));
        assert_eq!(calls.into_inner(), expected);
    }
}

/// The agent ends its loop after DeskwayNet has stopped and its recovery policy is restored.
pub(super) fn stop_network_now(pending: &mut Option<StopOutcome>) -> bool {
    let m = match ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT) {
        Ok(m) => m,
        Err(error) => {
            eprintln!("cannot open the service manager: {error}");
            return false;
        }
    };
    let service = match open_for_stop(&m, NET_SERVICE) {
        Ok(Some(service)) => service,
        Ok(None) => return pending.take().is_none_or(|stop| stop.result.is_ok()),
        Err(error) => {
            eprintln!("stop {NET_SERVICE}: {error:#}");
            return false;
        }
    };
    pending.get_or_insert_with(|| {
        let stop = stop_open_service(&service, NET_SERVICE);
        if let Err(error) = &stop.result { eprintln!("stop {NET_SERVICE}: {error:#}"); }
        stop
    });
    finish_network_stop(pending, || restore_recovery(&service))
        .unwrap_or_else(|error| {
            eprintln!("restore {NET_SERVICE} recovery: {error:#}");
            false
        })
}

fn finish_network_stop(pending: &mut Option<StopOutcome>, restore: impl FnOnce() -> Result<()>) -> Result<bool> {
    let stop = pending.as_mut().unwrap();
    stop.restore(restore)?;
    Ok(pending.take().unwrap().result.is_ok())
}

#[test]
fn supervise_retries_network_recovery_after_presence_changes() {
    use super::presence::{Action, Presence};

    let now = Instant::now();
    let mut presence = Presence::default();
    for seconds in [0, 5, 15, 35] {
        let action = presence.tick(Some((1, 100)), Some(false), now + Duration::from_secs(seconds));
        assert_eq!(action, Some(if seconds == 35 { Action::StopServices } else { Action::Start }));
    }
    for stopped in [false, true] {
        let result = if stopped { Ok(()) } else { Err(anyhow::anyhow!("stop failed")) };
        let mut pending = Some(StopOutcome { result, requested: true, recovery_owed: true });
        assert!(finish_network_stop(&mut pending, || bail!("restore failed")).is_err());
        assert_eq!(presence.tick(Some((1, 200)), None, now + Duration::from_secs(36)), None);
        assert!(finish_network_stop(&mut pending, || bail!("restore still failing")).is_err());
        assert!(pending.is_some());
        assert_eq!(finish_network_stop(&mut pending, || Ok(())).unwrap(), stopped);
        assert!(pending.is_none());
    }
}

fn start_if_stopped(service: &windows_service::service::Service, name: &str) -> Result<()> {
    match service.query_status()?.current_state {
        ServiceState::Running | ServiceState::StartPending => return Ok(()),
        ServiceState::StopPending => wait_for_state(service, name, ServiceState::Stopped)?,
        _ => {}
    }
    match service.start(&[] as &[&str]) {
        Ok(()) => Ok(()),
        Err(windows_service::Error::Winapi(e)) if e.raw_os_error() == Some(ERROR_SERVICE_ALREADY_RUNNING.0 as i32) => Ok(()),
        Err(error) => Err(error.into()),
    }
}

/// Starts missing services, the network one first.
fn run_services(m: &ServiceManager) -> Result<()> {
    let mut errors = Vec::new();
    for name in [NET_SERVICE, RUNTIME_SERVICE, AGENT_SERVICE] {
        let start = || -> Result<()> {
            let s = m.open_service(name, ServiceAccess::QUERY_STATUS | ServiceAccess::START | ServiceAccess::CHANGE_CONFIG)?;
            restart_with_recovery(
                |actions| s.update_failure_actions(actions).context("restore service recovery actions"),
                || start_if_stopped(&s, name),
            )?;
            wait_for_state(&s, name, ServiceState::Running)
        };
        if let Err(e) = start() {
            errors.push(format!("start {name}: {e:#}"));
        }
    }
    if !errors.is_empty() {
        bail!(errors.join("\n"));
    }
    Ok(())
}

/// Asks every signed-in user's panel to quit, through the network service that each is
/// connected to. Returns once they have (or after a few seconds); a service that is not
/// running has no panels to ask.
fn close_panels(m: &ServiceManager) {
    if let Ok(s) = m.open_service(NET_SERVICE, ServiceAccess::QUERY_STATUS | ServiceAccess::USER_DEFINED_CONTROL) {
        if s.query_status().is_ok_and(|st| st.current_state == ServiceState::Running) {
            if let Err(e) = s.notify(super::net::CLOSE_PANELS) {
                eprintln!("panels not asked to quit: {e}");
            }
        }
    }
}

/// Closes whatever still holds `files` (a panel that did not quit, an older version) with
/// Restart Manager. Spared: this process and `keep`, the installer window that started it.
fn release(files: &[PathBuf], keep: Option<u32>) {
    let spare: Vec<u32> = [Some(std::process::id()), keep].into_iter().flatten().collect();
    match super::files_in_use::close_holders(files, &spare) {
        Ok(0) => {}
        Ok(n) => eprintln!("closed {n} programs using Deyrion's files"),
        Err(e) => eprintln!("cannot close the programs using Deyrion's files: {e:#}"),
    }
}

fn program_file_busy(error: &anyhow::Error) -> bool {
    let code = error.downcast_ref::<std::io::Error>().and_then(std::io::Error::raw_os_error)
        .map(|code| WIN32_ERROR(code as u32).to_hresult())
        .or_else(|| error.downcast_ref::<windows::core::Error>().map(windows::core::Error::code));
    [ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION]
        .iter().any(|busy| code == Some(busy.to_hresult()))
}

fn retry_program_file(mut operation: impl FnMut() -> Result<()>, mut wait: impl FnMut(Duration)) -> Result<()> {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let Err(error) = operation() else { return Ok(()); };
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() || !program_file_busy(&error) {
            return Err(error);
        }
        wait(remaining.min(Duration::from_millis(250)));
    }
}

#[test]
fn program_file_retry_handles_busy_windows_errors() {
    for busy in [
        anyhow::Error::from(windows::core::Error::from_hresult(ERROR_ACCESS_DENIED.to_hresult())),
        anyhow::Error::from(std::io::Error::from_raw_os_error(ERROR_SHARING_VIOLATION.0 as i32)),
    ] {
        let mut error = Some(busy);
        let mut waits = 0;
        retry_program_file(|| error.take().map_or(Ok(()), Err), |delay| {
            assert_eq!(delay, Duration::from_millis(250));
            waits += 1;
        }).unwrap();
        assert_eq!(waits, 1);
    }
    let missing = retry_program_file(
        || Err(std::io::Error::from_raw_os_error(ERROR_FILE_NOT_FOUND.0 as i32).into()),
        |_| panic!("missing file is not busy"),
    ).unwrap_err();
    assert_eq!(missing.downcast_ref::<std::io::Error>().unwrap().kind(), std::io::ErrorKind::NotFound);
}

// The supervisor, current worker and previously staged update can all be
// different versions. Leave one slot for the next update. The marker selects only fixed names under Program Files.
const IMAGES: [&str; 4] = ["terminal-0.exe", "terminal-1.exe", "terminal-2.exe", "terminal-3.exe"];

pub(super) fn runtime_image(dir: &Path) -> Result<PathBuf> {
    let slot = std::fs::read(dir.join("terminal.slot"))?;
    let [index] = slot.as_slice() else { bail!("invalid terminal slot"); };
    Ok(dir.join(IMAGES.get(*index as usize).context("unknown terminal slot")?))
}

fn stage_runtime(dir: &Path, exe: &Path) -> Result<PathBuf> {
    let current = runtime_image(dir).ok();
    let bytes = std::fs::read(exe)?;
    for (index, name) in IMAGES.iter().enumerate() {
        let path = dir.join(name);
        if Some(&path) == current.as_ref() { continue; }
        if let Err(error) = crate::config::write_private(&path, &bytes) {
            if program_file_busy(&error) { continue; }
            return Err(error);
        }
        protect(&path, PROGRAM_FILE_SDDL)?;
        let slot = dir.join("terminal.slot");
        crate::config::write_private(&slot, &[index as u8])?;
        protect(&slot, PROGRAM_FILE_SDDL)?;
        return Ok(path);
    }
    bail!("no free terminal runtime slot")
}

// Legacy workers cannot transfer ownership of an existing console. Check the
// actual registry (including idle shells), never infer safety from AI status.
pub fn wait_for_terminals(waiting: impl FnOnce() -> bool) -> Result<()> {
    use super::net::UiClient;
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let running = |name: &str| -> Result<bool> {
        match m.open_service(name, ServiceAccess::QUERY_STATUS) {
            Ok(service) => match service.query_status()?.current_state {
                ServiceState::Running => Ok(true),
                ServiceState::Stopped => Ok(false),
                _ => bail!(t("setup.check_terminals")),
            },
            Err(windows_service::Error::Winapi(e)) if e.raw_os_error() == Some(ERROR_SERVICE_DOES_NOT_EXIST.0 as i32) => Ok(false),
            Err(e) => Err(e.into()),
        }
    };
    if !running(NET_SERVICE)? || (running(RUNTIME_SERVICE)? && runtime_image(&program_dir()).is_ok()) {
        return Ok(());
    }
    let (_panel, messages) = UiClient::connect(false)?;
    wait_for_idle(waiting, |timeout| terminal_count(messages.recv_timeout(timeout)))
}

/// How many terminals are open, as the panel's status lists them; None when that cannot be told in time.
/// Uninstalling closes them all, so the uninstall page says how many.
pub fn open_terminals() -> Option<usize> {
    let (_panel, messages) = super::net::UiClient::connect(false).ok()?;
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match terminal_count(messages.recv_timeout(deadline.saturating_duration_since(Instant::now()))) {
            Ok(Some(count)) => return Some(count),
            Ok(None) => {}
            Err(_) => return None,
        }
    }
}

/// The terminal count a panel message carries: none signed in is none open; other messages say nothing.
fn terminal_count(
    message: Result<super::net::ToPanel, std::sync::mpsc::RecvTimeoutError>,
) -> Result<Option<usize>, std::sync::mpsc::RecvTimeoutError> {
    match message? {
        super::net::ToPanel::SignedOut(_) => Ok(Some(0)),
        super::net::ToPanel::Status(status) => Ok(status.terminals.map(|rows| rows.len())),
        super::net::ToPanel::Exit => Err(std::sync::mpsc::RecvTimeoutError::Disconnected),
        _ => Ok(None),
    }
}

fn wait_for_idle(
    waiting: impl FnOnce() -> bool,
    mut receive: impl FnMut(Duration) -> Result<Option<usize>, std::sync::mpsc::RecvTimeoutError>,
) -> Result<()> {
    let mut waiting = Some(waiting);
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        let timeout = if waiting.is_some() { deadline.saturating_duration_since(Instant::now()) } else { Duration::from_secs(30) };
        if timeout.is_zero() { bail!(t("setup.check_terminals")); }
        match receive(timeout) {
            Ok(Some(0)) => return Ok(()),
            Ok(Some(_)) => {
                if waiting.take().is_some_and(|show| !show()) { bail!(t("setup.wait_terminals")); }
            }
            Ok(None) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) if waiting.is_none() => {
                continue;
            }
            Err(_) => bail!(t("setup.check_terminals")),
        }
    }
}

#[test]
fn legacy_upgrade_waits_for_all_shells_and_rejects_uncertain_state() {
    use std::sync::mpsc::RecvTimeoutError::{Timeout, Disconnected};
    let mut updates = [None, Some(10), Some(1), Some(0)].into_iter();
    let mut shown = false;
    wait_for_idle(|| { shown = true; true }, |_| Ok(updates.next().unwrap())).unwrap();
    assert!(shown && updates.next().is_none());
    assert!(wait_for_idle(|| false, |_| Ok(Some(1))).is_err());
    assert!(wait_for_idle(|| panic!(), |_| Err(Timeout)).is_err());
    let mut lost = [Ok(Some(1)), Err(Timeout), Err(Disconnected)].into_iter();
    assert!(wait_for_idle(|| true, |_| lost.next().unwrap()).is_err());
}

// Only restore a previously installed, trusted runtime generation. A failed
// trust check or first install must never promote unknown files to services.
struct PreviousInstall {
    files: Vec<(PathBuf, Vec<u8>)>,
    image: PathBuf,
    supervisor: Option<ServiceInfo>,
}

impl PreviousInstall {
    fn capture(dir: &Path) -> Result<Option<Self>> {
        let Ok(image) = runtime_image(dir) else { return Ok(None) };
        check_program_acl(&image, false)?;
        let mut files = Vec::new();
        for name in ["deskway-host.exe", crate::local_server::SERVER_EXE, "THIRD-PARTY-NOTICES.txt", "terminal.slot"] {
            let path = dir.join(name);
            if !path.try_exists()? { continue; }
            check_program_acl(&path, false)?;
            files.push((path.clone(), std::fs::read(path)?));
        }
        Ok(Some(Self { files, image, supervisor: None }))
    }

    fn restore(self, m: &ServiceManager) -> Result<()> {
        stop_and_wait(m, AGENT_SERVICE)?;
        stop_and_wait(m, NET_SERVICE)?;
        for (path, bytes) in self.files {
            retry_program_file(|| crate::config::write_private(&path, &bytes), std::thread::sleep)?;
            protect(&path, PROGRAM_FILE_SDDL)?;
        }
        if let Some(info) = self.supervisor {
            m.open_service(RUNTIME_SERVICE, ServiceAccess::CHANGE_CONFIG)?.change_config(&info)?;
        }
        run_services(m)
    }
}

/// `lang`, when given, is saved as the installed host's language (the installer's choice).
/// `keep` is the installer window that asked: it stays open.
pub fn install(keep: Option<u32>, lang: Option<String>) -> Result<()> {
    if !is_elevated() {
        bail!(t("err.need_admin"));
    }
    let src = std::env::current_exe()?;
    let dir = program_dir();
    let exe = dir.join("deskway-host.exe");
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE)?;
    let mut stops = Vec::new();
    let mut restart = true;
    let mut previous = None;
    let cleanup = (|| {
        // Recheck after elevation, immediately before stopping the legacy host.
        wait_for_terminals(|| false)?;
        for name in [AGENT_SERVICE, NET_SERVICE] {
            if name == NET_SERVICE { close_panels(&m); }
            if let Some(service) = open_for_stop(&m, name)? {
                let stop = stop_open_service(&service, name);
                let (_, _, stop) = stops.push_mut((name, service, stop));
                std::mem::replace(&mut stop.result, Ok(()))?;
            }
        }
        if let Some(error) = dir.symlink_metadata().ok().and_then(|_| check_program_acl(&dir, true).err()) {
            restart = false;
            move_untrusted(&dir).and_then(|()| fresh_dir(&dir, PROGRAM_SDDL))
                .with_context(|| format!("replace the program directory after failed trust check: {error:#}"))?;
            restart = true;
        } else {
            fresh_dir(&dir, PROGRAM_SDDL)?;
        }
        if stops.len() == 2 && m.open_service(RUNTIME_SERVICE, ServiceAccess::QUERY_STATUS).is_ok() {
            previous = PreviousInstall::capture(&dir)?;
        }
        if src != exe {
            release(&[exe.clone()], keep);
            let program = std::fs::read(&src)?;
            retry_program_file(|| crate::config::write_private(&exe, &program), std::thread::sleep).context("copy program")?;
            protect(&exe, PROGRAM_FILE_SDDL)?;
        }
        let notices = dir.join("THIRD-PARTY-NOTICES.txt");
        crate::config::write_private(&notices, crate::RELEASE_NOTICES.as_bytes()).context("write license notices")?;
        protect(&notices, PROGRAM_FILE_SDDL)?;
        let server = dir.join(crate::local_server::SERVER_EXE);
        if !SERVER.is_empty() {
            crate::config::write_private(&server, SERVER).context("write the bundled local server")?;
            protect(&server, PROGRAM_FILE_SDDL)?;
            check_server_program(&server)?;
        } else if let Err(e) = std::fs::remove_file(&server) {
            if e.kind() != std::io::ErrorKind::NotFound {
                return Err(e).context("remove the previous local server program");
            }
        }
        if server.is_file() {
            install_local_firewall(&server)?;
        }

        let data = crate::service::machine_dir();

        let net_info = ServiceInfo {
            name: OsString::from(NET_SERVICE),
            // Service names and descriptions stay English whatever the language: administrators
            // and tools read them, often far from this computer's own settings.
            display_name: OsString::from("Deyrion Network"),
            service_type: ServiceType::OWN_PROCESS,
            start_type: ServiceStartType::AutoStart,
            error_control: ServiceErrorControl::Normal,
            executable_path: exe.clone(),
            launch_arguments: vec![OsString::from("net")],
            dependencies: vec![],
            account_name: Some(OsString::from(format!(r"NT SERVICE\{NET_SERVICE}"))),
            account_password: None,
        };
        // Service configuration, privileges and data ACLs can now be partially updated on error.
        restart = false;
        let net = create_or_update(&m, &net_info, "The networking part of Deyrion, running under a low-privilege account.")?;
        if let Some((_, _, stop)) = stops.iter_mut().find(|(name, _, _)| *name == NET_SERVICE) {
            stop.recovery_owed = false;
        }
        // Tested on Windows 11: SChannel (TLS, and DTLS for WebRTC) fails with SEC_E_NO_CREDENTIALS
        // under a write-restricted SID or without SeImpersonatePrivilege. Everything else is stripped.
        set_sid_and_privileges(&net, false, &["SeChangeNotifyPrivilege", "SeCreateGlobalPrivilege", "SeImpersonatePrivilege"])?;

        let agent_info = ServiceInfo {
            name: OsString::from(AGENT_SERVICE),
            display_name: OsString::from("Deyrion Agent"),
            service_type: ServiceType::OWN_PROCESS,
            start_type: ServiceStartType::AutoStart,
            error_control: ServiceErrorControl::Normal,
            executable_path: exe.clone(),
            launch_arguments: vec![OsString::from("service")],
            dependencies: vec![],
            account_name: None, // LocalSystem
            account_password: None,
        };
        let agent = create_or_update(&m, &agent_info, "Runs the Deyrion panel and supports remote control while a Windows user is signed in. Does not use the network.")?;
        if let Some((_, _, stop)) = stops.iter_mut().find(|(name, _, _)| *name == AGENT_SERVICE) {
            stop.recovery_owed = false;
        }
        set_sid_and_privileges(&agent, false, &["SeTcbPrivilege", "SeAssignPrimaryTokenPrivilege", "SeIncreaseQuotaPrivilege", "SeChangeNotifyPrivilege"])?;

        // Secured before anything is written into them.
        fresh_dir(&data, &data_sddl()?)?;
        let service_dir = data.join("service");
        // A running terminal worker must still be able to reconnect with its
        // original key. Other workers rotate their keys at launch.
        fresh_dir(&service_dir, &service_sddl()?)?;
        let runtime = stage_runtime(&dir, &exe)?;
        let mut info = ServiceInfo {
            name: RUNTIME_SERVICE.into(), display_name: "Deyrion Terminals".into(),
            executable_path: runtime, launch_arguments: vec!["terminal-service".into()],
            ..agent_info
        };
        let supervisor = create_or_update(&m, &info, "Keeps the signed-in user's terminal processes running during Deyrion updates.");
        if let Some(previous) = &mut previous {
            info.executable_path.clone_from(&previous.image);
            previous.supervisor = Some(info);
        }
        let supervisor = supervisor?;
        set_sid_and_privileges(&supervisor, false, &["SeTcbPrivilege", "SeAssignPrimaryTokenPrivilege", "SeIncreaseQuotaPrivilege", "SeChangeNotifyPrivilege"])?;
        // Signing in is the panel's (`sign_in`): installing only installs. An update keeps the
        // service's own data, which only administrators and the service can change.
        if let Some(lang) = lang.filter(|l| crate::i18n::Lang::parse(l).is_some() && crate::config::Config::load_from(&data).is_ok()) {
            crate::config::Config::update_in(&data, |cfg| cfg.lang = Some(lang))?;
        }
        remove_legacy_run_entry()?;
        register_uninstall(&exe)?;
        if let Err(e) = create_start_menu_link(&exe) {
            eprintln!("Start menu entry not created: {e:#}");
        }

        Ok(())
    })();
    if let Some(previous) = previous {
        return cleanup.and_then(|()| run_services(&m)).map_err(|error| {
            match previous.restore(&m) {
                Ok(()) => error.context("restored previous Deyrion programs"),
                Err(rollback) => error.context(format!("restore previous Deyrion programs: {rollback:#}")),
            }
        });
    }
    if let Err(error) = cleanup {
        let mut errors = Vec::new();
        recover_stops(stops, restart, &mut errors, restore_recovery, start_if_stopped);
        return if errors.is_empty() { Err(error) } else { Err(error.context(errors.join("\n"))) };
    }
    run_services(&m)
}

pub const ENROLLMENT_HANDOFF: &str = "enrollment.handoff.json";
pub(super) const ENROLLMENT_RESULT: &str = "enrollment.result.json";
const ENROLLMENT_CLEANUP: &str = "enrollment.cleanup";

fn cleanup_path(dir: &Path) -> PathBuf {
    dir.join("service").join(ENROLLMENT_CLEANUP)
}

pub(super) fn previous_enrollment(dir: &Path) -> Option<crate::config::Config> {
    crate::config::Config::previous_in(dir).filter(|cfg| cfg.enrollment.is_some())
}

fn cleanup_identity(old: Option<&crate::config::Config>) -> String {
    let Some((old, entry)) = old.and_then(|cfg| cfg.enrollment.as_ref().map(|entry| (cfg, entry))) else {
        return "no-enrollment".into();
    };
    let bytes = wire::host_key::fields(&[old.server.as_bytes(), entry.account.as_bytes(), old.id.as_bytes(), old.token.as_bytes()]);
    wire::crypto::hex(&wire::crypto::sha256(&bytes))
}

pub(super) fn invalidate_cleanup(dir: &Path) -> Result<()> {
    crate::config::write_private(&cleanup_path(dir), b"")
}

pub(super) fn record_cleanup(dir: &Path, old: Option<&crate::config::Config>) -> Result<()> {
    crate::config::write_private(&cleanup_path(dir), cleanup_identity(old).as_bytes())
}

pub(super) fn record_unused_workspace(dir: &Path, old: Option<&crate::config::Config>) -> Result<()> {
    match std::fs::read(cleanup_path(dir)) {
        // An empty receipt means a supervisor started an account job and never acknowledged
        // its cleanup. Preserve it if there is still an enrollment to run and drain. With no
        // saved enrollment and no workspace, the old supervisor's kill-on-close job is gone.
        Ok(receipt) if receipt.is_empty() && old.is_some() => Ok(()),
        Ok(_) => record_cleanup(dir, old),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => record_cleanup(dir, old),
        Err(error) => Err(error.into()),
    }
}

fn require_cleanup(dir: &Path, old: Option<&crate::config::Config>) -> Result<()> {
    anyhow::ensure!(std::fs::read_to_string(cleanup_path(dir)).is_ok_and(|id| id == cleanup_identity(old)),
        t("err.account_cleanup"));
    Ok(())
}

#[derive(serde::Deserialize, serde::Serialize)]
pub(super) struct EnrollmentHandoff {
    pub(super) draft: crate::EnrollmentDraft,
}

impl EnrollmentHandoff {
    fn keeps_workspace(&self, previous: Option<&crate::config::Config>) -> bool {
        previous.is_some_and(|old| self.draft.config.same_account(old))
    }

    pub(super) fn require_cleanup(&self, dir: &Path) -> Result<()> {
        let previous = previous_enrollment(dir);
        if !self.keeps_workspace(previous.as_ref()) {
            require_cleanup(dir, previous.as_ref())?;
        }
        Ok(())
    }
}

#[test]
fn account_move_requires_a_receipt_for_a_missing_or_different_enrollment() {
    let dir = std::env::temp_dir().join(format!("deskway-cleanup-receipt-{}", wire::crypto::hex(&wire::crypto::random::<8>())));
    std::fs::create_dir_all(dir.join("service")).unwrap();
    let config = |account: &str| serde_json::json!({
        "server": "https://desk.example", "id": "host", "token": "token", "name": "Desk",
        "enrollment": crate::auth::enrollment::Enrollment::new(
            account.into(), "host".into(), "token".into(), 1, &[7; 32],
        ),
    });
    let draft = serde_json::from_value(serde_json::json!({
        "config": config("new"), "login": "proof", "root": null,
    })).unwrap();
    let request = EnrollmentHandoff { draft };
    assert!(request.require_cleanup(&dir).is_err());
    record_unused_workspace(&dir, None).unwrap();
    assert!(request.require_cleanup(&dir).is_ok());
    invalidate_cleanup(&dir).unwrap();
    assert!(request.require_cleanup(&dir).is_err());
    record_cleanup(&dir, None).unwrap();
    assert!(request.require_cleanup(&dir).is_ok());

    crate::config::write_private(&dir.join("host.json"), &serde_json::to_vec(&config("old")).unwrap()).unwrap();
    assert!(request.require_cleanup(&dir).is_err());
    let mut old = crate::config::Config::previous_in(&dir).unwrap();
    old.token = "wrong enrollment token".into();
    record_cleanup(&dir, Some(&old)).unwrap();
    assert!(request.require_cleanup(&dir).is_err());
    let old = crate::config::Config::previous_in(&dir).unwrap();
    invalidate_cleanup(&dir).unwrap();
    record_unused_workspace(&dir, Some(&old)).unwrap();
    assert!(request.require_cleanup(&dir).is_err());
    record_cleanup(&dir, Some(&old)).unwrap();
    assert!(request.require_cleanup(&dir).is_ok());
    std::fs::rename(dir.join("host.json"), dir.join("signed-out.json")).unwrap();
    assert!(request.require_cleanup(&dir).is_ok());
    invalidate_cleanup(&dir).unwrap();
    assert!(request.require_cleanup(&dir).is_err());
}

#[test]
fn an_idle_supervisor_replaces_a_stale_receipt_after_enrollment_is_lost() {
    let dir = std::env::temp_dir().join(format!("deskway-cleanup-receipt-{}", wire::crypto::hex(&wire::crypto::random::<8>())));
    std::fs::create_dir_all(dir.join("service")).unwrap();
    crate::config::write_private(&dir.join("host.json"), br#"{"local_service": {}, "prevent_sleep": false}"#).unwrap();
    invalidate_cleanup(&dir).unwrap();

    assert!(crate::config::Config::load_from(&dir).is_err());
    let previous = previous_enrollment(&dir);
    assert!(previous.is_none());
    assert!(require_cleanup(&dir, previous.as_ref()).is_err());
    record_unused_workspace(&dir, previous.as_ref()).unwrap();
    assert!(require_cleanup(&dir, previous.as_ref()).is_ok());
}

/// Installs a draft in the service's private directory. The network service completes
/// enrollment with its own privileges and has access to the token of the old enrollment.
pub fn sign_in(from: &Path, remote_access: bool) -> Result<()> {
    anyhow::ensure!(is_elevated(), t("err.need_admin"));
    let mut draft: crate::EnrollmentDraft = serde_json::from_slice(&std::fs::read(from.join(ENROLLMENT_HANDOFF))?)
        .context("read the sign-in")?;
    draft.config.remote_access = remote_access;
    let dir = crate::service::machine_dir();
    draft.validate(&dir)?;
    let services = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let result = dir.join(ENROLLMENT_RESULT);
    let request = dir.join(ENROLLMENT_HANDOFF);
    let write = (|| {
        match std::fs::remove_file(&result) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        let handoff = EnrollmentHandoff { draft };
        crate::config::write_private(&request, &serde_json::to_vec(&handoff)?)?;
        Ok::<_, anyhow::Error>(handoff)
    })();
    let handoff = write?;
    let previous = previous_enrollment(&dir);
    let stop = stop_for_enrollment(&services, !handoff.keeps_workspace(previous.as_ref()))
        .and_then(|()| handoff.require_cleanup(&dir));
    restart_after_cleanup(&services, stop)?;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    loop {
        match std::fs::read(&result) {
            Ok(bytes) => {
                let outcome: Option<String> = serde_json::from_slice(&bytes)?;
                let _ = std::fs::remove_file(&result);
                return outcome.map_or(Ok(()), |message| Err(anyhow::anyhow!(message)));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        anyhow::ensure!(std::time::Instant::now() < deadline, t("err.not_done"));
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

/// The consent prompt authorizes exactly the local server root shown by this panel.
pub fn authorize_local_root(pin: &str) -> Result<()> {
    anyhow::ensure!(is_elevated(), t("err.need_admin"));
    let dir = crate::service::machine_dir();
    anyhow::ensure!(crate::settings::local_forces_settings(&dir), t("local.failed"));
    let pem = std::fs::read_to_string(crate::local_server::own_root_path(&dir))?;
    let der = deskway_server_connection::root_der(&pem)?;
    anyhow::ensure!(wire::crypto::hex(&wire::crypto::sha256(&der)) == pin, "the local root has changed");
    let trust = dir.join(TRUST_DIR);
    fresh_dir(&trust, &service_sddl()?)?;
    check_trust_dir(&trust)?;
    crate::config::write_private(&trust.join(crate::platform::HUB_ROOT), &der)
}

/// Signs the installed service out: the services start again, waiting for a sign-in. The
/// server and the service's folder keep this computer for the same account to take back
/// (`Config::sign_out`). Administrator.
pub fn sign_out() -> Result<()> {
    if !is_elevated() {
        bail!(t("err.need_admin"));
    }
    let dir = crate::service::machine_dir();
    crate::config::use_dir(dir.clone());
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let cleanup = stop_for_enrollment(&m, true)
        .and_then(|()| disable_local(&dir))
        .and_then(|()| remove_root_and_sign_out(&dir));
    restart_after_cleanup(&m, cleanup)
}

pub fn start_local(switch: bool, owner: String) -> Result<()> {
    use crate::{config::Config, local_server::{is_own, Preferences}};

    anyhow::ensure!(is_elevated(), t("err.need_admin"));
    let dir = crate::service::machine_dir();
    crate::config::use_dir(dir.clone());
    check_server_program(&program_dir().join(crate::local_server::SERVER_EXE))?;
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let cleanup = (|| {
        stop_for_enrollment(&m, switch)?;
        let mut setting = Config::local_service(&dir)?.unwrap_or_default();
        if setting.enabled {
            return Ok(());
        }
        let previous = Preferences::read(&dir, autostart().context("read automatic startup")?)?;
        if Config::load_from(&dir).is_ok_and(|cfg| !is_own(&dir, &cfg.server)) {
            anyhow::ensure!(switch, t("local.leave_first"));
            remove_root_and_sign_out(&dir)?;
        }
        setting.enable_for_panel(&dir, previous, owner)?;
        set_autostart(true)
    })();
    restart_after_cleanup(&m, cleanup)
}

pub fn stop_local_and_delete() -> Result<()> {
    if !is_elevated() {
        bail!(t("err.need_admin"));
    }
    let dir = crate::service::machine_dir();
    crate::config::use_dir(dir.clone());
    use crate::local_server::{delete_stopped_data, localized};
    let m = localized(ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT).map_err(Into::into), "local.delete_stop_failed")?;
    let cleanup = localized(stop_services(&m, false), "local.delete_stop_failed").and_then(|()| {
        delete_stopped_data(&dir, |own| {
            let clear = if own {
                crate::platform::remove_installed_server_root(&dir).and(remove_sign_in_roots(&dir))
            } else {
                Ok(())
            };
            clear.and(disable_local(&dir))
        })
    });
    cleanup.and(localized(run_services(&m), "local.delete_restart_failed"))
}

fn disable_local(dir: &Path) -> Result<()> {
    if let Some(mut setting) = crate::config::Config::local_service(dir)?.filter(|s| s.enabled || s.previous.is_some()) {
        setting.disable(dir, set_autostart)?;
    }
    Ok(())
}

fn remove_sign_in_roots(dir: &Path) -> Result<()> {
    let root = crate::config::remove_sign_in_root(dir);
    root.and(match std::fs::remove_file(dir.join(TRUST_DIR).join(crate::platform::HUB_ROOT)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e).context("revoke the hub's browser trust"),
    })
}

fn stop_services(m: &ServiceManager, replacement: bool) -> Result<()> {
    stop_and_wait(m, AGENT_SERVICE)?;
    // Ask panels to quit after stopping their supervisor and while the network service runs.
    if replacement { close_panels(m); }
    stop_and_wait(m, NET_SERVICE)?;
    stop_and_wait(m, RUNTIME_SERVICE)
}

fn stop_for_enrollment(m: &ServiceManager, clear_workspaces: bool) -> Result<()> {
    if clear_workspaces {
        match m.open_service(NET_SERVICE, ServiceAccess::QUERY_STATUS | ServiceAccess::USER_DEFINED_CONTROL) {
            Ok(service) if service.query_status()?.current_state == ServiceState::Running => {
                service.notify(super::net::CLOSE_WORKSPACES)?;
            }
            Ok(_) => {}
            Err(windows_service::Error::Winapi(e)) if e.raw_os_error() == Some(ERROR_SERVICE_DOES_NOT_EXIST.0 as i32) => {}
            Err(e) => return Err(e.into()),
        }
    }
    stop_and_wait(m, NET_SERVICE)?;
    if clear_workspaces {
        stop_and_wait(m, RUNTIME_SERVICE)?;
        stop_and_wait(m, AGENT_SERVICE)?;
    }
    Ok(())
}

fn remove_root_and_sign_out(dir: &Path) -> Result<()> {
    if let Ok(old) = crate::config::Config::load_from(dir) {
        require_cleanup(dir, Some(&old))?;
    }
    crate::platform::remove_installed_server_root(dir)?;
    crate::config::Config::sign_out()?;
    remove_sign_in_roots(dir)
}

fn restart_after_cleanup(m: &ServiceManager, cleanup: Result<()>) -> Result<()> {
    match (cleanup, run_services(m)) {
        (Err(cleanup), Err(restart)) => Err(cleanup.context(format!("restart the services: {restart:#}"))),
        (cleanup, restart) => cleanup.and(restart),
    }
}

/// Removes the program folder. Whatever else still uses it is closed first; what cannot go
/// now (this uninstaller's own program, and the window that started it) goes at the next
/// restart.
fn remove_program(keep: Option<u32>) {
    let dir = program_dir();
    if !dir.ends_with("Deskway") {
        return;
    }
    use super::files_in_use::{delete_at_restart, files_under, remove_tree};
    release(&files_under(&dir), keep);
    let exe = dir.join("deskway-host.exe");
    let removing_self = std::env::current_exe().ok().as_ref() == Some(&exe);
    remove_tree(&dir, &mut |path| {
        if path == exe && !removing_self && retry_program_file(|| match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }, std::thread::sleep).is_ok() {
            return;
        }
        if let Err(error) = delete_at_restart(path) {
            eprintln!("cannot delete {path:?} at restart: {error}");
        }
    });
}

/// `keep` is the uninstaller window that asked: it stays open to say it is done.
pub fn uninstall(purge: bool, purge_local: bool, keep: Option<u32>) -> Result<()> {
    if !is_elevated() {
        bail!(t("err.need_admin"));
    }
    let m = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let data = crate::service::machine_dir();
    let cleanup = (|| {
        stop_services(&m, true)?;
        remove_local_firewall(&program_dir().join(crate::local_server::SERVER_EXE))?;
        crate::platform::remove_installed_server_root(&data)?;
        disable_local(&data)
    })();
    if let Err(e) = cleanup {
        return restart_after_cleanup(&m, Err(e));
    }
    let hub = crate::local_server::data_dir(&data);
    for name in [AGENT_SERVICE, NET_SERVICE, RUNTIME_SERVICE] {
        if let Ok(s) = m.open_service(name, ServiceAccess::DELETE) {
            s.delete()?;
        }
    }
    remove_legacy_run_entry()?;
    unsafe {
        let _ = RegDeleteTreeW(HKEY_LOCAL_MACHINE, &HSTRING::from(UNINSTALL_KEY));
    }
    let _ = std::fs::remove_file(start_menu_link());
    remove_program(keep);
    let _ = std::fs::remove_dir_all(data.join("service"));
    if purge_local {
        if crate::config::Config::load_from(&data).is_ok_and(|cfg| crate::local_server::is_own(&data, &cfg.server)) {
            crate::config::Config::forget_in(&data)?;
        }
        crate::local_server::remove_data(&data)?;
    }
    if purge {
        if !purge_local && hub.exists() {
            crate::config::Config::forget_in(&data)?;
            for entry in std::fs::read_dir(&data)? {
                let entry = entry?;
                if entry.path() == hub || entry.file_name() == "host.json" {
                    continue;
                }
                if entry.file_type()?.is_dir() {
                    remove_data_dir(&entry.path())?;
                } else {
                    std::fs::remove_file(entry.path())?;
                }
            }
        } else {
            remove_data_dir(&data)?;
        }
    }
    Ok(())
}

fn remove_data_dir(path: &Path) -> Result<()> {
    std::fs::remove_dir_all(path).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) })?;
    Ok(())
}
