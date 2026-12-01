# 在 Linux 上安装 Deskway Host

[English](../install-host-linux.md) · 简体中文 · [繁體中文](../zh-Hant/install-host-linux.md)

Deskway Host 在 Linux 上作为无桌面服务运行。你可以用浏览器操作终端和文件，也可以让已批准的 AI 客户端执行命令、处理文件和打开隧道。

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
sudo useradd --create-home --shell /bin/sh deskway-host
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sudo -H -u deskway-host /usr/local/bin/deskway-host enroll \
  --server https://desk.example.net --user me --name "Build server"
```

连接[本地服务器](self-hosting.md#local-mode)时，将完整的 `https://name.local:port#ca=<64 hex digits>` 地址传给 `--server`。指纹来自本地服务器的启动日志。注册时会将验证过的根证书存到 Host 的状态目录，供它连接时使用。要在这台电脑的浏览器中打开服务器，请按[证书指南](self-hosting.md#local-mode)操作。

注册程序保存电脑的登录信息后退出。注册程序和主机服务使用同一个状态目录，即主机用户的 `$XDG_STATE_HOME/deskway` 或 `~/.local/state/deskway`。示例使用默认的主目录路径。如果设置 `XDG_STATE_HOME`，注册、服务以及本机命令都要使用同一个绝对路径。

输入密码后，核对账号和服务器，输入 `y` 以允许远程连接。无人值守注册时，可传入 `--allow-remote` 以开启远程访问。没有终端且未传入此参数时，远程访问保持关闭。以后可在主机电脑上运行 `sudo -H -u deskway-host /usr/local/bin/deskway-host remote-access on` 开启。

<a name="3-start-and-approve"></a>

## 3. 启动并批准

```sh
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway-host.service
sudo journalctl -u deskway-host.service -f
```

等待批准时，主机会在日志中打印六位确认码。在已批准的浏览器中打开「我的设备」，核对确认码后再批准。按 Ctrl+C 退出日志。如需在前台运行，可先停止服务，再以主机用户的身份执行不带参数的 `deskway-host`。确认码会显示在终端。

要让已批准的 [AI 客户端](ai-clients.md)使用这台电脑，在该电脑的页面打开「允许 AI 控制」。

<a name="terminal-and-files"></a>

## 终端与文件

Linux 电脑在线时，在详情页的桌面提示下方选择「终端」或「文件」。可用会话工具栏在两者之间切换。文件视图会打开主机用户的主目录，无需启动 shell。用列表上方的路径前往上级目录或根目录，滚动可查看更多项目，选择「刷新」可查看变动。用文件夹菜单创建文件夹，用各项目的菜单重命名或删除。只有空文件夹可以删除。打开指向文件夹的符号链接时，页面显示解析后的路径，操作作用于该文件夹中的项目。删除符号链接只会移除链接本身。文件视图按主机用户权限操作，并显示以点开头的文件。主机会把每次操作的设备、路径及结果写到输出，由 systemd 写入日志。

在文件工具栏选择「上传」，或把文件拖入当前文件夹。下载普通文件时，在该项目的菜单选择「下载」。传输逐个进行。终端和文件视图底部的栏都可打开传输列表，显示等待、中断、传输中、完成及失败的任务。只要仍在原页面，会话重连后传输会自动继续。列表会标记通过 SHA-256 校验的文件。只要来源仍可用，失败或取消的传输可以选择「重试」。

Deskway 不限制上传大小。若同名项目是普通文件，比较两份文件的大小和日期后可选「跳过」或「替换」，也可将选择用于本批次剩下的同名文件。替换时，原文件会保留到上传完成并通过校验。如果原文件发生变化，文件视图会再次询问。要重新处理，可在传输条目中选择「选择」。文件夹和符号链接不能替换。

