# Architecture

English · [简体中文](zh-Hans/architecture.md) · [繁體中文](zh-Hant/architecture.md)

This document describes how Deyrion is built and the rules that every change follows. For what
the product does, see [the overview](overview.md); for running it, see
[self-hosting](self-hosting.md).

Every change follows these rules:

- No patches. When a mechanism is replaced, it is deleted completely: its code, state,
  messages, documentation and tests. The replacement is a self-contained module with its own
  tests.
- Each problem is solved at the right layer, with the standard mechanism for it. The clipboard
  is modelled as clipboard state (RDP CLIPRDR), a session lives exactly as long as its peer
  connection (WebRTC), the video size is negotiated (H.264 level, MediaCapabilities), and
  keyboard state is synchronized (the RDP sync event). Where a signal exists, no heuristic is
  used instead.
- Every piece of state has a single source of truth, named below.
- Core modules (`session`, `clipboard`, `video`, `audio`, `input`, `transfer`, `power`, `signal`)
  contain no `#[cfg(target_os)]`. Platform differences live behind `platform::Platform`.
- There is a single protocol definition (`proto/`), with a version and capabilities. Tests check
  every side against it.


## Deyrion Shell and unified browser views

The registry owns each PTY, the replay buffer, the current attachment and any local pane
binding. Every local pane has its own bounded link and renderer. The Windows panel uses
the authenticated `TerminalPane` pipe, and macOS invokes the same driver in process.
The registry wakes a pane on release, or on expiry of a remote controller's transport-loss
reservation. The host UI persists split geometry and shell IDs with the registry incarnation,
and stores font and shortcut preferences in the interactive user's configuration. The WebView
holds output scrollback while its renderer is alive.

The Shell window embeds its own copy of the package (`host/src/ui/web`: `js/ui/terminal/shell/` and `shell.css`), kept as it
was when the host and the controller parted; the controller's (`web/static/js/ui/terminal/shell/`) changes on its own.
`workspace.js` owns tab and pane selection, focus, and confirmation. It composes the tab strip,
pane renderers, sidebar, drag previews, and settings. `layout.js` operates on opaque tab and
pane IDs and uses the source's terminal order. `card.js` also supplies the terminal rows of the
browser workspace's sidebar and search. `ui/terminal/terminal-groups.js` supplies group headings and actions.

`host/src/ui/terminal.js` starts the package with one source for this computer. `shell-bridge.js`
translates source operations to native messages. It binds all panes and schedules replay for the
visible panes first. Hidden panes replay one at a time when the visible panes finish, and
selecting a waiting pane starts its replay immediately. User-created shells, retries and
takeovers start immediately. The window supplies caption controls, saved state, clipboard access,
links, appearance, and installed fonts. The Shell and browser use the same translation function and merge the
shared texts with their own catalogs. The shared terminal emulator supplies the font, palette, Unicode support,
fitting and IME anchor for the Shell workspace and the browser's terminals.
Interactive PTYs advertise `COLORTERM=truecolor`. The initial foreground, background and cursor
colours come from the host's `design.css`. The host checks its reply defaults against the same tokens.
The browser's terminals and the local Shell share `--terminal-screen` for their emulator
and the space around it.

The browser workspace (`js/frames/workspace/`) opens in the page of **My computers**: `open.js` loads it with the
rest of the client. The workspace stays mounted while a page covers it. The app bar hosts the tab strip.
The resource tree and portrait routes use `models/place.js`. The landscape layout uses
`ui/terminal/shell/layout.js` for tab and split operations. `frames/workspace/views.js` supplies
non-terminal leaves, including screen walls, desktops, drive lists and independent folders.
The host accepts one manager channel and one content channel per connection. Folder views
share those request queues while retaining their own selection and history. The My devices
page renders AI permissions. Each computer's detail page owns its own activity record.
The installed app's Terminal shortcut opens the
workspace at `?terminals` in a window of its own, and `?computer=<id>` opens one computer's desktop. Browser history
holds one guard entry: Back closes what is open, then leaves for the page before.
The workspace owns its saved panes and group folding. The page-wide computer registry owns workspace links. The layout
(portrait or landscape) is the client's (`frames/app/layout.js` over `ui/window-title.js`): chosen from the window's
shape the first time, then changed only by the app bar's switch or the account menu, and kept in the same window through
resizing, reload and a trip to a computer. The landscape workspace and
portrait pages share the links, live panes and input. Each terminal ID
includes the computer and registry run. The registry gives each shell the smallest free
positive display number at creation. Requests and saved panes use the wire ID. The Shell and
controller tool use display numbers for keyboard selection through the sidebar's selection
path. The portrait page owns recent selections for its title switcher. It lists terminals on
the focused computer and uses home group order for terminals the window has yet to select.
A group ID includes the computer and outlives the run. A lost connection keeps its pane and last rendered
screen until the link returns. Putting a terminal back releases its attachment. The shared pane
renderer keeps each terminal's last picture while it remains listed. Reopening uses that picture
until the next output draws, and the portrait overview reads it through the workspace.
The Files view uses the terminal's connection in
either orientation. Browser Back dismisses one overlay or page at a time through `frames/app/state.js`.

`session/terminal-stream.js` opens a terminal over its computer's workspace link when its pane
or page first appears. The terminal lists render from the computer's snapshots, including
activity and output time. The registry starts each terminal's workspace at the actual launch
folder. The workspace supplies both the displayed folder and the folder group. On Windows it
follows valid local directory reports from the PTY. On macOS and Linux the registry samples the
local shell process's working directory once a second, including while the shell is quiet. Launch
folders use the physical path on those platforms so aliases such as `/tmp` and `/private/tmp`
agree with the sampler. An unreadable sample keeps the last folder. An explicit custom group
follows the terminal, and an exception to a folder rule ends when
the terminal changes folders. A terminal that changes groups joins after existing members. The
registry publishes the change through the same terminal presentation as a group edit and saves
only changes to saved positions. The stream requests 80 KiB of history, requests the retained history
when asked, and reopens the same shell after readmission. A shown landscape pane keeps its
attachment until closed. Portrait keeps its four most recent terminals attached when returning to
the list and releases the least recently used attachment on the fifth choice.
Workspace control requests time out after 30 seconds. Shell settings show a failure when a
read or change is unanswered.

`TerminalChannel` owns framing, credit and the channel's opening phase for the browser and
the native bridge. `ui/terminal/terminal-opening.js` draws the shared opening card from that phase
and the replay byte counts. The host keeps the emulator focusable and transparent until its
replay writes finish. `ui/terminal/touch-terminal.js` supplies reveal after the first drawn frame,
the keyboard sink, gestures, copy mode with held output, search, Compose and image sending.
Both browser surfaces use it and `ui/terminal/terminal-notices.js` for opening, failure actions and
loading earlier output. The remote session wraps them with session controls. The tool wraps them with Shell
tabs and panes in landscape and its own title and menu in portrait. Mouse input in a Shell pane
uses the native xterm controls and the Shell's context menu. The host Shell uses the native
bridge and full replay. `ui/floating-bar.js` owns the full-screen desktop toolbar's reveal tab and its delay.

The browser's terminals use `terminal-offers.js` to write live OSC 52 text to the controller
clipboard regardless of the computer's `here` mark. Only a failed write shows a Copy card.
Terminal Copy and remote desktop Paste offers
expire after eight seconds. Pointer entry, pressing the card, keyboard focus or a key
press restarts the timer. Expiration only dismisses the offer. Transfers keep their
own lifetime. Copying a path in the Files inspector briefly marks the button with a check.

Each browser peer takes one workspace slot. A desktop-capable host grants one desk lease
after admission. The lease owns desktop capture, audio, input, clipboard, privacy, the
indicator and keep-awake. Closing the desktop stops capture and reserves the seat for 30 seconds.
The peer continues to serve its terminal and file channels during seat changes. The browser keeps the Files
view and transfer strip mounted as it switches views. Capture updates carry the session and generation
through the platform and Windows agent, so the desk role can discard stale updates. Shell
presentation is produced from the PTY output scanner and published to the local pane and
authenticated control channel. The shell routes scanned signals to its status tracker and
pending file offers. Signaling and server state carry each terminal's status fields only.
The local Shell window receives the terminal registry's incarnation. The browser's terminal
list starts with a full revision and sends changed rows, removals, order and groups as needed. Both presentations carry the matched rule ID
while its program runs, independently of the rule's progress.

Each surface keeps its own list of folded groups. `terminal-groups.js` keeps the 256 most
recent folds per list, including groups absent from the current snapshot.

## Processes

| Platform | Processes |
|---|---|
| Windows | `DeskwayNet` (network service, low privilege): signaling, sessions, WebRTC, AI clients' tool calls. `Deskway` agent (SYSTEM, in the console session): the `Platform` implementation. User worker (`deskway-host worker`, as the person signed in at the console, started by the `Deskway` service): the ordinary workspace (browser Files, AI programs, files, clipboard text, apps and windows). The separate `DeskwayTerminals` service launches a `terminal-worker` as the same console user for browser and panel terminals. Admin worker (`worker --admin`, the same with the person's elevated token, only while administrator rights are allowed). Panel/tray started by the `Deskway` service as the user signed in at the console. |
| macOS | One process: everything, `Platform` and the workspace implemented in-process. |
| Linux | One host process, run as an ordinary user under systemd or in the foreground. It handles signaling, browser workspace sessions and AI sessions with its in-process workspace for commands, files and tunnels. An installed virtual desktop adds a supervisor process with Xvfb, Openbox, the input method and the Deyrion Shell under it. |
| Android | The app (`android/`, Kotlin) and the host program it starts from its native library folder, joined by a local socket. The program does the sign-in, sessions, terminals and files, the app what needs Android: screen capture, input, notifications and the permission screens. |
| AI client's machine | `deskway` (cli/): `login`, `mcp` for MCP over stdio, `gateway` for MCP over HTTP, and a proxy that holds the profile's sign-in and a link to each computer in use. Clients share the profile's proxy by default. A supervised gateway can own its proxy in-process. |

