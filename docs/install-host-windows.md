# Install Deskway Host on Windows

English · [简体中文](zh-Hans/install-host-windows.md) · [繁體中文](zh-Hant/install-host-windows.md) · [日本語](ja/install-host-windows.md) · [Deutsch](de/install-host-windows.md) · [Español](es/install-host-windows.md) · [Português (Brasil)](pt-BR/install-host-windows.md)

Deskway Host runs on the computer you want to control. After Windows starts, someone must sign in at
the computer before it can be reached remotely. It stays reachable when that Windows session is locked
and its Deskway Host panel is connected.

You need:

- 64-bit Windows 10 or Windows 11 on an x64 processor.
- An administrator account on that computer, for installing.
- A Deskway server address, such as `https://desk.example.net`, and the account the computer
  belongs to. See [Self-hosting](self-hosting.md) to run your own.

## 1. Download

Open the [Releases page](https://github.com/aerialSpire/deskway/releases), pick the latest release, and download
**`DeskwayHost-Setup-windows-x64.exe`** from its **Assets** list. (The other `.exe` there,
`deskway-windows-x64.exe`, is the AI client program, not the host.)

The release builds are not code-signed. When you open the file, Windows SmartScreen may show
"Windows protected your PC". Choose **More info**, check that the file is `DeskwayHost-Setup-windows-x64.exe`,
and choose **Run anyway**.

To build it yourself instead, see [Building from source](#building-from-source).

## 2. Install

1. Run `DeskwayHost-Setup-windows-x64.exe`. The **Install Deskway Host** window opens.
2. Click **Install**. When Windows asks for administrator rights, click **Yes**.
3. The installer installs and starts the system service, then shows **Installation complete**.
   Click **Done**.

Deskway Host starts with Windows. Look for the dark tile with the glass phone and lens in the
notification area (system tray).

If the panel disconnects, all remote sessions end. The Deskway agent tries up to three times to
bring the panel back. If it still cannot connect, both Deskway services stop and the computer goes
offline. The services can start again with Windows or when someone opens Deskway Host.

Choosing **Quit** from the tray icon asks whether to stop Deskway. Confirm and approve the Windows
administrator prompt to stop both services, close the panel and take the computer offline.

## 3. Sign in this computer

The Deskway Host panel opens when installation finishes. To open it later, choose
**Open Deskway Host** from the tray icon.

1. Under **Sign in this computer**, enter the **Server address**, the **Account** and the
   **Password**, then click **Sign in**.
2. Check the account and server shown in the confirmation. Choose **Allow** only for your own
   account, or **Not now** to sign in with remote access off. Windows then asks for administrator
   approval. To enable access later, choose **Allow remote connections** in the panel.
3. The panel shows **Online**. The computer now appears in the browser's list of computers.

When the on-screen strip shows remote control, hover over it or click its warning icon. Choose
**Disable remote access**, then **Confirm**, to end remote sessions, keep Deskway shells running, and
stop programs started by AI clients.

For a [local server](self-hosting.md#local-mode), choose it under **Found on this network**
to fill **Server address**. A single result is selected automatically. You can also paste the
whole `https://name.local:port#ca=<64 hex digits>` address using the fingerprint from the
hub's startup log. The Host uses the verified root for its own connections. To open that hub
in a browser on this computer, follow the hub's [certificate guide](self-hosting.md#local-mode).

To serve your own network, choose **Run a local service here** on the sign-in screen. If you are
already signed in, open **Advanced** and choose **Run a local service here…**.
Confirm with **Run local service**, then choose **Complete setup**.
Windows asks for administrator approval to start the local service. Only the Windows account
whose panel requested the start and members of Administrators can open **Complete setup**.
Windows asks for permission to add this hub's root to machine-wide browser trust.
Signing out or uninstalling removes a root the Host added. After setting the administrator password
in your browser, choose **Enter hub password** to enroll this computer. Use **Open** to reach the
hub's sign-in page. The installer allows inbound connections
to the bundled server on Private networks. While the local service runs, **Start with Windows**
and **Keep this computer awake** stay on.

An elevated Host sign-out also turns off the local service and restores the automatic startup
and sleep prevention settings, just as stopping the local service does.

The stop dialog keeps the hub's data by default. Check **Also delete the local service data**,
choose **Stop and delete**, and approve the administrator prompt to erase it and sign the
Host out of the hub.

## Connect from a browser

Sign in on the Deskway website with the account password and open the computer from the list. Use **My devices** to remove a login. If the computer shows **Sign in again on this computer**, sign in from the Host panel with the current password.

## Terminal and Files

After signing in to Windows, open the computer’s page and choose **Terminal** or **Files**.
Ordinary AI commands use the first `pwsh.exe` on `PATH`, then
`%ProgramFiles%\PowerShell\7\pwsh.exe`, then Windows PowerShell from the Windows system folder.
Files starts in your profile folder. The root lists drives, and you can browse, upload, replace
and download files with your Windows account’s rights.

Open **Terminal** on the computer’s page to choose a running shell or start one.
The [sidebar](overview.md#the-workspace) lists the computer's terminals; the tool icons at the top
switch to Desktop and Files. See [Terminal](overview.md#terminal) for shell selection and the starting folder.
While Windows is locked, open Terminal or Files and enter the signed-in Windows account’s
password. The screen stays locked. This device can reconnect with the same Deskway login
without entering the password again until Windows is unlocked. Use
the desktop to dismiss a secure prompt or unlock Windows itself. **Access while locked**, off by default, skips the password for admitted browsers of the signed-in user; the desktop stays locked and AI access is unchanged.
Kept terminals continue to run while the screen is locked. Signing out or changing Windows
users ends their terminals. Interrupted uploads can resume on the same browser page.
A computer set to view only offers desktop viewing.

### Deskway Shell

In the Host panel, choose **Open** in the **Terminal** row to use Deskway Shell. Use **+** to open a tab and the split shortcuts in **Settings** to
create panes. Drag a divider to resize panes. Settings also lists installed monospace fonts
and lets you adjust text size, change shortcuts, and restore defaults.

Drag a tab along the strip to change its saved position. Hold it near an edge to scroll through
more tabs, or press **Esc** to return it to its original position. **Ctrl+Shift+Page Up** and
**Ctrl+Shift+Page Down** move the selected tab one position left or right.

Use **Alt+Shift+J** for the next waiting terminal, **Ctrl+Shift+Home** and **Ctrl+Shift+End**
to scroll to the top or bottom, and **Ctrl+Shift+A** to select all terminal text.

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
If a terminal connection is busy, wait a moment and select **Retry**. You can still change the default shell in **Settings**.
A pane in use on another device offers **Take over**. When the other device releases the shell,
the pane reattaches with recent output. If the connection drops, the other device has up to
60 seconds to return. Closing the window or turning remote access off leaves the shells running.
A tab's close confirmation identifies any busy shells that will stay open. They reappear as new
tabs when released.

## Settings in the panel

| Setting | What it does |
|---|---|
| **Start with Windows** | On by default. When off, the host doesn't run after a restart and shows as offline |
| **Keep this computer awake** | Requests that Windows prevent idle sleep while Deskway Host runs. The display may still turn off |
| **Lock when disconnected** | Locks Windows when a remote desktop session ends |
| **Privacy mode** | Off by default. Covers every local display while a person is connected to Screen, Terminal, or Files. The controller can keep using them. AI-only sessions do not trigger the cover |
| **Sign out** | Stops this computer using the account. Signing in again with the same account brings it back as it was. To take it off the account, open its page from **My devices** and choose **Remove from account** from its menu |

On battery below 15%, Deskway releases the setting's keep-awake request. It requests keep-awake
again on external power or at 15% or higher. Active sessions keep their own requests. On Modern
Standby devices running on battery, Windows can end a keep-awake request on its own. Deskway
reissues it when external power returns.

The person at the computer can always see when it is being controlled, and can end any session
from the on-screen notice or from the panel.

Privacy mode requires Windows 10 version 2004 or later for capture exclusion. Mouse and keyboard
input remain enabled, including input at the computer. The host
panel, its confirmations and the control strip stay visible locally. The terminal window stays
under the cover. The cover cannot appear on the Windows secure desktop, including the lock screen,
Ctrl+Alt+Del and secure UAC prompts.

### Keeping a laptop reachable with its lid closed

In Windows, open **Control Panel → Hardware and Sound → Power Options → Choose what closing
the lid does**. Set **When I close the lid** to **Do nothing** in the **Plugged in** column,
then save changes.

## Updating

Download the new release's `DeskwayHost-Setup-windows-x64.exe` and run it. It detects the installed version and
offers **Update**. Sign-in details and allowed devices are kept.

## Uninstalling

Run `DeskwayHost-Setup-windows-x64.exe` again, or use **Settings → Apps → Deskway Host → Uninstall**, then choose
**Uninstall**. The installer keeps this computer's sign-in details and allowed devices for a later
reinstall unless you check the option to delete them.
The uninstall dialog has its own **Also delete the local service data** checkbox for
`%ProgramData%\Deskway\local-server\`.
Uninstalling closes every Deskway terminal and the programs running in it. When terminals are open, the
uninstall dialog says how many.

## Building from source

On Windows, install [Rust](https://rustup.rs/) (stable, with the MSVC toolchain), the Visual Studio
C++ build tools, and CMake, then run:

```powershell
cargo build --locked --release -p deskway-host
```

The result is `target\release\deskway-host.exe`. Copy or rename it to `DeskwayHost-Setup-windows-x64.exe` and run
it. When the program's file name contains "setup", it opens the installer.
To include the local server, build `./cmd/deskway-server` with Go and set `DESKWAY_SERVER_EXE`
to the absolute path of the resulting `deskway-server.exe` before building the Host.

To try Deskway without installing the service, run `scripts\try-local.ps1`. It builds and starts
a server and the host on one Windows computer. On the first run, open the link it prints and
set up the admin account, then use that account to enroll the trial host.
In the same PowerShell session, run `.\target\release\deskway-host.exe remote-access on` to
allow connections to the trial host.

## Troubleshooting

| Symptom | Check |
|---|---|
| "Cancelled in the Windows prompt. Nothing was changed." | Run the installer again and click **Yes** when Windows asks |
| **Can't reach the server** | The server address is right and opens in a browser on this computer |
| Sign-in fails with a wrong password | Use the password chosen when setting up or recovering the account |
| **Sign in again on this computer** | Sign in locally with the current account password |
| The account can't add more computers | Each account can have up to 10 computers. In **My devices**, open an unused computer's page and remove it from its menu |
| The browser shows "Update required" | Update Deskway Host to the server's version |
