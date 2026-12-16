
use std::borrow::Cow;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;

use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo,
    SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows::Win32::Security::{OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SECURITY_ATTRIBUTES};
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::IO::OVERLAPPED;
use wire::file_manager::{FileVolume, PlaceKind, VolumeKind, JS_MAX};

pub fn plain_path(path: &str) -> Cow<'_, str> {
    let Some(path) = path.strip_prefix(r"\\?\") else { return Cow::Borrowed(path); };
    if let Some(unc) = path.strip_prefix(r"UNC\") {
        Cow::Owned(format!(r"\\{unc}"))
    } else {
        Cow::Borrowed(path)
    }
}

pub fn volume_info(path: &Path) -> io::Result<FileVolume> {
    let name = HSTRING::from(path.as_os_str());
    let (mut free, mut total) = (0, 0);
    unsafe { GetDiskFreeSpaceExW(&name, Some(&mut free), Some(&mut total), None) }.map_err(error)?;
    let mut root = vec![0; 32_768];
    unsafe { GetVolumePathNameW(&name, &mut root) }.map_err(error)?;
    let end = root.iter().position(|&unit| unit == 0).unwrap_or(root.len());
    let label = String::from_utf16_lossy(&root[..end]);
    let label = plain_path(&label);
    // The volume's own label and file system, and where it is; GetDriveTypeW reads no media.
    let (mut name, mut system) = ([0u16; 261], [0u16; 261]);
    let named = unsafe { GetVolumeInformationW(PCWSTR(root.as_ptr()), Some(&mut name), None, None, None, Some(&mut system)) }.is_ok();
    let text = |units: &[u16]| {
        let end = units.iter().position(|&unit| unit == 0).unwrap_or(units.len());
        Some(String::from_utf16_lossy(&units[..end])).filter(|text| named && !text.is_empty())
    };
    // DRIVE_REMOVABLE, DRIVE_REMOTE and DRIVE_CDROM (WinBase.h); unknown (0) and no root (1) say nothing.
    let kind = match unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) } {
        0 | 1 => None,
        2 => Some(VolumeKind::Removable),
        4 => Some(VolumeKind::Network),
        5 => Some(VolumeKind::Optical),
        _ => Some(VolumeKind::Local),
    };
    Ok(FileVolume {
        label: label.trim_end_matches('\\').into(), free: Some(free.min(JS_MAX)), total: Some(total.min(JS_MAX)),
        name: text(&name), system: text(&system), kind,
    })
}

pub fn places() -> Vec<(PlaceKind, PathBuf)> {
    use windows::Win32::UI::Shell::{FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Downloads, FOLDERID_Profile};
    let mut places: Vec<_> = [
        (PlaceKind::Home, FOLDERID_Profile), (PlaceKind::Desktop, FOLDERID_Desktop),
        (PlaceKind::Downloads, FOLDERID_Downloads), (PlaceKind::Documents, FOLDERID_Documents),
    ].into_iter().filter_map(|(kind, id)| super::known_path(&id).map(|path| (kind, path))).collect();
    places.extend(roots().unwrap_or_default().into_iter().map(|mut drive| {
        drive.push("\\");
        (PlaceKind::Drive, PathBuf::from(drive))
    }));
    places
}

pub fn make_child_dir(parent: &File, name: &OsStr, reuse: bool, allowed: &dyn Fn() -> bool) -> io::Result<File> {
    let path = pinned_path(parent)?.join(name);
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    match fs::create_dir(&path) {
        Ok(()) => {},
        Err(error) if reuse && error.kind() == io::ErrorKind::AlreadyExists => {},
        Err(error) => return Err(error),
    }
    pin_directory(&path)
}

pub fn open_default(path: &Path, expected: Identity) -> io::Result<()> {
    let file = OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES.0)
        .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE).0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(path)?;
    if !is_regular(&file.metadata()?) || identity(&file)? != expected {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    shell_open(path)
}

fn shell_open(path: &Path) -> io::Result<()> {
    let path = plain_path(path.to_str().ok_or(io::ErrorKind::InvalidInput)?);
    super::apps::open(&path, &[]).map(|_| ()).map_err(|_| io::ErrorKind::Other.into())
}

