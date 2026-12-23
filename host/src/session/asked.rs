//! A data channel on which the browser asks one thing after another and each is answered in turn:
//! requests wait in a bounded queue, one runs at a time on a worker thread, and its answer goes
//! out as the channel takes it.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use serde::de::DeserializeOwned;
use str0m::channel::{ChannelData, ChannelId};

use super::Cx;

const QUEUED: usize = 16;
/// When a full channel or a busy worker is looked at again.
const AGAIN: Duration = Duration::from_millis(10);

pub(super) struct Asked<Q> {
    pub channel: Option<ChannelId>,
    longest: usize,
    queued: VecDeque<Q>,
    answer: VecDeque<Vec<u8>>,
    running: Option<ChannelId>,
}

/// What `Asked::poll` leaves to do.
pub(super) enum Next<Q> {
    /// Nothing, or looking again then.
    Wait(Option<Instant>),
    /// Carry this out on a worker and give its answer to `answered`.
    Run(ChannelId, Q, WorkerSlot),
}

impl<Q: DeserializeOwned> Asked<Q> {
    /// `longest`: the longest request in bytes.
    pub fn new(longest: usize) -> Self {
        Self { channel: None, longest, queued: VecDeque::new(), answer: VecDeque::new(), running: None }
    }

    /// Takes a request. Anything else closes the channel.
    pub fn receive(&mut self, cx: &mut Cx, data: &ChannelData) {
        let request = (!data.binary && data.data.len() <= self.longest && self.queued.len() < QUEUED)
            .then(|| serde_json::from_slice(&data.data).ok()).flatten();
        match request {
            Some(request) => self.queued.push_back(request),
            None => self.close(cx),
        }
    }

    pub fn close(&mut self, cx: &mut Cx) {
        if let Some(id) = self.channel { cx.rtc.direct_api().close_data_channel(id); }
        self.detach();
    }

    pub fn detach(&mut self) {
        self.channel = None;
        self.queued.clear();
        self.answer.clear();
    }

    pub fn answered(&mut self, id: ChannelId, parts: Vec<Vec<u8>>) {
        if self.running != Some(id) { return; }
        self.running = None;
        if self.channel == Some(id) { self.answer.extend(parts); }
    }

    pub fn poll(&mut self, cx: &mut Cx, slot: fn() -> Option<WorkerSlot>) -> Next<Q> {
        let Some(id) = self.channel else { return Next::Wait(None) };
        while let Some(part) = self.answer.front() {
            let Some(mut channel) = cx.rtc.channel(id) else { return Next::Wait(None) };
            match channel.write(false, part) {
                Ok(false) => return Next::Wait(Some(Instant::now() + AGAIN)),
                Ok(true) => self.answer.pop_front(),
                Err(_) => {
                    self.close(cx);
                    return Next::Wait(None);
                }
            };
        }
        if self.running.is_some() || self.queued.is_empty() { return Next::Wait(None); }
        let Some(slot) = slot() else { return Next::Wait(Some(Instant::now() + AGAIN)) };
        self.running = Some(id);
        Next::Run(id, self.queued.pop_front().expect("a request is queued"), slot)
    }
}

/// A worker thread of this program, of the few each kind of work may have at once.
pub(super) struct WorkerSlot(&'static AtomicUsize);

impl WorkerSlot {
    const EACH: usize = 2;

    pub fn for_files() -> Option<Self> {
        static WORKERS: AtomicUsize = AtomicUsize::new(0);
        Self::take(&WORKERS)
    }

    /// Asking a phone takes seconds, which must hold up no files.
    pub fn for_inspecting() -> Option<Self> {
        static WORKERS: AtomicUsize = AtomicUsize::new(0);
        Self::take(&WORKERS)
    }

    fn take(workers: &'static AtomicUsize) -> Option<Self> {
        workers.try_update(Ordering::Relaxed, Ordering::Relaxed, |count| (count < Self::EACH).then_some(count + 1))
            .ok().map(|_| Self(workers))
    }
}

impl Drop for WorkerSlot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}
