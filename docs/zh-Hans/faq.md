# 常见问题

[English](../faq.md) · 简体中文 · [繁體中文](../zh-Hant/faq.md)

关于 Deskway 的常见问题与简要回答。

<a name="is-deskway-free"></a>

## Deskway 收费吗？

Deskway 以 AGPL-3.0 开源，可免费使用。

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Claude Code 或 Codex 能操作它所在设备以外的其他设备吗？

可以。通过 MCP 接入 Deskway 后，它可以使用你账号下每台已允许 AI 控制的设备。[AI 客户端](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## 支持哪些 AI 客户端？

支持 Claude Code、Codex、ChatGPT 及其他支持 MCP 的 AI 客户端。设备上的 AI 客户端通过 `deskway` 程序接入；服务器开启远程 MCP 后，手机和云端 AI 应用通过 HTTPS 接入。

<a name="what-can-the-ai-do-on-a-computer"></a>

## AI 能在设备上做什么？

在 Windows 和 macOS 上，AI 可以查看屏幕、操作鼠标和键盘、运行命令、读写文件，以及打开或退出应用。Linux 主机支持命令、文件和端口隧道。

<a name="how-is-the-ai-kept-under-control"></a>

## 怎样管住 AI？

AI 控制默认关闭，需按设备逐台开启。每个 AI 客户端都要在已登录的浏览器中批准。多个获准的 AI 客户端可同时使用同一台设备。在主机面板中可断开单个 AI 会话，也可停止全部 AI 控制。每台设备都会记录 AI 调用的工具及结果。

<a name="do-i-need-a-domain-or-a-public-server"></a>

## 需要域名或公网服务器吗？

在局域网内，可在 Windows 或 macOS 的 Deskway Host 选择在此设备上运行本地服务。如需公网访问，参见[私有化部署](self-hosting.md#quick-install)。

异地设备已加入同一个虚拟局域网时，也可以[通过组网使用本地模式](self-hosting.md#virtual-lan)，无需另租服务器。

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## 设备前没有人时能连接吗？

已注册的设备在线且允许远程访问时，可以无人值守连接。Windows 用户的面板保持连接时，锁屏后仍可访问桌面。macOS 启用登录时启动后，可在登录后的锁屏界面连接。Linux 的 systemd 服务提供终端和文件访问。

<a name="do-i-need-to-install-an-app-to-connect"></a>

## 连接时需要安装客户端吗？

不需要。在手机、平板或桌面设备的浏览器中打开服务器地址即可，也可以安装为应用（PWA）。只有要远程控制的设备需要安装 Deskway Host。

<a name="where-does-the-data-go"></a>

## 数据会经过哪里？

画面、桌面声音和输入均端到端加密。浏览器优先直连远程设备。公网部署时，无法直连的设备可通过自建中继转发加密数据。本地模式要求两端能直连，使用虚拟局域网时也一样。AI 控制期间，截图与命令输出会发送给当前使用的 AI 服务。

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Deskway 和 RustDesk 有什么区别？

Deskway 和 RustDesk 均可私有化部署，Chrome 远程桌面使用 Google 的服务。Deskway 原生提供 MCP，具备 AI 权限机制和操作记录。RustDesk 的被控端覆盖更广，包括 Linux 桌面和 Android。[完整对比](comparison.md)

## 关掉标签页，终端里的程序会停止吗？

关闭窗格或浏览器标签页后，程序会继续在设备上运行。从侧栏重新打开原终端即可继续。要停止程序，选择「结束终端」并确认。详见[浏览器中的终端](overview.md#terminal)。

## 为什么锁屏后访问文件还要输入密码？

默认情况下，设备锁屏后，终端和文件会要求输入这台设备上当前用户的系统密码。可在主机面板中调整「锁屏状态下访问」。详见[建立会话](security.md#session-admission)。
