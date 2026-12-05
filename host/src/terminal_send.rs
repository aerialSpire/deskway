//! Terminal send envelope, launcher environment, and the send command.

use std::collections::VecDeque;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
#[cfg(unix)]
use std::io::Write;
use std::path::{Path, PathBuf};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;

use crate::i18n::t;
use crate::session::terminal::osc::OSC_LIMIT;

pub(crate) const TOKEN_ENV: &str = "DESKWAY_TERMINAL_TOKEN";
pub(crate) const LANG_ENV: &str = "DESKWAY_TERMINAL_LANG";
pub(crate) type Token = [u8; 16];
const PENDING_OFFERS: usize = 8;
const MAX_FILES: usize = 20;
const PREFIX: &str = "7799;send;";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Offer {
    paths: Vec<String>,
}

pub(crate) fn encode(token: &str, paths: Vec<String>) -> Result<String, &'static str> {
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&Offer { paths }).expect("serialize paths"));
    let osc = format!("{PREFIX}{token};{payload}");
    if osc.len() > OSC_LIMIT { return Err("terminal.send_too_long"); }
    Ok(format!("\x1b]{osc}\x1b\\"))
}

pub(crate) fn decode(token: &Token, osc: &str) -> Option<Vec<String>> {
    let (candidate, payload) = osc.strip_prefix(PREFIX)?.split_once(';')?;
    let expected = wire::crypto::hex(token);
    if !bool::from(candidate.as_bytes().ct_eq(expected.as_bytes())) { return None; }
    let bytes = URL_SAFE_NO_PAD.decode(payload).ok()?;
    let Offer { paths } = serde_json::from_slice(&bytes).ok()?;
    (!paths.is_empty() && paths.len() <= MAX_FILES && paths.iter().all(|path| {
        Path::new(path).is_absolute() && path.chars().count() <= 1024 && !path.chars().any(char::is_control)
    })).then_some(paths)
}

pub(crate) struct PendingOffers {
    token: Token,
    paths: VecDeque<Vec<String>>,
}

impl PendingOffers {
    pub fn new(token: Token) -> Self { Self { token, paths: VecDeque::new() } }

    pub fn observe(&mut self, envelope: &str) {
        if let Some(paths) = decode(&self.token, envelope) {
            if self.paths.len() == PENDING_OFFERS { self.paths.pop_front(); }
            self.paths.push_back(paths);
        }
    }

    pub fn front(&self) -> Option<&[String]> { self.paths.front().map(Vec::as_slice) }

    pub fn pop(&mut self) -> Option<Vec<String>> { self.paths.pop_front() }

    pub fn clear(&mut self) -> bool {
        let pending = !self.paths.is_empty();
        self.paths.clear();
        pending
    }
}

fn prepare(token: Option<&OsStr>, args: impl IntoIterator<Item = OsString>) -> Result<String, &'static str> {
    let token = token.and_then(OsStr::to_str)
        .filter(|token| token.len() == 32 && token.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or("terminal.send_outside")?;
    let args: Vec<_> = args.into_iter().take(MAX_FILES + 1).collect();
    if args.is_empty() || args.len() > MAX_FILES { return Err("terminal.send_usage"); }
    let paths = args.iter().map(|arg| {
        let path = fs::canonicalize(arg).map_err(|_| "terminal.send_missing")?;
        if !path.metadata().is_ok_and(|metadata| metadata.is_file()) { return Err("terminal.send_file_only"); }
        let path = path.into_os_string().into_string().map_err(|_| "terminal.send_too_long")?;
        #[cfg(windows)]
        let path = crate::platform::file_metadata::plain_path(&path).into_owned();
        if path.chars().count() > 1024 || path.chars().any(char::is_control) { return Err("terminal.send_too_long"); }
        Ok(path)
    }).collect::<Result<Vec<_>, _>>()?;
    encode(token, paths)
}

pub(crate) fn run(args: impl IntoIterator<Item = OsString>) -> anyhow::Result<()> {
    let token = std::env::var_os(TOKEN_ENV);
    let (osc, result) = match prepare(token.as_deref(), args) {
        Ok(osc) => (osc, "terminal.send_started"),
        Err(reason) => (String::new(), reason),
    };
    write_console(&format!("{osc}{}\r\n", t(result)))?;
    if osc.is_empty() { std::process::exit(1); }
    Ok(())
}

#[cfg(unix)]
fn write_console(line: &str) -> io::Result<()> {
    match fs::OpenOptions::new().write(true).open("/dev/tty") {
        Ok(mut console) => console.write_all(line.as_bytes()),
        Err(_) if !line.starts_with('\x1b') => io::stderr().write_all(line.as_bytes()),
        Err(error) => Err(error),
    }
}

