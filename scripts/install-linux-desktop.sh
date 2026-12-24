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

# The desktop itself: display server, window manager, session bus, fonts by name, and what lets
# programs describe their controls to AI tools.
core="xvfb openbox dbus fontconfig at-spi2-core"
# What the Dock offers, with icons and fonts that include Chinese, Japanese and Korean.
apps="lxterminal pcmanfm mousepad xdg-utils adwaita-icon-theme librsvg2-bin fonts-dejavu-core fonts-noto-cjk"
# Chinese input: Ctrl+Space switches to Pinyin. The frontends take it to GTK and Qt programs.
input="fcitx5 fcitx5-chinese-addons"
frontends="fcitx5-frontend-gtk3 fcitx5-frontend-gtk4 fcitx5-frontend-qt5 fcitx5-frontend-qt6"
# The same package on every system: from Debian itself, and on Ubuntu from Mozilla.
browser="firefox-esr"

# Whether apt can install a package.
available() {
    candidate=$(LC_ALL=C apt-cache policy "$1" 2>/dev/null | sed -n 's/^ *Candidate: //p')
    [ -n "$candidate" ] && [ "$candidate" != "(none)" ]
}

# Ubuntu ships its browsers as snaps, which do not run under a system service. Mozilla's own
# repository has Firefox ESR for amd64 and arm64. apt accepts it only when signed by the key
# below, which is trusted for nothing else. Its fingerprint is the one Mozilla published at
# https://blog.nightly.mozilla.org/2023/10/30/introducing-mozillas-firefox-nightly-deb-packages-for-debian-based-linux-distributions/
# 35BA A0B3 3E9E B396 F59C A838 C0BA 5CE6 DC63 15A3
add_mozilla() {
    echo "Adding Mozilla's package repository for Firefox: /etc/apt/sources.list.d/deskway-mozilla.sources"
    cat >/etc/apt/sources.list.d/deskway-mozilla.sources <<'SOURCES'
Types: deb
URIs: https://packages.mozilla.org/apt
Suites: mozilla
Components: main
Signed-By:
 -----BEGIN PGP PUBLIC KEY BLOCK-----
 .
 xsBNBGCRt7MBCADkYJHHQQoL6tKrW/LbmfR9ljz7ib2aWno4JO3VKQvLwjyUMPpq
 /SXXMOnx8jXwgWizpPxQYDRJ0SQXS9ULJ1hXRL/OgMnZAYvYDeV2jBnKsAIEdiG/
 e1qm8P4W9qpWJc+hNq7FOT13RzGWRx57SdLWSXo0KeY38r9lvjjOmT/cuOcmjwlD
 T9XYf/RSO+yJ/AsyMdAr+ZbDeQUd9HYJiPdI04lGaGM02MjDMnx+monc+y54t+Z+
 ry1WtQdzoQt9dHlIPlV1tR+xV5DHHsejCZxu9TWzzSlL5wfBBeEz7R/OIzivGJpW
 QdJzd+2QDXSRg9q2XYWP5ZVtSgjVVJjNlb6ZABEBAAHNVEFydGlmYWN0IFJlZ2lz
 dHJ5IFJlcG9zaXRvcnkgU2lnbmVyIDxhcnRpZmFjdC1yZWdpc3RyeS1yZXBvc2l0
 b3J5LXNpZ25lckBnb29nbGUuY29tPsLAjgQTAQoAOBYhBDW6oLM+nrOW9ZyoOMC6
 XObcYxWjBQJgkbezAhsDBQsJCAcCBhUKCQgLAgQWAgMBAh4BAheAAAoJEMC6XObc
 YxWj+igIAMFh6DrAYMeq9sbZ1ZG6oAMrinUheGQbEqe76nIDQNsZnhDwZ2wWqgVC
 7DgOMqlhQmOmzm7M6Nzmq2dvPwq3xC2OeI9fQyzjT72deBTzLP7PJok9PJFOMdLf
 ILSsUnmMsheQt4DUO0jYAX2KUuWOIXXJaZ319QyoRNBPYa5qz7qXS7wHLOY89IDq
 fHt6Aud8ER5zhyOyhytcYMeaGC1g1IKWmgewnhEq02FantMJGlmmFi2eA0EPD02G
 C3742QGqRxLwjWsm5/TpyuU24EYKRGCRm7QdVIo3ugFSetKrn0byOxWGBvtu4fH8
 XWvZkRT+u+yzH1s5yFYBqc2JTrrJvRU=
 =QnvN
 -----END PGP PUBLIC KEY BLOCK-----
SOURCES
}

echo "Updating the package lists"
apt-get update -q
if ! available "$browser"; then
    add_mozilla
    apt-get update -q
fi

packages="$core $apps $input"
# Older releases lack some of these.
for p in $frontends $browser; do
    if available "$p"; then
        packages="$packages $p"
    else
        echo "Not available here, left out: $p"
    fi
done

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

echo "Done. The host can start the virtual desktop now."
echo "On its first start the desktop downloads Cisco's OpenH264 library from ciscobinary.openh264.org"
echo "to encode its picture. OpenH264 Video Codec provided by Cisco Systems, Inc."
