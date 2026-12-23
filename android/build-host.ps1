# Builds the Deskway host for Android on Windows and places it where the app packages it:
# app/src/main/jniLibs/<abi>/libdeskway_host.so (see build-host.sh, which does the same on
# Linux and macOS and documents why the program is named like a library).
#
#   android/build-host.ps1 [-Profile debug|release] [-Abi arm64-v8a,x86_64] [-Perl <perl.exe>]
#
# OpenSSL is built from source (native-tls "vendored"). Its build needs a full Perl (Git for
# Windows' perl lacks modules it uses; MSYS2's /usr/bin/perl works): pass -Perl or set PERL.
# The folder of that Perl goes first on PATH so make runs its recipes with the same runtime's
# sh. The NDK provides make.
param(
    [ValidateSet('debug', 'release')] [string] $Profile = 'debug',
    [ValidateSet('arm64-v8a', 'x86_64')] [string[]] $Abi = @('arm64-v8a', 'x86_64'),
    [string] $Perl = $env:PERL
)
$ErrorActionPreference = 'Stop'

$NdkVersion = '28.1.13356709'
$Api = 30
$Root = Split-Path $PSScriptRoot -Parent
$Rust = (Select-String -Path (Join-Path $Root 'Cargo.toml') -Pattern '^rust-version = "(.*)"$').Matches[0].Groups[1].Value
$Sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$Ndk = if ($env:ANDROID_NDK_HOME) { $env:ANDROID_NDK_HOME } else { Join-Path $Sdk "ndk/$NdkVersion" }
if (-not (Test-Path $Ndk)) { throw "NDK not found at $Ndk (set ANDROID_NDK_HOME)" }
# Forward slashes: make runs recipes through sh, which would eat backslashes.
$Ndk = (Resolve-Path $Ndk).Path -replace '\\', '/'
if (-not $Perl) { throw 'Set -Perl (or PERL) to a full Perl, for example C:\msys64\usr\bin\perl.exe' }
& $Perl -MIPC::Cmd -MLocale::Maketext::Simple -e 1
if ($LASTEXITCODE -ne 0) { throw "$Perl lacks modules OpenSSL's build needs; use MSYS2's perl" }

$Bin = "$Ndk/toolchains/llvm/prebuilt/windows-x86_64/bin"
$env:PATH = "$(Split-Path $Perl -Parent);$Ndk/prebuilt/windows-x86_64/bin;$env:PATH"
$env:PERL = $Perl -replace '\\', '/'
$env:ANDROID_NDK_HOME = $Ndk
$env:ANDROID_NDK_ROOT = $Ndk

foreach ($a in $Abi) {
    $Target = @{ 'arm64-v8a' = 'aarch64-linux-android'; 'x86_64' = 'x86_64-linux-android' }[$a]
    $Upper = $Target.ToUpper().Replace('-', '_')
    $Lower = $Target.Replace('-', '_')
    Set-Item "env:CARGO_TARGET_${Upper}_LINKER" "$Bin/$Target$Api-clang.cmd"
    # clang itself rather than its per-target wrapper script, which the cc crate rewrites with a
    # backslash; the target and API level go in the flags instead.
    Set-Item "env:CC_$Lower" "$Bin/clang.exe"
    Set-Item "env:CFLAGS_$Lower" "--target=$Target$Api"
    Set-Item "env:AR_$Lower" "$Bin/llvm-ar.exe"
    Set-Item "env:RANLIB_$Lower" "$Bin/llvm-ranlib.exe"
    $Flags = @('build', '--locked', '-p', 'deskway-host', '--target', $Target)
    if ($Profile -eq 'release') { $Flags += '--release' }
    # OpenSSL's build paths under target/ outgrow the 260 characters make.exe can open: build
    # from a drive letter mapped to the repository for the time of the build (same files).
    $Drive = [char[]](90..68) | ForEach-Object { "${_}:" } | Where-Object { -not (Test-Path "$_\") } | Select-Object -First 1
    subst $Drive $Root
    if ($LASTEXITCODE -ne 0) { throw "cannot map $Drive to $Root" }
    Push-Location "$Drive\"
    try {
        & cargo "+$Rust.0" @Flags
        if ($LASTEXITCODE -ne 0) { throw "cargo build for $Target failed" }
    } finally {
        Pop-Location
        subst $Drive /d
    }
    $Out = Join-Path $PSScriptRoot "app/src/main/jniLibs/$a"
    New-Item -ItemType Directory -Force $Out | Out-Null
    Copy-Item (Join-Path $Root "target/$Target/$Profile/deskway-host") (Join-Path $Out 'libdeskway_host.so') -Force
    Write-Output "built $Out/libdeskway_host.so"
}
