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
