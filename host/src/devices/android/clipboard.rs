//! The clipboard a browser and an Android device share (`crate::clipboard::Sync` has the rules):
//! text only, since the shell may set nothing else. Android cannot ask for the content when
//! someone pastes, as computers can, so text copied in the browser is asked for as soon as it is
//! announced and is on the device before anyone pastes it.
//!
//! A pure state machine: `screen` sends what it says.

use wire::types::{ClipboardError, FormatKind};

use crate::clipboard::INLINE_MAX;
use crate::platform::{ClipFormat, PlatformEvent};

#[derive(Default)]
pub struct Shared {
    on: bool,
    /// What was copied last on the device since sharing began; None after a copy in the browser.
    copied: Option<String>,
    /// The browser's announcement whose text is on its way: its generation.
    asked: Option<u64>,
}

fn request(gen: u64) -> String {
    format!("android-{gen}")
}

impl Shared {
    pub fn share(&mut self, on: bool) {
        *self = Shared { on, ..Shared::default() };
    }

    /// Something was copied on the device.
    pub fn changed(&mut self, text: String) -> Option<PlatformEvent> {
        if !self.on || text.is_empty() {
            return None;
        }
        self.asked = None;
        let format = ClipFormat { size: Some(text.len() as u64), ..ClipFormat::of(FormatKind::Text) };
        self.copied = Some(text.clone());
        Some(PlatformEvent::ClipboardChanged { formats: vec![format], text: Some(text).filter(|t| t.len() <= INLINE_MAX) })
    }

    /// Something was copied in the browser.
    pub fn announced(&mut self, gen: u64, formats: &[ClipFormat]) -> Vec<PlatformEvent> {
        if !self.on {
            return Vec::new();
        }
        self.copied = None;
        self.asked = None;
        let text = formats.iter().find(|f| f.kind == FormatKind::Text);
        let why = match text {
            None => Some(ClipboardError::Unsupported),
            // Longer text would come as a file transfer, which a device has none of.
            Some(f) if f.size.is_some_and(|size| size > INLINE_MAX as u64) => Some(ClipboardError::Big),
            Some(_) => None,
        };
        let mut out = vec![PlatformEvent::ClipboardAnnounced { gen, why }];
        if why.is_none() {
            self.asked = Some(gen);
            out.push(PlatformEvent::ClipboardRender { gen, format: FormatKind::Text, id: request(gen) });
        }
        out
    }

    /// The browser's answer: the text to put on the device.
    pub fn provided(&mut self, gen: u64, id: &str, text: Option<String>) -> Option<String> {
        if self.asked != Some(gen) || id != request(gen) {
            return None;
        }
        self.asked = None;
        text
    }

    /// The browser asks for what was copied on the device: what did not come with `changed`.
    pub fn read(&self, gen: u64, format: FormatKind, id: String) -> PlatformEvent {
        let why = match &self.copied {
            _ if format != FormatKind::Text => ClipboardError::Unsupported,
            None => ClipboardError::Gone,
            Some(text) if text.len() > INLINE_MAX => ClipboardError::Big,
            Some(text) => return PlatformEvent::ClipboardData { gen, format, id, name: None, text: Some(text.clone()), html: None, size: None },
        };
        PlatformEvent::ClipboardFailed { gen, id, why }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(size: usize) -> ClipFormat {
        ClipFormat { size: Some(size as u64), ..ClipFormat::of(FormatKind::Text) }
    }

    fn sharing() -> Shared {
        let mut s = Shared::default();
        s.share(true);
        s
    }

    #[test]
    fn text_copied_in_the_browser_is_fetched_at_once() {
        for (what, formats, why) in [
            ("text", vec![ClipFormat::of(FormatKind::Html), text(5)], None),
            ("text of unknown size", vec![ClipFormat::of(FormatKind::Text)], None),
            ("a picture", vec![ClipFormat::of(FormatKind::Image)], Some(ClipboardError::Unsupported)),
            ("too much text", vec![text(INLINE_MAX + 1)], Some(ClipboardError::Big)),
        ] {
            let mut s = sharing();
            let mut want = vec![PlatformEvent::ClipboardAnnounced { gen: 3, why }];
            if why.is_none() {
                want.push(PlatformEvent::ClipboardRender { gen: 3, format: FormatKind::Text, id: request(3) });
            }
            assert_eq!(s.announced(3, &formats), want, "{what}");
            assert_eq!(s.provided(3, &request(3), Some("hello".into())).is_some(), why.is_none(), "{what}");
            assert_eq!(s.provided(3, &request(3), Some("again".into())), None, "{what}: once");
        }
    }

    #[test]
    fn an_answer_to_an_older_copy_is_dropped() {
        let mut s = sharing();
        s.announced(3, &[text(5)]);
        s.announced(4, &[text(5)]);
        assert_eq!(s.provided(3, &request(3), Some("old".into())), None);
        s.changed("newer, on the device".into());
        assert_eq!(s.provided(4, &request(4), Some("old".into())), None);
    }

    #[test]
    fn text_copied_on_the_device_is_told_and_kept_for_reading() {
        for (length, told, read) in [(5, true, Ok(())), (INLINE_MAX, true, Ok(())), (INLINE_MAX + 1, false, Err(ClipboardError::Big))] {
            let mut s = sharing();
            let Some(PlatformEvent::ClipboardChanged { formats, text }) = s.changed("x".repeat(length)) else { panic!() };
            assert_eq!((formats[0].size, text.is_some()), (Some(length as u64), told));
            let answer = match s.read(1, FormatKind::Text, "r".into()) {
                PlatformEvent::ClipboardData { text: Some(t), .. } if t.len() == length => Ok(()),
                PlatformEvent::ClipboardFailed { why, .. } => Err(why),
                other => panic!("{other:?}"),
            };
            assert_eq!(answer, read);
        }
        let mut s = sharing();
        s.changed("mine".into());
        s.announced(2, &[text(5)]);
        assert!(matches!(s.read(1, FormatKind::Text, "r".into()), PlatformEvent::ClipboardFailed { why: ClipboardError::Gone, .. }));
    }

    #[test]
    fn nothing_crosses_while_sharing_is_off() {
        let mut s = sharing();
        s.changed("mine".into());
        s.announced(2, &[text(5)]);
        s.share(false);
        assert_eq!(s.changed("secret".into()), None);
        assert!(s.announced(3, &[text(5)]).is_empty());
        assert_eq!(s.provided(2, &request(2), Some("late".into())), None);
        assert!(matches!(s.read(1, FormatKind::Text, "r".into()), PlatformEvent::ClipboardFailed { .. }));
    }
}
