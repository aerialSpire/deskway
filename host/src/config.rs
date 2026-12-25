use anyhow::{Context, Result};
use deskway_server_connection::{Address, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Enrollment result and local settings. The password is never stored: only this device's own token.
#[derive(Serialize, Deserialize, Clone)]
pub struct Config {
    pub server: String,
    #[serde(skip)]
    pub server_root: Option<String>,
    pub id: String,
    pub token: String,
    #[serde(default)]
    pub enrollment: Option<crate::auth::enrollment::Enrollment>,
    pub name: String,
    /// When off, the Host takes no connection. Only someone at this computer turns it on.
    #[serde(default)]
    pub remote_access: bool,
    /// Locks the computer when a remote session ends.
    #[serde(default)]
    pub auto_lock: bool,
    /// Allow admitted browser workspaces while the signed-in user's screen is locked.
    #[serde(default)]
    pub locked_access: bool,
    /// Opens new shells where the terminals were after the computer or the host restarts
    /// (`session/terminal/reopen.rs`). Never runs a command.
    #[serde(default)]
    pub reopen_terminals: bool,
    #[serde(default)]
    pub privacy_mode: bool,
    /// Sends the computer sound to its controller.
    #[serde(default = "sound_default")]
    pub sound: bool,
    /// Shares this computer's clipboard with whoever controls it. Off unless turned on from a
    /// session's toolbar. Sending files or clipboard contents explicitly works either way.
    #[serde(default)]
    pub clip_share: bool,
    /// The language this host shows text in, a code of `i18n::Lang` ("en", "zh-Hans", "pt-BR" …).
    /// None follows the system's UI language.
    #[serde(default)]
    pub lang: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interactive_shell: Option<String>,
    #[serde(default)]
    pub(crate) terminal_groups: crate::session::terminal::groups::GroupSettings,
    /// Keeps the computer from sleeping while Deskway runs (`power`). The display may still
    /// turn off; a closed laptop lid follows the system's setting.
    #[serde(default)]
    pub prevent_sleep: bool,
    /// The account this computer belongs to, as the server last said (`account`), for the
    /// panel. Shown only, never trusted.
    #[serde(default)]
    pub account: Option<Account>,
    /// A newly enrolled Mac still needs the app to register its login item.
    #[cfg(target_os = "macos")]
    #[serde(default)]
    pub login_item_setup_pending: bool,
}

fn sound_default() -> bool {
    true
}

/// An account's sign-in name and the name others see ("" until the server has said).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Account {
    pub user: String,
    #[serde(default)]
    pub display: String,
}

#[cfg(windows)]
static DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

// Lock a separate, stable file: host.json is replaced on every commit.
fn lock_config(dir: &Path) -> Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(dir.join("host-config.lock")).context("open config lock")?;
    #[cfg(unix)]
    let locked = crate::platform::lock_file(&file);
    #[cfg(windows)]
    let locked = file.lock();
    locked.context("lock host config")?;
    Ok(file)
}

/// Service mode keeps everything in a folder only SYSTEM, administrators and the network
/// service can open, instead of the user's profile.
#[cfg(windows)]
pub fn use_dir(path: PathBuf) {
    let _ = DIR.set(path);
}

/// A small JSON file, or nothing when it is missing, larger than `limit` bytes or not a `T`.
pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path, limit: usize) -> Option<T> {
    std::fs::read(path).ok().filter(|bytes| bytes.len() <= limit).and_then(|bytes| serde_json::from_slice(&bytes).ok())
}

/// Writes through a temporary file and a rename, so a crash never leaves half a file. The
/// folder's permissions decide who can read it.
///
/// The temporary file is always new: anything already at that name, such as a hard link
/// another account planted to make a privileged writer overwrite some other file, is removed
/// first rather than written through.
pub fn write_private(path: &std::path::Path, data: &[u8]) -> Result<()> {
    use std::io::Write;
    let tmp = path.with_extension("tmp");
    match std::fs::remove_file(&tmp) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut f = options.open(&tmp)?;
    f.write_all(data)?;
    f.sync_all()?;
    drop(f);
    replace_private(&tmp, path, data)
}

#[cfg(unix)]
fn replace_private(tmp: &Path, path: &Path, data: &[u8]) -> Result<()> {
    let dir = std::fs::File::open(path.parent().context("missing parent directory")?)?;
    std::fs::rename(tmp, path)?;
    if let Err(error) = dir.sync_all() {
        if std::fs::read(path)? != data {
            return Err(error.into());
        }
        // Retrying the directory sync confirms durability of the bytes already installed.
        dir.sync_all()?;
    }
    Ok(())
}

