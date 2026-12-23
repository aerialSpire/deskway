# 常见问题

[English](../faq.md) · 简体中文 · [繁體中文](../zh-Hant/faq.md) · [日本語](../ja/faq.md) · [Deutsch](../de/faq.md) · [Español](../es/faq.md) · [Português (Brasil)](../pt-BR/faq.md)

关于 Deskway 的常见问题与简要回答。

<a name="is-deskway-free"></a>

## Deskway 收费吗？

Deskway 以 AGPL-3.0 开源，可免费使用。

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Claude Code 或 Codex 能操作它所在电脑以外的其他电脑吗？

可以。通过 MCP 接入 Deskway 后，它可以使用你账号下每台已允许 AI 控制的电脑，以及接入这些电脑的[手机、平板和模拟器](devices.md)。[AI 客户端](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## 支持哪些 AI 客户端？

支持 Claude Code、Codex、ChatGPT 及其他支持 MCP 的 AI 客户端。电脑上的 AI 客户端通过 `deskway` 程序接入；服务器开启远程 MCP 后，手机和云端 AI 应用通过 HTTPS 接入。

<a name="what-can-the-ai-do-on-a-computer"></a>

## AI 能在电脑上做什么？

AI 可以查看屏幕、操作鼠标和键盘、运行命令、读写文件，以及打开或退出应用。在 Linux 上，安装可选的[虚拟桌面](install-host-linux.md#virtual-desktop-optional)后才能使用屏幕和应用。具体允许哪些操作，取决于设备的 AI 权限。[访问权限](devices.md#access)

<a name="how-is-the-ai-kept-under-control"></a>

## 怎样管住 AI？

AI 控制默认关闭，需按设备逐台开启并选择权限级别。每个 AI 客户端都要在已登录的浏览器中批准。一台电脑可同时接受八个 AI 设备。在浏览器中可暂停或结束某个 AI 会话。在主机面板中可断开单个 AI 会话，也可停止全部 AI 控制。每台电脑都会记录 AI 调用的工具及结果。

<a name="do-i-need-a-domain-or-a-public-server"></a>

## 需要域名或公网服务器吗？

在局域网内，可在 Windows 或 macOS 的 Deskway Host 选择「在这台电脑上运行本地服务」。如需公网访问，参见[私有化部署](self-hosting.md#quick-install)。

如果设备已加入同一个[虚拟局域网](self-hosting.md#virtual-lan)，受控电脑运行本地服务即可，无需单独的服务器。

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## 电脑前没有人时能连接吗？

已注册的电脑在线且允许远程访问时，可以无人值守连接。Windows 用户的面板保持连接时，锁屏后仍可访问桌面。macOS 启用登录时启动后，可在登录后的锁屏界面连接。Linux 的 systemd 服务提供终端和文件访问，安装[虚拟桌面](install-host-linux.md#virtual-desktop-optional)后还可访问它的桌面。

<a name="do-i-need-to-install-an-app-to-connect"></a>

## 连接时需要安装客户端吗？

不需要。在手机、平板或电脑的浏览器中打开服务器地址即可，也可以安装为应用（PWA）。只有要远程控制的电脑需要安装 Deskway Host。

<a name="can-i-control-a-phone-an-emulator-or-a-simulator"></a>

## 能控制手机或模拟器吗？

可以。把它接到运行 Deskway Host 的电脑上，再在「我的设备」中启用。Android 手机也可以安装 Deskway 应用，这样就不需要电脑。[设备](devices.md)

<a name="where-does-the-data-go"></a>

## 数据会经过哪里？

画面、桌面声音和输入均端到端加密。网络允许时在浏览器和电脑之间直连，否则经自建中继转发，中继仅转发加密数据。本地模式没有中继，两端需要能直连，使用虚拟局域网时也是如此。AI 控制期间，截图与命令输出会发送给当前使用的 AI 服务。

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Deskway 和 RustDesk 有什么区别？

Deskway 和 RustDesk 均可私有化部署，Chrome 远程桌面使用 Google 的服务。Deskway 原生提供 MCP，具备 AI 权限机制和操作记录。RustDesk 还能显示 Linux 电脑已有的桌面。Deskway 在 Linux 上运行的是独立的虚拟桌面。[完整对比](comparison.md)

<a name="does-closing-a-tab-stop-a-command"></a>

## 关闭标签页会停止正在运行的命令吗？

不会。关闭窗格或浏览器标签页后，终端仍在电脑上运行，从侧栏重新打开即可继续。要停止程序，请选择「结束终端」并确认。详见[浏览器中的终端](overview.md#terminal)。

<a name="why-does-a-locked-computer-ask-for-a-password"></a>

## 电脑锁屏后为什么要输入密码？

默认情况下，电脑锁屏时使用终端和文件需要输入当前登录用户的系统密码。在 Windows 和 macOS 上，可在 Deskway Host 中开启「锁屏状态下访问」免去这一步。详见[建立会话](security.md#session-admission)。
