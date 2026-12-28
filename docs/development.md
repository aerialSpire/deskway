# Deyrion development

Read [Architecture](architecture.md) before changing code. See the [contribution guide](../CONTRIBUTING.md) for pull request requirements.

## Repository layout

| Path | What it is |
|---|---|
| `cmd/deskway-server`, `internal/` | Go server for accounts, computer enrollment, WebSocket signaling and the TURN relay. It also serves the web client |
| `web/static` | Web client (plain JavaScript), embedded into the server at build time |
| `host/` | Deyrion Host (Rust) for Windows, macOS and Linux |
| `cli/` | `deskway`, the command-line program that connects AI clients over MCP (Rust) |
| `android/` | Deyrion for Android (Kotlin), which runs the Host built for Android. Build, sign and test it as [its README](../android/README.md) says |
| `crates/` | Wire types and the WebRTC peer, shared by the Rust Host and `deskway`; ADB, WebDriverAgent and pinned downloads for the Host |
| `proto/` | Protocol definition, tool list and test vectors that every side is tested against |
| `tests/` | Documentation links, browser component, unit, contract, process and end-to-end tests |
| `deploy/systemd` | systemd unit templates for the server and Linux host |
| `scripts/` | Build scripts for the macOS app and the AI client programs, the Linux virtual desktop's test, and a local trial script |

## Build from source

Install Go 1.26 or later and Rust 1.95 or later. Building the Host on Windows or macOS also requires
CMake. The browser tests require Node.js 22 or later.

```sh
# Server (any OS supported by Go, with the web client embedded)
go build -o bin/deskway-server ./cmd/deskway-server

# Host and the deskway CLI (Windows, macOS and Linux)
cargo build --locked --release -p deskway-host -p deskway

# macOS app bundle and DMG (on an Apple silicon Mac)
./scripts/build-mac-host.sh --universal-dmg
```

On Linux, install the system OpenSSL development libraries before building the Host or CLI.
On an Apple silicon Mac, run `scripts/build-mac-host.sh --install` to build and install the app locally.
See the Host guides for [Windows](install-host-windows.md), [macOS](install-host-macos.md), and [Linux](install-host-linux.md) for platform-specific steps.

Run the local tests with these commands.

```sh
go test ./...
cargo test --workspace --locked
node --test tests/unit/*.test.mjs tests/contract/*.test.mjs
node --test --test-concurrency=4 tests/browser/*.test.mjs
node --test tests/docs/*.test.mjs
```

The [Tests workflow](../.github/workflows/test.yml) runs on every pull request. It runs the Go and web unit and contract tests on Linux, checks Go formatting and known vulnerabilities (govulncheck), runs Rust tests on Windows, macOS and Linux with compiler warnings as errors, and checks the Intel macOS Host and CLI builds.
Four more jobs cover the devices:

| Job | What it does |
|---|---|
| `linux-desktop` | Installs the virtual desktop's packages and runs [`scripts/test-linux-desktop.sh`](../scripts/test-linux-desktop.sh), then uses the desktop through a browser and an AI client (`tests/process/linux-desktop.test.mjs`) |
| `android` | Builds the Host for both Android ABIs, runs its bridge tests, the app's unit tests and lint, and builds the unsigned release APK |
| `android-emulator` | Runs the app's tests on Android 11 (API 30, the oldest supported) and Android 15 (API 35) emulators; on the latter also the Host's tests that reach the emulator over ADB, and a [process test](../tests/process/proxied-device.test.mjs) of the server, Host and AI client with it, in which the app signs in through its own screens |
| `webdriveragent` | Builds WebDriverAgent for a simulator from its pinned source on macOS 15 |

The `docs` job checks that every relative link and image in the Markdown files resolves, including `#anchors` into other guides. A pull request that changes only `docs/` and Markdown files at the root runs the `docs` job alone. The `tests` job passes when no other job failed or was cancelled; it is the check `main` requires.
The `browser` job runs the terminal component suite with Node.js 22 and headless Google Chrome on Ubuntu 24.04 and prints the Chrome version before testing. Each test file starts its own Chrome, so the command limits how many files run at once. The suite serves the client assets locally and needs Node.js 22 or later and Google Chrome. It uses `google-chrome` on Linux and the standard Chrome installation path on Windows and macOS. Set `CHROME` to a different executable path if needed.

