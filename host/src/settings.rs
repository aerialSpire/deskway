//! What the person at this computer asks of the host from its panel, and the settings the host
//! carries out. One owner for both: a setting is saved in the config first, then applied (the
//! keep-awake request, the language, and the signaling host through its `Control` queue).
//!
//! The process that runs the host holds the [`Settings`]: the macOS app calls it directly, the
//! Windows panel sends its [`PanelRequest`]s over the UI pipe to the network service, which
//! calls it there. The controlling browser's clipboard switch and an administrator's edit of the
//! config file arrive here too.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::config::Config;
use crate::i18n::{self, t};
use crate::platform::Platform;
use crate::signal::Control;
use crate::wake::Wake;

/// A request from the panel.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub enum PanelRequest {
    /// Lock the computer when a session ends.
    AutoLock(bool),
    LockedAccess(bool),
    /// Reopen terminals in their folders after a restart.
    ReopenTerminals(bool),
    /// Cover the local displays during a person's remote desktop session.
    #[cfg(desktop_host)]
    PrivacyMode(bool),
    /// Send the computer sound to the controller.
    Sound(bool),
    /// The shared clipboard: the person at the computer decides, as the controller can.
    ClipShare(bool),
    /// The language the host shows text in: one of the catalog codes.
    Lang(String),
    /// Keep the computer from sleeping (`power`).
    PreventSleep(bool),
    /// Start with the computer or not (Windows: the services' start type, set by the agent).
    AutoStart(bool),
    /// End the desk session.
    Disconnect,
    DisconnectWorkspace(String),
    DisconnectAi(String),
    /// Turn off remote access at this computer.
    DisableRemoteAccess,
    /// Stop AI control here, until a browser of the account allows it again.
    StopAi,
    #[cfg(desktop_host)]
    Local(crate::local_server::Request),
    #[cfg(windows)]
    SyncLocalRoot,
    #[cfg(windows)]
    LocalAccess,
    #[cfg(windows)]
    LocalOwner,
    #[cfg(windows)]
    DevLeave,
    #[cfg(windows)]
    TerminalControl { generation: u64, id: u64, request: wire::control::Control },
}

/// The settings as last applied. Only what differs from them is applied, once.
#[derive(Clone, PartialEq, Debug)]
struct Applied {
    remote_access: bool,
    auto_lock: bool,
    locked_access: bool,
    reopen_terminals: bool,
    privacy_mode: bool,
    sound: bool,
    clip_share: bool,
    lang: Option<String>,
    prevent_sleep: bool,
}

impl Applied {
    fn of(c: &Config) -> Applied {
        Applied { remote_access: c.remote_access, auto_lock: c.auto_lock, locked_access: c.locked_access, reopen_terminals: c.reopen_terminals,
            privacy_mode: c.privacy_mode, sound: c.sound, clip_share: c.clip_share, lang: c.lang.clone(), prevent_sleep: c.prevent_sleep }
    }
}

pub struct Settings {
    /// The folder of the config these settings are saved in.
    dir: PathBuf,
    applied: Mutex<Applied>,
    platform: Option<Arc<dyn Platform>>,
    control: Wake<Control>,
}

impl Settings {
    /// Starts from the saved settings and applies what `signal::run` does not start from
    /// itself: the platform's language (replayed to every Windows agent that connects later)
    /// and keep-awake. The error, if any, is keep-awake's: the settings are in place anyway.
    pub fn start(dir: PathBuf, cfg: &Config, platform: Option<Arc<dyn Platform>>, control: Wake<Control>) -> (Settings, Result<()>) {
        let applied = Applied::of(cfg);
        let awake = platform.as_ref().map_or(Ok(()), |p| {
            p.language(applied.lang.clone());
            keep_awake(applied.prevent_sleep)
        });
        (Settings { dir, applied: Mutex::new(applied), platform, control }, awake)
    }

    /// Saves the key sync's enrollment, keeping an AI Stop saved meanwhile (decided under the
    /// config lock, so a Stop written between the worker's read and this write is not lost).
    pub fn update_enrollment(&self, next: &crate::auth::enrollment::Enrollment) -> Result<()> {
        let mut saved = false;
        Config::update_in(&self.dir, |current| {
            if current.id == next.host && current.token == next.token {
                let mut next = next.clone();
                if let Some(resume) = current.enrollment.as_ref().and_then(|e| e.ai_resume()).map(str::to_owned) {
                    next.merge_ai_stop(&resume);
                }
                current.enrollment = Some(next);
                saved = true;
            }
        })?;
        anyhow::ensure!(saved, "computer was signed in again");
        Ok(())
    }