Each platform has exactly one process model. The network service uses `platform::Remote` to send
`Platform` calls to the agent process over IPC and receive platform events. The platform declaration
defines each replay slot and its owner separately from the dispatch guard. The proxy keeps the latest
call per slot and drops replay owned by desks that have ended before the next agent connects.

### Windows terminal lifetime

The terminal worker owns each ConPTY, its process job and up to 1 MiB of replay in memory.
It continues reading output while the network service is offline. The network service binds
through a dedicated authenticated pipe and checks the user SID, console session and sign-in
against the ordinary workspace. On reconnect it recovers IDs, labels and groups, rebuilds
presentation from replay and samples live programs again. A replay cannot issue input or
repeat file offers. Controllers must regain access and attach again.

The first upgrade from the original two services waits for all terminals to close.
The installer checks again after elevation. Leave the terminal list empty until it finishes.
Later upgrades replace the agent and network services while the terminal service continues
running. Four protected executable slots accommodate a supervisor, a live worker, an already
staged update and its replacement. The worker retires only when idle. The supervisor itself
changes on its next service start. A failed replacement of a trusted installation can restore
the previous program files and slot. This recovery is in memory during installation.

Explicit terminal termination, stopping the terminal service, switching accounts or console
users, signing out, uninstalling and rebooting can end the processes. The lifetime guarantee
does not extend to separate AI tool programs or to a crash of the terminal worker itself.

On installed Windows hosts, the signaling host combines the remote access switch with the
console user and the matching panel's UI pipe connection. Panel joins and departures use the
host control queue. Panel loss ends all remote sessions and discards offers, nonces, page bindings,
reservations and transfers. The gate also covers previews, vitals and remote audit reads. Switching
console users ends all remote sessions before the new user's panel is considered. A signed-in, locked
desktop remains reachable with its panel connected.

The agent service checks panel presence on the existing UI pipe, including before enrollment.
It starts the panel with the console user's token outside its jobs, tries up to three times, then
stops the services if the panel still cannot connect. The tray's confirmed Quit stops both services
before the panel exits.

## Shared crates (`crates/`)

The Rust programs form one Cargo workspace (`Cargo.toml` at the repository root, built into
`target/`).

```
wire/              wire types for the server and browser channels (serde), checked against
                   proto/messages.json; challenge.rs: every string either side signs or MACs,
                   the AI approval code; crypto.rs: SHA-256, hex and
                   randomness; contract.rs (tests, and the `contract` feature): the definition
                   and proto/vectors.json as contract tests read them
peer/              what a WebRTC peer needs whatever it is for: net.rs, the network paths (a
                   socket per local address, IPv4 + IPv6; the STUN address, stun.rs; TURN
                   relays, turn.rs; binding again on every ICE restart); state.rs, the
                   session's state machine, the same on both ends
server/            the Host and CLI's server address, pinned root bootstrap and native TLS
                   for HTTP and WebSockets
artifact/          third-party files Deyrion does not ship: each pinned by version, URL and SHA-256,
                   downloaded when first needed and checked before use
adb/               Android devices through the ADB server on loopback: its protocol, shell, files, apps,
                   UI tree and log, and a scrcpy-server client for the screen and input
wda/               iPhones, iPads and simulators through WebDriverAgent: its client, touch actions, UI
                   tree and pictures, and Apple's and go-ios's tools (simctl, devicectl, xcodebuild)
```

## Host modules (`host/src`)

```
main.rs            command line only
product.rs         the program's name as people see it (Deyrion Host), also for build.rs
icon.rs            the shared Deyrion phone-and-lens tiles and tray badges. build.rs
                   makes the Windows .ico, the mac-icon example draws the macOS iconset, and
                   the icon test writes and checks the browser and README PNGs
config.rs          the host's config (host.json) and its local server root (host-ca.pem);
                   private writes
local_server.rs    desktop hub's saved ports, server child, first setup and self-enrollment
kept.rs            child lifetime and restart backoff for the Windows services and desktop hub
discovery.rs       on-demand mDNS browsing with mdns-sd and mapping advertisements to pinned
                   server addresses. The Host panel and signaling own their browse lifetimes.
settings.rs        what the panel asks (PanelRequest) and the settings the host carries out:
                   saved first, then applied (keep-awake, language, the signaling host)
i18n.rs            the host and shared catalogs (docs/i18n.md) and the language in use
display.rs         the displays attached (the wire's Display), the one to capture
auth/              computer key, the devices' switches and the update queue (enrollment.rs), AI
                   grants and local Stop (ai.rs), page admission (offers.rs), and the MCP transport
                   key (mod.rs).
devices/           the devices this host provides besides itself (Devices this host provides)
  mod.rs           trait Provider (one way of reaching devices), Proxied (one device: its Platform,
                   Workspace, tools and caps) and the registry of all of them
  ids.rs           their opaque ids, derived with a secret only this host has
  workspace.rs     what phones' workspaces share: the one window, element tree and log shapes
  android/         over ADB: registry.rs (which connections are which phone), screen.rs and capture.rs
                   (scrcpy-server's H.264, passed on as is), input.rs, clipboard.rs, workspace.rs, cli.rs
  ios/             over WebDriverAgent: discover.rs, link.rs (its life while it is used), screen.rs,
                   capture.rs and pictures.rs (through the host's video pipeline), input.rs and queue.rs,
                   workspace.rs, files.rs, simulators.rs (virtual_devices), config.rs, cli.rs
platform/
  features.rs      the host's feature set selects seats, capabilities and tools
  linux.rs         host commands, operating-system signals, and per-user state directory
  linux/lock.rs    the running host's process id in its lock file, and the signal sent to it
  linux/file_metadata.rs Linux no-replace rename and procfs file handles
  linux/programs.rs process setup and enumeration on Linux
  linux/desk.rs     what the desk and the AI tools take from a Linux computer's virtual desktop
  linux/apps.rs, elements.rs  its windows, apps (EWMH, .desktop files) and controls (AT-SPI)
  linux/desktop/    the optional virtual desktop: Xvfb, Openbox, the input method and the Deyrion
                    Shell under one supervisor (`supervise`), capture, input and clipboard over X11
  linux/desktop/shell/  the Shell (`deskway-host desktop shell`): Dock, app and window search
  android/         this phone when the Deyrion app runs the host: bridge.rs and link.rs (messages to
                   and from the app), device.rs (its Platform), workspace.rs, selftest.rs
  unix/programs.rs  login shell, process groups and pseudo-terminals on Linux and macOS
  unix/file_metadata.rs Unix ownership, mode, modification time and partial files
  macos/file_metadata.rs Darwin file handles, stored names and no-replace rename
  mod.rs           trait Platform + PlatformEvent (and Call, what crosses the agent pipe);
                   Local (in this process); Remote (agent pipe proxy, Windows)
  windows/         capture (DXGI), encoder (MF), system sound (WASAPI loopback), input (SendInput), clipboard (owner window,
                   delayed rendering) and dib (its bitmaps), power (PowerCreateRequest),
                   displays (WM_DISPLAYCHANGE, QueryDisplayConfig ids), desktop (input
                   desktop, lock), ui (window glue, the border), known folders, system language
  macos/           ScreenCaptureKit, VideoToolbox, CGEvent, NSPasteboard (data provider),
                   IOPM, CGDisplay reconfiguration callback, ui (AppKit window glue, login
                   item, permissions), system language
session/
  mod.rs           the driver every session has, whatever controls the computer: one peer
                   connection and its network paths (peer::net), one answer per epoch and ICE
                   restarts on the same connection, the state machine (peer::state) and its
                   deadlines, the greeting on the control channel, the end; trait Role for
                   what the session is for
  browser.rs       the authenticated browser peer and its workspace and desktop dispatch
  desk.rs          the optional desktop lease with capture, sound, input and clipboard on
                   control, move and file
  desk/            channels.rs: those channels' messages, read once and routed; rate.rs and rate/:
                   the send rate (video budget, probing, encoding waits while the queue is
                   full, what the browser is told); media.rs: the picture's track (payload,
                   mid, keyframes); audio.rs: the sound track (payload, mid, sample clock)
                   and the capture decision
  data.rs          workspace dispatch for the browser peer
  asked.rs         a channel that answers one request after another, on a worker
  inspect.rs       a browser's requests about a device beside its screen, on asked.rs
  file_manager.rs  bounded request dispatch for indexed listings and jobs
  file_transfer.rs admitted page's transfer record and shared download pump for regular and ranged reads
  credit.rs        byte credit shared by terminal and file transfers
  terminal.rs      one PTY attachment's protocol, credit and resize over a transport port
  terminal/        registry.rs: PTYs, browser and local holders, attachment IDs, pane bindings and transport-loss grace;
                   sampler.rs: sampling of PTY processes and live working directories;
                   osc.rs: VT boundaries, colour queries, palette and text attributes;
                   replay.rs: bounded recent output; local.rs: the bounded local stream runner
  ai.rs            the AI role, an AI client's deskway: control and ai channels (MCP in
                   frames, wire::mcp), no media. Decides when the AI session is idle
mcp/               an AI session's MCP requests, answered off the session thread: mod.rs
                   (JSON-RPC, Facts: what the AI side knows of this computer, kept by the
                   host), screen.rs (AI actions and what each caller has seen), gate.rs (the one checkpoint: Access, Granted, the rules, the audit records)
tools/             the tools of proto/tools.json: mod.rs registers them by group (base, work, terminal,
                   screen, apps, mobile, simulators), one module per area
workspace/         commands and files as the workspace user: mod.rs (Op, Workspace and errors),
                   local.rs (in this process), procs.rs (programs and retained output), files.rs
                   (the AI file tools), files/engine.rs (native name encoding, entry metadata and
                   the one filesystem error mapping), files/manager.rs (lease-scoped indexes,
                   search and open content),
                   files/transfer.rs (staged writes, streaming reads and partial cleanup),
                   desktop.rs (DesktopOp), remote.rs (Windows user worker pipe)
audit.rs           what AI clients did here: JSON lines, appended only, bounded
video/             capture loop (Pipeline: commands, capture, encode step), encoder choice,
                   size from viewer constraints
audio/             command-driven system sound capture, stereo PCM resampling and Opus encoding
input/             injector, key state, lock/modifier sync, key maps (full USB HID tables)
clipboard/         shared clipboard state machine (pure logic), format model, PNG (image.rs)
transfer/          file transfer (ids, offers, chunks) on the file channel
power.rs           keep-awake policy
signal.rs          server connection and host status. signal/registry.rs owns a desk seat, one for this
                   computer and one for each device it provides. signal/seats.rs and
                   signal/workspaces.rs provide the bounded registries for AI devices and browser
                   pages. signal/alive.rs notices a server that went silent.
vitals.rs          startup hardware and a short-lived worker for requested CPU, RAM and disk samples
wake.rs            channel senders that wake the receiving thread's poller
service/           Windows services, agent, IPC; the machine-wide folder; worker.rs, the user,
                   admin and terminal workers (their keys, their pipes, reconnecting)
ui/                tray, panel, indicator and terminal window (mod.rs, indicator.rs, terminal.rs), the panel's backend:
                   the network service over its pipe (service.rs, Windows) or the host in
                   this process (inprocess.rs, macOS); installer window (setup.rs); the
                   pages, and what they share, put in at markers like design.css: page.js
                   (texts, messages, elements made from text) and lang.js (the language menu)
```

