//! Where a platform's events go: the desk session, the host, or whoever waits for an answer.
//! One router per platform: the host's own desktop and each proxied device (`crate::devices`).

use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex};

use super::{PlatformEvent, Replies};
use crate::session::SessionEvent;
use crate::wake::{Wake, Waker};

/// Sends platform events to the desk or the host. AI tools read the host's `Facts` and
/// receive their own platform replies.
pub(crate) struct Router {
    pub desk: Mutex<Option<Sender<SessionEvent>>>,
    /// None for a proxied device: what concerns a whole computer does not arise there.
    host: Option<Wake<PlatformEvent>>,
    /// Answers under an id go to whoever asked (`Replies`), before anything else.
    pub replies: Arc<Replies>,
}

impl Router {
    /// (for the desk session, for the host). Every event is placed here, so a new one cannot be
    /// forgotten.
    fn targets(e: &PlatformEvent) -> (bool, bool) {
        match e {
            PlatformEvent::CaptureUpdate { event, .. } => (true, matches!(**event, PlatformEvent::Capturing { .. })),
            PlatformEvent::Frame(_)
            | PlatformEvent::Audio { .. }
            | PlatformEvent::CaptureAvailable(_)
            | PlatformEvent::EncodedSize { .. }
            | PlatformEvent::CursorShape(_)
            | PlatformEvent::CursorPosition { .. }
            | PlatformEvent::LayoutChanged { .. }
            | PlatformEvent::FileMessage(_)
            | PlatformEvent::FileData(_)
            | PlatformEvent::ClipboardChanged { .. }
            | PlatformEvent::ClipboardAnnounced { .. }
            | PlatformEvent::ClipboardRender { .. }
            | PlatformEvent::ClipboardData { .. }
            | PlatformEvent::ClipboardFailed { .. } => (true, false),
            PlatformEvent::Capturing { .. } | PlatformEvent::Desktop(_) => (true, true),
            PlatformEvent::Thumbnail { .. } | PlatformEvent::DisplaysChanged(_) | PlatformEvent::TransferNote(_) => (false, true),
            // Answers: handed over in `route`, before this is asked.
            PlatformEvent::Snapshot { .. } | PlatformEvent::SnapshotFailed { .. } | PlatformEvent::InputDone { .. } | PlatformEvent::InputFailed { .. } | PlatformEvent::ServerRootSynced { .. } => (false, false),
        }
    }

    fn to_host(&self, e: PlatformEvent) {
        if let Some(host) = &self.host {
            let _ = host.send(e);
        }
    }

    fn route(&self, e: PlatformEvent) {
        let Some(e) = self.replies.answer(e) else { return };
        let to_session = |e: PlatformEvent| {
            if let Some(s) = self.desk.lock().unwrap().as_ref() {
                let _ = s.send(SessionEvent::Platform(e));
            }
        };
        // Only the rare events for both are copied; video frames never are.
        match Self::targets(&e) {
            (true, true) => {
                to_session(e.clone());
                self.to_host(e);
            }
            (true, false) => to_session(e),
            (false, true) => {
                self.to_host(e);
            }
            (false, false) => {}
        }
    }

    /// Routes until the platform's last sender is gone.
    pub fn spawn(events: Receiver<PlatformEvent>, wake: &Waker) -> (Arc<Router>, Receiver<PlatformEvent>) {
        let (host, host_rx) = wake.channel();
        (Self::start(events, Some(host)), host_rx)
    }

    /// Routes a proxied device's events: to its desk session and to whoever waits for an answer.
    pub fn spawn_device(events: Receiver<PlatformEvent>) -> Arc<Router> {
        Self::start(events, None)
    }

    fn start(events: Receiver<PlatformEvent>, host: Option<Wake<PlatformEvent>>) -> Arc<Router> {
        let router = Arc::new(Router { desk: Mutex::new(None), host, replies: Arc::default() });
        let r = router.clone();
        std::thread::Builder::new()
            .name("platform-events".into())
            .spawn(move || {
                for e in events {
                    r.route(e);
                }
            })
            .expect("spawn event router");
        router
    }
}
