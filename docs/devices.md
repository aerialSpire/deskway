# Devices

English · [简体中文](zh-Hans/devices.md) · [繁體中文](zh-Hant/devices.md) · [日本語](ja/devices.md) · [Deutsch](de/devices.md) · [Español](es/devices.md) · [Português (Brasil)](pt-BR/devices.md)

An account's devices are its computers running Deyrion Host, and the phones, tablets,
emulators and simulators a computer reaches for it. People and AI clients see the same list
and use each device under its own switches.

| Kind | How it joins | Its host |
|---|---|---|
| Computer (Windows, macOS, Linux) | Deyrion Host signs in with the account | itself |
| Android phone or tablet, Android emulator | over ADB on a computer | that computer |
| iPhone, iPad, iOS simulator | over WebDriverAgent on a computer | that computer |
| Android phone or tablet running the Deyrion app | the app signs in with the account | itself |

Each device has an opaque id. A computer keeps the id it has always had; a device a computer
reaches gets an id from that computer, which never shows its serial number, UDID or address.
The same phone on another computer is another entry.

## Turn a device on

A computer reports the phones, tablets, emulators and simulators it can reach, up to 64. They
appear in **My devices** under **Phones and tablets**, and nobody can open them until someone
presses **Turn on** there. Turning a device on grants nothing by itself: set its access next.

A computer can also turn on what it finds by itself. Open the computer's page and choose the
kinds under **Turn on new devices**: phones, tablets, Android emulators, iOS simulators. The
choice belongs to that computer and also applies to what it has already found. A device you
turned off yourself stays off, and access stays off until you allow it. The setting shows once
the computer has found a device.

**Turn off** in a device's menu takes it out of the workspace and clears its access settings,
its link and its AI record in Deyrion's pages. You can turn it on again as long as its computer
finds it.

A server allows 10 computers per account and 32 turned-on devices per computer by default
(`deskway-server -max-hosts`, `-max-proxied`). Lowering a limit keeps what is there and only
refuses more.

## Access

Every device has its own switch, signed by a browser of the account and checked by the
computer that provides it. Both settings are on the device's page. AI control
is also beside the device's name in **My devices**. Letting AI do more asks first:

| Setting | What it allows |
|---|---|
| **Allow browser access** | the account's browsers open the device's screen (and, of one that runs Deyrion itself, its terminals and files) |
| **Allow AI control**: **View** | screenshots, waiting for the screen, reading the UI tree, windows and apps |
| **Basic** | View, plus taps, clicks, gestures, keys, typing, opening and quitting apps |
| **Full** | Basic, plus commands, files, the clipboard, installing and removing apps, logs, notifications and developer tools; on a Windows computer or a Mac also commands as an administrator |

A computer, and a phone running the Deyrion app, lets the account's browsers in until you turn
that off. A device reached through a computer lets nobody in until you allow it.

Browser access is turned off and on again on the device's page. AI control is separate and goes on.
Remote access is another switch, on the computer or phone itself: it closes the device to browsers and AI
alike, and can only be turned on again there. While either is off, browsers get no picture, load,
terminal list or notifications from the device, and its page says which switch it is.

Turning a switch off or down applies to sessions already open, from their next call. The
system's own permissions still apply: Android's and iOS's prompts, macOS privacy settings.
On a computer, AI tools act with the rights of the user running Deyrion Host, so Full on a
computer reaches whatever that user can. Basic can use anything on the screen, a terminal window
included.

A switch made before devices existed keeps what it allowed: AI control that was on is Full.

## Two entries of one phone

A phone running the Deyrion app and also connected to a computer has two entries. So has a phone
connected to two computers. To link two entries, open the page of one of them and choose the
other under **Same device as**. The same menu then has two more choices:

- **Use this entry first** makes this entry the preferred one.
- **Switch over when one is offline** lets the other entry stand in while the preferred one is
  offline. Without it, the page of an offline entry offers to use the other one, and you decide.

Each entry keeps its own id, switches and record of AI calls. One person at a time uses the
screen of the phone, whichever entry they opened. While someone uses it through one entry, AI
input through the other one is refused with `in_use`.

With **Switch over when one is offline** on, an AI client that gives the name of either entry
gets the preferred one while it is online, and the other one otherwise. An id always means that
entry. A call that was sent is never sent again through the other entry.

## What the browser offers

