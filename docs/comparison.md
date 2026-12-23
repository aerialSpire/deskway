# How Deskway compares

English · [简体中文](zh-Hans/comparison.md) · [繁體中文](zh-Hant/comparison.md) · [日本語](ja/comparison.md) · [Deutsch](de/comparison.md) · [Español](es/comparison.md) · [Português (Brasil)](pt-BR/comparison.md)

This page compares Deskway, RustDesk and Chrome Remote Desktop. It is based on each project's public documentation and repositories as of
November 2026. See the [Deskway overview](overview.md) for Deskway features and the sources below for RustDesk and Chrome Remote Desktop. If something here is
out of date or wrong, please open an issue with a link to the source.

| | Deskway | RustDesk | Chrome Remote Desktop |
|---|---|---|---|
| AI control through MCP | Built in | Community projects; built-in support proposed in an upstream pull request that is not merged [1](#source-1) [2](#source-2) | No [6](#source-6) |
| AI access control | Approve each AI client, then allow it per device at one of three levels | Proposed in the same unmerged pull request; community projects offer token sign-in or per-tool confirmation at most [2](#source-2) [3](#source-3) | No [6](#source-6) |
| Person and AI on one computer | Separate sessions at the same time | Proposed in the unmerged pull request: a person watches and can take over [2](#source-2) | No [6](#source-6) |
| Record of AI actions | Every tool call recorded on the computer | No; Server Pro audit logs cover connections [4](#source-4) | No [6](#source-6) |
| Signaling and relay | Your server: direct connection, or its built-in TURN relay | Public servers by default, or self-hosted ID and relay servers [5](#source-5) | Google's service [7](#source-7) |
| Web client | Served by your server | Self-hosted web client on Server Pro plans above a size threshold [4](#source-4) | Provided by Google at remotedesktop.google.com [6](#source-6) |
| Accounts | Managed on your server | Device ID and password; user accounts, OIDC single sign-on and LDAP in Server Pro [4](#source-4) | Google account [7](#source-7) |
| Controlling device | Desktop and mobile browsers | Desktop, mobile and web clients [5](#source-5) | Web browser on a computer, mobile apps [6](#source-6) |
| Controlled devices | Windows, macOS, Linux (terminal, files and AI tools, with an optional virtual desktop); Android, iPhone, iPad and their emulators and simulators through a computer; Android with the Deskway app | Windows, macOS, Linux, Android [5](#source-5) | Windows, macOS, Linux [6](#source-6) |

"No" for Chrome Remote Desktop's AI rows means its documentation describes no such feature.

## Sources

1. <a name="source-1"></a>Community MCP projects for RustDesk, for example
   [YaoxinCS/RustdeskMCP](https://github.com/YaoxinCS/RustdeskMCP),
   [sandraschi/rustdesk-mcp](https://github.com/sandraschi/rustdesk-mcp) and
   [Cocos666a/rustdesk-mcp](https://github.com/Cocos666a/rustdesk-mcp).
2. <a name="source-2"></a>RustDesk pull request [#16470](https://github.com/rustdesk/rustdesk/pull/16470), "built-in MCP
   server so AI agents can control remote sessions" (open), following discussion
   [#16246](https://github.com/rustdesk/rustdesk/discussions/16246).
3. <a name="source-3"></a>The READMEs of the community projects in [1](#source-1).
4. <a name="source-4"></a>[RustDesk pricing and Server Pro FAQ](https://rustdesk.com/pricing/).
5. <a name="source-5"></a>RustDesk documentation: [client](https://rustdesk.com/docs/en/client/) and
   [self-hosting](https://rustdesk.com/docs/en/self-host/).
6. <a name="source-6"></a>Chrome Remote Desktop help:
   [Access another computer with Chrome Remote Desktop](https://support.google.com/chrome/answer/1649523).
7. <a name="source-7"></a>Chrome Enterprise help:
   [Chrome Remote Desktop for administrators](https://support.google.com/chrome/a/answer/2799701).
