# Deskway overview

English · [简体中文](zh-Hans/overview.md) · [繁體中文](zh-Hant/overview.md) · [日本語](ja/overview.md) · [Deutsch](de/overview.md) · [Español](es/overview.md) · [Português (Brasil)](pt-BR/overview.md)

Deskway is open-source, self-hosted remote control with built-in MCP. You and your AI agents can work on the same computers, and on the [phones, tablets, emulators and simulators](devices.md) connected to them. Run the server on a public Linux machine or on your own network in local mode. Install Deskway Host on each computer you want to reach.

## Parts

| Part | Runs on | Role |
|---|---|---|
| Server (`deskway-server`) | A Linux server you run, or a computer on your local network | Accounts, computer enrollment, signaling, the TURN relay and the web client, in one Go binary |
| Web client | A supported browser | Where you sign in, manage devices and control computers. Can be installed as an app (PWA) |
| Deskway Host | Windows, macOS and Linux computers | Desktop access on Windows and macOS. Terminal, files and AI tools on all three. An optional virtual desktop on Linux |
| Deskway for Android | An Android 11 or later phone | Makes the phone a device of the account without a computer. See [the app](devices.md#the-deskway-app-for-android) |
| `deskway` | The machine running an AI client | Connects MCP clients such as Claude Code to your computers. Windows, macOS and Linux |

Video and input go directly between the browser and the computer over WebRTC when the network
allows. Otherwise they go through a TURN relay you run, which only forwards encrypted traffic. The server includes a relay and supports [additional relay nodes](self-hosting.md#relay-nodes) in public mode.
When connecting or reconnecting, the browser keeps paths the computer reports while its answer is
being verified, so it can try them as soon as that answer is applied.


## Features

### Remote control

- Windows and macOS desktops open in the browser. On touchscreens, the session offers pointer
  modes and a touchpad. Desktop, Terminal and Files share a connection to the computer.
  Another signed-in browser can take the desktop seat while the earlier browser keeps its
  terminals and files. Leaving Desktop pauses the picture and holds the seat for 30 seconds.
- Turn **Keep connected** on or off in the computer menu. The five most recently used computers are
  kept connected by default. Other connections close after two minutes without use. A computer kept
  connected shows a link mark beside its signal.
- Signed-in browsers can connect unattended when the host is online and its settings allow remote
  access. Deskway Host runs in the Windows notification area or the macOS menu bar.
- On Windows, someone must sign in locally first. With that user’s Deskway Host panel connected,
  desktop access works at the lock screen and at UAC prompts. If the panel disconnects, remote
  sessions end. macOS desktop viewing requires Screen Recording. A Mac without a monitor can
  still be controlled if macOS provides a display to capture. See the [Windows](install-host-windows.md)
  and [macOS](install-host-macos.md) guides.
- A Linux computer can run a [virtual desktop](install-host-linux.md#virtual-desktop-optional) of its
  own that opens in the browser like the others.
- A computer brings in the Android devices, iPhones, iPads, emulators and simulators it can reach.
  Turn each on in **My devices**, then open its screen like a computer's. See [Devices](devices.md).
- **Settings** (the gear in the bar at the top, or the account menu) is a page like the others: **General**
  (language, appearance, layout), **Desktop** (picture, sound, full screen on taking control, separate desktop windows
  in landscape), the terminal's shell, text and sidebar, and the shortcuts. Back returns to where you opened it.
- In **Settings**, under **Picture**, **Sharper** keeps text crisp and **Smoother** runs at up
  to 30 fps on a fast connection. The picture icon in the desktop's bar switches between the same modes.
- Open **Appearance** beside the language button to choose **Follow system**, **Light**, or
  **Dark**. The choice is saved in this browser and applies to all its Deskway windows.
- The web app can be installed on a desktop or home screen in supported browsers. Look for a
  glass phone and lens on the colourful Aurora tile. The Deskway Host uses the dark Night tile.
  On supported systems, the installed app's Terminal shortcut opens the terminals in a window of their own.
- To hear the computer in the browser, enable **Send sound when controlled** in Deskway Host on Windows or macOS and use **Sound** in the desktop's bar. The same button mutes playback. Choose **Play** if the browser pauses the sound. The control requires a negotiated audio track. Sound stops when leaving the desktop view. Linux hosts provide terminal and file access without desktop sound.
- Open **Connection details** from the connection status in the bar. **Path** shows the route, and **Sending** reports whether the picture is waiting for the network. **Connection method** changes how this computer connects or adjusts its sending rate, and shows the best received rate reached with each tried method. The browser remembers the choice for this computer. **Measure speed again** restarts the host’s bandwidth estimate when available in the desktop view.
- **Clipboard** offers **Share the clipboard with this computer**. With sharing enabled, text and HTML can pass between devices. Pictures, files and text that needs a browser gesture can be fetched with **Get it here**. Text syncs silently when the browser permits it. Use **Paste to remote** in the panel or **Paste** on a picture or permission card to paste at the remote cursor. **Send files or images** puts a single picture on the remote clipboard. Other files also go to `Downloads/Deskway`.

  When you control the computer you’re using, the browser and desktop use the same clipboard. Paste with the usual keyboard shortcut. The panel explains this and still offers **Send files or images**.

  ![The Clipboard panel, with a file to retrieve and a button to send files](images/clipboard-en.png)

### The workspace

**My computers** shows each computer as a card. Press its picture or name to open the computer page.
Press the alert on a picture to open the highest-priority terminal needing attention. The three icons beside the Deskway mark open
**Terminal**, **Desktop** and **Files**. In portrait one button opens the menu.
In landscape, switch back to the last open terminal, the screen wall or the drive list.
Drag a resource to the edge of a pane to split the tab, and drag a divider to resize the panes. Double-click a tab to name it.
Reloading restores the layout and folders. If a terminal in a split has ended, choose a
running terminal or create one in the empty slot.

The sidebar lists every computer in the order of **My computers**, each with one state: its latency,
**Connecting**, **Online**, when it was last online, or what it needs (**Computer locked**, **Sign-in needed**,
**Update required**, **Retry**). Under a computer the tool lists what it has there: terminals and their groups,
displays, places and drives. **All computers** filters the sidebar without closing tabs.
Point at a row, or tap ⋯ on a touch screen, for its actions: open
it with another tool, **Keep connected**, details, rename. Press **Command+P** on macOS
or **Ctrl+Shift+P** on Windows and Linux to find a computer, terminal or recent folder. Fold the sidebar to
icons with the button at its foot; the three tools share its width and folded state.

- **Desktop** shows the screens of all computers, or one computer's picture with its displays as tabs.
  The toolbar scrolls sideways. Press the signal beside picture quality for live connection details. Open **Mouse**
  to lock the pointer. In full screen, use the tab at the top to bring the toolbar back. Deskway asks before
  showing the computer you're using. In landscape, use **Open in a separate window** on a pane to move it out of the layout.
  You can also set desktops to open directly in separate windows. Selecting a computer then leaves the workspace
  unchanged. If the browser blocks the new window, the desktop opens in the workspace.
- **Files** lists the drives of all computers with their kind, file system and free space, or one computer's
  folders. A network drive that does not answer at once is left out. Inside a folder, press a column
  heading to sort, drag its edge to resize, and choose columns from ⋯. Drop files or folders on a place in the
  sidebar to upload them there; the open folder stays. **Open a terminal here** starts a terminal in a folder, and
  **Copy path** copies the full path to the clipboard.

Open **My devices** to add an AI client or set permissions. Open a computer's details to
review its activity record.

![Remote desktop on the left, terminal and project files stacked on the right](images/workspace-en.png)

### On-screen keyboard

**Keyboard** opens the same on-screen keyboard in Desktop and Terminal. The quick row has modifier keys, **Esc**, **Tab**, **Shift+Tab**, **Ctrl+C**, a directional joystick and **Enter**. **Hide keyboard** collapses it to the bar. **Expand keyboard** opens the keys again. **Input method** uses the device’s own input method.

- **Compose** edits text before sending. In Terminal, **Paste only** pastes the draft and **Send** pastes it and presses Enter. In Desktop, **Insert** sends the text without an Enter keystroke.
- **Images** in Terminal uploads picked, pasted or dropped images and pastes their paths. In Desktop, **Images** uses **Send files or images** and pastes automatically after transfer, even with clipboard sharing off. Files dropped on a desktop go to the computer's Downloads through the Files upload, of any size.
  If **Compose** is open in Terminal, the paths are inserted into the draft.
- Terminal input awaiting acknowledgement from the computer shows **Sending…**. The Compose draft stays in the box until the paste is acknowledged.

### Terminals

The terminals connect to online computers to show their terminal lists and activity. A terminal
opens when you show its tab or page.

The terminals open in the same page as **My computers**. From the portrait home page, tap
**My computers** or use Back to return to the list. The installed app's Terminal shortcut opens
them in a window of their own.

The computer's status explains a refusal. When a computer is locked and the account is
available, enter its sign-in password to use Terminal and Files while the desktop stays locked.
The password check applies to all pages and reconnections with the same Deskway login on this
device until the computer is unlocked. On Windows and macOS, **Access while locked** in Deskway
Host skips this check for admitted browsers of the signed-in user. It is off by default, keeps the
desktop locked and does not change AI access.
On macOS, a screen saver restricts access when the system starts requiring a password.

Deskway chooses a landscape or portrait layout when the window opens. The choice stays with
that window when you resize it, rotate it or reload. Use the layout button in the bar at the top or
the account menu to switch while keeping your open terminals.

In landscape, the sidebar scopes and finds terminals; with the sidebar folded, the picker beside
the tool icons does the same. The open tabs stay visible when you switch computers. In portrait,
browse computers and their groups on the home page, search by title, folder or computer, or filter
by computer or state. Open the **Needs attention** count to jump to waiting terminals, unread failures and unread completions across computers. Both layouts also offer this filter.
Press **Command+P** on macOS or **Ctrl+Shift+P** on Windows and Linux to open the search.
Press **Command+J** or **Alt+Shift+J**, respectively, to go to the next waiting terminal across computers.
Settings lists the shortcuts for scrolling to the top or bottom and selecting terminal text.
Typing in the search also lists the matching actions, with their shortcuts, after the terminals it finds.

Under **Notifications**, turn on Web Push and **Terminal notifications** to get a system notification when a terminal starts
waiting for an answer, or finishes while nobody has looked at its result. A wait counts after five
seconds. This browser suppresses system notifications while a Deskway page of this browser is in front, or while the terminal has
focus in Deskway Shell on the computer. **Also when Deskway is closed** delivers the notification by
web push through your browser's push service (Google, Apple, Mozilla or Microsoft), which carries only
an encrypted message. It is off by default. On iPhone and iPad, add Deskway to the Home Screen first.
Selecting a notification opens the terminal, and the app icon shows how many terminals need attention.

For alerts even while this browser is in front, configure an account [webhook](terminal-status-rules.md). The bell pauses both channels. Choose which events to receive for waiting, completed and failed tasks.

With **All computers** selected, opening a new terminal, splitting a pane or creating a group
from the sidebar footer asks you to choose when several computers are ready. The dialog starts
on the focused pane's computer, or on the computer of the pane being split. A selected computer or the
only ready computer is used directly. A group's **+** and the portrait **+** use the computer they
belong to. Each computer uses its default shell from Settings. Recognized programs such as
Claude Code and Codex show their icons while running, including when idle.

Choose a terminal to open it on this device. If another device sent input in the last ten
seconds, choose **Use it here** or **Cancel**. The device that had the terminal keeps its
last screen dimmed and offers **Continue here**. Tap the terminal title to see the computer's terminals by group, with a preview
for each one opened in this window. If the title hides, tap the grey tab to bring it back. Back
dismisses the current menu, keyboard or Files view before returning to the list. The four most
recent terminals stay open in portrait. Opening a fifth puts the least recently used one back.
When you reopen a terminal, its last screen stays visible until the output draws. In landscape, tapping a pane brings
the keyboard control and touch gestures to that pane.

Closing a pane or tab puts the terminal back and leaves its programs running. Closing or reloading
the tool also leaves them running. This browser remembers your tabs and panes for the account. To stop the
programs, choose **End terminal** from the pane or sidebar menu and confirm.

With **Reopen terminals after a restart** on in Deskway Host, a new shell starts in each terminal's
folder after the computer or Deskway Host restarts, with its group and name. Nothing that ran in
the old terminal comes back and no command is run: a terminal that ran Codex reopens as a shell in
that folder. A folder that is gone starts the shell where new terminals usually start. The switch is off by default.

**View files** opens the terminal's current folder in a layer over the terminals, full-screen in portrait.
The layer moves by its bar, resizes at its edges and corners, and fills the workspace on a double click of
its bar; it keeps the size you gave it. Its arrow goes to Files at that folder. Esc, Back or a press outside
close it, and the terminals stay as they were. **View desktop** switches to the computer's desktop in the same page.

### Terminal

Use **Shift+Enter** to insert a newline in Claude Code and Codex. With terminal search open, use
**Shift+Enter** in the search field to find the previous match. **Command+G** and
**Shift+Command+G** on macOS, or **F3** and **Shift+F3** on Windows and Linux, move to the next
or previous match even with focus in the terminal.

- In the terminals' **Settings**, **New terminals use** chooses each computer's shell when more than one is available. New terminals normally start in the last working directory the host recorded, with the home folder as fallback. Starting a terminal in a group can use that group’s folder.
- **Search** in the **Terminal** section is available for the normal buffer. It is hidden while a full-screen program uses the alternate screen. On touchscreens, swipe with one finger to scroll or pinch to resize text. Touch and hold ordinary output to enter copy mode, select text, then choose **Copy** or **Done**.
- Set **Scrollback lines** in **Settings**. At the top of the normal buffer, **Load earlier output** is available when the host has earlier output and the buffer still has room.
- On the keyboard bar, open **Manage commands** to save or edit a single line. Drag the handle to reorder commands. Choose a command under **cmd** to run it immediately. This browser stores lists separately for each account and program. Avoid saving secrets.
- When the shell marks its commands (OSC 133: fish does by itself, other shells once their shell integration is set up), each finished command gets a bar beside it, green when it succeeded and red when it failed. Select the bar to copy the command or its output, or to put the command back at the prompt, where you press Enter to run it. While you read a command's long output, its prompt stays at the top; select it to go back. **Ctrl+Up** and **Ctrl+Down** (**Command+Up** and **Command+Down** on macOS) move between commands. Deskway never changes your shell to add the marks; without them, these keys go to the program.
- Pasting several lines into a program that has not turned on bracketed paste would run each line. Deskway shows the lines and asks first.
- Opening a terminal shows progress while the channel connects, history arrives and output renders. An existing terminal is retried once automatically if opening times out. **Couldn’t open #{id}** offers **Retry** and **Choose another terminal**. If a new terminal request times out, the chooser opens so the list can be checked before starting another shell.

#### Terminal groups

By default, each terminal starts in the group for its starting folder and follows the local shell's working folder as it changes. Terminals you move to a custom group stay in that group. Custom groups appear first, followed by folder groups in name order. Use **New group…** to create a custom group. Its menu can rename it, change its colour and set a **Starting folder…**. The manual order is stored on the computer and shared by the browser's terminals and Deskway Shell.

In the terminal tool and in Deskway Shell, drag a terminal onto a group or between its rows to place it. Folder groups accept only terminals currently in that folder. **Move folder to group** routes terminals in that folder to a custom group. **Remove from custom group** puts a terminal in its current folder group until it changes folders. Group headers show working and total counts. Terminal rows mark **Working** with a ring, and can show **Done**, **Waiting** for attention or **Unseen output**. A failed turn shows **Failed**. Viewing a result clears its unread mark. Ordinary notifications do not count as requests for input. See [Terminal status rules](terminal-status-rules.md) for custom rules.

#### Files and clipboard from a terminal

- Click or tap a path in terminal output, even if it wraps across lines. Deskway checks the path on the computer running the terminal. For local files that support both actions, choose **Open** to use the default app or **Show in system file manager** to select the file in Explorer or Finder. You can also copy the path or preview supported files.
- Select a path in the output and open its context menu, or touch and hold a path. Choose **Open**, **Preview**, **Download**, **Show in Files** or **Copy path**. File actions depend on the resolved item. Preview and Show in Files open in the layer.
- In a remote terminal, press a web link to choose which device opens it or copy the link. For localhost and
  private addresses, the remote computer appears first when available. After a remote open, select **View desktop**
  in the confirmation to see it. Local web links open directly. Right-click, hold a modifier or touch and hold for options.
- `deskway-send` is available in Deskway-managed terminals on Windows, macOS and Linux. Pass one or more file paths to it. The browser shows the filenames and **Save**, with **Preview** for a single supported file.
- A live terminal program can use OSC 52 to replace your clipboard text automatically, including when it runs on another computer. If the browser refuses the write, a preview lets you choose **Copy** to try again. Replaying earlier output does not change your clipboard.

### Files

- Use **Places** to open common folders and drives. In the Files location menu, select **Enter path…** and type an absolute folder path. Folder suggestions appear as the path is typed. Select a suggestion to complete the field, then choose **Open**. Sort by name, size or modification time. Use the folder menu to show hidden items. **Search** matches names in the current folder and its subfolders.
- **Upload folder** creates the folder structure. Dropping a folder also keeps empty folders
  when the browser supplies them. Selecting a folder in a file picker can omit empty subfolders.
- Preview supported images, UTF-8 text, and audio or video with seeking. PDFs of up to 32 MiB
  open in the browser's PDF viewer when available. Use **Download** if your browser cannot display
  a file. On Windows and macOS, eligible files can open in the computer's default app.
- The preview fills the Files surface in portrait. Pinch an image to zoom and drag to pan.
  Text and image previews show bytes received. Closing the preview cancels the read.
- In Transfers, a download offers **Show original in Files** to find its source on the
  connected computer; the browser manages the saved copy. An upload offers **Open** and
  **Show in Files** for the file on the computer. Drag the floating Transfers button to move it
  out of the way.
- Larger downloads can save through the browser's download manager when the page has a
  controlling service worker. The 64 MiB limit applies to the in-memory fallback.
- Select files or folders with the checkboxes. The selection bar offers **Download**, **Move to…**, **Copy to…**, deletion and **Clear selection**. Use the folder menu to compress or send the selection.
- Move and copy use a folder picker with available space and a **New folder** action. Deskway asks about matching names as it reaches them. A move across drives verifies the copy before removing its source.
- Delete moves items to the Windows Recycle Bin or macOS Trash where available. **Delete permanently** removes the selected items and their contents. Headless Linux offers permanent deletion.
- Download a folder or multiple items as a single ZIP. **Compress** saves a named ZIP in the current folder. **Extract…** can create a folder or use the current one. Deskway refuses unsafe or unsupported archives.
- **Edit text** opens UTF-8 files up to 1 MiB. The editor preserves the byte-order mark and consistent line endings. If the file changes on disk, choose **Reload** or **Save anyway**. A further change asks again.
- **Send to another computer…** opens a freshly authorized connection in the destination's supported mode. Keep this browser open while it relays the files. Copy, move, ZIP, extract, and relay show progress and cancellation in the transfer strip.


### Accounts and devices

- **My computers** shows the installed Host version, CPU, memory and system disk usage, and
  latency from this device when connected. A computer’s page also shows its CPU model and each disk’s
  capacity. An incompatible older Host shows **Update required** in the preview. An offline computer shows **Offline** with the time since it was last seen, when known.
- A server can be shared by several people. The admin creates their accounts in **Members**, and
  each person sees and controls only their own computers.
- Sign in with your account password in each browser and on each computer you add.
- To end a browser login on a lost device, remove that login in **My devices**.
- Your instance manages accounts without a third-party login. One-time links set up an account and recover access. See [Accounts](accounts.md).

### AI control

- Local AI clients connect through `deskway mcp` without an account password. Enter the 16-character code shown by the AI client to approve it in the browser. Remote apps use the server’s HTTPS endpoint when [remote MCP](self-hosting.md#remote-mcp) is enabled.
- AI control is off until you turn it on for a device, at the level **View**, **Basic** or **Full**
  ([Access](devices.md#access)). Up to eight AI devices can use a computer alongside you. The browser
  and desktop host show their names. In the browser you can pause or end one session, and in the
  host panel disconnect one client or stop all AI control. Each host logs AI tool calls and their
  results.
- The tools cover the screen, mouse and keyboard, commands and programs, files, the clipboard,
  windows and apps, the accessibility tree, port tunnels, and for phones gestures, app installs, logs
  and notifications. See [AI clients](ai-clients.md).

### Operation

- The server is one binary with one main state file. In public mode it can obtain an HTTPS certificate from Let's Encrypt and run TURN with a per-account bandwidth limit. Local mode uses direct connections and its own certificate authority.
- The interface is available in English, Simplified Chinese, Traditional Chinese, Japanese,
  German, Spanish and Brazilian Portuguese, and follows the device's language by default.

## Security

- The browser and computer prove possession of a key derived for that computer from the account password. Those proofs bind the WebRTC descriptions and DTLS fingerprints. An AI client signs its offer with its own approved key.
- Video and input are end-to-end encrypted by WebRTC. The relay can't read them.
- The server delivers the web client's code, so whoever controls the server can change what the
  browser runs. Run the server on a machine you trust.

The full model is in [Security](security.md).

## Supported platforms

| Component | Platforms |
|---|---|
| Server | Linux with systemd (x86-64 or ARM64). Builds anywhere Go 1.26+ runs |
| Web client | Current Chrome, Edge and Safari, on desktop and mobile. Other browsers with WebRTC and H.264 may work. The automated tests use Chrome |
| Deskway Host | Windows 10 and 11 (x64), macOS 15 or later (Apple silicon and Intel), Debian 12 or Ubuntu 22.04 and later (x86-64 and ARM64: terminal, files and AI tools, with an optional virtual desktop) |
| Deskway for Android | Android 11 and later |
| Devices through a computer | Android over ADB, iPhones and iPads over USB, Android emulators. iOS simulators need a Mac with Xcode |
| `deskway` (AI clients) | Windows (x64, ARM64); macOS (Apple silicon, Intel); Linux (x86-64, ARM64) |

Deskway does not show the desktop a Linux computer already has: its virtual desktop is a separate one. Deskway is designed for unattended access to your own devices. Use another tool for one-off support on someone else’s computer. Public hosting requires a Linux server and a domain. Local mode runs on your own network.

## Where to go next

- To run your own server, see [Self-hosting](self-hosting.md).
- To install the host, see [Windows](install-host-windows.md), [macOS](install-host-macos.md)
  or [Linux](install-host-linux.md).
- To add phones, emulators and simulators, see [Devices](devices.md).
- To connect an AI client, see [AI clients](ai-clients.md).
- [Accounts](accounts.md) explains account sign-in and device management.
- [Architecture](architecture.md), [Protocol](protocol.md) and
  [Session lifecycle](session-lifecycle.md) describe how Deskway is built.
