//! The installed applications: the `.desktop` files of the XDG data directories (the Desktop
//! Entry Specification), their names, icons and commands. The Shell lists and starts them, and
//! so does an AI client (`platform::apps`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::{session, setup};
use crate::i18n::Lang;

/// What runs an application that needs a terminal: Debian's name for the terminal in use.
const TERMINAL: &str = "x-terminal-emulator";

/// An application a person can open.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Entry {
    /// Its file's name without `.desktop`: unique, the person's own file before the system's.
    pub id: String,
    pub path: PathBuf,
    /// In the language asked for, when the file has it.
    pub name: String,
    /// All it can be found by: its names in every language, what kind it is, its keywords.
    words: String,
    exec: Vec<String>,
    pub icon: String,
    /// The class its windows have, when the file says.
    wm_class: String,
    pub file_manager: bool,
    terminal: bool,
}

impl Entry {
    /// Reads a `.desktop` file's text; `None` when it is no application to list. `present`
    /// finds programs.
    fn parse(path: &Path, id: &str, text: &str, lang: Lang, present: impl Fn(&str) -> bool) -> Option<Entry> {
        let keys = main_group(text);
        let get = |key: &str| keys.get(key).copied().unwrap_or_default();
        let on = |key: &str| get(key) == "true";
        let elsewhere = !get("OnlyShowIn").is_empty();
        if get("Type") != "Application" || on("NoDisplay") || on("Hidden") || elsewhere {
            return None;
        }
        if !get("TryExec").is_empty() && !present(get("TryExec")) {
            return None;
        }
        let exec = words(&unescape(get("Exec")));
        let program = exec.first()?;
        let name = locales(lang).iter().find_map(|l| keys.get(format!("Name[{l}]").as_str())).copied().unwrap_or_else(|| get("Name"));
        let mut found_by = vec![program.rsplit('/').next().unwrap_or_default().to_string(), id.to_string()];
        found_by.extend(keys.iter().filter(|(k, _)| ["Name", "GenericName", "Keywords"].contains(&k.split('[').next().unwrap_or_default())).map(|(_, v)| unescape(v)));
        Some(Entry {
            id: id.to_string(),
            path: path.to_path_buf(),
            name: unescape(name),
            words: found_by.join("\n").to_lowercase(),
            icon: unescape(get("Icon")),
            wm_class: get("StartupWMClass").to_string(),
            file_manager: get("Categories").split(';').any(|c| c == "FileManager"),
            terminal: on("Terminal"),
            exec,
        })
    }

    /// An app called `id`, for the tests of what lists apps.
    #[cfg(test)]
    pub fn called(id: &str) -> Entry {
        Entry { id: id.into(), name: id.to_uppercase(), words: id.to_lowercase(), ..Entry::default() }
    }

    /// Whether `query` (lower case) finds it: every word of it is in one of its names.
    pub fn matches(&self, query: &str) -> bool {
        query.split_whitespace().all(|word| self.words.contains(word))
    }

    /// Whether `name` is one of its names, whole, in any language and case: also its id and its
    /// program's.
    pub fn named(&self, name: &str) -> bool {
        let name = name.to_lowercase();
        self.words.lines().any(|n| n == name)
    }

    /// Whether a window of this class (`WM_CLASS`) is this application's.
    pub fn owns(&self, class: &(String, String)) -> bool {
        let last = self.id.rsplit('.').next().unwrap_or_default();
        let program = self.exec.first().and_then(|p| p.rsplit('/').next()).unwrap_or_default();
        [&self.wm_class, &self.id, last, program].iter().any(|name| !name.is_empty() && (name.eq_ignore_ascii_case(&class.0) || name.eq_ignore_ascii_case(&class.1)))
    }

    /// The program and arguments that open it with `args`: files, addresses or options.
    pub fn command(&self, args: &[String]) -> Vec<String> {
        let mut out = if self.terminal { vec![TERMINAL.to_string(), "-e".into()] } else { Vec::new() };
        let mut placed = false;
        for word in &self.exec {
            match word.as_str() {
                "%f" | "%u" | "%F" | "%U" => {
                    placed = true;
                    // All of them even where the entry names one file: options may come with it.
                    out.extend(args.iter().cloned());
                }
                "%i" if !self.icon.is_empty() => out.extend(["--icon".into(), self.icon.clone()]),
                // The deprecated codes, and an icon there is none of.
                "%i" | "%d" | "%D" | "%n" | "%N" | "%v" | "%m" => {}
                word => out.push(word.replace("%c", &self.name).replace("%k", &self.path.to_string_lossy()).replace("%%", "%")),
            }
        }
        if !placed {
            out.extend(args.iter().cloned());
        }
        out
    }
}

