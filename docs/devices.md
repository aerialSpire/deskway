# Devices

English · [简体中文](zh-Hans/devices.md) · [繁體中文](zh-Hant/devices.md)

An account's devices are its computers running Deskway Host, and the phones, tablets,
emulators and simulators a computer reaches for it. People and AI clients see the same list
and use each device under its own switches.

| Kind | How it joins | Its host |
|---|---|---|
| Computer (Windows, macOS, Linux) | Deskway Host signs in with the account | itself |
| Android phone or tablet, Android emulator | over ADB on a computer | that computer |
| iPhone, iPad, iOS simulator | over WebDriverAgent on a computer | that computer |
| Android phone running the Deskway app | the app signs in with the account | itself |

Each device has an opaque id. A computer keeps the id it has always had; a device a computer
reaches gets an id from that computer, which never shows its serial number, UDID or address.
The same phone on another computer is another entry.

## Turn a device on

A computer reports the phones, tablets, emulators and simulators it can reach. They appear in
**My devices** and nobody can open them until someone turns them on there. Turning a device on
grants nothing by itself: set its access next.

A server allows 10 computers per account and 32 turned-on devices per computer by default
(`deskway-server -max-hosts`, `-max-proxied`). Lowering a limit keeps what is there and only
refuses more.

## Access

Every device has its own switch, signed by a browser of the account and checked by the
computer that provides it:

| Setting | What it allows |
|---|---|
| Browser access | the account's browsers open the device's screen (for a computer also its terminals and files) |
| AI control: View | screenshots, waiting for the screen, reading the UI tree, windows and apps |
| AI control: Basic | View, plus taps, clicks, gestures, keys, typing, opening and quitting apps |
| AI control: Full | Basic, plus commands, files, the clipboard, installing and removing apps, logs, notifications and developer tools |
| Administrator rights | AI commands as an administrator (computers only) |

Turning a switch off or down applies to sessions already open, from their next call. The
system's own permissions still apply: Android's and iOS's prompts, macOS privacy settings.
On a computer, AI tools act with the rights of the user running Deskway Host, so Full on a
computer reaches whatever that user can.

A switch made before devices existed keeps what it allowed: AI control that was on is Full.

## Two entries of one phone

A phone running the Deskway app and also connected to a computer over ADB has two entries. In
the device's details you can link them, so the list shows they are the same phone and you can
switch between them. Each keeps its own switch and its own record of AI calls.

## Android over ADB

The computer needs the Android SDK Platform-Tools (`adb`) and its ADB server running
(`adb start-server`). Deskway uses that server and never starts it itself.

- **USB.** Turn on USB debugging on the phone, connect it, and allow the computer when the
  phone asks.
- **Wireless debugging.** Pair once with `adb pair HOST:PORT` and connect with
  `adb connect HOST:PORT`, as the phone's Wireless debugging screen shows.
- **Emulators** appear as soon as they run.

The screen comes from scrcpy-server 5.2, which the computer downloads once from the scrcpy
release on GitHub and checks against its SHA-256 before use.

| Shown as | Meaning | What to do |
|---|---|---|
| Unauthorized | the phone has not allowed this computer | unlock the phone and allow USB debugging |
| Offline | ADB lost the phone | reconnect the cable, or `adb reconnect` |
| Failed | the phone did not answer the computer | check `adb devices -l` on the computer |
| Can't be told apart from another device | the phone gives no serial number, or the same one as another connected phone | connect one of them at a time |

## iOS over WebDriverAgent

iPhones, iPads and simulators are reached through WebDriverAgent, which the computer downloads
once from its GitHub release and checks against its SHA-256. It starts when someone opens the
device or an AI uses it, and stops about a minute after the last use.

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
- **A real device on Windows or Linux** needs go-ios (`deskway-host ios setup --go-ios`) and a
  WebDriverAgent already signed and installed on the device from a Mac.

`deskway-host ios status` lists what was found, and `deskway-host ios diagnose` says what to fix.

| Shown as | Meaning | What to do |
|---|---|---|
| Unauthorized | the device does not trust this computer | unlock it, connect it by USB and tap Trust |
| Needs setup | signing, Developer Mode or the one-time check is missing | `deskway-host ios diagnose` |
| Offline | the device is not connected | reconnect the cable |
| Failed | the simulator shows no screen | check it in the Simulator app |

What differs from a computer or an Android phone:

- A touch is played on the device once the finger is lifted, so a drag shows after it ends.
- Files are offered for simulators only: `/<bundle id>/…` is that app's data folder, such as
  `/com.example.app/Documents`. Logs and the clipboard are also for simulators only.
- On a Mac, a real device's screen comes over USB when macOS lets Deskway Host use the camera,
  which is how macOS treats it; otherwise WebDriverAgent sends it, at a lower frame rate.
- WebDriverAgent has no sign-in of its own. It listens on this computer's loopback only, so
  nothing on the network reaches it, but while it runs any program on this computer can control
  the device through it.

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
- **Where it shows.** In Deskway alone: its programs never open on a desktop that the computer
  itself shows.
- **AI tools.** The screen tools, `windows`, `window_act`, `app_list`, `app_open`, `app_quit`,
  `ui_tree` and `ui_act`. Programs describe their controls over AT-SPI: GTK, Qt and Firefox do.
  For one that does not, `ui_tree` says so, and the AI client works from screenshots.
- **Several viewers.** With `desktop adaptive on` the screen takes the size of the browser that
  controls it. The others that watch never change it.

## Records

Each computer keeps the record of what AI clients did on it and on the devices it provides.
Each call names the device it was for and how the computer reached it. A device's details page
shows only that device's calls.

## From the command line

```sh
deskway devices                                   # the account's devices, as JSON
deskway call Pixel screenshot --save screen.jpg   # a screenshot to a file
deskway call Pixel app_install '{"path":"/home/me/app-debug.apk"}'
deskway call Pixel app_open '{"name":"com.example.app"}'
deskway call Pixel logs '{"lines":200,"filter":"example"}'
```

A device is named by its id, or by its name when no other device has it. `deskway call`
exits with status 1 when the call fails; its JSON says why. A file path in a call is a path
on the device's host: copy an APK there first with `copy_to` (from an AI client) when it was
built elsewhere.
