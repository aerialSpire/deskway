# Verifying deskway-wda on a Mac

The unit tests run anywhere (`cargo +1.95.0 test -p deskway-wda`). Everything that needs Xcode,
a simulator or a device is in `#[ignore]` integration tests, which say "skipped" and pass on
other systems.

## Simulators (scripted)

On a Mac with Xcode, an iOS simulator runtime and Rust 1.95:

```bash
bash crates/wda/verify/mac-verify.sh
```

The script:

1. checks Xcode and `simctl`, and runs the unit tests (the crate's and the host's iOS adapter's);
2. creates two iPhone simulators (`deskway-wda-verify-1`, `-2`) on the newest iOS runtime and
   boots both;
3. runs `tests/simulator.rs`: lists the simulators, takes `simctl` screenshots, grants a privacy
   service, opens a URL, launches and stops Settings; fetches the pinned WebDriverAgent source
   (checked by SHA-256), builds it once, starts it on both simulators at once (ports 8100/9100
   and 8101/9101, bound to 127.0.0.1), and drives each one: status, session, screen size and
   scale, screenshot, UI tree, element tap (and refusal of an id from an older snapshot), find
   and click, swipe, pinch, long press, orientation, MJPEG settings and frames, typing, Home,
   app list and terminate;
4. runs the host's iOS adapter on the first simulator through the host's own tools and gate
   (`host/src/devices/ios/device_tests.rs`): it is found and reported, a preview is taken, and
   app_open, windows, screenshot, ui_tree, scroll, click, type, the clipboard, app_list, logs,
   key and app_quit are called, and `virtual_devices` lists the simulator;
5. creates, boots, shuts down, erases and deletes one more simulator through the crate;
6. on exit, shuts down and deletes the simulators it created, and only those.

Simulators need no signing. Downloads and builds stay in `~/Library/Caches/deskway-wda-verify`
(`DESKWAY_WDA_WORK`) so later runs are fast.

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
and runs the same pass as the simulators: screenshot, UI tree, taps in Settings, gestures,
typing in the Settings search field, Home. The screen stream is opened with the USB screen
capture first (CoreMediaIO, macOS 14+); the output says which path delivered frames and why it
fell back, if it did. Stop with Ctrl-C or let the test end; WebDriverAgent stops with it.

The first launch usually fails with "has not been explicitly trusted by the user": on the device
open Settings > General > VPN & Device Management, trust your developer certificate, and run
again. Other failures print the recognised reason and its fix (device locked, Developer Mode
off, no team, signing failed, profile expired).

`DESKWAY_WDA_LOOPBACK=0` starts WebDriverAgent on all of the device's interfaces instead of its
loopback only. Run once with each setting to confirm which one the USB forward needs; the
default (loopback only) keeps WebDriverAgent off the device's Wi-Fi.

### The same steps without the test

These are the commands the crate runs, for checking one step at a time. Here WebDriverAgent is
reached through the CoreDevice tunnel Xcode keeps to a USB device on iOS 17 and later, so it is
started without `USE_IP`.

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
USE_PORT=8100 MJPEG_SERVER_PORT=9100 WDA_PRODUCT_BUNDLE_IDENTIFIER=<prefix>.WebDriverAgentRunner \
  xcodebuild test-without-building -project "$P" -scheme WebDriverAgentRunner -destination id=<udid> \
  -derivedDataPath "$W/derived-device" "${SIGN[@]}"
```

In a second terminal:

```bash
xcrun devicectl list devices --json-output /tmp/d.json >/dev/null
A=$(python3 -c 'import json; d=[x for x in json.load(open("/tmp/d.json"))["result"]["devices"] if x["hardwareProperties"].get("udid")=="<udid>"][0]; print(d["connectionProperties"]["tunnelIPAddress"])')
U="http://[$A]:8100"
curl -s "$U/status"
S=$(curl -s -X POST "$U/session" -d '{"capabilities":{"alwaysMatch":{"bundleId":"com.apple.Preferences"}}}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["value"]["sessionId"])')
curl -s "$U/session/$S/screenshot" | python3 -c 'import json,sys,base64; open("/tmp/screen.png","wb").write(base64.b64decode(json.load(sys.stdin)["value"]))' && open /tmp/screen.png
# Tap the middle of a 390x844-point screen (adjust to GET $U/session/$S/window/size):
curl -s -X POST "$U/session/$S/actions" -d '{"actions":[{"type":"pointer","id":"finger1","parameters":{"pointerType":"touch"},"actions":[{"type":"pointerMove","duration":0,"x":195,"y":422},{"type":"pointerDown","button":0},{"type":"pause","duration":50},{"type":"pointerUp","button":0}]}]}'
curl -s -X DELETE "$U/session/$S"
```

Stop WebDriverAgent with Ctrl-C in the first terminal.