The panel's state is the host's `signal::Status`, combined with the backend's own facts (whether
the computer is signed in, how it starts, the Mac's permissions). Every setting the panel changes
is a `settings::PanelRequest`, which the process running the host carries out in
`settings::Settings`. The controlling browser's clipboard switch and an administrator's edits to
host.json also arrive there.
Opening the panel creates its WebView and renders the current state. Closing the panel leaves the
host and tray running and releases the WebView after five minutes. The in-session indicator follows
the host's status independently.

### Devices this host provides

A provider watches for devices on its own threads and reports each as a `Proxied`: an opaque id, the
name and form, whether it can be used, and, while it can, its `Platform` and `Workspace`. Everything
above those two traits is the computer's own code: a phone's session, desk seat, gate, tools, clipboard
state and audit are the ones a computer has. A provider adds no message, rule or tool of its own.

The registry (`devices::Devices`) joins the providers' lists for `status.proxied` and starts nothing.
Who may open a device is decided outside it: the server lists only devices turned on, and the host
enforces each device's signed switch (docs/devices.md, Access). What identifies a device physically
stays in the host. The third-party programs and files a provider uses come through `crates/artifact`.

The platform selects the host feature set once at startup. It defines the signaling hello's
capabilities and AI tool names, which seats can be admitted, and the tool table consulted by the
MCP gate. Every host offers the base tools. A workspace adds work tools, including loopback
tunnels, and a desktop adds desktop tools. Desktop hosts supply a `Platform` and the picture role.
`host/build.rs` sets `desktop_host` for Windows and macOS, whose own desktop the host shows and which
have its panel and tray, and `desktop_tools` for those and Linux, where windows, apps and controls
come with the virtual desktop. The browser offers desktop control
according to the live hello's `desk` capability. Linux, macOS and Windows offer `workspace`
(terminals and files) through the ordinary user's workspace; view-only hosts omit it. With
`desk` and `workspace`, terminals can be handed between the browser and the computer. The host status reports why a browser workspace is
unavailable. The workspace says the refusal in the tool's place (`frames/workspace/notice.js`). A signaling refusal
logs the session ID and reason.

The Windows user worker owns the file manager's indexes, search state and open content.
The network process dispatches bounded requests on the existing worker pipe under the browser
lease. File reads use the same credit and SHA-256 checks as regular downloads. A page bridges
verified file transfers to the existing service worker under `/__deskway_file/v1/`. These
responses bypass the shell cache. Reusable media URLs are scoped to the page that registered
them. Attachment and PDF navigation use one-shot tokens, and attachments hold the final chunk
until verification. The service worker receives bytes from the page over a message port.
Every authenticated browser page uses one of 16 workspace slots. Connecting sessions count.
A page can replace its own session by proving the same login and page handle. Linux accepts
the browser SDP with inactive media. AI sessions use their own admission slots and proofs.

The workspace role runs one file manager request and one transfer per session at a time, with at
most two filesystem workers across the host. Before calling the workspace a worker checks the
session's admission in the terminal registry. If the file manager channel closes, the host keeps
the workspace's file manager and the browser reopens the channel at the current folder. The workspace
resolves the directory on the first page, selects each sorted page with bounded memory and applies
filesystem changes.
The browser uses the returned path and cursor for successive pages. The AI listing scans
until it has up to 2,000 readable entries, with its own `more` field. The browser workspace
checks access before describing each page entry and before each transfer filesystem step.
A transfer holds one worker slot so a second slot can service file manager requests. Its channel
and receiver credit limit the amount of transfer data competing with terminal and file manager
traffic. On Windows, the ordinary user worker owns file handles and the terminal worker owns ConPTY. File contents and PTY output notices carry up to one frame.
Publishing an upload waits up to five seconds under the registry guard for its reply. An
unanswered publish fails the transfer as unconfirmed and releases the guard. The Windows foreground host
uses the same filesystem and ConPTY code in-process. On macOS and Linux the workspace uses
the shared Unix PTY and filesystem metadata code.
The host keeps the current transfer record and final reply in memory by authenticated login
and page handle. A new channel takes over the same record after the prior
worker returns it. The workspace owns the staged upload, its write position, and the pinned
download source and original metadata. The browser's session view owns its list, local source
and destination, and the offsets and incremental digests used to resume. The browser hashes
SHA-256 blocks incrementally as it sends or writes each chunk. Web Crypto's digest API takes
the entire input.

The host's terminal registry owns each PTY and its replay by terminal ID. A browser session
can open up to 32 terminal channels. Each PTY has one attachment at a time. A person can choose a
held terminal, and input within ten seconds of the choice requires confirmation. The registry
records input with the attachment. Taking a terminal revokes its attachment ID and wakes the
displaced driver. Each attachment uses
a fresh stream with its own input queue and credit. The process that owns a PTY uses a
blocking reader to deliver output followed by exit.
The registry scans each read before handing it to the attachment. It removes answered colour
queries from the bytes that reach the emulator and replay. Replies use the PTY input writer
without using attachment credit, including while detached. Presentation events follow the
corresponding output bytes. Replay uses the same VT scanner to recover state at its starting cut.
Windows sends those events as notices over the workspace pipe with bounded frame credit. A local
workspace uses a bounded channel. The same attachment driver serves the browser's data channel
and a local stream, and their renderers share a credit and replay client. On Windows the
local stream has a dedicated connection on the UI pipe. macOS connects inside the host
process. One registry thread drains detached PTYs while waiting for events or the earliest
idle deadline. Both the local stream and the registry work independently of signaling. Host
status reports each terminal's creation, attachment and last holder, including whether that
holder was the window at the computer. The registry drops a shell,
its jobs and its replay when it closes,
and drops all of them when the host stops or its workspace user changes. The signaling
host processes queued workspace transitions before judging offers. A lock detaches local
panes and pauses a browser's workspace until the terminal registry holds a verified unlock
for its authenticated login. The registry keeps unlocks in memory for the current lock and
workspace user, shares them across pages and connections of the login, and clears them on
workspace transitions, loss of login authority, remote access off, or host stop. Duplicate
lock reports keep the same workspace revision. A password check can complete only against
the same revision, admitted session and live locked sign-in. The workspace checks the live
console state before attached output, input and filesystem calls. Linux has no workspace lock.

- Windows uses WTS session notifications for console lock and sign-in changes. The user worker
  checks for secure prompts when activity begins and every 100 ms while it is answering a
  request, has an attached Terminal or Files session, or holds an open browser PTY, upload, or
  download. Ending activity never changes the desktop check. While idle, a blocked desktop
  is rechecked once a second until it clears, then polling stops. If WTS registration fails,
  the worker polls continuously. Browser workspace operations check the live desktop state at access.
  A temporarily detached console has no active console session ID. The worker checks its own
  WTS logon identity and reports it locked during detachment. Logoff or a switch to another
  console session ends the old workspace, including its shell, replay and transfer record.
  The network service resolves the account name and domain from the worker's authenticated
  pipe identity with `LookupAccountSidW`. The foreground host uses its process identity and
  local workspace state. The verifier checks the locked sign-in before and after `LogonUserW`
  and checks the returned token's SID. The workspace sends the locked status immediately and
  retries a missing account every 250 ms.
- macOS reads `CGSessionCopyCurrentDictionary` when the workspace watch starts, on distributed
  lock and unlock notifications, on NSWorkspace session activation and deactivation, and at
  workspace access. A marked lock requires a password at `CGSSessionScreenLockedTime`, or
  immediately if the time is absent. A one-shot timer rechecks the screen at the deadline.
  Wake and system clock changes recheck it and reschedule the timer. Invalid lock values
  make access fail closed. Lock and unlock notifications preserve transitions even when the
  screen has changed again. `kCGSSessionOnConsoleKey` reports whether the app's session is on
  the console. Switching away leaves that app without a workspace user. Logging out stops the
  app and its workspace. These checks are independent of capture.

The Linux host keeps its state in `$XDG_STATE_HOME/deskway` or `~/.local/state/deskway`.
Starting or enrolling the host takes the same exclusive `host.lock` for that state directory.
Headless enrollment prompts for the account password, saves the sign-in and exits.
A separate `host-config.lock` serializes config updates across the Host and settings commands.
SIGTERM and SIGINT enter the signaling host's normal quit path. `deskway-host stop-ai` sends
SIGUSR1 to the process recorded in the held lock file, whatever the saved switch says. The signal thread delivers `Control::StopAi` and the command
checks the saved enrollment in `host.json`. When the command owns the lock itself, it stops the saved AI switch
through `auth`. Linux uses str0m's dimpl DTLS implementation with system OpenSSL for
cryptography and the existing native-tls stack for HTTPS and WebSockets.

### `platform::Platform`

The trait offers the capabilities a session needs, at the level at which a session uses them:

- `video`: start and stop, keyframe, bitrate, viewer constraints, display choice. It produces
  encoded frames, the cursor shape and position, and `CaptureAvailable(bool)`.
