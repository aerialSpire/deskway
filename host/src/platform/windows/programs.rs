//! Programs an AI client starts through PowerShell, with pipes or in a terminal (ConPTY).
//! The installed workspace worker's job owns the full process tree.

use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::io::{self, Write};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, BorrowedHandle, FromRawHandle};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::Instant;

use windows::core::{HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_MORE_DATA, HANDLE, INVALID_HANDLE_VALUE, STILL_ACTIVE, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::System::Console::{ClosePseudoConsole, CreatePseudoConsole, ResizePseudoConsole, COORD, HPCON};
use windows::Win32::System::JobObjects::*;
use windows::Win32::System::Pipes::CreatePipe;
use windows::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess, InitializeProcThreadAttributeList, TerminateProcess, UpdateProcThreadAttribute, WaitForSingleObject, CREATE_BREAKAWAY_FROM_JOB, EXTENDED_STARTUPINFO_PRESENT, INFINITE, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_CREATION_FLAGS, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, STARTF_USESTDHANDLES, STARTUPINFOEXW,
};

use crate::platform::Pty;
use crate::platform::pty::{ProgramSource, PtyEvents, PtyInput};
use crate::platform::shells::{BrowserPtys, OpenedPty, PtyRequest, Catalog, Directories, DirectoryUse, ShellEntry};
use crate::session::terminal::osc::{Scanner, Signal, reported_directory};
use wire::types::ShellChoice;
use crate::workspace::procs::{Program, Started};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Whether this process has administrator rights (the admin worker; a host run elevated).
fn elevated() -> bool {
    token_elevation().unwrap_or(false)
}

pub(super) fn token_elevation() -> io::Result<bool> {
    use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
        let mut e = TOKEN_ELEVATION::default();
        let mut len = 0u32;
        let result = GetTokenInformation(token, TokenElevation, Some(&mut e as *mut _ as _), size_of::<TOKEN_ELEVATION>() as u32, &mut len);
        let _ = CloseHandle(token);
        result?;
        Ok(e.TokenIsElevated != 0)
    }
}

/// `elevated`, asked of a process without administrator rights, is refused: on Windows the
/// process's own rights decide (the admin worker has them).
fn rights(elevated_asked: bool) -> std::io::Result<()> {
    if elevated_asked && !elevated() {
        return Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "this process has no administrator rights"));
    }
    Ok(())
}

/// PowerShell for AI programs. Interactive terminals detect their catalog in the user workspace.
fn powershell() -> &'static Path {
    static POWERSHELL: OnceLock<PathBuf> = OnceLock::new();
    POWERSHELL.get_or_init(|| {
        let program_files = super::known_folder(super::KnownFolder::ProgramFiles);
        let system = super::known_folder(super::KnownFolder::System);
        select_powershell(pwsh_candidates(), &program_files, &system, Path::is_file)
    })
}

fn pwsh_candidates() -> impl Iterator<Item = PathBuf> {
    // Resolve relative PATH entries before passing an executable to either launch API.
    let path = std::env::var_os("PATH");
    path.iter().flat_map(std::env::split_paths).filter_map(|dir| std::path::absolute(dir.join("pwsh.exe")).ok())
        .collect::<Vec<_>>().into_iter()
}

fn windows_powershell(system: &Path) -> PathBuf {
    system.join(r"WindowsPowerShell\v1.0\powershell.exe")
}

fn find_pwsh(path_candidates: impl IntoIterator<Item = PathBuf>, program_files: &Path, mut is_file: impl FnMut(&Path) -> bool) -> Option<PathBuf> {
    path_candidates.into_iter()
        .chain(std::iter::once(program_files.join(r"PowerShell\7\pwsh.exe")))
        .find(|candidate| is_file(candidate))
}

fn select_powershell(path_candidates: impl IntoIterator<Item = PathBuf>, program_files: &Path, system: &Path, is_file: impl FnMut(&Path) -> bool) -> PathBuf {
    find_pwsh(path_candidates, program_files, is_file).unwrap_or_else(|| windows_powershell(system))
}

#[cfg(test)]
#[test]
fn powershell_prefers_path_then_program_files_then_windows_powershell() {
    let program_files = Path::new(r"C:\Program Files");
    let system = Path::new(r"D:\Windows\System32");
    let first = r"C:\tools\pwsh.exe";
    let second = r"C:\other tools\pwsh.exe";
    let installed = r"C:\Program Files\PowerShell\7\pwsh.exe";
    let built_in = r"D:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe";
    for (files, expected) in [
        (&[first, second, installed][..], first),
        (&[second, installed], second),
        (&[installed], installed),
        (&[], built_in),
    ] {
        let is_file = |candidate: &Path| candidate == Path::new(built_in) || files.iter().any(|file| candidate == Path::new(file));
        let candidates = || [first, second].map(PathBuf::from);
        let selected = select_powershell(candidates(), program_files, system, is_file);
        assert_eq!(selected, Path::new(expected), "files: {files:?}");
        let catalog = windows_catalog(candidates(), program_files, system, [], is_file).unwrap();
        assert_eq!(catalog.effective(Some("missing")).executable, selected);
    }
}

fn powershell_line(args: &str) -> OsString {
    launch_line(powershell(), args)
}

fn launch_line(executable: &Path, args: &str) -> OsString {
    let mut line = OsString::from("\"");
    line.push(executable);
    line.push("\" ");
    line.push(args);
    line
}

/// Starts `command` with its output piped. Installed user workers keep it in the account job.
pub fn start_program(command: &str, cwd: Option<&str>, elevated: bool, account_job: bool) -> std::io::Result<Child> {
    rights(elevated)?;
    // Its output in UTF-8, as it is read: PowerShell and the programs it starts (which take the
    // console's code page from it) would otherwise write in the system's (GBK and the like).
    let command = format!("[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n{command}");
    let flags = if account_job { CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB.0 } else { CREATE_NO_WINDOW };
    let mut child = Command::new(powershell());
    child.args(["-NoProfile", "-NonInteractive", "-Command", &command])
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .creation_flags(flags);
    if let Some(dir) = cwd {
        child.current_dir(dir);
    }
    child.spawn()
}

