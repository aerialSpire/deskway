use std::sync::Arc;
use std::path::PathBuf;

use wire::file_transfer::Error;

#[derive(serde::Serialize, serde::Deserialize)]
pub struct Conflict {
    pub modified: i64,
    pub size: u64,
}

pub trait Upload: Send {
    #[cfg(desktop_host)]
    fn set_workspace_unlock(&mut self, _unlocked: bool) {}
    fn conflict(&mut self, seated: &dyn Fn() -> bool) -> Result<Option<Conflict>, Error>;
    fn accept_conflict(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error>;
    fn prepare(&mut self, seated: &dyn Fn() -> bool) -> Result<u64, Error>;
    fn write(&mut self, bytes: &[u8], seated: &dyn Fn() -> bool) -> Result<(), Error>;
    fn verify(&mut self, sha256: &str, seated: &dyn Fn() -> bool) -> Result<(), Error>;
    fn publish(&mut self) -> Result<bool, Error>;
}

pub trait Download: Send {
    #[cfg(desktop_host)]
    fn set_workspace_unlock(&mut self, _unlocked: bool) {}
    fn size(&self) -> u64;
    fn rewind(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error>;
    fn read(&mut self, bytes: &mut [u8], seated: &dyn Fn() -> bool) -> Result<(), Error>;
    fn finish(&mut self, seated: &dyn Fn() -> bool) -> Result<(), Error>;
}

/// Opens a browser upload or download in a folder or entry the file manager stamped.
pub type FileTransfers = Arc<StampedOp>;


#[derive(serde::Serialize, serde::Deserialize)]
pub enum StampedRequest {
    Upload { path: Vec<String>, stamp: String, name: String, size: u64 },
    Download { path: Vec<String>, stamp: String, entry: String },
}

pub enum StampedFile {
    Upload(Box<dyn Upload>),
    Download(Box<dyn Download>),
}

pub type StampedOp = dyn Fn(StampedRequest, &dyn Fn() -> bool) -> Result<(PathBuf, StampedFile), Error> + Send + Sync;
