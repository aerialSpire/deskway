//! `deskway-host ios setup|status|diagnose`: the person's setup for iOS devices, what this host
//! finds, and what to do about each problem, in the host's language.

use std::path::Path;

use anyhow::{bail, Result};
use wda::Problem;
use wire::types::Problem as State;

use super::config::{self, Config};
use super::discover::{self, Found, Kind};
use crate::i18n::{t, tf};

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

/// Runs `args` (after `ios`) and returns the lines to print.
pub fn run(dir: &Path, args: &[String]) -> Result<Vec<String>> {
    match args.first().map(String::as_str) {
        Some("setup") => config::setup(dir, flag(args, "--team"), flag(args, "--bundle-prefix"), args.iter().any(|a| a == "--go-ios")),
        Some("status") => Ok(status(dir, false)),
        Some("diagnose") => Ok(status(dir, true)),
        _ => bail!(t("ios.usage")),
    }
}

/// The text for a problem: what to do about it.
fn recovery(p: Problem) -> String {
    t(recovery_key(p))
}

fn recovery_key(p: Problem) -> &'static str {
    match p {
        Problem::NoXcode => "ios.fix.no_xcode",
        Problem::NotPaired => "ios.fix.not_paired",
        Problem::DeveloperModeOff => "ios.fix.developer_mode",
        Problem::NoTeam => "ios.fix.no_team",
        Problem::SigningFailed => "ios.fix.signing",
        Problem::ProfileExpired => "ios.fix.profile_expired",
        Problem::WdaNotTrusted => "ios.fix.not_trusted",
        Problem::DeviceLocked => "ios.fix.locked",
        Problem::NoUsbmuxd => "ios.fix.no_usbmuxd",
    }
}

fn device_line(f: &Found) -> String {
    let form = t(match (&f.kind, f.tablet) {
        (Kind::Simulator, _) => "ios.form.simulator",
        (_, true) => "ios.form.ipad",
        _ => "ios.form.iphone",
    });
    let state = t(match &f.problem {
        None => "device.state.ready",
        Some((State::Unauthorized, _)) => "device.state.unauthorized",
        Some((State::Offline, _)) => "device.state.offline",
        Some(_) => "device.state.needs_setup",
    });
    tf("ios.device", &[("name", f.name.clone()), ("form", form), ("state", state)])
}

fn status(dir: &Path, diagnose: bool) -> Vec<String> {
    let cfg = Config::load(dir);
    let mut lines = vec![match (&cfg.team_id, &cfg.bundle_prefix) {
        (Some(team), Some(prefix)) => tf("ios.signing", &[("team", team.clone()), ("prefix", prefix.clone())]),
        _ => t("ios.no_signing"),
    }];
    if !cfg!(target_os = "macos") {
        let installed = wda::goios::GoIos::installed(&config::work_dir(dir)).is_some();
        lines.push(t(if installed { "ios.go_ios" } else { "ios.no_go_ios" }));
    }
    let found = discover::discover(dir, &cfg);
    if let Some(p) = found.problem {
        lines.push(recovery(p));
    }
    if found.found.is_empty() {
        lines.push(t("ios.none"));
    }
    let mut fixes = Vec::new();
    for f in &found.found {
        lines.push(device_line(f));
        if let Some((_, Some(p))) = &f.problem {
            if !fixes.contains(p) {
                fixes.push(*p);
            }
        }
    }
    if diagnose {
        if fixes.is_empty() && found.problem.is_none() {
            lines.push(t("ios.nothing_to_fix"));
        }
        lines.extend(fixes.into_iter().map(|p| format!("- {}", recovery(p))));
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_problem_has_its_text_in_every_language() {
        for lang in crate::i18n::Lang::ALL {
            for p in [Problem::NoXcode, Problem::NotPaired, Problem::DeveloperModeOff, Problem::NoTeam, Problem::SigningFailed, Problem::ProfileExpired, Problem::WdaNotTrusted, Problem::DeviceLocked, Problem::NoUsbmuxd] {
                let key = recovery_key(p);
                assert_ne!(crate::i18n::lookup(lang, key), key, "{lang:?} {p:?}");
            }
        }
        let f = Found { key: "k".into(), name: "Test iPad".into(), tablet: true, kind: Kind::MacDevice { identifier: "x".into() }, problem: Some((State::Unauthorized, Some(Problem::NotPaired))) };
        assert!(device_line(&f).contains("Test iPad"));
    }
}