/// Starts `command` (PowerShell itself, when there is none) in a terminal of `cols` × `rows`.
pub fn start_terminal(command: Option<&str>, cwd: Option<&str>, cols: u16, rows: u16, elevated: bool) -> std::io::Result<Started> {
    rights(elevated)?;
    let mut line = powershell_line("-NoLogo -NoProfile");
    if command.is_none() {
        // A plain prompt: PSReadLine redraws the line with cursor moves, which read as text
        // without them (`proc_read`) come out as the same input more than once.
        line.push(" -NoExit -Command Remove-Module PSReadLine -ErrorAction SilentlyContinue");
    }
    if let Some(c) = command {
        // As UTF-16 in base64: the command line takes it whatever quotes it has.
        line.push(format!(" -EncodedCommand {}", encode_powershell(c)));
    }
    let (mut program, mut input, output) = start_console(&line, cwd.map(OsStr::new), cols, rows, None, None)?;
    program.input = Some(match PtyInput::start(move |bytes| input.write_all(bytes), Arc::new(|| {})) {
        Ok(writer) => writer,
        Err(error) => {
            let _ = program.kill();
            return Err(error);
        }
    });
    Ok(Started { program: Box::new(program), output: vec![Box::new(output)] })
}

fn start_console(line: &OsStr, cwd: Option<&OsStr>, cols: u16, rows: u16, browser: Option<(&Job, &dyn Fn() -> bool)>, environment: Option<&[u16]>) -> io::Result<(Terminal, File, File)> {
    use windows::Win32::System::Threading::{ResumeThread, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT};
    let default_environment;
    let environment = match environment {
        Some(block) => block,
        None => {
            default_environment = environment_block(Vec::new());
            &default_environment
        }
    };
    let (cols, rows) = (i16::try_from(cols).map_err(io::Error::other)?, i16::try_from(rows).map_err(io::Error::other)?);
    unsafe {
        let (mut in_read, mut in_write, mut out_read, mut out_write) = (HANDLE::default(), HANDLE::default(), HANDLE::default(), HANDLE::default());
        CreatePipe(&mut in_read, &mut in_write, None, 0)?;
        let (in_read, input) = (File::from_raw_handle(in_read.0), File::from_raw_handle(in_write.0));
        CreatePipe(&mut out_read, &mut out_write, None, 0)?;
        let (output, out_write) = (File::from_raw_handle(out_read.0), File::from_raw_handle(out_write.0));
        let console = CreatePseudoConsole(COORD { X: cols, Y: rows }, HANDLE(in_read.as_raw_handle()), HANDLE(out_write.as_raw_handle()), 0)?;
        // The console holds its own copies.
        drop(in_read);
        drop(out_write);

        let mut size = 0usize;
        let _ = InitializeProcThreadAttributeList(None, 1, None, &mut size);
        let mut attr_buf = vec![0u8; size];
        let attrs = LPPROC_THREAD_ATTRIBUTE_LIST(attr_buf.as_mut_ptr() as _);
        let started = (|| -> std::io::Result<PROCESS_INFORMATION> {
            InitializeProcThreadAttributeList(Some(attrs), 1, None, &mut size)?;
            UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize, Some(console.0 as *const _), size_of::<HPCON>(), None, None)?;
            let mut si = STARTUPINFOEXW::default();
            si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
            si.lpAttributeList = attrs;
            // No standard handles of this process: only the terminal's.
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            (si.StartupInfo.hStdInput, si.StartupInfo.hStdOutput, si.StartupInfo.hStdError) = (INVALID_HANDLE_VALUE, INVALID_HANDLE_VALUE, INVALID_HANDLE_VALUE);
            let dir: Option<Vec<u16>> = cwd.map(|d| d.encode_wide().chain([0]).collect());
            // A process that ignores Ctrl-C hands that down to its children; the shell must not.
            windows::Win32::System::Console::SetConsoleCtrlHandler(None, false)?;
            let create = |flags: u32| {
                let mut cmd: Vec<u16> = line.encode_wide().chain([0]).collect();
                let mut pi = PROCESS_INFORMATION::default();
                let flags = EXTENDED_STARTUPINFO_PRESENT | PROCESS_CREATION_FLAGS(flags) | CREATE_UNICODE_ENVIRONMENT;
                CreateProcessW(None, Some(PWSTR(cmd.as_mut_ptr())), None, None, false, flags,
                    Some(environment.as_ptr().cast()), dir.as_ref().map_or(PCWSTR::null(), |d| PCWSTR(d.as_ptr())), &si.StartupInfo, &mut pi).map(|()| pi)
            };
            if let Some((job, allowed)) = browser {
                let pi = create(CREATE_SUSPENDED.0)?;
                let resume = AssignProcessToJobObject(job.0, pi.hProcess).map_err(io::Error::from).and_then(|()| {
                    if !allowed() {
                        return Err(io::ErrorKind::PermissionDenied.into());
                    }
                    if ResumeThread(pi.hThread) == u32::MAX {
                        return Err(io::Error::last_os_error());
                    }
                    Ok(())
                });
                if let Err(error) = resume {
                    let _ = TerminateProcess(pi.hProcess, 1);
                    let _ = CloseHandle(pi.hProcess);
                    let _ = CloseHandle(pi.hThread);
                    return Err(error);
                }
                Ok(pi)
            } else {
                Ok(create(0)?)
            }
        })();
        DeleteProcThreadAttributeList(attrs);
        let pi = match started {
            Ok(pi) => pi,
            Err(e) => {
                drop(output);
                ClosePseudoConsole(console);
                return Err(e);
            }
        };
        let _ = CloseHandle(pi.hThread);
        let program = Terminal { process: pi.hProcess, pid: pi.dwProcessId, console: Some(console), input: None };
        Ok((program, input, output))
    }
}

