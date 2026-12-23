# Deskway for Android

An Android 11+ app that makes the phone a Deskway host: it signs in to your own Deskway server
as a device of its own (`os: android`) and is controlled from your other devices. No root, ADB,
computer or developer options are needed.

The app runs the Deskway host program (the same `host/` crate as on Linux, built for Android)
from its native library folder, and talks to it over a local socket with a line-based JSON
protocol (`bridge-contract.json`, `host/src/platform/android/bridge.rs`,
`app/src/main/kotlin/com/deskway/host/bridge/Messages.kt`). The program does the sign-in, the
server connection and its reconnection, the terminal (inside the app's sandbox) and the
session logic; the app does what needs Android: the foreground service and its notification,
screen capture (MediaProjection + MediaCodec H.264), input and screenshots (accessibility
service), notifications (notification listener) and the permission screens.

| What works | Needs |
| --- | --- |
| Online, terminal and AI file/program tools in the app's sandbox | Signed in, host started |
| Control (browser input, AI `click`/`type`/`key`/…): taps, gestures, typing in any language, Back/Home/Recents | The Deskway accessibility service |
| Screenshots, `ui_tree`/`ui_act`, `windows`, `app_open` | The accessibility service |
| Live view (the browser's desk) | Screen recording consent; Android asks each time it starts |
| `notifications` (list, reply) | Notification access |
| `clipboard_set`, `app_list` | Nothing more |
| Files from the phone | Picked in the app (system file picker); copied to Downloads in the host's home |

What the host offers follows the permissions: browsers see the desk only while screen recording
is allowed and input only while the accessibility service is on. Android lets no app read the
clipboard from the background, quit another app, move windows, install apps or read the system
log without ADB, so those tools are not offered (`TOOLS` in host/src/platform/android/mod.rs).

Protected screens (FLAG_SECURE) and the lock screen come out black in live view and refuse
screenshots; the system's own consent dialogs are never clicked by the app.

## Build

Requirements: JDK 17, the Android SDK (platform 36) and NDK `28.1.13356709`, Rust `1.95.0`
with `rustup +1.95.0 target add aarch64-linux-android x86_64-linux-android`.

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

- Unit tests (bridge codec against `bridge-contract.json`, H.264 access units, sizes, text
  editing, scrolling): `./gradlew testDebugUnitTest`. The host's side of the contract:
  `cargo +1.95.0 test -p deskway-host platform::android`.
- On an emulator (API 30+, x86_64 host program built): `./gradlew connectedDebugAndroidTest`.
  It runs the host program from the native library folder in `bridge-selftest` mode (a desk
  session and AI tools through the host's gate, over the bridge without a server), encodes a private virtual display and checks the
  key frames, and turns the accessibility service on through the shell to tap and type into the
  app's own sign-in form. Screen recording consent cannot be automated and is not covered.
