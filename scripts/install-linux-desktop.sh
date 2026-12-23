#!/bin/sh
# Install what the optional virtual desktop of Deskway Host for Linux needs, on Debian 12 or
# Ubuntu 22.04 and later. The host runs without any of it; run this only to use the desktop.
# Safe to run again: it installs only the packages that are missing.
set -eu

if [ "$(id -u)" -ne 0 ]; then
    echo "Run this as root, for example: sudo sh $0" >&2
    exit 1
fi
if ! command -v apt-get >/dev/null 2>&1; then
    echo "This script needs apt (Debian or Ubuntu)." >&2
    exit 1
fi

# The desktop itself: display server, window manager, dock, application search, session bus.
core="xvfb openbox tint2 rofi dbus"
# What the dock offers, with icons and fonts that include Chinese, Japanese and Korean.
apps="lxterminal pcmanfm mousepad xdg-utils adwaita-icon-theme fonts-dejavu-core fonts-noto-cjk"
# Chinese input: Ctrl+Space switches to Pinyin.
input="fcitx5 fcitx5-chinese-addons fcitx5-frontend-gtk3 fcitx5-frontend-qt5"

echo "Updating the package lists"
apt-get update -q

packages="$core $apps $input"
# Debian packages Firefox ESR; Ubuntu ships Firefox only as a snap.
browser=""
candidate=$(LC_ALL=C apt-cache policy firefox-esr 2>/dev/null | sed -n 's/^ *Candidate: //p')
if [ -n "$candidate" ] && [ "$candidate" != "(none)" ]; then
    browser=firefox-esr
    packages="$packages $browser"
fi

missing=""
for p in $packages; do
    if ! dpkg-query -W -f '${Status}' "$p" 2>/dev/null | grep -q "install ok installed"; then
        missing="$missing $p"
    fi
done

if [ -z "$missing" ]; then
    echo "Everything the virtual desktop needs is already installed."
else
    echo "Installing:$missing"
    # shellcheck disable=SC2086 # one word per package
    DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends $missing
fi

if [ -z "$browser" ]; then
    echo "No browser package is available from apt here. On Ubuntu, Firefox is a snap: sudo snap install firefox"
fi
echo "Done. The host can start the virtual desktop now."
echo "On its first start the desktop downloads Cisco's OpenH264 library from ciscobinary.openh264.org"
echo "to encode its picture. OpenH264 Video Codec provided by Cisco Systems, Inc."