pub fn open_folder(path: &Path) -> io::Result<()> {
    let _folder = pin_directory(path)?;
    shell_open(path)?;
    bring_to_front(path);
    Ok(())
}

pub fn reveal_entry(path: &Path) -> io::Result<()> {
    use windows::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};

    let _apartment = super::com::apartment().map_err(error)?;
    let name = HSTRING::from(plain_path(path.to_str().ok_or(io::ErrorKind::InvalidInput)?).as_ref());
    // A single absolute PIDL with zero children selects the item in its parent.
    unsafe {
        let item = ILCreateFromPathW(&name);
        if item.is_null() { return Err(io::ErrorKind::NotFound.into()); }
        let result = SHOpenFolderAndSelectItems(item, None, 0);
        ILFree(Some(item));
        result.map_err(error)?;
    }
    if let Some(folder) = path.parent() { bring_to_front(folder); }
    Ok(())
}

/// Windows only flashes a window that a background process opens, and the host opens folders
/// for a person in a browser: the Explorer window showing `folder` is brought to the front.
fn bring_to_front(folder: &Path) {
    let Ok(_apartment) = super::com::apartment() else { return };
    for _ in 0..40 {
        if let Some(window) = explorer_window(folder) {
            let _ = unsafe { super::apps::focus(window) };
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

fn explorer_window(folder: &Path) -> Option<HWND> {
    use windows::core::Interface;
    use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, IServiceProvider, CLSCTX_ALL};
    use windows::Win32::UI::Shell::{
        IFolderView, IPersistFolder2, IShellBrowser, IShellWindows, IWebBrowser2, SHGetPathFromIDListEx, ShellWindows,
        GPFIDL_DEFAULT, SID_STopLevelBrowser,
    };

    let target = plain_path(folder.to_str()?).into_owned();
    let windows: IShellWindows = unsafe { CoCreateInstance(&ShellWindows, None, CLSCTX_ALL) }.ok()?;
    let mut shown = vec![0u16; 32_768];
    (0..unsafe { windows.Count() }.ok()?).find_map(|i| unsafe {
        let browser: IWebBrowser2 = windows.Item(&super::com::variant_i32(i)).ok()?.cast().ok()?;
        let view: IFolderView = browser.cast::<IServiceProvider>().ok()?
            .QueryService::<IShellBrowser>(&SID_STopLevelBrowser).ok()?
            .QueryActiveShellView().ok()?.cast().ok()?;
        let list = view.GetFolder::<IPersistFolder2>().ok()?.GetCurFolder().ok()?;
        let found = SHGetPathFromIDListEx(list, &mut shown, GPFIDL_DEFAULT).as_bool();
        CoTaskMemFree(Some(list as _));
        let len = shown.iter().position(|&c| c == 0)?;
        (found && String::from_utf16_lossy(&shown[..len]).eq_ignore_ascii_case(&target))
            .then(|| browser.HWND().ok().map(|handle| HWND(handle.0 as _)))?
    })
}

pub fn trash_available(path: &Path) -> bool {
    use windows::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};

    let Ok(root) = volume_info(path) else { return false };
    let [drive, b':'] = root.label.as_bytes() else { return false };
    if !drive.is_ascii_alphabetic() {
        return false;
    }
    let root = HSTRING::from(format!("{}:\\", char::from(*drive)));
    // Mounted volumes and shares cannot borrow the drive root's capability.
    if unsafe { GetDriveTypeW(&root) } != 3 {
        return false;
    }
    let mut info = SHQUERYRBINFO {
        cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
        ..Default::default()
    };
    unsafe { SHQueryRecycleBinW(&root, &mut info) }.is_ok()
}

pub fn trash(path: &Path, expected: Identity, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    use windows::Win32::UI::Shell::{
        BHID_Transfer, FOLDERID_RecycleBinFolder, IShellItem, ITransferSource,
        SHCreateItemFromParsingName, SHGetKnownFolderItem, KF_FLAG_DEFAULT, TSF_NORMAL,
    };

    if !trash_available(path) {
        return Err(io::ErrorKind::Unsupported.into());
    }
    let item = pin(path)?;
    if identity(&item)? != expected {
        return Err(io::ErrorKind::InvalidInput.into());
    }

    let _apartment = super::com::apartment().map_err(error)?;
    let path = path.to_str().ok_or(io::ErrorKind::InvalidInput)?;
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let name = HSTRING::from(path);
    let parent = HSTRING::from(Path::new(path).parent().ok_or(io::ErrorKind::InvalidInput)?.as_os_str());
    let parent: IShellItem = unsafe { SHCreateItemFromParsingName(&parent, None) }.map_err(error)?;
    let item: IShellItem = unsafe { SHCreateItemFromParsingName(&name, None) }.map_err(error)?;
    let source: ITransferSource = unsafe { parent.BindToHandler(None, &BHID_Transfer) }.map_err(error)?;
    let recycle: IShellItem = unsafe { SHGetKnownFolderItem(&FOLDERID_RecycleBinFolder, KF_FLAG_DEFAULT, None) }
        .map_err(error)?;
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    let _recycled = unsafe { source.RecycleItem(&item, &recycle, TSF_NORMAL.0 as u32) }.map_err(error)?;
    Ok(())
}

pub fn pin_child(parent: &File, name: &OsStr) -> io::Result<File> {
    pin(&pinned_path(parent)?.join(name))
}

pub fn pin_child_dir(parent: &File, name: &OsStr) -> io::Result<File> {
    pin_directory(&pinned_path(parent)?.join(name))
}

pub fn stage_at(parent: &File, name: &OsStr) -> io::Result<File> {
    create_partial(&pinned_path(parent)?.join(name))
}

pub fn rename_at(from: &File, name: &OsStr, to: &File, target: &OsStr, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    let (from, to) = (pinned_path(from)?.join(name), pinned_path(to)?.join(target));
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    rename_new(&from, &to)
}

pub fn replace_at(from: &File, name: &OsStr, to: &File, target: &OsStr, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    let (from, to) = (pinned_path(from)?.join(name), pinned_path(to)?.join(target));
    if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
    replace(&from, &to)
}

pub fn replace_preserving(parent: &File, from: &OsStr, to: &OsStr, displaced: &OsStr) -> io::Result<()> {
    let parent = pinned_path(parent)?;
    let from = HSTRING::from(parent.join(from).as_os_str());
    let to = HSTRING::from(parent.join(to).as_os_str());
    let displaced = HSTRING::from(parent.join(displaced).as_os_str());
    unsafe { ReplaceFileW(&to, &from, &displaced, REPLACE_FILE_FLAGS(0), None, None) }
        .map_err(error)
}

pub fn name_bytes(name: &OsStr) -> Cow<'_, [u8]> {
    if let Some(text) = name.to_str() {
        Cow::Borrowed(text.as_bytes())
    } else {
        Cow::Owned(std::iter::once(255).chain(name.encode_wide().flat_map(u16::to_le_bytes)).collect())
    }
}

