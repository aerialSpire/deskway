//! The capabilities, seats and AI tools offered by this host.
use std::sync::Arc;

use wire::types::Reason;

use super::Platform;
use crate::wake::Wake;
use crate::session;
use crate::tools::{Group, Tool, TOOLS};

pub(crate) struct DeskParams {
    pub session: String,
    pub offer: String,
    pub platform: Arc<dyn Platform>,
    pub view_only: bool,
    /// Files and pictures sent to it have somewhere to go (`caps::FILES`).
    pub takes_files: bool,
    pub sound: bool,
    /// Where the browser's switch of the shared clipboard goes; None for a proxied device, which
    /// is not the place to change the computer's setting.
    pub share: Option<Wake<bool>>,
}

pub struct WorkspaceSession {
    pub lease: session::terminal::registry::Lease,
    pub browser: crate::workspace::Browser,
    #[cfg(desktop_host)]
    pub unlock: Arc<crate::workspace::unlock::Unlock>,
    #[cfg(desktop_host)]
    pub audit: Arc<crate::audit::Audit>,
    pub page: Arc<std::sync::Mutex<session::file_transfer::Page>>,
}

#[derive(Clone, Copy)]
pub struct DesktopFeatures {
    pub caps: fn(bool) -> Vec<String>,
    pub ai_awake: fn(bool),
    /// The screen, apps and phone-only tools it offers, when not a computer's (None: the screen
    /// and apps groups whole): the Linux virtual desktop has the screen only, the Android app's
    /// phone what its system lets it do.
    pub tools: Option<&'static [&'static str]>,
    /// What kind of device the host runs on, when not a computer.
    pub form: Option<wire::types::Form>,
}

/// Identity of the current sign-in and whether it accepts browser workspace access.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct WorkspaceState {
    pub user: Option<u64>,
    pub locked: bool,
}

impl WorkspaceState {
    pub const READY: Self = Self { user: Some(0), locked: false };
    /// Nobody is signed in to a session the workspace could use (the Windows host's check).
    #[cfg_attr(not(windows), allow(dead_code))]
    pub const NO_USER: Self = Self { user: None, locked: false };

    pub fn refusal(self, view_only: bool) -> Option<Reason> {
        self.refusal_with_unlock(view_only, false)
    }

    pub fn refusal_with_unlock(self, view_only: bool, unlocked: bool) -> Option<Reason> {
        if view_only {
            Some(Reason::ViewOnly)
        } else if self.user.is_none() {
            Some(Reason::NoUserSession)
        } else if self.locked && !unlocked {
            Some(Reason::Locked)
        } else {
            None
        }
    }
}

#[derive(Clone, Copy, Default)]
pub struct Features {
    pub desktop: Option<DesktopFeatures>,
    /// The browser workspace (terminals and files) as the signed-in user.
    pub browser: bool,
    pub work: bool,
    pub view_only: bool,
    /// The host makes and runs simulators (a Mac with Xcode): `virtual_devices`.
    pub simulators: bool,
}

impl Features {
    pub fn desk_caps(self, sound: bool) -> Vec<String> {
        let Some(desk) = self.desktop else { return Vec::new() };
        let mut caps = (desk.caps)(self.view_only);
        if sound {
            caps.push(wire::caps::AUDIO.into());
        }
        if self.tool("app_list").is_some() {
            caps.push(wire::caps::INSPECT.into());
        }
        caps
    }

    pub fn workspace_control_caps(self) -> Vec<String> {
        if !self.browser { return Vec::new(); }
        let mut caps = vec![wire::caps::WORKSPACE.into()];
        if !self.view_only {
            caps.extend([wire::caps::SHELLS.into(), wire::caps::REPLAY_GZIP.into()]);
            if cfg!(desktop_host) { caps.push(wire::caps::FILE_BROWSER.into()); }
        }
        caps
    }

