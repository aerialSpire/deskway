# Terminal status rules

Deskway tracks recent output, terminal bells, and notifications for every shell. It accepts
OSC 9 text notifications and OSC 777 `notify;title;body`. Bells and notifications clear when a
controller attaches or the local terminal pane receives focus.

A status rule adds a `working`, `waiting`, or `done` state when a terminal program emits enough
information to identify its progress. Rule files contain JSON and cannot execute commands. The browser's terminals and Deskway Shell
show a working ring, a completion mark or an attention mark from these states. See
[Terminal groups](overview.md#terminal-groups) for the group and row indicators.

## Rule files

Place `*.json` under `status-rules` in the host config folder. The host loads the files at startup.

| Host | Default folder |
| --- | --- |
| Windows service | `%ProgramData%\Deskway\status-rules` |
| Windows standalone host | `%APPDATA%\Deskway\status-rules` |
| macOS | `~/Library/Application Support/Deskway/status-rules` |
| Linux | `$XDG_STATE_HOME/deskway/status-rules`, or `~/.local/state/deskway/status-rules` |

When `DESKWAY_HOME` is set, the folder is `$DESKWAY_HOME/status-rules`.

The host build embeds every JSON file in `host/status-rules/`. Adding a built-in rule only
requires adding its JSON file to that directory. A user file with the same `id` replaces the corresponding built-in. User files are read in
filename order. Each invalid file is skipped and logged at startup.

The embedded `claude-code` and `codex` rule IDs can be overridden with locally verified
patterns. In Claude Code, set `preferredNotifChannel` to `iterm2` for OSC 9 notifications.
In Codex, enable `tui.notifications` for terminal notifications. Notification delivery depends
on the program and terminal focus. Deskway reads the signals that the CLI emits.

The Claude Code preset uses title changes for work and completion, and OSC 9 text for permission
and input requests. The Codex preset shows Working while the title spinner is present and clears
the plugin state when the spinner stops. In a Windows ConPTY capture, its approval prompt
produced the same title as idle and emitted no OSC notice or bell.

## Version 1

This example describes a program that writes a title and sends a notice when it needs input.

```json
{
  "version": 1,
  "id": "build-runner",
  "name": "Build Runner",
  "detect": { "process": ["build-runner"] },
  "states": [
    { "when": { "notice": { "contains_any": ["Approval required"] } }, "state": "waiting" },
    { "when": { "title": { "prefix_any": ["Build Runner compiling"] } }, "state": "working" },
    { "when": { "title": { "prefix_none": ["Build Runner compiling"] } }, "after": "working", "state": "done" }
  ]
}
```

- `id` uses 1–64 lowercase ASCII letters, digits, or hyphens. `name` is the display name, up to
  64 characters.
- `detect.process` takes up to 32 process names, each up to 64 characters. A name matches the
  executable's file stem without regard to case. On Windows, the host checks the terminal job's
  live processes, excluding the shell itself, and resolves names with one process snapshot per tick.
  Membership survives the exit of an intermediate launcher. On macOS and Linux, the host checks
  the PTY's foreground process group. Sampling runs at most once per second while a terminal has
  output in the last ten seconds or has an active rule. The rule and its state clear when its last
  matching process leaves.
- Each `when` condition can use `title` (OSC 0/2), `notice` (OSC 9/777), and `bell`
  (`true` or `false`). All fields in a condition must match. Each notice is considered once by the
  active rule. Its text stays visible until the alert is cleared.
- `title` and `notice` each take one of `prefix_any`, `contains_any`, and `equals_any`. Matching is
  literal and case-sensitive. Use up to 32 strings per matcher and up to 64 characters per string.
- A title matcher can also use `prefix_none`. It requires a title that starts with none of the
  listed strings. Optional `after` restricts a transition to the given previous state. A rule
  can use `after: "working"` to mark a stopped spinner as done while leaving the initial idle
  title without a state.
- Use up to 32 `states` entries per file. The first matching transition sets `working`, `waiting`,
  `done`, or `idle`. The state holds until a later match or until process detection ends. `idle`
  clears the displayed plugin state and omits `status` from the terminal row. An empty
  `detect.process` disables the rule. Files can be up to 256 KiB.
