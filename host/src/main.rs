//! Deskway host: runs on the computer being controlled.
#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
// A host with no desktop still compiles the desktop interfaces the shared code is written
// against (`Platform`, `Workspace`); it never calls them. Unused code is caught on the desktop builds.
#![cfg_attr(not(desktop_host), allow(dead_code))]

mod audit;
mod auth;
mod clipboard;
mod config;
mod devices;
mod discovery;
mod display;
mod i18n;
#[cfg(desktop_host)]
mod icon;
mod input;
mod mcp;
mod platform;
#[cfg(desktop_host)]
mod power;
#[cfg(desktop_host)]
mod product;
#[cfg(windows)]
mod service;
mod session;
mod terminal_send;
mod settings;
#[cfg(desktop_host)]
mod kept;
#[cfg(desktop_host)]
mod local_server;
#[cfg(desktop_host)]
mod logging;
mod signal;
mod tools;
mod transfer;
#[cfg(desktop_host)]
mod ui;
#[cfg(desktop_host)]
mod audio;
mod video;
mod vitals;
mod wake;
mod workspace;

use anyhow::{anyhow, bail, Context, Result};
use std::io::{BufRead, IsTerminal, Write};
use deskway_server_connection::Address;

use i18n::{t, tf};
#[cfg(windows)]
use service::{install, net};

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn read_password() -> Result<String> {
    if let Ok(p) = std::env::var("DESKWAY_PASSWORD") {
        return Ok(p);
    }
    let stdin = std::io::stdin();
    let mut line = String::new();
    let mut read = || {
        let mut stdout = std::io::stdout().lock();
        write!(stdout, "{}", t("cli.password_prompt"))?;
        stdout.flush()?;
        stdin.lock().read_line(&mut line)
    };
    if stdin.is_terminal() {
        platform::without_echo(read)?;
        println!();
    } else {
        read()?;
    }
    Ok(line.trim_end_matches(['\r', '\n']).to_string())
}

/// The name to show for this computer. An empty name in the config means none was set: then
/// the computer's own name, or "this computer" in the language shown now (never stored, so it
/// follows a change of language).
pub fn shown_name(name: &str) -> String {
    if !name.is_empty() {
        return name.to_string();
    }
    platform::computer_name().unwrap_or_else(|| t("device.this_computer"))
}

#[derive(serde::Deserialize, serde::Serialize)]
pub struct EnrollmentDraft {
    pub config: config::Config,
    login: String,
    root: Option<String>,
    #[serde(default)]
    replace: Option<EnrollmentTarget>,
}

#[derive(serde::Deserialize, serde::Serialize)]
struct EnrollmentTarget {
    host: String,
    token: String,
}

#[derive(serde::Deserialize)]
struct EnrollmentBinding {
    account: String,
    epoch: u64,
}

impl EnrollmentTarget {
    fn new() -> Self {
        use wire::crypto::{hex, random};
        Self { host: hex(&random::<16>()), token: hex(&random::<32>()) }
    }
}

