# 私有化部署 Deyrion 服务器

[English](../self-hosting.md) · 简体中文 · [繁體中文](../zh-Hant/self-hosting.md) · [日本語](../ja/self-hosting.md) · [Deutsch](../de/self-hosting.md) · [Español](../es/self-hosting.md) · [Português (Brasil)](../pt-BR/self-hosting.md)

| 部署方式 | 适用场景 | Deyrion 服务运行在 |
|---|---|---|
| [公网服务器](#quick-install) | 设备分处不同网络，未加入虚拟局域网 | 有域名的公网服务器，可用安装脚本或 Docker |
| [局域网](#local-mode) | 设备在同一个家庭或办公网络 | Windows 或 macOS 电脑上的本地服务 |
| [虚拟局域网](#virtual-lan) | 异地设备加入同一个私有网络 | 同样是本地服务，无需单独的服务器 |

两种局域网方式都使用本地模式，浏览器和电脑之间都需要能建立 WebRTC 直连。登录和权限仍由 Deyrion 管理。

<a name="local-mode"></a>

## 本地模式

在家庭或办公室网络内的一台电脑上运行服务器。本地模式在同一网络内直连，无需域名、公网服务器、STUN 或 TURN。

在 Windows 或 macOS 上，打开 Deyrion Host，选择「运行本地服务」。选择「完成设置」，在浏览器里设置管理员密码。在 Deyrion Host 中选择「输入本机服务密码」，让这台电脑登录。选择「打开」可在默认浏览器中访问本地服务。系统提示时，请接受证书。启动本地服务也会开启自动启动和防止睡眠。选择「停止」或关闭设置中的开关，会打开同一个确认对话框。默认不勾选删除选项，所以下次启动时仍可使用原账号、电脑和本地地址。要清除账号、电脑和登录记录，并让这台 Host 退出本地服务器，请勾选「同时删除本地服务的数据」，再选择「停止并删除」。再次启动时需要重新设置。

应用更改之前，Host 会先移走数据目录。移动失败时，数据和设置会保持原样。Host 会在启动时重试清理残留文件。

在无桌面的电脑上，可以直接运行服务器。

```sh
deskway-server -local -listen :18499 -guide-listen :18498 -local-name "Office computer"
```

`-listen` 指定 HTTPS 监听地址。`-guide-listen` 为必填项，用于指定证书设置页面的纯 HTTP 监听地址。两者使用不同端口。可将两个监听地址设为同一个非环回的局域网私有地址，也可都省略端口前的地址以监听所有局域网接口。本地模式拒绝默认值 `-listen 127.0.0.1:8080`。`-local-name` 默认使用电脑的主机名，最多接受 40 个 UTF-8 字符。本地模式下请省略 `-domain`、`-tls-cert`、`-tls-key`、`-public-ip` 和 `-stun`。

本地服务器有私有 IPv4 地址时，可以在已登录的网页端使用「扫码打开」，把证书指南的纯 HTTP 地址作为二维码分享。

也可打开规范化的 `.local` 主机名，例如电脑名为 `SEAN_ASUS` 时访问 `http://sean-asus.local:18498/`。规范化会把 ASCII 字母转为小写，并将连续的不支持字符替换为一个连字符。也可以用服务器的局域网 IP 加同一端口访问。mDNS 应答使用启动时已加入接口的当前地址。要通过新接口发布地址，请重启服务器。

在运行本地服务器的电脑上查看启动日志，核对指南中的 CA 指纹。安装前，确认下载的根证书也有相同的 SHA-256 指纹。DER 证书可用 `openssl x509 -inform DER -in deskway-ca.crt -noout -fingerprint -sha256` 核对。按指南安装证书，再选择「继续」。通过局域网 IP 打开指南时，浏览器会用同一个 IP 和 HTTPS 端口访问服务，无需 mDNS。浏览器通过本地服务的 CA 验证 HTTPS 地址。局域网 IP、`.local` 主机名和 HTTPS `localhost` 登录时使用同一个服务器身份。备份服务器时，把 `local-ca/` 和状态文件一起保留，设备才能继续信任该服务器。

使用本地服务器的主机名运行 `deskway-server admin-link -data FILE -url https://sean-asus.local:18499`，可生成管理员设置或重置链接。设置好密码后，打开服务地址即可正常登录。

在本机服务面板中选择「完成设置」创建管理员，再选择「输入本机服务密码」注册这台电脑。「打开」会进入网页登录界面。

要从 Deyrion Host 面板加入，在「在这个网络中找到」中选择本地服务器。面板会将完整地址填入「服务器地址」，只有一个结果时会自动选中。自行输入时，请使用 `https://sean-asus.local:18499#ca=<64 hex digits>`，指纹从本地服务器的启动日志取得。将地址粘贴到「服务器地址」，或传给 `deskway-host enroll --server`，再在电脑上输入账号密码。为 AI 客户端登录时，运行 `deskway login '<address>' --user me`，再在已登录的浏览器中输入 AI 客户端显示的确认码。

Host 和 CLI 会验证并保存固定的根证书，用于各自的连接。在 Windows 或 macOS 上，若本地服务由这台 Host 运行，Host 还可以把该服务的根证书添加到浏览器信任存储区。打开设置或账号链接时，请按系统提示确认。Host 退出登录时会移除自己添加的根证书。若要在浏览器中打开另一台本地服务器，请按该服务器的证书指南操作。

<a name="virtual-lan"></a>

## 虚拟局域网

在外用手机访问家里的电脑时，可在受控的 Windows 或 macOS 电脑上运行本地服务，并让两端加入同一个虚拟网络，无需单独的 Deyrion 服务器或公网域名。使用期间，这台电脑和它的虚拟网络客户端都要保持在线。

本地模式只接受两端地址都是私有地址的连接：10.0.0.0/8、172.16.0.0/12、192.168.0.0/16、链路本地地址或 IPv6 唯一本地地址。虚拟网络请选用其中与现有网络不重叠的网段。

[Tailscale 默认分配的 IPv4 地址](https://tailscale.com/docs/concepts/tailscale-ip-addresses)位于[共享地址空间](https://www.rfc-editor.org/rfc/rfc6598) 100.64.0.0/10，本地监听器和本地中间证书都不接受这个网段。

1. 让两端加入同一个私有网络，例如 [ZeroTier](https://docs.zerotier.com/start/)。
2. 按[本地模式](#local-mode)启动本地服务，设置管理员密码并登录 Host。证书指南和 HTTPS 服务只对受信任的设备开放，并允许两端经虚拟网络互通 UDP。无需在路由器上做公网端口映射。
3. 用这台电脑的虚拟网络 IP 和指南端口打开证书指南。自动发现、`.local` 名称和二维码可能指向其他地址。
4. 安装证书前，先与电脑上显示的 CA 指纹核对。继续打开 HTTPS 页面，登录后在终端中运行一条命令。关闭手机 Wi-Fi、改用移动数据连接，确认异地访问可用。

**能登录但连不上电脑？** 能打开网页只说明服务可以访问。本地模式没有 TURN 中继，浏览器和 Host 之间需要经虚拟网络建立 WebRTC 直连。请检查路由、设备间访问规则和防火墙。无法直连时，请改用[公网服务器](#quick-install)。

<a name="quick-install"></a>

## 快速安装

在使用 systemd 的 Debian 或 Ubuntu 服务器上，将域名的 DNS A 记录指向服务器的公网 IPv4 地址，并[开放防火墙端口](#open-the-firewall)。安装 `curl` 和 `ca-certificates` 后，把命令中的域名换成你自己的域名，在服务器上运行。

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

安装程序通过 DNS 查询域名的公网 IPv4 地址供 TURN 使用，验证发布归档文件，并检查安装后的服务是否正在运行。如果仍需要设置，安装程序会打印一次性管理员链接。请在 1 小时内打开链接，按[首次登录](#7-first-sign-in-and-adding-people)操作。若需指定版本，将 `--version` 后的 `"$tag"` 换成发布标签。如果要从源码构建或自定义安装，请参考[手动安装](#install-by-hand)。如需允许应用直接连接服务器的 MCP 地址，参阅[远程 MCP](#remote-mcp)。

以下是示例值，请替换成你的实际值。

| 示例 | 含义 |
|---|---|
| `desk.example.net` | 你的域名 |
| `203.0.113.10` | 服务器的公网 IPv4 地址 |
| `me` | 第一个账号（管理员）的登录账号 |

<a name="1-what-you-need"></a>

## 1. 安装前的准备

- 使用 systemd 并具有公网 IPv4 地址的 Linux 服务器。以下命令适用于 Debian 12 或 Ubuntu 22.04 及更新版本，支持 x86-64（`amd64`）及 ARM64（`arm64`）。少数几人使用时，1 vCPU 和 512 MB 内存即可。TURN 中继可用的带宽比 CPU 更重要。
- 一个域名，其 DNS `A` 记录指向该 IPv4 地址。
- TCP 443 端口须直达服务器，以便服务器自行获取 Let's Encrypt 证书。若负载均衡器或其他代理挡在前面，或已有网页服务器在占用端口 443，请参阅[使用反向代理](#behind-a-reverse-proxy)。
- `sudo` 权限。

<a name="open-the-firewall"></a>

### 开放防火墙端口

在服务商的防火墙（安全组）及服务器自身的防火墙（如果开启）中，允许以下入站端口。

| 端口 | 用途 |
|---|---|
| TCP 443 | HTTPS、信令、签发证书 |
| TCP 和 UDP 3478 | STUN 和 TURN |
| UDP 49160–49359 | TURN 中继流量 |

使用 `ufw` 的示例：

```sh
sudo ufw allow 443/tcp
sudo ufw allow 3478
sudo ufw allow 49160:49359/udp
```

以管理员身份登录，打开「中继」，选择「检查」。检查会逐一报告主中继及各在线节点的监听端口能否访问，以及需要开放哪些端口。只要至少一个监听端口响应，还会报告当前浏览器是否成功通过中继传输流量。若传输未成功，请开放中继的 UDP 监听端口和 UDP 中继端口范围。浏览器所在网络阻止 UDP 时，也会出现相同结果。

`getent -s dns ahostsv4 desk.example.net.` 应显示服务器的公网 IPv4 地址。

<a name="install-by-hand"></a>

## 手动安装

<a name="2-download-the-server"></a>

### 2. 下载服务器程序

下载对应架构的归档文件，验证后再解包。

```sh
sudo apt-get update && sudo apt-get install -y curl ca-certificates

tag=v0.3.0   # the release to run; see https://github.com/aerialSpire/deyrion/releases
arch=$(dpkg --print-architecture)   # amd64 or arm64
base="https://github.com/aerialSpire/deyrion/releases/download/$tag"
curl -fLO "$base/deskway-server-linux-$arch.tar.gz"
curl -fLO "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf "deskway-server-linux-$arch.tar.gz" &&
  cd "deskway-server-linux-$arch"
```

解包前确认归档文件名旁显示 `OK`。然后继续第 4 步。

如需在容器中运行服务器，参阅[在 Docker 中运行](#running-in-docker)。

<a name="3-or-build-the-server-from-source"></a>

### 3. 从源码构建服务器

如果已下载发布版，继续第 4 步。若要从源码构建，安装 Git 和 [Go 1.26 或更新版本](https://go.dev/dl/)。

`go version` 应显示 `go1.26` 或更新版本。然后构建服务器，准备发布包中的同一组文件。

```sh
git clone https://github.com/aerialSpire/deyrion.git deskway
cd deskway
git checkout v0.3.0   # the release you want to run; omit to build the latest main
go build -o bin/deskway-server ./cmd/deskway-server

mkdir -p ~/deskway-server
cp bin/deskway-server deploy/systemd/deskway.service LICENSE ~/deskway-server/
cd ~/deskway-server
```

网页端已经嵌入二进制程序。你也可在另一台电脑上构建后复制二进制程序。Go 不需要额外工具即可交叉编译，因此在 Windows 或 macOS 上也可以执行。

```sh
GOOS=linux GOARCH=amd64 go build -o bin/deskway-server ./cmd/deskway-server
```

<a name="4-install-the-server-and-prepare-its-state-directory"></a>

### 4. 安装服务器并准备状态目录

在含有 `deskway-server` 的文件夹中安装二进制程序，并创建系统用户和状态目录。

```sh
sudo install -m 755 deskway-server /usr/local/bin/deskway-server
sudo useradd --system --user-group --home-dir /var/lib/deskway --shell /usr/sbin/nologin deskway
sudo install -d -m 700 -o deskway -g deskway /var/lib/deskway
```

服务启动后，按[第 7 步](#7-first-sign-in-and-adding-people)创建管理员账号。

<a name="5-ai-client-programs"></a>

### 5. AI 客户端程序（随发布包提供）

Linux 发布包内含 Windows x64、macOS 和 Linux 版 AI 客户端。安装脚本和容器镜像将这些文件放在 `/usr/local/share/deskway/clients/`。手动安装时，将解压后的 `clients/` 目录复制到该位置。服务器以实际可执行文件所在目录为基准，从 `../share/deskway/clients` 读取这些文件。

要提供自行构建或定制的客户端，可直接将文件放在 `/var/lib/deskway/clients`，即状态文件旁的 `clients` 文件夹。可用 `-clients` 指定其他位置。以下名称须完全一致，手动放置的文件优先使用。

| 文件名 | 平台 |
|---|---|
| `deskway-windows-x64.exe` | Windows x64 |
| `deskway-windows-arm64.exe` | Windows ARM（需自行构建，见下文） |
| `deskway-macos-arm64` | 配有 Apple 芯片的 macOS |
| `deskway-macos-x64` | 配有 Intel 处理器的 macOS |
| `deskway-linux-x64` | Linux x64 |
| `deskway-linux-arm64` | Linux ARM64 |

离线安装发布版时，使用对应版本的发布文件。自行构建时，在 Windows 上运行 `scripts\build-ai-clients.ps1 <folder>`，脚本会构建 x64 版。如果已安装 `aarch64-pc-windows-msvc` Rust 目标，也会构建 ARM64 版。`scripts/build-ai-clients.sh <folder>` 在 Mac 上构建两个 macOS 版本，在 Linux 上则按本机架构构建。在 Debian 或 Ubuntu 上构建 Linux 版本，需要安装 `libssl-dev` 和 `pkg-config`。将生成的文件复制到 `/var/lib/deskway/clients`，并使用上表中的文件名。

服务器收到请求时会读取这些目录。

登录后，在「添加 AI 客户端」→「本地安装」中可查看服务器能够提供的程序。如果缺少某个程序，请检查文件名和读取权限。

<a name="6-start-the-service"></a>

### 6. 启动服务

第 2 步或第 3 步准备的文件夹中有经过安全加固的 systemd 单元模板 `deskway.service`。在该文件夹中填入域名和 IP 地址并安装。

```sh
deskway_domain=desk.example.net
deskway_public_ip=203.0.113.10

sed -e "s/@DOMAIN@/$deskway_domain/g" -e "s/@IP@/$deskway_public_ip/g" deskway.service \
  | sudo tee /etc/systemd/system/deskway.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway
```

单元以 `deskway` 用户身份在端口 443 运行服务器。`-domain` 会自动取得 Let's Encrypt 证书并缓存到 `/var/lib/deskway/certs`。`-public-ip` 开启内置 TURN 中继。两项同时启用时，TCP 443 也支持通过 TLS 传输 TURN，供阻止常用 TURN 端口的网络连接。防火墙仍需开放相同的端口。

`sudo systemctl status deskway` 应显示 `active (running)`。`sudo journalctl -u deskway -n 20 --no-pager` 的输出应包含 `TURN relay on port 3478` 和 `listening on :443`。现在打开 `https://desk.example.net` 应看到登录页。首次访问可能要等几秒签发证书。

<a name="7-first-sign-in-and-adding-people"></a>

## 7. 首次登录与添加成员

打开安装程序生成的一次性链接。手动安装后，或需要新链接时，在 Deyrion 服务运行期间，以运行服务的用户身份执行下列命令。这样服务才能访问命令生成的链接文件和锁文件。

```sh
sudo -u deskway /usr/local/bin/deskway-server admin-link -data /var/lib/deskway/state.json -url https://desk.example.net
```

`-url` 填公开的 HTTPS 来源地址，若使用非默认端口也要填上。`-data` 使用与服务相同的路径。链接只可用一次，1 小时后过期。若尚无管理员，页面会要求设置登录账号（例如 `me`）和密码。已有管理员时，可用该链接重设密码。两种情况都会登录当前浏览器。

要为其他人添加账号，打开姓名下方的菜单，选择「成员管理」，再选择「创建用户」。复制包含邀请链接和账号的消息，私下发送给对方。成员可在 7 天内用链接设置密码并登录。在新浏览器中使用账号密码登录。详见[账号](accounts.md)。

<a name="8-add-your-first-computer"></a>

## 8. 添加第一台电脑

在需要控制的电脑上安装 Deyrion Host，并用该电脑所属的账号登录 `https://desk.example.net`。

- Windows：[在 Windows 上安装 Deyrion Host](install-host-windows.md)
- macOS：[在 macOS 上安装 Deyrion Host](install-host-macos.md)
- Linux：[在 Linux 上安装 Deyrion Host](install-host-linux.md)

每个账号最多可以添加 10 台电脑。

<a name="9-verify-from-another-network"></a>

## 9. 从其他网络验证连接

在手机上关闭 Wi-Fi，通过移动数据网络打开 `https://desk.example.net`。使用账号密码登录。打开电脑，测试桌面、终端或文件。会话工具栏显示「直连」或「中转」。会话可用且显示「中转」时，就能确认正在使用 TURN。如需单独测试中继是否可达，以管理员身份打开「中继」，选择「检查」。

<a name="relay-nodes"></a>

## 中继节点

可以在靠近电脑的地区运行中继节点，缩短需要 TURN 的会话路径。账号、信令和网站都在主服务器上。中继节点转发加密的会话流量，需要能访问的公网 IPv4 地址。只需为主服务器配置域名和 HTTPS 证书，TCP 443 后备路径也由主服务器提供。

在各节点开放以下入站端口，并允许出站 HTTPS 访问主服务器。

| 端口 | 用途 |
|---|---|
| TCP 和 UDP 3478 | STUN 和 TURN |
| UDP 49160–49359 | TURN 中继流量 |

把相同的 `deskway-server` 二进制程序放到节点。在 HTTPS 网页端以管理员身份登录，从账号菜单打开「中继」，选择「添加中继」。在 10 分钟内在节点上运行生成的命令。每个令牌只可用一次。

```sh
deskway-server relay -join https://desk.example.net -token TOKEN
```

如果加入请求来自公网 IPv4 地址，主服务器可据此推断中继地址。如果主服务器位于反向代理后面，或节点的入站地址不同，请用 `-public-ip` 指定节点的公网 IPv4 地址。使用 `-turn-port`、`-turn-min-port` 和 `-turn-max-port` 可更改端口，并要在节点开放相应端口。

节点在 `-data` 指定的目录中（默认 `deskway-relay`）将身份信息、密钥及注册时收到的按账号限额保存到私有文件 `relay.json`。重启时使用同一目录和端口设置。首次运行后可省略 `-token`。若要修改对外公布的地址或 TURN 端口，需要用新的令牌和数据目录重新注册，并移除旧条目。

如需使用 systemd，节点使用主服务器的单元模板。先以 `deskway` 用户身份、带 `-data /var/lib/deskway` 注册一次，停止前台进程，再替换单元的 `ExecStart` 行。

```ini
ExecStart=/usr/local/bin/deskway-server relay -join https://desk.example.net -data /var/lib/deskway
```

如果自定义了 TURN 端口或端口范围，请在单元中保留相应参数。在「中继」中选择「刷新」，可查看最新在线状态或最后活动时间。每次连接都会拿到主中继（如已配置）和离这台电脑往返时间最短的在线节点。浏览器或 CLI 与电脑拿到的是同样的中继，并同时从中收集候选地址。连接会自行决定是否使用中继，并优先直连；重新连接时会重新获取中继。移除节点后，主服务器不再提供该节点，也不再更新其凭据。要结束剩余流量，请停止节点上的进程。

<a name="running-in-docker"></a>

## 在 Docker 中运行

服务器还发布为容器镜像 `ghcr.io/aerialspire/deskway-server`，支持 `linux/amd64` 和 `linux/arm64`。镜像只包含服务器二进制程序，以非特权用户（uid 65532）运行，数据保存在 `/data`。用容器可替代第 2 至 6 步。第 1 步的防火墙配置和第 7 步之后的操作仍需完成。

使用主机网络。TURN 中继需要 UDP 3478 和整个 49160–49359 端口范围，也需要知道服务器的实际公网地址。借助 Docker 代理映射 200 个端口，速度慢且容易出问题。

```sh
tag=0.3.0   # the release version, without the leading "v"
image=ghcr.io/aerialspire/deskway-server:$tag

sudo install -d -m 700 -o 65532 -g 65532 /var/lib/deskway
sudo docker run -d --name deskway --restart unless-stopped --network host \
  -v /var/lib/deskway:/data "$image" \
  -data /data/state.json -listen :443 -domain desk.example.net -public-ip 203.0.113.10
```

容器能以非特权用户绑定端口 443。用 `sudo docker logs deskway` 查看服务器日志。在正在运行的容器内生成链接，再按第 7 步打开。

```sh
sudo docker exec deskway /usr/local/bin/deskway-server admin-link -data /data/state.json -url https://desk.example.net
```

镜像已包含发布版 AI 客户端。要覆盖某个程序，请按第 5 步将自备文件放在宿主机的 `/var/lib/deskway/clients`，并让 uid 65532 能够读取。

升级时，先拉取新版本，再停止容器并备份数据。

```sh
sudo docker stop deskway && sudo docker rm deskway
sudo cp -a /var/lib/deskway /var/lib/deskway.bak-$(date +%F)
```

要恢复使用附带的程序，请将对应的自备文件移出 `clients` 目录。用相同的 `docker run` 命令和新版本标签启动容器。

<a name="server-options"></a>

## 服务器选项

在单元的 `ExecStart` 行设置以下参数。

| 参数 | 默认值 | 用途 |
|---|---|---|
| `-listen` | `127.0.0.1:8080` | 监听地址。使用 `-domain` 或 `-tls-cert` 时用 `:443` |
| `-data` | `deskway-data/state.json` | 状态文件。使用 `certs`、`local-ca` 和 `clients` 文件夹时，它们与状态文件放在同一目录 |
| `-local` | 关闭 | 以[本地模式](#local-mode)运行，使用本地 CA 和 mDNS 发现 |
| `-guide-listen` | | 本地模式下证书指南的纯 HTTP 地址 |
| `-local-name` | 主机名 | 本地模式对外公布的名称，最多 40 个 UTF-8 字符 |
| `-domain` | | 通过端口 443 为该域名自动获取 Let's Encrypt 证书。端口 80 可保持关闭 |
| `-tls-cert`、`-tls-key` | | 用自有证书和密钥文件取代 `-domain` |
| `-public-host` | | 使用自有证书且证书未指定唯一具体 DNS 名称时，指定 TURN over TLS 的公网主机名 |
| `-public-ip` | | 主服务器的公网 IPv4 地址，开启内置 TURN 中继 |
| `-turn-port` | `3478` | TURN 端口，支持 UDP 和 TCP |
| `-turn-min-port`、`-turn-max-port` | `49160`、`49359` | 中继端口范围，防火墙须开放相同范围 |
| `-relay-account-mbps` | `30` | 每个中继中各账号可用的带宽，双向合计。新节点加入时会收到此值 |
| `-stun` | | TURN 关闭时向客户端提供的 STUN URL，使用逗号分隔 |
| `-clients` | 状态文件旁的 `clients` | AI 客户端程序目录 |
| `-remote-mcp` | 关闭 | 允许已批准的远程应用通过 HTTPS 访问 `/mcp` |
| `-mcp-public-url` | 尽可能从 HTTPS 配置推断 | 远程 MCP 的公开 HTTPS 来源地址，例如 `https://desk.example.net` |

<a name="remote-mcp"></a>

### 远程 MCP

远程 MCP 默认关闭。开启需要 Linux x64 或 ARM64 服务器和公开的 HTTPS 地址。发布的服务器容器缺少 AI 客户端程序所需的共享库，无法运行该程序。请在 Linux 上直接安装服务器。

未启用远程 MCP 时，「我的设备」→「添加 AI 客户端」仍会显示「远程连接」。管理员会看到启动选项 `-remote-mcp`，成员会看到联系服务器管理员的提示。在局域网模式下，所有人都会看到提示，说明远程 MCP 需要公开的 HTTPS 服务器，因此在当前模式下不可用。

远程 MCP 使用服务器随附的 AI 客户端。该程序需要 glibc 2.35 或更新版本、OpenSSL 3（Debian 12 和 Ubuntu 22.04 上为 `libssl3`）及系统 CA 证书。如果在 `clients` 目录中放置了同名文件，服务器会优先使用该文件，由管理员负责更新。

- **使用安装程序。** 执行带 `--remote-mcp` 的[快速安装命令](#quick-install)。已有用安装程序部署的服务器，可用相同参数和域名启用，用 `--no-remote-mcp` 关闭。重新运行安装程序时若两个选项都省略，或执行 `deskway-server upgrade`，都会保留原设置。安装程序只能修改保留原始空格格式、带或不带 `-remote-mcp` 的随附 `ExecStart` 命令。自定义了命令或使用 `ExecStart` 覆盖配置时，请按下文手动操作。安装程序启用 MCP 之前，新服务器程序会检查 AI 客户端程序。如果切换后服务无法启动，安装程序会显示近期日志，恢复之前的服务单元并重启。
- **手动启用。** 在单元的 `ExecStart` 行加入 `-remote-mcp`，再运行 `sudo systemctl daemon-reload` 和 `sudo systemctl restart deskway`。移除参数并重复两条命令即可关闭。要事先检查 AI 客户端程序，请以运行服务的用户身份执行 `deskway-server remote-mcp-check -data /var/lib/deskway/state.json`。如果服务设置了 `-clients` 目录，执行检查时也要传入。检查使用磁盘上的程序，可在服务运行时执行。

如果 HTTPS 由反向代理终止，或服务器无法从域名或证书推断公开的来源地址，请在服务器命令中设置 `-mcp-public-url https://desk.example.net`。把 `/mcp`、`/.well-known/oauth-*`、`/oauth/` 和常规网页端路由（包括 `/api/mcp/approval` 和 `/api/ai/remote`）转发给 Deyrion。保留 `Authorization` 及 MCP 标头，设置 `X-Forwarded-Proto: https`。服务器的 AI 客户端必须能访问和验证该公开 HTTPS 来源地址，才能登录并使用信令。

服务器把已批准远程应用的密钥保存在状态文件旁的 `mcp/` 文件夹。关闭远程 MCP 会让相关路由无法访问，但保留已批准应用的记录和配置。若要结束某个应用的全部登录，请在「我的设备」中打开「远程应用 · HTTPS」条目的菜单，选择「移除」。详见[安全](security.md#limits)。

在网页端打开「添加 AI 客户端」→「远程连接」，点击「复制 MCP 地址」。在浏览器所在的电脑上进入 Deyrion 源码目录，用 Node.js 20 或更新版本运行下列命令，并填入复制的地址。

```sh
node scripts/check-mcp.mjs https://desk.example.net/mcp
```

在已登录的浏览器中打开命令打印的授权 URL，并批准「Deyrion MCP check」。检查会报告发现、授权、初始化、工具和该应用可见的电脑。加上 `--refresh` 可检查刷新令牌轮换和旧令牌被拒绝的行为。重用旧令牌会使这次登录失效。检查完成后，在「我的设备」中移除「Deyrion MCP check」。按 [AI 客户端指南](ai-clients.md#connect-a-remote-application)把同一 HTTPS 地址填入应用。

服务器允许每个地址有 16 项待批准的授权，总计 256 项。每个地址可有 32 个未使用的客户端注册，总计可有 1,024 个注册。每个账号可有 32 份授权。没有有效授权的注册在 24 小时未使用后会过期。MCP 端点每分钟最多接受每份已认证授权 240 个请求。未认证请求按地址计算，限额也是每分钟 240 个。

<a name="your-own-certificate"></a>

### 使用自己的证书

把单元中的 `-domain @DOMAIN@` 换成 `-tls-cert /etc/deskway/fullchain.pem -tls-key /etc/deskway/privkey.pem`。`deskway` 用户须能读取这两个文件，例如所有者为 `root`、组为 `deskway`、权限为 `640`。`ProtectSystem=strict` 保持 `/etc` 可读。使用 `-public-ip` 启用中继时，如果证书只有一个不含通配符的 DNS 名称，Deyrion 会据此推断 TURN 主机名。证书有多个 DNS 名称或含通配符时，用 `-public-host` 指定证书覆盖的具体公网主机名，例如为 `*.example.net` 指定 `desk.example.net`。服务器在启动时读取证书，续期后运行 `sudo systemctl restart deskway`。

<a name="behind-a-reverse-proxy"></a>

### 使用反向代理

建议让 Deyrion 直接监听端口 443。如果另一台网页服务器已使用此端口，Deyrion 可在它之后运行，并受以下限制。

- 代理必须转发 WebSocket 升级，并设置 `X-Forwarded-Proto: https`。
- 保留网页资源的 `Cache-Control`、`ETag` 和 `Vary: Accept-Encoding` 响应头。`/v/<version>/` 下的文件内容固定。入口页、应用清单、Service Worker 和 `/client-build.json` 在部署后可能变化，代理须重新验证这些响应。
- Deyrion 会把所有请求视为来自代理。AI 客户端的批准提示显示代理地址。密码失败次数的限制也适用于所有用户，所以一个人反复输错密码，可能暂时阻止其他人登录。
- Deyrion 不使用由代理转发的客户端地址标头，因此按调用方地址计数的 MCP 限额使用代理的套接字地址。
- 在代理后使用纯 HTTP 监听时，中继仍直接使用端口 3478 和 49160–49359。要在 HTTPS 端口提供 TURN over TLS，TLS 必须由 Deyrion 终止。

Caddy 默认满足这两项代理要求。最小配置如下。

```
desk.example.net {
    reverse_proxy 127.0.0.1:8080
}
```

在 Deyrion 单元中，把 `-listen :443 -domain @DOMAIN@` 换成 `-listen 127.0.0.1:8080`，移除 `AmbientCapabilities=` 和 `CapabilityBoundingSet=` 两行。它们只用于让服务器绑定端口 443。

<a name="upgrading"></a>

## 升级

<a name="fresh-state-cutover"></a>

### 切换到全新状态目录

如果新版程序无法读取原有的状态格式，请停止服务器并保留备份，再使用新的状态目录启动。重新生成账号链接，逐台更新 Host 并在本机登录。输入新密码前，先清除旧站点数据，包括 Service Worker 和缓存，再联网打开新版网页。

先查看发布说明并[备份服务器数据](#backup-and-restore)。当前安装的二进制程序支持 `upgrade-check` 时，可以在服务运行期间执行此命令，读取最近一次保存的状态并检查协议兼容情况。

```sh
sudo -u deskway /usr/local/bin/deskway-server upgrade-check -data /var/lib/deskway/state.json
```

退出状态 0 表示所有已注册电脑都使用当前程序的协议版本。状态 1 表示至少一台电脑标为 `older`、`newer` 或 `unknown`。状态 2 表示检查失败。先让版本未知的电脑上线并上报版本。Host 和 AI 客户端必须与已安装的服务器使用相同的协议版本。

<a name="automated-upgrade"></a>

### 自动升级

重新运行安装程序可升级 systemd 安装。安装程序会验证下载，并用新版程序检查服务当前的状态文件，然后替换程序并重启服务。如果状态格式不兼容，请[切换到全新状态目录](#fresh-state-cutover)。如果安装程序无法识别状态文件路径，请[手动升级](#upgrade-by-hand)。若需指定版本，将 `--version` 后的 `"$tag"` 换成发布标签。

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

<a name="upgrade-by-hand"></a>

按第 2 步获取新版，或按第 3 步从源码构建。停止服务后，用新版程序运行 `upgrade-check -state-only -data FILE`，指定服务当前的状态文件。检查通过后，按第 4 步安装并启动服务。状态格式不兼容时，请[切换到全新状态目录](#fresh-state-cutover)。

<a name="after-upgrading"></a>

### 升级后

更新每台电脑上的 Deyrion Host。Windows 上运行新版 `DeskwayHost-Setup-windows-x64.exe`，选择「更新」。macOS 上退出 Deyrion Host，在「应用程序」中替换 `Deskway.app`。Linux 请按[更新指南](install-host-linux.md#updating)操作。详见[兼容版本范围](../protocol.md#versions-and-capabilities)。

手动升级时，请用已校验发布包中的 `clients/` 目录替换原有目录。安装脚本和 `deskway-server upgrade` 会替换随发布包提供的程序。如果在[客户端目录](#5-ai-client-programs)中放了自定义程序，服务器仍会优先使用这些文件。请一并更换需要继续提供的文件。

只有协议版本发生变化，才需要重新安装本地 AI 客户端。在已登录的浏览器中打开「我的设备 → 添加 AI 客户端」，把安装提示词再发给 AI。之前的登录状态和授权都会保留。浏览器获取新版网页端后会提示「Deyrion 有新版本，重新载入后生效」。

<a name="backup-and-restore"></a>

## 备份与恢复

恢复备份会将所有服务器数据恢复到备份时的状态。已应用较新密码更新的电脑需要在本机重新登录。

服务保存的内容都在 `/var/lib/deskway`：`state.json`（账号、设备、批准记录）、`state.json.links`（账号链接）、`certs/`、`clients/`，以及启用远程 MCP 时的 `mcp/`（已批准应用的 AI 配置和设备密钥）。为保证副本一致，请停止服务，并在服务恢复运行后再生成链接。

```sh
sudo systemctl stop deskway
sudo tar -C /var/lib -czf deskway-backup.tar.gz deskway
sudo systemctl start deskway
```

恢复时，停止服务，将文件夹放回原位，所有者设为 `deskway`、权限设为 `700`，再启动服务。

<a name="troubleshooting"></a>

## 故障排查

账号链接文件无法读取时，停止服务器，将 `state.json.links` 移到其他位置后重新启动，再生成新链接。如果密码被擅自重置，先恢复对服务器的管理权限，然后使用新生成的重置链接设置密码，并在各电脑上重新登录。

用 `sudo journalctl -u deskway -n 100 --no-pager` 查看日志。

| 现象 | 检查方法 |
|---|---|
| HTTPS 页面打不开 | DNS 记录应指向此服务器，两处防火墙均须开放 TCP 443。用 `sudo ss -ltnp 'sport = :443'` 确认没有其他程序监听 443，并检查日志中是否有证书错误 |
| 日志有证书错误 | 端口 443 必须直达此服务器。Let's Encrypt 会限制重复失败的请求。解决问题后稍等再试 |
| 管理员链接过期或已使用 | 按第 7 步生成新链接 |
| 在同一网络能连接，使用移动数据则失败 | `-public-ip` 须为服务器的公网地址，两处防火墙均须开放 TCP/UDP 3478 和 UDP 49160–49359 |
| 网络只允许 TCP 443，能登录但连不上电脑 | 启用 `-public-ip`，由 Deyrion 在端口 443 终止 TLS。确认日志显示 `TURN over TLS at` 及公网主机名，并且浏览器和主机均信任证书 |
| 电脑显示需要重新登录 | 在这台电脑的 Deyrion Host 中输入账号密码 |
| 「添加 AI 客户端」→「本地安装」提示服务器没有客户端程序 | 检查页面提示及服务器日志。使用手动放置的程序时，按第 5 步核对文件名 |
| 浏览器显示「这台电脑需要更新」 | 把该电脑的 Deyrion Host 更新到服务器所用的版本 |
