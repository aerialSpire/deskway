//! Shell command lines for the device. adbd runs every `shell:` and `exec:` command with
//! `sh -c`, so each argument is quoted to reach the program as one word, whatever it holds.

/// `arg` as one word for a POSIX shell: as is when it has only safe characters, else in single
/// quotes, where nothing is special except the quote itself (written `'\''`).
pub fn quote(arg: &str) -> String {
    let safe = |c: char| c.is_ascii_alphanumeric() || "-_./:,@%+".contains(c);
    if !arg.is_empty() && arg.chars().all(safe) {
        return arg.to_string();
    }
    format!("'{}'", arg.replace('\'', r"'\''"))
}

/// A command line of separately quoted words.
pub fn command<S: AsRef<str>>(words: &[S]) -> String {
    words.iter().map(|w| quote(w.as_ref())).collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_words_stay_as_they_are() {
        assert_eq!(quote("com.example.app"), "com.example.app");
        assert_eq!(quote("/data/local/tmp/a-b_c.apk"), "/data/local/tmp/a-b_c.apk");
        assert_eq!(quote("ActivityManager:I"), "ActivityManager:I");
    }

    #[test]
    fn everything_else_is_one_quoted_word() {
        for (arg, quoted) in [
            ("", "''"),
            ("My File.txt", "'My File.txt'"),
            ("it's", r"'it'\''s'"),
            ("a;reboot", "'a;reboot'"),
            ("$(reboot)", "'$(reboot)'"),
            ("`reboot`", "'`reboot`'"),
            ("a && b | c > d", "'a && b | c > d'"),
            ("\"double\"", "'\"double\"'"),
            ("*", "'*'"),
            ("A=b", "'A=b'"),
            ("~", "'~'"),
            ("line\nbreak", "'line\nbreak'"),
            ("文件 名", "'文件 名'"),
            ("'", r"''\'''"),
        ] {
            assert_eq!(quote(arg), quoted, "{arg:?}");
        }
    }

    #[test]
    fn commands_quote_each_word() {
        assert_eq!(command(&["am", "force-stop", "com.x"]), "am force-stop com.x");
        assert_eq!(command(&["rm", "-f", "/sdcard/a b; reboot"]), "rm -f '/sdcard/a b; reboot'");
        assert_eq!(command::<&str>(&[]), "");
    }

    /// The quoted words must come back unchanged from a real POSIX shell.
    #[cfg(unix)]
    #[test]
    fn a_shell_gets_each_word_back() {
        let words = ["plain", "with space", "it's", "a;b", "$(echo x)", "`x`", "\"q\"", "", "*", "a\nb", "\\"];
        let script = format!("for w in {}; do printf '%s\\0' \"$w\"; done", command(&words));
        let output = std::process::Command::new("sh").args(["-c", &script]).output().unwrap();
        let back: Vec<&[u8]> = output.stdout.split(|&b| b == 0).collect();
        let expected: Vec<&[u8]> = words.iter().map(|w| w.as_bytes()).chain([&b""[..]]).collect();
        assert_eq!(back, expected);
    }
}
