# Changelog

Notable changes to Deyrion are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

Deskway is now **Deyrion**. Existing installations keep their settings. The `deskway` command,
package filenames, service IDs and data directories keep their original names.

**Upgrading.** This release uses protocol 18. Update the server, every Deyrion Host and every AI
client together, and reinstall the AI clients with the install prompt. The server converts its saved
state once when it starts and keeps the old file beside it as `state.json.format-2`. AI control that
was on stays on, as **Full**. The AI tools `computers` and `computer_info` are now `devices` and
`device_info`, and their `computer` argument is `device`. The old names no longer work.

- A computer brings in the phones, tablets, emulators and simulators it can reach: Android over ADB,
  iPhones, iPads and iOS simulators over WebDriverAgent. Turn each one on in **My devices**, or let a
  computer turn on new ones of the kinds you choose. [Devices](docs/devices.md)
- Deyrion for Android makes a phone with Android 11 or later a device of its own, without root or a
  computer. The release has it as an unsigned APK to sign with your own key.
- A Linux computer can run an optional virtual desktop with a Dock, an app and window search and
  Pinyin input. It opens in the browser, and AI clients get the tools for the screen, windows and apps.
- Every device has its own access: **Allow browser access**, and **Allow AI control** at the level
  **View**, **Basic** or **Full**. A change applies to open sessions at once.
- A device closed to browsers, by **Allow browser access** or by remote access at the device itself, says
  which switch is off and where to turn it on. Its picture, load, terminal list and notifications stop.
- Link the two entries of one phone, choose which one is used first and let the other stand in while
  that one is offline.
- Touch a phone's screen with several fingers, and use its Back, Home and Recents keys in the toolbar.
- **Apps**, **Elements**, **Log** and **Notifications** show what is on a device beside its screen.
- Marks on the screen show where an AI client acts. Pause, resume or end one AI session from the
  toolbar or the device's page.
- New AI tools for phones and simulators: `gesture`, `app_install`, `app_uninstall`, `logs`,
  `notifications` and `virtual_devices`. The AI record names the device each call was for.
- `deskway` has short commands (`screenshot`, `run`, `open`, `install`, `type`, `key`, `copy-to`,
  `copy-from`), and `deskway call --save` writes a screenshot to a file.
- `deskway-host android` and `deskway-host ios` set up what a computer needs to reach phones, and say
  what is missing.
- Save the landscape layout under a name in the account menu and open it again.
- The server's limits are options: `-max-hosts` computers per account (10) and `-max-proxied` devices
  turned on per computer (32).
- Outside full screen, the desktop's picture starts below its toolbar, so the top of the remote screen is
  no longer covered.
- Back returns to the terminal, folder or list that opened another tool, in portrait and landscape.
- The on-screen strip no longer appears when you control a computer from a browser on that same computer.
  It still shows AI clients, and anyone the computer cannot tell is there.

## [0.3.0] - 2026-12-22

- AI clients can list, read and type into the Deskway terminals people open. An AI client takes a
  terminal as another device would, and people see it taken by the AI client and can take it back.
- Choose which terminal events trigger alerts across your account. Receive browser notifications
  for waiting, completed or failed tasks, enable Web Push with Deskway closed, or configure a
  webhook. The bell pauses all channels. The app icon counts terminals that need attention.
- Save, edit and run single-line commands from the terminal keyboard bar. Paste or drop local
  images into a terminal to upload them and insert their remote paths.
- Switch to German, Japanese, Spanish or Brazilian Portuguese from the language menu.
- Commands that the shell marks (OSC 133) show a bar beside them: copy the command or its output,
  put it back at the prompt, keep the prompt in view while reading the output and jump between commands.
- Pasting several lines that would each run asks first. The terminal search lists matching actions
  with their shortcuts.
- Deskway Host can reopen terminals in their folders after a restart, without running anything.
  Off by default.
- A terminal path right after Chinese punctuation, or followed by the rest of the sentence, opens on
  its own. The terminal search highlights every match without hiding its text. The uninstall page
  says how many open terminals uninstalling will close.

