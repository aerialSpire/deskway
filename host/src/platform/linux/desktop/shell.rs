//! The Deskway Shell on Linux: distribution programs, configured by the host, no code of its
//! own. Openbox manages the windows (EWMH, moving, resizing, Alt+Tab); a tint2 panel is the
//! dock, small and centred at the bottom, with launchers and an icon per open window to switch
//! to; rofi searches the installed applications (their `.desktop` files) and starts one, from
//! the dock's first launcher or Super+Space. fcitx5, when installed, types Chinese (Ctrl+Space
//! switches to Pinyin).
//!
//! Everything is written into the desktop's own directory: the host user's own settings are
//! never touched.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};

/// Openbox's configuration as the distribution ships it, with every mouse binding.
const OPENBOX_DEFAULTS: &str = "/etc/xdg/openbox/rc.xml";

/// What the application search runs.
const SEARCH: &str = "rofi -show drun -show-icons";

/// The dock's launchers after the search, each the first of its candidates installed
/// (`.desktop` ids): a terminal, files, a browser, an editor.
const LAUNCHERS: [&[&str]; 4] = [
    &["lxterminal.desktop", "debian-xterm.desktop", "xterm.desktop"],
    &["pcmanfm.desktop"],
    &["firefox-esr.desktop", "firefox.desktop", "firefox_firefox.desktop", "chromium.desktop", "chromium_chromium.desktop"],
    &["org.xfce.mousepad.desktop", "mousepad.desktop"],
];

/// The files the session's programs are started with.
pub struct Files {
    pub openbox: PathBuf,
    pub tint2: PathBuf,
    /// fcitx5's configuration home (`XDG_CONFIG_HOME` for it alone).
    pub fcitx5: PathBuf,
}

/// Writes the session's configuration into `dir`.
pub fn write(dir: &Path) -> Result<Files> {
    let rc = std::fs::read_to_string(OPENBOX_DEFAULTS).with_context(|| format!("read {OPENBOX_DEFAULTS}"))?;
    let rc = openbox_rc(&rc).with_context(|| format!("{OPENBOX_DEFAULTS} has no <keyboard> section"))?;
    let files = Files { openbox: dir.join("openbox.xml"), tint2: dir.join("tint2rc"), fcitx5: dir.join("fcitx5") };
    std::fs::write(&files.openbox, rc)?;
    let search = dir.join("deskway-search.desktop");
    std::fs::write(&search, search_entry())?;
    let mut launchers = vec![search];
    launchers.extend(installed_launchers(&data_dirs()));
    std::fs::write(&files.tint2, tint2rc(&launchers))?;
    // Pinyin beside the keyboard layout, unless the person has set fcitx5 up since.
    let profile = files.fcitx5.join("fcitx5/profile");
    if !profile.exists() {
        std::fs::create_dir_all(profile.parent().expect("profile has a folder"))?;
        std::fs::write(&profile, FCITX5_PROFILE)?;
    }
    Ok(files)
}

/// The distribution's Openbox configuration with the application search on Super+Space and
/// on a right click on the desktop.
fn openbox_rc(defaults: &str) -> Option<String> {
    let keyboard = defaults.find("<keyboard>")? + "<keyboard>".len();
    let search = format!("\n  <keybind key=\"W-space\"><action name=\"Execute\"><command>{SEARCH}</command></action></keybind>");
    let mut rc = defaults.to_string();
    rc.insert_str(keyboard, &search);
    Some(rc)
}

fn search_entry() -> String {
    format!("[Desktop Entry]\nType=Application\nName=Search\nIcon=rofi\nExec={SEARCH}\n")
}

/// Where `.desktop` files are: the XDG data directories (`XDG_DATA_HOME`, then
/// `XDG_DATA_DIRS` or its default) and snap's.
fn data_dirs() -> Vec<PathBuf> {
    let home = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| Path::new(&h).join(".local/share")));
    let system = std::env::var_os("XDG_DATA_DIRS").filter(|v| !v.is_empty()).unwrap_or_else(|| OsString::from("/usr/local/share:/usr/share"));
    home.into_iter().chain(std::env::split_paths(&system)).chain([PathBuf::from("/var/lib/snapd/desktop")]).collect()
}

/// For each launcher, the first candidate found in `dirs`.
fn installed_launchers(dirs: &[PathBuf]) -> Vec<PathBuf> {
    LAUNCHERS
        .iter()
        .filter_map(|candidates| candidates.iter().find_map(|id| dirs.iter().map(|d| d.join("applications").join(id)).find(|p| p.is_file())))
        .collect()
}

fn tint2rc(launchers: &[PathBuf]) -> String {
    let mut rc = String::from(TINT2RC);
    for path in launchers {
        rc.push_str(&format!("launcher_item_app = {}\n", path.display()));
    }
    rc
}

/// A dock of icons only, centred at the bottom, as wide as its contents.
const TINT2RC: &str = "\
# Background 1: the panel
rounded = 12
border_width = 0
background_color = #1f1f23 88
# Background 2: the window in front
rounded = 8
border_width = 0
background_color = #ffffff 28
# Background 3: other windows
rounded = 8
border_width = 0
background_color = #ffffff 0

