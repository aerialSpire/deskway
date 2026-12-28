<p align="center"><img src="docs/images/logo.png" width="96" alt="Deyrion logo"></p>

<h1 align="center">Deyrion</h1>

<p align="center"><b>Use every device from anywhere, with ease.</b></p>

<p align="center"><b>English</b> · <a href="README.zh-Hans.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deyrion/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deyrion" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deyrion is open-source, self-hosted remote control with built-in MCP. A supported browser can open a remote desktop on Windows or macOS, and use terminal and file access on Windows, macOS and Linux. Phones, tablets, emulators and simulators connected to a computer open the same way. AI clients such as Claude Code, Codex and ChatGPT connect through MCP.

Deskway is now Deyrion. The `deskway` command, release filenames and data directories are unchanged.

<p align="center"><img src="docs/images/workspace-en.png" width="860" alt="Remote desktop on the left, terminal and project files stacked on the right"></p>

## Use cases

**Cross-platform build and test**

> Finish the code on the office dev machine, run the full tests on Windows and Mac with screenshots, then release to the Linux test server.

<p align="center"><img src="docs/images/use-case-build-en.png" width="760" alt="Cross-platform build and test"></p>

Built on the dev machine, tested with screenshots on Windows and Mac, released on the Linux test server.

**Files across computers**

> Collect this month's research files from the desktops of all my computers onto this one.

<p align="center"><img src="docs/images/use-case-files-en.png" width="760" alt="Files across computers"></p>

This month's files found on each desktop, copied here and verified.

**Human handoff**

> Install the new version on Windows and send me a screenshot when it's done.

<p align="center"><img src="docs/images/use-case-handoff-en.png" width="760" alt="Human handoff"></p>

The AI installs it and returns a screenshot; the remote desktop then opens on a phone for hands-on checks.

**Remote troubleshooting and operations**

> Every morning, check the test cluster's error logs and service status and write an inspection report.

<p align="center"><img src="docs/images/use-case-operations-en.png" width="760" alt="Remote troubleshooting and operations"></p>

Service status, resource use and error logs checked on each server and summarised in a report. Scheduling comes from the AI client.

Works with Claude Code, Codex, ChatGPT and other MCP clients.

## Highlights

- **Remote control for AI.** Connect AI clients through MCP. Up to eight AI devices can work on a computer alongside you.
- **Remote work.** Open a desktop, terminal or files in a browser on a phone, tablet or computer.
- **Cross-platform hosts.** Windows and macOS offer full desktop control. Linux offers terminal, files and AI tools, with an optional virtual desktop. Signed-in browsers can connect to online hosts when remote access is enabled.
- **Phones and simulators.** A computer adds the Android devices, iPhones, iPads, emulators and simulators it can reach. An Android phone can also run the Deyrion app. [Devices](docs/devices.md)
- **Self-hosting and access control.** Accounts, the web app and the relay run on a self-hosted server. Computers and browsers sign in with the account password. AI access is granted per device at one of three levels, and AI activity is logged.

## Quick start

1. **Set up the server.** For public access, point the domain to the public IPv4 address of a Debian or Ubuntu server running systemd, open the required ports, replace the example domain in the command below, and run it. [Public setup](docs/self-hosting.md#quick-install)

   ```sh
   releases=https://github.com/aerialSpire/deyrion/releases &&
     page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
     tag=${page##*/} &&
     installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
     printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
   ```

   For access on the local network, choose **Run a local service here** in Deyrion Host on Windows or macOS. [Local mode](docs/self-hosting.md#local-mode)

   If the computers already share a virtual LAN, run the local service on the computer to be controlled. [Virtual LAN](docs/self-hosting.md#virtual-lan)

2. **Install Deyrion Host** on each computer to be used. Download the package from [Releases](https://github.com/aerialSpire/deyrion/releases) and sign in on the computer. [Windows](docs/install-host-windows.md) · [macOS](docs/install-host-macos.md) · [Linux](docs/install-host-linux.md)

   If someone provides an account and asks for Deyrion to be installed, especially to get a refund or unfreeze an account, do not install it. It is likely a scam. [How to report](SECURITY.md#reporting-abuse)
3. **Connect.** Open the server address in a browser and sign in, or connect an AI client through MCP. [Browser access](docs/overview.md#remote-control) · [Local AI client](docs/ai-clients.md#connect-an-ai-client-with-a-local-install) · [Remote AI app](docs/ai-clients.md#connect-a-remote-application)

## Documentation

| Guide | What it covers |
|---|---|
| [Overview](docs/overview.md) | Components, features and supported platforms. |
| [Self-hosting](docs/self-hosting.md) | Public and local setup, Docker, relay nodes and upgrades. |
| [Host on Windows](docs/install-host-windows.md) | Install the system service and sign in on the computer. |
| [Host on macOS](docs/install-host-macos.md) | Install the app and grant macOS permissions. |
| [Host on Linux](docs/install-host-linux.md) | Enroll a headless host and run it with systemd. |
| [Devices](docs/devices.md) | Phones, tablets, emulators and simulators: turn them on, set access and link two entries. |
| [AI clients](docs/ai-clients.md) | Connect a local MCP client or a remote application. |
| [Terminal status rules](docs/terminal-status-rules.md) | How Deyrion detects terminal states and sends Web Push and webhook alerts. |
| [Accounts](docs/accounts.md) | Invite members, manage sign-ins and recover access. |
| [Host resource use](docs/host-resources.md) | Measured memory and CPU use on Windows, macOS and Linux. |
| [FAQ](docs/faq.md) | Cost, AI clients, access control and data flow. |
| [Security](docs/security.md) | Computer keys, session encryption and access controls. |
| [Comparison](docs/comparison.md) | Deyrion, RustDesk and Chrome Remote Desktop. |

[Documentation index](docs/README.md)

## How it compares

Deyrion has built-in MCP, and the self-hosted server provides the web app. RustDesk offers self-hosted signaling and relay servers, and Chrome Remote Desktop uses Google’s service. [Full comparison](docs/comparison.md)

## Contributing and security

See [Contributing](CONTRIBUTING.md) and [Development](docs/development.md) for builds, tests and releases. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

Project discussion happens in [GitHub Discussions](https://github.com/aerialSpire/deyrion/discussions).

## License

Deyrion is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). Running a modified version for other people over a network requires offering them its source code.

See [Release source and licenses](docs/release-licenses.md) for each download channel.

Both terminals ship Maple Mono NL under the SIL Open Font License 1.1. [Vendored font details](web/static/vendor/README.md#maple-mono)

### WebView2 Loader additional permission

As an additional permission under section 7 of the GNU Affero General Public License, version 3,
Deyrion may be linked with the unmodified Microsoft WebView2 Loader from the official Microsoft
WebView2 SDK. The resulting work may be distributed without including the Loader's source code in
the Corresponding Source. The AGPL's source requirements still apply to the rest of the covered work.
The Loader remains subject to its own license.
