# Terminal status rules

English · [简体中文](zh-Hans/terminal-status-rules.md) · [繁體中文](zh-Hant/terminal-status-rules.md) · [日本語](ja/terminal-status-rules.md) · [Deutsch](de/terminal-status-rules.md) · [Español](es/terminal-status-rules.md) · [Português (Brasil)](pt-BR/terminal-status-rules.md)

Deskway tracks recent output, terminal bells, and notifications for every shell. It accepts
OSC 9 text notifications and OSC 777 `notify;title;body`. Bells and notifications clear when a
controller attaches or the local terminal pane receives focus.

A bell or notification is a reminder. The Waiting filter and the next-waiting shortcut include terminals that need input.
Codex can keep running while a question is pending. Deskway includes that terminal in
**Needs attention** until the question is answered. Viewing a terminal acknowledges alerts and unread results.
It does not answer a question or grant permission. **Needs attention** combines live waits
and unread failures and completions in that order. The count opens the cross-computer list.
The sidebar and portrait filters apply the same rule within the selected computers.

## Notifications

Update both the host and server. Open **Notifications** from the main menu. Turn on Web Push or configure a webhook, then turn on **Terminal notifications**. Notifications are off by default. Use the bell in the top bar to pause or resume notifications for the account without changing the channels. Test each channel and confirm receipt on the device. Browser push requires a live login and a reachable push service. Webhook delivery continues when the browser closes.

The Webhook receives only the terminal number and state. Waiting alerts take five seconds. Web Push and Webhook share the Waiting, Done and Failed switches. Each terminal sends at most one alert of each type every 30 seconds. Delivery is best effort without retries. Protect the server state file and backups because they contain the Webhook URL and push keys.

Use a public HTTPS endpoint on port 443 that accepts a JSON POST without redirects. Choose **JSON** for `{"event":"waiting","terminal":2,"text":"Deskway · #2 · waiting"}` or **JSON · msg_type / content.text** for `{"msg_type":"text","content":{"text":"Deskway · #2 · waiting"}}`. Other events are `done`, `failed` and `test`. Tests omit the terminal number.

## Program reports

The host answers [OSC 7501](https://www.superlogical.com/rex/docs/build/program-status)
queries and reads reports directly from live PTY output, even without a process match.
It uses the app, state and blocked reason. Message and title payloads from reports are
not published. Reported app names cannot change keyboard handling.

- Blocked records take priority over work. Finishing a child never completes its parent.
- Root reports, including idle, determine the task state until cleared. A Codex title can still
  flag a pending question while the task is running. A clear with an ID
  removes its subtree. A full terminal reset clears all records.
- Done means the turn ended. Error means it failed. A new shell prompt (OSC 133 A) or
  the last matched process exiting clears active work. Unread results remain until
  acknowledged or replaced. An idle report alone does not discard an unread root result.

Claude Code 2.1.295 and later requires a successful query. Some multiplexers and Windows
ConPTY versions can prevent replies from reaching the program.

## Fallback rules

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

The Claude Code preset recognizes rotating titles, a return to a known resting title after
work, and explicit permission and input notices. Codex uses the activity spinner, the explicit Agent turn complete notice after work, both
Action Required title frames and specific approval and question notifications. A stopped
Codex spinner alone clears the running indicator without confirming completion.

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
  output in the last ten seconds or has an active rule. The rule detaches when its last
  matching process leaves. An unread result can remain visible.
- On macOS and Linux, optional `version_dir` under `detect` matches the executable's parent
  directory suffix when the executable has a version name (for example `builder/versions/2.3.1`).
  Specify `builder/versions` with slash-separated components. The sampled name and resolved
  filename must match. An override keeping an existing process name inherits its version directory
  unless it supplies its own. An empty process list still disables the rule.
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
  `done`, `error` (failed result), or `idle`. A waiting transition can specify an optional
  `reason` of `permission`, `question` or `auth`. `idle`
  clears the displayed plugin state and omits `status` from the terminal row. An empty
  `detect.process` disables the rule. Files can be up to 256 KiB.
