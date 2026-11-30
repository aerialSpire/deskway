# Deskway 概览

[English](overview.md) · 简体中文 · [繁體中文](overview.zh-Hant.md)

Deskway 是一款支持私有化部署的远程访问工具，内置 MCP。你和 AI 助手可以使用同一批电脑。服务器可以部署在公网 Linux 主机上，也可以在自己的网络里以本地模式运行。在每台要访问的电脑上安装 Deskway Host。

<a name="parts"></a>

## 系统组成

| 组件 | 运行位置 | 用途 |
|---|---|---|
| 服务器（`deskway-server`） | 你管理的 Linux 服务器或局域网内的电脑 | 一个 Go 二进制程序，负责账号、设备批准、信令、TURN 中继和网页端 |
| 网页端 | 受支持的浏览器 | 登录、管理设备和控制电脑。可安装为网页应用（PWA） |
| Deskway Host | Windows、macOS 和 Linux 电脑 | Windows 和 macOS 支持桌面访问，三个平台均支持终端、文件及 AI 工具 |
| `deskway` | 运行 AI 客户端的电脑 | 将 Claude Code 等 MCP 客户端接入你的电脑，支持 Windows、macOS 和 Linux |

网络条件允许时，浏览器通过 WebRTC 直接与电脑传输画面和输入。否则，经由你架设的 TURN 中继转发加密流量。服务器内置中继，公网模式下还可配置[其他中继节点](self-hosting.zh-Hans.md#relay-nodes)。连接或重连时，浏览器在验证电脑应答的同时保留电脑上报的连接路径，应答生效后即可尝试这些路径。

<a name="features"></a>

## 功能

<a name="remote-control"></a>

### 远程控制

- 在手机、平板或电脑的受支持浏览器中打开 Windows 或 macOS 的远程画面。手机和平板提供指针模式、触控板、屏幕键盘以及本机输入法。支持安装的浏览器可以把网页应用装到桌面或主屏幕。网页应用的图标是蓝底白色 D，Deskway Host 的图标是白底三色 D。
- 在会话工具栏选择「直连」或「中转」，即可打开「连接详情」。「连接路径」一行会显示同一网络直连、互联网直连或中继，其他行显示可用的中继地址及浏览器使用的中继协议。
- 「我的电脑」显示已安装的 Host 版本、CPU、内存、系统盘占用和到服务器的延迟。打开电脑详情可查看 CPU 型号及各磁盘容量。
- 电脑有多个屏幕时，浏览器会显示各屏幕的预览，你可以随时切换。
- 画质可选「更清晰」或「更流畅」。前者让文字更清楚，后者最高 24 fps。
- Windows 支持操作锁屏、登录界面和用户账户控制（UAC）提示。
- 只要 macOS 提供可捕获的显示画面，没接显示器的 Mac 也能远程控制。
- 共享剪贴板可在两端传递文字和 HTML。在远程电脑上复制的图片和文件会在「剪贴板」中等你取回。你发出的文件会存入远程用户的 `Downloads/Deskway` 文件夹，并放到远程电脑的剪贴板中。

  ![剪贴板面板中有等待取回的文件以及发送文件的按钮](images/clipboard-zh-hans.png)

- 主机在线且系统和设置允许时，已批准的设备可在无人值守的情况下连接。Deskway Host 常驻 Windows 通知区域或 macOS 菜单栏。
- 在 Windows 和 macOS 上，浏览器和主机面板可以使用同一组 Deskway 终端。离开后 shell 会继续运行，也可以从浏览器或电脑本机接管。Linux 的「终端」打开主机上的登录 shell。所有支持的平台都能用「文件」管理远程文件。
- 同一时间只有一台浏览器设备可以远程控制。你的另一台设备可以接管，原设备随后也可以接回来。

<a name="accounts-and-devices"></a>

### 账号与设备

- 一台服务器可以多人共用。管理员在「成员管理」中创建账号，每个人只能看到和控制自己的电脑。
- 在新浏览器中用密码登录，或添加电脑、AI 客户端时，先核对确认码，再用已批准的设备批准请求。
- 每台电脑维护自己的受信任设备清单。新获批的电脑会信任账号中已批准的设备。若电脑尚未信任某台设备，可扫描电脑显示的二维码，或在电脑上确认控制请求。手机丢失后，可在「我的设备」中移除。
- 账号由你自己的服务管理，无需第三方账号。设置和恢复账号使用一次性链接。详见[账号](accounts.zh-Hans.md)。

<a name="ai-control"></a>

### AI 控制

- 本地 AI 客户端通过 `deskway mcp` 连接，无需账号密码。在浏览器中核对六位确认码后批准。服务器[启用远程 MCP](self-hosting.zh-Hans.md#remote-mcp)后，远程应用可以使用服务器的 HTTPS 端点。
- 每台电脑默认关闭 AI 控制。AI 客户端正在控制桌面主机时，主机会显示提示。你和 AI 客户端可以通过各自的会话使用同一个桌面。如果 AI 遇到需要你确认的对话框，可以打开桌面处理，再让 AI 继续。你可以在浏览器或电脑本机单独结束 AI 会话，自己的连接可以继续。主机会记录每次 AI 工具调用及其结果。
- 工具涵盖屏幕、鼠标和键盘、命令和程序、文件、剪贴板、窗口和应用、辅助功能树及端口隧道。详见 [AI 客户端](ai-clients.zh-Hans.md)。

<a name="operation"></a>

### 运行方式

- 服务器是一个二进制程序，使用一个主要状态文件。公网模式可从 Let's Encrypt 获取 HTTPS 证书，并按账号限制 TURN 带宽。本地模式使用直连和自己的证书颁发机构。
- 界面有英文、简体中文和繁体中文，默认跟随设备语言。

<a name="security"></a>

## 安全

- 每个浏览器、电脑和 AI 客户端各有自己的设备密钥。设备校验开启时，主机会验证受信任设备签名的连接提议，或验证经认证的会话发出的恢复令牌。浏览器会验证主机的签名应答。双方验证彼此的密钥后，签名将两端绑定到对应的 WebRTC DTLS 指纹，信令服务器无法截取会话或自行添加受信任设备。
- WebRTC 对画面和输入进行端到端加密，中继无法读取。
- 网页端代码由服务器提供。控制服务器的人可以更改浏览器运行的代码。请在你信任的电脑上运行服务器。

完整的信任模型见[安全](security.zh-Hans.md)。

<a name="supported-platforms"></a>

## 支持的平台

| 组件 | 平台 |
|---|---|
| 服务器 | 采用 systemd 的 Linux（x86-64 或 ARM64）。支持 Go 1.26+ 的平台均可构建 |
| 网页端 | 桌面和移动设备上的新版 Chrome、Edge 和 Safari。其他支持 WebRTC 和 H.264 的浏览器也可能可用，自动化测试使用 Chrome |
| Deskway Host | Windows 10 和 11（x64）、macOS 15 或更新版本（Apple 芯片和 Intel）、Debian 12 或 Ubuntu 22.04 及更新版本（x86-64 和 ARM64，AI 工作环境） |
| `deskway`（AI 客户端） | Windows（x64、ARM64）、macOS（Apple 芯片、Intel）、Linux（x86-64、ARM64） |

Linux 支持终端、文件和 AI 工具。远程查看和控制桌面需要 Windows 或 macOS 主机。Deskway 用于无人值守地访问自己已注册的电脑。若要控制 Android 设备，或临时协助操作别人的电脑，请使用其他工具。公网部署需要 Linux 服务器和域名。本地模式在你自己的网络内运行。

<a name="where-to-go-next"></a>

## 相关指南

- [私有化部署](self-hosting.zh-Hans.md)介绍如何架设服务器。
- 按系统安装 Deskway Host：[Windows](install-host-windows.zh-Hans.md)、[macOS](install-host-macos.zh-Hans.md) 或 [Linux](install-host-linux.zh-Hans.md)。
- [AI 客户端](ai-clients.zh-Hans.md)介绍如何连接 AI 客户端。
- [账号](accounts.zh-Hans.md)说明账号和批准流程。
- [架构](architecture.md)、[协议](protocol.md)和[会话生命周期](session-lifecycle.md)说明 Deskway 的实现。
