//! Toolhelp's process table, shared by terminal sampling and application lookup.

use std::io;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};

pub(crate) struct Process {
    pub pid: u32,
    pub parent: u32,
    pub name: String,
}

pub(crate) fn snapshot() -> io::Result<Vec<Process>> {
    unsafe {
        let handle = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut processes = Vec::new();
        let first = Process32FirstW(handle, &mut entry);
        if first.is_ok() {
            loop {
                let len = entry.szExeFile.iter().position(|&unit| unit == 0).unwrap_or(entry.szExeFile.len());
                processes.push(Process {
                    pid: entry.th32ProcessID, parent: entry.th32ParentProcessID,
                    name: String::from_utf16_lossy(&entry.szExeFile[..len]),
                });
                if Process32NextW(handle, &mut entry).is_err() { break; }
            }
        }
        let _ = CloseHandle(handle);
        first?;
        Ok(processes)
    }
}