/// Derive only this computer's key before handing sign-in to the elevated service.
pub fn prepare_enrollment(server: &str, user: &str, password: &str, name: &str) -> Result<EnrollmentDraft> {
    use serde::{Deserialize, Serialize};
    use wire::{crypto::{hex, sha256}, host_key};

    #[derive(Deserialize, Serialize)]
    struct Staged {
        server: String,
        user: String,
        #[serde(default)]
        account: Option<String>,
        #[serde(flatten)]
        target: EnrollmentTarget,
        #[serde(default)]
        replace: Option<EnrollmentTarget>,
    }

    #[derive(Deserialize)]
    struct Salt {
        salt: String,
        account: String,
        local_ca: Option<String>,
        local_origin: Option<String>,
    }

    let address = Address::parse(server).map_err(server_error)?;
    let identity = address.trust_identity().map_err(server_error)?;
    let server = address.saved();
    let server_root = address.fetch_root().map_err(server_error)?;
    let connection = address.connection(server_root.as_deref()).map_err(server_error)?;
    let http = connection.http(ureq::builder().redirects(0).timeout(std::time::Duration::from_secs(10)))?;
    let user = user.trim();
    let salt: Salt = http.get(&connection.url("/api/login/salt")).query("user", user)
        .call().map_err(server_error)?.into_json()?;
    anyhow::ensure!(salt.local_ca.as_deref() == address.fingerprint(), t("err.bad_response"));
    let salt_bytes = host_key::decode(&salt.salt).with_context(|| t("err.bad_response"))?;
    anyhow::ensure!(salt.account.len() == 32 && salt.account.bytes().all(|byte| byte.is_ascii_hexdigit()), t("err.bad_response"));
    let origin = address.password_origin(salt.local_origin.as_deref()).map_err(server_error)?;
    let keys = host_key::PasswordKeys::derive(password, &salt_bytes, &origin)
        .with_context(|| t("err.password_characters"))?;

    let dir = config::dir()?;
    let stage = dir.join(config::ENROLLMENT_STAGE);
    let staged = match std::fs::read(&stage) {
        Ok(bytes) => serde_json::from_slice::<Staged>(&bytes).ok()
            .filter(|entry| entry.server == identity && entry.account.as_ref().map_or_else(
                || entry.user.eq_ignore_ascii_case(user), |account| account == &salt.account,
            )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    let login = host_key::encode(&keys.login);
    let mut staged = staged.unwrap_or_else(|| Staged {
        server: identity, user: user.into(), account: Some(salt.account.clone()),
        target: EnrollmentTarget::new(), replace: None,
    });
    // Check even a first attempt before staging the enrollment or requesting elevation.
    let check = |target: &EnrollmentTarget| {
        http.post(&connection.url("/api/host/enroll")).query("check", "1")
            .set("Authorization", &format!("Bearer {}", target.token))
            .send_json(serde_json::json!({
                "user": user, "login": login, "id": target.host,
                "token_hash": hex(&sha256(target.token.as_bytes())), "name": shown_name(name),
                "os": std::env::consts::OS,
            }))
    };
    let response = match check(&staged.target) {
        Err(ureq::Error::Status(410, _)) => {
            staged.replace = Some(std::mem::replace(&mut staged.target, EnrollmentTarget::new()));
            check(&staged.target)
        }
        response => response,
    };
    let binding: EnrollmentBinding = response.map_err(enrollment_error)?.into_json()?;
    anyhow::ensure!(binding.account == salt.account && binding.epoch != 0, t("err.bad_response"));
    staged.account = Some(salt.account.clone());
    config::write_private(&stage, &serde_json::to_vec(&staged)?)?;
    let staged_target = staged.target;
    let key = host_key::computer_key(&keys.host_root, &salt.account, &staged_target.host);
    let enrollment = auth::enrollment::Enrollment::new(
        salt.account, staged_target.host.clone(), staged_target.token.clone(), binding.epoch, &key,
    );
    let config = config::Config {
        server,
        server_root: server_root.clone(),
        id: staged_target.host,
        token: staged_target.token,
        enrollment: Some(enrollment),
        name: name.to_string(),
        remote_access: false,
        auto_lock: false,
        locked_access: false,
        reopen_terminals: false,
        privacy_mode: false,
        sound: true,
        clip_share: false,
        lang: None,
        interactive_shell: None,
        terminal_groups: Default::default(),
        prevent_sleep: cfg!(target_os = "macos"),
        account: Some(config::Account { user: user.to_string(), display: String::new() }),
        #[cfg(target_os = "macos")]
        login_item_setup_pending: true,
    };
    Ok(EnrollmentDraft { config, login, root: server_root, replace: staged.replace })
}

impl EnrollmentDraft {
    #[cfg(windows)]
    fn validate(&self, state_dir: &std::path::Path) -> Result<()> {
        self.submit(state_dir, true)
    }

    pub fn commit(mut self, state_dir: &std::path::Path) -> Result<config::Config> {
        self.submit(state_dir, false)?;
        self.config.server_root = self.root;
        Ok(self.config)
    }

    fn submit(&self, state_dir: &std::path::Path, check: bool) -> Result<()> {
        use wire::crypto::{hex, sha256};

        let cfg = &self.config;
        let address = Address::parse(&cfg.server)?;
        let connection = address.connection(self.root.as_deref()).map_err(server_error)?;
        let http = connection.http(ureq::builder().redirects(0).timeout(std::time::Duration::from_secs(10)))?;
        let enrollment = cfg.enrollment.as_ref().context("missing computer key")?;
        let user = cfg.account.as_ref().context("missing account")?;
        let mut data = serde_json::json!({
            "user": user.user, "login": self.login, "id": cfg.id,
            "token_hash": hex(&sha256(cfg.token.as_bytes())), "name": shown_name(&cfg.name),
            "os": std::env::consts::OS, "epoch": enrollment.epoch,
        });
        if let Some(staged) = &self.replace {
            data["replace"] = serde_json::json!(staged.host);
            data["replace_token"] = serde_json::json!(staged.token);
        } else if let Some(old) = config::Config::previous_in(state_dir).filter(|old| old.id != cfg.id && old.same_account(cfg)) {
            data["replace"] = serde_json::json!(old.id);
            data["replace_token"] = serde_json::json!(old.token);
        }
        let mut request = http.post(&connection.url("/api/host/enroll"))
            .set("Authorization", &format!("Bearer {}", cfg.token));
        if check {
            request = request.query("check", "1");
        }
        let binding: EnrollmentBinding = request.send_json(data).map_err(enrollment_error)?.into_json()?;
        anyhow::ensure!(binding.account == enrollment.account && binding.epoch == enrollment.epoch, t("err.bad_response"));
        Ok(())
    }
}

pub fn enroll_with(server: &str, user: &str, password: &str, name: &str) -> Result<config::Config> {
    prepare_enrollment(server, user, password, name)?.commit(&config::dir()?)
}

fn enrollment_error(error: ureq::Error) -> anyhow::Error {
    let key = match error {
        ureq::Error::Status(401, _) => "err.wrong_password",
        ureq::Error::Status(403, _) => "err.computer_limit",
        ureq::Error::Status(409 | 410, _) => "err.enrollment_retry",
        ureq::Error::Status(429, _) => "err.too_many",
        _ => return server_error(error),
    };
    anyhow!(t(key))
}

fn server_error(e: impl std::fmt::Display) -> anyhow::Error {
    anyhow!(tf("err.cant_reach_server", &[("e", format!("{e:#}"))]))
}

/// After this computer signed in to another account, removes it from the previous one, so that
/// account does not keep an offline computer it can never reach again. Best effort: the switch
/// is already done, and if the server cannot be reached the person can remove the computer in
/// the previous account's My devices.
#[cfg(desktop_host)]
pub fn leave_previous_account(previous: &config::Config) {
    let result = (|| -> Result<()> {
        let server = previous.connection()?;
        server.http(ureq::builder().redirects(0).timeout(std::time::Duration::from_secs(3)))?
            .post(&server.url(&format!("/api/host/leave?id={}", previous.id)))
            .set("Authorization", &format!("Bearer {}", previous.token))
            .call()?;
        Ok(())
    })();
    if let Err(e) = result {
        eprintln!("could not remove this computer from the previous account: {e:#}");
    }
}

fn enroll_command(args: &[String]) -> Result<()> {
    let need = |f: &str| tf("cli.need_flag", &[("flag", f.to_string())]);
    let server = flag(args, "--server").with_context(|| need("--server"))?;
    let user = flag(args, "--user").with_context(|| need("--user"))?;
    let name = flag(args, "--name").unwrap_or_default();
    #[cfg(any(target_os = "linux", target_os = "android"))]
    let _lock = platform::lock()?;
    let cfg = enroll_with(&server, &user, &read_password()?, &name)?;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    let cfg = {
        let mut cfg = cfg;
        cfg.remote_access = args.iter().any(|arg| arg == "--allow-remote") || ask_remote_access(&cfg)?;
        cfg
    };
    let cfg = config::Config::settle(cfg)?;
    // A host with no window prints the service startup instructions.
    let done = if cfg!(desktop_host) { "cli.enrolled" } else { "cli.enrolled_linux" };
    println!("{}", tf(done, &[("name", shown_name(&cfg.name))]));
    #[cfg(any(target_os = "linux", target_os = "android"))]
    if !cfg.remote_access {
        println!("{}", t("cli.remote_access_later"));
    }
    Ok(())
}

/// Asks at the terminal. A missing answer leaves remote access off.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn ask_remote_access(cfg: &config::Config) -> Result<bool> {
    let stdin = std::io::stdin();
    if !stdin.is_terminal() {
        return Ok(false);
    }
    let account = cfg.account.as_ref().map(|a| a.user.clone()).unwrap_or_default();
    print!("{} ", tf("cli.remote_access_question", &[("account", account), ("server", cfg.server.clone())]));
    std::io::stdout().flush()?;
    let mut answer = String::new();
    stdin.lock().read_line(&mut answer)?;
    Ok(answer.trim().eq_ignore_ascii_case("y"))
}

/// Changes remote access in the config this computer runs with.
#[cfg(any(windows, target_os = "linux", target_os = "android"))]
fn remote_access_command(args: &[String]) -> Result<()> {
    let on = match args.get(1).map(String::as_str) {
        Some("on") => true,
        Some("off") => false,
        _ => bail!(t("cli.remote_access_usage")),
    };
    let result = || t(if on { "cli.remote_access_on" } else { "cli.remote_access_off" });
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        platform::remote_access(on).with_context(|| t("cli.remote_access_unconfirmed"))?;
        println!("{}", result());
        Ok(())
    }
    #[cfg(windows)]
    admin_command(args, |dialog| {
        config::Config::update(|cfg| cfg.remote_access = on)?;
        if dialog { platform::message(product::NAME, &result()) } else { println!("{}", result()) }
        Ok(())
    })
}