/// A program in a terminal: its process, its console (closed once it ends, so its output
/// reaches its end), and the console's input.
struct Terminal {
    process: HANDLE,
    pid: u32,
    console: Option<HPCON>,
    input: Option<PtyInput>,
}

// The handles are this program's own, used under the table's lock.
unsafe impl Send for Terminal {}

impl Terminal {
    fn close_console(&mut self) {
        if let Some(c) = self.console.take() {
            unsafe { ClosePseudoConsole(c) };
        }
    }
}

impl Program for Terminal {
    fn pid(&self) -> u32 {
        self.pid
    }

    fn exit(&mut self) -> Option<i32> {
        let mut code = 0u32;
        unsafe { GetExitCodeProcess(self.process, &mut code) }.ok()?;
        if code == STILL_ACTIVE.0 as u32 {
            return None;
        }
        self.close_console();
        Some(code as i32)
    }

    fn kill(&mut self) -> std::io::Result<()> {
        kill_tree(self.pid)
    }

    fn write_input(&mut self, bytes: &[u8], deadline: Instant) -> Option<io::Result<()>> {
        self.input.as_ref().map(|input| input.write_confirmed(bytes, deadline))
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.close_console();
        let _ = unsafe { CloseHandle(self.process) };
    }
}

#[cfg(test)]
#[test]
fn administrator_rights_are_asked_only_of_a_process_that_has_them() {
    for start in [|| start_program("exit", None, true, false).map(drop), || start_terminal(None, None, 80, 24, true).map(drop)] {
        let r = start();
        assert_eq!(r.as_ref().err().map(std::io::Error::kind), (!elevated()).then_some(std::io::ErrorKind::Unsupported), "{:?}", r.err());
    }
}

