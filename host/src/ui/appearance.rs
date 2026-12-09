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
            Err(error) => {
                if error.kind() != std::io::ErrorKind::NotFound {
                    eprintln!("cannot read window appearance: {error:#}");
                }
                Self::default()
            }
        }
    }

    pub(super) fn save(self, dir: &Path) -> Result<()> {
        crate::config::write_private(&dir.join(FILE), &serde_json::to_vec(&self)?)
    }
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
}