fn main() -> Result<()> {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("send")) {
        if let Ok(lang) = std::env::var(terminal_send::LANG_ENV) {
            i18n::set(Some(&lang));
        } else {
            i18n::from_config();
        }
        return terminal_send::run(std::env::args_os().skip(2));
    }
    #[cfg(desktop_host)]
    platform::attach_console();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "licenses") {
        use std::io::{self, Write};
        return match io::stdout().lock().write_all(RELEASE_NOTICES.as_bytes()) {
            Err(err) if err.kind() == io::ErrorKind::BrokenPipe => Ok(()),
            result => result.map_err(Into::into),
        };
    }
    #[cfg(target_os = "macos")]
    if matches!(args.first().map(String::as_str), None | Some("--at-login")) && platform::ui::redirect_to_installed()? {
        return Ok(());
    }
    // An elevated copy is told the language of the window that started it; it may not be able
    // to read that person's settings. Services read theirs once they know where they are, and
    // never look in their own profile.
    match flag(&args, "--lang") {
        Some(code) => i18n::set(Some(&code)),
        None if !matches!(args.first().map(String::as_str), Some("service" | "net" | "agent" | "terminal-service" | "terminal-worker")) => i18n::from_config(),
        None => {}
    }
    // The same program, named DeskwayHost-Setup-windows-x64.exe and double-clicked, is the installer. On
    // Windows it is also what opens until Deskway is installed: Deskway runs as its services.
    #[cfg(windows)]
    if args.is_empty() && (!net::installed() || std::env::current_exe().ok().and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_lowercase())).is_some_and(|s| s.contains("setup"))) {
        return ui::setup::run(ui::setup::Mode::Install);
    }
    match args.first().map(String::as_str) {
        Some("enroll") => enroll_command(&args),
        // What this host needs for Android devices over ADB, and what it finds of them.
        #[cfg(not(target_os = "android"))]
        Some("android") => {
            for line in devices::android::cli::run(&config::dir()?.join("android"), &args[1..])? {
                println!("{line}");
            }
            Ok(())
        }
        // The setup for iPhones, iPads and simulators, and what this host finds of them.
        #[cfg(not(target_os = "android"))]
        Some("ios") => {
            for line in devices::ios::cli::run(&config::dir()?, &args[1..])? {
                println!("{line}");
            }
            Ok(())
        }
        #[cfg(any(windows, target_os = "linux", target_os = "android"))]
        Some("remote-access") => remote_access_command(&args),
        #[cfg(any(target_os = "linux", target_os = "android"))]
        Some("stop-ai") => platform::stop_ai(),
        #[cfg(target_os = "linux")]
        Some("desktop") => platform::desktop::command(&args[1..]),
        // Started by the Deskway app's instrumented test.
        #[cfg(target_os = "android")]
        Some("bridge-selftest") => platform::android::selftest(),
        #[cfg(windows)]
        Some("install") => {
            let keep = flag(&args, "--keep").and_then(|k| k.parse().ok());
            let r = install::install(keep, flag(&args, "--set-lang"));
            write_result(&args, &r);
            report(r, &args, &t("cli.installed"))
        }
        // The panel signs this computer in or out through these, elevated.
        #[cfg(windows)]
        Some("sign-in") => {
            let from = flag(&args, "--from").with_context(|| tf("cli.need_flag", &[("flag", "--from".to_string())]))?;
            let r = match flag(&args, "--remote-access").as_deref() {
                Some("on") => install::sign_in(std::path::Path::new(&from), true),
                Some("off") => install::sign_in(std::path::Path::new(&from), false),
                _ => Err(anyhow::anyhow!(tf("cli.need_flag", &[("flag", "--remote-access on|off".to_string())]))),
            };
            write_result(&args, &r);
            r
        }
        #[cfg(windows)]
        Some("sign-out") => {
            let r = install::sign_out();
            write_result(&args, &r);
            r
        }
        #[cfg(windows)]
        Some("start-local") => {
            let r = flag(&args, "--owner-sid").context(t("local.owner_failed"))
                .and_then(|owner| install::start_local(args.iter().any(|a| a == "--switch"), owner));
            write_result(&args, &r);
            r
        }
        #[cfg(windows)]
        Some("stop-local-and-delete") => {
            let r = install::stop_local_and_delete();
            write_result(&args, &r);
            r
        }
        // Settings → Apps runs this without elevation: show the uninstall window.
        #[cfg(windows)]
        Some("uninstall") if !install::is_elevated() && !args.iter().any(|a| a == "--quiet") => ui::setup::run(ui::setup::Mode::Uninstall),
        #[cfg(windows)]
        Some("uninstall") if args.iter().any(|a| a == "--result") => {
            let r = install::uninstall(
                args.iter().any(|a| a == "--purge"),
                args.iter().any(|a| a == "--purge-local"),
                flag(&args, "--keep").and_then(|k| k.parse().ok()),
            );
            write_result(&args, &r);
            r
        }
        #[cfg(windows)]
        Some("uninstall") => report(install::uninstall(
            args.iter().any(|a| a == "--purge"),
            args.iter().any(|a| a == "--purge-local"),
            flag(&args, "--keep").and_then(|pid| pid.parse().ok()),
        ), &args, &t("cli.uninstalled")),
        // Quit from the tray: the services stop until Windows starts again or someone opens it.
        #[cfg(windows)]
        Some("stop") => {
            if !install::is_elevated() {
                let code = install::elevate("stop")?;
                anyhow::ensure!(code == 0, t("err.not_done"));
                return Ok(());
            }
            install::stop_services_now()
        }
        // Opened by hand while automatic start is off: start it, and start it with Windows again.
        #[cfg(windows)]
        Some("start") => {
            if !install::is_elevated() {
                let code = install::elevate("start")?;
                anyhow::ensure!(code == 0, t("err.not_done"));
                return Ok(());
            }
            let r = install::start_services();
            if let Err(e) = &r {
                platform::message(product::NAME, &tf("err.start_failed", &[("e", format!("{e:#}"))]));
            }
            r
        }
        // Started by the service manager only.
        #[cfg(windows)]
        Some("terminal-service") => service::run_runtime_service(),
        #[cfg(windows)]
        Some("terminal-worker") => service::worker::run(service::worker::Kind::Terminal),
        #[cfg(windows)]
        Some("service") => service::run_agent_service(),
        #[cfg(windows)]
        Some("net") if args.iter().any(|a| a == "--dev") => net::run(true, args.iter().any(|a| a == "--view-only")),
        #[cfg(windows)]
        Some("net") => service::run_net_service(),
        #[cfg(windows)]
        Some("authorize-local-root") => {
            let pin = args.get(1).context("missing local root fingerprint")?;
            install::authorize_local_root(pin)
        }
        #[cfg(windows)]
        Some("agent") => service::agent::run(args.iter().any(|a| a == "--dev")),
        // Started by the `Deskway` service as the person signed in, with its key on stdin.
        #[cfg(windows)]
        Some("worker") => service::worker::run(if args.iter().any(|a| a == "--admin") { service::worker::Kind::Admin } else { service::worker::Kind::User }),
        // Shows the on-screen indicator for a made-up controller.
        #[cfg(desktop_host)]
        Some("indicator-test") => {
            platform::platform_init();
            ui::indicator_test()
        }
        #[cfg(target_os = "macos")]
        Some("refresh-login-item") => platform::ui::refresh_login_item(),
        // Counts the border's pixels in real captures, with and without capture exclusion.
        #[cfg(windows)]
        Some("border-test") => {
            platform::platform_init();
            platform::ui::border_capture_test()
        }
        #[cfg(desktop_host)]
        None | Some("--at-login" | "--dev") => {
            let at_login = args.iter().any(|a| a == "--at-login");
            let dev = cfg!(windows) && args.iter().any(|a| a == "--dev");
            #[cfg(windows)]
            if at_login && !net::installed() {
                return Ok(());
            }
            let _log = logging::panel_log();
            platform::platform_init();
            #[cfg(target_os = "macos")]
            if !dev && !platform::first_instance() {
                return Ok(());
            }
            let result = ui::run(at_login, dev);
            if let Err(error) = &result { eprintln!("panel: {error:#}"); }
            result
        }
        #[cfg(target_os = "linux")]
        None => platform::run(),
        // Started by the Deskway app, which it reaches over the bridge.
        #[cfg(target_os = "android")]
        None => platform::android::run(),
        Some(other) => bail!(tf("err.unknown_command", &[("cmd", other.to_string())])),
    }
}

