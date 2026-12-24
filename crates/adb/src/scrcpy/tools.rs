//! What scrcpy-server does for a device besides its screen: the text on its clipboard, which the
//! shell has no command for, and the names of its apps. Each call runs a server of its own for a
//! moment and needs no capture.

use std::path::Path;
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

use anyhow::{bail, Result};

use super::control::{ControlMessage, CopyKey, DeviceMessage};
use super::session::{push, Event, Session};
use super::{start_line, Options, VERSION};
use crate::server::Device;

/// How long the device has to answer about its clipboard. An empty one is not answered.
const ANSWER: Duration = Duration::from_secs(2);
/// Loading every app's name takes a slow device a while.
const LIST_TIME: Duration = Duration::from_secs(60);

/// An app with an icon in the launcher.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct App {
    pub name: String,
    pub package: String,
}

/// The text on the device's clipboard; None when it holds none.
pub fn clipboard(device: &Device, server: &Path) -> Result<Option<String>> {
    let (session, events) = control_only(device, server)?;
    session.send(&ControlMessage::GetClipboard(CopyKey::None))?;
    answer(&events, |message| match message {
        DeviceMessage::Clipboard(text) => Some(text),
        DeviceMessage::AckClipboard(_) => None,
    })
    .map(|text| text.filter(|t| !t.is_empty()))
}

/// Puts `text` on the device's clipboard, in place of what it holds.
pub fn set_clipboard(device: &Device, server: &Path, text: &str) -> Result<()> {
    let (session, events) = control_only(device, server)?;
    session.send(&ControlMessage::SetClipboard { sequence: 1, text: text.into(), paste: false })?;
    match answer(&events, |message| (message == DeviceMessage::AckClipboard(1)).then_some(()))? {
        Some(()) => Ok(()),
        None => bail!("the device did not confirm its clipboard"),
    }
}

fn control_only(device: &Device, server: &Path) -> Result<(Session, Receiver<Event>)> {
    let (tx, events) = channel();
    let session = Session::start(device, server, &Options { video: false, ..Options::default() }, move |event| tx.send(event).is_ok())?;
    Ok((session, events))
}

/// The first answer `pick` takes; None when there is none in time.
fn answer<T>(events: &Receiver<Event>, pick: impl Fn(DeviceMessage) -> Option<T>) -> Result<Option<T>> {
    let deadline = Instant::now() + ANSWER;
    loop {
        match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(Event::Device(message)) => {
                if let Some(found) = pick(message) {
                    return Ok(Some(found));
                }
            }
            Ok(Event::Ended(_)) => bail!("the connection to the device ended"),
            Ok(_) => {}
            Err(_) => return Ok(None),
        }
    }
}

/// The apps a person can open on the device, the system's own included.
pub fn apps(device: &Device, server: &Path) -> Result<Vec<App>> {
    let remote = push(device, server)?;
    // This server ends by itself and removes what was pushed.
    let line = start_line(&remote, &[VERSION.into(), "list_apps=true".into()]);
    let text = device.shell_within(&line, LIST_TIME)?.checked("listing the apps")?.stdout_text();
    Ok(parse_apps(&text))
}

/// Parses ` * Name        com.example` (` - ` for an installed one). A name of 30 characters or
/// more has its package on a line of its own.
fn parse_apps(text: &str) -> Vec<App> {
    let mut apps = Vec::new();
    let mut lines = text.lines().peekable();
    while let Some(line) = lines.next() {
        let Some(app) = line.strip_prefix(" * ").or_else(|| line.strip_prefix(" - ")) else { continue };
        let (name, package) = match lines.next_if(|next| next.starts_with("    ")) {
            Some(package) => (app, package),
            None => app.trim_end().rsplit_once(' ').unwrap_or((app, app)),
        };
        apps.push(App { name: name.trim().into(), package: package.trim().into() });
    }
    apps
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_list_is_parsed() {
        let text = "[server] INFO: Processing Android apps... (this may take some time)\n[server] List of apps:\n \
                    * Personal Safety                com.google.android.apps.safetyhub\n \
                    - A name that is longer than the column\n                                   com.example.long\n \
                    - Thirty characters, no less....\n                                   com.example.thirty\n \
                    - 微信                             com.tencent.mm\n";
        let apps = parse_apps(text);
        let seen: Vec<_> = apps.iter().map(|a| (a.name.as_str(), a.package.as_str())).collect();
        assert_eq!(seen, [
            ("Personal Safety", "com.google.android.apps.safetyhub"),
            ("A name that is longer than the column", "com.example.long"),
            ("Thirty characters, no less....", "com.example.thirty"),
            ("微信", "com.tencent.mm"),
        ]);
    }
}
