# 常见问题

[English](../faq.md) · 简体中文 · [繁體中文](../zh-Hant/faq.md)

关于 Deskway 的常见问题与简要回答。

<a name="is-deskway-free"></a>

## Deskway 收费吗？

不收费。Deskway 以 AGPL-3.0 开源，可免费使用。如果使用公网服务器，只需承担服务器本身的费用。

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Claude Code 或 Codex 能操作它所在电脑以外的其他电脑吗？

可以。通过 MCP 接入 Deskway 后，它可以使用你账号下每台已允许 AI 控制的电脑。[AI 客户端](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## 支持哪些 AI 客户端？

支持 Claude Code、Codex、ChatGPT 及其他支持 MCP 的 AI 客户端。电脑上的 AI 客户端通过 `deskway` 程序接入；服务器开启远程 MCP 后，手机和云端 AI 应用通过 HTTPS 接入。

<a name="what-can-the-ai-do-on-a-computer"></a>

## AI 能在电脑上做什么？

在 Windows 和 macOS 上，AI 可以查看屏幕、操作鼠标和键盘、运行命令、读写文件，以及打开或退出应用。在 Linux 上可以运行命令和读写文件。

<a name="how-is-the-ai-kept-under-control"></a>

## 怎样管住 AI？

AI 控制默认关闭，需按电脑逐台开启。每个 AI 客户端都要在已登录的浏览器中批准。可随时在浏览器或电脑上停止 AI 会话，每台电脑都会记录 AI 调用的工具及结果。

<a name="do-i-need-a-domain-or-a-public-server"></a>

## 需要域名或公网服务器吗？

局域网内不需要：在 Windows 或 macOS 的 Deskway Host 中选择「运行本地服务」即可。如需从任何地方访问，在域名指向的 Debian 或 Ubuntu 服务器上用一条命令完成安装。[私有化部署](self-hosting.md#quick-install)

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## 电脑前没有人时能连接吗？

可以。Windows 上 Deskway Host 以系统服务运行，锁屏和登录界面也能连接。macOS 上登录时自动启动，登录后的锁屏界面可以连接。Linux 上作为 systemd 服务运行。

<a name="do-i-need-to-install-an-app-to-connect"></a>

## 连接时需要安装客户端吗？

不需要。在手机、平板或电脑的浏览器中打开服务器地址即可，也可以安装为应用（PWA）。只有要远程控制的电脑需要安装 Deskway Host。

<a name="where-does-the-data-go"></a>

## 数据会经过哪里？

画面与输入端到端加密。网络允许时在浏览器和电脑之间直连，否则经自建中继转发，中继仅转发加密数据。AI 控制期间，截图与命令输出会发送给当前使用的 AI 服务。

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Deskway 和 RustDesk 有什么区别？

Deskway 和 RustDesk 均可私有化部署，Chrome 远程桌面使用 Google 的服务。Deskway 原生提供 MCP，具备 AI 权限机制和操作记录。RustDesk 的被控端覆盖更广，包括 Linux 桌面和 Android。[完整对比](comparison.md)