/// Ends a program and every program it started.
pub fn kill_tree(pid: u32) -> io::Result<()> {
    let status = Command::new("taskkill.exe")
        .args(["/T", "/F", "/PID", &pid.to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    if !status.success() {
        return Err(io::Error::other(format!("taskkill returned {status}")));
    }
    Ok(())
}

struct Job(HANDLE);

// A kernel handle this process owns, closed once on drop: any thread may use it.
unsafe impl Send for Job {}
// Windows permits concurrent operations on this job; the handle stays open while shared.
unsafe impl Sync for Job {}

impl Job {
    fn new() -> io::Result<Self> {
        unsafe {
            let job = Self(CreateJobObjectW(None, None)?);
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job.0, JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32)?;
            Ok(job)
        }
    }

    fn process_ids(&self) -> io::Result<Vec<u32>> {
        // The two DWORD counts precede an aligned, variable-length array of ULONG_PTRs.
        let start = std::mem::offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList) / size_of::<usize>();
        let mut list = vec![0usize; start + 16];
        loop {
            let bytes = u32::try_from(size_of_val(list.as_slice())).map_err(io::Error::other)?;
            let result = unsafe {
                QueryInformationJobObject(Some(self.0), JobObjectBasicProcessIdList, list.as_mut_ptr().cast(), bytes, None)
            };
            let header = unsafe { &*list.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>() };
            match result {
                Ok(()) if header.NumberOfProcessIdsInList >= header.NumberOfAssignedProcesses => {
                    let end = start + header.NumberOfProcessIdsInList as usize;
                    return list.get(start..end).ok_or_else(|| io::ErrorKind::InvalidData.into())
                        .map(|ids| ids.iter().map(|&id| id as u32).collect());
                }
                Ok(()) => {}
                Err(error) if error.code() == HRESULT::from_win32(ERROR_MORE_DATA.0) => {}
                Err(error) => return Err(error.into()),
            }
            list.resize((start + header.NumberOfAssignedProcesses as usize).max(list.len() * 2), 0);
        }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

fn git_installations() -> impl Iterator<Item = PathBuf> {
    use windows::core::w;
    use windows::Win32::System::Registry::*;
    let native = if cfg!(target_pointer_width = "64") { RRF_SUBKEY_WOW6464KEY } else { RRF_SUBKEY_WOW6432KEY };
    let other = if native == RRF_SUBKEY_WOW6464KEY { RRF_SUBKEY_WOW6432KEY } else { RRF_SUBKEY_WOW6464KEY };
    [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER].into_iter().flat_map(move |hive| {
        [native, other].into_iter().filter_map(move |view| {
            let read = |data, size| unsafe {
                RegGetValueW(hive, w!("SOFTWARE\\GitForWindows"), w!("InstallPath"), view | RRF_RT_REG_SZ, None, data, Some(size))
            };
            let mut size = 0;
            read(None, &mut size).ok().ok()?;
            let mut data = vec![0u16; (size as usize).div_ceil(2)];
            read(Some(data.as_mut_ptr().cast()), &mut size).ok().ok()?;
            let end = data.iter().position(|&unit| unit == 0)?;
            let dir = PathBuf::from(OsString::from_wide(&data[..end]));
            dir.is_absolute().then_some(dir)
        })
    })
}

fn windows_catalog(
    path: impl IntoIterator<Item = PathBuf>, program_files: &Path, system: &Path,
    git: impl IntoIterator<Item = PathBuf>, is_file: impl Fn(&Path) -> bool,
) -> io::Result<Catalog> {
    let pwsh = find_pwsh(path, program_files, &is_file);
    let powershell = windows_powershell(system);
    let cmd = system.join("cmd.exe");
    let bash = git.into_iter().map(|dir| dir.join(r"bin\bash.exe")).find(|path| is_file(path));
    Catalog::new([
        pwsh.map(|path| ShellEntry::new("pwsh", "PowerShell 7", path)),
        is_file(&powershell).then(|| ShellEntry::new("powershell", "Windows PowerShell", powershell)),
        is_file(&cmd).then(|| ShellEntry::new("cmd", "Command Prompt", cmd)),
        bash.map(|path| ShellEntry::new("git-bash", "Git Bash", path)),
    ].into_iter().flatten())
}

const POWERSHELL_PROMPT: &str = r#"
$global:__DeskwayOriginalPrompt = (Get-Item Function:\prompt).ScriptBlock
function global:prompt {
    $rendered = & $global:__DeskwayOriginalPrompt
    try {
        $here = Microsoft.PowerShell.Management\Get-Location
        if ($here.Provider.Name -eq 'FileSystem') {
            [Console]::Write(([char]27 + ']9;9;' + $here.ProviderPath + [char]27 + '\'))
        }
    } catch {}
    $rendered
}
"#;
const BASH_PROMPT: &str = r#"printf '\033]9;9;%s\033\\' "$(builtin pwd -W)""#;

fn encode_powershell(source: &str) -> String {
    let utf16: Vec<u8> = source.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64::Engine::encode(&base64::engine::general_purpose::STANDARD, utf16)
}

fn interactive_launch(shell: &ShellEntry, init: Option<&str>, bash_prompt: Option<OsString>) -> (OsString, Vec<(&'static str, OsString)>) {
    let (args, env) = match shell.choice.id.as_str() {
        "cmd" => ("/k".to_owned(), vec![("PROMPT", r"$E]9;9;$P$E\$P$G".into())]),
        "git-bash" => {
            let mut prompt = bash_prompt.filter(|value| !value.is_empty()).unwrap_or_default();
            if !prompt.is_empty() { prompt.push("\n"); }
            prompt.push(BASH_PROMPT);
            ("--login -i".to_owned(), vec![("TERM", "xterm-256color".into()), ("PROMPT_COMMAND", prompt)])
        }
        _ => {
            let source = format!("{}\n{POWERSHELL_PROMPT}", init.unwrap_or_default());
            let encoded = encode_powershell(&source);
            (format!("-NoLogo -NoExit -EncodedCommand {encoded}"), Vec::new())
        }
    };
    (launch_line(&shell.executable, &args), env)
}

fn environment_block(overrides: Vec<(&str, OsString)>) -> Vec<u16> {
    let key = |name: &OsStr| name.to_string_lossy().to_uppercase();
    let mut env = std::collections::BTreeMap::new();
    for (name, value) in std::env::vars_os() {
        env.insert(key(&name), (name, value));
    }
    for (name, value) in overrides {
        env.insert(key(OsStr::new(name)), (name.into(), value));
    }
    env.insert("COLORTERM".into(), ("COLORTERM".into(), "truecolor".into()));
    let mut block = Vec::new();
    for (name, value) in env.into_values() {
        block.extend(name.encode_wide().chain([b'=' as u16]).chain(value.encode_wide()).chain([0]));
    }
    block.push(0);
    block
}

pub(super) fn browser_shells(profile: Option<PathBuf>, init: Option<String>, access: Arc<dyn Fn(bool) -> bool + Send + Sync>) -> BrowserPtys {
    let helpers = crate::terminal_send::helper_path(profile.as_deref());
    let directories = Directories::new(profile);
    let catalog = || windows_catalog(pwsh_candidates(), &super::known_folder(super::KnownFolder::ProgramFiles),
        &super::known_folder(super::KnownFolder::System), git_installations(), Path::is_file);
    let preview = directories.clone();
    BrowserPtys {
        shells: Arc::new(move |preferred| catalog()?.settings(preferred.as_deref(), &preview)),
        check_shell: Arc::new(move |id| catalog()?.check_shell(&id)),
        check_directory: Arc::new(crate::platform::shells::check_directory),
        open: Arc::new(move |PtyRequest { preferred, start, rows, cols, unlocked, token }| {
            let unlocked = Arc::new(std::sync::atomic::AtomicBool::new(unlocked));
            let check = unlocked.clone();
            let access = access.clone();
            let allowed = Arc::new(move || access(check.load(std::sync::atomic::Ordering::Acquire)));
            if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
            catalog()?.launch(preferred.as_deref(), start.as_deref().map(Path::new), &directories, &*allowed, |entry, directory| {
                let (line, mut env) = interactive_launch(entry, init.as_deref(), std::env::var_os("PROMPT_COMMAND"));
                env.push((crate::terminal_send::TOKEN_ENV, wire::crypto::hex(&token).into()));
                env.push((crate::terminal_send::LANG_ENV, crate::i18n::current().code().into()));
                if let Some(path) = &helpers { env.push(("PATH", path.clone())); }
                let env = environment_block(env);
                let mut pty = browser_pty(&line, directory, rows, cols, allowed.clone(), Some(&env))?;
                pty.directory = Some(Arc::new(directories.opened(directory.to_path_buf())));
                pty.shell = Some(entry.choice.clone());
                pty.unlocked = unlocked.clone();
                Ok(OpenedPty { pty: Box::new(pty), directory: directory.to_path_buf() })
            })
        }),
    }
}

fn browser_pty(
    line: &OsStr, directory: &Path, rows: u16, cols: u16,
    allowed: Arc<dyn Fn() -> bool + Send + Sync>, environment: Option<&[u16]>,
) -> io::Result<BrowserPty> {
    let job = Job::new()?;
    let (terminal, writer, output) = start_console(line, Some(directory.as_os_str()), cols, rows, Some((&job, &*allowed)), environment)?;
    Ok(BrowserPty {
        terminal, writer: Some(writer), output: Some(output), input: None, job: Arc::new(job),
        console: Arc::default(), allowed, unlocked: Arc::default(), directory: None, shell: None,
    })
}

struct BrowserPty {
    directory: Option<Arc<DirectoryUse>>,
    shell: Option<ShellChoice>,
    terminal: Terminal,
    writer: Option<File>,
    output: Option<File>,
    input: Option<PtyInput>,
    job: Arc<Job>,
    console: Arc<Mutex<Option<HPCON>>>,
    allowed: Arc<dyn Fn() -> bool + Send + Sync>,
    unlocked: Arc<std::sync::atomic::AtomicBool>,
}

impl Write for BrowserPty {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let result = self.input.as_ref().ok_or(io::ErrorKind::NotConnected)?.write(bytes);
        if result.as_ref().is_err_and(|error| error.kind() == io::ErrorKind::BrokenPipe)
            && unsafe { WaitForSingleObject(self.terminal.process, 0) } == WAIT_OBJECT_0
        {
            // The reader still owns any final output and will report the exit in order.
            return Err(io::ErrorKind::WouldBlock.into());
        }
        if result.as_ref().is_ok_and(|&bytes| bytes > 0) {
            if let Some(directory) = &self.directory { directory.used(); }
        }
        result
    }

    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

impl Pty for BrowserPty {
    fn set_workspace_unlock(&mut self, unlocked: bool) {
        self.unlocked.store(unlocked, std::sync::atomic::Ordering::Release);
    }

    fn shell_choice(&self) -> Option<&ShellChoice> { self.shell.as_ref() }
    fn program_source(&self) -> Option<ProgramSource> {
        let job = self.job.clone();
        let shell = self.terminal.pid();
        Some(ProgramSource::Windows(Box::new(move || {
            // Membership persists when Git Bash's launcher exits before the next sample.
            job.process_ids().map(|mut ids| { ids.retain(|&pid| pid != shell); ids })
        })))
    }
    fn listen(&mut self, events: PtyEvents) -> io::Result<()> {
        let output = self.output.take().ok_or(io::ErrorKind::AlreadyExists)?;
        let mut writer = self.writer.take().expect("new terminal has input");
        let process = unsafe { BorrowedHandle::borrow_raw(self.terminal.process.0) }.try_clone_to_owned()?;
        let allowed = self.allowed.clone();
        self.input = Some(PtyInput::start(move |bytes| {
            if allowed() { writer.write_all(bytes)?; }
            Ok(())
        }, events.writable.clone())?);

        let (status, exited) = mpsc::channel();
        let job = self.job.clone();
        let console = self.console.clone();
        *console.lock().unwrap() = self.terminal.console.take();
        let waiter = std::thread::Builder::new().name("conpty-exit".into()).spawn(move || {
            let process = HANDLE(process.as_raw_handle());
            let result = unsafe {
                if WaitForSingleObject(process, INFINITE) != WAIT_OBJECT_0 {
                    Err(io::Error::last_os_error())
                } else {
                    let mut code = 0;
                    GetExitCodeProcess(process, &mut code).map(|()| code as i32).map_err(io::Error::from)
                }
            };
            let cleanup = unsafe { TerminateJobObject(job.0, 1) }.map_err(io::Error::from);
            let _ = status.send(result.and_then(|code| cleanup.map(|()| code)));
            let closing = console.lock().unwrap().take();
            // Older ConPTY versions wait for the reader to drain the output here.
            if let Some(closing) = closing { unsafe { ClosePseudoConsole(closing) }; }
        });
        if let Err(error) = waiter {
            self.terminal.console = self.console.lock().unwrap().take();
            return Err(error);
        }
        let directory = self.directory.clone();
        let computer = directory.as_ref().and_then(|_| super::computer_name());
        let mut scanner = Scanner::<true>::default();
        std::thread::Builder::new().name("conpty-output".into()).spawn(move || {
            events.read(output, |bytes| {
                let directory = directory.as_ref()?;
                let mut cwd = None;
                scanner.scan(bytes, |signal| if let Signal::Osc(osc) = signal {
                    if let Some(path) = reported_directory(osc, computer.as_deref()) {
                        directory.reported(PathBuf::from(&path));
                        cwd = Some(path);
                    }
                });
                cwd
            }, || exited.recv().map_err(io::Error::other)?);
        })?;
        Ok(())
    }

    fn resize(&mut self, rows: u16, cols: u16) -> io::Result<()> {
        let console = self.console.lock().unwrap();
        let Some(console) = console.or(self.terminal.console) else { return Ok(()); };
        let size = COORD {
            X: i16::try_from(cols).map_err(io::Error::other)?,
            Y: i16::try_from(rows).map_err(io::Error::other)?,
        };
        Ok(unsafe { ResizePseudoConsole(console, size) }?)
    }

    fn redraw(&mut self, rows: u16, cols: u16) -> io::Result<()> { self.resize(rows, cols) }

    fn terminate(&mut self) -> io::Result<bool> {
        match unsafe { WaitForSingleObject(self.terminal.process, 0) } {
            WAIT_OBJECT_0 => Ok(false),
            WAIT_TIMEOUT => {
                unsafe { TerminateJobObject(self.job.0, 1)? };
                Ok(true)
            }
            _ => Err(io::Error::last_os_error()),
        }
    }
}

impl Drop for BrowserPty {
    fn drop(&mut self) {
        let _ = unsafe { TerminateJobObject(self.job.0, 1) };
        drop(self.output.take());
    }
}


#[cfg(test)]
#[test]
fn a_suspended_shell_is_rejected_if_the_console_locks_during_start() {
    let home = std::env::temp_dir();
    let line = powershell_line("-NoLogo -NoProfile");
    let error = browser_pty(&line, &home, 24, 80, Arc::new(|| false), None).err().unwrap();
    assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
}

#[cfg(test)]
fn wait_for_conpty_output(events: &mpsc::Receiver<crate::platform::pty::PtyEvent>, output: &mut Vec<u8>, expected: &str) {
    use crate::platform::pty::PtyEvent;
    use std::time::{Duration, Instant};

    // A busy CI machine has taken more than 8 seconds to start a shell.
    let deadline = Instant::now() + Duration::from_secs(30);
    while !String::from_utf8_lossy(output).contains(expected) {
        match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(PtyEvent::Bytes(bytes, _) | PtyEvent::History(bytes, ..)) => output.extend(bytes),
            other => panic!("missing {expected:?} in {:?}, output event: {other:?}", String::from_utf8_lossy(output)),
        }
    }
}

/// A shell that keeps no history, so tests leave the account's own untouched.
#[cfg(test)]
fn plain_shell() -> OsString {
    powershell_line("-NoLogo -NoProfile -NoExit -Command Remove-Module PSReadLine -ErrorAction SilentlyContinue")
}

#[cfg(test)]
#[test]
fn runtime_keeps_the_same_console_through_three_detachments() {
    use crate::platform::pty::test_events;
    use crate::platform::shells::OpenedPty;
    use crate::session::terminal::runtime::Runtime;

    let runtime = Runtime::new();
    let dir = std::env::temp_dir();
    let native = browser_pty(&plain_shell(), &dir, 24, 100, Arc::new(|| true), None).unwrap();
    let pid = unsafe { windows::Win32::System::Threading::GetProcessId(native.terminal.process) };
    let mut pty = runtime.open([7; 16], || Ok(OpenedPty { pty: Box::new(native), directory: dir })).unwrap().pty;
    let (listener, mut events) = test_events();
    pty.listen(listener).unwrap();
    wait_for_conpty_output(&events, &mut Vec::new(), "PS ");
    for round in 1..=3 {
        let input = if round == 1 { "$n=1" } else { "$n++" };
        let command = format!("{input}; Start-Sleep -Milliseconds 200; Write-Output \"round-$n-$PID\"\r");
        pty.write_all(command.as_bytes()).unwrap();
        drop(pty);
        drop(events);
        assert!(!runtime.maintenance(true), "a live console defers the runtime switch");
        std::thread::sleep(std::time::Duration::from_millis(500));
        let snapshot = runtime.recover();
        assert_eq!(snapshot.shells.len(), 1);
        let (record, token, opened) = snapshot.shells.into_iter().next().unwrap();
        assert_eq!((record.id, token), (1, [7; 16]));
        pty = opened.pty;
        let (listener, receiver) = test_events();
        events = receiver;
        pty.listen(listener).unwrap();
        let mut output = Vec::new();
        wait_for_conpty_output(&events, &mut output, &format!("round-{round}-{pid}"));
        for n in 1..=round {
            assert_eq!(String::from_utf8_lossy(&output).matches(&format!("round-{n}-{pid}")).count(), 1);
        }
    }
    assert!(pty.terminate().unwrap());
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while !runtime.maintenance(true) {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert!(runtime.recover().shells.is_empty());
    assert!(runtime.open([0; 16], || panic!("retired runtime must not start a new shell")).is_err());
}

#[cfg(test)]
#[test]
fn browser_conpty_samples_only_its_job_after_a_launcher_exits() {
    use crate::platform::pty::{test_events, ProgramSample};

    let dir = std::env::temp_dir();
    let line = plain_shell();
    let mut pty = browser_pty(&line, &dir, 24, 100, Arc::new(|| true), None).unwrap();
    let other = browser_pty(&line, &dir, 24, 100, Arc::new(|| true), None).unwrap();
    let (listener, events) = test_events();
    pty.listen(listener).unwrap();
    let mut output = Vec::new();
    wait_for_conpty_output(&events, &mut output, "PS ");
    pty.write_all(b"cmd.exe /d /c 'start /b ping.exe -t 127.0.0.1'; Write-Output ('launcher-' + 'exited')\r").unwrap();
    wait_for_conpty_output(&events, &mut output, "launcher-exited");

    let mut sample = ProgramSample::default();
    let programs = pty.program_source().unwrap().programs(&mut sample).unwrap();
    assert!(programs.iter().any(|name| name.eq_ignore_ascii_case("ping.exe")), "{programs:?}");
    assert!(!programs.iter().any(|name| name.eq_ignore_ascii_case("cmd.exe")), "{programs:?}");
    assert!(other.program_source().unwrap().programs(&mut sample).unwrap().is_empty());
    assert!(pty.terminate().unwrap());
}

#[cfg(test)]
#[test]
fn browser_conpty_exchanges_utf8_and_resizes() {
    let dir = std::env::temp_dir();
    let line = plain_shell();
    let mut pty = browser_pty(&line, &dir, 24, 80, Arc::new(|| true), None).unwrap();
    let (listener, events) = crate::platform::pty::test_events();
    pty.listen(listener).unwrap();
    let mut output = Vec::new();
    wait_for_conpty_output(&events, &mut output, "PS ");
    pty.write_all("Write-Output ('\u{6587}' + '\u{5b57}'); Write-Output ('width=' + $Host.UI.RawUI.WindowSize.Width); Write-Output ('color=' + $env:COLORTERM)\r".as_bytes()).unwrap();
    wait_for_conpty_output(&events, &mut output, "\u{6587}\u{5b57}");
    wait_for_conpty_output(&events, &mut output, "width=80");
    wait_for_conpty_output(&events, &mut output, "color=truecolor");
    pty.resize(31, 95).unwrap();
    pty.write_all(b"Write-Output ('width=' + $Host.UI.RawUI.WindowSize.Width)\r").unwrap();
    wait_for_conpty_output(&events, &mut output, "width=95");
    use crate::platform::pty::PtyEvent;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
    pty.write_all(b"exit 17\r").unwrap();
    loop {
        match events.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now())) {
            Ok(PtyEvent::Bytes(..)) => {}
            Ok(PtyEvent::Exit(code)) => { assert_eq!(code, 17); break; }
            other => panic!("expected exit: {other:?}"),
        }
    }
    assert_eq!(events.recv_timeout(std::time::Duration::from_secs(2)).unwrap_err(), mpsc::RecvTimeoutError::Disconnected);
    assert!(!pty.terminate().unwrap());
}

#[cfg(test)]
#[test]
fn browser_conpty_probes_osc_passthrough() {
    use crate::platform::pty::{PtyEvent, test_events};
    use std::time::{Duration, Instant};
    use windows::Win32::System::Console::{
        CONSOLE_MODE, ENABLE_PROCESSED_OUTPUT, ENABLE_VIRTUAL_TERMINAL_PROCESSING,
        GetConsoleMode, GetStdHandle, STD_OUTPUT_HANDLE, SetConsoleMode,
    };

    let cases = [
        ("status-query", "\x1b]7501;?\x1b\\"),
        ("status-blocked", "\x1b]7501;state=blocked:app=build:kind=permission\x1b\\"),
        ("status-result", "\x1b]7501;state=done:app=build\x1b\\"),
        ("clipboard-bel", "\x1b]52;c;Y2xpcGJvYXJk\x07"),
        ("clipboard-st", "\x1b]52;c;Y2xpcGJvYXJk\x1b\\"),
        (
            "send-st",
            "\x1b]7799;send;0123456789abcdef0123456789abcdef;eyJwYXRocyI6WyJDOi9wcm9iZS50eHQiXX0\x1b\\",
        ),
        ("directory-st", "\x1b]9;9;C:\\Windows\x1b\\"),
    ];
    const CHILD: &str = "DESKWAY_CONPTY_OSC_PROBE_CHILD";
    if std::env::var_os(CHILD).is_some() {
        unsafe {
            let console = GetStdHandle(STD_OUTPUT_HANDLE).unwrap();
            let mut mode = CONSOLE_MODE::default();
            GetConsoleMode(console, &mut mode).unwrap();
            SetConsoleMode(console, mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING).unwrap();
        }
        let mut stdout = io::stdout().lock();
        for (label, sequence) in cases {
            writeln!(stdout, "OSC-PROBE-START {label}").unwrap();
            stdout.write_all(sequence.as_bytes()).unwrap();
            writeln!(stdout, "OSC-PROBE-END {label}").unwrap();
        }
        stdout.flush().unwrap();
        return;
    }

    let line = launch_line(&std::env::current_exe().unwrap(),
        "--exact platform::windows::programs::browser_conpty_probes_osc_passthrough --nocapture");
    let environment = environment_block(vec![(CHILD, "1".into())]);
    let dir = std::env::temp_dir();
    let mut pty = browser_pty(&line, &dir, 24, 120, Arc::new(|| true), Some(&environment)).unwrap();
    let (listener, events) = test_events();
    pty.listen(listener).unwrap();
    let mut output = Vec::new();
    wait_for_conpty_output(&events, &mut output, "OSC-PROBE-END directory-st");
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(PtyEvent::Bytes(bytes, _)) => output.extend(bytes),
            Ok(PtyEvent::Exit(code)) => { assert_eq!(code, 0); break; }
            other => panic!("expected exit: {other:?}"),
        }
    }
    let output = String::from_utf8_lossy(&output);
    println!("capture={output:?}");
    for (label, expected) in cases {
        assert!(output.contains(expected), "{label} OSC was not forwarded unchanged: {expected:?}");
    }
}

#[cfg(test)]
#[test]
fn browser_conpty_ctrl_c_interrupts_powershell() {
    let dir = std::env::temp_dir();
    let mut pty = browser_pty(&plain_shell(), &dir, 24, 120, Arc::new(|| true), None).unwrap();
    let (listener, events) = crate::platform::pty::test_events();
    pty.listen(listener).unwrap();
    let mut output = Vec::new();
    wait_for_conpty_output(&events, &mut output, "PS ");
    pty.write_all(b"Write-Output ('sleep-' + 'started'); Start-Sleep -Seconds 60\r").unwrap();
    wait_for_conpty_output(&events, &mut output, "sleep-started");
    output.clear();
    pty.write_all(b"\x03").unwrap();
    wait_for_conpty_output(&events, &mut output, "PS ");
    pty.write_all(b"Write-Output ('interrupt-' + 'returned')\r").unwrap();
    wait_for_conpty_output(&events, &mut output, "interrupt-returned");
}

#[cfg(test)]
#[test]
fn interactive_catalog_and_start_lines() {
    let env = environment_block(vec![("ColorTerm", "inherited".into())]);
    let env = String::from_utf16(&env).unwrap();
    assert_eq!(env.split('\0').filter(|entry| entry.to_ascii_uppercase().starts_with("COLORTERM="))
        .collect::<Vec<_>>(), ["COLORTERM=truecolor"]);
    let system = Path::new(r"D:\System");
    let program_files = Path::new(r"D:\Program Files");
    let path = r"D:\Tools\pwsh.exe";
    let powershell = r"D:\System\WindowsPowerShell\v1.0\powershell.exe";
    let cmd = r"D:\System\cmd.exe";
    let bash = r"D:\Git\bin\bash.exe";
    let other_bash = r"E:\Git\bin\bash.exe";
    for (files, preferred, expected) in [
        (&[path, powershell][..], Some("powershell"), ("powershell", powershell)),
        (&[path, cmd], Some("cmd"), ("cmd", cmd)),
        (&[powershell, bash, other_bash], Some("git-bash"), ("git-bash", bash)),
        (&[powershell, other_bash], Some("git-bash"), ("git-bash", other_bash)),
    ] {
        let catalog = windows_catalog([path.into()], program_files, system, [r"D:\Git".into(), r"E:\Git".into()], |candidate| {
            files.iter().any(|file| candidate == Path::new(file))
        }).unwrap();
        let entry = catalog.effective(preferred);
        assert_eq!((entry.choice.id.as_str(), entry.executable.as_path()), (expected.0, Path::new(expected.1)));
        let (line, env) = interactive_launch(entry, Some("Write-Output '\u{6587}\u{5b57}'"), Some("printf existing".into()));
        let line = line.to_str().unwrap().strip_prefix(&format!("\"{}\" ", expected.1)).unwrap();
        match expected.0 {
            "cmd" => {
                assert_eq!(line, "/k");
                assert_eq!(env, [("PROMPT", r"$E]9;9;$P$E\$P$G".into())]);
            }
            "git-bash" => {
                assert_eq!(line, "--login -i");
                assert_eq!(env, [("TERM", "xterm-256color".into()), ("PROMPT_COMMAND", format!("printf existing\n{BASH_PROMPT}").into())]);
            }
            _ => {
                let payload = line.strip_prefix("-NoLogo -NoExit -EncodedCommand ").unwrap();
                let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, payload).unwrap();
                let units = bytes.chunks_exact(2).map(|bytes| u16::from_le_bytes([bytes[0], bytes[1]])).collect::<Vec<_>>();
                assert_eq!(String::from_utf16(&units).unwrap(), format!("Write-Output '\u{6587}\u{5b57}'\n{POWERSHELL_PROMPT}"));
                assert!(env.is_empty());
            }
        }
    }
}

