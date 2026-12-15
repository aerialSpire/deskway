//! The user worker: the person signed in at the console, for the browser and AI workspace
//! (`workspace`). The `Deskway` service starts it as that person (`launch_worker`) and gives it
//! the key of this run on its standard input; it connects to the network service's worker pipe
//! and answers there until the person signs out. Its program table outlives the pipe: the
//! network service restarting finds the same programs.
//!
//! The admin worker is the same, with the person's administrator token, while the AI switch
//! allows administrator rights: its own key and pipe, and its programs numbered apart
//! (`procs::ADMIN_FIRST`).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};

use super::ipc::{self, Pipe};
use crate::workspace::{procs, Local};
use crate::workspace::Workspace;

/// Which worker.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    /// The person, with the rights they have.
    User,
    /// User-mode consoles with a lifetime independent of the host services.
    Terminal,
    /// The person as an administrator (their elevated token).
    Admin,
}

impl Kind {
    /// Where the network service reads the key the worker of this run was given. A new one
    /// every start, written by the SYSTEM service into its own folder (`secure_service_dir`).
    pub fn key_path(self) -> PathBuf {
        crate::service::machine_dir().join("service").join(match self {
            Kind::Terminal => "terminal-v1.key",
            Kind::User => "worker.key",
            Kind::Admin => "worker-admin.key",
        })
    }

    fn log_path(self, profile: Option<&Path>) -> Option<PathBuf> {
        match self {
            Kind::Terminal => profile.map(|dir| dir.join("AppData").join("Local").join("Deskway").join("terminal-worker.log")),
            Kind::User => profile.map(|dir| dir.join("AppData").join("Local").join("Deskway").join("worker.log")),
            Kind::Admin => Some(crate::service::machine_dir().join("service").join("worker-admin.log")),
        }
    }

    pub fn pipe(self) -> &'static str {
        match self {
            Kind::Terminal => r"\\.\pipe\deskway-terminal-runtime-v1",
            Kind::User => ipc::WORKER_PIPE,
            Kind::Admin => ipc::WORKER_ADMIN_PIPE,
        }
    }

    /// Its command line after the program, and what logs call it.
    pub fn args(self) -> &'static str {
        match self {
            Kind::Terminal => "terminal-worker",
            Kind::User => "worker",
            Kind::Admin => "worker --admin",
        }
    }

    pub fn what(self) -> &'static str {
        match self {
            Kind::Terminal => "terminal-worker",
            Kind::User => "worker",
            Kind::Admin => "admin worker",
        }
    }
}

pub fn run(kind: Kind) -> Result<()> {
    let mut key = Vec::new();
    std::io::stdin().take(64).read_to_end(&mut key).context("read the key")?;
    if key.len() != 32 {
        bail!("started without a key: only the Deskway service starts the worker");
    }
    let profile = dirs_home();
    if let Some(dir) = &profile {
        let _ = std::env::set_current_dir(dir);
    }
    let _log = kind.log_path(profile.as_deref()).and_then(|path| super::log_to(&path));
    if kind == Kind::User {
        crate::platform::workspace::sweep_user_files();
    }
    let activity = (kind != Kind::Admin).then(|| Arc::new(crate::platform::workspace::WorkspaceActivity::default()));
    let ws: Arc<dyn Workspace> = Arc::new(match kind {
        Kind::User | Kind::Terminal => Local::user_worker(),
        Kind::Admin => Local::numbered_from(procs::ADMIN_FIRST),
    });
    let runtime = (kind == Kind::Terminal).then(|| Arc::new(crate::session::terminal::runtime::Runtime::new()));
    if let Some(runtime) = runtime.clone() {
        let image = std::env::current_exe()?;
        std::thread::Builder::new().name("terminal-update".into()).spawn(move || loop {
            std::thread::sleep(Duration::from_secs(5));
            let next = super::install::runtime_image(&super::install::program_dir());
            if runtime.maintenance(next.is_ok_and(|next| next != image)) {
                std::process::exit(0);
            }
        })?;
    }
    let mut delay = Duration::from_secs(1);
    loop {
        let r = Pipe::connect(kind.pipe()).context("network service not running").and_then(|pipe| {
            ipc::handshake_client(&pipe, &key)?;
            eprintln!("{}: connected", kind.what());
            delay = Duration::from_secs(1);
            crate::workspace::remote::serve(Arc::new(pipe), ws.clone(), activity.clone(), runtime.clone())
        });
        if let Err(e) = r {
            eprintln!("{}: {e:#}", kind.what());
        }
        std::thread::sleep(delay);
        delay = (delay * 2).min(Duration::from_secs(10));
    }
}

/// The person's own folder, where programs start and the ordinary worker writes its log.
fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").map(PathBuf::from).filter(|p| p.is_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_logs_follow_the_worker_privilege() {
        let profile = Path::new(r"C:\Users\Fixture");
        let admin = crate::service::machine_dir().join(r"service\worker-admin.log");
        assert_eq!(Kind::Admin.log_path(Some(profile)).as_deref(), Some(admin.as_path()));
        assert_eq!(Kind::Admin.log_path(None), Some(admin));
        assert_eq!(Kind::User.log_path(Some(profile)), Some(profile.join(r"AppData\Local\Deskway\worker.log")));
        assert_eq!(Kind::User.log_path(None), None);
    }
}
