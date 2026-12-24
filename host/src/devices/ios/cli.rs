//! `deskway-host ios setup|status|diagnose`: the person's setup for iOS devices, what this host
//! finds, and what to do about each problem, in the host's language.
//!
//! Each of them also starts WebDriverAgent once on a connected real device it was not seen to run
//! on yet: that checks the signing and learns the screen, which the running host needs before it
//! offers the device. The host never starts it unasked. What a tool printed when that failed can
//! name the Apple account and its team, so only `diagnose` prints it.

use std::path::Path;

use anyhow::{bail, Result};
use wda::Problem;
use wire::types::Problem as State;

use super::config::{self, Config};
use super::discover::{self, Found, Kind};
use super::link::Start;
use crate::devices::ids::Ids;
use crate::i18n::{t, tf};

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

/// Runs `args` (after `ios`) and returns the lines to print.
pub fn run(dir: &Path, args: &[String]) -> Result<Vec<String>> {
    match args.first().map(String::as_str) {
        Some("setup") => {
            let mut lines = config::setup(dir, flag(args, "--team"), flag(args, "--bundle-prefix"), args.iter().any(|a| a == "--go-ios"))?;
            lines.extend(devices(dir, false)?);
            Ok(lines)
        }
        Some("status") => status(dir, false),
        Some("diagnose") => status(dir, true),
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

fn status(dir: &Path, diagnose: bool) -> Result<Vec<String>> {
    let mut lines = vec![Config::load(dir).shown().map_or_else(|| t("ios.no_signing"), |signing| tf("ios.signing", &signing))];
    if !cfg!(target_os = "macos") {
        let installed = wda::goios::GoIos::installed(&config::work_dir(dir)).is_some();
        lines.push(t(if installed { "ios.go_ios" } else { "ios.no_go_ios" }));
    }
    lines.extend(devices(dir, diagnose)?);
    Ok(lines)
}

/// The devices found, each checked once, and with `diagnose` what to do about what is wrong.
fn devices(dir: &Path, diagnose: bool) -> Result<Vec<String>> {
    let mut lines = Vec::new();
    let mut cfg = Config::load(dir);
    let mut found = discover::discover(dir, &cfg);
    if let Some(p) = found.problem {
        lines.push(recovery(p));
    }
    if found.found.is_empty() {
        lines.push(t("ios.none"));
    }
    let ids = Ids::load(dir)?;
    let mut fixes = Vec::new();
    for f in &mut found.found {
        let details = check(dir, &ids, &mut cfg, f, |start| start.run().map(|link| link.pixels()))?;
        lines.push(device_line(f));
        lines.extend(details.filter(|_| diagnose));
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
    Ok(lines)
}

/// Runs WebDriverAgent once on a usable real device whose screen is not known, and keeps what it
/// says. When it does not run, that is the device's problem, and what the tools printed is
/// returned.
fn check(dir: &Path, ids: &Ids, cfg: &mut Config, f: &mut Found, run: impl FnOnce(Start) -> wda::Result<(u32, u32)>) -> Result<Option<String>> {
    let id = ids.of("wda", &f.key);
    if f.simulator() || f.problem.is_some() || cfg.screens.contains_key(&id) {
        return Ok(None);
    }
    eprintln!("{}", tf("ios.checking", &[("name", f.name.clone())]));
    match run(Start { id: id.clone(), udid: f.key.clone(), kind: f.kind.clone(), dir: dir.to_path_buf(), sim_built: Default::default() }) {
        Ok(pixels) => {
            cfg.screens.insert(id, pixels);
            cfg.save(dir)?;
            Ok(None)
        }
        Err(e) => {
            f.problem = Some((State::NeedsSetup, e.problem()));
            Ok(Some(e.to_string()))
        }
    }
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
    #[test]
    fn a_device_is_checked_once_and_its_screen_kept() {
        let dir = tempfile::tempdir().unwrap();
        let (ids, mut cfg) = (Ids::for_test(), Config::default());
        let device = |kind: Kind, problem| Found { key: "00008110-001A2B3C4D5E801E".into(), name: "Test iPhone".into(), tablet: false, kind, problem };
        let real = Kind::GoIos { tunnel: false };
        let never = |_: Start| -> wda::Result<(u32, u32)> { panic!("nothing to check") };
        check(dir.path(), &ids, &mut cfg, &mut device(Kind::Simulator, None), never).unwrap();
        check(dir.path(), &ids, &mut cfg, &mut device(real.clone(), Some((State::Offline, None))), never).unwrap();

        let mut locked = device(real.clone(), None);
        let details = check(dir.path(), &ids, &mut cfg, &mut locked, |_| Err(wda::Error::Problem(Problem::DeviceLocked))).unwrap();
        assert!(details.is_some());
        assert_eq!(locked.problem, Some((State::NeedsSetup, Some(Problem::DeviceLocked))));

        let mut ready = device(real, None);
        assert_eq!(check(dir.path(), &ids, &mut cfg, &mut ready, |_| Ok((1170, 2532))).unwrap(), None);
        assert_eq!(Config::load(dir.path()).screens, [(ids.of("wda", &ready.key), (1170, 2532))].into());
        check(dir.path(), &ids, &mut cfg, &mut ready, never).unwrap();
    }
}