#[cfg(windows)]
fn replace_private(tmp: &Path, path: &Path, data: &[u8]) -> Result<()> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH};

    let replace = || unsafe {
        MoveFileExW(&HSTRING::from(tmp.as_os_str()), &HSTRING::from(path.as_os_str()),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)
    };
    if let Err(error) = replace() {
        // If the destination changed, repeat the write-through replacement before acknowledging.
        if tmp.exists() || std::fs::read(path)? != data {
            return Err(error.into());
        }
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(tmp)?;
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        replace()?;
    }
    Ok(())
}

pub fn dir() -> Result<PathBuf> {
    #[cfg(windows)]
    if let Some(d) = DIR.get() {
        return Ok(d.clone());
    }
    let custom = std::env::var_os("DESKWAY_HOME");
    let base = custom.as_ref()
        .map(PathBuf::from)
        .or_else(crate::platform::config_dir)
        .context("no config directory")?;
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&base)?;
    #[cfg(unix)]
    if custom.is_none() {
        use std::os::unix::fs::PermissionsExt;
        let directory = std::fs::File::open(&base)?;
        if directory.metadata()?.permissions().mode() & 0o077 != 0 {
            directory.set_permissions(std::fs::Permissions::from_mode(0o700))?;
        }
    }
    Ok(base)
}

/// The config's file name, in its folder.
const FILE: &str = "host.json";
pub const ENROLLMENT_STAGE: &str = "enrollment.pending.json";
pub const ROOT_FILE: &str = "host-ca.pem";

impl Config {
    pub fn connection(&self) -> Result<Connection> {
        Address::parse(&self.server)?.connection(self.server_root.as_deref())
    }

    pub fn load() -> Result<Config> {
        Self::load_from(&dir()?)
    }

