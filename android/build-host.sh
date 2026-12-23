#!/usr/bin/env bash
# Builds the Deskway host for Android on Linux or macOS (on Windows: build-host.ps1) and places
# it where the app packages it:
# app/src/main/jniLibs/<abi>/libdeskway_host.so (an executable named like a library, so the
# installer extracts it to the app's native library folder, the one place an app may run).
#
#   android/build-host.sh [debug|release] [abi...]     abi: arm64-v8a x86_64 (default: both)
#
# Needs ANDROID_NDK_HOME (or ANDROID_HOME/ANDROID_SDK_ROOT with ndk/<NDK_VERSION>), and the Rust
# version Cargo.toml names (rust-version) with the Android targets (rustup +<version> target add
# aarch64-linux-android x86_64-linux-android). OpenSSL is built from source by the openssl-src crate (native-tls
# "vendored"), which needs perl and make.
set -euo pipefail

NDK_VERSION=28.1.13356709
API=30

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
rust="$(sed -n 's/^rust-version = "\(.*\)"$/\1/p' "$root/Cargo.toml")"
[ -n "$rust" ] || { echo "no rust-version in $root/Cargo.toml" >&2; exit 1; }
profile="${1:-debug}"
case "$profile" in debug|release) shift || true ;; *) profile=debug ;; esac
abis=("$@")
[ ${#abis[@]} -eq 0 ] && abis=(arm64-v8a x86_64)

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
ndk="${ANDROID_NDK_HOME:-$sdk/ndk/$NDK_VERSION}"
[ -d "$ndk" ] || { echo "NDK not found at $ndk (set ANDROID_NDK_HOME)" >&2; exit 1; }
case "$(uname -s)" in
  Linux) host_tag=linux-x86_64 ;;
  Darwin) host_tag=darwin-x86_64 ;;
  *) echo "on Windows, use build-host.ps1" >&2; exit 1 ;;
esac
bin="$ndk/toolchains/llvm/prebuilt/$host_tag/bin"
export ANDROID_NDK_HOME="$ndk" ANDROID_NDK_ROOT="$ndk"

for abi in "${abis[@]}"; do
  case "$abi" in
    arm64-v8a) target=aarch64-linux-android ;;
    x86_64) target=x86_64-linux-android ;;
    *) echo "unknown abi $abi" >&2; exit 1 ;;
  esac
  upper="$(echo "$target" | tr 'a-z-' 'A-Z_')"
  lower="${target//-/_}"
  export "CARGO_TARGET_${upper}_LINKER=$bin/$target$API-clang"
  export "CC_${lower}=$bin/$target$API-clang"
  export "AR_${lower}=$bin/llvm-ar"
  export "RANLIB_${lower}=$bin/llvm-ranlib"
  flags=()
  [ "$profile" = release ] && flags=(--release)
  (cd "$root" && cargo "+$rust.0" build --locked -p deskway-host --target "$target" ${flags[@]+"${flags[@]}"})
  out="$here/app/src/main/jniLibs/$abi"
  mkdir -p "$out"
  cp "$root/target/$target/$profile/deskway-host" "$out/libdeskway_host.so"
  echo "built $out/libdeskway_host.so"
done
