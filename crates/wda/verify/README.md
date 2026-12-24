# Verifying deskway-wda on a Mac

The unit tests run anywhere (`cargo +1.95.0 test -p deskway-wda`). Everything that needs Xcode,
a simulator or a device is in `#[ignore]` integration tests, which say "skipped" and pass on
other systems.

## Checked on

| What | Computer | Result |
|---|---|---|
| Simulators, iOS 27.0, two at once | macOS 27.0.1, Xcode 27.2 (Apple silicon) | `mac-verify.sh` passes, 2026-12-24 |
| iPhone or iPad on a Mac, over USB or WebDriverAgent | | not checked yet |
| iPhone or iPad on Windows or Linux, with go-ios | | not checked yet |

Add a row for each device, system and Xcode the steps below passed on.

## Simulators (scripted)

On a Mac with Xcode, an iOS simulator runtime, Rust 1.95 and CMake:

```bash
bash crates/wda/verify/mac-verify.sh
```

The script:

1. checks Xcode and `simctl`, and runs the unit tests (the crate's and the host's iOS adapter's);
2. creates two iPhone simulators (`deskway-wda-verify-1`, `-2`) on the newest iOS runtime and
   boots both;
3. runs `tests/simulator.rs`: lists the simulators, takes `simctl` screenshots, finds an app's
   data folder; fetches the pinned WebDriverAgent source (checked by SHA-256), builds it once,
   starts it on both simulators at once (ports 8100/9100 and 8101/9101, bound to 127.0.0.1), and
   drives each one: session, launching Settings, screen size and turn, screenshot, UI tree and
   finding an element again in a newer one, swipes, two fingers of which one starts later,
   typing, a key press and replacing the text of the search field, MJPEG settings and frames,
   Home and terminate;
4. runs the host's iOS adapter on the first simulator through the host's own tools and gate
   (`host/src/devices/ios/device_tests.rs`): it is found and reported, a preview is taken, and
   app_open, windows, screenshot, ui_tree, ui_act with set_value, scroll, type, the clipboard,
   app_list, the file tools, logs, key and app_quit are called, two fingers touch it, and
   `virtual_devices` lists the simulator;
5. creates, boots, shuts down, erases and deletes one more simulator through the crate;
6. on exit, shuts down and deletes the simulators it created, and only those.

Simulators need no signing. Downloads and builds stay in `~/Library/Caches/deskway-wda-verify`
(`DESKWAY_WDA_WORK`) so later runs are fast.

## The WebDriverAgent build alone (CI)

`bash crates/wda/verify/build-wda.sh` builds the pinned source for an iPhone simulator without
signing or booting anything: enough to see that a new Xcode still compiles it.

## Real device (by hand)

Signing, trust and Apple sign-in are done by the person at the Mac; nothing here signs on
anyone's behalf or stores keys.

Before you start:

- Xcode > Settings > Accounts: sign in with your Apple account. Note your team ID (10
  characters). A free account works; its profiles expire after 7 days, then build again.
- Pick a bundle ID prefix of your own, e.g. `com.yourname.deskway`.
- Connect the iPhone or iPad by USB, unlock it and tap Trust. On iOS 16 and later turn on
  Settings > Privacy & Security > Developer Mode and restart when asked.
- Find the UDID: `xcrun devicectl list devices --json-output /tmp/d.json`, then
  `hardwareProperties.udid` of your device in `/tmp/d.json` (the Identifier column of the
  plain listing is CoreDevice's own id, not the UDID).

Run:

```bash
DESKWAY_WDA_DEVICE=<udid> DESKWAY_WDA_TEAM=<team id> DESKWAY_WDA_BUNDLE_PREFIX=<prefix> \
  cargo +1.95.0 test -p deskway-wda --test real_device -- --ignored --nocapture
```

It checks the device with `devicectl` (paired, Developer Mode), builds and signs WebDriverAgent
with your team and prefix, starts it, forwards its two ports to 127.0.0.1 over USB (usbmuxd),
and runs the same pass as the simulators: screenshot, UI tree, gestures and text in
Settings, Home. The screen stream is opened with the USB screen
capture first (CoreMediaIO, macOS 14+); the output says which path delivered frames and why it
fell back, if it did. Stop with Ctrl-C or let the test end; WebDriverAgent stops with it.

The first launch usually fails with "has not been explicitly trusted by the user": on the device
open Settings > General > VPN & Device Management, trust your developer certificate, and run
again. Other failures print the recognised reason and its fix (device locked, Developer Mode
off, no team, signing failed, profile expired).

WebDriverAgent listens on the device's loopback only, so it is not reachable over the device's
Wi-Fi; the USB forward is the way in. **This is the first thing to confirm on a real device**:
the crate's tests cannot show that usbmuxd reaches a server bound to the device's loopback. If
"WDA reports" is printed and "WDA ready" then times out, it does not.

The USB screen capture counts as using a camera on macOS: it is used only when the program that
runs the test may use one (System Settings > Privacy & Security > Camera, e.g. Terminal).
Otherwise the test reports the fallback to MJPEG.

### Through the host

With the same team and prefix, the host's own way to the device:

```bash
deskway-host ios setup --team <team id> --bundle-prefix <prefix>   # starts WebDriverAgent once to check it
deskway-host ios status                                            # the device is "ready"
deskway-host ios diagnose                                          # what is wrong, with the tools' own output
```

The running host then offers the device within ten seconds. Open it, then check: the picture
turns with the device, two fingers zoom in Maps, arrows and Command+A work in Notes, unplugging
ends the session, and WebDriverAgent leaves the device about a minute after the last use.

### The same steps without the test

These are the commands the crate runs, for checking one step at a time.

```bash
W=~/Library/Caches/deskway-wda-verify            # holds WebDriverAgent-16.15.3 after a test run
P=$W/WebDriverAgent-16.15.3/WebDriverAgent.xcodeproj
SIGN=(-allowProvisioningUpdates -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM=<team id> \
      CODE_SIGN_STYLE=Automatic "CODE_SIGN_IDENTITY=Apple Development" \
      PRODUCT_BUNDLE_IDENTIFIER=<prefix>.WebDriverAgentRunner)

# Build and sign (once).
xcodebuild build-for-testing -project "$P" -scheme WebDriverAgentRunner -destination id=<udid> \
  -derivedDataPath "$W/derived-device" "${SIGN[@]}"

# Start; it runs until Ctrl-C. Wait for the line ServerURLHere->http://...:8100<-ServerURLHere.
USE_PORT=8100 MJPEG_SERVER_PORT=9100 USE_IP=127.0.0.1 WDA_PRODUCT_BUNDLE_IDENTIFIER=<prefix>.WebDriverAgentRunner \
  xcodebuild test-without-building -project "$P" -scheme WebDriverAgentRunner -destination id=<udid> \
  -derivedDataPath "$W/derived-device" "${SIGN[@]}"
```

In a second terminal, forward the two ports over USB (`brew install libimobiledevice`; the crate
speaks to usbmuxd itself) and leave it running:

```bash
iproxy -u <udid> 8100:8100 9100:9100
```

In a third:

```bash
U="http://127.0.0.1:8100"
curl -s "$U/status"
S=$(curl -s -X POST "$U/session" -d '{"capabilities":{"alwaysMatch":{"bundleId":"com.apple.Preferences"}}}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["value"]["sessionId"])')
curl -s "$U/session/$S/screenshot" | python3 -c 'import json,sys,base64; open("/tmp/screen.png","wb").write(base64.b64decode(json.load(sys.stdin)["value"]))' && open /tmp/screen.png
# Tap the middle of a 390x844-point screen (adjust to GET $U/session/$S/window/rect):
curl -s -X POST "$U/session/$S/actions" -d '{"actions":[{"type":"pointer","id":"finger1","parameters":{"pointerType":"touch"},"actions":[{"type":"pointerMove","duration":0,"x":195,"y":422},{"type":"pointerDown","button":0},{"type":"pause","duration":50},{"type":"pointerUp","button":0}]}]}'
curl -s -X DELETE "$U/session/$S"
```

Stop WebDriverAgent with Ctrl-C in the first terminal.