- `audio` starts and stops system sound capture for the session holding the computer.
  `video_stop` stops audio as well. The capture thread emits Opus packets timestamped in
  48 kHz samples. Silence sends no packets and the sample clock advances with elapsed time.
  On Windows the SYSTEM agent opens the console session's default render endpoint and
  follows default-device changes. On macOS the host updates the existing ScreenCaptureKit
  stream's configuration and encodes its audio output on the audio thread.
- `input`: key (by position), button, move (absolute or relative), wheel, text, character with
  layout, synchronizing locks and modifiers, releasing everything. It reports the layout's labels
  (`LayoutChanged`).
- `clipboard`: announcing formats (delayed rendering), answering a render request, reading a
  format. It reports `ClipboardChanged(FormatList)` and `ClipboardRender { gen, format }`.
- `files`: receiving into Downloads, offering copied files.
- `displays`: listing them, and `DisplaysChanged` from the OS event (`WM_DISPLAYCHANGE`, or
  Quartz's reconfiguration callback). Each display is identified by a stable id: the hash of the
  monitor's `QueryDisplayConfig` device path on Windows, and the display UUID on macOS.
- `desktop`: locking, and the input desktop (on Windows the input desktop itself; on macOS the
  session's lock state).
- `language`: the language of notes shown at the computer.
- `sync_server_root`: the Windows agent applies browser trust for its own hub and reports an
  error through `ServerRootSynced`.

Keep-awake is not a `Platform` call. `power.rs` is called by the process that knows the reason
for it (for the setting, the always-running part; for a session, `Local`), and each of these
holds its own native request.

Every session action carries its session ID. `Local` checks which session holds the desk and
which AI sessions are admitted. The desk holder may send capture, input, audio, clipboard and
file calls. AI sessions may send input calls only. The check prevents late actions by an ended
session from reaching its successor. Calls about the whole computer, such as previews and
language, have no session ID.

There are two implementations:

- `platform::Local` runs in-process. It builds shared pipelines (`video/`, `input/`,
  `clipboard/`) on top of the native pieces in `platform/windows` or `platform/macos`. The macOS
  app and the Windows agent use it.
- `platform::Remote` (in the Windows network service) implements the same trait over the IPC
  pipe. Calls and events are each a single generic enum; the agent runs `Local` and serves them.

The workspace file engine centralizes native name validation, directory enumeration, file identity,
streamed reads and hashing, staged publication, rename, and removal. Browser jobs keep pinned
directory chains and revalidate conflict choices before changing the file system. The Windows
user worker owns the pins, staged files, archive streams and edit revisions. The network process
forwards bounded requests and drops lease resources on disconnect.

The managed file channels reuse transfer framing, credit, and SHA-256. Archive downloads produce
a forward-only Stored stream with a bounded queue. Named ZIP creation and extraction write privately
until publication. Extraction rejects link and special entries, path traversal, duplicate destinations,
and incompatible archive metadata. Text edits retain the displaced version during replacement and
verify both revisions before disposing of it. The browser relays regular files and empty folders
through a second admitted session. Destination backpressure controls the relay reader on the source.


## The AI client (`cli/src`)

```
main.rs            the commands: login, logout, mcp, gateway, proxy, devices, call and its short
                   forms (screenshot, run, open, install, type, key, copy-to, copy-from)
account.rs         new clients: a browser opens the sign-in window and approves after
                   the operator enters the key-bound code (code-v3); approved clients sign in with their key
keys/              the device key (the system's key store where there is one)
store.rs           what it keeps on this machine, in a folder only its user reads
mcp.rs             the shared MCP tool list from proto/tools.json and tool dispatch
stdio.rs           line-delimited MCP for `deskway mcp`
gateway.rs         Streamable HTTP for `deskway gateway`: loopback with Host and Origin checks,
                   private Unix sockets, version handling, and remote call limits
proxy_client.rs    a persistent connection to the profile's proxy, reused across MCP requests
proxy.rs           the shared or gateway-owned proxy: the signaling socket, the account's devices
                   and which one a name means, where this machine is (peer::here), one link per
                   computer in use (its devices' calls go over it)
link.rs            one connection to one computer: offer signed with the device key, the
                   computer's signed answer checked against its pinned key, MCP in frames
os.rs              per-platform state files, detaching the shared proxy, gateway sockets and shutdown
copy.rs            copy_to and copy_from, done on this side for any device with the file tools
```

## AI control

AI clients (Claude Code, Claude Desktop, Cursor and other MCP clients) use a Deyrion computer as
a resource: they can see the screen, operate the interface, run commands, read and write files,
and start and stop programs. The security rules are in [security.md](security.md) ("Devices",
"AI clients at the computer"), and the messages in [protocol.md](protocol.md) ("AI sessions").
Setup is described in [ai-clients.md](ai-clients.md).

The design follows these principles:

- An AI client is a controller, just like a browser. Its `deskway` profile holds a device key
  and goes through the same end-to-end checks. With remote MCP enabled, the server runs
  the profiles for approved remote applications and holds their keys.
- The computer is the authority on tools: it implements and checks them, and it reports which
  ones it has. `deskway` does only what belongs on the AI client's machine (choosing the
  computer, sharing one connection, `copy_to`/`copy_from`). The server contains no tool code.
- An AI client cannot widen its own rights. Allowing AI on a device, raising its level (a computer's
  Full carries administrator rights, a field of its own in the switch) and approving clients all require a browser's signature. Narrowing rights (Stop, switching AI off,
  removing a client) requires no proof.