    /// The config kept in `dir` (the service's, read by the installer window).
    pub fn load_from(dir: &Path) -> Result<Config> {
        let mut config = Config::load_from_file(&dir.join(FILE))?;
        if Address::parse(&config.server)?.is_pinned() {
            match std::fs::read_to_string(root_path(dir)) {
                Ok(root) => config.server_root = Some(root),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e).context("read the local server root"),
            }
        }
        Ok(config)
    }

    /// Update just the selected settings. The panel and session can write independently.
    pub fn update(change: impl FnOnce(&mut Self)) -> Result<Self> {
        Self::update_in(&dir()?, change)
    }

    /// `update`, for the config kept in `dir`.
    pub fn update_in(dir: &Path, change: impl FnOnce(&mut Self)) -> Result<Self> {
        let _write = lock_config(dir)?;
        let mut config = Self::load_from(dir)?;
        change(&mut config);
        #[cfg(desktop_host)]
        if Self::local_service(dir)?.is_some_and(|local| local.enabled) {
            config.prevent_sleep = true;
        }
        config.write_to(dir)?;
        Ok(config)
    }

    fn write_to(&self, dir: &Path) -> Result<()> {
        let value = serde_json::to_value(self)?;
        #[cfg(desktop_host)]
        let value = {
            let mut value = value;
            if let Some(local) = Self::local_service(dir)? {
                value["local_service"] = serde_json::to_value(local)?;
            }
            value
        };
        write_private(&dir.join(FILE), &serde_json::to_vec_pretty(&value)?)
    }

    #[cfg(desktop_host)]
    pub fn local_service(dir: &Path) -> Result<Option<crate::local_server::Setting>> {
        Ok(serde_json::from_value(host_document(dir)?["local_service"].clone())?)
    }

    #[cfg(desktop_host)]
    pub fn set_local_service(dir: &Path, local: &crate::local_server::Setting) -> Result<()> {
        let _write = lock_config(dir)?;
        let mut value = host_document(dir)?;
        set_local_service_value(&mut value, local)?;
        write_private(&dir.join(FILE), &serde_json::to_vec_pretty(&value)?)
    }

    #[cfg(desktop_host)]
    pub fn local_snapshot(dir: &Path) -> Result<(Option<crate::local_server::Setting>, Option<Self>, bool)> {
        let value = host_document(dir)?;
        let local = serde_json::from_value(value["local_service"].clone())?;
        let awake = value["prevent_sleep"].as_bool().unwrap_or_default();
        let config = value.get("server").is_some().then(|| serde_json::from_value(value)).transpose()?;
        Ok((local, config, awake))
    }

    #[cfg(desktop_host)]
    pub fn retire_local_data(dir: &Path, rename: impl FnOnce() -> std::io::Result<()>) -> Result<bool> {
        use crate::local_server::{is_own_with_setting, localized};

        let _write = lock_config(dir)?;
        let path = dir.join(FILE);
        let save = |value: &serde_json::Value| write_private(&path, &serde_json::to_vec_pretty(value)?);
        let (before, after, own) = localized((|| {
            let before = host_document(dir)?;
            let mut local: crate::local_server::Setting =
                serde_json::from_value::<Option<_>>(before["local_service"].clone())?.unwrap_or_default();
            let own = before["server"].as_str().is_none_or(|address|
                is_own_with_setting(dir, address, Some(&local)));
            local.enabled = false;
            let mut after = if own {
                serde_json::json!({ "prevent_sleep": before["prevent_sleep"].as_bool().unwrap_or_default() })
            } else {
                before.clone()
            };
            set_local_service_value(&mut after, &local)?;
            Ok((before, after, own))
        })(), "local.delete_save_failed")?;
        // The off switch and sign-out take effect together, before the data can disappear.
        localized(save(&after), "local.delete_save_failed")?;
        if let Err(error) = rename() {
            localized(save(&before), "local.delete_restore_failed")?;
            return localized(Err(error.into()), "local.delete_move_failed");
        }
        Ok(own)
    }

    #[cfg(desktop_host)]
    pub fn prevent_sleep_setting(dir: &Path) -> Result<bool> {
        Ok(host_document(dir)?["prevent_sleep"].as_bool().unwrap_or_default())
    }

    fn write_sign_in(&self, dir: &Path) -> Result<()> {
        let address = Address::parse(&self.server)?;
        if address.is_pinned() {
            let root = self.server_root.as_deref().context("the pinned local server root is missing")?;
            address.connection(Some(root))?;
            write_private(&root_path(dir), root.as_bytes())?;
        }
        self.write_to(dir)
    }

    /// Signs this computer out here: it stops using its account until someone signs in again.
    /// The server keeps it, and so does this folder: the sign-in moves aside (`KEPT`), and its
    /// enrollment, transport key and AI settings stay, so the same account signing in
    /// again takes this computer back as it was (`settle`). Only removing it from the account
    /// makes it a new computer.
    pub fn sign_out() -> Result<()> {
        Config::sign_out_in(&dir()?)
    }

    fn sign_out_in(dir: &Path) -> Result<()> {
        let _write = lock_config(dir)?;
        Self::keep_sign_in(dir)
    }

    fn keep_sign_in(dir: &Path) -> Result<()> {
        #[cfg(desktop_host)]
        if let Some(local) = Self::local_service(dir)? {
            let config = match Self::load_from_file(&dir.join(FILE)) {
                Ok(config) => config,
                Err(e) if e.downcast_ref::<std::io::Error>().is_some_and(|e| e.kind() == std::io::ErrorKind::NotFound) => return Ok(()),
                Err(e) => return Err(e),
            };
            write_private(&dir.join(KEPT), &serde_json::to_vec_pretty(&config)?)?;
            let value = serde_json::json!({ "local_service": local, "prevent_sleep": config.prevent_sleep });
            return write_private(&dir.join(FILE), &serde_json::to_vec_pretty(&value)?);
        }
        match std::fs::rename(dir.join(FILE), dir.join(KEPT)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e).context("keep the sign-in"),
            _ => Ok(()),
        }
    }

    /// The computer signed out here, if it was: what to tell the server to take it back.
    pub fn kept() -> Option<Kept> {
        Config::kept_in(&dir().ok()?)
    }

    pub fn kept_in(dir: &Path) -> Option<Kept> {
        let c = Self::load_from_file(&dir.join(KEPT)).ok()?;
        Some(Kept { server: c.server, id: c.id, user: c.account.map(|a| a.user) })
    }

    /// The most recent enrollment, including the one kept when signed out locally.
    pub fn previous_in(dir: &Path) -> Option<Self> {
        [FILE, KEPT].iter().find_map(|file| Self::load_from_file(&dir.join(file)).ok())
    }

    pub fn same_account(&self, other: &Self) -> bool {
        let identity = |text: &str| Address::parse(text).and_then(|address| address.trust_identity()).ok();
        identity(&self.server).is_some_and(|server| Some(server) == identity(&other.server))
            && self.enrollment.as_ref().zip(other.enrollment.as_ref())
                .is_some_and(|(first, second)| first.account == second.account)
    }

    /// Installs the new enrollment. Per-computer preferences and audit records belong to the
    /// same account, even when it has to enroll again after a password reset.
    pub fn settle_in(dir: &Path, mut cfg: Config) -> Result<Config> {
        anyhow::ensure!(!cfg.token.is_empty(), "the computer sign-in has no token");
        let _write = lock_config(dir)?;
        if let Some(previous) = Self::previous_in(dir).filter(|previous| previous.same_account(&cfg)) {
            cfg.auto_lock = previous.auto_lock;
            cfg.locked_access = previous.locked_access;
            cfg.reopen_terminals = previous.reopen_terminals;
            cfg.privacy_mode = previous.privacy_mode;
            cfg.sound = previous.sound;
            cfg.clip_share = previous.clip_share;
            cfg.lang = previous.lang;
            cfg.interactive_shell = previous.interactive_shell;
            cfg.terminal_groups = previous.terminal_groups;
            cfg.prevent_sleep = previous.prevent_sleep;
        } else {
            Config::forget_locked(dir)?;
        }
        #[cfg(desktop_host)]
        let cfg = if Self::local_service(dir)?.is_some_and(|local| local.enabled) {
            Self { prevent_sleep: true, ..cfg }
        } else {
            cfg
        };
        crate::auth::TransportKey::repair(dir)?;
        cfg.write_sign_in(dir)?;
        let _ = std::fs::remove_file(dir.join(KEPT));
        let _ = std::fs::remove_file(dir.join(ENROLLMENT_STAGE));
        Ok(cfg)
    }

    /// `settle_in`, in the folder in use.
    pub fn settle(new: Config) -> Result<Config> {
        Config::settle_in(&dir()?, new)
    }

    /// Removes everything that ties this computer to an account (`ACCOUNT`), in `dir`. Settings
    /// of the computer itself stay.
    pub fn forget_in(dir: &Path) -> Result<()> {
        let _write = lock_config(dir)?;
        Self::forget_locked(dir)
    }

    fn forget_locked(dir: &Path) -> Result<()> {
        #[cfg(desktop_host)]
        let local = match Self::local_service(dir) {
            Ok(local) => local,
            Err(e) if e.downcast_ref::<serde_json::Error>().is_some() => None,
            Err(e) => return Err(e),
        };
        for f in ACCOUNT {
            #[cfg(desktop_host)]
            if *f == FILE {
                if let Some(local) = &local {
                    let value = serde_json::json!({ "local_service": local });
                    write_private(&dir.join(FILE), &serde_json::to_vec_pretty(&value)?)?;
                    continue;
                }
            }
            match std::fs::remove_file(dir.join(f)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e).with_context(|| format!("remove {f}")),
                _ => {}
            }
        }
        remove_sign_in_root(dir)
    }

    fn load_from_file(path: &Path) -> Result<Config> {
        let file = std::fs::File::open(path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if file.metadata()?.permissions().mode() & 0o077 != 0 {
                file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
            }
        }
        let value: serde_json::Value = serde_json::from_reader(std::io::BufReader::new(file))?;
        #[cfg(desktop_host)]
        if value.get("local_service").is_some() && value.get("server").is_none() {
            return Err(std::io::Error::from(std::io::ErrorKind::NotFound).into());
        }
        Ok(serde_json::from_value(value)?)
    }
}

