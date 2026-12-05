# Terminal status rules

Deskway tracks recent output, terminal bells, and notifications for every shell. It accepts
OSC 9 text notifications and OSC 777 `notify;title;body`. Bells and notifications clear when a
controller attaches or the local terminal pane receives focus.

A status rule adds a `working`, `waiting`, or `done` state when a terminal program emits enough
information to identify its progress. Rule files contain JSON and cannot execute commands.

## Rule files

Place `*.json` under `status-rules` in the host config folder. The host loads the files at startup.

| Host | Default folder |
| --- | --- |
| Windows service | `%ProgramData%\Deskway\status-rules` |
| Windows standalone host | `%APPDATA%\Deskway\status-rules` |
| macOS | `~/Library/Application Support/Deskway/status-rules` |
| Linux | `$XDG_STATE_HOME/deskway/status-rules`, or `~/.local/state/deskway/status-rules` |

When `DESKWAY_HOME` is set, the folder is `$DESKWAY_HOME/status-rules`.

A user file with the same `id` replaces the corresponding built-in. User files are read in
filename order. Each invalid file is skipped and logged at startup.

The embedded `claude-code` and `codex` rule IDs can be overridden with locally verified
patterns. The built-in files currently have no active state mappings.

## Version 1

This example describes a program that writes a title and sends a notice when it needs input.

```json
{
  "version": 1,
  "id": "build-runner",
  "name": "Build Runner",
  "detect": [{ "title": { "prefix_any": ["Build Runner "] } }],
  "states": [
    { "when": { "notice": { "contains_any": ["Approval required"] } }, "state": "waiting" },
    { "when": { "title": { "equals_any": ["Build Runner compiling"] } }, "state": "working" },
    { "when": { "title": { "equals_any": ["Build Runner finished"] } }, "state": "done" }
  ]
}
```

- `id` uses 1–64 lowercase ASCII letters, digits, or hyphens. `name` is the display name, up to
  64 characters.
- Each `detect` or `when` condition can use `title` (OSC 0/2), `notice` (OSC 9/777), and `bell`
  (`true` or `false`). All fields in a condition must match. Any matching `detect` can activate a rule.
- `title` and `notice` each take one of `prefix_any`, `contains_any`, and `equals_any`. Matching is
  literal and case-sensitive. Use up to 32 strings per matcher and up to 64 characters per string.
- Use up to 32 `detect` conditions and 32 `states` entries per file. The first matching `when`
  sets the state, which holds until a later match or until the terminal title leaves the rule's
  detection patterns. An empty `detect` disables the rule. Files can be up to 256 KiB.