pub fn name_from_bytes(bytes: Vec<u8>) -> Option<OsString> {
    if let Some(wide) = bytes.strip_prefix(&[255]) {
        if wide.len() % 2 != 0 {
            return None;
        }
        let name = OsString::from_wide(&wide.chunks_exact(2)
            .map(|unit| u16::from_le_bytes([unit[0], unit[1]])).collect::<Vec<_>>());
        return name.to_str().is_none().then_some(name);
    }
    String::from_utf8(bytes).ok().map(OsString::from)
}

pub fn valid_component(name: &OsStr) -> bool {
    !name.is_empty() && name != "." && name != ".."
        && !name.encode_wide().any(|unit| matches!(unit, 0..=31 | 34 | 42 | 47 | 58 | 60 | 62 | 63 | 92 | 124))
}

pub fn canonical_name(name: &OsStr) -> Cow<'_, OsStr> {
    Cow::Owned(name.to_ascii_lowercase())
}

pub fn entry_name(path: &Path) -> io::Result<OsString> {
    let mut found = WIN32_FIND_DATAW::default();
    let path = HSTRING::from(path.as_os_str());
    unsafe {
        // FindFirstFile returns the long name even when the requested entry is its 8.3 alias.
        let find = FindFirstFileW(&path, &mut found).map_err(error)?;
        let _ = FindClose(find);
    }
    let end = found.cFileName.iter().position(|&unit| unit == 0).unwrap_or(found.cFileName.len());
    Ok(OsString::from_wide(&found.cFileName[..end]))
}