| Device | Screen and input | Several fingers | Shared clipboard | Files and pictures to the desktop | Terminals and Files |
|---|---|---|---|---|---|
| Computer with a screen | yes | no | yes | yes | yes |
| Android over ADB | yes | yes | text | no | no |
| iPhone, iPad, iOS simulator | yes | yes | no | no | no |
| Deyrion app for Android | yes | yes | no | no | yes, once **Files** is allowed on the phone |

AI clients reach more than this. What each device's tools can do is in
[AI clients](ai-clients.md#tools).

## Look into a device

These views show what is on a device beside its screen. A view appears only for devices that
offer it.

| View | What it shows | What you can do there | Devices |
|---|---|---|---|
| **Apps** | installed apps; on a computer also the programs that are running | open, quit; on a phone also uninstall | all with a screen |
| **Elements** | the elements of a window: role, value, position. The chosen one is outlined on the screen | press, focus, set a value, toggle, select, expand, collapse | all with a screen |
| **Log** | the newest lines of the system log | filter, pause | Android over ADB, simulators |
| **Notifications** | what the phone shows now | reply | the Deyrion app for Android |

- **A phone, emulator or simulator.** Press **Device tools** in the toolbar of its screen. The panel
  opens beside the screen, or below it in a narrow window. **Open in its own view** in the panel
  puts the view in a place of its own.
- **Any device.** Open its menu in the workspace and choose the view.

On a computer these views need the workspace unlocked, as Terminal and Files do. To act on a
device, keep its desktop open on the same page.

## While an AI client works

- Marks on the screen show where the AI client presses and drags, and the element it acts on. They
  are drawn in your browser only, so no screenshot or recording has them.
- The client's name stands in the toolbar of the screen and in the AI card of the device's page.
  Press it to choose **Pause**, **Resume** or **End session**. A paused client stays connected, and its
  calls to this computer and the devices it provides are refused until you resume it. A client whose
  session you ended can connect again while AI control is on.

## Android over ADB

A computer reaches Android devices through its ADB server. If one is already running, Deyrion
uses it. If there is none, install `adb` in one of two ways:

- `deskway-host android setup --install-adb --accept-sdk-license` downloads Google's Platform-Tools
  into Deyrion's own folder. The option says that you accept
  [Google's terms](https://developer.android.com/studio/terms). Deyrion then starts this ADB
  server whenever none is running. Google has no build for Linux on ARM64: install your
  distribution's `adb` package there.
- Use an `adb` you already have, and run `adb start-server` after each start of the computer.
  Deyrion does not start an `adb` that it did not install.

Then connect the device:

- **USB.** Turn on USB debugging on the phone, connect it, and allow the computer when the
  phone asks.
- **Wireless debugging.** Pair once with `deskway-host android pair HOST:PORT CODE`, then
  connect with `deskway-host android connect HOST:PORT`. The phone's Wireless debugging screen
  shows the code and both addresses. `deskway-host android disconnect HOST:PORT` ends it.
- **Emulators** appear as soon as they run.

A phone on USB and wireless debugging at once is one device. `deskway-host android status` lists
what was found. These commands are for the person at the computer. No AI tool runs them.

| Shown as | Meaning | What to do |
|---|---|---|
| Permissions needed | the phone has not allowed this computer | unlock the phone and allow USB debugging |
| Offline | ADB lost the phone | reconnect the cable, or `adb reconnect` |
| Can't connect | the phone did not answer the computer | check `adb devices -l` on the computer |
| Can't be told apart from another device | the phone gives no serial number, or the same one as another connected phone | connect one of them at a time |

Text that no key types, such as accents or Chinese, goes through the phone's clipboard and stays
there.

## iOS over WebDriverAgent

iPhones, iPads and simulators are reached through WebDriverAgent. It starts when someone opens
the device or an AI uses it, and stops about a minute after the last use.

- **Simulators** need a Mac with Xcode. A booted simulator appears by itself. The first use
  builds WebDriverAgent, which takes minutes.
- **A real device on a Mac** also needs your Apple development team. Connect it by USB, tap Trust,
  turn on Developer Mode, then run once:

  ```sh
  deskway-host ios setup --team TEAM_ID --bundle-prefix com.example.deskway
  ```

  Setup builds and signs WebDriverAgent with your team and starts it once on each connected
  device. With a free Apple account the signature expires after 7 days; opening the device again
  renews it.
- **A real device on Windows or Linux** needs a WebDriverAgent already signed and installed on
  the device from a Mac, and go-ios on this computer. Pass the bundle prefix it was signed with:

  ```sh
  deskway-host ios setup --go-ios --bundle-prefix com.example.deskway
  ```

  Windows also needs the Apple Devices app or iTunes, Linux the `usbmuxd` package.

`deskway-host ios status` lists what was found, and `deskway-host ios diagnose` says what to fix.
Both start WebDriverAgent once on a connected device where it has not run yet. A real device can
be opened only after that.

| Shown as | Meaning | What to do |
|---|---|---|
| Permissions needed | the device does not trust this computer | unlock it, connect it by USB and tap Trust |
| Setup needed | signing, Developer Mode or the one-time check is missing | `deskway-host ios diagnose` |
| Offline | the device is not connected | reconnect the cable |
| Can't connect | the simulator shows no screen | check it in the Simulator app |

What differs from a computer or an Android phone:

- A touch is played on the device once the finger is lifted, so a drag shows after it ends.
- AI tools for files, logs and the clipboard are for simulators only. A file path starts with the
  app: `/<bundle id>/…` is that app's data folder, such as `/com.example.app/Documents`.
- On a Mac, a real device's screen comes over USB when macOS lets Deyrion Host use the camera,
  which is how macOS treats it; otherwise WebDriverAgent sends it, at a lower frame rate.
- WebDriverAgent has no sign-in of its own. It listens on this computer's loopback only, so
  nothing on the network reaches it, but while it runs any program on this computer can control
  the device through it.

## The Deyrion app for Android

The app makes an Android 11 or later phone a host of its own. It needs no root, ADB or computer.

1. Download `Deskway-android-unsigned.apk` from the
   [release](https://github.com/aerialSpire/deyrion/releases) and sign it with your own key, as
   [Sign a release](../android/README.md#sign-a-release) shows. Android installs signed apps only.
   Keep the key: an update must be signed with the same one.
2. Install the signed APK on the phone and open it.
3. Sign in to your own Deyrion server with the account's name and password.
4. Check the account and server. Choose **Allow remote access** to connect or **Not now** to stay signed in without allowing connections. You can change this under **Remote access**. If the app cannot confirm your choice, the host stays stopped. Retry or choose **Not now** without signing in again. Then allow the features you need:

| In the app | Android's permission | What it is for |
|---|---|---|
| **Control** | the Deyrion accessibility service | input from the browser and AI clients, screenshots, reading the elements on the screen, opening apps |
| **Live view** | screen recording. Android asks each time it starts | the live screen in the browser |
| **Notifications** | notification access | listing notifications, and answering or clearing one |
| **Files** | access to all files | the phone's photos, downloads, documents and other files, in the browser's Files and terminals and for AI clients |

The browser shows the screen only while live view is allowed, and sends input only while control
is on.

After the phone restarts and is unlocked once, and after an update of the app, the app goes online
again by itself if it was running with remote access on, but **Live view** has to be allowed again.

Opening the phone's screen turns it on and keeps it on for as long as it is open. An AI tool that
looks at the screen or acts on it does the same for a minute. Files and terminals need no screen.

No app gets past a PIN, pattern or password: a phone that locked has to be unlocked by hand, and on
recent versions of Android (from an update of Android 15 on) locking also ends **Live view**. A
phone that stays in one place and has to work with nobody beside it needs its screen lock turned
off. Anyone who picks it up can then use it. **No screen lock** in the app shows how the phone is
set and opens that setting.

Xiaomi, Redmi and POCO phones also keep an app from opening another one, and say nothing. For
`app_open`, allow Deyrion to open new windows while it runs in the background, among its
permissions in the phone's settings.

What the app can't do, because Android lets no app do it:

- Read the clipboard, quit another app, install or remove apps, or read the system log. Connect
  the phone to a computer over ADB for those.
- Show the lock screen and screens that apps protect. They are black in the browser and AI
  screenshots of them are refused.
- Press every key in another app. Text, editing keys and the phone's own keys work; an AI tool
  answers with an error for a key it could not press. Android 13 and later takes more keys.

With **Files** allowed, the Files tool opens the phone's shared storage (`/storage/emulated/0`, also
`/sdcard`), and AI clients are told that folder by `device_info`. Terminals and commands run with the
app's own rights and reach it too. Without it, only the app's own folders are open. Android keeps what
other apps store privately, such as a messenger's chat history, and `Android/data` and `Android/obb`
closed either way.

## A Linux computer's virtual desktop

A Linux computer has terminals and files, and a screen once its optional virtual desktop is
installed: [install it](install-host-linux.md#virtual-desktop-optional) with
`install-linux-desktop.sh`. The computer then works like any other with a screen, under the same
switches.

- **What starts it.** Opening its screen, or an AI client that opens an app or sends input. The
  picture in **My devices**, a screenshot and the other AI tools that only look never start a
  stopped desktop. It keeps running, with its apps, when nobody is connected.
- **What is on it.** A Dock with a terminal, files, Firefox and a text editor, a search for apps
  and windows (**Super+Space**), and Pinyin input (**Ctrl+Space**).
- **Where it shows.** In Deyrion alone: its programs never open on a desktop that the computer
  itself shows.
- **AI tools.** The screen tools, the clipboard, `windows`, `window_act`, `app_list`, `app_open`,
  `app_quit`, `ui_tree` and `ui_act`. Programs describe their controls over AT-SPI: GTK, Qt and
  Firefox do. For one that does not, `ui_tree` says so, and the AI client works from screenshots.
- **Several viewers.** With `desktop adaptive on` the screen takes the size of the browser that
  controls it. The others that watch never change it.

## Optional components

Deyrion Host does not include these. It downloads each from its publisher when it is first
needed, or when you run its command, and checks it against a SHA-256 kept in Deyrion. A download
that does not match is deleted and never used. The computer's proxy settings (`HTTPS_PROXY`)
apply.

| Component | What for | Check it | Install or repair it |
|---|---|---|---|
| scrcpy-server 5.2 | the screen of an Android device over ADB | `deskway-host android status` | `deskway-host android setup` |
| Platform-Tools (`adb`) 37.0.3 | the ADB server, when the computer has none | `deskway-host android status` | `deskway-host android setup --install-adb --accept-sdk-license` |
| WebDriverAgent 16.15.3 (source) | iPhones, iPads and simulators on a Mac | `deskway-host ios diagnose` | `deskway-host ios setup` with your team, or the first use of a simulator |
| go-ios 1.3.2 | iPhones and iPads on Windows and Linux | `deskway-host ios status` | `deskway-host ios setup --go-ios` with the bundle prefix |
| Linux desktop packages | the virtual desktop | `deskway-host desktop diagnose` | `sudo sh install-linux-desktop.sh`, then restart the service |
| Cisco OpenH264 2.7.0 | the virtual desktop's picture | `deskway-host desktop diagnose` | start the desktop |

scrcpy-server and OpenH264 are checked again before each use, and one that fails its checksum is
fetched again. Platform-Tools, go-ios and WebDriverAgent are checked before they are unpacked. To
repair one of them, delete its unpacked folder in Deyrion Host's folder (`android` for
Platform-Tools, `ios` for the other two) and run its command again.

## Records

Each computer keeps the record of what AI clients did on it and on the devices it provides.
Each call names the device it was for and how the computer reached it. A device's page shows
only that device's calls, under **AI activity**.

## From the command line

`deskway` is the [AI client program](ai-clients.md). This example builds an app on one machine and
tries it on a phone, `Pixel`, connected to a computer, `Mac mini`. `deskway devices` shows a
device's host in `host`.

```sh
# On the machine where deskway runs: the APK is built here.
./gradlew assembleDebug

deskway devices                                     # the account's devices, as JSON

# From this machine to the computer the phone is connected to.
deskway copy-to "Mac mini" "$PWD/app/build/outputs/apk/debug/app-debug.apk" /Users/me/app-debug.apk

deskway install Pixel /Users/me/app-debug.apk       # a path on Mac mini, not on the phone
deskway open Pixel com.example.app                  # a package name from app_list
deskway call Pixel logs '{"lines":200,"filter":"example"}'
deskway screenshot Pixel screen.jpg                 # saved on this machine
```

| Path in | Whose path it is |
|---|---|
| `copy-to DEVICE FROM TO` | `FROM` is on the machine running `deskway`, `TO` on the device named |
| `copy-from DEVICE FROM TO` | `FROM` is on the device named, `TO` on the machine running `deskway` |
| `install DEVICE PATH` | on the computer that provides the device, on its own disks |
| `screenshot DEVICE FILE`, `call … --save FILE` | on the machine running `deskway` |
| `run` and the `fs_*` tools | on the device named |

Installing needs level Full on the phone and on the computer whose file it reads.

A device is named by its id, or by its name when no other device has it. A command exits with
status 1 when its call fails, and its JSON says why. The other commands are in
[AI clients](ai-clients.md#commands).
