//! `deskway-host desktop …`: the virtual desktop of the host running on this computer, through
//! the files the two share (`control`) and the reload signal the other commands use.

use std::time::{Duration, Instant};

use anyhow::{bail, Result};

use super::control::{self, Request, State};
use super::resolution;
use super::supervise::Status;
use crate::i18n::{t, tf};
use crate::platform::linux::openh264;

/// Long enough for a first start, which downloads Cisco's encoder.
const WAIT: Duration = Duration::from_secs(60);

/// Runs `args` (after `desktop`).
pub fn run(args: &[String]) -> Result<()> {
    match (args.first().map(String::as_str), args.get(1).map(String::as_str)) {
        (Some("status"), None) => status(),
        (Some("start"), None) => request(Request::Start),
        (Some("stop"), None) => request(Request::Stop),
        (Some("restart"), None) => request(Request::Restart),
        (Some("resolution"), Some(size)) => set_resolution(size),
        (Some("adaptive"), Some("on")) => set_adaptive(true),
        (Some("adaptive"), Some("off")) => set_adaptive(false),
        (Some("diagnose"), None) => diagnose(),
        // The desktop's own program, which its supervisor starts.
        (Some("shell"), None) => super::shell::run(),
        _ => bail!(t("desktop.usage")),
    }
}

/// `WIDTHxHEIGHT` as a size the desktop takes.
fn parse_size(text: &str) -> Option<(u32, u32)> {
    let (w, h) = text.trim().split_once(['x', 'X'])?;
    let size = (w.parse().ok()?, h.parse().ok()?);
    (resolution::fit(size.0, size.1) == size).then_some(size)
}

fn describe(status: &Status) -> String {
    match status {
        Status::NeedsSetup { missing, codec: None } => tf("desktop.needs_packages", &[("packages", missing.join(" "))]),
        Status::NeedsSetup { codec: Some(why), .. } => tf("desktop.no_codec", &[("reason", why.clone())]),
        Status::Stopped => t("desktop.stopped"),
        Status::Starting => t("desktop.starting"),
        Status::Running { display, size } => tf("desktop.running", &[("size", format!("{}x{}", size.0, size.1)), ("display", display.to_string())]),
        Status::Restarting { reason, .. } => tf("desktop.restarting", &[("reason", reason.clone())]),
    }
}

/// Prints the status, and Cisco's notice while its encoder is in use.
fn print(status: &Status) {
    println!("{}", describe(status));
    if matches!(status, Status::Running { .. }) {
        println!("{}", openh264::NOTICE);
    }
}

/// The running host's desktop state: refused when its packages are missing, no host runs, or
/// the host started before they were installed.
fn host_state() -> Result<State> {
    let missing = super::setup::missing(|p| super::setup::find(p).is_some());
    if !missing.is_empty() {
        bail!(tf("desktop.needs_packages", &[("packages", missing.join(" "))]));
    }
    if super::super::running_host()?.is_none() {
        bail!(t("desktop.host_not_running"));
    }
    match control::read_state(&control::dir()?) {
        Some(state) => Ok(state),
        None => bail!(t("desktop.restart_host")),
    }
}

fn status() -> Result<()> {
    let state = host_state()?;
    print(&state.status);
    if control::load_config(&control::dir()?).adaptive {
        println!("{}", t("desktop.adaptive_on"));
    }
    Ok(())
}

/// Whether `status` is where `request` ends.
fn settled(request: Request, status: &Status) -> bool {
    match request {
        Request::Stop => *status == Status::Stopped,
        Request::Start | Request::Restart => matches!(status, Status::Running { .. } | Status::NeedsSetup { .. } | Status::Restarting { .. }),
    }
}

fn request(request: Request) -> Result<()> {
    let before = host_state()?;
    if request != Request::Restart && settled(request, &before.status) && !matches!(before.status, Status::NeedsSetup { .. } | Status::Restarting { .. }) {
        print(&before.status);
        return Ok(());
    }
    let dir = control::dir()?;
    control::save_request(&dir, request)?;
    super::super::reload_host()?;
    let until = Instant::now() + WAIT;
    loop {
        // A start or restart is also over once someone stops the desktop meanwhile.
        if let Some(state) = control::read_state(&dir).filter(|s| s.serial > before.serial && (settled(request, &s.status) || s.status == Status::Stopped)) {
            print(&state.status);
            return Ok(());
        }
        if Instant::now() >= until {
            bail!(t("desktop.unconfirmed"));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Saves the settings and asks a running host to take them; a stopped one takes them when it
/// starts.
fn save(config: super::supervise::Config) -> Result<()> {
    control::save_config(&control::dir()?, &config)?;
    super::super::reload_host()?;
    Ok(())
}

fn set_resolution(text: &str) -> Result<()> {
    let Some(size) = parse_size(text) else { bail!(t("desktop.size_invalid")) };
    save(super::supervise::Config { size, adaptive: false })?;
    println!("{}", tf("desktop.size_set", &[("size", format!("{}x{}", size.0, size.1))]));
    Ok(())
}

fn set_adaptive(on: bool) -> Result<()> {
    let config = control::load_config(&control::dir()?);
    save(super::supervise::Config { adaptive: on, ..config })?;
    println!("{}", t(if on { "desktop.adaptive_on" } else { "desktop.adaptive_off" }));
    Ok(())
}

/// What stands in the desktop's way, from this computer's files: works without a running host.
fn diagnose() -> Result<()> {
    let dir = control::dir()?;
    let running = super::super::running_host()?.is_some();
    let d = control::diagnose(&dir, running.then(|| control::read_state(&dir)).flatten().map(|s| s.status));
    match &d.status {
        Some(status) => println!("{}", describe(status)),
        None if running => println!("{}", t("desktop.restart_host")),
        None => println!("{}", t("desktop.host_not_running")),
    }
    if d.missing.is_empty() {
        println!("{}", t("desktop.diag_packages_ok"));
    } else {
        println!("{}", tf("desktop.needs_packages", &[("packages", d.missing.join(" "))]));
    }
    println!("{}", t(if d.input_method { "desktop.diag_input_method_on" } else { "desktop.diag_input_method_off" }));
    println!("{}", t(if d.codec { "desktop.diag_codec_on" } else { "desktop.diag_codec_off" }));
    if d.codec {
        println!("{}", openh264::NOTICE);
    }
    if !d.log.is_empty() {
        println!("\n{}", tf("desktop.diag_log", &[("path", dir.join("desktop.log").display().to_string())]));
        print!("{}", d.log);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_taken_only_as_the_desktop_takes_them() {
        assert_eq!(parse_size("1920x1080"), Some((1920, 1080)));
        assert_eq!(parse_size(" 1280X800 "), Some((1280, 800)));
        for bad in ["1921x1080", "100x100", "7680x4320", "1920", "x", "1920x1080x2"] {
            assert_eq!(parse_size(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_request_waits_for_where_it_ends() {
        let running = Status::Running { display: 1, size: (1920, 1080) };
        assert!(settled(Request::Start, &running) && settled(Request::Restart, &running));
        assert!(!settled(Request::Start, &Status::Starting) && !settled(Request::Stop, &running));
        assert!(settled(Request::Stop, &Status::Stopped));
        assert!(settled(Request::Start, &Status::NeedsSetup { missing: vec![], codec: Some("offline".into()) }), "a failed download ends the wait");
    }
}
