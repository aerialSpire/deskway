# 在 Windows 上安装 Deskway Host

[English](../install-host-windows.md) · 简体中文 · [繁體中文](../zh-Hant/install-host-windows.md)

在需要远程控制的电脑上安装 Deskway Host。它在 Windows 上作为系统服务运行，因此在锁屏和登录界面也能连接。

安装前请准备：

- 配有 x64 处理器的 64 位 Windows 10 或 Windows 11。
- 这台电脑的管理员账户，用于安装。
- Deskway 服务器地址（例如 `https://desk.example.net`）和这台电脑所属的 Deskway 账号。自行架设请参阅[私有化部署](self-hosting.md)。
- 已登录该账号并获批的浏览器，用于批准这台电脑。

<a name="1-download"></a>

## 1. 下载安装程序

打开 [Releases 页面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下载 `DeskwayHost-Setup-windows-x64.exe`。同处另一个 `.exe` 文件 `deskway-windows-x64.exe` 用于连接 AI 客户端。

发布的安装程序未进行代码签名。打开文件时，Windows SmartScreen 可能显示「Windows 已保护你的电脑」。选择「更多信息」，确认文件名为 `DeskwayHost-Setup-windows-x64.exe`，再选择「仍要运行」。

需要自行构建时，参阅[从源码构建](#building-from-source)。

<a name="2-install"></a>

## 2. 安装

1. 运行 `DeskwayHost-Setup-windows-x64.exe`，打开「安装 Deskway Host」窗口。
2. 点击「安装」。Windows 请求管理员权限时，选择「是」。
3. 安装程序会安装并启动系统服务，然后显示「安装完成」。点击「完成」。

Deskway Host 随 Windows 启动。可在通知区域（系统托盘）找到白底三色 D 图标。

<a name="3-sign-in-this-computer"></a>

## 3. 登录这台电脑

安装结束后会打开 Deskway Host 面板。以后可在托盘图标菜单中选择「打开 Deskway Host」。

1. 在「登录这台电脑」下填写「服务器地址」、「账号」和「密码」，点击「登录」。
2. 在确认框中核对账号和服务器。只有在使用自己的账号时才选择「允许」。选择「暂不」仍可登录，远程访问保持关闭。随后，Windows 会请求管理员批准。以后可在面板中选择「允许远程连接」。
3. 面板提示等待已登录的设备批准，并显示六位确认码。已批准的浏览器会显示「有新的电脑请求加入」请求，其中包含电脑名称、地址和确认码。确认码一致时才批准，可直接处理提示，也可前往「我的设备」。
4. 面板显示「在线」后，电脑会出现在浏览器的电脑列表中。

如需连接[本地服务器](self-hosting.md#local-mode)，在「在这个网络中找到」中选择服务器，即可填入「服务器地址」。只有一个结果时会自动选中。也可以从本地服务器的启动日志取得指纹，粘贴完整的 `https://name.local:port#ca=<64 hex digits>` 地址。Host 会在自己的连接中使用验证过的根证书。如需在本机浏览器中打开该服务器，请按[证书指南](self-hosting.md#local-mode)操作。

要在本机为局域网提供服务，在登录页选择「在这台电脑上运行本地服务」。如果已经登录，打开「高级」，选择「在这台电脑上运行本地服务…」。选择「运行本地服务」确认，再选择「完成设置」。Windows 会请求管理员批准。只有发起启动请求的面板所属 Windows 账户，以及 Administrators 组成员，才能打开「完成设置」或「查看」的链接。Windows 会请求将本地服务器的根证书添加为整台电脑上的浏览器信任。退出登录或卸载时会移除 Host 添加的根证书。在浏览器设置管理员密码后，Host 会自动加入。安装程序允许专用网络中的设备连入随附的服务器。运行本地服务时，「开机自动启动」和「防止电脑睡眠」会保持开启。

以管理员权限退出 Host 账号，也会关闭本地服务，并恢复原来的自动启动和防止睡眠设置，与停止本地服务的效果相同。

停止对话框默认保留本地服务器数据。若要清除数据并让 Host 退出本地服务器，勾选「同时删除本地服务的数据」，选择「停止并删除」，再批准管理员权限提示。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 允许控制这台电脑的设备

新获批的电脑会信任账号中已批准的设备。如果用于访问这台电脑的浏览器尚未受到信任，需要在这台电脑上添加它。

- 设备可以扫码时，在 Deskway Host 面板打开「设备授权管理」。在设备页面选择「添加」（列表为空时选择「添加设备」），用该设备扫描二维码，再在该设备上选择「添加」。
- 设备无法扫码时，在它的浏览器中打开 Deskway，点击这台电脑，选择「请求控制」，再在这台电脑上选择「允许」。

「设备授权管理」页面列出所有可以控制这台电脑的设备，也可在这里移除设备。

<a name="terminal-and-files"></a>

## 终端与文件

登录 Windows 后，在电脑详情页选择「终端」或「文件」。终端和 AI 命令优先使用 `PATH` 上的第一个 `pwsh.exe`，其次是 `%ProgramFiles%\PowerShell\7\pwsh.exe`，最后使用 Windows 系统文件夹里的 Windows PowerShell。文件视图从用户配置文件夹打开，根目录列出各驱动器。你可以按 Windows 账户的权限浏览、上传、替换和下载文件。

「终端」会返回最近离开的 shell，或启动一个新 shell。在终端视图的工具栏选择「终端」，可以返回正在运行的 shell，也可选择「新建终端」。Windows 锁定或显示安全提示时，先接管桌面并解锁，再使用这些功能。保留的终端在锁定时仍会运行。Windows 用户退出登录或切换后，其终端会结束。解锁后可在原浏览器页面恢复中断的上传。设为仅查看的电脑只提供桌面查看。

在电脑本机，点击主机面板「终端」一栏中的「打开」。只要主机程序还在运行，即使等待批准或连不上服务器，也能打开终端窗口。标签页按编号排列，当前 shell 对应的标签页会突出显示。点击标签页可返回相应的 shell，用「+」新建，或在当前连接的标签页上点「×」并确认后结束 shell。关闭窗口会让 shell 继续运行。浏览器正在使用的标签页可以在本机接管。浏览器的终端列表也可对本机正在使用的终端选择「接管」。shell 退出或被其他设备接管时，窗口会显示提示。

<a name="settings-in-the-panel"></a>

## 面板设置

| 设置 | 用途 |
|---|---|
| 「开机自动启动」 | 默认开启。关闭后，主机不会随系统重启而启动，并显示为离线 |
| 「防止电脑睡眠」 | Deskway Host 运行时请求 Windows 防止空闲睡眠。屏幕仍可关闭 |
| 「断开后自动锁屏」 | 远程桌面会话结束时锁定 Windows |
| 「退出登录」 | 停止在这台电脑上使用当前账号。重新登录同一个账号可恢复原来的电脑条目。若要从账号移除电脑，请在该电脑的 ⋯ 菜单中选择「从账号中移除」 |

使用电池且电量低于 15% 时，Deskway 会撤销该设置发出的防睡眠请求。插上电源或电量回到 15% 及以上时会重新请求。进行中的会话有各自的防睡眠请求。支持 Modern Standby（新式待机）的设备用电池供电时，Windows 可能自行结束请求；接通电源时 Deskway 会再次请求。

电脑前的人始终能看到电脑是否正被控制，并可在屏幕提示或面板中结束任何会话。

<a name="keeping-a-laptop-reachable-with-its-lid-closed"></a>

### 合上笔记本电脑盖后保持可连接

在 Windows 中，依次打开「控制面板」→「硬件和声音」→「电源选项」→「选择关闭盖子的功能」。在「接通电源」一栏把「关闭盖子时」设为「不采取任何操作」，然后保存更改。

<a name="updating"></a>

## 更新

下载新版本的 `DeskwayHost-Setup-windows-x64.exe` 并运行。安装程序会检测已安装的版本并提供「更新」选项。登录信息和获准控制的设备会保留。

<a name="uninstalling"></a>

## 卸载

重新运行 `DeskwayHost-Setup-windows-x64.exe`，或在 Windows「设置」→「应用」中找到 Deskway Host 并选择「卸载」，再在安装程序中选择「卸载」。默认保留这台电脑的登录信息和获准控制的设备，供重新安装时使用。若要一并清除，请勾选对应的选项。卸载对话框也有「同时删除本地服务的数据」复选框，用于清除 `%ProgramData%\Deskway\local-server\`。

<a name="building-from-source"></a>

## 从源码构建

在 Windows 上安装 [Rust](https://rustup.rs/)（stable，使用 MSVC 工具链）、Visual Studio C++ 构建工具和 CMake，再运行：

```powershell
cargo build --locked --release -p deskway-host
```

生成文件为 `target\release\deskway-host.exe`。将其复制或重命名为 `DeskwayHost-Setup-windows-x64.exe` 后运行。程序看到文件名含有 `setup` 时会打开安装界面。

如需内置本地服务器，先用 Go 构建 `./cmd/deskway-server`，再把 `DESKWAY_SERVER_EXE` 设为生成的 `deskway-server.exe` 的绝对路径，然后构建 Host。

想在不安装服务的情况下试用，可运行 `scripts\try-local.ps1`。脚本会在一台 Windows 电脑上构建并启动服务器和主机。首次运行时，打开脚本打印的链接并设置管理员账号，再用该账号注册试用主机。
在同一个 PowerShell 会话中运行 `.\target\release\deskway-host.exe remote-access on`，即可允许连接试用主机。

<a name="troubleshooting"></a>

## 故障排查

| 现象 | 检查方法 |
|---|---|
| 「你在 Windows 的确认窗口里点了「否」，没有做任何改动。」 | 重新运行安装程序，在 Windows 请求权限时点击「是」 |
| 「连不上服务器」 | 确认地址正确，并且能在这台电脑的浏览器中打开 |
| 登录时提示密码错误 | 使用设置或恢复账号时选择的密码 |
| 面板一直等待已登录的设备批准 | 用已批准的浏览器在「我的设备」中批准电脑 |
| 无法添加更多电脑 | 每个账号最多 10 台电脑。可在闲置电脑的 ⋯ 菜单中选择「从账号中移除」 |
| 浏览器显示「这台电脑需要更新」 | 把 Deskway Host 更新到服务器所用的版本 |
