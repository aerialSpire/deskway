//! The browser peer owns its channels. A desktop lease can come and go while it serves the workspace.

use std::sync::mpsc::Sender;
use std::time::Instant;

use peer::state::Signal;
use str0m::change::SdpOffer;
use str0m::channel::{ChannelData, ChannelId, Reliability};
use str0m::media::{Direction, MediaKind};
use str0m::Event;
use wire::control::{Control, DeskRefusal};
use wire::types::Reason;

use super::{data::Data, inspect::Inspect, send_message, Cx, Role, SessionEvent, SessionUpdate};

pub fn accepts(sdp: &str) -> bool {
    SdpOffer::from_sdp_string(sdp).is_ok_and(|offer| {
        let lines = &offer.media_lines;
        lines.len() == 3 && lines.iter().filter(|line| line.typ.is_channel() && !line.disabled).count() == 1
            && [MediaKind::Video, MediaKind::Audio].into_iter().all(|kind| lines.iter().any(|line| {
                line.typ == kind.into() && line.direction() == Direction::RecvOnly && !line.disabled
            }))
    })
}

pub struct Browser {
    id: String,
    workspace: Option<Data>,
    greeting: Option<Vec<Control>>,
    desktop: Option<super::desk::Desktop>,
    /// Where the hello said so (`wire::caps::INSPECT`).
    inspect: Option<Inspect>,
}

impl Browser {
    pub(crate) fn new(id: String, workspace: Option<crate::platform::WorkspaceSession>, own: Sender<SessionEvent>, greeting: Vec<Control>,
        desktop: Option<crate::platform::DeskParams>, inspected: Option<std::sync::Arc<dyn crate::workspace::Workspace>>) -> Self {
        let mut greeting = Some(greeting);
        let view_only = desktop.as_ref().is_some_and(|desk| desk.view_only);
        let inspect = inspected.map(|inspected| Inspect::new(inspected, view_only, own.clone()));
        let workspace = workspace.map(|workspace| Data::new(workspace, own, greeting.take().unwrap()));
        Self { id, workspace, greeting, desktop: desktop.map(super::desk::Desktop::new), inspect }
    }

    /// Whether the device may be looked into now: a computer only while its workspace is open.
    fn may_inspect(&self) -> bool {
        self.workspace.as_ref().map_or(self.greeting.is_none(), Data::open_to_person)
    }

    fn authenticated(&self) -> bool {
        self.workspace.as_ref().map_or(self.greeting.is_none(), Data::authenticated)
    }
}

impl Role for Browser {
    fn accepts(&self, sdp: &str) -> bool { accepts(sdp) }

    fn accepts_media(&self) -> bool {
        if self.desktop.is_some() { return true; }
        false
    }

    fn bandwidth(&self) -> Option<u32> {
        if self.desktop.is_some() { return Some(super::desk::START); }
        None
    }

    fn releaser(&self) -> Box<dyn Fn() + Send> {
        if let Some(desk) = &self.desktop { return desk.releaser(); }
        Box::new(|| {})
    }

    fn send_guard(&self) -> Option<peer::net::SendGuard> {
        if self.desktop.as_ref().is_some_and(super::desk::Desktop::owns_desk) { return None; }
        self.workspace.as_ref().and_then(Data::send_guard)
    }

    fn channel_open(&mut self, cx: &mut Cx, id: ChannelId, label: &str) -> bool {
        if label == "control" && cx.control().is_none() && cx.rtc.channel(id).is_some_and(|ch| {
            ch.config().is_some_and(|config| config.ordered && matches!(config.reliability, Reliability::Reliable))
        }) { return true; }
        if matches!(label, "move" | "file") {
            if let Some(desk) = &mut self.desktop { desk.channel_open(cx, id, label); }
            return false;
        }
        if label == wire::inspect::CHANNEL {
            let allowed = self.may_inspect() && cx.rtc.channel(id).is_some_and(|ch| ch.config().is_some_and(|c| c.ordered && matches!(c.reliability, Reliability::Reliable)));
            match self.inspect.as_mut().filter(|inspect| allowed && inspect.asked.channel.is_none()) {
                Some(inspect) => inspect.asked.channel = Some(id),
                None => cx.rtc.direct_api().close_data_channel(id),
            }
            return false;
        }
        if let Some(workspace) = &mut self.workspace { return workspace.channel_open(cx, id, label); }
        cx.rtc.direct_api().close_data_channel(id);
        false
    }

