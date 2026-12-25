# Deskway for Android

An Android 11+ app that makes the phone a Deskway host: it signs in to your own Deskway server
as a device of its own (`os: android`) and is controlled from your other devices. No root, ADB,
computer or developer options are needed.

The app runs the Deskway host program (the same `host/` crate as on Linux, built for Android)
from its native library folder, and talks to it over a local socket with a line-based JSON
protocol (`bridge-contract.json`, `host/src/platform/android/bridge.rs`,
`app/src/main/kotlin/com/deskway/host/bridge/Messages.kt`). The program does the sign-in, the
server connection and its reconnection, the terminal (with the app's own rights) and the
session logic; the app does what needs Android: the foreground service and its notification,
screen capture (MediaProjection + MediaCodec H.264), input and screenshots (accessibility
service), notifications (notification listener) and the permission screens.

| What works | Needs |
| --- | --- |
| Online, terminal and AI file/program tools in the app's own folders | Signed in, host started |
| Control (browser input, AI `click`/`type`/`key`/…): taps, gestures with several fingers, typing in any language, the phone's own, volume and media keys, editing keys and shortcuts in the field being edited | The Deskway accessibility service |
| Screenshots, `ui_tree`/`ui_act`, `windows`, `app_open` | The accessibility service |
| Live view (the browser's desk) | Screen recording consent; Android asks each time it starts |
| `notifications` (list, reply, dismiss) | Notification access |
| `clipboard_set`, `app_list` | Nothing more |
| The phone's files (shared storage) in Files, terminals and AI file tools | Access to all files (`MANAGE_EXTERNAL_STORAGE`), turned on in the system's settings |

What the host offers follows the permissions: browsers see the desk only while screen recording
is allowed and input only while the accessibility service is on. Android lets no app read the
clipboard from the background, quit another app, move windows, install apps or read the system
log without ADB, so those tools are not offered (`TOOLS` in host/src/platform/android/mod.rs).

Android has no way for an app to press keys in another one. A key goes to the field being edited
(as key events on Android 13 and later; before that Enter, Backspace, Delete, Left, Right, Home,
End, Ctrl+A/C/X/V and characters only), to the system (Back, Home, Recents, lock, screenshot,
volume, media), or, on Android 13 and later with no field to edit, moves the focus as a remote
control's arrows and OK do. Anything else, and input while the accessibility service is off, is
answered as not carried out, so an AI tool reports an error instead of success.

After the phone restarts and is unlocked once, and after an update of the app, the host starts again
by itself if it was running with remote access on (`BootReceiver`); live view does not, as Android asks for screen recording
anew. Android lets an app start a foreground service of type `specialUse` then, but not one of
type `mediaProjection`.

Protected screens (FLAG_SECURE) and the lock screen come out black in live view and refuse
screenshots; the system's own consent dialogs are never clicked by the app.

Its icon is the host's mark in Android's layers, drawn by `host/src/icon.rs`; the screens' colours
are the web client's (`ui/Theme.kt`), and their line icons are its icons as vector drawables.

The app's texts are in `app/src/main/res/values*/strings.xml`, in every language of the product
([docs/i18n.md](../docs/i18n.md) has the terms); lint fails when a language lacks one.

## Build

Requirements: JDK 17, the Android SDK (platform 36) and NDK `28.1.13356709`, the Rust
version `Cargo.toml` names, with `rustup +1.95.0 target add aarch64-linux-android x86_64-linux-android`.

1. Build the host program into `app/src/main/jniLibs/`:
   - Linux/macOS: `android/build-host.sh [debug|release] [arm64-v8a] [x86_64]`
   - Windows: `android\build-host.ps1 [-Profile release] [-Abi x86_64] -Perl C:\msys64\usr\bin\perl.exe`
     (OpenSSL's build needs a full Perl; Git for Windows' perl lacks modules it uses).
2. Build the app: `cd android && ./gradlew assembleDebug` (or `assembleRelease` for an
   unsigned release APK in `app/build/outputs/apk/release/`).

## Sign a release

Release APKs are built unsigned. Sign one with your own key:

```sh
keytool -genkeypair -keystore deskway.jks -alias deskway -keyalg EC -groupname secp256r1 -validity 10000
$ANDROID_HOME/build-tools/36.0.0/zipalign -P 16 -f 4 app-release-unsigned.apk app-release-aligned.apk
$ANDROID_HOME/build-tools/36.0.0/apksigner sign --ks deskway.jks --ks-key-alias deskway --out deskway.apk app-release-aligned.apk
$ANDROID_HOME/build-tools/36.0.0/apksigner verify --print-certs deskway.apk
```

Keep the keystore: updates must be signed with the same key.

## Test

- Unit tests (bridge codec against `bridge-contract.json`, H.264 access units, how fingers and
  wheel turns become strokes, text editing, picked files, restart pauses; and the screens, drawn in
  every language, where no state may move anything, into `app/build/screens/` to look at):
  `./gradlew testDebugUnitTest`. The host's side of the contract:
  `cargo +1.95.0 test -p deskway-host platform::android`.
- On an emulator (API 30+, x86_64 host program built): `./gradlew connectedDebugAndroidTest`;
  set `ANDROID_SERIAL` when more than one device is attached. The tests turn permissions on and
  off through the shell, so run them on an emulator, not on a phone in use:
  - `HostProgramTest` runs the host program in `bridge-selftest` mode: a desk session and AI
    tools through the host's gate, over the bridge, without a server.
  - `HostSessionTest` is at the host program's end of the bridge while accessibility is turned
    off and on, the phone is locked, the encoder fails, and screen recording is stopped and
    allowed again (consent given with `appops`).
  - `ControlServiceTest` taps, types, presses keys and spreads two fingers on the app's own
    screens; `EncoderTest` encodes a private virtual display.
- The whole way from signing in through the app's screens to a program run on the phone, with a real
  server: `tests/process/proxied-device.test.mjs`, which CI runs on its emulator.