pub fn valid_name(name: &str) -> bool {
    if !valid_component(OsStr::new(name)) || name.ends_with(['.', ' '])
        || name.encode_utf16().count() > 255
    {
        return false;
    }
    !crate::platform::reserved_device_name(name)
}

fn drive(name: &OsStr) -> Option<u8> {
    match name.to_str()?.as_bytes() {
        [letter, b':'] if letter.is_ascii_alphabetic() => Some(letter.to_ascii_uppercase()),
        _ => None,
    }
}

pub fn directory(parts: &[OsString]) -> Option<PathBuf> {
    let Some((root, parts)) = parts.split_first() else { return Some(PathBuf::new()); };
    let mut path = if let Some(letter) = drive(root) {
        PathBuf::from(format!("\\\\?\\{}:\\", char::from(letter)))
    } else {
        let root = root.to_str()?.strip_prefix("\\\\")?;
        let (host, share) = root.split_once('\\')?;
        if !valid_name(host) || !valid_name(share) {
            return None;
        }
        PathBuf::from(format!("\\\\?\\UNC\\{host}\\{share}\\"))
    };
    for part in parts {
        if !valid_component(part) { return None; }
        path.push(part);
    }
    Some(path)
}

pub fn path_parts(path: &Path) -> Vec<OsString> {
    path.components().filter_map(|part| match part {
        Component::Prefix(prefix) => match prefix.kind() {
            Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => Some(format!("{}:", char::from(letter)).into()),
            Prefix::UNC(host, share) | Prefix::VerbatimUNC(host, share) => {
                let mut root = OsString::from("\\\\");
                root.push(host);
                root.push("\\");
                root.push(share);
                Some(root)
            }
            _ => None,
        },
        Component::Normal(name) => Some(name.to_os_string()),
        _ => None,
    }).collect()
}

pub fn roots() -> io::Result<Vec<OsString>> {
    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 { return Err(io::Error::last_os_error()); }
    Ok((0..26).filter(|i| mask & (1 << i) != 0)
        .map(|i| OsString::from(format!("{}:", char::from(b'A' + i)))).collect())
}

pub fn read_names(path: &Path, mut visit: impl FnMut(&OsStr, bool) -> io::Result<()>) -> io::Result<()> {
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        visit(&entry.file_name(), kind.is_dir() && !kind.is_symlink())?;
    }
    Ok(())
}

#[derive(Default)]
pub struct Owners {}
pub fn mode(_: &Metadata) -> Option<u32> { None }
pub fn owner_for(_: &Metadata, _: &mut Owners) -> Option<String> { None }

pub fn attributes(meta: &Metadata) -> Option<Vec<String>> {
    Some([
        (FILE_ATTRIBUTE_READONLY, "read_only"),
        (FILE_ATTRIBUTE_HIDDEN, "hidden"),
        (FILE_ATTRIBUTE_SYSTEM, "system"),
    ].into_iter().filter(|(attribute, _)| meta.file_attributes() & attribute.0 != 0)
        .map(|(_, label)| label.into()).collect())
}

pub fn modified(meta: &Metadata) -> i64 {
    meta.modified().map_or(0, |time| match time.duration_since(UNIX_EPOCH) {
        Ok(after) => after.as_secs() as i64,
        Err(before) => -(before.duration().as_secs() as i64),
    })
}

pub fn is_link(meta: &Metadata) -> bool {
    // On Windows Rust recognizes name-surrogate reparse points, including junctions.
    meta.is_symlink()
}

pub fn is_regular(meta: &Metadata) -> bool {
    meta.is_file()
}