    fn control_open(&mut self, cx: &mut Cx) {
        if let Some(workspace) = &mut self.workspace { workspace.control_open(cx); }
    }

    fn channel_data(&mut self, cx: &mut Cx, data: ChannelData) -> bool {
        if cx.control() == Some(data.id) && !data.binary {
            if let Ok(message) = serde_json::from_slice(&data.data) {
                match message {
                    Control::DeskOpen { display, view, force } if cx.active() && self.authenticated() => {
                        if self.accepts_media() {
                            if let Some(desk) = &mut self.desktop { desk.request(); }
                            cx.update(SessionUpdate::DeskOpen { id: self.id.clone(), view, display, force: force.unwrap_or(false) });
                        } else {
                            self.desk_message(cx, Control::DeskRefused { why: DeskRefusal::NoDesktop, holder: None });
                        }
                        return false;
                    }
                    Control::DeskClose {} if self.authenticated() => {
                        if let Some(desk) = &mut self.desktop { desk.close(cx); }
                        return false;
                    }
                    Control::End { reason, .. } => return cx.signal(Signal::PeerEnded(reason)),
                    Control::Hello { version, .. } if self.workspace.is_none() => {
                        if version < wire::PROTOCOL_VERSION { return cx.signal(Signal::PeerEnded(Reason::Forbidden)); }
                        for hello in self.greeting.take().into_iter().flatten() { send_message(cx.rtc, cx.control(), &hello); }
                        return false;
                    }
                    message => {
                        if let Some(workspace) = &mut self.workspace {
                            if matches!(message, Control::Hello { .. } | Control::FilesView { .. } | Control::Shells {} | Control::SetShell { .. }
                                | Control::EndTerminal { .. } | Control::TerminalGroup { .. } | Control::WorkspaceUnlock { .. }
                                | Control::OpenTerminalUrl { .. } | Control::TerminalRename { .. } | Control::TerminalSeen { .. }) {
                                return workspace.control_message(cx, data, message);
                            }
                        }
                    }
                }
            }
        }
        if !self.authenticated() { return false; }
        if let Some(inspect) = self.inspect.as_mut().filter(|inspect| inspect.asked.channel == Some(data.id)) {
            inspect.asked.receive(cx, &data);
            return false;
        }
        if self.desktop.as_mut().is_some_and(|desk| desk.channel_data(cx, &data)) { return false; }
        self.workspace.as_mut().is_some_and(|workspace| workspace.channel_data(cx, data))
    }

    fn desk_message(&mut self, cx: &mut Cx, message: Control) {
        if let Some(desk) = &mut self.desktop {
            if matches!(message, Control::DeskClosed { .. }) { desk.end(); }
            return desk.reply(cx, message);
        }
        send_message(cx.rtc, cx.control(), &message);
    }

    fn desk_granted(&mut self, cx: &mut Cx, view: wire::types::View, display: Option<String>, clip_share: bool, activity: crate::signal::DeskActivity) {
        if let Some(desk) = &mut self.desktop { desk.opened(cx, view, display, clip_share, activity); }
    }

    fn rtc_event(&mut self, cx: &mut Cx, event: Event) {
        if let Event::ChannelClose(id) = event {
            if let Some(inspect) = self.inspect.as_mut().filter(|inspect| inspect.asked.channel == Some(id)) { inspect.asked.detach(); }
        }
        if let Some(desk) = &mut self.desktop { desk.rtc_event(cx, &event); }
        if let Some(workspace) = &mut self.workspace { workspace.rtc_event(cx, event); }
    }
    fn platform(&mut self, cx: &mut Cx, event: crate::platform::PlatformEvent) {
        if let Some(desk) = &mut self.desktop { desk.platform(cx, event); }
    }