#[cfg(windows)]
fn write_console(line: &str) -> io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Console::{
        ATTACH_PARENT_PROCESS, AttachConsole, CONSOLE_MODE, ENABLE_PROCESSED_OUTPUT,
        ENABLE_VIRTUAL_TERMINAL_PROCESSING, GetConsoleMode, SetConsoleMode, WriteConsoleW,
    };

    let _ = unsafe { AttachConsole(ATTACH_PARENT_PROCESS) };
    let console = match fs::OpenOptions::new().read(true).write(true).open("CONOUT$") {
        Ok(console) => console,
        Err(_) if !line.starts_with('\x1b') => return std::io::Write::write_all(&mut io::stderr(), line.as_bytes()),
        Err(error) => return Err(error),
    };
    let handle = HANDLE(console.as_raw_handle());
    let wide: Vec<_> = line.encode_utf16().collect();
    unsafe {
        let mut mode = CONSOLE_MODE::default();
        GetConsoleMode(handle, &mut mode)?;
        SetConsoleMode(handle, mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING)?;
        let mut count = 0;
        let result = WriteConsoleW(handle, &wide, Some(&mut count), None);
        let restored = SetConsoleMode(handle, mode);
        result?;
        restored?;
        if count as usize != wide.len() { return Err(io::ErrorKind::WriteZero.into()); }
    }
    Ok(())
}

fn sh_wrapper(executable: &str) -> String {
    let executable = executable.replace('\'', "'\\''");
    format!("#!/bin/sh\nexec '{executable}' send \"$@\"\n")
}

#[cfg(any(windows, test))]
fn cmd_wrapper(executable: &str) -> String {
    let executable = executable.replace('%', "%%");
    format!("@echo off\r\nsetlocal DisableDelayedExpansion\r\nstart \"\" /b /wait \"{executable}\" send %*\r\n")
}

fn install_wrappers(dir: &Path, executable: &Path) -> io::Result<PathBuf> {
    let executable = executable.to_str().ok_or(io::ErrorKind::InvalidData)?;
    let bin = dir.join("bin");
    fs::create_dir_all(&bin)?;
    let shell = bin.join("deskway-send");
    #[cfg(windows)]
    {
        write_changed(&bin.join("deskway-send.cmd"), &cmd_wrapper(executable))?;
        write_changed(&shell, &sh_wrapper(&executable.replace('\\', "/")))?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        write_changed(&shell, &sh_wrapper(executable))?;
        let permissions = fs::metadata(&shell)?.permissions();
        if permissions.mode() & 0o777 != 0o755 {
            fs::set_permissions(&shell, fs::Permissions::from_mode(0o755))?;
        }
    }
    Ok(bin)
}

fn write_changed(path: &Path, text: &str) -> io::Result<()> {
    if fs::read(path).is_ok_and(|current| current == text.as_bytes()) { return Ok(()); }
    fs::write(path, text)
}

pub(crate) fn helper_path(dir: Option<&Path>) -> Option<OsString> {
    let dir = dir?;
    let bin = std::env::current_exe().and_then(|executable| install_wrappers(dir, &executable))
        .inspect_err(|error| eprintln!("deskway-send: {error}")).ok()?;
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::join_paths(std::iter::once(bin).chain(std::env::split_paths(&path))).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_matching_token_accepts_a_bounded_offer() {
        let token = [27; 16];
        let path = if cfg!(windows) { "C:/test.txt" } else { "/test.txt" };
        let osc = encode(&wire::crypto::hex(&token), vec![path.into()]).unwrap();
        let body = osc.strip_prefix("\x1b]").unwrap().strip_suffix("\x1b\\").unwrap();
        assert_eq!(decode(&token, body), Some(vec![path.into()]));
        assert_eq!(decode(&[26; 16], body), None);
        assert!(encode(&wire::crypto::hex(&token), vec![path.repeat(400)]).is_err());
    }

    #[test]
    fn send_arguments_require_a_terminal_and_regular_files() {
        let token = wire::crypto::hex(&[2; 16]);
        let token = Some(OsStr::new(&token));
        assert_eq!(prepare(None, []), Err("terminal.send_outside"));
        assert_eq!(prepare(token, []), Err("terminal.send_usage"));
        assert_eq!(prepare(token, std::iter::repeat_n(OsString::from("."), 21)), Err("terminal.send_usage"));
        assert_eq!(prepare(token, [OsString::from(".")]), Err("terminal.send_file_only"));
        assert_eq!(prepare(token, [OsString::from("missing/deskway-send-fixture")]), Err("terminal.send_missing"));
        let osc = prepare(token, [OsString::from("Cargo.toml")]).unwrap();
        let paths = decode(&[2; 16], &osc[2..osc.len() - 2]).unwrap();
        assert_eq!(paths.len(), 1);
        assert!(Path::new(&paths[0]).ends_with("Cargo.toml"));
        #[cfg(windows)]
        assert!(!paths[0].starts_with(r"\\?\"));
    }

    #[test]
    fn wrappers_forward_arguments_to_the_helper() {
        assert_eq!(sh_wrapper("/Deskway's files/host"), "#!/bin/sh\nexec '/Deskway'\\''s files/host' send \"$@\"\n");
        assert!(cmd_wrapper(r"C:\Deskway % files\host.exe").contains(r#"start "" /b /wait "C:\Deskway %% files\host.exe" send %*"#));
    }
}
