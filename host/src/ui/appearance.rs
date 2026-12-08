use std::path::Path;

use anyhow::Result;
use serde::{Deserialize, Serialize};

const FILE: &str = "appearance.json";

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Appearance {
    #[default]
    System,
    Light,
    Dark,
}

#[cfg(test)]
mod tests {
    use super::Appearance;

    #[test]
    fn appearance_cycles_in_panel_order_and_round_trips() {
        let system = Appearance::default();
        let light = system.next();
        let dark = light.next();
        assert_eq!([system, light, dark, dark.next()],
            [Appearance::System, Appearance::Light, Appearance::Dark, Appearance::System]);
        for (mode, json) in [(system, "\"system\""), (light, "\"light\""), (dark, "\"dark\"")] {
            assert_eq!(serde_json::to_string(&mode).unwrap(), json);
            assert_eq!(serde_json::from_str::<Appearance>(json).unwrap(), mode);
        }
    }

    #[test]
    fn saving_a_layout_keeps_the_old_theme_until_it_has_a_shared_home() {
        let dir = std::env::temp_dir().join(format!("deskway-appearance-fallback-{}", std::process::id()));
        let mut state = serde_json::json!({"version": 1, "prefs": {"size": 14}});
        Appearance::Dark.preserve_legacy(&dir, &mut state);
        assert_eq!(state["prefs"], serde_json::json!({"size": 14, "theme": "dark"}));
    }
}

impl Appearance {
    pub(super) fn next(self) -> Self {
        match self {
            Self::System => Self::Light,
            Self::Light => Self::Dark,
            Self::Dark => Self::System,
        }
    }

    pub(super) fn restore(dir: &Path) -> Self {
        match std::fs::read(dir.join(FILE)) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let previous = super::terminal::saved_layout(dir)
                    .filter(|layout| layout["version"] == 1)
                    .and_then(|layout| serde_json::from_value::<Self>(layout["prefs"]["theme"].clone()).ok());
                if let Some(mode) = previous {
                    if let Err(error) = mode.save(dir) {
                        eprintln!("cannot migrate window appearance: {error:#}");
                    }
                    mode
                } else {
                    Self::default()
                }
            }
            Err(error) => {
                eprintln!("cannot read window appearance: {error:#}");
                Self::default()
            }
        }
    }

    pub(super) fn save(self, dir: &Path) -> Result<()> {
        crate::config::write_private(&dir.join(FILE), &serde_json::to_vec(&self)?)
    }

    pub(super) fn preserve_legacy(self, dir: &Path, layout: &mut serde_json::Value) {
        // Ordinary layout saves must not discard the only copy if the migration could not write.
        if self != Self::System && !dir.join(FILE).is_file() {
            if let Some(prefs) = layout.get_mut("prefs").and_then(serde_json::Value::as_object_mut) {
                prefs.insert("theme".to_owned(), serde_json::json!(self));
            }
        }
    }
}
