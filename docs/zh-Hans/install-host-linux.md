# 在 Linux 上安装 Deskway Host

[English](../install-host-linux.md) · 简体中文 · [繁體中文](../zh-Hant/install-host-linux.md) · [日本語](../ja/install-host-linux.md) · [Deutsch](../de/install-host-linux.md) · [Español](../es/install-host-linux.md) · [Português (Brasil)](../pt-BR/install-host-linux.md)

Deskway Host 在 Linux 上作为无桌面服务运行。你可以用浏览器操作终端和文件，也可以让已批准的 AI 客户端执行命令、处理文件和打开隧道。电脑还可以运行一个可选的[虚拟桌面](#virtual-desktop-optional)。

<a name="what-you-need"></a>

## 安装前的准备

- 采用 systemd 的 Debian 12 或 Ubuntu 22.04 及更新版本，支持 x86-64（`amd64`）及 ARM64（`arm64`）。发布的程序使用 glibc 2.35，并动态链接 OpenSSL 3.0（`libssl.so.3` 和 `libcrypto.so.3`）。请安装发行版提供的 OpenSSL 运行库和 CA 证书。
- Deskway 服务器地址、账号和密码，以及已登录该账号并获批的浏览器。自行架设请参阅[私有化部署](self-hosting.md)。
- 安装服务需要管理员权限。运行服务需要一个带主目录的专用普通用户。已获准的浏览器或 AI 客户端拥有该用户的操作权限。请使用非特权账号，只有打算授予对应权限时才配置 sudo 权限。

<a name="1-download-and-verify"></a>

## 1. 下载并验证

从 [Releases 页面](https://github.com/aerialSpire/deskway/releases)选用含 Linux 主机安装文件的发布标签。在新的下载目录中运行以下命令。

```sh
tag=RELEASE_TAG
arch=$(dpkg --print-architecture)
package="deskway-host-linux-$arch"
base="https://github.com/aerialSpire/deskway/releases/download/$tag"
curl -fLO "$base/$package.tar.gz" &&
  curl -fLO "$base/SHA256SUMS" &&
  awk -v file="$package.tar.gz" '$2 == file' SHA256SUMS | sha256sum --check &&
  tar -xzf "$package.tar.gz" &&
  cd "$package"
```

校验须为归档文件输出 `OK` 才会解包。

<a name="2-install-and-enroll"></a>

## 2. 安装并注册

示例使用 Linux 用户 `deskway-host`。将服务器地址和 Deskway 登录账号换成你自己的值，按提示输入密码。

```sh
sudo useradd --create-home --shell /bin/bash deskway-host
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sudo -H -u deskway-host /usr/local/bin/deskway-host enroll \
  --server https://desk.example.net --user me --name "Build server"
```

连接[本地服务器](self-hosting.md#local-mode)时，将完整的 `https://name.local:port#ca=<64 hex digits>` 地址传给 `--server`。指纹来自本地服务器的启动日志。注册时会将验证过的根证书存到 Host 的状态目录，供它连接时使用。要在这台电脑的浏览器中打开服务器，请按[证书指南](self-hosting.md#local-mode)操作。

注册程序保存电脑的登录信息后退出。注册程序和主机服务使用同一个状态目录，即主机用户的 `$XDG_STATE_HOME/deskway` 或 `~/.local/state/deskway`。示例使用默认的主目录路径。如果设置 `XDG_STATE_HOME`，注册、服务以及本机命令都要使用同一个绝对路径。

输入密码后，核对账号和服务器，输入 `y` 以允许远程连接。无人值守注册时，可传入 `--allow-remote` 以开启远程访问。没有终端且未传入此参数时，远程访问保持关闭。以后可在主机电脑上运行 `sudo -H -u deskway-host /usr/local/bin/deskway-host remote-access on` 开启。

<a name="3-start-the-host"></a>

## 3. 启动服务

```sh
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway-host.service
sudo journalctl -u deskway-host.service -f
```

电脑登录后即可在网页的电脑列表中看到。若需重新登录，请先停止服务，再以服务账号在相同的状态目录中执行注册命令，然后重启服务。

要让已批准的 [AI 客户端](ai-clients.md)使用这台电脑，在浏览器「我的设备」的「权限」中为它打开「允许 AI 控制」。

<a name="terminal-and-files"></a>

## 终端与文件

Linux 电脑在线时，在详情页的桌面提示下方选择「终端」或「文件」。文件视图可直接打开主机用户的主目录，无需启动 shell。用列表上方的路径前往上级目录或根目录，滚动可查看更多项目，选择「刷新」可查看变动。用文件夹菜单创建文件夹，用各项目的菜单重命名或删除。打开指向文件夹的符号链接时，页面显示解析后的路径，操作作用于该文件夹中的项目。删除符号链接只会移除链接本身。文件视图按主机用户权限操作，可显示隐藏项目。主机会把每次操作的设备、路径及结果写到输出，由 systemd 写入日志。

在文件工具栏选择「上传」，或把文件拖入当前文件夹。下载普通文件时，在该项目的菜单选择「下载」。传输逐个进行。终端和文件视图底部的栏都可打开传输列表，显示等待、中断、传输中、完成及失败的任务。只要仍在原页面，会话重连后传输会自动继续。列表会标记通过 SHA-256 校验的文件。只要来源仍可用，失败或取消的传输可以选择「重试」。

Deskway 不限制上传大小。若同名项目是普通文件，比较两份文件的大小和日期后可选「跳过」或「替换」，也可将选择用于本批次剩下的同名文件。替换时，原文件会保留到上传完成并通过校验。如果原文件发生变化，文件视图会再次询问。要重新处理，可在传输条目中选择「选择」。文件夹和符号链接不能替换。

如果浏览器的保存对话框允许写入文件，下载内容会直接写入所选文件，Deskway 不设大小限制。在浏览器开始关闭文件之前均可取消。若取消下载，保存对话框新建的文件可能会保持为空。如果页面由 Deskway 的文件流服务工作线程控制，也可以直接通过浏览器的下载管理器下载，Deskway 同样不设大小限制。两种方式均不可用时，每个下载最多占用 64 MiB 内存。校验后，在传输条目上选择「保存」，将文件交给浏览器。关闭该条目或离开会话即可释放内存。

搜索时，「文件」会将文件名和搜索词都转为小写，再查找文件名中包含搜索词的项目。

主机会在目标路径旁暂存上传，保留文件名格式 `.deskway-upload-<32 lowercase hex digits>.partial`。文件视图会列出仍在使用的临时文件，并阻止重命名或删除。取消上传或所属会话已无法继续时，主机会移除临时文件。主机意外停止后遗留的临时文件满 1 小时才会清理，检查时机为启动时扫描主机用户的主目录，以及列出任意文件夹时。每次传输在日志中记录一次设备、方向、路径、大小、结果以及是否替换原文件。

在电脑详情页选择「终端」，可打开已有 shell 或启动一个。[侧栏](overview.md#workspace)列出这台电脑的终端、常用位置和磁盘。Shell 选择、起始目录和终端控件见[终端](overview.md#terminal)。搜索和路径建议见[文件](overview.md#files)。

「断开」会让终端及其程序继续运行。其他设备或标签页正在使用电脑时，Deskway 会在接管前询问。返回终端时，如果较早的输出已被丢弃，终端会以浏览器语言显示提示。回放会恢复括号粘贴、备用屏幕等私有模式。丢弃旧输出后，颜色、非全屏程序的光标位置、滚动区域和字符集可能丢失。全屏程序收到终端尺寸后会重绘，shell 则会重绘提示符。

在终端的断开对话框中，选择「关闭终端并断开连接」可结束 shell 和它的作业。关闭失败时，Deskway 会在仍连接的终端中显示错误。也可输入 `exit`。停止、更新或重启主机都会结束终端及其作业。主机会将终端的打开、离开、返回及关闭写到输出，由 systemd 写入日志。

要在另一个浏览器中连接，用同一账号的密码登录。详见[账号](accounts.md)。

已批准的 AI 客户端也可运行命令、处理文件和打开隧道。在已登录的浏览器中批准 AI 客户端，并管理各台电脑的 AI 权限。

AI 命令使用 `$SHELL -lc`，未设置 `SHELL` 时用 `/bin/sh -lc`。Deskway 会将主机用户的交互式 shell 添加的目录追加到 PATH。Debian 等系统的登录配置若重设 PATH，这些目录会被清除。

<a name="virtual-desktop-optional"></a>

## 虚拟桌面（可选）

主机可以运行一个独立的图形桌面，供需要屏幕的程序使用。它不会显示或接管电脑已有的桌面。安装所需软件包后，电脑页面会像其他桌面电脑一样显示屏幕，已批准的 AI 客户端也能使用屏幕、窗口、应用和界面元素的工具。有设备打开屏幕，或 AI 客户端打开应用、发送输入时，桌面才会启动。没有人连接时桌面继续运行，程序保持打开。预览和 AI 截图不会启动桌面。没有人观看时，不采集也不编码画面。

主机本身不需要图形软件包。桌面需要显示服务器、窗口管理器和几个程序。发布包中附有用 apt 安装它们的脚本，以管理员身份运行一次：

```sh
sudo sh install-linux-desktop.sh
```

脚本会列出要安装的软件包，跳过已有的。安装内容包括 Xvfb、Openbox、终端（LXTerminal）、文件管理器（PCManFM）、文本编辑器（Mousepad）、Firefox ESR、包含中日韩文字的字体、带拼音输入的 fcitx5，以及让程序向 AI 工具描述控件的 AT-SPI。在 Debian 上，Firefox ESR 来自 Debian。Ubuntu 只以 snap 提供 Firefox，无法在系统服务下运行，因此脚本会添加 Mozilla 的软件源（`/etc/apt/sources.list.d/deskway-mozilla.sources`）及其签名密钥。然后重启服务，主机就会提供桌面：

```sh
sudo systemctl restart deskway-host.service
```

不安装这些软件包时，主机只提供终端和文件。

桌面画面用 Cisco 的 OpenH264 库编码，Deskway 不包含该库。桌面首次启动时，主机从 `ciscobinary.openh264.org` 下载适用于电脑处理器的 Cisco 版本（约 0.7 MB），与 Deskway 中记录的校验值核对后，保存到桌面的目录。以后每次启动都会重新校验。如果无法下载（例如电脑不能上网），桌面不会启动，主机会报告原因。下载遵循主机的代理设置（`HTTPS_PROXY`）。Cisco 的二进制文件只在虚拟桌面运行时使用。停止桌面即停止使用，删除 `openh264` 目录即可移除。它的许可见源代码中的 `third_party/openh264/BINARY_LICENSE.txt`。

OpenH264 Video Codec provided by Cisco Systems, Inc.

桌面上的操作：

- 底部中央的 Dock 依次放置终端、文件管理器、浏览器和编辑器，后面是其他有窗口的应用。点击图标可启动应用、切换到窗口或将其最小化。应用有多个窗口时，点击会列出这些窗口。右键点击可打开新窗口、最小化或关闭该应用的窗口。
- **Super+空格**或 Dock 的第一个按钮用来搜索已打开的窗口和已安装的应用。输入应用在任一语言中的部分名称，再按**回车**。
- **Alt+Tab** 切换窗口。拖动标题栏可移动窗口，拖动边缘可调整大小。
- 安装 fcitx5 后，用 **Ctrl+空格** 在键盘布局和拼音之间切换。

屏幕默认为 1920×1080，可设为其他尺寸，最大 3840×2160，以 8 像素为单位。也可以跟随控制桌面的浏览器窗口，在窗口大小稳定后调整。调整时已打开的窗口会保留。

桌面与控制它的浏览器共享文本剪贴板。发送到桌面的文件保存在主机用户的下载目录（在环境变量或 `~/.config/user-dirs.dirs` 中设置了 `XDG_DOWNLOAD_DIR` 时以它为准）。桌面没有声音，也没有锁屏。

<a name="the-desktop-command"></a>

### desktop 命令

以主机用户身份运行，并使用与服务相同的状态目录：

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host desktop status
```

| 命令 | 作用 |
|---|---|
| `desktop status` | 显示桌面已停止、正在启动还是正在运行，以及屏幕尺寸。 |
| `desktop start` | 立即启动桌面，不等待设备或 AI 客户端。 |
| `desktop stop` | 停止桌面并关闭其中的程序。有设备打开屏幕，或 AI 客户端打开应用、发送输入时会再次启动。 |
| `desktop restart` | 停止后重新启动桌面。 |
| `desktop resolution 1600x900` | 设置屏幕尺寸，立即生效并用于以后的启动。 |
| `desktop adaptive on` 或 `off` | 开启或关闭跟随浏览器窗口大小。 |
| `desktop diagnose` | 列出缺少的软件包、中文输入和编码器下载的状态，以及桌面日志的末尾。服务停止时也能运行。 |

`start`、`stop` 和 `restart` 需要服务正在运行。服务停止时，`resolution` 和 `adaptive` 会保存设置，在启动后生效。

如果显示服务器意外停止，主机会重新启动桌面，等待时间从 1 秒逐步增加到 1 分钟，原来打开的程序会关闭。如果停止的是窗口管理器、Dock 或输入法，只会重启该程序，窗口保持打开。停止或重启主机服务会结束桌面及其中的程序。

显示服务器只监听本机套接字，不监听网络，并且只接受出示桌面密钥的程序。主机每次启动都会生成新密钥，只有主机用户可以读取。桌面的配置、密钥和日志保存在主机状态目录的 `desktop` 文件夹中，例如 `~/.local/state/deskway/desktop`。桌面程序的输出写入其中的 `desktop.log`，Cisco 的库在 `openh264` 文件夹中。桌面上的程序和终端、AI 命令一样，以主机用户的身份运行。

<a name="stop-ai-control-locally"></a>

## 在本机停止 AI 控制

以主机用户的身份运行下列命令。该用户必须能读取状态目录，并能向运行中的主机发送信号。

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host stop-ai
```

此命令结束正在进行的 AI 会话，直到已登录的浏览器在「我的设备」中重新打开「允许 AI 控制」。服务未运行时也可以执行，此时使用电脑保存的 AI 设置。命令会报告已经停止 AI 控制，或 AI 控制本来就未启用。无法确认结果时返回非零退出状态。

能运行命令的 AI 客户端和主机使用同一个系统用户。要确保中断行为异常的客户端，请停止服务。这也会结束 AI 客户端启动的所有程序。命令为 `sudo systemctl stop deskway-host.service`。

<a name="updating"></a>

## 更新

按上面的步骤下载并验证新安装文件，然后从解包后的目录运行：

```sh
sudo systemctl stop deskway-host.service
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start deskway-host.service
```

服务会沿用原有电脑登录信息和 AI 设置。停止服务会结束 AI 客户端在这台电脑上启动的命令和程序。

<a name="uninstalling"></a>

## 卸载

在「我的设备」中打开 Linux 电脑的页面，从菜单中选择「从账号中移除」，再停用并移除服务。

```sh
sudo systemctl disable --now deskway-host.service
sudo rm /etc/systemd/system/deskway-host.service /usr/local/bin/deskway-host
sudo systemctl daemon-reload
```

若要一并清除本机的登录信息和设置，请删除主机用户的 Deskway 状态目录。