#[cfg(test)]
fn check_directory_hook(id: &str) {
    use crate::platform::pty::{PtyEvent, test_events};
    use std::time::Duration;
    let catalog = windows_catalog(pwsh_candidates(), &super::known_folder(super::KnownFolder::ProgramFiles),
        &super::known_folder(super::KnownFolder::System), git_installations(), Path::is_file).unwrap();
    let shell = catalog.effective(Some(id));
    assert_eq!(shell.choice.id, id, "the CI runner needs {id}");
    let home = std::env::temp_dir().join(format!("deskway-conpty-{}", wire::crypto::hex(&wire::crypto::random::<8>())));
    // Git Bash enters the directory named by its TERM, so its report also proves the value.
    let child = if id == "git-bash" { "xterm-256color" } else { "child" };
    std::fs::create_dir_all(home.join(child)).unwrap();
    // The shells report the long path; the temporary directory can be given in its short form.
    let home = home.canonicalize().unwrap();
    let home = home.to_str().and_then(|path| path.strip_prefix(r"\\?\")).map_or(home.clone(), PathBuf::from);
    let (line, mut env) = interactive_launch(shell, None, None);
    if matches!(id, "powershell" | "pwsh") {
        let edition = if id == "powershell" { "WindowsPowerShell" } else { "PowerShell" };
        let profiles = home.join("Documents").join(edition);
        std::fs::create_dir_all(&profiles).unwrap();
        std::fs::write(profiles.join("Microsoft.PowerShell_profile.ps1"),
            "Remove-Module PSReadLine -ErrorAction SilentlyContinue\nfunction global:prompt { 'Fixture> ' }\n").unwrap();
        env.extend([("USERPROFILE", home.as_os_str().to_owned()), ("PSExecutionPolicyPreference", "RemoteSigned".into())]);
    }
    if id == "git-bash" {
        env.extend([("HOME", home.as_os_str().to_owned()), ("HISTFILE", "/dev/null".into())]);
    }
    let env = environment_block(env);
    let mut pty = browser_pty(&line, &home, 24, 100, Arc::new(|| true), Some(&env)).unwrap();
    let (listener, events) = test_events();
    pty.listen(listener).unwrap();
    let mut output = Vec::new();
    let (prompt, cd) = match id {
        "cmd" => (">", "cd child\r"),
        "git-bash" => ("$ ", "cd \"$TERM\"\r"),
        _ => ("Fixture> ", "Set-Location child\r"),
    };
    wait_for_conpty_output(&events, &mut output, prompt);
    pty.write_all(cd.as_bytes()).unwrap();
    let child = home.join(child).to_string_lossy().into_owned();
    let child = if id == "git-bash" { child.replace('\\', "/") } else { child };
    wait_for_conpty_output(&events, &mut output, &format!("\x1b]9;9;{child}\x1b\\"));
    pty.write_all(b"exit\r").unwrap();
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(PtyEvent::Bytes(..)) => {}
            Ok(PtyEvent::Exit(code)) => { assert_eq!(code, 0); break; }
            other => panic!("expected exit: {other:?}"),
        }
    }
    if id == "git-bash" {
        let mut accounting = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        unsafe {
            QueryInformationJobObject(Some(pty.job.0), JobObjectBasicAccountingInformation,
                (&mut accounting as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32, None).unwrap();
        }
        assert_eq!(accounting.ActiveProcesses, 0);
    }
    drop(pty);
    std::fs::remove_dir_all(home).unwrap();
}

#[cfg(test)]
#[test]
#[ignore = "requires headless Windows ConPTY and Command Prompt"]
fn conpty_shell_cmd() { check_directory_hook("cmd"); }

#[cfg(test)]
#[test]
#[ignore = "requires headless Windows ConPTY and Windows PowerShell"]
fn conpty_shell_windows_powershell() { check_directory_hook("powershell"); }

#[cfg(test)]
#[test]
#[ignore = "requires headless Windows ConPTY and PowerShell 7"]
fn conpty_shell_powershell_7() { check_directory_hook("pwsh"); }

#[cfg(test)]
#[test]
#[ignore = "requires headless Windows ConPTY and Git Bash"]
fn conpty_shell_git_bash_exits_the_job() { check_directory_hook("git-bash"); }