Go code is formatted with gofmt. Rust code is not run through rustfmt: the code keeps its own
dense style, and a whole-tree reformat would bury the history of every line. Match the style of
the file you edit.
The process tests in `tests/process/` run the built server, Host and AI client against each other on
loopback; each file says which programs and variables it needs.
The [end-to-end tests](../tests/e2e/run.mjs) drive a real browser against a running server and host.

The client uses native ES modules and the server prepares its asset graph and gzip responses
when it starts. `go build ./cmd/deskway-server` includes the client. After changing asset paths,
run the Go tests and the Chromium loading suite against the loopback Go fixture.

```sh
DESKWAY_TEST_WEB_BROWSER=1 go test ./internal/server -run '^TestWebClient' -v
```

In PowerShell set `$env:DESKWAY_TEST_WEB_BROWSER = '1'` before running the Go command. The suite
checks actual requests against the server's graph and simulates a deployment, a newer protocol,
a failed download and offline startup.
To try the whole system on one Windows computer, run [`scripts/try-local.ps1`](../scripts/try-local.ps1).

## Moving the repository

The product name is Deyrion. The repository is still `aerialSpire/deskway`.
If the repository moves to `aerialSpire/deyrion`, keep the existing repository history,
tags and releases. Leave the old name unused to preserve
[GitHub redirects](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository).

1. Check the destination and record the current default branch, release tag and
   `cla-v1.0` commit. After the move, verify those refs and update local Git remotes.
2. Run `git grep -in 'aerialspire/deskway'`. Update repository links in the guides,
   installer, Docker source label, web notices, security reports and CLA workflow.
   Keep the signed CLA version, package names and `ghcr.io/aerialspire/deskway-server` intact.
3. Check that both repository URLs reach the same release and that existing download
   links still fetch files matching `SHA256SUMS`. Verify the private reporting link,
   CLA check and required PR checks before publishing. Check the new release's source
   archive URL in the notices and image labels against the published asset.

## Releases

Releases are published by the **Release** workflow. It is started by hand from
**Actions → Release → Run workflow** with a tag such as `v0.2.0` or `v0.2.0-rc1`. The tag sets
the release version. The workflow stamps the Rust workspace and lockfile with the tag minus
the leading `v`. Rust source builds use the base version in `[workspace.package]` in `Cargo.toml`.
`scripts/set-version.sh vX.Y.Z` stamps a checkout the same way. Use a separate checkout for it.
For a test build, enable **Mark the GitHub Release as a prerelease**.

The Mac bundle and the Windows version resource take only numbers, so they use
`MAJOR.MINOR.PATCH`. A prerelease such as `0.2.0-rc1` appears there as `0.2.0`. The Windows
file and product version strings keep the full version.

Each release contains the following files.

| File | What it is |
|---|---|
| `install-server.sh` | Server installer for Debian and Ubuntu with systemd |
| `deskway-server-linux-amd64.tar.gz`, `deskway-server-linux-arm64.tar.gz` | The server for Linux on x86-64 and ARM64, with the bundled AI clients, license and systemd unit template |
| `DeskwayHost-Setup-windows-x64.exe` | Deyrion Host installer for Windows (x64) |
| `DeskwayHost-macos-universal.dmg` | Deyrion Host for macOS (Apple silicon and Intel) |
| `deskway-host-linux-amd64.tar.gz`, `deskway-host-linux-arm64.tar.gz` | Deyrion Host for Linux on x86-64 and ARM64, with the license, the systemd unit template and `install-linux-desktop.sh` |
| `Deskway-android-unsigned.apk` | Deyrion for Android, unsigned. [Sign it](../android/README.md#sign-a-release) before installing it |
| `deskway-windows-x64.exe` | AI client program for Windows |
| `deskway-macos-arm64`, `deskway-macos-x64` | AI client programs for macOS |
| `deskway-linux-x64`, `deskway-linux-arm64` | AI client programs for Linux |
| `THIRD-PARTY-NOTICES.txt`, `deskway-source-<tag>.tar.gz` | [License notices and corresponding source](release-licenses.md) for the release |
| `SHA256SUMS` | SHA-256 checksums of the files above |

The same server is published as a container image, `ghcr.io/aerialspire/deskway-server`, for
`linux/amd64` and `linux/arm64`, tagged with the version (for example `0.2.0`) and, for
releases that are not prereleases, `latest`.

The AI client files have the exact names the server expects, so a self-hosted server can use
them unchanged ([Self-hosting, step 5](self-hosting.md#5-ai-client-programs)).