pub fn remove_entry(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_attributes() & FILE_ATTRIBUTE_DIRECTORY.0 != 0 {
        fs::remove_dir(path)
    } else {
        fs::remove_file(path)
    }
}

fn handle(file: &File) -> HANDLE {
    HANDLE(file.as_raw_handle())
}

fn error(err: windows::core::Error) -> io::Error {
    let code = err.code().0 as u32;
    if code >> 16 == 0x8007 { io::Error::from_raw_os_error((code & 0xffff) as i32) }
    else { io::Error::other(err) }
}

pub fn pin(path: &Path) -> io::Result<File> {
    OpenOptions::new().access_mode(FILE_READ_ATTRIBUTES.0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0 | FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)
}

pub fn pin_directory(path: &Path) -> io::Result<File> {
    let folder = OpenOptions::new().access_mode(FILE_READ_ATTRIBUTES.0)
        .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE).0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0 | FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)?;
    let meta = folder.metadata()?;
    if !meta.is_dir() || is_link(&meta) {
        return Err(io::ErrorKind::NotADirectory.into());
    }
    Ok(folder)
}

pub fn pinned_path(file: &File) -> io::Result<PathBuf> {
    let mut wide = vec![0; 512];
    loop {
        let len = unsafe { GetFinalPathNameByHandleW(handle(file), &mut wide, FILE_NAME_NORMALIZED) } as usize;
        if len == 0 { return Err(io::Error::last_os_error()); }
        if len < wide.len() {
            return Ok(PathBuf::from(OsString::from_wide(&wide[..len])));
        }
        wide.resize(len + 1, 0);
    }
}

pub fn open_pinned(file: &File) -> io::Result<File> {
    reopen(file, FILE_GENERIC_READ)
}

fn reopen(file: &File, access: FILE_ACCESS_RIGHTS) -> io::Result<File> {
    let reopened = unsafe {
        ReOpenFile(handle(file), access.0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, FILE_FLAG_OPEN_REPARSE_POINT)
    }.map_err(error)?;
    Ok(unsafe { File::from_raw_handle(reopened.0) })
}

fn user_sid() -> Option<&'static String> {
    static USER: OnceLock<Option<String>> = OnceLock::new();
    USER.get_or_init(|| crate::service::ipc::own_sid().ok()).as_ref()
}

pub fn create_partial(path: &Path) -> io::Result<File> {
    let sid = user_sid().ok_or(io::ErrorKind::PermissionDenied)?;
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    let path = HSTRING::from(path.as_os_str());
    unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&HSTRING::from(format!("D:P(A;;FA;;;{sid})")),
            SDDL_REVISION_1, &mut descriptor, None).map_err(error)?;
        let security = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0, bInheritHandle: false.into(),
        };
        let result = CreateFileW(&path, (FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE).0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, Some(&security),
            CREATE_NEW, FILE_ATTRIBUTE_NORMAL, None).map_err(error);
        let _ = LocalFree(Some(HLOCAL(descriptor.0)));
        Ok(File::from_raw_handle(result?.0))
    }
}

