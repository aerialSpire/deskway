# 在 macOS 上安装 Deskway Host

[English](../install-host-macos.md) · 简体中文 · [繁體中文](../zh-Hant/install-host-macos.md) · [日本語](../ja/install-host-macos.md) · [Deutsch](../de/install-host-macos.md) · [Español](../es/install-host-macos.md) · [Português (Brasil)](../pt-BR/install-host-macos.md)

在需要远程控制的 Mac 上安装 Deskway Host。它在菜单栏运行。在浏览器中打开这台 Mac 的桌面，即可查看画面、使用键盘和剪贴板，并在桌面会话中传送文件。桌面控制需要屏幕录制及辅助功能权限。也可以在电脑详情页打开「终端」或「文件」。登录 macOS 前，这台 Mac 会显示为离线。

安装前请准备：

- 配有 Apple 芯片或 Intel 处理器的 Mac，运行 macOS 15 或更新版本。发布的应用是通用二进制程序，两种 Mac 使用同一安装文件。
- Deskway 服务器地址（例如 `https://desk.example.net`）和这台 Mac 所属的 Deskway 账号。自行架设请参阅[私有化部署](self-hosting.md)。

<a name="1-download-and-install"></a>

## 1. 下载并安装

1. 打开 [Releases 页面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下载 `DeskwayHost-macos-universal.dmg`。同处的 `deskway-macos-arm64` 和 `deskway-macos-x64` 用于连接 AI 客户端。
2. 打开 DMG，将 `Deskway.app` 拖到「应用程序」文件夹。
3. 从应用程序文件夹打开 Deskway。

<a name="3-sign-in-this-mac"></a>

## 2. 登录这台电脑

打开 Deskway Host 面板。在「登录这台电脑」下输入「服务器地址」、「账号」和「密码」，再点「登录」。确认账号和服务器后，可为自己的账号允许远程连接。面板显示「在线」后，电脑会出现在浏览器列表中。

如需连接[本地服务器](self-hosting.md#local-mode)，在「在这个网络中找到」中选择服务器，即可填入「服务器地址」。只有一个结果时会自动选中。也可以从本地服务器的启动日志取得指纹，粘贴完整的 `https://name.local:port#ca=<64 hex digits>` 地址。Host 会在自己的连接中使用验证过的根证书。如需在这台 Mac 的浏览器中打开该服务器，请按[证书指南](self-hosting.md#local-mode)操作。

要在这台 Mac 上为局域网提供服务，在登录页选择「在这台电脑上运行本地服务」。如果已经登录，打开「高级」，选择「在这台电脑上运行本地服务…」。选择「运行本地服务」确认，再选择「完成设置」。按提示在登录钥匙串中将本地服务器的根证书设为 SSL 信任，在浏览器中设置管理员密码。选择「输入本机服务密码」注册这台电脑。运行本地服务时，「开机自动启动」和「防止电脑睡眠」会保持开启。

要清除本地服务器文件并让 Host 退出，在停止对话框勾选「同时删除本地服务的数据」，再选择「停止并删除」。文件位于 `~/Library/Application Support/Deskway/local-server/`。

<a name="2-grant-permissions"></a>

## 3. 授权 macOS 权限

从菜单栏打开 Deskway Host 面板。点「授权屏幕录制」并在系统设置中允许 Deskway Host，按提示重新打开应用，也可在面板点「重新启动 Deskway」。点「授权辅助功能」后，在系统设置中授予辅助功能权限。如需访问受保护的文件夹，可在面板选择「打开完全磁盘访问权限设置」。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 从浏览器连接

用账号密码登录 Deskway 网页，从电脑列表中打开这台电脑。浏览器显示「在这台电脑上重新登录」时，请在主机面板用当前密码重新登录。

## 登录时启动与防止睡眠

完成设置后，「开机自动启动」与「防止电脑睡眠」会自动开启。

- 「开机自动启动」在登录 macOS 后打开 Deskway Host。如果面板显示「登录项待批准」，点击「在系统设置中批准登录项」，并在「通用」→「登录项与扩展」中允许 Deskway。
- 「防止电脑睡眠」在 Deskway Host 运行时阻止系统因空闲而进入睡眠。使用电池且电量低于 15% 时，Deskway 会撤销该设置发出的请求，插上电源或电量回到 15% 及以上时重新请求。进行中的会话有各自的防睡眠请求。会话之间显示器仍可关闭，桌面会话会唤醒显示器。

停止本地服务后，可以分别开关这两项设置。在面板中退出登录也会移除登录项，并停止防止电脑睡眠。如果当时 macOS 没有移除登录项，Deskway Host 下次在未登录状态下打开时会再次移除。

Mac 笔记本电脑合盖后会睡眠。macOS 的闭合显示器模式需要外接电源、显示器和键盘，以及鼠标或触控板。Deskway 无法更改 macOS 的这一行为。

<a name="using-a-mac-remotely"></a>

## 远程使用 Mac

- 用远程键盘的 Command 键输入 Mac 快捷键，例如 ⌘C 和 ⌘V。
- Mac 有多个屏幕时，浏览器会显示各屏幕的预览，并可切换。
- 新版浏览器会在本机绘制指针，旧版浏览器则在视频中显示指针。若要从视频中省略指针，请在启动 Deskway Host 时设置环境变量 `DESKWAY_CAPTURE_CURSOR=0`。
- 要锁定 Mac，在远程键盘上发送 Control-Command-Q。只要 macOS 用户仍处于登录状态且已授予权限，就可在远程画面中的锁定界面输入 Mac 密码。退出 macOS 登录会关闭 Deskway Host。
- 剪贴板共享默认关闭，可在会话工具栏中开启。开启后，任意一端复制的文字、HTML 和图片都可在另一端粘贴。在 Mac 上复制的文件可用「取到本机」取回。
- 「发送文件或图片」向 Mac 发送内容。文件会存入 `Downloads/Deskway`，并放入剪贴板。macOS 可能在首次使用时询问是否允许访问下载目录。取回文件和剪贴板操作见[远程控制](overview.md#remote-control)。
- 只要 macOS 提供可捕获的画面，未接显示器的 Mac 也可以远程控制。
- 会话期间，Deskway Host 的菜单和面板会出现在视频中。带断开按钮的提示和画面边框仍会显示在 Mac 本机。

设置及登录令牌存放在 `~/Library/Application Support/Deskway/host.json`。

普通 AI 命令使用 `$SHELL -lc`，未设置 `SHELL` 时用 `/bin/zsh -lc`。Deskway 会将交互式 shell 添加的目录追加到 PATH。若登录配置重设 PATH，这些目录会被清除。

<a name="terminal-and-files"></a>

## 终端与文件

在程序坞中选择「退出」或按 Command+Q 会关闭面板和 Deskway Shell 窗口。Deskway Host 会继续在后台运行。要停止受控端，请从菜单栏的 Deskway Host 图标菜单中选择「退出」。

「文件」从主目录打开，可按 macOS 账号的权限浏览、上传和下载文件。终端和文件均无需屏幕录制或辅助功能权限。macOS 禁止访问文件夹时，文件视图会在该文件夹处显示原因。Host 面板提供可选的「打开完全磁盘访问权限设置」。shell 使用 Deskway Host 的隐私权限，可能与 macOS「终端」应用的权限不同。

在电脑详情页选择「终端」，可打开已有 shell 或启动一个。[侧栏](overview.md#workspace)列出这台电脑的终端，顶部的工具图标可切换到桌面和文件。[终端](overview.md#terminal)一节介绍 shell 选择和起始目录。

锁屏后，可在「终端」或「文件」输入当前登录的 macOS 本地账户密码。屏幕仍保持锁定。电脑解锁前，本设备使用同一个 Deskway 登录重连，无需再次验证。开启 Deskway Host 中的「锁屏状态下访问」后，当前登录用户已获准连接的浏览器无需验证密码。该设置默认关闭，桌面仍保持锁定，也不影响 AI 控制。保留的终端仍会运行，中断的传输可在原页面继续。切换使用者会结束工作区访问，退出登录会结束主机和所有终端。设为仅查看的电脑只提供桌面查看。

### Deskway Shell

在主机面板的「终端」一栏点「打开」。用「+」新建标签页，通过「设置」中的快捷键向右或向下拆分窗格，拖动分隔线可调整大小。设置里还可选择已安装的等宽字体、调整文字大小和修改快捷键。

沿标签栏拖动标签页可调整并保存顺序。拖到边缘并停留可滚动查看更多标签页，按 **Esc** 可回到原位。按 **Ctrl+Shift+Page Up** 或 **Ctrl+Shift+Page Down** 可将当前标签页向左或向右移动一位。

**Command+W** 关闭当前窗格，**Option+Command+W** 关闭所在的标签页，**Shift+Command+W** 关闭 Shell 窗口。**Ctrl+Tab** 和 **Ctrl+Shift+Tab** 也可以切换到下一个或上一个标签页。按 **Command+J** 跳到下一个等待中的终端，按 **Command+Home** 或 **Command+End** 滚到顶部或底部，按 **Command+A** 选中终端中的所有文本。

有多个 shell 可用时，可在「设置」的「新终端使用」中选择新标签页和窗格使用的 shell。

「分组」侧栏按组列出终端。拖动侧栏边缘可以调整宽度，双击边缘可恢复默认宽度。点组标题可折叠或展开该组，标题显示正在运行的终端数和总数。条目第一行显示标题或当前目录和终端编号，例如 #7。第二行显示运行状态或分组名及最近活动时间，第三行靠右显示 Shell 类型。精简模式只显示第一行。双击窗格标题可切换标题和当前目录。组成员和排序见[终端分组](overview.md#terminal-groups)。

将窗格标题或侧栏条目拖到窗格上可拆分窗格。左、右各占整个高度的三分之一，中间列上、下各三分之一用于上下拆分。预览会显示「放在左侧」、「放在右侧」、「放在上方」或「放在下方」。把窗格标题拖到同一标签页另一窗格的中央可「交换位置」。把侧栏条目放在中央或跨标签页交换等操作被拒绝时，会显示原因。

打开或关闭出错时，提示显示在对应窗格内，可选「重试」或「关闭此分屏」。其他设备正在使用的窗格会显示设备名称和「接管」。对方离开终端后，原窗格会自动接回。连接中断时，最多等待 60 秒。关闭窗口或关掉远程访问后，shell 会继续运行。

面板或 Deskway Shell 窗口打开时，即使已最小化，Deskway 也会留在程序坞。

<a name="updating"></a>

## 更新

在菜单栏菜单选「退出」退出 Deskway Host，下载新版本的 DMG，再替换「应用程序」中的 `Deskway.app`。macOS 可能再次请求权限。

<a name="uninstalling"></a>

## 卸载

如果这台 Mac 正在运行本地服务，先打开停止对话框。要清除本地服务器数据并让 Mac 退出服务器，勾选「同时删除本地服务的数据」。默认保留 `~/Library/Application Support/Deskway/local-server/` 中的数据。

在 Host 面板点击「退出登录」。如果这台 Mac 运行过自己的本地服务，请批准 macOS 移除 Deskway Host 添加的根证书。然后在浏览器的「我的设备」中打开这台 Mac 的页面，从 ⋯ 菜单中选择「从账号中移除」，退出 Deskway Host，再将 `Deskway.app` 从「应用程序」移到废纸篓。若要一并清除设置，请删除 `~/Library/Application Support/Deskway`。

<a name="building-from-source"></a>

## 从源码构建

在装有 macOS 15 或更新版本的 Apple 芯片 Mac 上，安装 [Rust](https://rustup.rs/)、Go、CMake 和 Apple 命令行开发工具（`xcode-select --install`），再运行：

```sh
./scripts/build-mac-host.sh --install          # build, install to /Applications and open it
./scripts/build-mac-host.sh --dmg              # bin/DeskwayHost-macos-arm64.dmg (Apple silicon only)
./scripts/build-mac-host.sh --universal-dmg    # bin/DeskwayHost-macos-universal.dmg (Apple silicon and Intel)
```

`--universal-dmg` 需要 Intel Rust 目标，安装命令为 `rustup target add x86_64-apple-darwin`。再运行一次 `--install` 可原地更新已安装的应用。

<a name="troubleshooting"></a>

## 故障排查

| 现象 | 检查方法 |
|---|---|
| 浏览器中黑屏 | 为已安装的 Deskway Host 开启屏幕录制权限，然后重新打开应用 |
| 有画面，鼠标和键盘不可用 | 为 Deskway Host 开启辅助功能权限 |
| 更新后权限已开，但仍提示缺少权限 | 在「系统设置」的两个权限列表中移除 Deskway Host，再重新授权 |
| 「连不上服务器」 | 确认服务器地址可在这台 Mac 的 Safari 中打开 |
| 从浏览器连接 | 在本机用当前账号密码重新登录。 |
