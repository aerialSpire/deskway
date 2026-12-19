# AI clients

English · [简体中文](zh-Hans/ai-clients.md) · [繁體中文](zh-Hant/ai-clients.md) · [日本語](ja/ai-clients.md) · [Deutsch](de/ai-clients.md) · [Español](es/ai-clients.md) · [Português (Brasil)](pt-BR/ai-clients.md)

Deskway lets AI clients that speak the [Model Context Protocol](https://modelcontextprotocol.io)
use your computers as tools. They can look at the screen, use the mouse and keyboard,
run commands, read and write files, and open and quit apps. Works with Claude Code, Codex,
ChatGPT and other MCP clients.

Open **My devices → Add an AI client** and choose how the AI app connects.

| Choice | Where Deskway runs | What to copy |
|---|---|---|
| **Local install** · MCP over stdio | Install `deskway` on the computer running your AI client. It signs in as one of your account's devices. | **Copy install prompt** |
| **Remote connection** · MCP over HTTPS | Your Deskway server runs the client profile. An AI app that supports remote MCP connects directly over HTTPS. | **Copy MCP address** |

Codex supports both choices.

## Safeguards

A password change withdraws local and remote AI clients. After signing in with the new password, approve the clients again. Each computer checks the client grant and its local **Allow AI control** switch.

A local AI client signs in with its own device key. You approve it from a signed-in browser
by entering the 16-character code it displays. The server accepts new local AI sign-ins only
within 10 minutes after you click **Copy install prompt**. Remote applications use the browser
approval described below.

Approval alone does not give access to any computer. AI control is off for every computer until
you turn on **Allow AI control** for it in **My devices**, under **Permissions**, or in the AI card
of the computer's details page. Up to eight AI devices
can use a computer at once, alongside a person. The browser and host show who is connected.
In the host panel, **Disconnect** ends one AI session and **Stop AI control** ends all of them.
To enable control again, turn **Allow AI control** back on in the same place.
Each computer keeps its own record of AI activity. Read it on the computer's details page or
with the `audit_read` tool.

Administrator rights are a separate setting, **Allow administrator rights**. On Windows it
requires the signed-in user to be an administrator. On a Mac, each use has to be confirmed at the
Mac. Linux hosts run commands and file operations as the host user and refuse elevation.
On Linux, `run` and `proc_start` with a command use `$SHELL -lc`. An interactive `proc_start`
uses `$SHELL -l`. The default shell is `/bin/sh` when `SHELL` is unset. For commands, Deskway
appends the directories the host user's interactive shell adds to PATH. A login profile that
resets PATH, as Debian's does, drops them.

## Requirements

- For a local connection, the AI's machine runs Windows (x64 or ARM64), macOS (Apple silicon or
  Intel), or Linux (x64 or ARM64). On Linux, release binaries require glibc 2.35 or later, OpenSSL
  3.0, and CA certificates. Debian 12 and Ubuntu 22.04 or later provide these. Run `deskway` as
  your own user.
