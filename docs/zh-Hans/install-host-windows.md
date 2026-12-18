# 在 Windows 上安装 Deskway Host

[English](../install-host-windows.md) · 简体中文 · [繁體中文](../zh-Hant/install-host-windows.md) · [日本語](../ja/install-host-windows.md) · [Deutsch](../de/install-host-windows.md) · [Español](../es/install-host-windows.md) · [Português (Brasil)](../pt-BR/install-host-windows.md)

在需要远程控制的电脑上安装 Deskway Host。Windows 启动后，须先有人在电脑上登录，才能远程连接。只要该用户的 Deskway Host 面板保持连接，锁屏后仍可连接。

安装前请准备：

- 配有 x64 处理器的 64 位 Windows 10 或 Windows 11。
- 这台电脑的管理员账户，用于安装。
- Deskway 服务器地址（例如 `https://desk.example.net`）和这台电脑所属的 Deskway 账号。自行架设请参阅[私有化部署](self-hosting.md)。

<a name="1-download"></a>

## 1. 下载安装程序

打开 [Releases 页面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下载 `DeskwayHost-Setup-windows-x64.exe`。同处另一个 `.exe` 文件 `deskway-windows-x64.exe` 用于连接 AI 客户端。

发布的安装程序未进行代码签名。打开文件时，Windows SmartScreen 可能显示「Windows 已保护你的电脑」。选择「更多信息」，确认文件名为 `DeskwayHost-Setup-windows-x64.exe`，再选择「仍要运行」。

需要自行构建时，参阅[从源码构建](#building-from-source)。

<a name="2-install"></a>

## 2. 安装

1. 运行 `DeskwayHost-Setup-windows-x64.exe`，打开「安装 Deskway Host」窗口。
2. 点击「安装」。Windows 请求管理员权限时，选择「是」。
3. 安装程序启动系统服务，并显示「安装完成」。

面板断开时，所有远程会话都会结束。Deskway 代理服务最多尝试启动面板三次。如果面板仍连不上，两项 Deskway 服务都会停止，电脑将离线。服务可随 Windows 启动，也可在再次打开 Deskway Host 时启动。

在托盘图标中选择「退出」后，Deskway 会先询问是否停止服务。确认并批准 Windows 管理员权限提示后，两项服务将停止，面板会关闭，电脑将离线。

<a name="3-sign-in-this-computer"></a>

## 3. 登录这台电脑

打开 Deskway Host 面板。在「登录这台电脑」下输入「服务器地址」、「账号」和「密码」，再点「登录」。确认账号和服务器后，可为自己的账号允许远程连接。面板显示「在线」后，电脑会出现在浏览器列表中。

如需连接[本地服务器](self-hosting.md#local-mode)，在「在这个网络中找到」中选择服务器，即可填入「服务器地址」。只有一个结果时会自动选中。也可以从本地服务器的启动日志取得指纹，粘贴完整的 `https://name.local:port#ca=<64 hex digits>` 地址。Host 会在自己的连接中使用验证过的根证书。如需在本机浏览器中打开该服务器，请按[证书指南](self-hosting.md#local-mode)操作。

要在本机为局域网提供服务，在登录页选择「在这台电脑上运行本地服务」。如果已经登录，打开「高级」，选择「在这台电脑上运行本地服务…」。选择「运行本地服务」确认，再选择「完成设置」。Windows 会请求管理员批准。只有发起启动请求的面板所属 Windows 账户，以及 Administrators 组成员，才能打开「完成设置」的链接。选择「打开」可前往本地服务的登录页。Windows 会请求将本地服务器的根证书添加为整台电脑上的浏览器信任。退出登录或卸载时会移除 Host 添加的根证书。在浏览器设置管理员密码后，选择「输入本机服务密码」注册这台电脑。安装程序允许专用网络中的设备连入随附的服务器。运行本地服务时，「开机自动启动」和「防止电脑睡眠」会保持开启。

以管理员权限退出 Host 账号，也会关闭本地服务，并恢复原来的自动启动和防止睡眠设置，与停止本地服务的效果相同。

停止对话框默认保留本地服务器数据。若要清除数据并让 Host 退出本地服务器，勾选「同时删除本地服务的数据」，选择「停止并删除」，再批准管理员权限提示。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 从浏览器连接

用账号密码登录 Deskway 网页，从电脑列表中打开这台电脑。浏览器显示「在这台电脑上重新登录」时，请在主机面板用当前密码重新登录。

## 终端与文件

登录 Windows 后，在电脑详情页选择「终端」或「文件」。普通 AI 命令优先使用 `PATH` 上的第一个 `pwsh.exe`，其次是 `%ProgramFiles%\PowerShell\7\pwsh.exe`，最后使用 Windows 系统文件夹里的 Windows PowerShell。文件视图从用户配置文件夹打开，根目录列出各驱动器。你可以按 Windows 账户的权限浏览、上传、替换和下载文件。

在电脑详情页选择「终端」，可打开已有 shell 或启动一个。[侧栏](overview.md#workspace)列出这台电脑的终端，顶部的工具图标可切换到桌面和文件。[终端](overview.md#terminal)一节介绍 shell 选择和起始目录。

Windows 锁屏后，可在「终端」或「文件」输入当前登录账户的密码。屏幕仍保持锁定。电脑解锁前，本设备使用同一个 Deskway 登录重连，无需再次验证。如需处理安全提示或解除锁屏，请前往桌面。开启 Deskway Host 中的「锁屏状态下访问」后，当前登录用户已获准连接的浏览器无需验证密码。该设置默认关闭，桌面仍保持锁定，也不影响 AI 控制。保留的终端在锁屏期间仍会运行。退出或切换 Windows 用户会结束其终端。中断的上传可在原页面继续。设为仅查看的电脑只提供桌面查看。

### Deskway Shell

在主机面板的「终端」一栏点「打开」。用「+」新建标签页，通过「设置」中的快捷键向右或向下拆分窗格，拖动分隔线可调整大小。设置里还可选择已安装的等宽字体、调整文字大小和修改快捷键。

沿标签栏拖动标签页可调整并保存顺序。拖到边缘并停留可滚动查看更多标签页，按 **Esc** 可回到原位。按 **Ctrl+Shift+Page Up** 或 **Ctrl+Shift+Page Down** 可将当前标签页向左或向右移动一位。

按 **Alt+Shift+J** 跳到下一个等待中的终端，按 **Ctrl+Shift+Home** 或 **Ctrl+Shift+End** 滚到顶部或底部，按 **Ctrl+Shift+A** 选中终端中的所有文本。

有多个 shell 可用时，可在「设置」的「新终端使用」中选择新标签页和窗格使用的 shell。

「分组」侧栏按组列出终端。拖动侧栏边缘可以调整宽度，双击边缘可恢复默认宽度。点组标题可折叠或展开该组，标题显示正在运行的终端数和总数。条目第一行显示标题或当前目录和终端编号，例如 #7。第二行显示运行状态或分组名及最近活动时间，第三行靠右显示 Shell 类型。精简模式只显示第一行。双击窗格标题可切换标题和当前目录。组成员和排序见[终端分组](overview.md#terminal-groups)。

将窗格标题或侧栏条目拖到窗格上可拆分窗格。左、右各占整个高度的三分之一，中间列上、下各三分之一用于上下拆分。预览会显示「放在左侧」、「放在右侧」、「放在上方」或「放在下方」。把窗格标题拖到同一标签页另一窗格的中央可「交换位置」。把侧栏条目放在中央或跨标签页交换等操作被拒绝时，会显示原因。

打开或关闭出错时，提示显示在对应窗格内，可选「重试」或「关闭此分屏」。如果提示终端连接繁忙，可以稍等片刻再重试，期间仍可在「设置」中更改默认 shell。

其他设备正在使用的窗格会显示设备名称和「接管」。对方离开终端后，原窗格会自动接回。连接中断时，最多等待 60 秒。关闭窗口或关掉远程访问后，shell 会继续运行。

<a name="settings-in-the-panel"></a>

## 面板设置

| 设置 | 用途 |
|---|---|
| 「开机自动启动」 | 默认开启。关闭后，主机不会随系统重启而启动，并显示为离线 |
| 「防止电脑睡眠」 | Deskway Host 运行时请求 Windows 防止空闲睡眠。屏幕仍可关闭 |
| 「断开后自动锁屏」 | 远程桌面会话结束时锁定 Windows |
| 「退出登录」 | 停止在这台电脑上使用当前账号。重新登录同一个账号可恢复原来的电脑条目。若要从账号移除电脑，请在「我的设备」中打开该电脑的页面，从 ⋯ 菜单中选择「从账号中移除」 |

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

重新运行 `DeskwayHost-Setup-windows-x64.exe`，或在 Windows「设置」→「应用」中找到 Deskway Host 并选择「卸载」，再在安装程序中选择「卸载」。默认保留这台电脑的登录信息和获准控制的设备，供重新安装时使用。若要一并清除，请勾选对应的选项。卸载对话框也有「同时删除本地服务的数据」复选框，用于清除 `%ProgramData%\Deskway\local-server\`。卸载会结束所有 Deskway 终端及其中运行的程序；有终端开着时，卸载对话框会写明数量。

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
| 从浏览器连接 | 在本机用当前账号密码重新登录。 |
| 无法添加更多电脑 | 每个账号最多 10 台电脑。可在「我的设备」中打开闲置电脑的页面，从 ⋯ 菜单中选择「从账号中移除」 |
| 浏览器显示「这台电脑需要更新」 | 把 Deskway Host 更新到服务器所用的版本 |
