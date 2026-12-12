#!/bin/sh
# Stamp a release checkout without resolving dependencies or needing a Cargo cache.
set -eu
export LC_ALL=C

invalid_tag() {
    echo "Expected a release tag vMAJOR.MINOR.PATCH[-PRERELEASE] using Cargo version syntax." >&2
    exit 2
}

[ "$#" -eq 1 ] || invalid_tag
case "$1" in *[!0-9A-Za-z.-]*) invalid_tag ;; esac
number='(0|[1-9][0-9]*)'
identifier='(0|[1-9][0-9]*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)'
printf '%s\n' "$1" | grep -Eq "^v$number\.$number\.$number(-$identifier(\.$identifier)*)?$" ||
    invalid_tag
version=${1#v}

CDPATH= cd "$(dirname "$0")/.."
# Git Bash awk honors BINMODE to preserve CRLF. Other awks already read the bytes as-is.
# A final marker keeps command substitution from trimming the last line ending.
manifest=$(awk -v BINMODE=3 -v version="$version" '
    /^\[/ { workspace = ($0 ~ /^\[workspace\.package\][[:space:]]*$/) }
    workspace && /^version = "[^"]+"/ {
        sub(/"[^"]+"/, "\"" version "\"")
        updated++
    }
    { print }
    END { if (updated != 1) exit 1; printf "." }
' Cargo.toml) || { echo "Expected one [workspace.package] version in Cargo.toml." >&2; exit 1; }

# The workspace members are the source-less packages of Cargo.lock at the workspace's version. A patched
# dependency under third_party/ has no source either, and keeps its own version.
previous=$(awk '/^\[/ { workspace = ($0 ~ /^\[workspace\.package\][[:space:]]*$/) }
    workspace && /^version = "[^"]+"/ { split($0, parts, "\""); print parts[2]; exit }' Cargo.toml)
# Keep the dependency graph and all registry/git entries exactly as Cargo resolved them.
lockfile=$(awk -v BINMODE=3 -v version="$version" -v previous="$previous" '
    function flush(    i) {
        if (version_line && !external && index(lines[version_line], "\"" previous "\"")) {
            sub(/"[^"]+"/, "\"" version "\"", lines[version_line])
            updated++
        }
        for (i = 1; i <= count; i++) print lines[i]
        count = version_line = external = 0
    }
    /^\[\[package\]\][[:space:]]*$/ { flush() }
    /^version = "[^"]+"/ { version_line = count + 1 }
    /^source = / { external = 1 }
    { lines[++count] = $0 }
    END { flush(); if (!updated) exit 1; printf "." }
' Cargo.lock) || { echo "Expected workspace package entries in Cargo.lock." >&2; exit 1; }

printf '%s' "${manifest%.}" > Cargo.toml
printf '%s' "${lockfile%.}" > Cargo.lock
printf 'Stamped Rust workspace and lockfile with %s.\n' "$version"