- Safety comes from visibility (the indicator and the page), the ability to stop the AI (Stop),
  auditing (the computer's audit log) and removal. There is no per-call confirmation and no
  keyword list.
- AI and a person control the computer side by side. Programs an AI client starts are ordinary
  programs of the computer and outlive its session.

### Topology

By default, clients of a profile share the proxy and one link per computer as shown below.
A gateway started with `--own-proxy` has its own in-process proxy and links.

```
MCP client window 1 -stdio-> deskway mcp -+
MCP client window 2 -stdio-> deskway mcp -+-127.0.0.1-> deskway proxy (one per profile)
HTTP client -HTTP-> deskway gateway -----+
                                                          | signaling /ws/client (login cookie)
                                                          | one WebRTC connection per computer:
                                                          |   "control", "ai", "tunnel:<port>"
                                                          v
DeskwayNet (Windows) / the app (macOS) / deskway-host (Linux)
   session (ai role) -> mcp (gate) -> tools -> Platform (screenshots, input)
                                           +-> Workspace (programs, files, clipboard text, apps;
                                               on Windows in the user worker)
```

### Identity

The server owns the account roster, controller logins, computer enrollment records and per-computer update queues. Browsers and computers sign in with the account password. The browser derives its account keys and binds them to its login and epoch. Removing a login in **My devices** closes its sessions. AI clients require approval in a signed-in browser. Each computer stores only its own derived key. Controller sessions use mutual SDP proofs under that key. AI clients retain their own P-256 identities. The server routes by authenticated login and each computer enforces its grants and local switches.

### The remote access switch

The Host keeps `remote_access` in its `host.json`. On Windows the service's copy is machine-wide and
enabling requires administrator approval. On macOS the switch is in the Host panel. On Linux the
user running the Host can run `deskway-host remote-access on` from the computer. The confirmation
at sign-in sets the switch, and existing sign-ins without the field keep remote access enabled.

Turning the switch off closes admission, clears page bindings and ends all remote sessions with `remote_off`. It
stops programs started by AI clients and leaves the terminals running. The Host reports the switch in `status`
(`remote_off`), so the server drops its previews and the device list says so. While either this switch or the
device's browser switch is off, browsers get no previews, load, terminal list or notifications from the computer. The Windows admin worker
runs only while both remote access and the AI administrator setting allow it.

### Rules the server enforces

An AI client's login may use only `GET /api/me`, `GET /api/devices`,
logout and the signaling socket, and on the socket only what a session needs.
Its offers must use the `ai-v3` signature with its approved P-256 key
(`internal/server/auth.go`, `signaling.go`).

### The local proxy

By default the first `deskway mcp` or `deskway gateway` starts `deskway proxy` (`cli/src/proxy.rs`), which
every MCP client using that state directory shares as one AI device. The proxy holds the
sign-in, the signaling socket and one link for each computer in use (`link.rs`). It listens on
127.0.0.1, at the port recorded in `proxy.json` together with an access token (a file only this
user can read). Both transports number their proxy requests on a persistent connection.
The proxy adds an opaque caller ID to every forwarded call and tells the host when a caller
leaves. Each stdio connection has its own identity. The gateway uses stateless HTTP, so
requests through the same profile share one HTTP caller. Calls can overlap on either transport. When the last proxy client
disconnects, the proxy releases every computer at once, and after 10 minutes with no client
and no call it exits. A newly started MCP process replaces a proxy that speaks a different
protocol version.

`deskway gateway --own-proxy` runs the same proxy loop in the gateway process and submits calls
directly to its request queue. The owned proxy has no local network listener or `proxy.json`.
The supervisor keeps the write end of the gateway's stdin pipe, whose EOF requests shutdown.
On Linux and macOS, a signal waiter also requests shutdown on `SIGTERM` and `SIGINT`.
Orderly shutdown gives active links time to send goodbyes. Process exit closes every link socket,
including on `SIGKILL`. The host ends a link lost abruptly through its existing peer liveness rules.
The saved profile sign-in governs the owned proxy's lifetime. Clearing it with `deskway logout`
or failing to renew it releases the links and makes the gateway exit nonzero with an error.
For Unix sockets, the gateway removes its socket on orderly exit. If the path already exists,
startup fails. After a forced exit, the supervisor confirms the process is gone and removes its
socket before restarting.

### The channel

An AI session has no media. The `control` channel carries hello and end, and the `ai` channel
carries MCP JSON-RPC messages of at most 1 MiB each, sent in 64 KB fragments (`wire::mcp`, queued
by `peer::outbox`). A `tunnel:<port>` channel carries one TCP connection to a loopback port of
the computer that this session's `tunnel` call allowed (`peer::pipe`, `tools/tunnel.rs`).
`session/ai.rs` keeps the session open while any tool call is awaiting its reply. It ends the session
with `idle` after 10 minutes without a tool call, tool reply or tunnel traffic. The proxy
reconnects on the next call. If a link ends before a sent call is answered, its error says the
call may have taken effect.

### The desk seat and AI sessions

A computer admits up to eight AI devices alongside its desk seat and workspace sessions.
Connecting sessions count toward the limit. A device can replace its own session at capacity.
A ninth device receives `full`. Offers with media are refused.

The status reports `holder`, `ai_sessions` and `workspaces`. The device list shows AI session
names and start times in `ai.sessions` alongside the desk `controller`. The panel can disconnect
individual AI sessions. Local Stop ends them all and issues a fresh resume nonce. Every signed
enable includes the current nonce. The panel reports a failed Stop save and retries it when
status changes. Auto-lock follows the desk seat and the AI keep-awake policy stays active
while at least one AI session is admitted.

### Shared desktop input

The person and AI use separate hands (`input::Hand`). The AI callers share one hand and
`mcp::screen` serializes AI pointer and keyboard calls through the platform's input confirmation.
The platform accepts input only from the AI sessions that may act now. When one leaves, is paused
or loses the level for it, the platform releases what the AI hand holds, drops the rest of its
call and answers that not all of it was done (`platform::AiHand`). The person's input bypasses
the MCP lock. A key held by both hands is
released when both let go. `sync` comes from the person's browser. The platform drops AI input
at injection on a secure desktop such as the lock screen or UAC.

An MCP caller has its own screenshot and a position in the host's action counter. A successful
`screenshot`, `ui_tree` or `windows` marks the moment before its read began. Before its first
look a caller counts from its first tool call. If another caller has acted since that point,
the next pointer or keyboard action returns `screen_changed` without sending input. Positions are
pixels of a screenshot, so pointer actions accept only a newer `screenshot`. Named-target
actions (`window_act`, `ui_act`, `app_open`, `app_quit`) can proceed regardless of the caller's
last look and count for everyone else. The host drops a caller's view when its proxy connection
or AI session ends.

### MCP and tools

`proto/tools.json` is the single definition of the tools (name, `screen`: `none | read | act`,
`needs_user`, `level`: `view | basic | full`, `devices`: `computers | phones | hosts` where a tool is
only for those, arguments and MCP annotations). `crates/wire` reads it at build time, and the
shared MCP server answers `tools/list` before any request reaches a computer. The host implements its tools in
`host/src/tools` and reports its list in its hello (`tools`, which the server keeps in
`Device.tools`). The proxy answers `unsupported` for a tool that a device lacks, and
`devices` lists the `missing_tools` that fit its kind. The client catalog adds `devices`, `release`,
`copy_to` and `copy_from` (which transfer 256 KiB pieces through `fs_write`/`fs_read`, then run
`fs_hash` on both ends), and `tunnel_list` and `tunnel_close` for the listeners its link keeps. The
shared MCP server uses the catalog's `local_only` flag to exclude `copy_to`, `copy_from`, `tunnel`,
`tunnel_list` and `tunnel_close` from HTTP discovery and dispatch.

The tools are `device_info`, `audit_read`, `screenshot`, `wait_for`; input (`click`, `move`,
`drag`, `gesture`, `scroll`, `key`, `type`, with coordinates in the pixels of the last screenshot);
programs (`run`, `proc_start` in a terminal, `proc_write`, `proc_read`, `proc_kill`,
`proc_list`); Deyrion terminals (`terminal_list`, `terminal_read`, `terminal_write`,
`terminal_open`, `terminal_rename`, `terminal_close`); files (`fs_list`, `fs_stat`, `fs_read`,
`fs_write`, `fs_hash`, `fs_move`, `fs_delete`); clipboard text (`clipboard_get`,
`clipboard_set`); `tunnel`; apps and windows (`windows`, `window_act`,
`app_list`, `app_open`, `app_quit`); controls (`ui_tree`, `ui_act`); for phones `app_install`,
`app_uninstall`, `logs` and `notifications`; and `virtual_devices` for a Mac's simulators. The table
in [AI clients](ai-clients.md#tools) says which devices have which. On Windows the session
requires a user signed in at the console and their panel connected.

The terminal tools reach the terminal registry through `AiTerminals` (`tools/terminal.rs`).
An AI session is a holder like a browser session or a local pane, named to people as its
client, and the registry's take rules apply unchanged: `terminal_write` returns, takes with
`take` or forces with `force`, and so does `terminal_close` before it ends the shell.
`terminal_open` attaches to a new terminal, which outlives the AI session like any other.
Reading and renaming take nothing. While an AI session holds a terminal, the registry thread
drains its output into the replay, which `terminal_read` reads by offset or renders as a screen
at the size the AI session set (120 by 30). Terminal IDs carry the start of the registry's epoch.
A lock detaches AI holders even with Access while locked, and the end of the AI session releases
its terminals.

### The gate

Every call passes through `mcp::gate` (`host/src/mcp/gate.rs`), the only place that creates a
`Granted`. The signaling host keeps one `Access` for all sessions: the level of each device AI may
use, the sessions a person paused, and how the linked entry of a device is used. The gate reads it at
every call, so a change applies to open sessions at once. For the device a call names, it checks in
this order:

1. The device offers the tool (`unsupported`).
2. AI may use the device (`ai_off`), the session is not paused (`paused`), the level includes the call
   (`not_allowed`), and for `act` tools nobody uses the phone through its linked entry (`in_use`).
   Some calls need more than their tool: `app_open` with a path or arguments needs Full, and
   `app_install` needs Full on the computer whose file it reads.
3. The arguments are valid and the device's state allows the call: tools marked `needs_user` require
   an available workspace user, view-only computers take no input, administrator rights need both
   availability and consent, and `act` tools report `secure_desktop` early.

A call that waited its turn at the screen is checked against `Access` again before it acts. The gate
writes an audit record at the start and at the end of each call, with the target device and how the
host reached it.

### Workspace and process lifetime

`workspace::Workspace` runs commands and works with files (`Op`). Desktop hosts also implement
clipboard text, apps, windows and accessibility controls (`DesktopOp`). Both request types
use tool names as tags. On Windows they cross the workspace worker's JSON pipe, including
the starter's identity for `run` and `proc_start` and in each `proc_list` record. The service
starts the user worker as the person signed in at the console. On macOS and Linux the
workspace runs in the host process as its user.

On Windows, AI programs use the first `pwsh.exe` on `PATH`, then
`%ProgramFiles%\PowerShell\7\pwsh.exe`, then Windows PowerShell from the Windows system folder.

Browser and local interactive terminals start the selected catalog shell in the resolved directory.
On macOS and Linux, AI commands use `$SHELL -lc` and AI terminals use `$SHELL -l` when opened without a
command. The defaults are `/bin/zsh` on macOS and `/bin/sh` on Linux. At the first
non-interactive start in a host process, the host compares the PATH from `$SHELL -lc` and
`$SHELL -ilc`, allowing 10 seconds each. Each probe uses the ordinary child setup and starts
in its own session without a controlling terminal. It keeps the last 64 KiB of stdout, reads
any bytes still queued when the shell exits, and ends the probe's process group. The host
caches the directories only the interactive shell adds and appends them to the host's PATH
for ordinary commands. If a probe fails, the host logs it once and uses its inherited PATH.
A login profile that resets PATH, as Debian's does, drops the added directories. On both
systems, `proc_kill` ends a piped command's process group or a terminal's session, including
its job-control groups.

Programs belong to the computer and can outlive the AI session. The computer keeps the last
1 MiB of output per program, read by offset. Once a table exceeds 64 records, adding a program
evicts the oldest ended records first. Restarting the workspace clears the records
and buffered output. On Linux,
stopping the systemd service ends them with it because systemd stops the unit's whole control
group. On Windows the account's job tracks both workspaces and their descendants across a
network service restart. Stopping the admin worker drains its own job. Signing out or moving
accounts closes both workspaces and drains the account job before recording cleanup.

`proc_list` shows the retained programs started by AI clients. The tool merges the user and
admin lists on Windows. It reports the starter's name as `started_by` and compares the starter's
device with the caller's device to set `mine`. The tool keeps device IDs private. A running
program also shows its elapsed seconds in `running_for`. All admitted AI clients share access
to these programs.

### Audit

`host/src/audit.rs` writes one JSON line at the start and one at the end of each call. The log
is append-only and is kept with the computer's enrollment (on Windows in the service's folder, which
the person cannot write to). It is rotated to `audit.old.jsonl` once it exceeds 4 MB. It is read
back by `audit_read` and by the account's browsers.

A local Stop creates a random resume nonce and closes all AI sessions. A browser receives the nonce
through the switch plan and includes it in the MAC of each enable. The computer retains the nonce
across switch changes and acknowledges stale enable requests without applying them.
If it cannot save the Stop, the panel reports the failure and the host retries on a status change.

### Distribution and updates

The Linux server archive and container image bundle the release's AI clients. The server first
looks in `-clients` (by default, `clients` beside the state file), then in
`../share/deskway/clients` relative to its real executable. An explicit
`deskway-server upgrade` replaces the binary and bundled clients from the verified archive.

`GET /api/ai/clients` lists programs with their SHA-256 hashes for the browser's install prompt.
`GET /download/{file}` serves the programs publicly for installation. A person upgrades the server
and reinstalls the AI client when the protocol version changes.

## Session lifecycle

The complete lifecycle (owners, authority, states, negotiation, ending, signaling loss, who
controls, resume, history) is described in [session-lifecycle.md](session-lifecycle.md).

## Clipboard (RDP CLIPRDR model)

The source of truth is the host's clipboard state, `{gen, owner: local|remote, formats}`. The
host assigns `gen`, and the latest announcement wins.

From the user's point of view, the clipboard behaves as follows:

- A copy in the browser announces formats. Text syncs silently, with a masked preview in the
  Clipboard panel. An acknowledged picture offers **Paste** with a thumbnail. Closing the
  card leaves the copy available. The panel also offers **Paste to remote** while sharing
  and input are enabled, even after a card has expired.
- **Paste** sends the computer's paste shortcut. The card needs input access and clipboard
  sharing. Browsers that require a gesture show a generic card when a session connects with
  sharing on and when the page returns from hidden to visible. **Paste** asks the browser for
  clipboard access and waits for the computer to acknowledge the copy before sending the shortcut.
- A paste that takes time shows a small progress indicator in the floating notes, with ✕ to
  cancel it (in which case nothing is pasted).
- Pasting into a target that does not accept the format is handled the native way: several
  formats are offered and the target picks one (files are also offered as their full paths as
  text, and pictures as image data). A target that accepts none of them gets nothing, just as
  with a local paste.
- Sharing is off by default and is a setting of the computer, switched from the toolbar. All of
  the clipboard UI floats over the screen.

The formats are `text` (UTF-8), `html`, `image` (PNG, width, height, size) and `files` (name,
size, and their full paths as text).

- Remote copy: the platform reports `ClipboardChanged`, and the host announces
  `{t:"cb", gen, formats}`. Small text (<= 48 KB) travels with the announcement.
- Local copy: the browser detects the copy (with `clipboardchange` where supported; otherwise on
  focus and visibility changes, and with a check once a second while the page is in front) and
  announces only the list of formats. The browser keeps a snapshot of the announced copy in
  page memory. The host takes ownership of the remote clipboard using delayed rendering, that
  is, by putting placeholders on the OS clipboard.
- Paste on the remote computer (by any means: keys, menu or button): the OS asks for the data,
  and the host sends `{t:"cbreq", gen, format}`. The browser answers from the snapshot for that
  generation with `{t:"cbdata", gen, ...}` (sending large data on the file channel), or with
  `{t:"cberr"}`. Progress is shown for slow answers, and cancelling answers the OS with no data.
- Paste on this device (when the remote computer is the owner): inline text is written to this
  device's clipboard when the page is in front, provided it is still the latest. On browsers
  that require a tap to write to the clipboard, text waits in the panel like pictures and is
  written in the **Get it here** tap. Long text, images and files are fetched when the person
  presses **Get it here**.
- Browsers cannot read files copied on this device. Files dropped on the screen or sent with
  **Send files or images** go to the remote Downloads folder and clipboard. A single decodable
  picture sent through the picker goes only to the remote clipboard as PNG. The finished card
  offers **Paste** when the computer accepts input.
- Sharing on or off is a setting of the computer, shown and changeable both in its panel and in
  sessions from other devices. When the device list marks the session's computer as `here`,
  the browser stops syncing and clears its clipboard offers. Both sides use the same system
  clipboard, and the host setting stays as it is. The usual paste keys still go to the desktop.
- Desktop **Images** uses the same transfer as **Send files or images** with sharing on or off.
  It sends the paste shortcut automatically when the computer acknowledges the upload.

The state machine (`Sync`), `RenderWait`, the format model and the `Native` trait live in
`host/src/clipboard/`. Windows uses an owner window and a format listener in
`platform/windows/clipboard.rs`. The macOS watcher in `platform/macos/clipboard.rs` checks
`changeCount` as soon as sharing turns on, then twice a second while sharing is on. The watcher
blocks while sharing is off. The `NSPasteboardItemDataProvider` in `clipboard/promise.rs`
dispatches Cocoa events while it waits for the browser's answer. A new announcement, or turning
sharing off, revokes the promise. Large data is carried by `transfer/` under the clipboard's ids
and generations. On the browser side the clipboard is implemented in
`web/static/js/tools/desktop/clipboard.js`, with its UI in `clipboard-ui.js`.

## Video

The source of truth is the viewer's constraints.

- The browser sends `{t:"view", w, h, maxW, maxH, fps}` with the offer (so that the host starts at
  that size while the connection is being set up), when the control channel opens, whenever the
  stage changes size (window resizing, rotation, full screen; detected with a `ResizeObserver`,
  and sent once the stage has kept the new size for 200 ms, `VIEW_SETTLE_MS`, so that a window
  being dragged costs the host one new encoder rather than one for each step; the zoom is
  refitted at every step),
  when the device pixel ratio changes (moving to another monitor; detected with a
  `matchMedia('(resolution: Ndppx)')` query that is re-armed after each change), and when a zoom
  comes to rest (a pinch's fingers lifting, or a zoom set in one step; there is no wheel zoom, so
  there is no gesture without an end signal). `w` and `h` are the stage in device pixels
  multiplied by the zoom. `maxW` and `maxH` are the largest rung of a ladder of sizes (720p to
  8K, landscape) that `navigator.mediaCapabilities.decodingInfo({type:"webrtc"})` reports as
  supported and smooth for H.264 High at that rung's level. The browser asks once per session;
  without the API, the viewport is used instead (`web/static/js/session/constraints.js`).
- Encoder selection (`video::open_encoder`) follows one rule on every platform. The platform
  lists its encoders, best first (Media Foundation: hardware, then software; VideoToolbox:
  low-latency hardware, hardware, software), and opens one by index. Each new encoder is tried
  starting from the preferred one. Failing to open at a particular size does not change the
  preference, since the next size may work. Only an encoder that fails while running moves the
  preference to the next one.
- A stage with no area (for example while the page is hidden or being laid out again) has no
  viewport: nothing is sent, and the host keeps the last constraints.
- The host (`video/size.rs`, a pure module) encodes at the source size fitted into the viewport
  (but never below a short side of 240, as far as the source allows) and into the decode box
  (rotated to match the display), never scaled up, with even dimensions, and then shrunk until it
  fits the H.264 level limit (Table A-1: MaxFS, MaxMBPS, side <= sqrt(8 MaxFS)). The level limit
  is the offer's `profile-level-id` (for the payload type in use) until the viewer has sent a
  decode box; after that it is the encoder's highest settable level (5.2 on Media Foundation and
  VideoToolbox). Browsers offer a fixed level 3.1 (`42e01f`, or `64001f` with
  `level-asymmetry-allowed=1`) regardless of what they can decode, so the decode box that the
  viewer vouched for, by querying MediaCapabilities with the rung's level, replaces it. The
  stream is marked with the lowest level that can hold it (`MF_MT_MPEG2_LEVEL`,
  `kVTProfileLevel_H264_High_*`).
