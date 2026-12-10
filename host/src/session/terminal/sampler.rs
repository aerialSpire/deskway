//! Samples PTY metadata without holding up output draining.

use std::sync::{mpsc::Receiver, Arc};
use std::time::{Duration, Instant};

use crate::platform::pty::{ProgramSample, ProgramSource};
use crate::platform::shells::DirectoryUse;
use super::{Shared, TerminalSample};

const INTERVAL: Duration = Duration::from_secs(1);
pub(super) struct Target {
    pub terminal: TerminalSample,
    pub programs: Option<ProgramSource>,
    pub directory: Option<Arc<DirectoryUse>>,
}

pub(super) struct Sample {
    pub terminal: TerminalSample,
    pub programs: Option<Vec<String>>,
    pub cwd: Option<String>,
}

pub(super) fn run(registry: &Shared, ready: Receiver<()>) {
    let mut sample_at = Instant::now();
    loop {
        let now = Instant::now();
        if now < sample_at {
            if registry.sampling_stopped() { return; }
            let _ = ready.recv_timeout(sample_at - now);
            continue;
        }
        let Some((revision, targets)) = registry.sample_targets(now) else { return };
        if !targets.is_empty() {
            let mut sample = ProgramSample::default();
            let results = targets.into_iter().map(|target| {
                let programs = target.programs.and_then(|source| source.programs(&mut sample));
                let cwd = target.directory.and_then(|directory| directory.current_directory())
                    .map(|cwd| cwd.to_string_lossy().into_owned());
                Sample { terminal: target.terminal, programs, cwd }
            }).collect();
            registry.apply_samples(revision, results);
        }
        sample_at = Instant::now() + INTERVAL;
    }
}