/// The locale suffixes a name in `lang` may have, the best first.
fn locales(lang: Lang) -> &'static [&'static str] {
    match lang {
        Lang::En => &[],
        Lang::ZhHans => &["zh_CN", "zh"],
        Lang::ZhHant => &["zh_TW", "zh_HK"],
        Lang::Ja => &["ja"],
        Lang::De => &["de"],
        Lang::Es => &["es"],
        Lang::PtBr => &["pt_BR", "pt"],
    }
}

/// The keys of the `[Desktop Entry]` group.
fn main_group(text: &str) -> HashMap<&str, &str> {
    text.lines()
        .map(str::trim)
        .skip_while(|line| *line != "[Desktop Entry]")
        .skip(1)
        .take_while(|line| !line.starts_with('['))
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| line.split_once('='))
        .map(|(key, value)| (key.trim(), value.trim()))
        .collect()
}

/// A string value's escapes.
fn unescape(value: &str) -> String {
    let mut out = String::new();
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        match (c, if c == '\\' { chars.next() } else { None }) {
            ('\\', Some('s')) => out.push(' '),
            ('\\', Some('n')) => out.push('\n'),
            ('\\', Some('t')) => out.push('\t'),
            ('\\', Some('r')) => out.push('\r'),
            ('\\', Some('\\')) => out.push('\\'),
            ('\\', Some(other)) => out.extend(['\\', other]),
            (c, _) => out.push(c),
        }
    }
    out
}

/// A command line's words: separated by spaces, or in double quotes with backslash escapes.
fn words(line: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let (mut word, mut quoted) = (None::<String>, false);
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                quoted = !quoted;
                word.get_or_insert_default();
            }
            '\\' if quoted => word.get_or_insert_default().extend(chars.next()),
            ' ' | '\t' if !quoted => out.extend(word.take()),
            c => word.get_or_insert_default().push(c),
        }
    }
    out.extend(word);
    out
}

/// The `.desktop` files under `dir`, with their ids (a folder's name becomes part of it).
fn files(dir: &Path, prefix: &str, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for path in entries.flatten().map(|e| e.path()) {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        if path.is_dir() {
            files(&path, &format!("{prefix}{name}-"), out);
        } else if let Some(id) = name.strip_suffix(".desktop") {
            out.push((format!("{prefix}{id}"), path));
        }
    }
}

/// The applications to open, by name, in the host's language.
pub fn installed() -> Vec<Entry> {
    listed(&session::data_dirs(), crate::i18n::current())
}

