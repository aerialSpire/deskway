# Install Deskway Host on Windows

English · [简体中文](zh-Hans/install-host-windows.md) · [繁體中文](zh-Hant/install-host-windows.md)

Deskway Host runs on the computer you want to control. On Windows it installs as a system service,
so the computer can be reached even at the lock screen and the sign-in screen.

You need:

- 64-bit Windows 10 or Windows 11 on an x64 processor.
- An administrator account on that computer, for installing.
- A Deskway server address, such as `https://desk.example.net`, and the account the computer
  belongs to. See [Self-hosting](self-hosting.md) to run your own.
- A browser that is already signed in and approved for that account, to approve the computer.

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

Deskway Host now starts with Windows. Look for the white tile with the three-colour D in the
notification area (system tray).

## 3. Sign in this computer

The Deskway Host panel opens when installation finishes. To open it later, choose
**Open Deskway Host** from the tray icon.

1. Under **Sign in this computer**, enter the **Server address**, the **Account** and the
   **Password**, then click **Sign in**.
2. Check the account and server shown in the confirmation. Choose **Allow** only for your own
   account, or **Not now** to sign in with remote access off. Windows then asks for administrator
   approval. To enable access later, choose **Allow remote connections** in the panel.
3. The panel shows **Waiting for approval on a signed-in device** with a six-digit code. Your
   approved browser shows the request "A new computer wants to join" with the computer's name,
   address and code. Approve it there, or on the **My devices** page, only if the codes match.
4. The panel shows **Online**. The computer now appears in the browser's list of computers.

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
whose panel requested the start and members of Administrators can open the **Complete setup** or
**View** links. Windows asks for permission to add this hub's root to machine-wide browser
trust. Signing out or uninstalling removes a root the Host added. The Host joins automatically
after you set the admin password in your browser. The installer allows inbound connections
to the bundled server on Private networks. While the local service runs, **Start with Windows**
and **Keep this computer awake** stay on.

An elevated Host sign-out also turns off the local service and restores the automatic startup
and sleep prevention settings, just as stopping the local service does.

The stop dialog keeps the hub's data by default. Check **Also delete the local service data**,
choose **Stop and delete**, and approve the administrator prompt to erase it and sign the
Host out of the hub.

## 4. Allow the devices you control from

A newly approved computer adopts the account’s approved devices. When you open it from a browser the computer does not yet trust, add that browser at the computer.

- To add a device that can scan a QR code, open **Device access** in the Deskway Host panel.
  On the device page, choose **Add** (or **Add a device** if the list is empty). Scan the code
  with that device and choose **Add** on it.
- To add a device that cannot scan, open Deskway in its browser, click this computer and
  choose **Request control**. Then choose **Allow** at this computer.

The **Device access** page lists every device that may control this computer. You can remove
devices there.

## Terminal and Files

After signing in to Windows, open the computer’s page and choose **Terminal** or **Files**.
Terminal and AI commands use the first `pwsh.exe` on `PATH`, then
`%ProgramFiles%\PowerShell\7\pwsh.exe`, then Windows PowerShell from the Windows system folder.
Files starts in your profile folder. The root lists drives, and you can browse, upload, replace
and download files with your Windows account’s rights.

**Terminal** returns to the last detached shell or starts one. In the Terminal view, press
**Terminal** in the toolbar to return to a running shell or choose **New terminal**.
When Windows is locked or showing a secure prompt, take over the desktop and unlock it to
use these actions. Kept terminals continue to run while Windows is locked. When the
Windows user signs out or changes, their terminals end. An interrupted upload can resume from
the same browser page after unlocking. A computer set to view only offers desktop viewing.

Open **Terminal** from the host panel to use Deskway Shell, even while the host awaits approval
or cannot reach the server. Use **+** to open a tab and the split shortcuts in **Settings** to
create panes. Drag a divider to resize panes. Settings also lists installed monospace fonts
and lets you adjust text size, change shortcuts, and restore defaults.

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
| **Sign out** | Stops this computer using the account. Signing in again with the same account brings it back as it was. Choose **Remove from account** from the computer's menu to take it off the account |

On battery below 15%, Deskway releases the setting's keep-awake request. It requests keep-awake
again on external power or at 15% or higher. Active sessions keep their own requests. On Modern
Standby devices running on battery, Windows can end a keep-awake request on its own. Deskway
reissues it when external power returns.

The person at the computer can always see when it is being controlled, and can end any session
from the on-screen notice or from the panel.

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
| "You clicked “No” in the Windows prompt" | Run the installer again and click **Yes** when Windows asks |
| **Can't reach the server** | The server address is right and opens in a browser on this computer |
| Sign-in fails with a wrong password | Use the password chosen when setting up or recovering the account |
| Stays at **Waiting for approval on a signed-in device** | Approve the computer from an already approved browser, on **My devices** |
| The account can't add more computers | Each account can have up to 10 computers. Remove an unused computer from its menu |
| The browser shows "This computer needs an update" | Update Deskway Host to the server's version |
