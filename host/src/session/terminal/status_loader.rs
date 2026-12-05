//! Load status rules once when the terminal registry starts.

use std::io::{self, Read};
use std::path::Path;

use super::status_rules::{Rule, Rules};

const FILE_LIMIT: u64 = 256 * 1024;
const BUILT_INS: &[(&str, &str)] = include!(concat!(env!("OUT_DIR"), "/status-rules.rs"));

pub(super) fn load(config: Option<&Path>) -> Rules {
    let mut rules = Rules::default();
    for &(file, json) in BUILT_INS {
        match Rule::parse(json) {
            Ok(rule) => rules.insert(rule),
            Err(error) => eprintln!("terminal status rule {file}: {error}"),
        }
    }
    let Some(directory) = config.map(|config| config.join("status-rules")) else { return rules };
    let entries = match std::fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(error) => {
            if error.kind() != io::ErrorKind::NotFound { eprintln!("terminal status rules: {error}"); }
            return rules;
        }
    };
    let mut files: Vec<_> = entries.filter_map(Result::ok).map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "json") && path.is_file()).collect();
    files.sort();
    for file in files {
        let mut json = String::new();
        let result = std::fs::File::open(&file).and_then(|file| file.take(FILE_LIMIT + 1).read_to_string(&mut json))
            .map_err(|error| error.to_string()).and_then(|length| {
                if length as u64 > FILE_LIMIT { return Err("file too large".into()); }
                Rule::parse(&json)
            });
        match result {
            Ok(rule) => rules.insert(rule),
            Err(error) => eprintln!("terminal status rule {}: {error}", file.display()),
        }
    }
    rules
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::load;
    use crate::session::terminal::{replay::Presentation, status_rules::StatusTracker};

    #[test]
    fn loads_the_current_built_in_status_rules() {
        let rules = Arc::new(load(None));
        for (process, title, name) in [
            ("claude", "\u{25d0} Build", "Claude Code"),
            ("codex", "\u{280b} Build", "Codex"),
        ] {
            let mut tracker = StatusTracker::new(rules.clone());
            let mut presentation = Presentation::default();
            presentation.title = Some(title.into());
            tracker.update_programs(&[process.into()], &presentation);
            assert_eq!(tracker.progress().map(|status| status.plugin).as_deref(), Some(name));
        }
    }
}
