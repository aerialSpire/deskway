//! The person's iOS setup on this host (`devices-ios.json` beside the host's other files): the
//! Apple development team and bundle id prefix WebDriverAgent is signed with for real devices,
//! the screens of the devices it was seen to run on, and go-ios, which `deskway-host ios setup
//! --go-ios` installs on Windows and Linux. Only that command, `status` and `diagnose` write it; the running
//! host reads it. Nothing here signs, downloads or stores keys on anyone's behalf.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use wda::xcodebuild::Signing;

const FILE: &str = "devices-ios.json";

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct Config {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bundle_prefix: Option<String>,
    /// The upright screens in pixels of the real devices WebDriverAgent ran on with this setup, by
    /// device id. A device is offered once its screen is known.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub screens: BTreeMap<String, (u32, u32)>,
}

impl Config {
    /// The setup in `dir`; none yet is an empty one.
    pub fn load(dir: &Path) -> Config {
        std::fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, dir: &Path) -> Result<()> {
        let path = dir.join(FILE);
        crate::config::write_private(&path, &serde_json::to_vec_pretty(self)?).with_context(|| format!("write {}", path.display()))
    }

    /// The signing for real devices on a Mac, once both parts are set.
    pub fn signing(&self) -> Option<Signing> {
        Some(Signing { team_id: self.team_id.clone()?, bundle_prefix: self.bundle_prefix.clone()? })
    }

    /// The signing as it is shown: enough of the team to recognise it.
    pub fn shown(&self) -> Option<[(&'static str, String); 2]> {
        let Signing { team_id, bundle_prefix } = self.signing()?;
        let end: String = team_id.chars().skip(7).collect();
        Some([("team", format!("\u{2026}{end}")), ("prefix", bundle_prefix)])
    }

    /// The bundle id prefix go-ios starts an installed WebDriverAgent by (Windows, Linux).
    pub fn has_prefix(&self) -> bool {
        self.bundle_prefix.is_some()
    }
}

/// Where downloads and builds for iOS devices go: WebDriverAgent's source and builds, go-ios.
pub fn work_dir(dir: &Path) -> PathBuf {
    dir.join("ios")
}

/// A team id as Xcode shows it: ten letters and digits.
fn valid_team(team: &str) -> bool {
    team.len() == 10 && team.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}

/// A reverse-DNS prefix of the person's own: two labels at least, letters, digits and hyphens.
/// WebDriverAgent's own `com.facebook` cannot be signed by anyone else.
fn valid_prefix(prefix: &str) -> bool {
    let labels: Vec<&str> = prefix.split('.').collect();
    labels.len() >= 2
        && labels.iter().all(|l| !l.is_empty() && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        && !prefix.starts_with("com.facebook")
}

/// `deskway-host ios setup [--team T --bundle-prefix P] [--go-ios]`.
pub fn setup(dir: &Path, team: Option<String>, prefix: Option<String>, go_ios: bool) -> Result<Vec<String>> {
    use crate::i18n::{t, tf};
    if team.is_none() && prefix.is_none() && !go_ios {
        bail!(t("ios.usage"));
    }
    let mut said = Vec::new();
    let mut cfg = Config::load(dir);
    let before = cfg.clone();
    if let Some(team) = team {
        let team = team.trim().to_ascii_uppercase();
        if !valid_team(&team) {
            bail!(t("ios.bad_team"));
        }
        cfg.team_id = Some(team);
    }
    if let Some(prefix) = prefix {
        let prefix = prefix.trim().trim_end_matches('.').to_string();
        if !valid_prefix(&prefix) {
            bail!(t("ios.bad_prefix"));
        }
        cfg.bundle_prefix = Some(prefix);
    }
    if cfg != before {
        // Signed anew, WebDriverAgent has to be seen running again.
        cfg.screens.clear();
    }
    cfg.save(dir)?;
    if let Some(signing) = cfg.shown() {
        said.push(tf("ios.saved", &signing));
    }
    if go_ios {
        let work = work_dir(dir);
        wda::goios::GoIos::install(&work)?;
        said.push(tf("ios.go_ios_installed", &[("dir", work.display().to_string())]));
    }
    Ok(said)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn teams_and_prefixes_are_checked() {
        for (team, ok) in [("ABCDE12345", true), ("abcde12345", false), ("ABCDE1234", false), ("ABCDE-2345", false)] {
            assert_eq!(valid_team(team), ok, "{team}");
        }
        for (prefix, ok) in [("com.example.deskway", true), ("io.my-name", true), ("deskway", false), ("com..x", false), ("com.facebook.x", false), ("com.ex ample", false)] {
            assert_eq!(valid_prefix(prefix), ok, "{prefix}");
        }
    }

    #[test]
    fn the_setup_is_kept_and_signing_needs_both_parts() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Config::load(dir.path()), Config::default());
        setup(dir.path(), Some("abcde12345".into()), None, false).unwrap();
        assert_eq!(Config::load(dir.path()).signing(), None);
        let said = setup(dir.path(), None, Some("com.example.deskway.".into()), false).unwrap();
        assert!(said.len() == 1 && said[0].contains("345") && !said[0].contains("ABCDE12345"), "{said:?}");
        assert_eq!(Config::load(dir.path()).signing(), Some(Signing { team_id: "ABCDE12345".into(), bundle_prefix: "com.example.deskway".into() }));
        let seen = Config { screens: [("d".to_string(), (1170, 2532))].into(), ..Config::load(dir.path()) };
        seen.save(dir.path()).unwrap();
        setup(dir.path(), Some("ABCDE12345".into()), None, false).unwrap();
        assert_eq!(Config::load(dir.path()), seen, "nothing changed");
        setup(dir.path(), Some("ABCDE99999".into()), None, false).unwrap();
        assert!(Config::load(dir.path()).screens.is_empty(), "another team has to be seen working");
        assert!(setup(dir.path(), Some("x".into()), None, false).is_err());
        assert!(setup(dir.path(), None, None, false).is_err());
    }
}
