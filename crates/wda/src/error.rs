//! The one error type of the crate.

use std::fmt;

use crate::problem::Problem;

/// A W3C WebDriver error code as WebDriverAgent sends it in `value.error`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WdaCode {
    SessionNotCreated,
    InvalidSession,
    NoSuchElement,
    StaleElement,
    NoSuchAlert,
    InvalidArgument,
    InvalidSelector,
    InvalidElementState,
    ElementNotVisible,
    UnableToCaptureScreen,
    Timeout,
    UnknownCommand,
    UnsupportedOperation,
    /// Any other code, kept as WDA sent it.
    Other(String),
}

impl WdaCode {
    /// The code for WDA's `value.error` string.
    pub fn parse(error: &str) -> Self {
        match error {
            "session not created" => Self::SessionNotCreated,
            "invalid session id" => Self::InvalidSession,
            "no such element" => Self::NoSuchElement,
            "stale element reference" => Self::StaleElement,
            "no such alert" => Self::NoSuchAlert,
            "invalid argument" => Self::InvalidArgument,
            "invalid selector" => Self::InvalidSelector,
            "invalid element state" => Self::InvalidElementState,
            "element not visible" => Self::ElementNotVisible,
            "unable to capture screen" => Self::UnableToCaptureScreen,
            "timeout" => Self::Timeout,
            "unknown command" | "unknown method" => Self::UnknownCommand,
            "unsupported operation" => Self::UnsupportedOperation,
            other => Self::Other(other.to_string()),
        }
    }
}

#[derive(Debug)]
pub enum Error {
    /// WDA answered with a WebDriver error.
    Wda { code: WdaCode, message: String },
    /// WDA, the MJPEG server, usbmuxd or a download could not be reached, or the connection broke.
    Transport(String),
    /// A peer or a tool answered with something this crate cannot read.
    Protocol(String),
    /// An element id from a UI snapshot older than the one it is used with.
    StaleSnapshot,
    /// A command-line tool is not installed.
    ToolMissing(&'static str),
    /// A command-line tool ran and failed. `problem` is set when its output names a known cause.
    ToolFailed { tool: &'static str, status: Option<i32>, output: String, problem: Option<Problem> },
    /// A known cause found before running anything, for example from the device list.
    Problem(Problem),
    /// Waiting for `what` took longer than allowed.
    Timeout(&'static str),
    /// A tool or source this crate needs could not be fetched, checked or unpacked.
    Artifact(artifact::Error),
    /// The operation is not available here (platform, OS version or connection kind).
    Unsupported(String),
    Io(std::io::Error),
}

impl Error {
    /// The known cause behind this error, if there is one.
    pub fn problem(&self) -> Option<Problem> {
        match self {
            Self::ToolFailed { problem, .. } => *problem,
            Self::Problem(p) => Some(*p),
            _ => None,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Wda { code, message } => write!(f, "WebDriverAgent error {code:?}: {message}"),
            Self::Transport(m) => write!(f, "connection failed: {m}"),
            Self::Protocol(m) => write!(f, "unexpected reply: {m}"),
            Self::StaleSnapshot => f.write_str("the element belongs to an older UI snapshot"),
            Self::ToolMissing(tool) => write!(f, "{tool} is not installed"),
            Self::ToolFailed { tool, status, output, problem } => {
                write!(f, "{tool} failed (exit {status:?})")?;
                if let Some(p) = problem {
                    write!(f, ": {}", p.recovery())?;
                }
                // The last lines of a tool's output are the ones that say why it stopped.
                let lines: Vec<&str> = output.lines().collect();
                for line in &lines[lines.len().saturating_sub(5)..] {
                    write!(f, "\n{line}")?;
                }
                Ok(())
            }
            Self::Problem(p) => f.write_str(p.recovery()),
            Self::Timeout(what) => write!(f, "timed out waiting for {what}"),
            Self::Artifact(e) => e.fmt(f),
            Self::Unsupported(m) => write!(f, "not supported: {m}"),
            Self::Io(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<artifact::Error> for Error {
    fn from(e: artifact::Error) -> Self {
        Self::Artifact(e)
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

pub type Result<T> = std::result::Result<T, Error>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wda_codes_map_to_variants() {
        for (text, code) in [
            ("session not created", WdaCode::SessionNotCreated),
            ("invalid session id", WdaCode::InvalidSession),
            ("no such element", WdaCode::NoSuchElement),
            ("stale element reference", WdaCode::StaleElement),
            ("unknown method", WdaCode::UnknownCommand),
            ("something new", WdaCode::Other("something new".into())),
        ] {
            assert_eq!(WdaCode::parse(text), code);
        }
    }
}