如果浏览器的保存对话框允许写入文件，下载内容会直接写入所选文件，Deskway 不设大小限制。在浏览器开始关闭文件之前均可取消。若取消下载，保存对话框新建的文件可能会保持为空。如果页面由 Deskway 的文件流服务工作线程控制，也可以直接通过浏览器的下载管理器下载，Deskway 同样不设大小限制。两种方式均不可用时，每个下载最多占用 64 MiB 内存。校验后，在传输条目上选择「保存」，将文件交给浏览器。关闭该条目或离开会话即可释放内存。

搜索时，「文件」会将文件名和搜索词都转为小写，再查找文件名中包含搜索词的项目。

主机会在目标路径旁暂存上传，保留文件名格式 `.deskway-upload-<32 lowercase hex digits>.partial`。文件视图会列出仍在使用的临时文件，并阻止重命名或删除。取消上传或所属会话已无法继续时，主机会移除临时文件。主机意外停止后遗留的临时文件满 1 小时才会清理，检查时机为启动时扫描主机用户的主目录，以及列出任意文件夹时。每次传输在日志中记录一次设备、方向、路径、大小、结果以及是否替换原文件。

选择「终端」可返回最近离开的 shell，或启动一个新 shell。获这台电脑信任的浏览器可使用主机用户的登录 shell，起始位置是该用户的主目录。可以直接用实体键盘，也可以选择「键盘」打开 Deskway 屏幕键盘，再选择「输入法」使用本机输入法。可用浏览器的粘贴命令或输入法文本框粘贴。启用了括号粘贴模式的 shell 或终端应用会把多行内容作为一次粘贴接收。在 Mac 控制端，Option 可输入本机键盘布局中的字符。

选择「断开」会让终端及其程序继续运行。在终端视图的工具栏选择「终端」可返回 shell，或选择「新建终端」。离开的 shell 会继续运行。如果其他设备或标签页正在使用电脑，Deskway 会在接管前询问。返回终端时，如果较早的输出已被丢弃，终端会以浏览器语言显示提示。回放会恢复括号粘贴、备用屏幕等私有模式。丢弃旧输出后，颜色、非全屏程序的光标位置、滚动区域和字符集可能丢失。全屏程序收到终端尺寸后会重绘，shell 则会重绘提示符。

在终端的断开对话框中，选择「关闭终端并断开连接」可结束 shell 和它的作业。关闭失败时，Deskway 会在仍连接的终端中显示错误。也可输入 `exit`。停止、更新或重启主机都会结束终端及其作业。主机会将终端的打开、离开、返回及关闭写到输出，由 systemd 写入日志。

要使用另一款浏览器，请先在那里登录。在 Linux 电脑已信任的浏览器中确认两边的六位确认码一致，再选择「批准」。详见[添加设备](security.md#adding-a-device)。

已批准的 AI 客户端也可运行命令、处理文件和打开隧道。在浏览器中批准电脑并管理 AI 权限。

AI 命令使用 `$SHELL -lc`，未设置 `SHELL` 时用 `/bin/sh -lc`。Deskway 会将主机用户的交互式 shell 添加的目录追加到 PATH。Debian 等系统的登录配置若重设 PATH，这些目录会被清除。

<a name="stop-ai-control-locally"></a>

## 在本机停止 AI 控制

以主机用户的身份运行下列命令。该用户必须能读取状态目录，并能向运行中的主机发送信号。

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host stop-ai
```

此命令结束正在进行的 AI 会话，直到已批准的浏览器在该电脑的页面重新允许 AI 控制。服务未运行时也可以执行，此时使用电脑保存的 AI 设置。命令会报告已经停止 AI 控制，或 AI 控制本来就未启用。无法确认结果时返回非零退出状态。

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

服务会沿用原有登录信息、批准记录和 AI 设置。停止服务会结束 AI 客户端在这台电脑上启动的命令和程序。

<a name="uninstalling"></a>

## 卸载

打开 Linux 电脑的页面，从菜单中选择「从账号中移除」，再停用并移除服务。

```sh
sudo systemctl disable --now deskway-host.service
sudo rm /etc/systemd/system/deskway-host.service /usr/local/bin/deskway-host
sudo systemctl daemon-reload
```

若要一并清除本机的登录信息和设置，请删除主机用户的 Deskway 状态目录。
