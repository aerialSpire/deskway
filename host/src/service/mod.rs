//! Windows: the two services, the agent they run, the pipes between Deskway's processes and
//! installing it all. Windows has one process model: the network service and the agent.
//!
//! `Deskway` runs as LocalSystem. Its only job is to keep processes running in the console
//! session, inside a job that dies with the service: the agent, with a copy of its own token
//! moved to that session and every privilege the agent does not need removed; while someone is
//! signed in there, the user worker ([`worker`]) as that person; and while the AI switch also
//! allows administrator rights and that person is an administrator, the admin worker with
//! their elevated token. It also keeps the signed-in person's panel running, outside the
//! jobs so it can reconnect after a service restart. It has no network code and accepts no requests.
//!
//! `DeskwayNet` runs as the virtual account `NT SERVICE\DeskwayNet` and hosts [`net`].

use std::ffi::{c_void, OsString};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use windows::core::{HSTRING, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Security::*;
use windows::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
use windows::Win32::System::JobObjects::*;
use windows::Win32::System::RemoteDesktop::{WTSGetActiveConsoleSessionId, WTSQueryUserToken};
use windows::Win32::System::Threading::*;
use windows_service::service::{ServiceControl, ServiceControlAccept, ServiceExitCode, ServiceState, ServiceStatus, ServiceType};
use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
use windows_service::{define_windows_service, service_dispatcher};

pub mod agent;
pub mod files_in_use;
pub mod harden;
pub mod install;
pub mod ipc;
pub mod net;
mod presence;
pub mod watch;
pub mod worker;

use crate::kept::Kept;
use crate::logging::log_to;
use net::{AGENT_SERVICE, NET_SERVICE};

/// The machine-wide folder of the installed services. Taken from the system, never from
/// environment variables, which a user can set for their own elevated programs.
pub fn machine_dir() -> PathBuf {
    crate::platform::known_folder(crate::platform::KnownFolder::ProgramData).join("Deskway")
}

pub(super) const RUNTIME_SERVICE: &str = "DeskwayTerminals";
define_windows_service!(ffi_runtime_main, runtime_main);
define_windows_service!(ffi_agent_main, agent_main);
define_windows_service!(ffi_net_main, net_main);

pub fn run_runtime_service() -> Result<()> {
    service_dispatcher::start(RUNTIME_SERVICE, ffi_runtime_main).context("not started by the service manager")
}

// Independent SCM lifetime. No desktop or network access. The only user
// process in this job is the terminal worker, never the file or admin worker.
fn runtime_main(_args: Vec<OsString>) {
    harden::privileged();
    let _log = log_to(&machine_dir().join("terminal-service.log"));
    let (tx, rx) = channel();
    let Ok(h) = service_control_handler::register(RUNTIME_SERVICE, move |control| match control {
        ServiceControl::Stop | ServiceControl::Shutdown => {
            let _ = tx.send(());
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    }) else { return };
    let ready = || h.set_service_status(status(ServiceState::Running, ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN));
    if let Err(error) = supervise_terminals(rx, ready) {
        eprintln!("terminal service: {error:#}");
    }
    let _ = h.set_service_status(status(ServiceState::Stopped, ServiceControlAccept::empty()));
}

fn supervise_terminals(rx: std::sync::mpsc::Receiver<()>, ready: impl FnOnce() -> windows_service::Result<()>) -> Result<()> {
    let exe = std::env::current_exe()?;
    if exe.parent() != Some(install::program_dir().as_path()) { bail!("invalid terminal service path"); }
    install::secure_service_dir()?;
    let job = KillJob::new(false)?;
    ready()?;
    let mut runtime = Kept::new("terminal runtime");
    let machine = machine_dir();
    let mut owner: Option<crate::config::Config> = None;
    loop {
        if let Ok(current) = crate::config::Config::load_from(&machine) {
            if owner.as_ref().is_some_and(|old| !old.same_account(&current)
                && (old.enrollment.is_some() || current.enrollment.is_some() || old.id != current.id || old.server != current.server)) {
                runtime.stop();
            }
            owner = Some(current);
        }
        let session = unsafe { WTSGetActiveConsoleSessionId() };
        if session != u32::MAX && owner.is_some() && !machine.join(install::ENROLLMENT_HANDOFF).exists() {
            match console_token(session) {
                Ok(Some((token, logon))) => {
                    runtime.keep((session, logon), || {
                        let image = install::runtime_image(&install::program_dir())?;
                        launch_worker(&image, &token, &job, worker::Kind::Terminal)
                    });
                }
                Ok(None) => runtime.stop(),
                Err(e) => eprintln!("terminal user: {e:#}"),
            }
        }
        if !matches!(rx.recv_timeout(Duration::from_secs(2)), Err(RecvTimeoutError::Timeout)) { break; }
    }
    runtime.stop();
    job.terminate_and_wait()
}

pub fn run_agent_service() -> Result<()> {
    service_dispatcher::start(AGENT_SERVICE, ffi_agent_main).context("not started by the service manager")
}

pub fn run_net_service() -> Result<()> {
    service_dispatcher::start(NET_SERVICE, ffi_net_main).context("not started by the service manager")
}

fn status(state: ServiceState, accept: ServiceControlAccept) -> ServiceStatus {
    ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: state,
        controls_accepted: accept,
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::from_secs(5),
        process_id: None,
    }
}

fn net_main(_args: Vec<OsString>) {
    let _log = log_to(&crate::service::machine_dir().join("net.log"));
    // Stopped is reported before the process ends: a process that just ends is a crash to the
    // service manager, which its recovery actions answer with a restart.
    let (done, rx) = channel::<()>();
    let handler = |c| match c {
        ServiceControl::Stop | ServiceControl::Shutdown => {
            net::stop();
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        // From the installer: returns once the panels have quit (or a few seconds passed).
        ServiceControl::UserEvent(code) if code == net::CLOSE_PANELS => {
            net::close_panels();
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::UserEvent(code) if code == net::CLOSE_WORKSPACES => {
            net::prepare_cleanup();
            ServiceControlHandlerResult::NoError
        }
        _ => ServiceControlHandlerResult::NotImplemented,
    };
    let Ok(h) = service_control_handler::register(NET_SERVICE, handler) else { return };
    let _ = h.set_service_status(status(ServiceState::Running, ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN));
    // It runs until it fails or the service manager stops it; its threads end with the process.
    std::thread::spawn(move || {
        if let Err(e) = net::run(false, false) {
            eprintln!("network service stopped: {e:#}");
        }
        let _ = done.send(());
    });
    let _ = rx.recv();
    let _ = h.set_service_status(status(ServiceState::Stopped, ServiceControlAccept::empty()));
}

fn agent_main(_args: Vec<OsString>) {
    harden::privileged();
    let dir = crate::service::machine_dir().join("service");
    let _log = log_to(&dir.join("service.log"));
    let (tx, rx) = channel::<bool>();
    let handler = move |c| match c {
        ServiceControl::Stop | ServiceControl::Shutdown => {
            let _ = tx.send(true);
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::SessionChange(_) => {
            let _ = tx.send(false);
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    };
    let Ok(h) = service_control_handler::register(AGENT_SERVICE, handler) else { return };
    let accept = ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN | ServiceControlAccept::SESSION_CHANGE;
    let _ = h.set_service_status(status(ServiceState::Running, accept));
    if let Err(e) = supervise(&dir, &rx) {
        eprintln!("service stopped: {e:#}");
    }
    let _ = h.set_service_status(status(ServiceState::Stopped, ServiceControlAccept::empty()));
}

/// The installed program, which only administrators can replace.
fn installed_exe() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let expected = install::program_dir().join("deskway-host.exe");
    if !exe.eq(&expected) {
        bail!("refusing to start an agent from {}: only {} is trusted", exe.display(), expected.display());
    }
    Ok(exe)
}

fn supervise(dir: &Path, rx: &std::sync::mpsc::Receiver<bool>) -> Result<()> {
    let exe = installed_exe()?;
    install::secure_service_dir()?;
    // A fresh pipe key every start, so a leaked old key stops working.
    let _ = std::fs::remove_file(dir.join("ipc.key.new"));
    ipc::load_key(&dir.join("ipc.key.new"), true)?;
    std::fs::rename(dir.join("ipc.key.new"), dir.join("ipc.key"))?;
    let job = KillJob::new(false)?;
    let mut agent = Kept::new("agent");
    let mut worker = Kept::new("worker");
    let mut admin = Kept::new("admin worker");
    let machine = machine_dir();
    let mut workspace = None::<(crate::config::Config, KillJob)>;
    let mut presence = presence::Presence::default();
    let mut network_stop = None;
    loop {
        match rx.recv_timeout(Duration::from_secs(2)) {
            Ok(true) | Err(RecvTimeoutError::Disconnected) => break,
            Ok(false) | Err(RecvTimeoutError::Timeout) => {}
        }
        let restoring = network_stop.is_some();
        if restoring && install::stop_network_now(&mut network_stop) {
            break;
        }
        let session = unsafe { WTSGetActiveConsoleSessionId() };
        if session != u32::MAX {
            agent.keep(session, || launch_agent(&exe, session, &job));
        }
        let console = match console_token(session) {
            Ok(console) => console,
            Err(error) => {
                eprintln!("cannot identify the console user: {error:#}");
                None
            }
        };
        let sign_in = console.as_ref().map(|(_, logon)| (session, *logon));
        let present = console.as_ref().and_then(|(token, _)| {
            match ipc::WorkspaceIdentity::read(token.0) {
                Ok(identity) => net::panel_present(identity).ok(),
                Err(error) => {
                    eprintln!("cannot read the console user identity: {error:#}");
                    None
                }
            }
        });
        match presence.tick(sign_in, present, Instant::now()) {
            Some(presence::Action::Start) => {
                if let Err(error) = launch_panel(&exe, &console.as_ref().unwrap().0) {
                    eprintln!("cannot start panel: {error:#}");
                }
            }
            Some(presence::Action::StopServices) if !restoring && install::stop_network_now(&mut network_stop) => break,
            _ => {}
        }
        if session == u32::MAX {
            continue; // between sessions
        }
        // Enrollment runs in DeskwayNet before it accepts workspace connections.
        if machine.join(install::ENROLLMENT_HANDOFF).exists() {
            continue;
        }
        let Ok(cfg) = crate::config::Config::load_from(&machine) else { continue };
        if workspace.is_none() {
            let account = KillJob::new(false)?;
            install::invalidate_cleanup(&machine)?;
            workspace = Some((cfg.clone(), account));
        }
        let (_, account) = workspace.as_ref().unwrap();
        // Nobody is signed in yet (the sign-in screen): no worker to start. Each failed start
        // would lengthen the wait before the first one once the person signs in to this session.
        let Some((token, _)) = &console else { continue };
        let launch = |kind| launch_worker(&exe, token, account, kind);
        worker.keep(session, || launch(worker::Kind::User));
        if cfg.remote_access && cfg.enrollment.is_some_and(|key| {
            matches!(key.ai_access(), crate::auth::enrollment::AiAccess::On { admin: true })
        }) {
            admin.keep(session, || launch(worker::Kind::Admin));
        } else {
            admin.stop();
        }
    }
    let previous = install::previous_enrollment(&machine);
    if let Some((old, account)) = workspace {
        account.terminate_and_wait()?;
        // A restart may have refreshed this enrollment, or its saved identity may be gone.
        let drained = previous.as_ref().map(|cfg| if cfg.same_account(&old) { cfg } else { &old });
        install::record_cleanup(&machine, drained)?;
    } else {
        install::record_unused_workspace(&machine, previous.as_ref())?;
    }
    Ok(())
}

struct Child(HANDLE, Option<KillJob>);

impl Child {
    fn kill(&self) {
        unsafe {
            let _ = TerminateProcess(self.0, 0);
        }
    }
}

impl crate::kept::Child for Child {
    fn running(&mut self) -> bool {
        unsafe { WaitForSingleObject(self.0, 0) == WAIT_TIMEOUT }
    }
    fn stop(&mut self) {
        if let Some(job) = &self.1 {
            if let Err(error) = job.terminate_and_wait() {
                eprintln!("workspace process cleanup: {error:#}");
            }
        } else {
            self.kill();
        }
    }
}

impl Drop for Child {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

/// A workspace job keeps descendants after their launcher exits, including across a network
/// service restart. Each worker has a nested job for independent stop and console changes.
struct KillJob(HANDLE);

impl KillJob {
    fn new(breakaway: bool) -> Result<KillJob> {
        unsafe {
            let job = KillJob(CreateJobObjectW(None, None)?);
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
            if breakaway {
                info.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_BREAKAWAY_OK;
            }
            SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &info as *const _ as _, size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32)?;
            Ok(job)
        }
    }

    fn active_processes(&self) -> Result<u32> {
        let mut counts = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        unsafe {
            QueryInformationJobObject(Some(self.0), JobObjectBasicAccountingInformation,
                (&mut counts as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32, None)?;
        }
        Ok(counts.ActiveProcesses)
    }

    fn terminate_and_wait(&self) -> Result<()> {
        if self.active_processes()? == 0 {
            return Ok(());
        }
        unsafe { TerminateJobObject(self.0, 1)?; }
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while self.active_processes()? != 0 {
            anyhow::ensure!(std::time::Instant::now() < deadline, "workspace processes are still running");
            std::thread::sleep(Duration::from_millis(30));
        }
        Ok(())
    }

    /// Put the service in the job before it creates children, so they join at creation.
    /// Windows closes this non-inheritable handle when the service process exits.
    fn keep_service_children() -> Result<()> {
        let job = Self::new(true)?;
        unsafe { AssignProcessToJobObject(job.0, GetCurrentProcess()) }
            .context("assign DeskwayNet to its child process job")?;
        std::mem::forget(job);
        Ok(())
    }
}

impl Drop for KillJob {
    fn drop(&mut self) {
        unsafe { let _ = CloseHandle(self.0); }
    }
}

#[test]
fn the_account_job_drains_descendants_after_their_parent_has_exited() {
    let account = KillJob::new(false).unwrap();
    let admin = KillJob::new(false).unwrap();
    let mut line: Vec<u16> = "cmd.exe /d /c start \"\" /b ping.exe -n 40 127.0.0.1 >NUL\0".encode_utf16().collect();
    unsafe {
        let mut startup = STARTUPINFOW { cb: size_of::<STARTUPINFOW>() as u32, ..Default::default() };
        let mut process = PROCESS_INFORMATION::default();
        CreateProcessW(None, Some(PWSTR(line.as_mut_ptr())), None, None, false,
            CREATE_NO_WINDOW | CREATE_SUSPENDED, None, None, &mut startup, &mut process).unwrap();
        let child = Child(process.hProcess, None);
        let thread = Owned(process.hThread);
        if let Err(error) = AssignProcessToJobObject(account.0, child.0)
            .and_then(|()| AssignProcessToJobObject(admin.0, child.0))
        {
            child.kill();
            panic!("cannot assign test process: {error}");
        }
        assert_ne!(ResumeThread(thread.0), u32::MAX);
        assert_eq!(WaitForSingleObject(child.0, 3000), WAIT_OBJECT_0);
    }
    assert!(admin.active_processes().unwrap() > 0);
    assert!(account.active_processes().unwrap() > 0);
    admin.terminate_and_wait().unwrap();
    assert_eq!(account.active_processes().unwrap(), 0);
    account.terminate_and_wait().unwrap();
}

struct Owned(HANDLE);
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn console_token(session: u32) -> Result<Option<(Owned, i64)>> {
    if session == u32::MAX {
        return Ok(None);
    }
    let mut handle = HANDLE::default();
    let token = match unsafe { WTSQueryUserToken(session, &mut handle) } {
        Ok(()) => Owned(handle),
        Err(error) if error.code() == ERROR_NO_TOKEN.to_hresult() => return Ok(None),
        Err(error) => return Err(error).context("query the console user token"),
    };
    unsafe {
        let mut stats = TOKEN_STATISTICS::default();
        GetTokenInformation(token.0, TokenStatistics, Some((&mut stats as *mut TOKEN_STATISTICS).cast()),
            size_of::<TOKEN_STATISTICS>() as u32, &mut 0)?;
        let logon = (i64::from(stats.AuthenticationId.HighPart) << 32) | i64::from(stats.AuthenticationId.LowPart);
        Ok(Some((token, logon)))
    }
}

struct EnvironmentBlock(*mut c_void);

impl EnvironmentBlock {
    fn new(token: &Owned) -> Result<Self> {
        let mut block = std::ptr::null_mut();
        unsafe { CreateEnvironmentBlock(&mut block, Some(token.0), false) }.context("their environment")?;
        Ok(Self(block))
    }
}

impl Drop for EnvironmentBlock {
    fn drop(&mut self) {
        unsafe { let _ = DestroyEnvironmentBlock(self.0); }
    }
}

fn user_startup() -> STARTUPINFOW {
    STARTUPINFOW { cb: size_of::<STARTUPINFOW>() as u32,
        lpDesktop: PWSTR(windows::core::w!("winsta0\\default").0.cast_mut()), ..Default::default() }
}

fn user_command(exe: &Path, args: &str) -> (HSTRING, HSTRING, Vec<u16>) {
    use std::os::windows::ffi::OsStrExt;
    let app = HSTRING::from(exe.as_os_str());
    let dir = HSTRING::from(exe.parent().unwrap_or(exe).as_os_str());
    let cmd = ['"' as u16].into_iter().chain(exe.as_os_str().encode_wide())
        .chain("\" ".encode_utf16()).chain(args.encode_utf16()).chain([0]).collect();
    (app, dir, cmd)
}

/// Starts the ordinary tray panel as the console user, with no inherited handles or job.
fn launch_panel(exe: &Path, token: &Owned) -> Result<()> {
    let (app, dir, mut cmd) = user_command(exe, "--at-login");
    let startup = user_startup();
    let env = EnvironmentBlock::new(token)?;
    let mut process = PROCESS_INFORMATION::default();
    unsafe {
        CreateProcessAsUserW(Some(token.0), &app, Some(PWSTR(cmd.as_mut_ptr())), None, None,
            false, CREATE_UNICODE_ENVIRONMENT, Some(env.0), &dir, &startup, &mut process)?;
        let _process = Owned(process.hProcess);
        let _thread = Owned(process.hThread);
    }
    Ok(())
}

/// Removes privileges the agent never needs. It stays SYSTEM, which is what lets it open the
/// secure desktops, but cannot create tokens, act as the OS or load drivers.
fn strip_privileges(token: HANDLE) {
    // SeImpersonate: files from the controller are written, and files sent to it are read, as
    // the signed-in user rather than as SYSTEM.
    let keep = ["SeChangeNotifyPrivilege", "SeImpersonatePrivilege"];
    unsafe {
        let mut len = 0u32;
        let _ = GetTokenInformation(token, TokenPrivileges, None, 0, &mut len);
        let mut buf = vec![0u8; len as usize];
        if GetTokenInformation(token, TokenPrivileges, Some(buf.as_mut_ptr() as _), len, &mut len).is_err() {
            return;
        }
        let list = &*(buf.as_ptr() as *const TOKEN_PRIVILEGES);
        let items = std::slice::from_raw_parts(list.Privileges.as_ptr(), list.PrivilegeCount as usize);
        for p in items {
            let mut name = [0u16; 64];
            let mut n = name.len() as u32;
            let _ = LookupPrivilegeNameW(None, &p.Luid, Some(PWSTR(name.as_mut_ptr())), &mut n);
            let name = String::from_utf16_lossy(&name[..n as usize]);
            if keep.contains(&name.as_str()) {
                continue;
            }
            let tp = TOKEN_PRIVILEGES { PrivilegeCount: 1, Privileges: [LUID_AND_ATTRIBUTES { Luid: p.Luid, Attributes: SE_PRIVILEGE_REMOVED }] };
            let _ = AdjustTokenPrivileges(token, false, Some(&tp), 0, None, None);
        }
    }
}

/// The person's administrator token: the elevated one linked to theirs under UAC, or theirs when
/// it is elevated already; an error for someone who is not an administrator.
unsafe fn admin_token(user: HANDLE) -> Result<Owned> {
    use windows::Win32::Security::{TokenElevation, TokenElevationType, TokenElevationTypeLimited, TokenLinkedToken, TOKEN_ELEVATION, TOKEN_ELEVATION_TYPE, TOKEN_LINKED_TOKEN};
    unsafe {
        let mut kind = TOKEN_ELEVATION_TYPE(0);
        let mut len = 0u32;
        GetTokenInformation(user, TokenElevationType, Some(&mut kind as *mut _ as _), size_of::<TOKEN_ELEVATION_TYPE>() as u32, &mut len)?;
        if kind == TokenElevationTypeLimited {
            let mut linked = TOKEN_LINKED_TOKEN::default();
            GetTokenInformation(user, TokenLinkedToken, Some(&mut linked as *mut _ as _), size_of::<TOKEN_LINKED_TOKEN>() as u32, &mut len).context("their administrator token")?;
            return Ok(Owned(linked.LinkedToken));
        }
        let mut e = TOKEN_ELEVATION::default();
        GetTokenInformation(user, TokenElevation, Some(&mut e as *mut _ as _), size_of::<TOKEN_ELEVATION>() as u32, &mut len)?;
        if e.TokenIsElevated == 0 {
            bail!("the person signed in is not an administrator");
        }
        let mut dup = HANDLE::default();
        DuplicateTokenEx(user, TOKEN_ALL_ACCESS, None, SecurityAnonymous, TokenPrimary, &mut dup)?;
        Ok(Owned(dup))
    }
}

/// A worker (`worker::Kind`) as the signed-in user. Its key goes where the network service reads it and
/// to the worker on its standard input, the one handle it inherits.
fn launch_worker(exe: &Path, person: &Owned, job: &KillJob, kind: worker::Kind) -> Result<Child> {
    use windows::Win32::Storage::FileSystem::WriteFile;
    use windows::Win32::System::Pipes::CreatePipe;
    // A piped user program can leave this worker's job, but stays in the account job.
    let workspace = KillJob::new(kind == worker::Kind::User)?;
    unsafe {
        let admin = (kind == worker::Kind::Admin).then(|| admin_token(person.0)).transpose()?;
        let user = admin.as_ref().unwrap_or(person);
        let env = EnvironmentBlock::new(user)?;

        let inherit = SECURITY_ATTRIBUTES { nLength: size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: std::ptr::null_mut(), bInheritHandle: true.into() };
        let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
        CreatePipe(&mut read, &mut write, Some(&inherit), 0)?;
        let (read, write) = (Owned(read), Owned(write));
        SetHandleInformation(write.0, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0))?;

        // Only the pipe's read end is inherited, whatever else this process holds.
        let mut size = 0usize;
        let _ = InitializeProcThreadAttributeList(None, 1, None, &mut size);
        let mut attr_buf = vec![0u8; size];
        let attrs = LPPROC_THREAD_ATTRIBUTE_LIST(attr_buf.as_mut_ptr() as _);
        InitializeProcThreadAttributeList(Some(attrs), 1, None, &mut size)?;
        let handles = [read.0];
        UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize, Some(handles.as_ptr() as _), size_of::<HANDLE>(), None, None)?;

        let mut si = STARTUPINFOEXW { StartupInfo: user_startup(), ..Default::default() };
        si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = read.0;
        si.lpAttributeList = attrs;
        let (app, dir, mut cmd) = user_command(exe, kind.args());
        let mut pi = PROCESS_INFORMATION::default();
        let r = CreateProcessAsUserW(
            Some(user.0),
            &app,
            Some(PWSTR(cmd.as_mut_ptr())),
            None,
            None,
            true,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT,
            Some(env.0),
            &dir,
            &si.StartupInfo,
            &mut pi,
        );
        DeleteProcThreadAttributeList(attrs);
        r.context("CreateProcessAsUser")?;
        let child = Child(pi.hProcess, Some(workspace));
        let started = (|| -> Result<()> {
            AssignProcessToJobObject(job.0, pi.hProcess).with_context(|| format!("assign the {} to the job", kind.what()))?;
            AssignProcessToJobObject(child.1.as_ref().unwrap().0, pi.hProcess).context("assign the worker to its workspace job")?;
            // A new key for every worker: the one before it no longer connects.
            let key = wire::crypto::random::<32>();
            crate::config::write_private(&kind.key_path(), &key)?;
            WriteFile(write.0, Some(&key), None, None).context("hand the worker its key")?;
            Ok(())
        })();
        drop(write);
        if let Err(e) = started {
            child.kill();
            let _ = CloseHandle(pi.hThread);
            return Err(e);
        }
        ResumeThread(pi.hThread);
        let _ = CloseHandle(pi.hThread);
        Ok(child)
    }
}

fn launch_agent(exe: &Path, session: u32, job: &KillJob) -> Result<Child> {
    unsafe {
        let mut own = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_DUPLICATE | TOKEN_QUERY, &mut own)?;
        let own = Owned(own);
        let mut primary = HANDLE::default();
        DuplicateTokenEx(own.0, TOKEN_ALL_ACCESS, None, SecurityAnonymous, TokenPrimary, &mut primary)?;
        let primary = Owned(primary);
        // Moving a token to another session needs the TCB privilege, which this service has.
        SetTokenInformation(primary.0, TokenSessionId, &session as *const u32 as _, 4).context("set session")?;
        strip_privileges(primary.0);

        // The agent may not start other programs.
        let mut size = 0usize;
        let _ = InitializeProcThreadAttributeList(None, 1, None, &mut size);
        let mut attr_buf = vec![0u8; size];
        let attrs = LPPROC_THREAD_ATTRIBUTE_LIST(attr_buf.as_mut_ptr() as _);
        InitializeProcThreadAttributeList(Some(attrs), 1, None, &mut size)?;
        let child_policy: u32 = 1; // PROCESS_CREATION_CHILD_PROCESS_RESTRICTED
        UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY as usize, Some(&child_policy as *const u32 as _), 4, None, None)?;

        let mut desktop: Vec<u16> = "winsta0\\default\0".encode_utf16().collect();
        let mut si = STARTUPINFOEXW::default();
        si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        si.StartupInfo.lpDesktop = PWSTR(desktop.as_mut_ptr());
        si.lpAttributeList = attrs;
        let exe_str = exe.to_string_lossy().to_string();
        let mut cmd: Vec<u16> = format!("\"{exe_str}\" agent\0").encode_utf16().collect();
        let dir = HSTRING::from(exe.parent().unwrap_or(exe).as_os_str());
        let mut pi = PROCESS_INFORMATION::default();
        let r = CreateProcessAsUserW(
            Some(primary.0),
            &HSTRING::from(exe_str.as_str()),
            Some(PWSTR(cmd.as_mut_ptr())),
            None,
            None,
            false,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_SUSPENDED,
            None,
            &dir,
            &si.StartupInfo,
            &mut pi,
        );
        DeleteProcThreadAttributeList(attrs);
        r.context("CreateProcessAsUser")?;
        let child = Child(pi.hProcess, None);
        if let Err(e) = AssignProcessToJobObject(job.0, pi.hProcess) {
            child.kill();
            let _ = CloseHandle(pi.hThread);
            return Err(e).context("assign agent to job");
        }
        ResumeThread(pi.hThread);
        let _ = CloseHandle(pi.hThread);
        Ok(child)
    }
}
