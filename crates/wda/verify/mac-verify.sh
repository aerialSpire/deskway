#!/usr/bin/env bash
# Verifies deskway-wda on a Mac with Xcode: the unit tests, then WebDriverAgent on two new iPhone
# simulators at once, then the host's iOS adapter on one of them through the host's own tools,
# then a simulator's create/boot/erase/delete. It removes only the
# simulators it created. Real devices are checked by hand; see README.md next to this script.
#
#   bash crates/wda/verify/mac-verify.sh
#
# DESKWAY_WDA_WORK     downloads and builds, kept between runs (default ~/Library/Caches/deskway-wda-verify)
# DESKWAY_WDA_RUST     the cargo toolchain argument (default +1.95.0; set it empty for the default toolchain)
set -euo pipefail

cd "$(dirname "$0")/../../.."
export DESKWAY_WDA_WORK="${DESKWAY_WDA_WORK:-$HOME/Library/Caches/deskway-wda-verify}"
rust="${DESKWAY_WDA_RUST-+1.95.0}"

fail() { echo "mac-verify: $*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || fail "this script runs on macOS"
xcodebuild -version >/dev/null 2>&1 || fail "Xcode is missing or not selected: install it, open it once, then sudo xcode-select -s /Applications/Xcode.app"
xcrun simctl help >/dev/null 2>&1 || fail "xcrun simctl does not run; open Xcode once to finish its setup"
command -v cargo >/dev/null || fail "cargo is missing (https://rustup.rs)"
command -v cmake >/dev/null || fail "cmake is missing (https://cmake.org/download); the host's audio codec is built with it"
xcodebuild -version | head -1

echo "== unit tests"
cargo $rust test -p deskway-wda
cargo $rust test -p deskway-host devices::ios

# The newest available iOS runtime and the newest iPhone type it supports, from simctl's JSON.
read -r runtime device_type < <(xcrun simctl list runtimes -j | /usr/bin/python3 -c '
import json, sys
runtimes = [r for r in json.load(sys.stdin)["runtimes"] if r.get("platform") == "iOS" and r.get("isAvailable")]
if not runtimes:
    sys.exit("no available iOS simulator runtime: install one in Xcode > Settings > Components")
r = runtimes[-1]
phones = [t for t in r.get("supportedDeviceTypes", []) if t.get("productFamily") == "iPhone"]
if not phones:
    sys.exit("the iOS runtime supports no iPhone")
print(r["identifier"], phones[-1]["identifier"])
') || true
[ -n "${device_type:-}" ] || fail "no iOS simulator runtime with an iPhone type"
echo "== runtime $runtime, device type $device_type"

created=()
cleanup() {
    # The guard keeps bash 3.2 (macOS's) from failing on an empty array under set -u.
    for udid in ${created[@]+"${created[@]}"}; do
        xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
        xcrun simctl delete "$udid" >/dev/null 2>&1 || true
        echo "removed simulator $udid"
    done
}
trap cleanup EXIT

for n in 1 2; do
    udid=$(xcrun simctl create "deskway-wda-verify-$n" "$device_type" "$runtime")
    created+=("$udid")
    echo "created simulator $n: $udid"
done
for udid in "${created[@]}"; do
    xcrun simctl bootstatus "$udid" -b >/dev/null
    echo "booted $udid"
done

echo "== WebDriverAgent on two simulators"
DESKWAY_WDA_SIMULATORS="${created[0]},${created[1]}" \
    cargo $rust test -p deskway-wda --test simulator -- --ignored --nocapture --test-threads=1 wda_runs_on_two_simulators_at_once

echo "== the host's iOS adapter on a simulator"
xcrun simctl shutdown "${created[1]}"
DESKWAY_TEST_SIMULATOR="${created[0]}" \
    cargo $rust test -p deskway-host devices::ios::device_tests -- --ignored --nocapture --test-threads=1

echo "== simulator lifecycle"
cargo $rust test -p deskway-wda --test simulator -- --ignored --nocapture a_simulator_is_created_booted_erased_and_deleted

echo "mac-verify: all checks passed"