- The encoders accept the exact size: Media Foundation (AMD, and the Microsoft software MFT) and
  VideoToolbox pad to whole macroblocks and crop in the SPS (verified by
  `encoders_pad_and_crop_real_sizes`, which is run manually).
- A new size (from new constraints, or a display being switched or rotated) creates a new
  encoder, which starts with a keyframe. This happens at most once per keyframe interval, and the
  latest constraints win.
- Frame rate: usually 24 frames a second (`video::size::FPS`), up to 30 (`MAX_FPS`) from 4 Mbit/s
  when the browser decodes 30 smoothly and the level holds the size at 30, and only while the
  screen is changing. Slower links get fewer (`frame_interval`: 10 below 1 Mbit/s, 15 below
  2.5 Mbit/s). A still screen is refined a few times, after which nothing is sent. The browser asks
  for fewer frames in `fps`: its picture setting **Sharper** (the default,
  `web/static/js/core/picture.js`) asks for 2, and **Smoother** for as many as it decodes smoothly, up
  to 30. The first change after a pause is sent immediately; only continuing changes wait for the
  next frame.
- Bitrate: the ceiling is the Kush gauge for the encoded size at the viewer's frame rate, and at
  least 24 (w x h x 24 x 0.07, or x 30 for a viewer taking 30), shared among the frames the viewer accepts, with each frame limited to 0.4
  bits per pixel (`stream_bitrate`), and kept within the level's MaxBR. At 24 frames a second the
  stream gets the full gauge; at 2 frames a second each frame gets about six times as many bits as
  at 24 (up to about 410 KB for a 3840x2160 frame), which keeps text sharp. The agent reports the
  ceiling (`EncodedSize`).
- Send rate (`session/desk/rate.rs` and `rate/`): the desk role passes str0m's estimate and one-second peer
  statistics, the ceiling, sound and queue readings to one controller. Standard uses the
  estimate as given. Steady restores half of the highest estimate held while healthy if the
  estimate falls below it, with longer waits after a harmful reset. Steady and Loss use the
  second-lowest of the last eight round trips and the lowest such floor seen. Loss treats
  a floor more than 150 ms above that baseline as congestion and increases the rate only
  while the floor is within Steady's healthy limit and the send queue is not growing.
  Loss resets str0m's pacer when it strays. A switch starts at
  the current trusted rate. Video may spend four fifths of that rate less sound, never less
  than half of those four fifths, up to the ceiling. Reductions
  apply at once, rises only past a tenth. Probing aims at the ceiling plus sound. Real time takes
  priority over completeness: a TCP relay never drops data, so on a slow or proxied link what
  the computer sends could queue up for seconds. The system send buffer is kept small
  (`crates/peer/src/turn.rs`) so that the queue is measured in the host. Once more than 100 ms
  of the video budget waits to be sent, encoding pauses (`network_behind`), and below 50 ms it
  resumes with the screen as it is then. The screens in between are skipped, but nothing already
  encoded is dropped, so no keyframe is needed. The browser's connection details show the
  estimate and whether encoding waits (`send-rate`). The person can ask to measure again
  (`reprobe`, at most once every 10 s), which starts the estimate afresh like a new connection.
- Recovery after a display goes missing is signalled by `CaptureAvailable(false/true)` from the
  platform. The browser then requests a keyframe and waits for the next presented frame with
  `requestVideoFrameCallback`.

## Input

- Keys are sent as positions (`KeyboardEvent.code`). A single table maps every code to its
  Windows scan code and macOS virtual key (`input/keys.rs`); an unknown code is logged once.