#[cfg(desktop_host)]
fn set_local_service_value(value: &mut serde_json::Value, local: &crate::local_server::Setting) -> Result<()> {
    if local.enabled {
        value["prevent_sleep"] = serde_json::Value::Bool(true);
    } else if let Some(previous) = local.previous {
        value["prevent_sleep"] = serde_json::Value::Bool(previous.prevent_sleep);
    }
    value["local_service"] = serde_json::to_value(local)?;
    Ok(())
}

#[cfg(desktop_host)]
fn host_document(dir: &Path) -> Result<serde_json::Value> {
    match std::fs::File::open(dir.join(FILE)) {
        Ok(file) => {
            let object: serde_json::Map<String, serde_json::Value> = serde_json::from_reader(file)?;
            Ok(serde_json::Value::Object(object))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::json!({})),
        Err(e) => Err(e.into()),
    }
}

/// A computer signed out here, as its sign-in names it: none of it is secret. The token stays in
/// the kept sign-in, which only this computer reads.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Kept {
    pub server: String,
    pub id: String,
    pub user: Option<String>,
}

/// The sign-in of a computer signed out here, kept for the same account to take it back.
const KEPT: &str = "signed-out.json";

/// Enrollment, transport identity, and audit records that are scoped to one account.
const ACCOUNT: &[&str] = &[FILE, KEPT, "host-key", "audit.jsonl", "audit.old.jsonl"];