    pub fn merge_ai_stop(&self, host: &str, token: &str, resume: &str) -> Result<()> {
        let cfg = Config::update_in(&self.dir, |current| {
            if current.id == host && current.token == token {
                if let Some(enrollment) = &mut current.enrollment {
                    enrollment.merge_ai_stop(resume);
                }
            }
        })?;
        anyhow::ensure!(
            cfg.id == host && cfg.token == token && cfg.enrollment.is_some(),
            "computer was signed in again"
        );
        Ok(())
    }

    /// Carries out a request: a setting is saved, then applied; anything else goes to the host.
    pub fn handle(&self, r: PanelRequest) -> Result<()> {
        let control = match r {
            PanelRequest::LockedAccess(on) => return self.change(|c| c.locked_access = on),
            PanelRequest::ReopenTerminals(on) => return self.change(|c| c.reopen_terminals = on),
            PanelRequest::AutoLock(on) => return self.change(|c| c.auto_lock = on),
            #[cfg(desktop_host)]
            PanelRequest::PrivacyMode(on) => return self.change(|c| c.privacy_mode = on),
            PanelRequest::Sound(on) => return self.change(|c| c.sound = on),
            PanelRequest::ClipShare(on) => return self.change(|c| c.clip_share = on),
            PanelRequest::PreventSleep(on) => return self.change(|c| c.prevent_sleep = on),
            PanelRequest::Lang(code) => {
                let Some(lang) = i18n::Lang::parse(&code) else { return Ok(()) };
                return self.change(|c| c.lang = Some(lang.code().to_string()));
            }
            PanelRequest::AutoStart(on) => {
                #[cfg(desktop_host)]
                if !on && local_forces_settings(&self.dir) {
                    return Ok(());
                }
                Control::SetAutoStart(on)
            }
            PanelRequest::Disconnect => Control::Disconnect,
            PanelRequest::DisconnectWorkspace(id) => Control::DisconnectWorkspace(id),
            PanelRequest::DisconnectAi(id) => Control::DisconnectAi(id),
            PanelRequest::DisableRemoteAccess => return self.change(|c| c.remote_access = false),
            PanelRequest::StopAi => Control::StopAi,
            #[cfg(desktop_host)]
            PanelRequest::Local(_) => unreachable!("local service requests belong to the local service"),
            #[cfg(windows)]
            PanelRequest::SyncLocalRoot | PanelRequest::LocalAccess | PanelRequest::LocalOwner | PanelRequest::DevLeave
                | PanelRequest::TerminalControl { .. } => unreachable!("this request belongs to the service"),
        };
        let _ = self.control.send(control);
        Ok(())
    }

    /// Applies the switch from the in-process panel.
    #[cfg(target_os = "macos")]
    pub fn set_remote_access(&self, on: bool) -> Result<()> {
        self.change(|c| c.remote_access = on)
    }

    /// What the server says of the account (`account`), kept for the panel while offline.
    /// Written only when it changed.
    pub fn set_account(&self, account: crate::config::Account) -> Result<()> {
        if self.load()?.account.as_ref() == Some(&account) {
            return Ok(());
        }
        Config::update_in(&self.dir, |c| c.account = Some(account)).with_context(|| t("err.save_settings"))?;
        Ok(())
    }

    /// The settings as saved now.
    pub fn interactive_shell(&self) -> Result<Option<String>> {
        Ok(self.load()?.interactive_shell)
    }

    pub fn set_interactive_shell(&self, id: String) -> Result<()> {
        Config::update_in(&self.dir, |current| current.interactive_shell = Some(id))
            .with_context(|| t("err.save_settings"))?;
        Ok(())
    }

    pub(crate) fn directory(&self) -> &std::path::Path { &self.dir }

    /// The Reopen terminals after a restart switch, as last applied.
    pub(crate) fn reopen_terminals(&self) -> bool { self.applied.lock().unwrap().reopen_terminals }

    pub(crate) fn set_terminal_groups(&self, groups: crate::session::terminal::groups::GroupSettings) -> Result<()> {
        Config::update_in(&self.dir, |current| current.terminal_groups = groups)
            .with_context(|| t("err.save_settings"))?;
        Ok(())
    }

    pub fn load(&self) -> Result<Config> {
        Config::load_from(&self.dir).context("cannot read settings")
    }

