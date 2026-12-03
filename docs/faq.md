# Frequently asked questions

English · [简体中文](zh-Hans/faq.md) · [繁體中文](zh-Hant/faq.md)

Short answers to common questions about Deskway.

## Is Deskway free?

Yes. Deskway is open source under AGPL-3.0 and free to use. The only cost is a server, if one is used.

## Can Claude Code or Codex control a computer other than the one it runs on?

Yes. Connected to Deskway over MCP, it can use every computer on the account where AI control is on. [AI clients](ai-clients.md)

## Which AI clients are supported?

Claude Code, Codex, ChatGPT and other MCP clients. A client on a computer connects through the `deskway` program. Phone and cloud AI apps connect over HTTPS when remote MCP is enabled on the server.

## What can the AI do on a computer?

On Windows and macOS it can view the screen, use the mouse and keyboard, run commands, read and write files, and open or quit apps. On Linux it can run commands and read and write files.

## How is the AI kept under control?

AI control is off on every computer until it is turned on. Each AI client needs approval in a signed-in browser. An AI session can be stopped at any time from the browser or at the computer, and each computer records the tools the AI called and their results.

## Do I need a domain or a public server?

Not on a local network: choose **Run local service** in Deskway Host on Windows or macOS. For access from anywhere, install the server with one command on a Debian or Ubuntu machine that a domain points to. [Self-hosting](self-hosting.md#quick-install)

## Can I connect when nobody is at the computer?

Yes. On Windows, Deskway Host runs as a system service and connects at the lock and sign-in screens. On macOS it opens at login and connects at the lock screen after sign-in. On Linux it runs as a systemd service.

## Do I need to install an app to connect?

No. Open the server address in a browser on a phone, tablet or computer. Installing it as an app (PWA) is optional. Only the computers to be controlled need Deskway Host.

## Where does the data go?

Screen and input are encrypted end to end. They go directly between the browser and the computer when the network allows, and otherwise through the self-hosted relay, which only forwards encrypted data. While an AI is in control, screenshots and command output go to the AI service in use.

## How does Deskway differ from RustDesk?

Deskway and RustDesk can be self-hosted; Chrome Remote Desktop runs on Google's service. Deskway has MCP built in, with AI access control and an activity log. RustDesk covers more host platforms, including Linux desktops and Android. [Full comparison](comparison.md)
