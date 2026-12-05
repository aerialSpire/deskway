//! Resolves terminal path text without performing filesystem operations.

use std::path::{Path, PathBuf};

use wire::file_manager::Error;

fn home_relative(text: &str) -> Option<&str> {
    text.strip_prefix("~/").or_else(|| text.strip_prefix("~\\").filter(|_| cfg!(windows)))
}

pub(crate) fn terminal_path(text: &str, cwd: impl FnOnce() -> Option<PathBuf>) -> Result<String, Error> {
    if text.is_empty() || text.chars().count() > 1024 || text.chars().any(char::is_control) {
        return Err(Error::InvalidPath);
    }
    let path = Path::new(text);
    if path.is_absolute() || text == "~" || home_relative(text).is_some() {
        return Ok(text.to_owned());
    }
    let directory = cwd().filter(|directory| directory.is_absolute()).ok_or(Error::NoDirectory)?;
    let path = directory.join(path);
    if !path.is_absolute() { return Err(Error::InvalidPath); }
    path.into_os_string().into_string().map_err(|_| Error::NotUtf8)
}

pub(crate) fn workspace_path(text: &str, home: impl FnOnce() -> Option<PathBuf>) -> Result<PathBuf, Error> {
    let path = if let Some(child) = home_relative(text).or_else(|| (text == "~").then_some("")) {
        let home = home().ok_or(Error::NoDirectory)?;
        let child = Path::new(child.trim_start_matches(|c| c == '/' || cfg!(windows) && c == '\\'));
        if matches!(child.components().next(), Some(std::path::Component::Prefix(_))) {
            return Err(Error::InvalidPath);
        }
        home.join(child)
    } else {
        PathBuf::from(text)
    };
    path.is_absolute().then_some(path).ok_or(Error::InvalidPath)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_paths_use_the_selected_terminal_directory() {
        let cwd = if cfg!(windows) { "C:/workspace" } else { "/workspace" };
        for text in [".", "./src/main.rs", "../readme.md"] {
            let expected = Path::new(cwd).join(text).into_os_string().into_string().unwrap();
            assert_eq!(terminal_path(text, || Some(cwd.into())), Ok(expected));
            assert_eq!(terminal_path(text, || None), Err(Error::NoDirectory));
        }
        for path in ["~", "~/example.txt"] {
            assert_eq!(terminal_path(path, || panic!("home resolution belongs to the workspace user")), Ok(path.into()));
        }
        #[cfg(windows)]
        for path in [r"C:\workspace\example.txt", "C:/workspace/example.txt"] {
            assert_eq!(terminal_path(path, || None), Ok(path.into()));
        }
        assert_eq!(terminal_path(&"x".repeat(1025), || None), Err(Error::InvalidPath));
        assert_eq!(workspace_path("~/example.txt", || Some(cwd.into())), Ok(Path::new(cwd).join("example.txt")));
        assert_eq!(workspace_path("~/example.txt", || None), Err(Error::NoDirectory));
    }
}