panel_items = LT
panel_size = 0 52
panel_margin = 0 8
panel_padding = 10 6 6
panel_background_id = 1
panel_position = bottom center horizontal
panel_layer = top
panel_shrink = 1
panel_dock = 0
wm_menu = 0
strut_policy = follow_size
autohide = 0

taskbar_mode = single_desktop
taskbar_padding = 0 0 6
taskbar_background_id = 0
taskbar_name = 0
task_text = 0
task_icon = 1
task_centered = 1
task_maximum_size = 40 40
task_padding = 4 4 4
task_tooltip = 1
task_background_id = 3
task_active_background_id = 2
task_iconified_background_id = 3
mouse_left = toggle_iconify
mouse_middle = close
mouse_right = none

launcher_padding = 2 0 6
launcher_background_id = 0
launcher_icon_size = 32
launcher_tooltip = 1
launcher_icon_theme_override = 0
tooltip_show_timeout = 0.4
tooltip_hide_timeout = 0.1
";

/// The keyboard layout first, Pinyin second.
const FCITX5_PROFILE: &str = "\
[Groups/0]
Name=Default
Default Layout=us
DefaultIM=pinyin

[Groups/0/Items/0]
Name=keyboard-us
Layout=

[Groups/0/Items/1]
Name=pinyin
Layout=

[GroupOrder]
0=Default
";

/// The environment of the session's programs: its display and authorization, its own message
/// bus, and the input method when one runs. Variables naming another session go.
pub fn environment(display: u32, xauthority: &Path, bus: &Path, input_method: bool) -> (Vec<(&'static str, OsString)>, [&'static str; 2]) {
    let mut set = vec![
        ("DISPLAY", OsString::from(format!(":{display}"))),
        ("XAUTHORITY", xauthority.into()),
        ("DBUS_SESSION_BUS_ADDRESS", OsString::from(format!("unix:path={}", bus.display()))),
        ("XDG_SESSION_TYPE", "x11".into()),
    ];
    if input_method {
        set.extend([("GTK_IM_MODULE", "fcitx".into()), ("QT_IM_MODULE", "fcitx".into()), ("XMODIFIERS", "@im=fcitx".into())]);
    }
    (set, ["WAYLAND_DISPLAY", "XDG_SESSION_ID"])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_search_key_joins_the_distribution_bindings() {
        let rc = openbox_rc("<openbox_config>\n<keyboard>\n  <chainQuitKey>C-g</chainQuitKey>\n</keyboard>\n<mouse/>").unwrap();
        assert!(rc.starts_with("<openbox_config>\n<keyboard>\n  <keybind key=\"W-space\">"), "{rc}");
        assert!(rc.contains(SEARCH) && rc.contains("<chainQuitKey>C-g</chainQuitKey>") && rc.ends_with("<mouse/>"));
        assert_eq!(openbox_rc("<openbox_config/>"), None);
    }

    #[test]
    fn each_launcher_is_its_first_installed_candidate() {
        let root = std::env::temp_dir().join(format!("deskway-shell-{}", std::process::id()));
        let (user, system) = (root.join("user"), root.join("system"));
        for (dir, id) in [(&system, "xterm.desktop"), (&system, "lxterminal.desktop"), (&user, "firefox.desktop"), (&system, "firefox-esr.desktop")] {
            std::fs::create_dir_all(dir.join("applications")).unwrap();
            std::fs::write(dir.join("applications").join(id), "").unwrap();
        }
        let found = installed_launchers(&[user.clone(), system.clone()]);
        assert_eq!(found, [system.join("applications/lxterminal.desktop"), system.join("applications/firefox-esr.desktop")], "candidate order wins over directory order; missing kinds are left out");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_dock_lists_its_launchers_in_order() {
        let rc = tint2rc(&[PathBuf::from("/a/search.desktop"), PathBuf::from("/b/term.desktop")]);
        assert!(rc.ends_with("launcher_item_app = /a/search.desktop\nlauncher_item_app = /b/term.desktop\n"));
        assert!(rc.contains("panel_position = bottom center horizontal") && rc.contains("panel_shrink = 1"));
    }

    #[test]
    fn the_session_environment_names_its_own_display_and_bus() {
        let (set, unset) = environment(7, Path::new("/s/Xauthority"), Path::new("/s/bus"), false);
        let get = |k: &str| set.iter().find(|(n, _)| *n == k).map(|(_, v)| v.clone());
        assert_eq!(get("DISPLAY"), Some(":7".into()));
        assert_eq!(get("DBUS_SESSION_BUS_ADDRESS"), Some("unix:path=/s/bus".into()));
        assert_eq!(get("XMODIFIERS"), None);
        assert!(unset.contains(&"WAYLAND_DISPLAY"));
        let (set, _) = environment(7, Path::new("/x"), Path::new("/b"), true);
        assert!(set.iter().any(|(n, v)| *n == "XMODIFIERS" && v == "@im=fcitx"));
    }
}
