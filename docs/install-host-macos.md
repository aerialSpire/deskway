# Install Deskway Host on macOS

English · [简体中文](zh-Hans/install-host-macos.md) · [繁體中文](zh-Hant/install-host-macos.md) · [日本語](ja/install-host-macos.md) · [Deutsch](de/install-host-macos.md) · [Español](es/install-host-macos.md) · [Português (Brasil)](pt-BR/install-host-macos.md)

Deskway Host runs on the Mac you want to control and lives in the menu bar. In the browser,
open the Mac’s desktop to use its screen, keyboard, clipboard and desktop file transfer.
Desktop control requires Screen Recording and Accessibility. You can also use **Terminal**
or **Files** on the computer’s page. Before you sign in to macOS, the Mac appears offline.

You need:

- macOS 15 or later, on Apple silicon or Intel. The release app is a universal binary, so the
  same download works on both.
- A Deskway server address, such as `https://desk.example.net`, and the account the Mac belongs
  to. See [Self-hosting](self-hosting.md) to run your own.

## 1. Download and install

1. Open the [Releases page](https://github.com/aerialSpire/deskway/releases), pick the latest release, and download
   **`DeskwayHost-macos-universal.dmg`** from its **Assets** list. (The `deskway-macos-arm64` and
   `deskway-macos-x64` files there are the AI client programs, not the host.)
2. Open the DMG and drag **Deskway.app** into **Applications**.
3. Open Deskway from Applications. Look for the dark tile with the glass phone and lens.

The release app is ad-hoc signed, not notarized by Apple. If macOS says it can't verify the app,
open **System Settings → Privacy & Security**, find the message about Deskway near the bottom, and
choose **Open Anyway**. This is needed once for each version.

To build it yourself instead, see [Building from source](#building-from-source).

<a name="3-sign-in-this-mac"></a>

## 2. Sign in this Mac

1. Under **Sign in this computer**, enter the **Server address**, the **Account** and the
   **Password**, then click **Sign in**.
2. Check the account and server shown in the confirmation. Choose **Allow** only for your own
   account, or **Not now** to sign in with remote access off. To enable access later, choose
   **Allow remote connections** in the panel.

For a [local server](self-hosting.md#local-mode), choose it under **Found on this network**
to fill **Server address**. A single result is selected automatically. You can also paste the
whole `https://name.local:port#ca=<64 hex digits>` address using the fingerprint from the
hub's startup log. The Host uses the verified root for its own connections. To open that hub
in a browser on this Mac, follow the hub's [certificate guide](self-hosting.md#local-mode).

To serve your own network, choose **Run a local service here** on the sign-in screen. If you are
already signed in, open **Advanced** and choose **Run a local service here…**.
Confirm with **Run local service**, then choose **Complete setup**. Approve the prompt to trust
this hub's root for SSL in your login keychain and set the admin password
in the browser. Choose **Enter hub password** to sign this computer in. Local service keeps **Open at login** and **Keep this computer awake** on.
To remove the server's files and sign out of the hub, check **Also delete the local service data**
in the stop dialog, then choose **Stop and delete**.
The files are in `~/Library/Application Support/Deskway/local-server/`.

<a name="2-grant-permissions"></a>

## 3. Grant permissions

Click the monochrome Deskway Host icon in the menu bar to open its panel. While a required
permission is missing, the status shows **macOS permissions needed**.

1. Click **Allow Screen Recording**, and turn on Deskway Host in the System Settings page that
   opens. When macOS offers to quit and reopen the app, accept, or click **Restart Deskway** in the
   panel.
2. Click **Allow Accessibility**, and turn on Deskway Host in System Settings. This lets remote
   mouse and keyboard input reach the Mac.

As you grant the required permissions, the panel shows **Screen Recording allowed** or
**Accessibility allowed** until both are granted. If you dismissed a request, the panel offers
**Open Screen Recording settings** or **Open Accessibility settings** instead.

To skip folder-by-folder prompts during file transfers or AI file operations, click
**Open Full Disk Access settings** in the panel and turn on this optional permission for Deskway
Host. Choose **Quit & Reopen** when macOS offers it, or click **Restart Deskway** in the panel to
bring the Host back.

The ad-hoc signature identifies one specific build, so macOS may ask for these permissions again
after an update. When the panel shows **Online**, the Mac appears in the browser’s computer list.

## Connect from a browser

Sign in on the Deskway website with the account password and open the computer from the list. Use **My devices** to remove a login. If the computer shows **Sign in again on this computer**, sign in from the Host panel with the current password.

## Starting at login and staying awake

Finishing setup turns on **Open at login** and **Keep this computer awake**.

- **Open at login** opens Deskway Host after you sign in to macOS. If the panel shows
  **Login item awaiting approval**, click **Approve the login item in System Settings** and allow
  Deskway under **General → Login Items & Extensions**.
- **Keep this computer awake** prevents idle system sleep while Deskway Host runs. On battery
  below 15%, Deskway releases the setting's request and reapplies it on external power or at 15%
  or higher. Active sessions keep their own requests. The display may still turn off between
  sessions. A desk session wakes the display.

You can turn each setting on or off separately when the local service is stopped. Signing out in the panel also removes the login item and stops keeping
the Mac awake. If macOS keeps the login item, Deskway Host removes it the next time it opens
signed out.

A Mac laptop sleeps when its lid is closed unless it is in macOS closed-display mode, which
requires external power, an external display, and a keyboard and mouse or trackpad. Deskway
cannot change this macOS behavior.

## Using a Mac remotely

- Use the remote keyboard's Command key for Mac shortcuts such as ⌘C and ⌘V.
- With several displays, the browser shows a preview of each and can switch between them.
- Current browsers draw the pointer locally. For older browsers, the pointer is drawn into the
  video. To leave it out of the video, start Deskway Host with `DESKWAY_CAPTURE_CURSOR=0` in its
  environment.
- To lock the Mac, send Control-Command-Q with the remote keyboard. While you stay signed in to
  macOS and the permissions are granted, you can type the Mac's password at the lock screen in the
  remote view. Signing out of macOS closes Deskway Host.
- Clipboard sharing is off until you turn it on in the session toolbar. Once it is on, text, HTML
  and pictures copied on one side can be pasted on the other. Files copied on the Mac can be
  fetched with **Get it here**.
- **Send files or images** sends to the Mac. Files go to `Downloads/Deskway` and the clipboard.
  macOS may ask for access to Downloads the first time. See [Remote control](overview.md#remote-control)
  for clipboard sharing and retrieving files from the Mac.
- The Mac can be controlled without a monitor attached when macOS provides a display to capture.
- During a session, the Deskway Host menu and panel appear in the video. The notice with the
  disconnect button and the border remain visible on the Mac itself. Hover over the notice or
  click its warning icon, then choose **Disable remote access** and **Confirm** to end remote
  sessions, keep Deskway shells running, and stop programs started by AI clients.

Settings and the sign-in token are stored in `~/Library/Application Support/Deskway/host.json`.

**Privacy mode** in the host panel is off by default. While a person is connected to Screen,
Terminal, or Files, it covers every local display and the controller can keep using those views.
AI-only sessions do not trigger the cover. The host panel,
its confirmations and the control strip stay visible locally. The terminal window stays under the
cover. Mouse and keyboard input still works, including input at the Mac. The cover cannot appear
on the macOS login or lock screen.

Ordinary AI commands use `$SHELL -lc` or `/bin/zsh -lc` if `SHELL` is unset. Deskway appends
the directories your interactive shell adds to PATH. A login profile that resets PATH drops
them.

## Terminal and Files

Choosing **Quit** in the Dock or pressing **Command+Q** closes the panel and Deskway Shell window. Deskway Host keeps running in the menu bar. To stop the host, choose **Quit** from its menu bar icon.

**Files** starts in your home folder and lets you browse, upload and download
with your macOS account’s rights. Terminal and Files work without Screen Recording or
Accessibility. If macOS blocks access to a folder, Files shows the denial at that folder.
The host panel has an optional **Open Full Disk Access settings** button. The shell runs with
Deskway Host’s privacy permissions, which can differ from the Terminal app’s permissions.

Open **Terminal** on the computer’s page to choose a running shell or start one.
The [sidebar](overview.md#the-workspace) lists the computer's terminals; the tool icons at the top
switch to Desktop and Files. See [Terminal](overview.md#terminal) for shell selection and the starting folder.
While the screen is locked, enter the signed-in local macOS account’s password in Terminal
or Files. The screen stays locked. This device can reconnect with the same Deskway login
without entering the password again until the Mac is unlocked. **Access while locked**, off by default, skips the password for admitted browsers of the signed-in user; the desktop stays locked and AI access is unchanged. Kept terminals
continue to run, and interrupted transfers can resume on the same page. Switching users
ends workspace access. Logging out ends the host and its terminals.
A computer set to view only offers desktop viewing.

### Deskway Shell

In the Host panel, choose **Open** in the **Terminal** row to use Deskway Shell. Use **+** to open a tab and the split shortcuts in **Settings** to
create panes. Drag a divider to resize panes. Settings also lists installed monospace fonts
and lets you adjust text size, change shortcuts, and restore defaults.

Drag a tab along the strip to change its saved position. Hold it near an edge to scroll through
more tabs, or press **Esc** to return it to its original position. **Ctrl+Shift+Page Up** and
**Ctrl+Shift+Page Down** move the selected tab one position left or right.

**Command+W** closes the focused pane, **Option+Command+W** closes its tab, and
**Shift+Command+W** closes the Shell window. **Ctrl+Tab** and **Ctrl+Shift+Tab** also switch to
the next or previous tab. Use **Command+J** for the next waiting terminal, **Command+Home** and
**Command+End** to scroll to the top or bottom, and **Command+A** to select all terminal text.

When more than one shell is available, **New terminals use** in **Settings** changes the shell for new tabs and panes.

The **Groups** sidebar lists terminals by group. Drag its seam to change its width, or
double-click the seam to reset it. Select a group header to fold or expand its rows. The header
shows the working count and total. An expanded row shows the terminal number, name and tags on the
first line, status on the second and title on the third. See [Terminal groups](overview.md#terminal-groups)
for membership and ordering.

Drag a pane heading or a sidebar row onto a pane to split it. The left and right thirds span
the pane’s height. In the middle column, the top and bottom thirds split above and below.
The preview shows **Place on the left**, **Place on the right**, **Place above** or **Place below**.
Drop a pane heading in the centre of another pane in the same tab to **Swap positions**.
Refused drops explain why, including when a sidebar row is dropped in the centre or a swap
is attempted across tabs.

Opening or closing errors appear in the affected pane, with **Retry** and **Close this pane**.
A pane in use on another device offers **Take over**. When the other device releases the shell,
the pane reattaches with recent output. If the connection drops, the other device has up to
60 seconds to return. Closing the window or turning remote access off leaves the shells running.
A tab's close confirmation identifies any busy shells that will stay open. They reappear as new
tabs when released.

Deskway stays in the Dock while its panel or Shell window is open, including while minimized.

## Updating

Quit Deskway Host (**Quit** in its menu bar menu), download the new release's DMG and replace
`Deskway.app` in Applications. macOS may ask for the permissions again.

## Uninstalling

If this Mac runs the local service, use the stop dialog before uninstalling. To erase
the hub's data and sign the Mac out of the hub, select **Also delete the local service data**.
By default the data stays in `~/Library/Application Support/Deskway/local-server/`.

Click **Sign out** in the Host panel. If this Mac ran its own hub, approve any macOS prompt
to remove the root Deskway Host added. Then, in the browser, open the Mac's page from **My devices** and choose **Remove from account** from its menu,
quit Deskway Host, and move `Deskway.app` from Applications to the Trash. To remove its
settings too, delete `~/Library/Application Support/Deskway`.

## Building from source

On an Apple silicon Mac with macOS 15 or later, install [Rust](https://rustup.rs/), Go, CMake,
and Apple's command-line developer tools (`xcode-select --install`), then run:

```sh
./scripts/build-mac-host.sh --install          # build, install to /Applications and open it
./scripts/build-mac-host.sh --dmg              # bin/DeskwayHost-macos-arm64.dmg (Apple silicon only)
./scripts/build-mac-host.sh --universal-dmg    # bin/DeskwayHost-macos-universal.dmg (Apple silicon and Intel)
```

`--universal-dmg` needs the Intel Rust target: `rustup target add x86_64-apple-darwin`. Run
`--install` again to update an installed copy in place.

## Troubleshooting

| Symptom | Check |
|---|---|
| The browser shows a black screen | Screen Recording is allowed for the installed Deskway Host, and the app was reopened after allowing it |
| Video works but mouse and keyboard don't | Accessibility is allowed for Deskway Host |
| Permissions are on but still reported missing after an update | Remove Deskway Host from both lists in System Settings, then allow it again |
| **Can't reach the server** | The server address opens in Safari on this Mac |
| **Sign in again on this computer** | Sign in locally with the current account password |