pub fn remove_checked(parent: &File, name: &OsStr, expected: Identity, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    let path = HSTRING::from(pinned_path(parent)?.join(name).as_os_str());
    let opened = unsafe {
        CreateFileW(&path, (FILE_READ_ATTRIBUTES | DELETE).0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, None, OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, None)
    }.map_err(error)?;
    let file = unsafe { File::from_raw_handle(opened.0) };
    if identity(&file)? != expected {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    dispose(&file, false, allowed)
}

pub fn discard_partial(file: &File, _: &File, _: &OsStr) {
    let _ = dispose(file, true, &|| true);
}

fn dispose(file: &File, ignore_readonly: bool, allowed: &dyn Fn() -> bool) -> io::Result<()> {
    let flags = FILE_DISPOSITION_FLAG_DELETE.0 | FILE_DISPOSITION_FLAG_POSIX_SEMANTICS.0
        | if ignore_readonly { FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE.0 } else { 0 };
    let disposition = FILE_DISPOSITION_INFO_EX { Flags: FILE_DISPOSITION_INFO_EX_FLAGS(flags) };
    unsafe {
        if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
        let result = SetFileInformationByHandle(handle(file), FileDispositionInfoEx,
            (&disposition as *const FILE_DISPOSITION_INFO_EX).cast(), size_of::<FILE_DISPOSITION_INFO_EX>() as u32);
        if result.is_ok() { return Ok(()) }
        // Older filesystems can still delete through the same checked handle.
        let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
        if !allowed() { return Err(io::ErrorKind::PermissionDenied.into()); }
        SetFileInformationByHandle(handle(file), FileDispositionInfo,
            (&disposition as *const FILE_DISPOSITION_INFO).cast(), size_of::<FILE_DISPOSITION_INFO>() as u32)
    }.map_err(error)
}

pub fn same_mount(parent: &File, child: &File) -> io::Result<bool> {
    Ok(identity(parent)?.0 == identity(child)?.0)
}

pub fn lock_exclusive(file: &File) -> io::Result<()> {
    let mut position = OVERLAPPED::default();
    // A byte past any transfer data acts as the advisory lock.
    position.Anonymous.Anonymous.OffsetHigh = 0x7fff_ffff;
    unsafe { LockFileEx(handle(file), LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, None, 1, 0, &mut position) }
        .map_err(|err| {
            let err = error(err);
            if err.raw_os_error() == Some(ERROR_LOCK_VIOLATION.0 as i32) {
                io::ErrorKind::WouldBlock.into()
            } else { err }
        })
}

pub type Identity = (u32, u32, u32);

pub fn identity(file: &File) -> io::Result<Identity> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(handle(file), &mut info) }.map_err(error)?;
    Ok((info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow))
}

pub fn owned(file: &File, _: &Metadata) -> bool {
    let Some(user) = user_sid() else { return false; };
    let Ok(file) = reopen(file, READ_CONTROL) else { return false; };
    unsafe {
        let mut owner = PSID::default();
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        if GetSecurityInfo(handle(&file), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION,
            Some(&mut owner), None, None, None, Some(&mut descriptor)).is_err() {
            return false;
        }
        let mut text = windows::core::PWSTR::null();
        let matches = ConvertSidToStringSidW(owner, &mut text).is_ok()
            && text.to_string().is_ok_and(|sid| &sid == user);
        let _ = LocalFree(Some(HLOCAL(text.0.cast())));
        let _ = LocalFree(Some(HLOCAL(descriptor.0.cast())));
        matches
    }
}

fn rename(from: &Path, to: &Path, flags: MOVE_FILE_FLAGS) -> io::Result<()> {
    let wide = |path: &Path| -> io::Result<HSTRING> {
        let path = std::path::absolute(path)?;
        if path.as_os_str().as_encoded_bytes().starts_with(b"\\\\?\\") {
            return Ok(HSTRING::from(path.as_os_str()));
        }
        let mut extended = OsString::from("\\\\?\\");
        if let Ok(unc) = path.strip_prefix("\\\\") {
            extended.push("UNC\\");
            extended.push(unc);
        } else {
            extended.push(path);
        }
        Ok(HSTRING::from(extended.as_os_str()))
    };
    let (from, to) = (wide(from)?, wide(to)?);
    unsafe { MoveFileExW(PCWSTR(from.as_ptr()), PCWSTR(to.as_ptr()), flags) }.map_err(error)
}

pub fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    rename(from, to, MOVE_FILE_FLAGS(0))
}