    fn clip_share(&mut self, cx: &mut Cx, on: bool) {
        if let Some(desk) = &mut self.desktop { desk.clip_share(cx, on); }
    }

    fn sound(&mut self, cx: &mut Cx, on: bool) {
        if let Some(desk) = &mut self.desktop { desk.sound(cx, on); }
    }

    /// A device this computer reaches (no workspace) has caps of its own, which do not change.
    fn caps_changed(&mut self, cx: &mut Cx, caps: Vec<String>) {
        if let Some(workspace) = &mut self.workspace { workspace.caps_changed(cx, caps); }
    }

    #[cfg(desktop_host)]
    fn terminal_url_result(&mut self, cx: &mut Cx, seq: u32, ok: bool) {
        if let Some(workspace) = &mut self.workspace { workspace.terminal_url_result(cx, seq, ok); }
    }

    #[cfg(desktop_host)]
    fn workspace_unlock_result(&mut self, result: Control) {
        if let Some(workspace) = &mut self.workspace { workspace.workspace_unlock_result(result); }
    }

    fn shell_reply(&mut self, channel: ChannelId, reply: super::terminal::registry::ShellReply) {
        if let Some(workspace) = &mut self.workspace { workspace.shell_reply(channel, reply); }
    }

    fn answered(&mut self, channel: ChannelId, parts: Vec<Vec<u8>>) {
        if let Some(inspect) = self.inspect.as_mut().filter(|inspect| inspect.asked.channel == Some(channel)) {
            return inspect.asked.answered(channel, parts);
        }
        if let Some(workspace) = &mut self.workspace { workspace.answered(channel, parts); }
    }

    /// Shown only while the picture is; one that finds no room is left out.
    fn ai_mark(&mut self, cx: &mut Cx, mark: Control) {
        if self.desktop.as_ref().is_some_and(super::desk::Desktop::owns_desk) { cx.try_send_control(&mark); }
    }

    fn before_wait(&mut self, cx: &mut Cx, queued: usize) -> Option<Instant> {
        let workspace = self.workspace.as_mut().and_then(|workspace| workspace.before_wait(cx, queued));
        let allowed = self.may_inspect();
        let holds = self.desktop.as_ref().is_some_and(super::desk::Desktop::owns_desk);
        let inspect = self.inspect.as_mut().and_then(|inspect| {
            // A computer that was locked meanwhile shows nothing more.
            if !allowed { inspect.asked.close(cx); }
            inspect.poll(cx, holds)
        });
        let desk = self.desktop.as_mut().and_then(|desk| desk.before_wait(cx, queued));
        [workspace, inspect, desk].into_iter().flatten().min()
    }

    fn ended(&mut self, reason: Reason, lost_at: Option<Instant>) {
        if let Some(workspace) = &mut self.workspace { workspace.ended(reason, lost_at); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use str0m::Rtc;

    #[test]
    fn a_headless_answer_uses_the_browser_offer_with_inactive_media() {
        let mut browser = Rtc::builder().set_dtls_cert(super::super::test_cert()).build(Instant::now());
        let mut offer = browser.sdp_api();
        offer.add_channel("control".into());
        for kind in [MediaKind::Video, MediaKind::Audio] {
            offer.add_media(kind, Direction::RecvOnly, None, None, None);
        }
        let offer = offer.apply().unwrap().0.to_sdp_string();
        assert!(accepts(&offer));
        let mut host = Rtc::builder().set_dtls_cert(super::super::test_cert()).build(Instant::now());
        let answer = host.sdp_api().accept_offer(super::super::parse_offer(&offer, false).unwrap()).unwrap();
        assert_eq!(answer.to_sdp_string().lines().filter(|line| *line == "a=inactive").count(), 2);
    }
}