- Linux server releases include the AI client programs for Windows x64, macOS and Linux. A native Windows ARM64 program can be built separately. An administrator can
  supply their own files as described in [Self-hosting, step 5](self-hosting.md#5-ai-client-programs).
- The computers to be controlled run a current version of Deskway Host. A computer with an older
  version shows "This Deskway Host is too old for AI control. Update it to use AI control."

## Connect an AI client with a local install

1. In the browser, open **My devices** and choose **Add an AI client**.
2. Click **Copy install prompt** and paste the prompt into your AI client. Copying starts the 10-minute
   window for new AI sign-ins.
3. The AI client follows the prompt on its own. It downloads the `deskway` program for its
   system from your server, checks its SHA-256 hash and runs `deskway login`, which shows an approval
   code. It then adds `deskway mcp` as an MCP server.
4. When the request appears in the browser, paste or type the code into **Code shown by the AI
   client** to enable **Approve**.
5. In **My devices**, under **Permissions**, turn on **Allow AI control** for each computer the AI may use.

The connected client appears in **My devices** as **Local AI client**. For manual setup, choose
**Local install** and open **Connect by hand, without the prompt**. It lists the download for each
system and the commands described below.

## Connect a remote application

1. Open **My devices → Add an AI client → Remote connection** and click **Copy MCP address**.
   The HTTPS address ending in `/mcp` is the address to keep for future connections.
2. Enter that address in your AI app and start the connection there. The app opens a Deskway
   approval page in your browser for this sign-in only.
3. On the computer where you started the connection, use a browser signed in to Deskway. Check the application name and callback address before clicking **Approve**.
   If the page opens in a signed-out browser, use **Copy page link** to open it in a trusted
   browser on the same computer. Use **Cancel** to refuse access.

When the callback is a loopback address such as `127.0.0.1:3123` or `[::1]:3123`,
the browser sends the approval back to a program on the same computer as
the browser. Approve there only if you started the connection from that computer.

An approved application has one **Remote app · HTTPS** entry in **My devices**, even if you sign
in to it on several devices. Open its menu and choose **Remove** to end all its sign-ins. An account
can connect up to 32 remote applications. For server setup, see
[Self-hosting](self-hosting.md#remote-mcp).

### Connection progress and diagnostics

Open **My devices → Add an AI client → Remote connection** to see the latest attempt Deskway
recorded for your account. A signed-in browser visit to a live approval page starts the record.

| Progress | What Deskway recorded |
|---|---|
| Waiting for approval | A signed-in browser opened the approval page. |
| Approved | Deskway issued a sign-in code valid for two minutes. |
| Code expired | Deskway issued the code and the app did not exchange it in time. |
| Signed in | The app exchanged the code for a token. |
| Connected | Deskway received the app's first authenticated request to `/mcp`. |
| Cancelled, failed or request expired | Approval was cancelled, returned an error, or the approval request expired. |

Deskway cannot tell which computer opened the browser, whether a callback listener was running,
or whether the app discovered any tools. Progress lives in server memory and starts empty
after the server restarts.

**Copy diagnostics** includes the Deskway origin and MCP address, the stage, application name,
client and browser user agents, error code and explanation when available, callback host and
port, whether it is loopback, and timestamps in UTC. It excludes the approval link, request key,
callback path and query, authorization code, OAuth state, tokens, cookies, device keys, and
account password.

OAuth errors can include an `error_description` with the cause and what to check. For example,
an `invalid_request` can report that `resource` was sent more than once.

### Client setup notes

- **Codex, local.** After installing and signing in to Deskway, run
  `codex mcp add deskway -- /full/path/to/deskway mcp`.
- **Codex, remote.** Run `codex mcp add deskway --url https://desk.example.net/mcp`.
  To start sign-in again, run `codex mcp login deskway`.
- **Claude Code, remote.** Run
  `claude mcp add --transport http deskway https://desk.example.net/mcp`.
- **ChatGPT on the web.** Add a custom connector or app with the MCP address and OAuth. If
  asked how to register the client, choose dynamic client registration (DCR). Deskway does not
  yet work with ChatGPT's client metadata document (CIMD).

## Manual setup

In **Add an AI client → Local install**, open **Connect by hand, without the prompt**.
Download the file for your system from the server and verify its SHA-256. Save it in your user
folder as `deskway` (`deskway.exe` on Windows). On macOS and Linux, make it executable with
`chmod +x /full/path/to/deskway`. Click **Copy install prompt**, then use the full path to sign in
within 10 minutes:

```sh
/full/path/to/deskway login --server https://desk.example.net --user me --name "Local AI client"
```

The command prints an approval code and ends. Enter the code and approve the request in the
browser, then run `/full/path/to/deskway login --wait`, which ends once the request is approved.
Then add
`deskway mcp` to the application's MCP configuration, using its full path:

```json
{ "command": "/full/path/to/deskway", "args": ["mcp"] }
```

To confirm the setup, run `deskway computers`. It lists the account's computers and shows which
of them allow AI control.

## Commands

| Command | What it does |
|---|---|
| `deskway login URL --user NAME [--name NAME]` | Signs this machine in. Use the full pinned address for a [local server](self-hosting.md#local-mode). A browser approves the sign-in. |
| `deskway logout [--forget]` | Signs out. `--forget` also deletes the device key |
| `deskway mcp` | The MCP server an AI client starts (stdio) |
| `deskway gateway --listen IP:PORT` | Serves MCP over HTTP on loopback for remote AI clients |
| `deskway gateway --listen unix:PATH` | Serves MCP over HTTP on a private Unix socket on Linux and macOS |
| `deskway computers` | Lists the account's computers and where AI control is allowed |
| `deskway call COMPUTER TOOL [JSON]` | Makes one tool call, as an AI client would |

By default, AI clients using the same Deskway profile share one proxy and one link to each
computer in use. A gateway started with `--own-proxy` has its own proxy and its own links.

`deskway` keeps its sign-in in `%LOCALAPPDATA%\Deskway\cli` on Windows and
`~/Library/Application Support/Deskway/cli` on macOS. On Linux it uses
`$XDG_STATE_HOME/deskway/cli` when `XDG_STATE_HOME` is absolute, or `~/.local/state/deskway/cli`
otherwise. Set `DESKWAY_CLI_HOME` to use another folder. On Linux the state folder has mode
`0700` and `device.json` holds the unsealed device key with mode `0600`.

## Serve MCP over HTTP

Run the gateway for a remote MCP client that connects over HTTPS. Sign in and approve
`deskway` first, then start the gateway as the same user with the same profile:

```sh
deskway gateway --listen 127.0.0.1:8765
```

The gateway serves Streamable HTTP at `http://127.0.0.1:8765/mcp`. You can also listen on
`[::1]`. Every local process can reach this listener. Put an authenticating HTTPS server in
front of it before offering remote access and cap request bodies at 2 MiB before forwarding them.
Anyone who can reach the gateway can act as that approved Deskway AI client. For a fronting
server that preserves the public Host header, set `--public-host mcp.example.net` (include a
nondefault HTTPS port if used). If a caller sends an Origin header, its origin must match the
request's local HTTP or configured public HTTPS authority.

On Linux and macOS, a supervisor running as the same user can connect over a Unix socket:

```sh
mkdir -m 700 "$HOME/deskway-gateway"
deskway gateway --listen "unix:$HOME/deskway-gateway/mcp.sock" --own-proxy
```

Use an absolute socket path in an existing directory that belongs to the gateway user and has
no group or other permissions. The gateway creates the socket with mode `0600`. On macOS the
directory must also be free of extended access control lists. Send HTTP requests to `/mcp` over
the socket. Unix permissions control access, and the gateway does not check `Host` or `Origin`
on this listener. Windows does not offer the `unix:` form.

With `--own-proxy`, the gateway runs its own proxy in the same process. A supervisor must
spawn it with an stdin pipe and hold the only write end open for as long as it wants the
gateway to run. Closing the pipe or exiting stops the gateway. On Unix, `SIGTERM` and `SIGINT`
also stop it. The gateway removes its socket on orderly exit. Startup fails if the socket path
already exists. After a forced exit such as `SIGKILL`, the supervisor must confirm that the
gateway process has exited and remove the socket file before restarting it.
Use a separate profile if other Deskway clients need their shared proxy at the same time.

The gateway writes one readiness line to stderr when it begins serving HTTP. The form is
`Gateway listening at http://IP:PORT/mcp` for TCP, with the actual bound address and port, or
`Gateway listening at unix:PATH` for a Unix socket. A startup failure exits nonzero with an
error on stderr. If `deskway logout` clears the profile sign-in or the owned proxy cannot renew
it, the gateway releases its links and reports the error on stderr. It exits with status 3
when the sign-in is gone. After a forced
exit, its AI session ends when the computer detects the lost link.

The gateway serves MCP `2025-06-18` and `2025-11-25` with the initialization handshake and
`2026-07-28` with per-request metadata and `server/discover`. Requests are independent of
the HTTP connection and responses use JSON. The gateway offers `2025-11-25` to clients that
request the unsupported `2025-03-26` revision during initialization. Clients can use the
offered revision if they support it. The gateway supports one approved identity per process.
Use separate `DESKWAY_CLI_HOME` directories and processes for separate identities.

The HTTP gateway uses stateless requests. Requests through one profile share one caller.
Each `deskway mcp` connection has its own caller, even when it shares an AI device and proxy
with other windows.

The computer keeps an AI session while a tool call is awaiting its reply. That session ends
after 10 minutes without a tool call, tool reply or tunnel traffic. The shared proxy also
ends it when its last client disconnects or when you call `release`. The gateway offers
the same tool annotations as `deskway mcp`. Use stdio for `copy_to`, `copy_from`, and
`tunnel`, which use paths or ports on the machine running Deskway.

CLI usage and diagnostics, along with the gateway's JSON-RPC error messages and tool errors,
are in English.

### Remote call limits

- `--call-timeout-seconds` defaults to 240 seconds, including the time to connect to the
  computer. The proxy discards calls still queued at the deadline. A call already sent can
  take effect after the timeout. Check the outcome before trying again. The gateway never
  replays a call when the connection closes.
- `--max-result-chars` defaults to 150,000 characters of serialized tool result JSON. The
  minimum is 512 characters to allow room for a limit error. A larger result is refused in
  full. Ask for less where the tool supports it, or ask the gateway operator to raise the
  limit. The link to the computer still has its own 1 MiB message limit.

An HTTP POST can carry up to 2 MiB of JSON, including MCP request metadata. The gateway
handles up to 32 requests at once and returns HTTP `503` when all slots are in use.

All forwarded calls can spend time establishing or recovering a link. This table covers the
tools' own waits and outputs after that connection is ready.

| Tools | Time and result size |
|---|---|
| `computers`, `computer_info` | Directory and computer information return without a requested wait. The result grows with the number of computers or displays. |
| `release` | The proxy releases the link and returns a small acknowledgment. |
| `audit_read` | Reads the bounded audit log. A page can exceed the result limit. Lower `limit` and use `offset` to read on. |
| `screenshot` | Capture can wait up to 15 seconds. Base64 adds about one third to the JPEG size before its JSON fields. A detailed screenshot can exceed the limit. Ask for a smaller `max_width`. |
| `wait_for` | Can wait up to 60 seconds plus one more poll and capture. Returns a small status and timing result. |
| `click`, `move`, `drag`, `scroll`, `key`, `type` | Send input and return small acknowledgments. |
| `run`, `proc_read`, `proc_start` | `run` can wait up to 600 seconds and `proc_read` up to 30 seconds. Use a shorter `wait_ms`. `proc_start` waits briefly for initial output. Any of these can return large output. Redirect large output to a file and use `fs_read` in pieces. |
| `proc_write`, `proc_kill` | Send input to or stop a program. Writing can wait for the program to take input. Stopping waits up to five seconds for exit. Both return small results. |
| `proc_list`, `fs_list` | Program records and directory entries can exceed the result limit. List a smaller folder where possible. |
| `fs_read` | Reads up to 256 KiB per call. Text or base64 can exceed the result limit. Use a smaller `length` and continue from `next`. |
| `fs_stat`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` | Return small results in normal use. Filesystem time depends on the file, directory, and storage. Hashing reads the whole file and recursive deletion visits the tree. |
| `clipboard_get`, `clipboard_set` | Reading returns the clipboard text, which can exceed the result limit. Writing returns a small acknowledgment. |
| `windows`, `app_list`, `ui_tree` | Window, application and accessibility lists can exceed the limit. For `ui_tree`, ask for fewer levels or nodes. |
| `window_act`, `app_open`, `app_quit`, `ui_act` | Perform an action and return a small result in normal use. `app_quit` can wait up to five seconds. |
| `copy_to`, `copy_from`, `tunnel` | Available through stdio. |

## Reinstalling

Reinstall the local AI client only when a server upgrade changes the protocol version. In a
signed-in browser, open **My devices → Add an AI client**, then copy the install prompt and
give it to your AI again. Keep your sign-in and device key, and replace Deskway at its existing
path. If the running program locks the file, rename the old file in place (for example to
`deskway.old.exe`), then save the new one under the original name. The existing MCP entry
already points to that path. Install or reinstall only from a server you trust.

## Tools

For example, you can ask your AI client to:

- Copy Design.pdf from the office workstation to the Downloads folder on my MacBook.
- Open the image app on the office workstation and generate a blue mountain landscape.
- If your AI client supports scheduled tasks, ask it to tidy up yesterday's work notes on your MacBook every morning at 9.

The tools are defined in [`proto/tools.json`](../proto/tools.json). Each computer reports which
of them it supports. Linux hosts offer Computer, Commands and programs, Files, and Network
from the table below. On Linux, `computer_info` reports `os: "linux"`, an empty display list
and `signed_in: true` for the user running the host. The AI client can also use `copy_to`
and `copy_from` with a Linux host.

| Group | Tools |
|---|---|
| Computer | `computer_info`, `audit_read` |
| Screen | `screenshot`, `wait_for` |
| Mouse and keyboard | `click`, `move`, `drag`, `scroll`, `key`, `type` |
| Commands and programs | `run`, `proc_start`, `proc_write`, `proc_read`, `proc_kill`, `proc_list` |
| Deskway terminals | `terminal_list`, `terminal_read`, `terminal_write` |
| Files | `fs_list`, `fs_stat`, `fs_read`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` |
| Clipboard | `clipboard_get`, `clipboard_set` |
| Windows and apps | `windows`, `window_act`, `app_list`, `app_open`, `app_quit` |
| Accessibility tree | `ui_tree`, `ui_act` |
| Network | `tunnel` (reach a port on the computer's loopback from the AI's machine) |

`computers` reports the AI devices using each computer in `in_use_by`. Files and the clipboard
are shared. Each caller has its own latest screenshot. If another caller acts after your last
`screenshot`, `ui_tree` or `windows` call began, pointer and keyboard tools return
`screen_changed`. Take a new screenshot and decide again. Pointer tools always need a newer
`screenshot`, because their positions are its pixels. `window_act`, `ui_act`, `app_open`
and `app_quit` can still act on their named targets.

`proc_list` shows only retained programs started by AI clients. Each record has `started_by`
(the starter's name) and `mine` (whether you are using the same AI client device that started it).
Running programs also show `running_for` in seconds. Every AI client can read or stop any of
these programs.

Programs keep running when an AI session ends. A disconnect before a reply can leave a
sent call's outcome unknown. After reconnecting, check `proc_list` for programs you started
before repeating work. Use `proc_read` for output and the exit code. An offset past the end
returns empty text and the current end offset.

Deskway terminals are the ones people open in the Shell window or in the browser. Programs
started with `run` and `proc_start` are not among them. `terminal_list` shows each terminal
with the number and name people see. `terminal_read` returns its current screen or its output
from an offset and does not take it. `terminal_write` types into it, and the AI client holds the
terminal as a person's device does. If someone else has it open, the call returns `held` until
it passes `take`. That person then sees the terminal taken by the AI client and can take it back
the same way. If the holder typed in the last 10 seconds, `force` is needed as well. The tool
description asks AI clients to leave a terminal for 20 seconds after someone takes it from them.
A terminal is free again when the AI session ends. A locked computer refuses these tools, even
with Access while locked on.

## Troubleshooting

| Symptom | Check |
|---|---|
| Local login is refused right away | Click **Copy install prompt** again in **Add an AI client**. New local sign-ins are accepted for ten minutes after copying. |
| `timed out waiting for OAuth callback` | Check **Remote connection**. If approval succeeded and the code expired, start again from the app and approve on that computer in a signed-in browser. |
| `invalid_client` naming the client metadata document | The app identifies itself with a client metadata document (CIMD). Deskway couldn't fetch it, or it lists no callback Deskway accepts: `https`, `http://127.0.0.1` or `http://[::1]`. Callbacks on `localhost` are left out. If the app offers dynamic client registration (DCR), use that instead. |
| `invalid_request` with a repeated `resource` | Check `error_description`. The authorization request must send `resource` once, with the exact MCP address ending in `/mcp`. Remove a duplicate resource setting if the app added it automatically. |
| The SHA-256 doesn't match | Don't run the file. Download it again from the server; if it still differs, tell the server's administrator |
| `computers` lists a computer but calls are refused | Turn on **Allow AI control** for the computer in **My devices**, under **Permissions**. If someone stopped AI control at the computer, turn it on there again |
| `full` | The computer has eight AI sessions. Wait for one to finish or ask someone at the computer to disconnect one. |
| A tool is reported as unsupported | That computer does not offer the tool. Call `computers` to see which tools it lacks. |
| A file operation is denied | Check the workspace user's permissions on the path. |
