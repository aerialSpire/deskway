# 在 macOS 上安装 Deskway Host

[English](../install-host-macos.md) · 简体中文 · [繁體中文](../zh-Hant/install-host-macos.md)

在需要远程控制的 Mac 上安装 Deskway Host。它在菜单栏运行。在浏览器中打开这台 Mac 的桌面，即可查看画面、使用键盘和剪贴板，并在桌面会话中传送文件。桌面控制需要屏幕录制及辅助功能权限。也可以在电脑详情页打开「终端」或「文件」。登录 macOS 前，这台 Mac 会显示为离线。

安装前请准备：

- 配有 Apple 芯片或 Intel 处理器的 Mac，运行 macOS 15 或更新版本。发布的应用是通用二进制程序，两种 Mac 使用同一安装文件。
- Deskway 服务器地址（例如 `https://desk.example.net`）和这台 Mac 所属的 Deskway 账号。自行架设请参阅[私有化部署](self-hosting.md)。
- 已登录该账号并获批的浏览器，用于批准这台 Mac。

<a name="1-download-and-install"></a>

## 1. 下载并安装

1. 打开 [Releases 页面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下载 `DeskwayHost-macos-universal.dmg`。同处的 `deskway-macos-arm64` 和 `deskway-macos-x64` 用于连接 AI 客户端。
2. 打开 DMG，将 `Deskway.app` 拖到「应用程序」文件夹。
3. 从「应用程序」打开 Deskway。图标是白底三色 D。

发布的应用使用临时签名（ad-hoc），未经过 Apple 公证。如果 macOS 提示无法验证此应用，打开「系统设置」→「隐私与安全性」，在靠近底部的位置找到关于 Deskway 的提示，选择「仍要打开」。每个版本只需操作一次。

需要自行构建时，参阅[从源码构建](#building-from-source)。

<a name="2-grant-permissions"></a>

## 2. 授予权限

在菜单栏点击单色的 Deskway Host 图标打开面板。缺少必要权限时，状态会显示「需要 macOS 权限」。

1. 点击「授权屏幕录制」，然后在打开的「系统设置」页面中为 Deskway Host 开启权限。macOS 提示退出并重新打开应用时，确认操作，或在面板中点击「重新启动 Deskway」。
2. 点击「授权辅助功能」，然后在「系统设置」中为 Deskway Host 开启权限。授权后远程鼠标和键盘才能控制这台 Mac。

面板会显示「屏幕录制已授权」或「辅助功能已授权」，直到两项权限都已授予。如果关掉了请求，可在面板中选择「打开屏幕录制设置」或「打开辅助功能设置」。

若希望传输文件或让 AI 操作文件时免去逐个文件夹授权，点击「打开完全磁盘访问权限设置」，为 Deskway Host 开启这项可选权限。macOS 提示时选择「退出并重新打开」，或点击面板中的「重新启动 Deskway」。

临时签名对应某一特定构建，因此更新后 macOS 可能再次要求授权。

<a name="3-sign-in-this-mac"></a>

## 3. 登录这台 Mac

1. 在「登录这台电脑」下填写「服务器地址」、「账号」和「密码」，再点击「登录」。
2. 在确认框中核对账号和服务器。只有在使用自己的账号时才选择「允许」。选择「暂不」仍可登录，远程访问保持关闭。以后可在面板中选择「允许远程连接」。
3. 面板提示等待已登录的设备批准，并显示六位确认码。在已批准的浏览器中处理「有新的电脑请求加入」请求，或在「我的设备」中批准。确认码一致时才批准。
4. 面板显示「在线」后，这台 Mac 会出现在浏览器的电脑列表中。

如需连接[本地服务器](self-hosting.md#local-mode)，在「在这个网络中找到」中选择服务器，即可填入「服务器地址」。只有一个结果时会自动选中。也可以从本地服务器的启动日志取得指纹，粘贴完整的 `https://name.local:port#ca=<64 hex digits>` 地址。Host 会在自己的连接中使用验证过的根证书。如需在这台 Mac 的浏览器中打开该服务器，请按[证书指南](self-hosting.md#local-mode)操作。

要在这台 Mac 上为局域网提供服务，在登录页选择「在这台电脑上运行本地服务」。如果已经登录，打开「高级」，选择「在这台电脑上运行本地服务…」。选择「运行本地服务」确认，再选择「完成设置」。按提示在登录钥匙串中将本地服务器的根证书设为 SSL 信任，在浏览器中设置管理员密码。Host 会自动加入。运行本地服务时，「开机自动启动」和「防止电脑睡眠」会保持开启。

要清除本地服务器文件并让 Host 退出，在停止对话框勾选「同时删除本地服务的数据」，再选择「停止并删除」。文件位于 `~/Library/Application Support/Deskway/local-server/`。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 允许控制这台 Mac 的设备

新获批的 Mac 会信任账号中已批准的设备。如果用于访问这台 Mac 的浏览器尚未受到信任，需要在这台 Mac 上添加它。

- 设备可以扫码时，在面板打开「设备授权管理」。在设备页面选择「添加」（列表为空时选择「添加设备」），用该设备扫描二维码，再在该设备上选择「添加」。
- 设备无法扫码时，在它的浏览器中打开 Deskway，点击这台 Mac，选择「请求控制」，再在 Mac 上选择「允许」。

「设备授权管理」页面列出所有可控制这台 Mac 的设备。

<a name="starting-at-login-and-staying-awake"></a>

## 登录时启动与防止睡眠

完成设置后，「开机自动启动」与「防止电脑睡眠」会自动开启。

- 「开机自动启动」在登录 macOS 后打开 Deskway Host。如果面板显示「登录项待批准」，点击「在系统设置中批准登录项」，并在「通用」→「登录项与扩展」中允许 Deskway。
- 「防止电脑睡眠」在 Deskway Host 运行时阻止系统因空闲而进入睡眠。使用电池且电量低于 15% 时，Deskway 会撤销该设置发出的请求，插上电源或电量回到 15% 及以上时重新请求。进行中的会话有各自的防睡眠请求。会话之间显示器仍可关闭，桌面会话会唤醒显示器。

停止本地服务后，可以分别开关这两项设置。在面板中退出登录也会移除登录项，并停止防止电脑睡眠。如果 macOS 拒绝移除登录项，选择「重试关闭登录自启」。

Mac 笔记本电脑合盖后会睡眠。macOS 的闭合显示器模式需要外接电源、显示器和键盘，以及鼠标或触控板。Deskway 无法更改 macOS 的这一行为。

<a name="using-a-mac-remotely"></a>

## 远程使用 Mac

- 用远程键盘的 Command 键输入 Mac 快捷键，例如 ⌘C 和 ⌘V。
- Mac 有多个屏幕时，浏览器会显示各屏幕的预览，并可切换。
- 新版浏览器会在本机绘制指针，旧版浏览器则在视频中显示指针。若要从视频中省略指针，请在启动 Deskway Host 时设置环境变量 `DESKWAY_CAPTURE_CURSOR=0`。
- 要锁定 Mac，在远程键盘上发送 Control-Command-Q。只要 macOS 用户仍处于登录状态且已授予权限，就可在远程画面中的锁定界面输入 Mac 密码。退出 macOS 登录会关闭 Deskway Host。
- 剪贴板共享默认关闭，可在会话工具栏中开启。开启后，任意一端复制的文字、HTML 和图片都可在另一端粘贴。在 Mac 上复制的文件可用「取到本机」取回。
- 「发送文件或图片」支持双向传输。发到 Mac 的文件会进入「下载」→「Deskway」，并放入剪贴板。macOS 可能在首次使用时询问是否允许访问「下载」。
- 只要 macOS 提供可捕获的画面，未接显示器的 Mac 也可以远程控制。
- 会话期间，Deskway Host 的菜单和面板会出现在视频中。带断开按钮的提示和画面边框仍会显示在 Mac 本机。

设置及登录令牌存放在 `~/Library/Application Support/Deskway/host.json`。

普通 AI 命令使用 `$SHELL -lc`，未设置 `SHELL` 时用 `/bin/zsh -lc`。Deskway 会将交互式 shell 添加的目录追加到 PATH。若登录配置重设 PATH，这些目录会被清除。

<a name="terminal-and-files"></a>

## 终端与文件

「终端」返回最近离开的 shell，或在主目录中打开一个登录 shell。它使用 `$SHELL -l`，未设置 `SHELL` 时使用 `/bin/zsh -l`。「文件」从主目录打开，可按 macOS 账号的权限浏览、上传和下载文件。终端和文件均无需屏幕录制或辅助功能权限。macOS 禁止访问文件夹时，文件视图会在该文件夹处显示原因。Host 面板提供可选的「打开完全磁盘访问权限设置」。shell 使用 Deskway Host 的隐私权限，可能与 macOS「终端」应用的权限不同。

在终端视图的工具栏选择「终端」，可返回正在运行的 shell，也可选择「新建终端」。锁屏或切换 macOS 用户会结束当前终端或文件会话。保留的终端仍会运行，返回并解锁 Mac 后，可从原页面恢复中断的传输。退出 macOS 登录会结束主机和所有终端。仅查看的主机不提供终端和文件功能。

在本机主机面板的「终端」一栏点击「打开」，即可打开 Deskway Shell。用「+」新建标签页，通过设置中的快捷键向右或向下拆分窗格，拖动分隔线可调整大小。设置里还可选择已安装的等宽字体、调整文字大小和修改快捷键。其他设备正在使用的窗格会显示设备名称和「接管」。对方离开终端后，原窗格会自动接回。连接中断时，最多等待 60 秒。关闭窗口或关掉远程访问后，shell 会继续运行。

面板或 Deskway Shell 窗口打开时，即使已最小化，Deskway 也会留在程序坞。

<a name="updating"></a>

## 更新

在菜单栏菜单选「退出」退出 Deskway Host，下载新版本的 DMG，再替换「应用程序」中的 `Deskway.app`。macOS 可能再次请求权限。

<a name="uninstalling"></a>

## 卸载

如果这台 Mac 正在运行本地服务，先打开停止对话框。要清除本地服务器数据并让 Mac 退出服务器，勾选「同时删除本地服务的数据」。默认保留 `~/Library/Application Support/Deskway/local-server/` 中的数据。

在 Host 面板点击「退出登录」。如果这台 Mac 运行过自己的本地服务，请批准 macOS 移除 Deskway Host 添加的根证书。然后在浏览器中打开这台 Mac 的 ⋯ 菜单，选择「从账号中移除」，退出 Deskway Host，再将 `Deskway.app` 从「应用程序」移到废纸篓。若要一并清除设置，请删除 `~/Library/Application Support/Deskway`。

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
| 面板一直等待已登录的设备批准 | 用已批准的浏览器在「我的设备」中批准这台 Mac |
