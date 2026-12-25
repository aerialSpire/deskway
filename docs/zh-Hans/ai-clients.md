# AI 客户端

[English](../ai-clients.md) · 简体中文 · [繁體中文](../zh-Hant/ai-clients.md) · [日本語](../ja/ai-clients.md) · [Deutsch](../de/ai-clients.md) · [Español](../es/ai-clients.md) · [Português (Brasil)](../pt-BR/ai-clients.md)

Deskway 通过[模型上下文协议](https://modelcontextprotocol.io)（MCP）向 AI 客户端提供操作[设备](devices.md)的工具。设备包括电脑、手机、平板和模拟器。AI 可以查看屏幕、操作鼠标、键盘和触屏、运行命令、读写文件，以及打开或退出应用。支持 Claude Code、Codex、ChatGPT 及其他支持 MCP 的 AI 客户端。

打开「我的设备」→「添加 AI 客户端」，选择 AI 应用的连接方式。

| 连接方式 | Deskway 在哪里运行 | 复制按钮 |
|---|---|---|
| 「本地安装」（MCP 通过 stdio 传输） | 在运行 AI 客户端的电脑上安装 `deskway`。它会作为账号中的一台设备登录。 | 「复制安装提示词」 |
| 「远程连接」（MCP 通过 HTTPS 传输） | 你的 Deskway 服务器会按客户端配置运行程序。支持远程 MCP 的 AI 应用可通过 HTTPS 直接连接。 | 「复制 MCP 地址」 |

Codex 支持这两种方式。

<a name="safeguards"></a>

## 权限管控

更改密码会撤销本地和远程 AI 客户端的授权。用新密码登录后，重新批准客户端。电脑会检查客户端的授权，以及所调用设备的访问权限。

本地 AI 客户端用自己的设备密钥登录。在已登录的浏览器中输入客户端显示的 16 字符确认码，再批准请求。点击「复制安装提示词」后，服务器只在接下来的 10 分钟内接受新的本地 AI 登录。远程应用使用下文所述的浏览器授权流程。

每台设备默认关闭 AI 控制。批准 AI 客户端后，还需要为各台设备选择 AI 权限：在「我的设备」中设备名称旁边，或在设备详情页 AI 卡片的「允许 AI 控制」中选择。它决定 AI 客户端可以做什么：「查看」「基本」或「完全」（[各级允许的操作](devices.md#access)）。每次调用都会按它检查，已打开的会话也不例外。一台电脑可同时接受八个 AI 设备。在主机面板中可断开单个 AI 会话，也可停止全部 AI 控制。每台电脑都会记录 AI 调用的工具及结果，包括对它所接入的手机和模拟器的调用。可在设备详情页查看，也可用 `audit_read` 工具读取。

电脑的「完全」包含管理员权限，选择时会先请你确认。原来是「完全」但没有管理员权限的电脑，再选一次「完全」即可获得。在 Windows 上，已登录的系统用户必须是管理员。在 Mac 上，每次使用时都需要有人在 Mac 上确认。Linux 主机以运行主机服务的用户身份执行命令和文件操作，不允许提权。Linux 上的 `run` 和带命令的 `proc_start` 使用 `$SHELL -lc`。交互式 `proc_start` 使用 `$SHELL -l`。未设置 `SHELL` 时默认使用 `/bin/sh`。执行命令时，Deskway 会将主机用户的交互式 shell 添加的目录追加到 PATH。Debian 等系统的登录配置若重设 PATH，这些目录会被清除。

<a name="requirements"></a>

## 使用条件

- 本地连接时，运行 AI 的电脑须使用 Windows（x64 或 ARM64）、macOS（Apple 芯片或 Intel）或 Linux（x64 或 ARM64）。Linux 发布版程序需要 glibc 2.35 或更新版本、OpenSSL 3.0 和 CA 证书。Debian 12 和 Ubuntu 22.04 及更新版本可提供这些依赖。请用自己的用户账号运行 `deskway`。
- 服务器可提供与 AI 所在电脑匹配的 `deskway` 程序。Linux 发布包已包含这些程序。管理员也可按[私有化部署第 5 步](self-hosting.md#5-ai-client-programs)手动提供。
- 受控电脑须运行当前版本的 Deskway Host。版本过旧时会显示「Deskway Host 版本过旧，更新后可使用 AI 控制。」

<a name="connect-an-ai-client-with-a-local-install"></a>

## 通过本地安装接入 AI 客户端

1. 在浏览器中打开「我的设备」，选择「添加 AI 客户端」。
2. 点击「复制安装提示词」，把提示词粘贴给 AI 客户端。此后 10 分钟内可以发起新的本地 AI 登录。
3. AI 客户端按提示词操作。它从你的服务器下载适用系统的 `deskway` 程序，验证 SHA-256 后运行 `deskway login`。该命令会显示确认码。随后，客户端将 `deskway mcp` 添加为 MCP 服务器。
4. 浏览器显示「AI 客户端「Claude Code」请求加入」等加入请求时，输入 AI 客户端显示的确认码，匹配后即可批准。
5. 在「我的设备」中，为 AI 可以使用的每台设备选择 AI 权限，选项在设备名称旁边。

连接成功后，客户端会在「我的设备」中标为「本地 AI 客户端」。如需手动设置，选择「本地安装」，展开「不用提示词，手动接入」。其中列有各系统的下载链接及下文所述的命令。

<a name="connect-a-remote-application"></a>

## 接入远程应用

1. 打开「我的设备」→「添加 AI 客户端」→「远程连接」，点击「复制 MCP 地址」。请保留这个以 `/mcp` 结尾的 HTTPS 地址，供以后连接时使用。
2. 将地址填入 AI 应用，从应用发起连接。应用会在浏览器中打开 Deskway 的批准页面，该页面仅供本次登录使用。
3. 在发起连接的电脑上，使用已登录 Deskway 的浏览器打开批准页面。核对「应用名称」和「回调地址」，再点击「批准」。如果页面在未登录的浏览器中打开，点击「复制页面链接」，再用同一台电脑上已登录的浏览器打开。点击「取消」可拒绝授权。

如果回调地址是 `127.0.0.1:3123` 或 `[::1]:3123` 之类的回环地址，浏览器会把批准结果发回同一台电脑上的程序。请仅在发起连接的那台电脑上批准。

每个获批的应用在「我的设备」中只有一个「远程应用 · HTTPS」条目，即使你在多台设备上登录了该应用。打开该条目的菜单，选择「移除」，即可结束该应用的所有登录。每个账号最多可连接 32 个远程应用。服务器设置见[私有化部署](self-hosting.md#remote-mcp)。

<a name="connection-progress-and-diagnostics"></a>

### 连接进度和诊断信息

打开「我的设备」→「添加 AI 客户端」→「远程连接」，在「连接进度」中查看 Deskway 为你的账号记录的最近一次连接。已登录的浏览器打开有效的批准页面时，Deskway 开始记录。

| 进度 | Deskway 记录的事件 |
|---|---|
| 等待批准 | 已登录的浏览器打开了批准页面。 |
| 已批准 | Deskway 签发了有效期为 2 分钟的登录码。 |
| 登录码已过期 | Deskway 签发了登录码，但应用未在有效期内用它换取令牌。 |
| 已登录 | 应用用登录码换取了令牌。 |
| 已连接 | Deskway 收到了该应用发往 `/mcp` 的首个通过身份验证的请求。 |
| 已取消、失败或请求已过期 | 批准操作被取消、返回了错误，或批准请求已过期。 |

Deskway 无法判断浏览器在哪台电脑上打开、是否有程序在监听回调，或应用是否发现了工具。进度记录保存在服务器内存中，重启后会清空。

点击「复制诊断信息」可复制 Deskway 的来源地址和 MCP 地址、连接阶段、应用名称、客户端和浏览器的用户代理、可用的错误代码和说明、回调的主机名和端口、回调是否使用回环地址，以及 UTC 时间戳。诊断信息会省略批准链接、请求密钥、回调路径和查询参数、授权码、OAuth 状态值、令牌、Cookie、设备密钥和账号密码。

OAuth 错误可能带有 `error_description`，说明原因和需要检查的内容。例如，`invalid_request` 可能提示请求重复发送了 `resource`。

<a name="client-setup-notes"></a>

### 客户端设置说明

- **Codex（本地安装）**。安装 `deskway` 并登录 Deskway 后，运行 `codex mcp add deskway -- /full/path/to/deskway mcp`。
- **Codex（远程连接）**。运行 `codex mcp add deskway --url https://desk.example.net/mcp`。如需重新发起登录，运行 `codex mcp login deskway`。
- **Claude Code（远程连接）**。运行 `claude mcp add --transport http deskway https://desk.example.net/mcp`。
- **ChatGPT 网页版**。用 MCP 地址和 OAuth 添加自定义连接器或应用。如果需要选择注册方式，请选动态客户端注册（DCR）。Deskway 暂不兼容 ChatGPT 的客户端元数据文档（CIMD）。

<a name="manual-setup"></a>

## 手动设置

在「添加 AI 客户端」中选择「本地安装」，展开「不用提示词，手动接入」。从服务器下载适合当前系统的文件，并验证 SHA-256。将文件保存在用户目录中，命名为 `deskway`（Windows 上为 `deskway.exe`）。在 macOS 和 Linux 上，执行 `chmod +x /full/path/to/deskway` 将文件设为可执行。点击「复制安装提示词」后，请在 10 分钟内用完整路径执行登录命令。

```sh
/full/path/to/deskway login --server https://desk.example.net --user me --name "Local AI client"
```

命令会输出确认码后结束。在浏览器中输入确认码并批准请求，然后运行 `/full/path/to/deskway login --wait`，批准后它就会结束。然后在应用的 MCP 配置中加入 `deskway mcp`，使用完整路径。

```json
{ "command": "/full/path/to/deskway", "args": ["mcp"] }
```

运行 `deskway devices` 检查设置。它会列出该账号的设备，以及每台设备是否开启 AI 控制和对应的权限级别。

<a name="commands"></a>

## 命令

| 命令 | 用途 |
|---|---|
| `deskway login URL --user NAME [--name NAME]` | 登录此电脑。使用[本地服务器](self-hosting.md#local-mode)时请传入含证书指纹的完整地址。登录需在浏览器中批准。 |
| `deskway logout [--forget]` | 退出登录。`--forget` 也会删除设备密钥。 |
| `deskway mcp` | 由 AI 客户端启动的 MCP 服务器，使用 stdio。 |
| `deskway gateway --listen IP:PORT` | 在回环地址上通过 HTTP 向远程 AI 客户端提供 MCP。 |
| `deskway gateway --listen unix:PATH` | 在 Linux 和 macOS 上通过私有 Unix 套接字提供 HTTP MCP。 |
| `deskway devices` | 以 JSON 列出账号的设备：类型、所属主机、访问权限、AI 权限级别，以及缺少的工具。 |
| `deskway call DEVICE TOOL [JSON] [--save FILE]` | 以 AI 客户端的方式调用一次工具。`--save` 把截图保存为文件。 |
| `deskway screenshot DEVICE FILE` | 保存截图。 |
| `deskway run DEVICE COMMAND` | 运行命令。 |
| `deskway open DEVICE APP` | 打开应用。 |
| `deskway install DEVICE PATH` | 在手机或模拟器上安装应用。 |
| `deskway type DEVICE TEXT`、`deskway key DEVICE KEYS` | 输入文字或按键。 |
| `deskway copy-to DEVICE FROM TO`、`deskway copy-from DEVICE FROM TO` | 向设备复制文件，或从设备复制文件。 |

设备命令是 `deskway call` 的简写，调用失败时退出码为 1。以手机为例的完整流程，以及每个路径指哪台机器，见[设备](devices.md#from-the-command-line)。

默认情况下，使用同一个 Deskway 配置的 AI 客户端会共用一个代理，并对每台正在使用的电脑共用一条连接。以 `--own-proxy` 启动的网关使用自己的代理和连接。

`deskway` 在 Windows 上将登录信息保存在 `%LOCALAPPDATA%\Deskway\cli`，在 macOS 上保存在 `~/Library/Application Support/Deskway/cli`。在 Linux 上，若 `XDG_STATE_HOME` 是绝对路径，则使用 `$XDG_STATE_HOME/deskway/cli`，否则使用 `~/.local/state/deskway/cli`。可通过 `DESKWAY_CLI_HOME` 指定其他目录。在 Linux 上，状态目录权限为 `0700`，保存未封装设备密钥的 `device.json` 权限为 `0600`。

<a name="serve-mcp-over-http"></a>

## 通过 HTTP 提供 MCP

需要让远程 MCP 客户端通过 HTTPS 连接时，可运行网关。先让 `deskway` 登录并获批，再用同一用户和同一配置启动网关。

```sh
deskway gateway --listen 127.0.0.1:8765
```

网关在 `http://127.0.0.1:8765/mcp` 提供 Streamable HTTP，也可监听 `[::1]`。任何本机进程都可访问监听地址。开放远程访问前，在网关前面部署提供身份验证的 HTTPS 服务器，在转发前把请求体限制为 2 MiB。任何能访问网关的人都能以该已批准的 Deskway AI 客户端身份操作。如果前置服务器会保留公开的 Host 标头，请设置 `--public-host mcp.example.net`，若 HTTPS 使用非默认端口也要写上。请求若带 Origin 标头，其来源必须与请求的本地 HTTP 地址或所配置的公开 HTTPS 地址匹配。

在 Linux 和 macOS 上，同一用户运行的监督程序可通过 Unix 套接字连接。

```sh
mkdir -m 700 "$HOME/deskway-gateway"
deskway gateway --listen "unix:$HOME/deskway-gateway/mcp.sock" --own-proxy
```

套接字应使用绝对路径。上级目录须已存在、属于网关用户，且没有授予组或其他用户权限。在 macOS 上，该目录也不能有扩展访问控制列表。网关以 `0600` 权限创建套接字。通过套接字向 `/mcp` 发送 HTTP 请求。访问由 Unix 权限控制，该监听接口不检查 `Host` 和 `Origin`。Windows 不支持 `unix:` 形式。

指定 `--own-proxy` 后，网关在同一进程内运行自己的代理。监督程序必须通过 stdin 管道启动网关，并在网关需要运行期间保持唯一的写入端打开。关闭管道或退出会停止网关。在 Unix 上，`SIGTERM` 和 `SIGINT` 也会停止网关。正常退出时网关会移除套接字。套接字路径已存在时启动失败。遇到 `SIGKILL` 等强制退出，监督程序必须先确认网关进程已经停止，删除套接字文件后再重启。其他 Deskway 客户端若需同时使用共享代理，请为网关配置单独的配置目录。

网关开始提供 HTTP 服务时会在 stderr 写入一行就绪消息。TCP 使用 `Gateway listening at http://IP:PORT/mcp`，显示实际绑定的地址与端口。Unix 套接字使用 `Gateway listening at unix:PATH`。启动失败会在 stderr 报错并以非零状态退出。`deskway logout` 清除配置的登录状态，或网关的代理无法续期时，网关会释放连接并在 stderr 报错。登录失效时以状态码 3 退出。强制退出后，受控电脑检测到连接丢失时会释放 AI 控制。

网关支持使用初始化握手的 MCP `2025-06-18` 和 `2025-11-25`，也支持使用逐请求元数据与 `server/discover` 的 `2026-07-28`。请求彼此独立，不依赖 HTTP 连接，响应使用 JSON。客户端在初始化时请求网关不支持的 `2025-03-26`，网关会改为提供 `2025-11-25`。如果客户端支持，可以使用该版本。每个网关进程只对应一个获批身份。不同身份需要各自的 `DESKWAY_CLI_HOME` 目录及进程。

HTTP 网关不保存 MCP 会话。同一配置的 HTTP 请求共用一个调用方。每个 `deskway mcp` 连接都有独立的调用方，即使多个窗口共用同一个代理。

工具调用等待返回时，电脑保留 AI 控制会话。连续 10 分钟没有工具调用、工具应答或隧道流量时，电脑会释放它。共享代理也会在最后一个客户端断开连接，或调用 `release` 时释放会话。网关提供与 `deskway mcp` 相同的工具注解。`copy_to`、`copy_from`、`tunnel`、`tunnel_list` 和 `tunnel_close` 使用运行 Deskway 的电脑上的路径或端口，请通过 stdio 调用。

CLI 的用法、诊断信息、网关的 JSON-RPC 错误及工具错误以英文显示。

<a name="remote-call-limits"></a>

### 远程调用限制

- `--call-timeout-seconds` 默认为 240 秒，包含连接到电脑所需的时间。到达截止时间时，代理会丢弃仍在排队的调用。已发出的调用在超时后仍可能生效，请在重试前核实结果。连接关闭时，网关不会重发调用。
- `--max-result-chars` 默认将工具结果 JSON 序列化后的长度限制为 150,000 个字符。最小值为 512 个字符，预留返回限制错误的空间。超限时会拒绝全部结果。工具支持时可请求较少的输出，或请网关运维人员提高上限。与受控电脑之间的连接仍有 1 MiB 的消息限制。

每个 HTTP POST 最多可携带 2 MiB JSON，包含 MCP 请求元数据。网关同时处理最多 32 个请求，占满时返回 HTTP `503`。

所有转发调用都可能需要等待连接建立或恢复。下表只列连接就绪后各工具本身的等待时间和输出。

| 工具 | 时间及结果大小 |
|---|---|
| `devices`、`device_info` | 列表和设备信息不等待指定时间。结果大小随设备或屏幕数量增加。 |
| `release` | 代理释放连接并返回一条简短确认。 |
| `audit_read` | 读取有大小上限的审计记录。单页可能超过结果限制。减小 `limit`，用 `offset` 继续读取。 |
| `screenshot` | 捕获最多等待 15 秒。Base64 在添加 JSON 字段前就会比 JPEG 大约多三分之一。细节多的截图可能超限，可减小 `max_width`。 |
| `wait_for` | 最多等待 60 秒，另加一次轮询与捕获。返回少量状态和计时信息。 |
| `click`、`move`、`drag`、`scroll`、`key`、`type` | 发送输入并返回简短确认。 |
| `gesture` | 最多 10 根手指，每根 1 到 100 个点。按 `duration_ms` 播放，默认 400 毫秒，最长 10 秒。 |
| `run`、`proc_read`、`proc_start` | `run` 最多等 600 秒，`proc_read` 最多等 30 秒。可缩短 `wait_ms`。`proc_start` 会短暂等待初始输出。三者都可能返回大量数据，可将输出重定向到文件，再用 `fs_read` 分段读取。在通过 ADB 接入的 Android 设备上没有 `proc_read`，`wait_ms` 到时后 `run` 会停止命令。 |
| `proc_write`、`proc_kill` | 向程序发送输入或停止程序。写入可能需要等程序读取，停止时最多等 5 秒供程序退出。两者的返回结果都很小。 |
| `proc_list`、`fs_list` | 程序记录和目录条目可能超过结果限制。可改为列出内容较少的文件夹。 |
| `fs_read` | 每次最多读 256 KiB。文本或 Base64 可能超过限制。可减小 `length`，用 `next` 继续。 |
| `fs_stat`、`fs_write`、`fs_hash`、`fs_move`、`fs_delete` | 一般返回较小的结果。耗时取决于文件、目录及存储设备。计算哈希值要读取整个文件，递归删除要遍历目录树。 |
| `clipboard_get`、`clipboard_set` | 读取会返回剪贴板文本，可能超限。写入只返回简短确认。 |
| `windows`、`app_list`、`ui_tree` | 窗口、应用和辅助功能的列表可能超限。调用 `ui_tree` 时可减少层数或节点数。 |
| `window_act`、`app_open`、`app_quit`、`ui_act` | 执行操作，一般返回较小的结果。`app_quit` 最多等待 5 秒。在运行 Deskway 应用的手机上，`app_open` 也会等应用到前台，最多约 5 秒。 |
| `app_install`、`app_uninstall` | 设备完成后返回较小的结果。应用较大时，耗时取决于设备。 |
| `logs` | 默认返回最后 200 行，最多 5,000 行。结果超限时使用 `filter`，或减少 `lines`。 |
| `notifications` | 列表随显示的通知增加。回复或清除通知时返回较小的结果。 |
| `virtual_devices` | 创建、启动和抹掉模拟器可能需要一分钟或更久。 |
| `copy_to`、`copy_from`、`tunnel`、`tunnel_list`、`tunnel_close` | 通过 stdio 提供。 |

<a name="updates"></a>

## 重新安装

只有服务器升级后协议版本发生变化，才需要重新安装本地 AI 客户端。在已登录的浏览器中打开「我的设备 → 添加 AI 客户端」，复制安装提示词，再发给 AI。重新安装时，请保留当前登录状态和设备密钥，并在原路径替换 Deskway。如果程序正在运行，文件被锁定，请先在原目录将旧文件改名（例如改为 deskway.old.exe），再用原文件名保存新程序。现有的 MCP 配置已指向该路径。安装时请选择你信任的服务器。

<a name="tools"></a>

## 工具

例如，可以让 AI 客户端完成这些操作：

- 把公司工作站上的 Design.pdf 复制到我的 MacBook 的下载文件夹。
- 在公司工作站上打开图像应用，生成一张蓝色山景。
- 如果你的 AI 客户端支持定时任务，可以让它每天上午 9 点整理 MacBook 上前一天的工作笔记。

工具在 [`proto/tools.json`](../../proto/tools.json) 中定义。`devices` 列出账号的设备，并在 `missing_tools` 中列出同类设备可以有、但这台设备没有的工具。所有提供文件工具的设备都可以使用 `copy_to` 和 `copy_from`。

| 类别 | 工具 | 权限 | 设备 |
|---|---|---|---|
| 设备 | `device_info` | 查看 | 全部 |
| 记录 | `audit_read` | 查看 | 主机 |
| 屏幕 | `screenshot`、`wait_for` | 查看 | 所有有屏幕的设备 |
| 鼠标与键盘 | `click`、`move`、`drag`、`scroll`、`key`、`type` | 基本 | 所有有屏幕的设备 |
| 触控 | `gesture`（最多 10 根手指） | 基本 | 手机 |
| 窗口与应用 | `windows`、`app_list` | 查看 | 所有有屏幕的设备 |
| | `app_open`、`app_quit` | 基本 | 所有有屏幕的设备 |
| | `window_act` | 基本 | 电脑 |
| 辅助功能树 | `ui_tree` | 查看 | 所有有屏幕的设备 |
| | `ui_act` | 基本 | 所有有屏幕的设备 |
| 命令 | `run` | 完全 | 除 iOS 外的全部设备 |
| 程序 | `proc_start`、`proc_write`、`proc_read`、`proc_kill`、`proc_list` | 完全 | 主机 |
| Deskway 终端 | `terminal_list`、`terminal_read`、`terminal_write`、`terminal_open`、`terminal_rename`、`terminal_close` | 完全 | 主机 |
| 文件 | `fs_list`、`fs_stat`、`fs_read`、`fs_write`、`fs_hash`、`fs_move`、`fs_delete` | 完全 | 全部 |
| 剪贴板 | `clipboard_get`、`clipboard_set` | 完全 | 所有有屏幕的设备 |
| 安装应用 | `app_install`、`app_uninstall` | 完全 | 手机 |
| 日志 | `logs` | 完全 | 手机 |
| 通知 | `notifications`（列出、回复、清除） | 完全 | 运行 Deskway 应用的手机 |
| 模拟器 | `virtual_devices`（列出、创建、启动、停止、抹掉、删除） | 完全 | 装有 Xcode 的 Mac |
| 网络 | `tunnel`（从运行 AI 的电脑访问设备回环地址上的端口）、`tunnel_list`、`tunnel_close` | 完全 | 主机 |

「主机」指自身运行 Deskway 的电脑和手机。「手机」包括手机、平板和模拟器。部分设备缺少所在类别的某些工具：

- **Linux 电脑**安装[虚拟桌面](install-host-linux.md#virtual-desktop-optional)后才有屏幕类工具。安装前，`device_info` 返回空的屏幕列表。对运行主机的用户，`signed_in` 为 `true`。
- **Deskway Android 应用**不能读取剪贴板、退出应用、安装应用或读取日志。在应用中允许「文件」后，命令和文件可以访问手机存储，`device_info` 会用 `files` 给出该目录；允许之前仅限应用自己的目录。
- **iPhone 和 iPad 真机**没有 `run`、文件、剪贴板和日志工具。模拟器只缺少 `run`。

「基本」权限下，`app_open` 接受应用名称或 `http`、`https` 地址；传入路径或参数需要「完全」。`app_install` 读取的是提供该设备的电脑上的文件，因此那台电脑也需要「完全」权限。请先用 `copy_to` 把文件复制过去。调用被拒绝时，错误信息和记录中都会给出原因：`ai_off`（未开启 AI 控制）、`not_allowed`（权限级别不够）、`paused`（有人暂停了会话）或 `in_use`（有人正通过[另一条记录](devices.md#two-entries-of-one-phone)使用这台手机）。

`devices` 的 `in_use_by` 列出正在使用每台设备的 AI 设备。调用方共享文件和剪贴板，各自保留最近一次截图。如果另一个调用方在 `screenshot`、`ui_tree` 或 `windows` 开始之后操作了屏幕，鼠标、触控和键盘工具就会返回 `screen_changed`。请重新截图再决定下一步。鼠标工具使用截图中的位置，因此必须重新截图才能继续。指定了窗口、界面元素或应用的操作仍可执行。

`proc_list` 只列仍有记录的 AI 客户端所启动的程序。每条记录含 `started_by`（启动者名称）和 `mine`（是否由当前使用的同一个 AI 客户端设备启动）。仍在执行的程序还会以秒为单位报告 `running_for`。所有 AI 客户端都可读取或停止其中任意程序。

释放 AI 控制会话后，程序仍会运行。调用发出后，如果在收到应答前断开，结果可能不明。重连后先用 `proc_list` 查找已经启动的程序，再决定是否重试。用 `proc_read` 读取输出与退出代码。如果偏移超出末尾，工具会返回空文本及当前的末尾偏移。

Deskway 终端指用户在 Shell 窗口和浏览器中看到的终端，不包括 `run` 和 `proc_start` 启动的程序。`terminal_list` 列出这些终端，显示用户看到的编号和名称。`terminal_read` 读取终端当前的屏幕，或从某个偏移开始读取输出，不会接管终端。`terminal_write` 向终端输入，AI 客户端像用户的设备一样持有终端。如果终端正被别人使用，调用会返回 `held`，需带上 `take` 才会接管。对方会看到终端已被该 AI 客户端接管，也可以用同样的方式接管回来。如果持有者在 10 秒内输入过，还需带上 `force`。工具说明会提醒 AI 客户端：终端被别人接管后，20 秒内不要抢回来。AI 会话结束后，它持有的终端会被释放。

`terminal_open` 新建一个终端，可以用 `cwd` 指定文件夹。用户能在自己的终端列表里看到它，也可以接管，适合想随时查看或接着做的工作，比如再开一个 AI 会话。AI 会话结束后，这个终端仍然开着。`terminal_rename` 给终端改名，不会接管它。`terminal_close` 结束终端的 Shell 和其中运行的所有程序，`take` 和 `force` 的规则与 `terminal_write` 相同。电脑锁屏时这些工具不可用，开启「锁屏状态下访问」也一样。

<a name="troubleshooting"></a>

## 故障排查

| 现象 | 检查方法 |
|---|---|
| 本地登录立即被拒绝 | 在「添加 AI 客户端」中再次点击「复制安装提示词」。此后 10 分钟内可以发起新的本地登录。 |
| `timed out waiting for OAuth callback` | 查看「远程连接」。如果已批准但登录码已过期，请从应用重新发起连接，并在发起连接的电脑上用已登录的浏览器批准。 |
| `invalid_client` 提到客户端元数据文档 | 应用用客户端元数据文档（CIMD）标识自己。Deskway 无法获取该文档，或文档中没有 Deskway 接受的回调地址。Deskway 接受 `https` 回调，也接受指向 `http://127.0.0.1` 或 `http://[::1]` 的 HTTP 回调。`localhost` 回调会被忽略。如果应用支持动态客户端注册（DCR），请改用该方式。 |
| `invalid_request` 提示 `resource` 重复 | 查看 `error_description`。授权请求必须只发送一次 `resource`，值为完整的 MCP 地址，以 `/mcp` 结尾。如果应用已自动添加该参数，请移除重复的设置。 |
| SHA-256 不匹配 | 先不要运行文件。从服务器重新下载一次。如果还是不一致，请联系服务器管理员。 |
| `devices` 能列出设备，但调用被拒绝并返回 `ai_off` | 在「我的设备」中这台设备的名称旁边选择 AI 权限。如果有人在电脑前停止了 AI 控制，在此处重新选择。 |
| `not_allowed` | 该工具需要更高的 AI 权限，请在同一处调整。 |
| `offline` | 无法连接设备或它所属的电脑。如果同一台手机关联了另一条记录，错误信息会给出它的名称。 |
| 工具不受支持 | 这台设备不提供该工具。调用 `devices` 查看它缺少哪些工具。 |
| 文件操作被拒绝 | 确认工作区用户对该路径有相应权限。 |