- Sync (`{t:"sync", locks, mods}`) is sent at session start and whenever the page gets focus,
  using `getModifierState` from the first event after that. The host sets the toggle keys and
  modifier state to match (on Windows with `GetKeyState`/`GetAsyncKeyState`; on macOS with the
  HID system's state, setting Caps Lock through `IOHIDSetModifierLockState`). Every macOS event
  carries the flags of the modifier keys that the backend holds down, set on the event itself
  (with Caps Lock read from the HID system). Nothing is inherited from the system's modifier
  state, so a release the system missed cannot turn later keys into shortcuts. When the page
  loses the keyboard, the browser releases any modifiers that a `sync` pressed on the remote
  computer.
- On a Mac controller, browsers do not deliver keyups for keys released while Cmd is held, so the
  browser releases those keys when Cmd goes up.
- Text from an input method on the controller (a phone keyboard, a computer's input method or
  dictation) is sent as text (`{t:"x", v}`); line breaks and deletions are sent as Enter,
  Backspace and Delete. A single binding handles every text box that accepts such input
  (`session/text-box.js`). Once a physical keyboard has been used on the device, focus on the
  screen is placed in such a box (invisible until something is composed in it), so keys taken by
  the input method come back as text while every other key is still sent as its position. On a
  device without a physical keyboard, the screen keeps the focus itself so that no system
  keyboard appears; the on-screen keyboard's **Input method** key has its own box for that
  purpose.
- Characters from an input method combined with modifiers are sent as characters
  (`{t:"kc", ch, mods}`), and the host resolves them with its own keyboard layout.
- The host reports its layout's key labels, and the on-screen keyboard draws them.
- Relative mouse movement (Pointer Lock) is available as a session mode for games and 3D
  programs.
- The pointer position reported by the host carries the sequence number of the last move it
  applied; older reports are ignored.

## Signaling and server

- Messages and their fields are defined once, in `proto/messages.json`, and the Go, Rust and JS
  code is checked against it. Every hello carries `version` and `caps`. The server's hello to
  browsers also carries `build` (a hash of the client files it serves). A page that is told of a
  build different from the one it loaded shows that a new version is available, on its regular
  pages but never during a session; reloading picks up the new version.
- The server keeps sessions alive across socket loss in a single owner, `Sessions`
  (`sessions.go`), which holds the records, the browser each session belongs to, which of that
  browser's sockets currently carries it, and routing, as well as host status and browser
  attach. `Sessions` owns its store behind methods, with no locking from outside.
- `internal/server` is organized by responsibility:

  | File | Responsibility |
  |---|---|
  | `server.go` | connections, routes, request helpers |
  | `auth.go` | cookies, sessions, sign-in and the failure limiter |
  | `account.go` | account names and password changes |
  | `members.go` | members and their links: list, create, issue, revoke, remove |
  | `setup.go`, `links.go` | one-time account link issuance, expiry and redemption |
  | `localca.go` | local root identity, name-constrained intermediate and on-demand TLS leaves |
  | `localguide.go` | standalone HTTP certificate guide and trust downloads |
  | `mdns.go`, `mdns_socket_*.go` | LAN discovery records, shared multicast sockets, query responses and shutdown goodbye |
  | `browsers.go` | login labels, AI registration, and account display |
  | `aiclients.go` | AI clients' sign-in without the password and the 10-minute window in which an account accepts new ones |
  | `clientprograms.go` | AI client program lookup, cache and HTTP responses |
  | `mcp.go`, `mcp_start_linux.go`, `mcp_start_other.go` | opt-in MCP routes, public origin, Linux client preflight and profile lifecycle |
  | `mcp_authorization.go`, `mcp_clients.go` | OAuth request validation, registration, metadata fetching and browser approval |
  | `mcp_progress.go` | the latest remote connection attempt per account, kept in `remoteMCP` memory and indexed by profile |
  | `mcp_store.go` | registrations and grants bound to approved device records, resource and token validation |
  | `mcp_gateways_linux.go` | private gateway processes for approved profiles, idle and shutdown handling, bounded HTTP forwarding |
  | `release.go` | release repository, checksum parsing and verified downloads for explicit server upgrades |
  | `selfupgrade.go` | atomic replacement of the server executable from a verified release archive |
  | `computers.go` | enroll, leave, rename, remove, the device list and who holds each computer as each browser sees it |
  | `proxied.go` | the devices turned on that hosts provide, the rule that turns them on by kind, and `Limits` (computers per account, devices per computer) |
  | `devicelinks.go` | two entries of one phone: which is preferred, and one user at a time across both |
  | `devices_http.go` | the browser's routes for turning devices on, linking and their switches |
  | `migrate.go` | the saved state of the format before, read once and kept as a copy beside the new one |
  | `previews.go` | preview refresh requests, cached previews and live vitals |
  | `signaling.go` | the sockets, routed through `sessions.go` |
  | `turn.go` | the relay and the ICE servers, whose TURN credentials name the account |
  | `relays.go` | relay enrollment, admin routes, signed reports, and selection of online nodes |
  | `relaynode.go` | the standalone node's local identity, TURN startup, and HTTPS reports |
  | `tlssplit.go` | the shared HTTPS listener that sends decrypted connections to HTTP or TURN |
  | `relaylimit.go` | each account's share of the relay |
  | `hostkeys.go`, `hostkey_http.go` | password sign-in, login bindings, computer enrollment, key sync and the key-update queue |
  | `keygrants.go`, `keygrants_http.go` | AI approvals, grants and the signed device switch plan |
  | `keylinks.go` | redeeming setup and reset links for the password-derived keys |
  | `here.go` | which computer a browser or AI client runs on (`locate` and `here`) |
  | `audit.go` | a computer's record of AI clients' calls, read by its account's browsers |
  | `localkey_*.go` | the local CA's private key file, owner-only on each system |
  | `upgrade.go` | the saved state's format check for `upgrade-check`, without the running server's lock |
  | `store.go`, `records.go`, `statelock*.go` | the state and its single-process lock |

  The password-derived admission, key-update and signaling types live in `internal/proto`.
- With `-remote-mcp`, the server publishes `/mcp` and OAuth discovery, registration,
  authorization and token endpoints. Valid authorization requests open the approval page at
  the web client's root. The Linux CLI owns its profile under `mcp` beside the state file.
  The store stages the browser’s authenticated AI approval and computer grants in memory.
  The first successful code exchange commits the approval, device credentials and grants together.
  Abandoned requests expire after ten minutes and unused codes expire after two. Startup
  removes orphan profile directories and retires grants whose directories are gone.
- The Linux supervisor starts a gateway on demand for each grant. A gateway owns its proxy
  and listens on a private Unix socket. Its idle limit is five minutes. The pool holds up to
  16 processes and answers requests needing another with HTTP 503 and `Retry-After`. The
  server caps request bodies at 2 MiB, forwards MCP headers and the body, and allows up to
  240 seconds for a call. The child holds the profile directory lock until exit and stops when
  the server closes its stdin. The supervisor clears stale sockets before restarting a gateway.
  A gateway has five seconds to bind before the supervisor stops and reaps it, logs up to 4 KiB
  of its stderr tail and waits five seconds before allowing the same profile to start again.
  A gateway that reports loss of its sign-in retires the grant.
- The state file belongs to a single process. The store holds an OS lock on `state.json.lock`
  while it is open and rewrites the whole file from memory. A failed write restores the prior
  records for changes that need a durable commit. A gateway sign-in that is already gone stays
  revoked in memory and is removed from disk on the next successful write. Member removal ends
  connections only after the removal is saved. Account links live in
  `state.json.links` with a separate OS lock held for each operation. `deskway-server admin-link`
  writes the fixed admin link record under the links lock. The server resolves that record to
  first setup or admin recovery under the store lock. A reset link is bound to the account and password epoch at issuance. The same-origin JSON redemption endpoint accepts the derived login credential and commits the new verifier and controller login. Reset also revokes earlier access and marks the computers for local sign-in.

## Power

`prevent_sleep` is a setting on desktop hosts. The panel shows it as **Keep this computer
awake**, directly under **Start with Windows** (on Windows, which sets the services' start type)
or **Open at login** (on macOS, which controls the login item). It only keeps the computer awake;
the operating system still controls locking and verifies the sign-in password. New macOS
enrollments enable sleep prevention and register the per-user login item. On Windows, sleep
prevention is off by default. The panel applies the setting through the network service on
Windows and in the app on macOS.

When the local service switch is on, the Host saves and applies sleep prevention and
enables automatic startup. Both settings are locked in the panel until the service is stopped.

The always-running part of Deyrion (the network service on Windows, the app on macOS) requests
keep-awake while the setting is on. On battery below 15%, Deyrion releases the setting's request
and reapplies it on external power or at 15% or higher. The platform reads the power state on
enable and when the OS reports a change. Turning the setting off unregisters the notifications.
A failed read or registration is treated as external power. Deyrion logs a registration failure
once per enable. Deyrion reissues the request when external power returns because Windows can end
it on battery on Modern Standby devices. The display may still turn off, and the OS handles lid close.

A desktop lease keeps the system and display awake, and an AI session keeps the system awake.
The battery rule applies only to the setting and is table-tested in `power.rs`. Each process
holds one native request using `PowerCreateRequest` on Windows or IOPM assertions on macOS.

## macOS host

The Mac host is a single process (the app) that contains everything, including `Platform` and
the workspace. It requires macOS 15 or later (`LSMinimumSystemVersion`).
`scripts/build-mac-host.sh` builds it, signs it ad hoc and packages it. Because an ad-hoc
signature identifies a single build, an update can require the privacy permissions to be granted
again. User setup is described in [install-host-macos.md](install-host-macos.md).

Platform code sits behind small interfaces, each implemented in `platform/windows` and
`platform/macos`: `video::Capturer`, `video::Encoder` (a catalog tried in order),
`input::Backend`, `transfer::Host`, `clipboard::Native`, `platform::ui` (the panel, indicator and
border, capture exclusion, the tray icon, the login item, permissions), and a few small functions
(the config folder, the computer's name, the system language, locking). Keep-awake is `power.rs`
over `platform::PowerRequest`.

The Mac code guarantees the following:

| Area | Behaviour |
|---|---|
| Video | H.264 Annex B with start codes (converted from VideoToolbox's AVCC), with SPS and PPS before every IDR frame; High profile, no B-frames, at the level `video::size` chooses. Encoder modes, best first: hardware low-latency, hardware, software. The bitrate can change at run time; keyframes are produced only on request (requests within 500 ms share one keyframe). |
| Displays | Changes are reported by Quartz's reconfiguration callback; nothing polls. One display is captured at a time, and an id that is no longer attached falls back to the primary display. Displays are measured in physical pixels in the global desktop space and identified by their UUID. With no capturable display, the host reports `capture{no-display}`, refuses input and stays online. |
| Pointer | With `lc` on, the pointer is reported instead of drawn into the video: its shape (straight RGBA, at most 64 px on a side, on the reliable channel) and its position (at most every 33 ms, on the lossy channel). Setting `DESKWAY_CAPTURE_CURSOR=0` in the launch environment hides the composited cursor. |
| Input (CGEvent) | Coordinates are mapped to the captured display in points; dragged events are generated while a button is held; click state is tracked for double clicks; wheel events use pixel units; key codes come from the shared table; each committed text event carries one Unicode scalar. The host owns the modifier flags it sets on every event. |
| Capture (ScreenCaptureKit) | NV12 video range, BT.709. The settings window appears in the video, while the indicator and border are excluded. Dirty rects show when nothing has changed. |
| Clipboard | `changeCount` is checked when sharing turns on and twice a second while it stays on. The browser's formats are promised through `NSPasteboardItemDataProvider` and marked `org.nspasteboard.TransientType`. |
| Permissions | The panel shows Screen Recording and Accessibility. Desktop control requires both. Terminal and Files use the app's ordinary user rights and macOS privacy permissions. Programs an AI client starts inherit these permissions (security.md, R5). |
| Lock screen | The host runs in the signed-in user's session, including while it is locked. The remote view shows the lock screen, and macOS verifies the password. Control-Command-Q locks the Mac. |
| Files | `host.json`, `host-ca.pem` (for a local server), `host-key` are stored in `~/Library/Application Support/Deskway`, with mode 0700. |

To test on a Mac, run `cargo test --locked --release` (covering AVCC to Annex B conversion, the
key table, coordinate mapping and the macOS-only tests). `DESKWAY_TEST_VT_MODES=1 cargo test
--release video_toolbox_outputs_high_profile_idrs_at_non_macroblock_sizes -- --nocapture` tries
all three VideoToolbox modes. Run `tests/e2e/run.mjs` with Chrome's path, adding
`--areas host-restart` for the restart checks. Check the following by hand: sharp video on a
static screen, switching displays, the pointer's shape, the clipboard in both directions,
clicking, dragging and scrolling, ⌘C and ⌘V, text from an input method, held keys being released
on disconnect, reconnecting after network loss, and a long idle soak.

## Web client (`web/static`)

The web client uses native ES modules, with no build step:

| Layer | Modules | Dependencies |
|---|---|---|
| App | `js/frames/app/` (the app bar, its frame, the page state and routing, windows), `js/frames/workspace/` (the workspace, its layer, sidebar and connection), `js/tools/{terminal,desktop,files,ai}/`, the device's own tools (`js/tools/device/` with `apps`, `elements`, `log` and `notifications`), `js/pages/`, and the entry modules (`client.js`, `main.js`, `page-head.js`) | Every layer below |
| Terminal interface | `js/ui/terminal/`: Shell tabs, panes, groups and settings, the emulator, terminal input and notices, workspace access, buffer previews and the computer picker | The interface, transport, models and foundation |
| Interface | `js/ui/`: controls, fields, menus, dialogs, tips, the toast, seams, the floating bar and child updates; `js/ui/input/`: the on-screen and physical keyboards, the text box, image sending and transfers | Transport, models and foundation |
| Transport | `js/core/` (the server's HTTP API and signaling, sign-in and keys, the client cache) and `js/session/` (peer connections, workspace admission and channels, terminal streams, file requests, content and transfers, the computer registry) | Models and foundation |
| Models | `js/models/`: pure data (the workspace's place, the layer's geometry, where a link opens, file names and kinds, transfer and offer texts, terminal IDs) | Foundation |
| Foundation | `core/dom.js`, `core/env.js`, `core/i18n.js`, `core/language.js`, `core/appearance.js`, `core/key-modifiers.js`, and `core/proto.js` (the wire's words) | Foundation only |

The controller owns the application and overlay roots in `page-roots.js`. File requests return
codes and the view supplies the words. File transfer queues publish their state and solicit
decisions through the view that owns the transfer list. Browser keyboard sinks translate input
messages into local key events for the terminal interface. `tests/unit/ui-layers.test.mjs` checks
static and dynamic imports among web modules.

`styles/app.css` loads the client's styles, one file per part (docs/design.md, Styles). The Host embeds its own
copy of the web parts it uses (`host/src/ui/web`) from explicit lists in `host/src/ui/mod.rs` and
`host/src/ui/terminal.rs`; `tests/unit/host-independence.test.mjs` keeps it from using `web/static`. The server embeds
`web/static`. At startup `webclient.go` hashes the files, prepares their gzip representations
and follows the page's imports, styles (with their `@import`s) and asset URLs to build the download list. `client.js`
downloads the first screen and its language in parallel and shows progress by encoded size.
It downloads the terminal renderer, fonts and remaining views after the first screen.

`sw.js` serves versioned assets from Cache Storage and opens the active version's document, including
offline. A version becomes active after both groups are complete. Each open page keeps its
version until it reloads or closes. The worker retires superseded versions after their last page
leaves. Opening the app and receiving a different build in the signaling hello both check for
an update. The client stages it before offering **Update now**. A required protocol update
shows download progress and reloads automatically when the current session or input permits it.
The page restores its place from browser history. The browser's test surface is `js/frames/app/test-api.js`.

`main.js` starts the controller, mounts the app frame, registers pages and routes signaling. `frames/app/state.js` owns
the device list, the active view and session, and browser history. `frames/app/windows.js` uses same-window navigation in
installed mobile apps and reuses the controller's separate terminal and computer windows through a BroadcastChannel.

`frames/app/frame.js` mounts the app bar once and gives pages and the workspace their part of it: a page's title area
(`pageHead()` in `pages/common.js`), the workspace's slot. With the window controls overlay active it marks the document
`data-window="caption"` and the bar is drawn in the title bar; titles never go there. The bar gives way by container
widths, never by measuring. The desktop owns its toolbar and the panels that open under it
(`tools/desktop/bar.js`). Floating controls and input placement use the viewport's real
orientation.

`page-head.js` sets the initial theme
and window markers before paint. `own-launch.js` covers a computer's own window until its workspace is mounted.
The controller stores its appearance preference in the browser. The Host supplies its own preference.

`controller-login.js` and `login-keys.js` own browser sign-in and per-login keys. `host-key.js`
derives computer keys and authenticates computer messages with the transcripts in `auth-messages.js`.
`here.js` matches this browser to a computer by mDNS. `ai-grants.js` signs grants and withdrawals.
`relay-check.js` probes a relay from the browser.

The workspace's tools share one authenticated connection per computer. Files keep their listing and selection in `files-view.js`, jobs in `file-actions.js`,
previews and drafts in `file-preview.js` and `file-editor.js`, and transfer presentation in
`transfer-list.js`. Terminal paths, Files and completed transfers use `FilesView.openFile`.
Native opening requires a stamped reference and the host's `open_default` capability for that file.
On the same computer, a host advertising `file-browser` opens terminal directories in the system file manager
and selects entries without a default opener. Explicit previews and in-app folder navigation remain available.
Terminal entry points mount the Files layer only when a preview or folder is needed.
The terminals keep their preferences, layout restoration and portrait page stack
in `js/tools/terminal/`. It supplies the ready computers to `ui/choice-dialog.js`
when the destination is ambiguous and checks the answer against current readiness. The terminals and the Shell share terminal input, rendering,
and terminal cards through the interface library.

On the technical side, `connections.js` routes signaling and socket updates by connection.
`connection.js` owns the peer, negotiation, deadlines and ICE restart.
`WorkspaceLink` owns the browser's desktop state, remembered connection method, stall watch and published computer status.
`session/inspect.js` asks a device about its apps, elements, log and notifications on the link's
`inspect` channel, one request at a time.
`Computers` keeps one link per computer for the signed-in page. The default keeps the five most
recently used computers connected. The other links open when used and close after two idle
minutes. `Computers` checks running links concurrently after a network change, foreground return or wake.
`workspace-channel.js` applies each terminal-list revision after its last frame.
Terminal and file channels use the same peer as the desktop. `virtual-file.js` publishes verified
streams through the service worker.

## Tests

- Unit tests live next to each core module (in Rust: the session state machine, the clipboard
  state machine, key maps; in Go: routing and authorization). The browser's pure modules (input
  messages, view constraints, the session connection with a fake peer, socket and clock), the
  design tokens, and the i18n catalogs and code scan are checked under Node with node:test:
  `node --test "tests/unit/*.test.mjs"`.
- Contract tests check `proto/messages.json`, `proto/version.json` and `proto/vectors.json` in Rust, Go and JS
  (`node --test "tests/contract/*.test.mjs"`).
- The e2e tests are split by area (`tests/e2e/*.test.mjs`) and run by `tests/e2e/run.mjs` on one
  shared harness (`harness.mjs`: the browser, pages, sign-in, real mouse and touch input, and the
  test doubles). Each area names the areas it depends on, and `manage` runs last. Several runs
  can proceed in parallel, because the ports are parameters. Opt-in areas run only when named.
  Among them are `clipboard-host` (which uses the real clipboard), `relay` (which needs a
  relay-only host), `first-use` (which runs its own fresh server and hosts), and
  `windows-workspace` (which starts an isolated Windows
  foreground host and exercises Terminal, Files, lock and takeover over the UI pipe). Run `scan-open` against
  public-mode and local-mode test servers to check their dialogs. The local server needs a
  private IPv4 address.
- `tests/process/linux-desktop.test.mjs` runs the areas against a Linux computer's virtual desktop,
  without a screen or a person, and `relay` against a host that knows only its server's own relay.
  `DESKWAY_TEST_AREAS` chooses the areas.
- Use `--areas relay --relay-tls` with an HTTPS `--url` and start the host with
  `DESKWAY_TEST_RELAY=tls` to exercise TURN over the HTTPS port. Silently drop the host's UDP
  and TCP traffic to the server's `-turn-port` (3478 by default) so both attempts time out.
  For a local run, start the server with `-tls-cert`, `-tls-key`, `-public-ip 127.0.0.1` and
  `-turn-allow-private-for-tests`. Use a certificate for the URL's hostname trusted by the
  browser and host.
- A rule enforced by the server or the host is tested in Go or Rust; e2e tests check only what
  the page shows.