    /// The config file changed (the installer's language).
    #[cfg(any(target_os = "macos", test))]
    pub fn reload(&self) -> Result<()> {
        self.apply_saved()
    }

    #[cfg(any(desktop_host, target_os = "linux", target_os = "android", test))]
    pub(crate) fn apply_saved(&self) -> Result<()> {
        self.apply(Applied::of(&self.load()?))
    }

    fn change(&self, f: impl FnOnce(&mut Config)) -> Result<()> {
        let c = Config::update_in(&self.dir, f).with_context(|| t("err.save_settings"))?;
        self.apply(Applied::of(&c))
    }

    fn apply(&self, now: Applied) -> Result<()> {
        let mut was = self.applied.lock().unwrap();
        if *was == now {
            return Ok(());
        }
        let mut awake = Ok(());
        if was.remote_access != now.remote_access {
            let _ = self.control.send(Control::SetRemoteAccess(now.remote_access));
        }
        if was.locked_access != now.locked_access {
            let _ = self.control.send(Control::SetLockedAccess(now.locked_access));
        }
        if was.reopen_terminals != now.reopen_terminals {
            let _ = self.control.send(Control::SetReopenTerminals(now.reopen_terminals));
        }
        if was.auto_lock != now.auto_lock {
            let _ = self.control.send(Control::SetAutoLock(now.auto_lock));
        }
        if was.sound != now.sound {
            let _ = self.control.send(Control::SetSound(now.sound));
        }
        if was.clip_share != now.clip_share {
            let _ = self.control.send(Control::SetClipShare(now.clip_share));
        }
        if was.lang != now.lang {
            i18n::set(now.lang.as_deref());
            if let Some(platform) = &self.platform {
                platform.language(now.lang.clone());
            }
        }
        if self.platform.is_some() && was.prevent_sleep != now.prevent_sleep {
            awake = keep_awake(now.prevent_sleep);
        }
        *was = now;
        // The panel hears of it now, not at the next change of status.
        let _ = self.control.send(Control::Report);
        awake
    }
}

#[cfg(desktop_host)]
pub fn local_forces_settings(dir: &std::path::Path) -> bool {
    Config::local_service(dir).is_ok_and(|local| local.is_some_and(|local| local.enabled))
}

