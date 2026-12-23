#!/usr/bin/env bash
# Builds the pinned WebDriverAgent for an iPhone simulator, unsigned, to see that its source still
# builds with this Mac's Xcode. Made for CI: it needs no Apple account and boots no simulator.
#
#   bash crates/wda/verify/build-wda.sh
#
# DESKWAY_WDA_WORK     downloads and builds, kept between runs (default a folder in TMPDIR)
# DESKWAY_WDA_RUST     the cargo toolchain argument (default +1.95.0; set it empty for the default toolchain)
set -euo pipefail

cd "$(dirname "$0")/../../.."
rust="${DESKWAY_WDA_RUST-+1.95.0}"

[ "$(uname -s)" = Darwin ] || { echo "build-wda: this script runs on macOS" >&2; exit 1; }
xcodebuild -version

# The source's URL and checksum are in crates/wda/src/xcodebuild.rs, which the test uses.
cargo $rust test -p deskway-wda --test simulator -- --ignored --exact --nocapture the_pinned_wda_builds_for_a_simulator
