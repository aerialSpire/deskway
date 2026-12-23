//! The files of a simulator's apps, for the `fs_*` tools: `/<bundle id>/…` is that app's data
//! folder on this Mac (Documents, Library, tmp), which `simctl get_app_container` names. Paths
//! stay inside it, links included, and what is answered never names the Mac's own path.
//!
//! A real device's are not offered: go-ios lists names without saying what is a folder, prints
//! listings made for reading and needs a tunnel, and no stable output of `devicectl` for files is
//! known to test against.

use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

use crate::workspace::{unsupported, Answer, Code, Op, WorkError, Workspace};

/// Carries out a file request through `local`, with `folder` naming an app's data folder.
pub(super) fn call(op: Op, local: &dyn Workspace, folder: impl Fn(&str) -> Result<PathBuf, WorkError>) -> Answer {
    let mut named = Vec::new();
    let mut real = |asked: String, last: Last| -> Result<String, WorkError> {
        let path = resolve(&asked, last, &folder)?;
        let path = path.to_str().ok_or_else(|| outside(&asked))?.to_string();
        named.push((path.clone(), asked));
        Ok(path)
    };
    let op = match op {
        Op::FsList { path } => Op::FsList { path: real(path, Last::Followed)? },
        Op::FsStat { path } => Op::FsStat { path: real(path, Last::Followed)? },
        Op::FsRead { path, offset, length } => Op::FsRead { path: real(path, Last::Followed)?, offset, length },
        Op::FsWrite { path, text, base64, append } => Op::FsWrite { path: real(path, Last::Followed)?, text, base64, append },
        Op::FsHash { path } => Op::FsHash { path: real(path, Last::Followed)? },
        Op::FsMove { from, to } => Op::FsMove { from: real(from, Last::Itself)?, to: real(to, Last::Itself)? },
        Op::FsDelete { path, recursive } => Op::FsDelete { path: real(path, Last::Itself)?, recursive },
        _ => return Err(unsupported()),
    };
    let asked = |text: &str| named.iter().fold(text.to_string(), |text, (real, asked)| text.replace(real, asked));
    let mut answer = local.call(op).map_err(|e| WorkError { message: asked(&e.message), ..e })?;
    for key in ["path", "moved", "to", "deleted"] {
        if let Some(path) = answer[key].as_str().map(&asked) {
            answer[key] = path.into();
        }
    }
    Ok(answer)
}

/// What a path's last part stands for when it is a link.
#[derive(Clone, Copy, PartialEq)]
enum Last {
    /// What it points to.
    Followed,
    /// The link: it is moved or deleted, not its target. The app's folder itself cannot be.
    Itself,
}

fn outside(asked: &str) -> WorkError {
    WorkError::new(Code::Denied, format!("{asked} is not inside an app's folder"), "Use /<bundle id>/ and a path inside that app's data, such as /com.example.app/Documents.")
}