- Landscape tabs can combine desktops, terminals and folders. Drag a resource to split a pane,
  rename the tab or open a pane in its own window.
- Needs attention collects waiting terminals and unread results across computers. The floating
  transfer control can be moved out of the way.
- Windows and macOS hosts can allow browser access to Terminal and Files while locked without
  another system password prompt. The setting is off by default.
- Terminal paths that a program broke over several rows, or that run with spaces to the end of
  the line, open as one link. On Windows, the Explorer window a terminal path opens comes to the
  front.

- Desktop, Terminal and Files share one browser connection per computer. A desktop handoff
  keeps the earlier browser's workspace connected. Leaving Desktop pauses capture and holds
  the seat for 30 seconds.
- Choose **Keep connected** or **Connect when used** per computer. The recent five stay
  connected by default, and idle on-demand connections close after two minutes.
- The Host admits up to sixteen browser workspaces and sends terminal-list changes after the
  first full list.

- The browser downloads compressed client files in parallel, opens the saved version offline,
  and stages updates before offering **Update now**.
- Choose a connection method per computer in Connection details, with the best received
  bitrate for each method tried in the session.
- Desktop and browser terminal sessions can recover stalled input over the existing connection.
  Host SCTP retransmission timers are capped at 3 seconds.
- The browser shows one connection status per computer, with latency measured from this device.
  Links recover together after a network change or wake. During recovery, Terminal keeps its
  screen and holds typed input, Desktop keeps a dimmed frame, and Files keeps its listing.
  Printable terminal input that could not be acknowledged goes into Compose if the link is rebuilt.
- Choosing a terminal opens it on this device. Input from its holder in the past ten seconds
  prompts for confirmation. Displaced panes keep their last screen and offer **Continue here**.
- Portrait keeps the four most recently used terminals attached. Reopening a terminal in either
  layout shows its last screen while output loads.
- Terminal, Desktop and Files open in one workspace in the page of **My computers**, beside
  three icons that stand in the same place on every page. The sidebar lists every computer with one
  state and, under it, what the tool has there, and finds computers, terminals and recent folders.
  The session page, its toolbar and panel, and the separate terminal window are gone.
- Desktop shows the screens of all computers or one computer with its displays as tabs; its
  controls are icons that fold into ⋯, and portrait puts the pointer mode, clipboard and keyboard
  in a strip below the picture.
- Files lists the drives of all computers with their name, kind, file system and free space, and
  folders in columns that can be sorted, resized and chosen, including when a file was created. A
  network drive that does not answer within a moment and a half is left out instead of holding up
  the list. Files and folders dropped on a place in the sidebar are uploaded there.
- **My devices** holds the AI permissions of every computer. A computer's page shows the AI clients
  working there, its permissions and its record of AI calls.
- Paths a computer finds in a terminal's output become links with the mouse, to the file's preview or the folder
  in the layer.
- Files opens a terminal in a folder and copies full paths to the clipboard.
- A finished upload and a file a program sends offer **Show in Files**, which opens it in the layer.
- Files dropped on a desktop go to the computer's Downloads through the Files upload, without the 25 MB limit.
- A web link in a terminal opens where it belongs: an address only the computer reaches in its browser, with its
  desktop then in the layer, the rest on this device; a modifier, the right button or a long touch asks. Open on
  computer in Files and View desktop on an AI client show the desktop in the layer too.
- A terminal's files open in a layer over the terminals instead of a panel beside them. The layer moves,
  resizes, fills the workspace on a double click, remembers its size and goes to Files at its folder.
- A desktop moves to a window of its own from its bar; the workspace keeps its place with **Go to it** and
  **Move it back**.
- **Settings** is one page in the workspace, from its gear or the account menu: General, Desktop, the terminal's
  settings and the shortcuts. The Preferences page and the terminals' settings dialog are gone; the Host's Shell keeps
  its dialog, built from the same rows.
- Every computer card has one size, and list rows keep one height whatever their content.

## [0.2.0] - 2026-12-06

### Added

- Deskway Shell on Windows and macOS adds tabs, resizable splits, shortcuts, fonts and search.
  Shells keep running when remote access is off.