const RELEASE_NOTICES: &str = include_str!("../../web/static/legal/THIRD-PARTY-NOTICES.txt");

/// Runs `f` against the machine-wide data when the service is installed (elevating first if
/// needed), or against this user's data otherwise. `f` gets whether to answer in a dialog.
#[cfg(windows)]
fn admin_command(args: &[String], f: impl FnOnce(bool) -> Result<()>) -> Result<()> {
    let dialog = args.iter().any(|a| a == "--dialog");
    // An explicit DESKWAY_HOME (tests, a second copy) means that copy's data, not the service's.
    #[cfg(windows)]
    if net::installed() && std::env::var_os("DESKWAY_HOME").is_none() {
        if !install::is_elevated() {
            let quoted = args.iter().map(|arg| install::quote_arg(arg)).collect::<Vec<_>>().join(" ");
            let code = install::elevate(&format!("{quoted} --dialog"))?;
            anyhow::ensure!(code == 0, t("err.not_done"));
            return Ok(());
        }
        service::harden::privileged();
        config::use_dir(service::machine_dir());
    }
    let r = f(dialog);
    if let (Err(e), true) = (&r, dialog) {
        platform::message(product::NAME, &format!("{e:#}"));
    }
    r
}

/// The installer window reads how an elevated step went from this file: "ok", or the reason.
#[cfg(windows)]
fn write_result(args: &[String], r: &Result<()>) {
    if let Some(path) = flag(args, "--result") {
        let text = match r {
            Ok(()) => "ok".to_string(),
            Err(e) => format!("{e:#}"),
        };
        // The path comes from the unelevated window: never write through whatever is there.
        let _ = std::fs::remove_file(&path);
        if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            let _ = std::io::Write::write_all(&mut f, text.as_bytes());
        }
    }
}

#[cfg(windows)]
fn report(r: Result<()>, args: &[String], ok: &str) -> Result<()> {
    if args.iter().any(|a| a == "--dialog") {
        match &r {
            Ok(()) => platform::message(product::NAME, ok),
            Err(e) => platform::message(product::NAME, &format!("{e:#}")),
        }
    } else if r.is_ok() {
        println!("{ok}");
    }
    r
}
