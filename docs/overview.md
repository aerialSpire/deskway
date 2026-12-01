# Deskway overview

English · [简体中文](zh-Hans/overview.md) · [繁體中文](zh-Hant/overview.md)

Deskway is self-hosted remote access with built-in MCP. You and your AI agents can work on the same computers. Run the server on a public Linux machine or on your own network in local mode. Install Deskway Host on each computer you want to reach.

## Parts

| Part | Runs on | Role |
|---|---|---|
| Server (`deskway-server`) | A Linux server you run, or a computer on your local network | Accounts, device approval, signaling, the TURN relay and the web client, in one Go binary |
| Web client | A supported browser | Where you sign in, manage devices and control computers. Can be installed as an app (PWA) |
| Deskway Host | Windows, macOS and Linux computers | Desktop access on Windows and macOS. Terminal, files and AI tools on all three |
| `deskway` | The machine running an AI client | Connects MCP clients such as Claude Code to your computers. Windows, macOS and Linux |

Video and input go directly between the browser and the computer over WebRTC when the network
allows. Otherwise they go through a TURN relay you run, which only forwards encrypted traffic. The server includes a relay and supports [additional relay nodes](self-hosting.md#relay-nodes) in public mode.
When connecting or reconnecting, the browser keeps paths the computer reports while its answer is
being verified, so it can try them as soon as that answer is applied.


Select **Desktop**, **Terminal**, or **Files** from the same session toolbar when the computer and server support unified sessions. Desktop capture pauses while you use another view. In Terminal, use one finger to scroll, pinch to change text size, or select an output link to copy it or open it on the computer.

## Features

### Remote control

- On Windows and macOS, open the remote screen from a supported browser on a phone, tablet or computer. Phones and tablets get
  touch controls: pointer modes, a touchpad, an on-screen keyboard and the device's own input
  method. Install the web app on your desktop or home screen in a supported browser. Its icon is a blue tile with a white D. The Deskway Host icon is a white tile with a three-colour D.
- Select **Direct** or **Relay** in the session toolbar to open **Connection details**. The
  **Path** row shows whether the session is direct on the same network, direct over the internet,
  or relayed. Separate rows show available relay addresses and the browser's relay protocol.
- **My computers** shows the installed host version, CPU, memory, system disk usage and latency to
  the server. Open a computer to see its CPU model and the capacity of each disk.
- With several displays, the browser shows a preview of each and lets you switch between them.
- There are two picture settings. **Sharper** keeps text crisp, and **Smoother** runs at up to
  24 fps.
- On Windows, the computer can be controlled at the lock screen, at the sign-in screen and in UAC
  prompts.
- A Mac can be controlled without a monitor attached, as long as macOS provides a display.
- The shared clipboard passes text and HTML between computers. Pictures and files copied on the remote computer wait in **Clipboard** until you fetch them. A single picture sent with **Send files or images** goes only to the remote clipboard. Other files go to the remote user’s `Downloads/Deskway` folder and the remote clipboard.

  ![The Clipboard panel with a file to retrieve and a button to send files](images/clipboard-en.png)

- Approved devices can connect unattended while the host is online and the operating system and settings allow it. Deskway Host runs in the Windows notification area or the macOS menu bar.
- Use the same Deskway terminals from the browser and the host panel on Windows and macOS.
  Shells keep running when you leave them, and you can take an attachment between the
  browser and the computer. On Linux, **Terminal** opens a login shell on the host. Use **Files** to manage files on any supported Host.
- One browser device holds remote control at a time. Another of your devices can take over, and the
  first one can take it back.

### Files

- Use **Places** to reach common folders and drives or enter an absolute path. Sort by name,
  size, or modification time. Use the folder menu to show hidden items. **Search** matches
  names in the current folder and its subfolders.
- **Upload folder** creates the folder structure. Dropping a folder also keeps empty folders
  when the browser supplies them. Selecting a folder in a file picker can omit empty subfolders.
- Preview supported images, UTF-8 text, and audio or video with seeking. PDFs of up to 32 MiB
  open in the browser's PDF viewer when available. Use **Download** if your browser cannot display
  a file. On Windows and macOS, eligible files can open in the computer's default app.
- Larger downloads can save through the browser's download manager when the page has a
  controlling service worker. The 64 MiB limit applies to the in-memory fallback.
- Select files or folders with the checkboxes. The selection bar offers Download, Move to, Copy to, Delete, and Clear selection. Use the folder menu to compress or send the selection.
- Move and copy use a folder picker with available space and a New folder action. Deskway asks about matching names as it reaches them. A move across drives verifies the copy before removing its source.
- Delete moves items to the Windows Recycle Bin or macOS Trash where available. **Delete permanently** removes the selected items and their contents. Headless Linux offers permanent deletion.
- Download a folder or multiple items as a single ZIP. **Compress** saves a named ZIP in the current folder. **Extract** can create a folder or use the current one. Deskway refuses unsafe or unsupported archives.
- **Edit text** opens UTF-8 files up to 1 MiB. The editor preserves the byte-order mark and consistent line endings. If the file changes on disk, choose Reload or Save anyway. A further change asks again.
- **Send to another computer** opens a freshly authorized connection in the destination's supported mode. Keep this browser open while it relays the files. Copy, move, ZIP, extract, and relay show progress and cancellation in the transfer strip.


### Accounts and devices

- A server can be shared by several people. The admin creates their accounts in **Members**, and
  each person sees and controls only their own computers.
- When you sign in to a new browser with a password, or add a computer or AI client, compare the
  confirmation code and approve it from an approved device.
- Each computer keeps its own list of trusted devices. A newly approved computer adopts approved devices on the account. To add a device that the computer does not yet trust, scan its QR code or confirm a control request at the computer. Remove a lost phone in **My devices**.
- Your instance manages accounts without a third-party login. One-time links set up an account and recover access. See [Accounts](accounts.md).

### AI control

- Local AI clients connect through `deskway mcp` without an account password. Compare the six-digit code and approve the client in the browser. Remote apps use the server’s HTTPS endpoint when [remote MCP](self-hosting.md#remote-mcp) is enabled.
- AI control is off for every computer until you turn it on. Desktop hosts show when an AI
  client is in control. A person and an AI client can use the same desktop in separate sessions. If the AI encounters a dialog that needs your confirmation, open the desktop and handle it so the AI can continue. End the AI session from the browser or at the computer without ending your own. Each host logs AI tool calls and their results.
- The tools cover the screen, mouse and keyboard, commands and programs, files, the clipboard,
  windows and apps, the accessibility tree, and port tunnels. See [AI clients](ai-clients.md).

### Operation

- The server is one binary with one main state file. In public mode it can obtain an HTTPS certificate from Let's Encrypt and run TURN with a per-account bandwidth limit. Local mode uses direct connections and its own certificate authority.
- The interface is available in English, Simplified Chinese and Traditional Chinese, and follows
  the device's language by default.

## Security

- Each browser, computer and AI client has its own device key. The host verifies a signed offer from a trusted device or a resume token from a previously authenticated session. The browser verifies the host’s signed answer. Once both sides have verified each other’s keys, signatures bind the WebRTC DTLS fingerprints and prevent the signaling server from intercepting the session or adding a trusted device by itself.
- Video and input are end-to-end encrypted by WebRTC. The relay can't read them.
- The server delivers the web client's code, so whoever controls the server can change what the
  browser runs. Run the server on a machine you trust.

The full model is in [Security](security.md).

## Supported platforms

| Component | Platforms |
|---|---|
| Server | Linux with systemd (x86-64 or ARM64). Builds anywhere Go 1.26+ runs |
| Web client | Current Chrome, Edge and Safari, on desktop and mobile. Other browsers with WebRTC and H.264 may work. The automated tests use Chrome |
| Deskway Host | Windows 10 and 11 (x64), macOS 15 or later (Apple silicon and Intel), Debian 12 or Ubuntu 22.04 and later (x86-64 and ARM64, AI workspace) |
| `deskway` (AI clients) | Windows (x64, ARM64); macOS (Apple silicon, Intel); Linux (x86-64, ARM64) |

Linux supports terminal, files and AI tools. For desktop viewing and control, use a Windows or macOS host. Deskway is designed for unattended access to your own enrolled computers. Use another tool for Android host access or one-off support on someone else’s computer. Public hosting requires a Linux server and a domain. Local mode runs on your own network.

## Where to go next

- To run your own server, see [Self-hosting](self-hosting.md).
- To install the host, see [Windows](install-host-windows.md), [macOS](install-host-macos.md)
  or [Linux](install-host-linux.md).
- To connect an AI client, see [AI clients](ai-clients.md).
- [Accounts](accounts.md) explains how accounts and approvals work.
- [Architecture](architecture.md), [Protocol](protocol.md) and
  [Session lifecycle](session-lifecycle.md) describe how Deskway is built.