fn keep_awake(on: bool) -> Result<()> {
    crate::platform::prevent_sleep(on).with_context(|| t("err.keep_awake"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::{Call, Forward};
    use crate::wake::Waker;
    use std::sync::mpsc::Receiver;

    #[derive(Default)]
    struct Calls(Mutex<Vec<Call>>);
    impl Forward for Calls {
        fn forward(&self, call: Call) {
            self.0.lock().unwrap().push(call);
        }
    }

    fn settings(name: &str) -> (Settings, Arc<Calls>, Receiver<Control>, PathBuf) {
        let dir = std::env::temp_dir().join(format!("deskway-settings-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("host.json"), r#"{"server":"https://s.example","id":"H1","token":"t","name":"","remote_access":true}"#).unwrap();
        let calls = Arc::new(Calls::default());
        let (tx, rx) = Waker::default().channel();
        let (s, awake) = Settings::start(dir.clone(), &Config::load_from(&dir).unwrap(), Some(calls.clone()), tx);
        awake.unwrap();
        (s, calls, rx, dir)
    }

    #[test]
    fn a_setting_is_saved_then_carried_out_once() {
        let (s, _, rx, dir) = settings("apply");
        s.handle(PanelRequest::ClipShare(true)).unwrap();
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetClipShare(true), Control::Report]);
        assert!(Config::load_from(&dir).unwrap().clip_share, "saved first");
        s.handle(PanelRequest::ClipShare(true)).unwrap();
        assert!(rx.try_recv().is_err(), "nothing changed, nothing carried out");
        // Requests that are no setting go to the host as they are.
        s.handle(PanelRequest::Disconnect).unwrap();
        assert_eq!(rx.try_recv().unwrap(), Control::Disconnect);
    }

    #[cfg(desktop_host)]
    #[test]
    fn local_service_locks_startup_and_sleep_prevention_until_stopped() {
        let (settings, _, rx, dir) = settings("local");
        for enabled in [true, false] {
            let local = crate::local_server::Setting { https: Some(18599), guide: Some(18598), enabled, ..Default::default() };
            Config::set_local_service(&dir, &local).unwrap();
            settings.handle(PanelRequest::AutoStart(false)).unwrap();
            settings.handle(PanelRequest::PreventSleep(false)).unwrap();
            assert_eq!(Config::local_service(&dir).unwrap(), Some(local));
            assert_eq!(Config::load_from(&dir).unwrap().prevent_sleep, enabled);
            assert_eq!(rx.try_iter().any(|request| request == Control::SetAutoStart(false)), !enabled);
        }
    }

    #[test]
    fn the_language_reaches_the_platform_and_an_unknown_one_is_no_choice() {
        let (s, calls, rx, dir) = settings("lang");
        calls.0.lock().unwrap().clear();
        s.handle(PanelRequest::Lang("EN".into())).unwrap();
        assert_eq!(*calls.0.lock().unwrap(), [Call::Language { code: Some("en".into()) }]);
        assert_eq!(Config::load_from(&dir).unwrap().lang.as_deref(), Some("en"), "saved as the catalog's code");
        s.handle(PanelRequest::Lang("tlh".into())).unwrap();
        assert_eq!(calls.0.lock().unwrap().len(), 1);
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::Report]);
    }

    #[test]
    fn locked_access_is_opt_in_and_applies_live_in_both_directions() {
        let (s, _, rx, dir) = settings("locked-access");
        for enabled in [true, false] {
            s.handle(PanelRequest::LockedAccess(enabled)).unwrap();
            assert_eq!(Config::load_from(&dir).unwrap().locked_access, enabled);
            assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetLockedAccess(enabled), Control::Report]);
        }
    }

    #[test]
    fn reopening_terminals_is_opt_in_and_reaches_the_terminals() {
        let (s, _, rx, dir) = settings("reopen");
        assert!(!s.reopen_terminals());
        for enabled in [true, false] {
            s.handle(PanelRequest::ReopenTerminals(enabled)).unwrap();
            assert_eq!(Config::load_from(&dir).unwrap().reopen_terminals, enabled);
            assert_eq!(s.reopen_terminals(), enabled);
            assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetReopenTerminals(enabled), Control::Report]);
        }
    }

    #[test]
    fn an_edit_of_the_file_is_carried_out_on_reload() {
        let (s, _, rx, dir) = settings("reload");
        Config::update_in(&dir, |c| c.auto_lock = true).unwrap();
        s.reload().unwrap();
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetAutoLock(true), Control::Report]);
        std::fs::remove_file(dir.join("host.json")).unwrap();
        assert!(s.reload().is_err());
        assert!(s.handle(PanelRequest::ClipShare(true)).is_err(), "nothing to save into");
    }

    #[test]
    fn sound_defaults_on_and_is_saved_before_it_is_applied() {
        let (s, _, rx, dir) = settings("sound");
        assert!(Config::load_from(&dir).unwrap().sound);
        s.handle(PanelRequest::Sound(false)).unwrap();
        assert!(!Config::load_from(&dir).unwrap().sound);
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetSound(false), Control::Report]);
        s.handle(PanelRequest::Sound(false)).unwrap();
        assert!(rx.try_recv().is_err());
        Config::update_in(&dir, |cfg| cfg.sound = true).unwrap();
        s.reload().unwrap();
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetSound(true), Control::Report]);
    }

    #[cfg(desktop_host)]
    #[test]
    fn privacy_mode_defaults_off_and_reports_changes_after_saving() {
        let (settings, _, rx, dir) = settings("privacy");
        assert!(!Config::load_from(&dir).unwrap().privacy_mode);
        for on in [true, false] {
            settings.handle(PanelRequest::PrivacyMode(on)).unwrap();
            assert_eq!(Config::load_from(&dir).unwrap().privacy_mode, on);
            assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::Report]);
        }
    }

    #[test]
    fn the_panel_can_disable_remote_access_and_the_saved_config_can_enable_it() {
        let (settings, _, rx, dir) = settings("remote");
        settings.handle(PanelRequest::DisableRemoteAccess).unwrap();
        assert!(!Config::load_from(&dir).unwrap().remote_access);
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetRemoteAccess(false), Control::Report]);
        settings.handle(PanelRequest::DisableRemoteAccess).unwrap();
        assert!(rx.try_recv().is_err());
        assert!(serde_json::from_value::<PanelRequest>(serde_json::json!({ "SetRemoteAccess": true })).is_err());
        assert!(serde_json::from_value::<PanelRequest>(serde_json::json!("AllowRemoteAccess")).is_err());

        Config::update_in(&dir, |cfg| cfg.remote_access = true).unwrap();
        settings.apply_saved().unwrap();
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [Control::SetRemoteAccess(true), Control::Report]);
    }
}