pub fn root_path(dir: &Path) -> PathBuf {
    dir.join(ROOT_FILE)
}

pub fn remove_sign_in_root(dir: &Path) -> Result<()> {
    match std::fs::remove_file(root_path(dir)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e).context("remove the local server root"),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("deskway-config-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn missing_local_access_setting_defaults_to_off() {
        let d = temp("defaults");
        std::fs::write(d.join(FILE), r#"{"server":"https://s.example","id":"H1","token":"t","name":""}"#).unwrap();
        let c = Config::load_from(&d).unwrap();
        assert!(!c.auto_lock && !c.locked_access && !c.clip_share && !c.prevent_sleep && c.lang.is_none());
        assert!(!c.remote_access);
    }

    #[cfg(unix)]
    #[test]
    fn sign_in_files_are_owner_only() {
        use std::os::unix::fs::PermissionsExt;

        let dir = temp("sign-in-mode");
        let path = dir.join(FILE);
        sign_in("H1", "t", "me").write_to(&dir).unwrap();
        let mode = || std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(), 0o600);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(Config::load_from(&dir).unwrap().token, "t");
        assert_eq!(mode(), 0o600);
    }

    #[test]
    fn a_pinned_sign_in_keeps_its_address_and_a_separate_pem() {
        use wire::crypto::{hex, sha256};

        let dir = temp("pinned");
        let mut params = rcgen::CertificateParams::default();
        params.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
        let root = params.self_signed(&rcgen::KeyPair::generate().unwrap()).unwrap();
        let mut cfg = sign_in("H1", "t", "me");
        cfg.server = format!("https://hub.local:18599#ca={}", hex(&sha256(root.der())));
        let address = Address::parse(&cfg.server).unwrap();
        let pem = address.pin_root(root.der()).unwrap();
        cfg.server_root = Some(pem.clone());
        Config::settle_in(&dir, cfg).unwrap();
        let stored = Config::load_from(&dir).unwrap();
        assert_eq!(stored.server, address.saved());
        assert_eq!(stored.server_root.as_deref(), Some(pem.as_str()));
        assert_eq!(std::fs::read_to_string(root_path(&dir)).unwrap(), pem);
        assert!(!std::fs::read_to_string(dir.join(FILE)).unwrap().contains("CERTIFICATE"));
        stored.connection().unwrap();
    }

    #[cfg(desktop_host)]
    #[test]
    fn the_hubs_kept_address_uses_the_der_fingerprint_of_its_pem_file() {
        use crate::local_server::{self, Setting};
        use wire::crypto::{hex, sha256};

        let dir = temp("hub-root");
        let ca = local_server::data_dir(&dir).join("local-ca");
        std::fs::create_dir_all(&ca).unwrap();
        let mut params = rcgen::CertificateParams::default();
        params.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
        let root = params.self_signed(&rcgen::KeyPair::generate().unwrap()).unwrap();
        let address = format!("https://localhost:18599#ca={}", hex(&sha256(root.der())));
        let pem = Address::parse(&address).unwrap().pin_root(root.der()).unwrap();
        std::fs::write(ca.join("ca.crt"), pem).unwrap();
        for enabled in [true, false] {
            Config::set_local_service(&dir, &Setting { https: Some(18599), guide: Some(18598), enabled, ..Default::default() }).unwrap();
            assert!(local_server::is_own(&dir, &address));
            assert!(!local_server::is_own(&dir, &address.replace("18599", "18600")));
        }
    }

    #[test]
    fn an_update_changes_only_what_it_names_and_is_kept() {
        let d = temp("update");
        assert!(Config::update_in(&d, |c| c.auto_lock = true).is_err(), "nothing to update before enrolling");
        std::fs::write(d.join(FILE), r#"{"server":"https://s.example","id":"H1","token":"t","name":"Desk","clip_share":true}"#).unwrap();
        let c = Config::update_in(&d, |c| c.lang = Some("zh-Hant".into())).unwrap();
        assert_eq!((c.lang.as_deref(), c.clip_share, c.name.as_str()), (Some("zh-Hant"), true, "Desk"));
        let again = Config::load_from(&d).unwrap();
        assert_eq!((again.lang.as_deref(), again.token.as_str()), (Some("zh-Hant"), "t"));
        assert!(!d.join("host.tmp").exists(), "written through a temporary file, which is gone");
    }

    #[test]
    fn forgetting_removes_what_ties_the_computer_to_its_account_and_keeps_its_settings() {
        let d = temp("forget");
        for f in ACCOUNT.iter().chain(["settings.json", "ipc.key"].iter()) {
            std::fs::write(d.join(f), "x").unwrap();
        }
        Config::forget_in(&d).unwrap();
        assert!(ACCOUNT.iter().all(|f| !d.join(f).exists()), "every account file is gone");
        assert!(d.join("settings.json").exists() && d.join("ipc.key").exists(), "the computer's own files stay");
        Config::forget_in(&d).unwrap();
    }

    fn sign_in(id: &str, token: &str, user: &str) -> Config {
        serde_json::from_value(serde_json::json!({"server": "https://s.example", "id": id, "token": token, "name": "", "account": {"user": user}})).unwrap()
    }

    #[test]
    fn a_sign_in_uses_its_own_remote_access_answer() {
        for allow in [false, true] {
            let dir = temp(if allow { "remote-allow" } else { "remote-decline" });
            let mut first = sign_in("H1", "t", "me");
            first.remote_access = allow;
            Config::settle_in(&dir, first).unwrap();
            assert_eq!(Config::load_from(&dir).unwrap().remote_access, allow);
            Config::sign_out_in(&dir).unwrap();
            let mut back = sign_in("H2", "t2", "me");
            back.remote_access = !allow;
            let back = Config::settle_in(&dir, back).unwrap();
            assert_eq!((back.token.as_str(), back.remote_access), ("t2", !allow));
            assert_eq!(Config::load_from(&dir).unwrap().remote_access, !allow);
        }
    }

    #[test]
    fn enrollment_on_the_same_account_keeps_its_audit_and_preferences() {
        let dir = temp("same-account");
        let enrolled = |id: &str, token: &str| {
            let mut config = sign_in(id, token, "alex");
            config.enrollment = Some(crate::auth::enrollment::Enrollment::new(
                "account-id".into(), id.into(), token.into(), 1, &[1; 32],
            ));
            config
        };
        let mut initial = enrolled("H1", "t1");
        initial.auto_lock = true;
        Config::settle_in(&dir, initial).unwrap();
        std::fs::write(dir.join("audit.jsonl"), "this account's audit").unwrap();
        Config::sign_out_in(&dir).unwrap();

        let current = Config::settle_in(&dir, enrolled("H2", "t2")).unwrap();
        assert_eq!(current.enrollment.unwrap().host, "H2");
        assert!(current.auto_lock);
        assert_eq!(std::fs::read_to_string(dir.join("audit.jsonl")).unwrap(), "this account's audit");
    }

    #[test]
    fn signing_out_keeps_replacement_credentials_and_a_new_sign_in_clears_old_audit() {
        let dir = temp("keep");
        Config::settle_in(&dir, sign_in("H1", "t1", "me")).unwrap();
        std::fs::write(dir.join("audit.jsonl"), "previous account audit").unwrap();
        Config::update_in(&dir, |c| c.auto_lock = true).unwrap();

        Config::sign_out_in(&dir).unwrap();
        assert!(Config::load_from(&dir).is_err());
        assert_eq!(Config::kept_in(&dir), Some(Kept { server: "https://s.example".into(), id: "H1".into(), user: Some("me".into()) }));

        let new = Config::settle_in(&dir, sign_in("H2", "t2", "other")).unwrap();
        assert_eq!((new.id.as_str(), new.token.as_str(), new.auto_lock), ("H2", "t2", false));
        assert!(!dir.join("audit.jsonl").exists() && Config::kept_in(&dir).is_none());
        assert!(Config::settle_in(&temp("keep-none"), sign_in("H1", "", "me")).is_err());
    }
}
