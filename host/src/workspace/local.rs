use super::{files, procs, Answer, Op, Workspace};

const WAIT_MOST: u64 = 600_000;

/// The workspace of this process, which is the person's.
#[derive(Default)]
pub struct Local {
    procs: procs::Table,
}

impl Local {
    #[cfg(target_os = "macos")]
    pub fn reopen_account(&self) {
        self.procs.reopen_account();
    }

    #[cfg(windows)]
    pub fn user_worker() -> Local {
        Local { procs: procs::Table::user_worker() }
    }

    /// One whose programs are numbered from `first` (the admin worker's, `procs::ADMIN_FIRST`).
    #[cfg(windows)]
    pub fn numbered_from(first: u64) -> Local {
        Local { procs: procs::Table::numbered_from(first) }
    }
}

impl Workspace for Local {
    fn call(&self, op: Op) -> Answer {
        match op {
            Op::Run { command, cwd, wait_ms, elevated, starter } => self.procs.run(&command, cwd.as_deref(), wait_ms.min(WAIT_MOST), elevated, starter),
            Op::ProcStart { command, cwd, cols, rows, elevated, starter } => self.procs.start(command.as_deref(), cwd.as_deref(), cols, rows, elevated, starter),
            Op::ProcWrite { id, text, keys } => self.procs.write(id, text.as_deref(), &keys),
            Op::ProcRead { id, from, wait_ms } => self.procs.read(id, from, wait_ms),
            Op::ProcKill { id } => self.procs.kill(id),
            Op::ProcList => Ok(self.procs.list()),
            Op::StopAll => self.procs.stop_all(),
            Op::ClearAccount => self.procs.clear_account(),
            Op::LockScreen => {
                #[cfg(desktop_host)]
                crate::platform::lock_screen();
                Ok(serde_json::Value::Null)
            }
            Op::FsList { path } => files::list(&path),
            Op::FsStat { path } => files::stat(&path),
            Op::FsRead { path, offset, length } => files::read(&path, offset, length),
            Op::FsWrite { path, text, base64, append } => files::write(&path, text, base64, append),
            Op::FsHash { path } => files::hash(&path),
            Op::FsMove { from, to } => files::rename(&from, &to),
            Op::FsDelete { path, recursive } => files::delete(&path, recursive),
        }
    }

    #[cfg(desktop_tools)]
    fn desktop(&self, op: super::DesktopOp) -> Answer {
        super::desktop::call(op)
    }
}