- The resizable Shell sidebar shows collapsible groups and terminal rows. Drag headings or
  rows to labeled pane thirds to split. Drop a heading in the centre to swap panes within a
  tab.
- Shell pane errors offer **Retry** and **Close this pane** in the affected pane.
- In one supported browser session, switch among **Desktop**, **Terminal** and **Files** using
  the session panel tabs and their item lists.
- Desktop and Terminal share an on-screen keyboard with **Compose** and **Images**. Terminal
  inserts image paths. Desktop pastes images through the remote clipboard.
- Browser terminals show opening progress and automatically retry an existing terminal once
  after a timeout. **Sending…** marks input awaiting the computer’s acknowledgement.
- Terminals group by Git workspace or into custom groups with a shared manual order. Built-in
  and custom [status rules](docs/terminal-status-rules.md) show progress.
- Use the terminal path menu to preview, download, show in Files or copy. Use `deskway-send`
  to offer files to the browser. OSC 52 clipboard writes ask for approval.
- Windows and macOS desktop sessions can play the computer’s sound in the browser.
- Enable remote MCP with the server installer, verify it with a standalone check, and connect
  applications by HTTPS with browser approval and removal in My devices.
- Serve a Deskway AI profile over MCP Streamable HTTP with `deskway gateway`, behind an
  authenticating HTTPS server.
- Open terminals on Linux, macOS and Windows with takeover, scrollback gestures, text-size
  controls and a menu for opening output links on the computer.
- Browse a Linux, macOS or Windows computer’s files, create folders, rename entries and delete
  files or empty folders from the browser.
- Upload, replace and download files from the Files view on Linux, macOS and Windows, resume
  interrupted transfers, and track verified results from Files or Terminal.
- Ask again when an upload’s replacement target changes, offer Save for verified in-memory
  downloads, and restore an open terminal when the page reconnects from Files.
- Sort and search remote files, open common locations, get folder suggestions when entering a
  path, upload folder trees, and preview eligible files with seekable media. Use the browser’s
  download manager to stream verified downloads.
- Files supports multi-select, copy and move, system Trash and permanent deletion, ZIP
  creation and extraction, revision-checked UTF-8 editing, default-app opening, and browser
  relay to another computer.
- Run a supervised MCP gateway with a private Unix socket on Linux and macOS and a proxy that
  stops with the gateway.
- Open Terminal and Files on macOS before granting Screen Recording or Accessibility.
- The Mac host panel offers optional Full Disk Access to skip folder-by-folder prompts during
  file transfers and AI file operations.
- Install Deskway Host as a Linux service on x86-64 or ARM64 for AI commands, files and
  tunnels, and stop AI control locally with `deskway-host stop-ai`.
- AI applications on Linux x64 and ARM64 can connect to Deskway computers with `deskway`.
- Connection details show the route, relays, send state, jitter and bandwidth estimate.
- Admins can check whether their browser can pass traffic through each relay over UDP, TCP,
  and TLS where available.
- Self-hosted servers can add regional relay nodes from **Relays** in the admin menu with a
  single command.
- Install the Deskway server on Debian or Ubuntu with one command and upgrade released servers
  with verified GitHub release assets.
- Self-hosted servers that terminate TLS can relay sessions over the HTTPS port when a network
  blocks the usual TURN port.
- First public release: the Deskway server, web client, Deskway Host for Windows and macOS
  (Apple silicon and Intel), and the `deskway` CLI for AI clients.

### Changed