fn listed(dirs: &[PathBuf], lang: Lang) -> Vec<Entry> {
    let mut found = Vec::new();
    for dir in dirs {
        files(&dir.join("applications"), "", &mut found);
    }
    let mut entries: HashMap<String, Option<Entry>> = HashMap::new();
    for (id, path) in found {
        // An earlier directory's file stands for a later one's, also to hide it.
        entries.entry(id.clone()).or_insert_with(|| {
            let text = std::fs::read(&path).ok()?;
            Entry::parse(&path, &id, &String::from_utf8_lossy(&text), lang, |p| Path::new(p).is_file() || setup::find(p).is_some())
        });
    }
    let mut out: Vec<Entry> = entries.into_values().flatten().collect();
    out.sort_by_cached_key(|e| (e.name.to_lowercase(), e.id.clone()));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const EDITOR: &str = "# comment\n[Desktop Entry]\nType=Application\nName=Text Editor\nName[zh_CN]=文本编辑器\nGenericName=Editor\nKeywords=notes;write;\n\
        Exec=/usr/bin/pad --title \"My \\\\\"pad\\\\\"\" %U\nIcon=org.pad\nTerminal=false\n[Desktop Action new]\nName=New\nExec=pad --new\n";

    fn parse(text: &str, lang: Lang) -> Option<Entry> {
        Entry::parse(Path::new("/a/org.example.pad.desktop"), "org.example.pad", text, lang, |p| p != "gone")
    }

    #[test]
    fn an_application_has_its_name_in_the_language_and_is_found_by_all_of_them() {
        let e = parse(EDITOR, Lang::ZhHans).unwrap();
        assert_eq!((e.name.as_str(), e.icon.as_str()), ("文本编辑器", "org.pad"));
        assert_eq!(parse(EDITOR, Lang::De).unwrap().name, "Text Editor");
        for (query, want) in [("文本", true), ("text ed", true), ("notes", true), ("pad", true), ("", true), ("text web", false), ("new", false)] {
            assert_eq!(e.matches(query), want, "{query:?}");
        }
        for (name, want) in [("text editor", true), ("文本编辑器", true), ("Pad", true), ("org.example.pad", true), ("text", false)] {
            assert_eq!(e.named(name), want, "{name:?}");
        }
    }

    #[test]
    fn hidden_and_missing_applications_are_left_out() {
        let with = |line: &str| parse(&EDITOR.replace("Terminal=false", line), Lang::En).is_some();
        assert!(with("TryExec=pad"));
        for line in ["NoDisplay=true", "Hidden=true", "OnlyShowIn=GNOME;", "TryExec=gone"] {
            assert!(!with(line), "{line}");
        }
        assert!(parse("[Desktop Entry]\nType=Link\nName=x\nURL=y", Lang::En).is_none());
    }

    #[test]
    fn its_command_takes_the_arguments_where_the_file_says() {
        let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let command = |exec: &str, terminal: bool, given: &[&str]| {
            let e = Entry { exec: words(exec), terminal, name: "N".into(), icon: "I".into(), path: "/p".into(), ..Entry::default() };
            e.command(&args(given)).join("|")
        };
        assert_eq!(parse(EDITOR, Lang::En).unwrap().command(&args(&["a.txt", "b.txt"])), args(&["/usr/bin/pad", "--title", "My \"pad\"", "a.txt", "b.txt"]));
        for (exec, terminal, given, want) in [
            ("pad %u", false, &["--new", "a"][..], "pad|--new|a"),
            ("pad %U", false, &[], "pad"),
            ("pad", false, &["--new"], "pad|--new"),
            ("pad %i -c %c --at=%k 100%%", false, &[], "pad|--icon|I|-c|N|--at=/p|100%"),
            ("vim %F", true, &["a"], "x-terminal-emulator|-e|vim|a"),
        ] {
            assert_eq!(command(exec, terminal, given), want, "{exec}");
        }
    }

    #[test]
    fn a_window_belongs_to_the_application_its_class_names() {
        let class = |a: &str, b: &str| (a.to_string(), b.to_string());
        let e = parse(EDITOR, Lang::En).unwrap();
        assert!(e.owns(&class("pad", "Pad")) && e.owns(&class("x", "org.example.Pad")) && !e.owns(&class("paddle", "")));
        let e = Entry { wm_class: "UXTerm".into(), ..e };
        assert!(e.owns(&class("xterm", "UXTerm")));
    }

    #[test]
    fn the_persons_own_file_stands_for_the_systems() {
        let root = std::env::temp_dir().join(format!("deskway-entries-{}", std::process::id()));
        let (user, system) = (root.join("user"), root.join("system"));
        let write = |dir: &Path, file: &str, text: &str| {
            let path = dir.join("applications").join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        let app = |name: &str| format!("[Desktop Entry]\nType=Application\nName={name}\nExec=x\n");
        write(&system, "b.desktop", &app("beta"));
        write(&system, "kde/a.desktop", &app("Alpha"));
        write(&system, "c.desktop", &app("Gamma"));
        write(&user, "b.desktop", &app("Mine"));
        write(&user, "c.desktop", &(app("Gamma") + "Hidden=true\n"));
        let found: Vec<(String, String)> = listed(&[user, system], Lang::En).into_iter().map(|e| (e.id, e.name)).collect();
        assert_eq!(found, [("kde-a".into(), "Alpha".into()), ("b".into(), "Mine".into())]);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