    fn table(self) -> impl Iterator<Item = &'static (Group, &'static str, Tool)> {
        TOOLS.iter().filter(move |(group, name, _)| match group {
            Group::Base => true,
            Group::Work => self.work,
            Group::Terminal => self.browser,
            Group::Screen | Group::Apps | Group::Mobile => match self.desktop.map(|d| d.tools) {
                None => false,
                Some(None) => !matches!(group, Group::Mobile),
                Some(Some(only)) => only.contains(name),
            },
            Group::Simulators => self.simulators,
        })
    }

    pub fn tools(self) -> impl Iterator<Item = &'static str> {
        self.table().map(|(_, name, _)| *name)
    }

    pub fn tool(self, name: &str) -> Option<Tool> {
        self.table().find(|(_, tool, _)| *tool == name).map(|(_, _, call)| *call)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(desktop_host)]
    const DESKTOP: Option<DesktopFeatures> = Some(crate::platform::DESKTOP);
    #[cfg(not(desktop_host))]
    const DESKTOP: Option<DesktopFeatures> = None;

    #[test]
    fn the_same_features_select_advertised_and_callable_tools() {
        let base = ["device_info", "audit_read"];
        let work = [
            "run", "proc_start", "proc_write", "proc_read", "proc_kill", "proc_list",
            "fs_list", "fs_stat", "fs_read", "fs_write", "fs_hash", "fs_move", "fs_delete",
        ];
        const SCREEN: &[&str] = &["screenshot", "wait_for", "click", "move", "drag", "scroll", "key", "type"];
        let screen = SCREEN;
        let clipboard = ["clipboard_get", "clipboard_set"];
        let network = ["tunnel"];
        let terminals = ["terminal_list", "terminal_read", "terminal_write"];
        let apps = ["windows", "window_act", "app_list", "app_open", "app_quit", "ui_tree", "ui_act"];
        let full = [&base[..], &screen, &work, &terminals, &clipboard, &network, &apps].concat();
        let desktop_host = DESKTOP.map(|desktop| (Features { desktop: Some(desktop), work: true, browser: true, ..Features::default() }, full.clone()));
        let cases = [
            (Features::default(), base.to_vec()),
            (Features { simulators: true, ..Features::default() }, [&base[..], &["virtual_devices"]].concat()),
            (Features { work: true, ..Features::default() }, [&base[..], &work, &network].concat()),
            (Features { work: true, browser: true, ..Features::default() }, [&base[..], &work, &terminals, &network].concat()),
            // A desktop whose system has no apps, windows or accessibility tree for AI tools (the
            // Linux virtual desktop): the screen tools only.
            (Features { desktop: Some(DesktopFeatures { caps: |_| Vec::new(), ai_awake: |_| {}, tools: Some(SCREEN), form: None }), work: true, ..Features::default() },
                [&base[..], &screen, &work, &network].concat()),
        ].into_iter().chain(desktop_host);
        for (features, expected) in cases {
            assert_eq!(features.tools().collect::<Vec<_>>(), expected);
            for name in full.iter().chain(&["virtual_devices"]) {
                assert!(wire::tools::get(name).is_some(), "{name} is not in proto/tools.json");
                assert_eq!(features.tool(name).is_some(), expected.contains(name), "{name}");
            }
        }
        let mobile: Vec<&str> = TOOLS.iter().filter(|(g, _, _)| matches!(g, Group::Mobile)).map(|(_, n, _)| *n).collect();
        assert_eq!(mobile, ["gesture", "app_install", "app_uninstall", "logs", "notifications"], "only phones and simulators have these");
        // The Android app's phone offers exactly its own list, a phone-only tool included, in the
        // table's order.
        let phone = DesktopFeatures { caps: |_| Vec::new(), ai_awake: |_| {}, tools: Some(crate::platform::android::TOOLS), form: None };
        let offered: Vec<&str> = Features { desktop: Some(phone), work: true, browser: true, ..Features::default() }.tools().collect();
        let mut listed = crate::platform::android::TOOLS.to_vec();
        listed.sort_unstable();
        let mut sorted = offered.clone();
        sorted.sort_unstable();
        assert_eq!(sorted, listed, "every listed tool, nothing else");
        assert!(offered.contains(&"notifications") && !offered.contains(&"window_act"));
        for t in wire::tools::all() {
            assert!(full.contains(&t.spec.name.as_str()) || mobile.contains(&t.spec.name.as_str()) || t.spec.name == "virtual_devices", "{} has no function", t.spec.name);
        }
    }
}