/// The place on this Mac `asked` names. What does not exist yet may be named, for writing it.
fn resolve(asked: &str, last: Last, folder: &impl Fn(&str) -> Result<PathBuf, WorkError>) -> Result<PathBuf, WorkError> {
    let mut parts = asked.strip_prefix('/').ok_or_else(|| outside(asked))?.split('/').filter(|p| !p.is_empty());
    let app = parts.next().ok_or_else(|| outside(asked))?;
    let parts: Vec<&str> = parts.collect();
    let plain = |part: &&str| matches!(Path::new(part).components().collect::<Vec<_>>()[..], [Component::Normal(name)] if name == *part);
    if !std::iter::once(&app).chain(&parts).all(plain) || (last == Last::Itself && parts.is_empty()) {
        return Err(outside(asked));
    }
    let failed = |e: std::io::Error| WorkError::new(Code::Io, format!("{asked}: {}", e.kind()), "Check the path (fs_list its folder).");
    let root = folder(app)?.canonicalize().map_err(failed)?;
    let mut at = root.clone();
    for (i, part) in parts.iter().enumerate() {
        let next = at.join(part);
        if last == Last::Itself && i + 1 == parts.len() {
            return Ok(next);
        }
        at = match next.canonicalize() {
            Ok(real) if real.starts_with(&root) => real,
            Ok(_) => return Err(outside(asked)),
            // A link to nothing may still lead outside.
            Err(e) if e.kind() == ErrorKind::NotFound && next.symlink_metadata().is_err() => next,
            Err(e) => return Err(failed(e)),
        };
    }
    Ok(at)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::workspace::Local;

    #[test]
    fn an_apps_files_are_reached_under_its_bundle_id_and_nothing_else_is() {
        let mac = tempfile::tempdir().unwrap();
        let app = mac.path().join("app");
        std::fs::create_dir_all(app.join("Documents")).unwrap();
        std::fs::write(mac.path().join("secret"), "s").unwrap();
        let ask = |op: serde_json::Value| {
            call(serde_json::from_value(op).unwrap(), &Local::default(), |id| {
                if id == "com.example.app" { Ok(app.clone()) } else { Err(WorkError::new(Code::NotFound, "no such app", "")) }
            })
        };
        let note = "/com.example.app/Documents/new/note.txt";
        assert_eq!(ask(json!({ "op": "fs_write", "path": note, "text": "hi" })).unwrap()["path"], note);
        assert_eq!(ask(json!({ "op": "fs_read", "path": note })).unwrap()["text"], "hi");
        let moved = "/com.example.app/Documents/moved.txt";
        assert_eq!(ask(json!({ "op": "fs_move", "from": note, "to": moved })).unwrap(), json!({ "moved": note, "to": moved }));
        let listed = ask(json!({ "op": "fs_list", "path": "/com.example.app/Documents/" })).unwrap();
        let names: Vec<_> = listed["entries"].as_array().unwrap().iter().map(|e| (e["name"].as_str().unwrap(), e["kind"].as_str().unwrap())).collect();
        assert_eq!(names, [("moved.txt", "file"), ("new", "folder")]);
        let gone = ask(json!({ "op": "fs_read", "path": note })).unwrap_err();
        assert_eq!(gone.code, Code::NotFound);
        assert!(gone.message.starts_with(note), "{}", gone.message);

        for path in ["", "/", "Documents", "/com.example.app/../secret", "/../secret", "/com.example.app/Documents/../../secret", "/com.other.app/x"] {
            for op in [json!({ "op": "fs_read", "path": path }), json!({ "op": "fs_delete", "path": path }), json!({ "op": "fs_write", "path": path, "text": "x" }), json!({ "op": "fs_move", "from": moved, "to": path })] {
                assert_eq!(ask(op.clone()).unwrap_err().code, if path.starts_with("/com.other") { Code::NotFound } else { Code::Denied }, "{op}");
            }
        }
        assert_eq!(ask(json!({ "op": "fs_delete", "path": moved })).unwrap()["deleted"], moved);
        assert_eq!(ask(json!({ "op": "fs_delete", "path": "/com.example.app", "recursive": true })).unwrap_err().code, Code::Denied);
        assert_eq!(std::fs::read(mac.path().join("secret")).unwrap(), b"s");
        assert!(ask(json!({ "op": "proc_list" })).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn links_do_not_lead_out_of_the_app() {
        let mac = tempfile::tempdir().unwrap();
        let app = mac.path().join("app");
        std::fs::create_dir(&app).unwrap();
        std::fs::create_dir(mac.path().join("home")).unwrap();
        let folder = |_: &str| Ok(app.clone());
        for (name, to) in [("out", mac.path().join("home")), ("nowhere", mac.path().join("later"))] {
            std::os::unix::fs::symlink(to, app.join(name)).unwrap();
            for path in [format!("/a.b/{name}"), format!("/a.b/{name}/x")] {
                assert!(resolve(&path, Last::Followed, &folder).is_err(), "{path}");
            }
            assert!(resolve(&format!("/a.b/{name}"), Last::Itself, &folder).is_ok(), "the link itself may be deleted");
            assert!(resolve(&format!("/a.b/{name}/x"), Last::Itself, &folder).is_err());
        }
    }
}
