#!/bin/sh
# Test the virtual desktop of Deskway Host for Linux against the real programs, as CI does on
# ubuntu-24.04. It installs packages (as root, or through sudo) and downloads Cisco's OpenH264,
# builds the host, and runs the tests that `cargo test` leaves out. Everything happens on virtual
# displays of its own; a desktop this computer shows is not touched.
set -eu
cd "$(dirname "$0")/.."

as_root() {
    if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

as_root sh scripts/install-linux-desktop.sh
# What the tests look with: a plain X11 terminal, a Qt editor and a decoder.
as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends xterm featherpad ffmpeg
# X servers of ordinary users put their sockets here.
as_root mkdir -p /tmp/.X11-unix
as_root chmod 1777 /tmp/.X11-unix

unset DISPLAY WAYLAND_DISPLAY XDG_RUNTIME_DIR XAUTHORITY DBUS_SESSION_BUS_ADDRESS || true
cargo build --locked -p deskway-host
# The desktop starts its Shell from the host itself, which a test binary is not.
target=$(cargo metadata --locked --no-deps --format-version 1 | sed 's/.*"target_directory":"\([^"]*\)".*/\1/')
DESKWAY_TEST_HOST="$target/debug/deskway-host" cargo test --locked -p deskway-host platform::linux -- --ignored --test-threads=1