- Each computer has a key derived from the account password. Older state formats require a
  [fresh-state cutover](docs/self-hosting.md#fresh-state-cutover).
- The server archive and image bundle AI client programs. The installer and `deskway-server
  upgrade` update them. Reinstall clients from **My devices** → **Add an AI client**. `deskway
  update` and `-fetch-clients` are removed.
- Approving an AI client compares a 16-character code bound to its key.
- After a local Stop, only an AI enable signed after it turns AI control back on.
- Every part of Deskway speaks exactly the current protocol version (13). A server, computer
  or AI client from another version is refused until it is updated.
- Every connection gets the main relay and the regional relay nearest the computer, the same
  on both ends, and fresh relay settings when it reconnects. The server's `-multi-relay` flag
  is removed: take it out of the server's command line before upgrading.
- The WebRTC library is str0m 0.26.
- Messages to AI clients are always in English.
- Device checks are always on. A browser that could reach computers only while checks were off
  asks for approval once. On upgrade, the server removes old device-check policy entries from
  every account's device log. Update Deskway Host on each computer.
- A browser that loses its device key signs in as a new device. The previous device can be
  removed in My devices.
- Browser terminals on Linux, macOS and Windows keep running after disconnect, with recent
  output available on return.
- Locking a macOS or Windows computer ends browser access to Terminal and Files. Kept
  terminals continue running, and interrupted transfers can resume after unlock.
- Computers measure relay latency so the server can offer them the nearest responding relay
  for their sessions.
- Keep this computer awake pauses its request on battery below 15% and resumes on external
  power or at 15% or higher.
- Server upgrades show which computers need updates, and include an `upgrade-check` command.
- Deskway Host and the web client now share a D mark formed by a screen and a circle.
- Signing out of Deskway Host keeps the computer on the account. Signing in again with the
  same account brings it back approved, with its trusted devices and AI setting. To take it
  off the account, open its page and choose **Remove from account** from the computer's menu.

### Fixed

- With sound on, a low bandwidth estimate no longer leaves the picture without bits to send.
- A picture shown again starts at the bitrate the session already knows instead of 6 Mbit/s.
- Files shows sizes in KB, MB, GB or TB and formats numbers and dates in the language chosen
  in Deskway.
- On Windows, copying a folder together with files offers the files the browser was told
  about.
- A file sent to Windows under a reserved device name such as `COM¹.txt` is renamed instead of
  failing.
- Files keeps operating on the folder it showed when a symbolic link is retargeted, and
  preserves spaces in file names.
- The MCP gateway rejects oversized bodies and excess concurrent requests, and the profile
  proxy discards queued calls after their gateway deadline.
- Paste large or multiline text into a browser terminal, with bracketed paste where the
  application and PTY support it.
- When a Linux computer refuses a terminal connection from an untrusted browser, Deskway
  explains how to get approval from a trusted device.
- Reopen the browser terminal from the computer page immediately after disconnecting.
- The computer page groups **Terminal** and **Files** in one action row, and terminal typing
  preserves spaces and capital letters.
- Linux and macOS terminals can close while other commands are still running, and reading past
  command output returns an empty result.
- Linux hosts hide typed enrollment passwords, show approval codes on restart while waiting,
  and prevent two launches from sharing a state directory. The web client shows when a
  computer has no desktop, and AI clients explain when a tool is unavailable.
- Browser sessions keep the computer's first connection paths while verifying its answer.
- Computers fall back to the first online relay node when no latency measurement is usable and
  the main relay is disabled.
- Relay setup explains when to pass `-public-ip`, supports copying the join command by hand,
  and keeps relay authentication separate from sign-in limits.
- The server installer uses DNS for the public TURN address, enables the service on reruns,
  and shows recent journal entries if startup fails.
- Sessions can start over the HTTPS relay while attempts to reach the usual TURN port are
  still pending.
- Speed up AI client program listings and downloads by reusing SHA-256 hashes for unchanged
  files.
- Connect to the first computer you add without needing to request control, and turn on AI for
  it from the same browser.
- Keep a complete picture during scrolling and window changes on slow connections.
- Reduce the delay before clicks and keystrokes become visible when video backs up.
- Restore the **Request control** and **Take over** prompts after a full-screen connection
  attempt ends.
- Deskway Host reconnects by itself when its connection to the server dies without notice (for
  example a router dropping the mapping), instead of staying offline until it is signed in
  again.
- A computer waiting for approval shows a six-digit code, and the approval shows the same
  code, so a computer signed in by someone else under the same name can be told apart.
- The computer's **AI control** section says when the computer has yet to trust the device
  that signed the setting. The computer applies the setting once it trusts that device.
