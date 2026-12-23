//! What data channels could not take yet. str0m accepts a write only while SCTP has room for it
//! and drops it otherwise (`write` says false), so a large message's frames, or a tunnel's
//! bytes, wait here in order and go as room is made: `flush` whenever str0m has nothing more to
//! say, and poll it again when something went. Room is made by the other end's acknowledgement,
//! which itself gives no output.

use std::collections::{HashMap, VecDeque};

use str0m::channel::ChannelId;
use str0m::Rtc;

/// Binary messages waiting, per channel.
#[derive(Default)]
pub struct Outbox {
    queued: HashMap<ChannelId, VecDeque<Vec<u8>>>,
}

impl Outbox {
    /// Sends `data` on channel `id` after what waits there already.
    pub fn send(&mut self, rtc: &mut Rtc, id: ChannelId, data: Vec<u8>) {
        self.queued.entry(id).or_default().push_back(data);
        self.flush_one(rtc, id);
    }

    /// Sends what waits, while the channels take it; true when any of it went.
    pub fn flush(&mut self, rtc: &mut Rtc) -> bool {
        let ids: Vec<ChannelId> = self.queued.keys().copied().collect();
        ids.into_iter().fold(false, |sent, id| self.flush_one(rtc, id) || sent)
    }

    fn flush_one(&mut self, rtc: &mut Rtc, id: ChannelId) -> bool {
        let mut sent = false;
        let Some(q) = self.queued.get_mut(&id) else { return sent };
        while let Some(front) = q.front() {
            match rtc.channel(id).map(|mut ch| ch.write(true, front)) {
                Some(Ok(true)) => {
                    q.pop_front();
                    sent = true;
                }
                Some(Ok(false)) => return sent,
                // The channel is gone, or broken: what waits for it goes too.
                _ => {
                    q.clear();
                    break;
                }
            }
        }
        self.queued.remove(&id);
        sent
    }

    /// Bytes waiting for channel `id`.
    pub fn waiting(&self, id: ChannelId) -> usize {
        self.queued.get(&id).map_or(0, |q| q.iter().map(Vec::len).sum())
    }

    /// Channel `id` is closed: what waits for it goes.
    pub fn forget(&mut self, id: ChannelId) {
        self.queued.remove(&id);
    }
}