pub fn replace(from: &Path, to: &Path) -> io::Result<()> {
    rename(from, to, MOVEFILE_REPLACE_EXISTING)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_names_are_single_windows_components() {
        for (name, valid) in [
            ("", false), (".", false), ("..", false), ("data.txt", true), (".hidden", true),
            ("a/b", false), ("a\\b", false), ("a:b", false), ("a*b", false), ("a\u{1f}", false),
            ("trailing.", false), ("trailing ", false), ("NUL.txt", false), ("con .txt", false),
            ("CoM¹", false), ("LPT9.log", false), ("COM10", true), ("auxiliary", true),
        ] {
            assert_eq!(valid_name(name), valid, "{name:?}");
        }
        assert!(!valid_name(&"😀".repeat(128)));
    }

    #[test]
    fn extended_drive_and_share_paths_have_plain_forms() {
        for (extended, plain) in [
            (r"\\?\C:\Work\sample.png", r"C:\Work\sample.png"),
            (r"\\?\UNC\server\share\sample.png", r"\\server\share\sample.png"),
            (r"C:\Work\sample.png", r"C:\Work\sample.png"),
        ] {
            assert_eq!(plain_path(extended), plain);
        }
    }

    #[test]
    fn roots_round_trip_as_windows_paths() {
        assert!(directory(&[]).unwrap().as_os_str().is_empty());
        let drives = roots().unwrap();
        assert!(!drives.is_empty());
        for root in drives {
            let parts = vec![root, "Users".into()];
            assert_eq!(path_parts(&directory(&parts).unwrap()), parts);
        }
        assert!(directory(&["C:".into(), "..".into()]).is_none());
    }


    #[test]
    fn a_long_path_renames_without_replacing_and_publishes_in_one_move() {
        let dir = folder();
        let long = dir.join("a".repeat(110)).join("b".repeat(110)).join("c".repeat(110));
        fs::create_dir_all(&long).unwrap();
        let (from, to) = (long.join("from"), long.join("to"));
        fs::write(&from, b"new").unwrap();
        fs::write(&to, b"original").unwrap();
        assert_eq!(rename_new(&from, &to).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&to).unwrap(), b"original");
        replace(&from, &to).unwrap();
        assert_eq!(fs::read(&to).unwrap(), b"new");
        assert!(!from.exists());
        rename_new(&to, &from).unwrap();
        assert_eq!(fs::read(&from).unwrap(), b"new");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn directory_reads_include_hidden_system_and_read_only_attributes() {
        let dir = folder();
        let path = dir.join("hidden");
        fs::write(&path, []).unwrap();
        let wide = HSTRING::from(path.as_os_str());
        let flags = FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM;
        unsafe { SetFileAttributesW(&wide, flags) }.unwrap();
        let mut listed = false;
        read_names(&dir, |name, folder| {
            listed |= name == "hidden" && !folder;
            Ok(())
        }).unwrap();
        assert!(listed);
        assert_eq!(attributes(&path.symlink_metadata().unwrap()).unwrap(), ["read_only", "hidden", "system"]);
        unsafe { SetFileAttributesW(&wide, FILE_ATTRIBUTE_NORMAL) }.unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn deleting_a_junction_or_symbolic_link_preserves_its_target() {
        use std::os::windows::process::CommandExt;
        let dir = folder();
        let target = dir.join("target");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("keep"), b"kept").unwrap();
        let junction = dir.join("junction");
        let create = std::process::Command::new("cmd.exe")
            .args(["/D", "/C"])
            .raw_arg(r#"mklink /J "%DESKWAY_TEST_JUNCTION%" "%DESKWAY_TEST_TARGET%""#)
            .env("DESKWAY_TEST_JUNCTION", &junction)
            .env("DESKWAY_TEST_TARGET", &target)
            .output().unwrap();
        assert!(create.status.success(), "{}", String::from_utf8_lossy(&create.stderr));
        let link = dir.join("link");
        let mut links = vec![junction];
        match std::os::windows::fs::symlink_dir(&target, &link) {
            Ok(()) => links.push(link),
            Err(e) if e.raw_os_error() == Some(ERROR_PRIVILEGE_NOT_HELD.0 as i32) => {}
            Err(e) => panic!("create the symbolic link: {e}"),
        }
        for link in links {
            assert!(is_link(&link.symlink_metadata().unwrap()));
            assert_eq!(fs::read(link.join("keep")).unwrap(), b"kept");
            remove_entry(&link).unwrap();
            assert!(!link.exists());
            assert_eq!(fs::read(target.join("keep")).unwrap(), b"kept");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    fn folder() -> PathBuf {
        let id = wire::crypto::hex(&wire::crypto::random::<8>());
        let path = std::env::temp_dir().join(format!("deskway-win-files-{id}"));
        fs::create_dir(&path).unwrap();
        path
    }
}
