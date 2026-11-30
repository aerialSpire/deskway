<p align="center"><img src="docs/images/logo.png" width="96" alt="Deskway logo"></p>

<h1 align="center">Deskway</h1>

<p align="center"><b>Your computers, from anywhere. For you and your AI.</b></p>

<p align="center"><b>English</b> · <a href="README.zh-Hans.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deskway/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deskway" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deskway is open-source, self-hosted remote access with built-in MCP. You and your AI agents can work on the same computers.

<p align="center"><img src="docs/images/interface-en-desktop.png" width="760" alt="The Deskway web app listing computers, including one under AI control"></p>

## Highlights

- **Remote control for AI.** Connect an AI client through MCP. You and your AI can work on the same computer in separate sessions.
- **Remote work.** Open a desktop, terminal or files in a browser on your phone, tablet or computer.
- **Cross-platform hosts.** Windows and macOS offer full desktop control. Linux offers terminal, files and AI tools. Approved devices can connect to online hosts unattended.
- **Self-hosting and access control.** Your server runs the accounts, web app and relay. Approve devices, allow AI control per computer, and review each host’s AI audit log.

## Quick start

1. **Set up the server.** For public access, point your domain to the public IPv4 address of a Debian or Ubuntu server running systemd, open the required ports, and run this command with your domain. [Public setup](docs/self-hosting.md#quick-install)

   ```sh
   installer=$(curl -fsSL https://github.com/aerialSpire/deskway/releases/latest/download/install-server.sh) && printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net
   ```

   For access on your local network, choose **Run local service** in Deskway Host on Windows or macOS. [Local mode](docs/self-hosting.md#local-mode)

2. **Install Deskway Host** on each computer you want to use. Download the package from [Releases](https://github.com/aerialSpire/deskway/releases) and approve the computer after signing it in. [Windows](docs/install-host-windows.md) · [macOS](docs/install-host-macos.md) · [Linux](docs/install-host-linux.md)

   If someone gives you an account and asks you to install Deskway, especially for a refund or to unfreeze an account, don't install it. It is likely a scam. [How to report](SECURITY.md#reporting-abuse)
3. **Connect.** Open your server address in a browser and sign in, or connect an AI client through MCP. [Browser access](docs/overview.md#remote-control) · [Local AI client](docs/ai-clients.md#connect-an-ai-client-with-a-local-install) · [Remote AI app](docs/ai-clients.md#connect-a-remote-application)

## Documentation

| Guide | What it covers |
|---|---|
| [Overview](docs/overview.md) | Components, features and supported platforms. |
| [Self-hosting](docs/self-hosting.md) | Public and local setup, Docker, relay nodes and upgrades. |
| [Host on Windows](docs/install-host-windows.md) | Install the system service and approve the computer. |
| [Host on macOS](docs/install-host-macos.md) | Install the app and grant macOS permissions. |
| [Host on Linux](docs/install-host-linux.md) | Enroll a headless host and run it with systemd. |
| [AI clients](docs/ai-clients.md) | Connect a local MCP client or a remote application. |
| [Accounts](docs/accounts.md) | Invite members, approve browsers and recover access. |
| [Host resource use](docs/host-resources.md) | Measured memory and CPU use on Windows, macOS and Linux. |
| [Security](docs/security.md) | Device keys, session encryption and trust boundaries. |
| [Comparison](docs/comparison.md) | Deskway, RustDesk and Chrome Remote Desktop. |

[Documentation index](docs/README.md)

## How it compares

Deskway combines built-in MCP with a web client served by your own instance. RustDesk offers self-hosted signaling and relay servers, and Chrome Remote Desktop uses Google’s service. [Full comparison](docs/comparison.md)

## Contributing and security

See [Contributing](CONTRIBUTING.md) and [Development](docs/development.md) for builds, tests and releases. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

## License

Deskway is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). If you run a modified version for other people over a network, you must offer them its source code.

See [Release source and licenses](docs/release-licenses.md) for each download channel.

### WebView2 Loader additional permission

As an additional permission under section 7 of the GNU Affero General Public License, version 3,
you may link Deskway with the unmodified Microsoft WebView2 Loader from the official Microsoft
WebView2 SDK and distribute the resulting work without including the Loader's source code in the
Corresponding Source. The AGPL's source requirements still apply to the rest of the covered work.
The Loader remains subject to its own license.
