# Install Deskway Host on Linux

English · [简体中文](zh-Hans/install-host-linux.md) · [繁體中文](zh-Hant/install-host-linux.md) · [日本語](ja/install-host-linux.md) · [Deutsch](de/install-host-linux.md) · [Español](es/install-host-linux.md) · [Português (Brasil)](pt-BR/install-host-linux.md)

Deskway Host runs as a headless service on Linux. Use the browser for terminal and file access, or an approved AI client for commands, files and tunnels.
It can also run an optional [virtual desktop](#virtual-desktop-optional) of its own.

## What you need

- Debian 12 or Ubuntu 22.04 or later, on x86-64 (`amd64`) or ARM64 (`arm64`), with systemd.
  The release builds use glibc 2.35 and dynamically link OpenSSL 3.0
  (`libssl.so.3` and `libcrypto.so.3`). Install your distribution's OpenSSL runtime and CA
  certificates.
- A Deskway server address, the account's name and password, and a browser signed in
  to that account. See [Self-hosting](self-hosting.md) to run your own server.
- Administrator access to install the service and a dedicated ordinary user with a home
  directory to run it. A signed-in browser or an approved AI client can do what this user can do. Use
  an unprivileged account and grant it sudo rights only if you intend to allow that access.

## 1. Download and verify

Use the tag of a release that contains the Linux host archives on the
[Releases page](https://github.com/aerialSpire/deskway/releases). Run these commands in a
fresh download directory.

```sh
tag=RELEASE_TAG
arch=$(dpkg --print-architecture)
package="deskway-host-linux-$arch"
base="https://github.com/aerialSpire/deskway/releases/download/$tag"
curl -fLO "$base/$package.tar.gz" &&
  curl -fLO "$base/SHA256SUMS" &&
  awk -v file="$package.tar.gz" '$2 == file' SHA256SUMS | sha256sum --check &&
  tar -xzf "$package.tar.gz" &&
  cd "$package"
```

The checksum check must print `OK` for the archive before it is extracted.

## 2. Install and enroll

This example uses the Linux user `deskway-host`. Replace the server address and Deskway account
name with your own. Enter the account password at the prompt.

```sh
sudo useradd --create-home --shell /bin/bash deskway-host
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sudo -H -u deskway-host /usr/local/bin/deskway-host enroll \
  --server https://desk.example.net --user me --name "Build server"
```

For a [local server](self-hosting.md#local-mode), pass the whole
`https://name.local:port#ca=<64 hex digits>` address to `--server`. Use the fingerprint
from the hub's startup log. Enrollment saves the verified root in the Host's state directory
for its own connections. To open the hub in a browser on this computer, follow the hub's
[certificate guide](self-hosting.md#local-mode).

Enrollment saves the computer's sign-in and exits. The host and enrollment use the same state
directory, `$XDG_STATE_HOME/deskway` or `~/.local/state/deskway` under the host user. The commands
here use the home-directory default. If you set `XDG_STATE_HOME`, use the same absolute value
for enrollment, the service and local commands.

After entering the password, check the account and server and answer `y` to allow remote
connections. For unattended enrollment, pass `--allow-remote` to enable access. Without a terminal
or that flag, enrollment leaves access off. To enable it later, run
`sudo -H -u deskway-host /usr/local/bin/deskway-host remote-access on` on the Host computer.

## 3. Start the service

```sh
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway-host.service
sudo journalctl -u deskway-host.service -f
```

The computer appears after you sign in. For local sign-in again, stop the service, run the enrollment command as the service user with the same state directory, then restart the service.

To let an approved [AI client](ai-clients.md) use the computer, turn on **Allow AI control** for it
in **My devices**, under **Permissions**, in the browser.

## Terminal and Files

When the Linux computer is online, choose **Terminal** or **Files** below the
desktop notice on its page. **Files** can open the host user’s home directory without starting a shell. Use the path above the entries to go to an ancestor or the
root. Scroll for more entries and use **Refresh** to see changes. The folder menu creates
folders. Each entry’s menu can rename or delete it.
Opening a symbolic link to a folder shows the resolved path and operates on that folder's
entries. Deleting a symbolic link removes the link itself. Files uses the host user's permissions
and can show hidden entries. The host writes each operation's device, path and outcome to its
output, which systemd sends to the journal.

Use **Upload** in the Files bar or drop files into the folder. To download a regular file,
choose **Download** in its entry's menu. Transfers run one at a time. The bottom strip
opens a list of waiting, interrupted, active, completed and failed transfers in both views.
Transfers resume automatically after the session reconnects while the same page is open.
The list marks files that passed SHA-256 verification. Use **Try again** on a failed or cancelled
transfer while its source is available.

Uploads have no Deskway size limit. If the name belongs to a regular file, choose **Skip** or
**Replace** after comparing the two files' sizes and dates. A choice can apply to the remaining
name conflicts in that batch. When replacing a file, the original stays intact until the upload
is complete and verified. If the original changes, Files asks again. Use **Choose** on the
transfer row to reopen the question. Folders and symbolic links are refused.

Where the browser offers a save picker with writable file access, it streams to the selected
file without a Deskway size limit. Cancel is available until the browser starts closing the
file. A file newly created by the picker may remain empty if the transfer is cancelled.
If the page is controlled by Deskway’s file-stream service worker, Files can stream directly
to the browser’s download manager without a Deskway size limit. If neither method is available,
Files keeps up to 64 MiB per download in memory. After verification, select **Save** on the
transfer row to hand the file to the browser. Dismissing the row or leaving the session
releases the download from memory.

See [Files](overview.md#files) for search, folder suggestions and other file operations.

The host stages uploads beside the destination, using reserved names
`.deskway-upload-<32 lowercase hex digits>.partial`. Files lists live partials and refuses to
rename or delete them. The host removes them on cancellation or when the owning session can no
longer resume. Partials left by a host that stopped unexpectedly are swept after one hour, at
startup in the host user's home and when any folder is listed.
The journal records the device, direction, path, file size, outcome and any replacement once per transfer.

Choose **Terminal** on the computer’s page to open an existing shell or start one. The
[sidebar](overview.md#the-workspace) lists its terminals, places and drives. See [Terminal](overview.md#terminal)
for shell selection, the starting folder and terminal controls.

**Disconnect** leaves the terminal and its programs running. If another device or tab holds the
computer, Deskway asks before taking over. On return, replay restores private modes
such as bracketed paste and the alternate screen. Colours, cursor position for
non-full-screen programs, scroll regions and character sets can be lost when older output
is discarded. Full-screen programs redraw when notified of the terminal size, and shells
redraw their prompts.

In the terminal's Disconnect dialog, choose **Close the terminal and disconnect** to end the
shell and its jobs. If closing fails, Deskway shows an error in the attached terminal.
You can also type `exit`. Shells stay running when detached or when remote access is turned off.
Stopping, updating or rebooting the host ends all its terminals and their jobs.
The host writes terminal opens, departures, returns and closures to its output, which systemd
sends to the journal.
To use another browser, sign in there with the account password.

Approved AI clients can also run commands, work with files and open tunnels. You approve
the computer and manage its AI access in the browser.

AI commands use `$SHELL -lc` or `/bin/sh -lc` if `SHELL` is unset. Deskway appends the
directories the host user's interactive shell adds to PATH. A login profile that resets PATH,
as Debian's does, drops them.

## Virtual desktop (optional)

The host can run one graphical desktop of its own, for programs that need a screen. It does not
show or take over a desktop the computer already has. Once its packages are installed, the
computer's page shows a screen like any desktop computer's, and approved AI clients get the
tools for the screen, windows, apps and their controls. The desktop starts when a device opens
its screen, or an AI client opens an app or sends input, and keeps running when nobody is
connected, so programs stay open between visits. A preview or an AI screenshot never starts it.
While nobody watches, nothing is captured or encoded.

The host itself needs no graphics packages. The desktop needs a display server, a window manager
and a few programs. The release archive includes a script that installs them with apt. Run it
once as an administrator:

```sh
sudo sh install-linux-desktop.sh
```

The script lists the packages it installs and skips those already present. It installs Xvfb,
Openbox, a terminal (LXTerminal), a file manager (PCManFM), a text editor (Mousepad), Firefox
ESR, fonts that include Chinese, Japanese and Korean, fcitx5 with Pinyin input, and AT-SPI, which
lets programs describe their controls to AI tools. On Debian, Firefox ESR comes from Debian.
Ubuntu ships Firefox only as a snap, which does not run under a system service, so there the
script adds Mozilla's package repository (`/etc/apt/sources.list.d/deskway-mozilla.sources`)
with Mozilla's signing key. Then restart the service so the host offers the desktop:

```sh
sudo systemctl restart deskway-host.service
```

Without these packages the host offers terminals and files only, as before.

The desktop's picture is encoded with Cisco's OpenH264 library. Deskway does not include it:
the first time the desktop starts, the host downloads Cisco's build for the computer's
processor from `ciscobinary.openh264.org` (about 0.7 MB), checks it against the checksum
recorded in Deskway, and keeps it in the desktop's folder. Later starts check the saved copy
again. If it cannot be downloaded, for example without internet access, the desktop does not
start and the host reports why. The host's proxy settings (`HTTPS_PROXY`) apply to the
download. Cisco's binary is used only while the virtual desktop runs. Stop the desktop to stop
using it, and delete the `openh264` folder to remove it. Cisco's licence for the binary is in
`third_party/openh264/BINARY_LICENSE.txt` in the source code.

OpenH264 Video Codec provided by Cisco Systems, Inc.

On the desktop:

- The Dock at the bottom centre holds the terminal, the file manager, the browser and the editor,
  then the other apps that have windows open. Click an icon to start the app, switch to its window
  or minimize it. With several windows open, a click lists them. Right-click for a new window, or
  to minimize or close the app's windows.
- **Super+Space**, or the first button of the Dock, searches open windows and installed apps. Type
  part of a name in any language the app has one in and press **Enter**.
- **Alt+Tab** switches windows. Drag a title bar to move a window and its edges to resize it.
- **Ctrl+Space** switches between the keyboard layout and Pinyin when fcitx5 is installed.

The screen is 1920×1080 unless another size is set, up to 3840×2160 in steps of 8 pixels. It can
also follow the size of the browser window that controls the desktop, after that size has
settled. Open windows stay when the size changes.

The desktop's clipboard is shared with the controlling browser as text. Files sent to the
desktop go to the host user's Downloads folder (`XDG_DOWNLOAD_DIR` when set, in the environment or
in `~/.config/user-dirs.dirs`). The desktop has no sound and no lock screen.

### The desktop command

Run these as the host user, with the same state directory as the service:

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host desktop status
```

| Command | What it does |
|---|---|
| `desktop status` | Says whether the desktop is stopped, starting or running, and at which size. |
| `desktop start` | Starts the desktop now, without waiting for a device or an AI client. |
| `desktop stop` | Stops the desktop and closes its programs. It starts again when its screen is opened, or an AI client opens an app or sends input. |
| `desktop restart` | Stops and starts the desktop. |
| `desktop resolution 1600x900` | Sets the screen size, now and for later starts. |
| `desktop adaptive on` or `off` | Turns following the controlling browser window's size on or off. |
| `desktop diagnose` | Lists missing packages, Chinese input, the encoder download and the end of the desktop's log. It works while the service is stopped. |

`start`, `stop` and `restart` need the service to be running. `resolution` and `adaptive` are
saved while it is stopped and apply when it starts.

If the display server stops unexpectedly, the host starts the desktop again after a pause that
grows from one second to one minute, and the programs that were open close. If the window
manager, the Dock or the input method stops, only that program starts again and the windows stay
open. Stopping or restarting the host service ends the desktop and its programs.

The display server listens only on a local socket, never on the network, and accepts only
programs that present the desktop's key. The host creates a new key at each start, readable
only by the host user. The desktop's configuration, key and log are kept in the `desktop` folder
of the host's state directory, for example `~/.local/state/deskway/desktop`. The desktop's
programs write to `desktop.log` there, and Cisco's library is in its `openh264` folder. Programs on the desktop run as the host user, like
terminals and AI commands.

## Stop AI control locally

Run this as the host user, who can read the state directory and signal the running host.

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host stop-ai
```

The command ends an active AI session and keeps AI control stopped until a signed-in browser
turns **Allow AI control** on again in **My devices**. It also works while the service is down, using the
computer's saved AI setting. It reports whether AI control stopped or was already inactive.
A failure to confirm the result gives a nonzero exit status.

An AI client that may run commands works as the same user as the host, so this command is a
convenience, not a barrier against a client that is already misbehaving. To cut access off for
certain, stop the service, which also ends everything AI clients started:
`sudo systemctl stop deskway-host.service`.

## Updating

Download and verify the new archive as above. From the extracted directory, run:

```sh
sudo systemctl stop deskway-host.service
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start deskway-host.service
```

The service starts with the existing enrollment and AI settings. Stopping the service
ends the commands and programs AI clients started on this computer.

## Uninstalling

In **My devices**, open the Linux computer's page and choose **Remove from account** from its menu, then disable and remove the service.

```sh
sudo systemctl disable --now deskway-host.service
sudo rm /etc/systemd/system/deskway-host.service /usr/local/bin/deskway-host
sudo systemctl daemon-reload
```

To erase the local sign-in and settings too, delete the host user's Deskway state directory.
