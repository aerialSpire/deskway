//! The Linux host runs in the foreground or under systemd, with an in-process workspace. The
//! Android host is the same program, run by the Deskway app (`android`).
#[cfg(target_os = "linux")]
use std::cell::RefCell;
use std::env;
use std::fs::File;
use std::io;
use std::mem::MaybeUninit;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};

use crate::auth::enrollment::AiAccess;
use crate::config::{self, Config};
use crate::i18n::t;
use crate::settings::Settings;
use crate::signal::{self, Control};
use crate::wake::Wake;
#[cfg(target_os = "linux")]
use crate::workspace::Local;

mod programs;
// The optional virtual desktop is a Linux computer's; the Android app has its own screen.
#[cfg(target_os = "linux")]
pub(crate) mod desktop;
#[cfg(target_os = "linux")]
pub mod apps;
#[cfg(target_os = "linux")]
mod desk;
#[cfg(target_os = "linux")]
pub mod elements;
#[cfg(target_os = "linux")]
pub use desk::*;
#[cfg(target_os = "linux")]
pub(crate) mod encoder;
#[cfg(target_os = "linux")]
pub(crate) mod openh264;
pub(crate) mod file_metadata;
mod lock;
use super::unix::{open_host_lock, try_lock_host};
pub use programs::{kill_tree, session_members, start_program, start_terminal};
pub(crate) use programs::process_ids;

pub fn config_dir() -> Option<PathBuf> {
    let absolute = |name| env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute());
    absolute("XDG_STATE_HOME").or_else(|| absolute("HOME").map(|home| home.join(".local/state"))).map(|state| state.join("deskway"))
}

pub fn computer_name() -> Option<String> {
    let name = std::fs::read_to_string("/proc/sys/kernel/hostname").ok()?;
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_string())
}

pub fn system_language() -> Option<String> {
    ["LC_ALL", "LC_MESSAGES", "LANG"].iter().find_map(|key| env::var(key).ok().filter(|value| !value.is_empty()))
}

pub fn prevent_sleep(_: bool) -> Result<()> {
    Ok(())
}

/// Own the state directory. The file names no process until a running host records itself.
pub fn lock() -> Result<File> {
    let file = open_host_lock(&config::dir()?, true)?;
    match try_lock_host(&file) {
        Ok(()) => {
            file.set_len(0)?;
            Ok(file)
        }
        Err(e) if e.kind() == io::ErrorKind::WouldBlock => Err(e).context(t("cli.host_in_use")),
        Err(e) => Err(e.into()),
    }
}

pub fn stop_ai() -> Result<()> {
    let stopped = stop().with_context(|| t("cli.ai_stop_unconfirmed"))?;
    println!("{}", t(if stopped { "panel.ai_stopped" } else { "cli.ai_not_on" }));
    Ok(())
}

