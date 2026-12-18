# Frequently asked questions

English · [简体中文](zh-Hans/faq.md) · [繁體中文](zh-Hant/faq.md) · [日本語](ja/faq.md) · [Deutsch](de/faq.md) · [Español](es/faq.md) · [Português (Brasil)](pt-BR/faq.md)

Short answers to common questions about Deskway.

## Is Deskway free?

Yes. Deskway is open source under AGPL-3.0 and free to use.

## Can Claude Code or Codex control a computer other than the one it runs on?

Yes. Connected to Deskway over MCP, it can use every computer on the account where AI control is on. [AI clients](ai-clients.md)

## Which AI clients are supported?

Claude Code, Codex, ChatGPT and other MCP clients. A client on a computer connects through the `deskway` program. Phone and cloud AI apps connect over HTTPS when remote MCP is enabled on the server.

## What can the AI do on a computer?

On Windows and macOS it can view the screen, use the mouse and keyboard, run commands, read and write files, and open or quit apps. A Linux host supports commands, files and port tunnels.

## How is the AI kept under control?

AI control is off on every computer until it is turned on. Each AI client needs approval in a signed-in browser. Up to eight AI devices can use a computer at once. The host panel can disconnect one AI session or stop all AI control. Each computer records the tools the AI clients call and their results.

## Do I need a domain or a public server?

For a local network, choose **Run a local service here** in Deskway Host on Windows or macOS. For public access, see [Self-hosting](self-hosting.md#quick-install).

If the devices share a [virtual LAN](self-hosting.md#virtual-lan), the computer to be controlled can run the local service without a separate server.

## Can I connect when nobody is at the computer?

An enrolled computer can be reached unattended while it is online and remote access is enabled. On Windows, desktop access works at the lock screen with the user’s panel connected. On macOS, the Host starts at login if enabled and can be reached at the lock screen after login. A Linux systemd service offers terminal and file access.

## Do I need to install an app to connect?

No. Open the server address in a browser on a phone, tablet or computer. Installing it as an app (PWA) is optional. Only the computers to be controlled need Deskway Host.

## Where does the data go?

Screen, desktop sound and input are encrypted end to end. They go directly between the browser and the computer when the network allows, and otherwise through the self-hosted relay, which only forwards encrypted data. Local mode has no relay and needs a direct path, including over a virtual LAN. While an AI is in control, screenshots and command output go to the AI service in use.

## How does Deskway differ from RustDesk?

Deskway and RustDesk can be self-hosted; Chrome Remote Desktop runs on Google's service. Deskway has MCP built in, with AI access control and an activity log. RustDesk covers more host platforms, including Linux desktops and Android. [Full comparison](comparison.md)

## Does closing a tab stop a command?

No. Closing a pane or browser tab leaves the terminal running on the computer. Reopen it from the sidebar to continue. To stop the program, choose **End terminal** and confirm. See [Terminals](overview.md#terminals).

## Why does a locked computer ask for a password?

By default, Terminal and Files ask for the signed-in user's system password while the computer is locked. **Access while locked** in Deskway Host turns this check off on Windows and macOS. See [Session admission](security.md#session-admission).