fn stop() -> Result<bool> {
    let dir = config::dir()?;
    let file = open_host_lock(&dir, true)?;
    match try_lock_host(&file) {
        Ok(()) => {
            let mut changed = false;
            Config::update_in(&dir, |config| {
                changed = config.enrollment.as_mut().is_some_and(|enrollment| enrollment.stop_ai());
            })?;
            return Ok(changed);
        }
        Err(e) if e.kind() == io::ErrorKind::WouldBlock => {}
        Err(e) => return Err(e.into()),
    }
    // The running host is asked whatever the saved state says: its memory is what counts.
    let access = || Config::load_from(&dir).map(|config| config.enrollment.map(|enrollment| enrollment.ai_access()));
    let before = access();
    lock::signal_host(&file, libc::SIGUSR1)?;
    let was_on = matches!(before?, Some(AiAccess::On { .. }));
    let deadline = Instant::now() + Duration::from_secs(2);
    while was_on && matches!(access()?, Some(AiAccess::On { .. })) {
        if Instant::now() >= deadline {
            return Err(io::Error::from(io::ErrorKind::TimedOut).into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(was_on)
}

/// Saves the switch and asks a running host to reload it.
pub fn remote_access(on: bool) -> Result<()> {
    Config::update_in(&config::dir()?, |c| c.remote_access = on)?;
    reload_host()
}

/// The lock file of the host running in this state directory; none when no host runs.
fn running_host() -> Result<Option<File>> {
    let file = open_host_lock(&config::dir()?, true)?;
    match try_lock_host(&file) {
        Ok(()) => Ok(None),
        Err(e) if e.kind() == io::ErrorKind::WouldBlock => Ok(Some(file)),
        Err(e) => Err(e.into()),
    }
}

/// Asks the running host, if any, to take what a command saved (SIGHUP).
fn reload_host() -> Result<()> {
    match running_host()? {
        Some(file) => lock::signal_host(&file, libc::SIGHUP).map_err(Into::into),
        None => Ok(()),
    }
}

#[cfg(target_os = "linux")]
pub fn run() -> Result<()> {
    let problem = RefCell::new(None);
    serve(Box::new(move |status| {
        if *problem.borrow() != status.problem {
            if let Some(message) = status.problem.as_deref() {
                eprintln!("{message}");
            }
            problem.replace(status.problem);
        }
    }), None, Arc::new(Local::default()), |_| {})
}

/// Runs the host until it is told to quit: `notify` hears its status, `desktop` and `workspace`
/// are what sessions and AI tools reach (the Android app's phone; on Linux, None: the virtual
/// desktop when it is installed),
/// and `attach` gets the channel that controls it (the app's bridge stops the host through it).
pub(crate) fn serve(
    notify: signal::Notifier,
    desktop: Option<signal::DesktopParams>,
    workspace: Arc<dyn crate::workspace::Workspace>,
    attach: impl FnOnce(Wake<Control>),
) -> Result<()> {
    let (control, requests) = signal::control_channel();
    // Whoever finds this process through the lock file may signal it at once.
    let signals = block_signals()?;
    let mut lock = lock()?;
    lock::record_pid(&mut lock)?;
    let cfg = Config::load()?;
    crate::workspace::sweep_user_files(&|| true);
    let (settings, awake) = Settings::start(config::dir()?, &cfg, None, control.clone());
    awake?;
    let settings = Arc::new(settings);
    attach(control.clone());
    #[cfg(target_os = "linux")]
    let virtual_desktop = desk::virtual_desktop()?;
    // A Linux computer's own desktop is its optional virtual desktop.
    #[cfg(target_os = "linux")]
    let desktop = desktop.or_else(|| virtual_desktop.as_ref().map(desk::desk_params));
    #[cfg(target_os = "linux")]
    let workspace = match &virtual_desktop {
        Some(desktop) => Arc::new(desk::DesktopWorkspace { user: workspace, desktop: desktop.clone() }),
        None => workspace,
    };
    let reload = {
        let settings = settings.clone();
        #[cfg(target_os = "linux")]
        let virtual_desktop = virtual_desktop.clone();
        move || {
            if let Err(e) = settings.apply_saved() {
                eprintln!("{e:#}");
            }
            #[cfg(target_os = "linux")]
            if let Some(desktop) = &virtual_desktop {
                desktop.apply_saved();
            }
        }
    };
    receive_signals(signals, control, reload)?;
    signal::run(signal::Params {
        cfg, view_only: false, desktop, browser: Some(crate::workspace::local_browser(programs::browser_shells(), Arc::new(|| super::WorkspaceState::READY))),
        // A phone running the app reaches no other devices.
        notify, settings, workspace: Some(workspace), admin: None, devices: if cfg!(target_os = "linux") { config::dir().ok() } else { None },
    }, requests)
}

fn host_signals() -> libc::sigset_t {
    let mut signals = MaybeUninit::uninit();
    // sigemptyset initializes the set before the calls that use it.
    unsafe {
        libc::sigemptyset(signals.as_mut_ptr());
        libc::sigaddset(signals.as_mut_ptr(), libc::SIGINT);
        libc::sigaddset(signals.as_mut_ptr(), libc::SIGTERM);
        libc::sigaddset(signals.as_mut_ptr(), libc::SIGUSR1);
        libc::sigaddset(signals.as_mut_ptr(), libc::SIGHUP);
        signals.assume_init()
    }
}

/// Blocks the host signals before starting any threads. They inherit this mask.
fn block_signals() -> io::Result<libc::sigset_t> {
    let signals = host_signals();
    // Spawned threads inherit this mask. The wait below is the only consumer of these signals.
    let error = unsafe { libc::pthread_sigmask(libc::SIG_BLOCK, &signals, std::ptr::null_mut()) };
    if error != 0 {
        return Err(io::Error::from_raw_os_error(error));
    }
    Ok(signals)
}

/// Receives the host's blocked signals synchronously. SIGHUP: a command saved settings
/// (`reload` takes them).
fn receive_signals(signals: libc::sigset_t, control: Wake<Control>, reload: impl Fn() + Send + 'static) -> io::Result<()> {
    std::thread::Builder::new().name("signals".into()).spawn(move || {
        let mut received = 0;
        loop {
            let error = unsafe { libc::sigwait(&signals, &mut received) };
            if error != 0 {
                eprintln!("signal wait: {}", io::Error::from_raw_os_error(error));
                break;
            }
            match received {
                libc::SIGUSR1 if control.send(Control::StopAi).is_ok() => {}
                libc::SIGHUP => reload(),
                _ => break,
            }
        }
        let _ = control.send(Control::Quit);
    })?;
    Ok(())
}
