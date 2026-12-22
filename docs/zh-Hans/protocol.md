# 协议

[English](../protocol.md) · 简体中文 · [繁體中文](../zh-Hant/protocol.md)

信令使用 WebSocket，媒体与控制数据使用 WebRTC。当前信令协议为版本 17，服务端要求各端使用同一版本。凡是改动 AI 客户端使用的服务端 HTTP API 或信令，都必须提升协议版本。

## 电脑资源

主机通过 `vitals {cpu, memory, disks}` 报告 CPU、内存和磁盘使用量。浏览器从本地 WebRTC 统计数据测量此设备到电脑的往返时间。

## 建立连接

电脑为会话发出一次性随机数，有效期为 60 秒。浏览器用电脑密钥为 SDP 请求生成认证码。电脑验证后才接受请求，浏览器验证电脑的应答后才应用应答。ICE 重启沿用原有 DTLS 指纹。

浏览器请求的认证数据依次包括 `offer-v4`、账号标识、电脑标识、十进制密码版本、登录标识、会话标识、一次性随机数、页面标识，以及请求 SDP 的原始 SHA-256 摘要。应答使用 `answer-v4` 并追加应答 SDP 摘要。AI 请求继续使用原有的 `offer-v3` 格式。每个字段前加上 32 位大端字节长度。详见[电脑密钥测试向量](../../proto/host-key-vectors.json)。

AI 客户端以 P-256 签名证明其身份。电脑检查对应的授权和本机 AI 开关。MCP 客户端用首次记录的传输密钥验证电脑。

电脑在注册信息或认证码校验失败时返回 `auth`，同步密钥期间返回 `sync_pending`，关闭 AI 控制时返回 `ai_off`。这些结果与其他结束原因一同用于信令的 `bye` 和控制通道的 `end`。

在安装版 Windows 主机上，没有用户登录时使用 `no_user_session`，已登录用户的面板未连接时使用 `panel_unavailable`。切换 Windows 用户时，所有远程会话都以 `user_changed` 结束。`panel_unavailable` 仅用于 `bye` 和 `end`。

仅使用数据通道的浏览器请求建立工作区会话。电脑最多接受八个，第九个会收到 `full`。同一登录和页面标识可替换原会话，带 `force` 的请求会收到 `forbidden`。`status` 的 `holder`、`ai_sessions` 和 `workspaces` 分别标识桌面会话、AI 会话和工作区会话。服务器为报告中的会话恢复路由，并结束报告中不再出现的会话。设备列表的 `controller` 只显示桌面会话，`ai.sessions` 列出每个 AI 设备的 `name` 和会话开始时间 `since`。

第九个 AI 设备会收到 `full`。已有会话的设备可替换自己的会话。代理为转发的 `tools/call` 附上内部字段 `caller`（32 个十六进制字符），并在调用方离开时发送 `caller/left` 通知。缺少有效标识的调用会收到 JSON-RPC 错误 −32600。如果另一个调用方在 `screenshot`、`ui_tree` 或 `windows` 开始之后操作了屏幕，鼠标和键盘工具就会返回 `screen_changed`。请重新截图再决定下一步。按指定视窗、界面元素或应用操作的工具仍可执行。

统一和工作区会话均使用 `workspace-access`、`workspace-unlock` 和 `workspace-unlock-result`。系统密码验证成功后，主机为本次锁屏及当前电脑用户记住已验证的浏览器登录。该登录的其他页面和重连会收到可用的工作区状态。主机只在内存中保存验证结果。实际验证密码时才写入审计记录。浏览器可用 `terminal-rename{id, name}` 为可列出的终端改名，或用 `terminal-seen{id}` 清除自己连接的终端的提醒。

## 终端分组

主机保存终端的手动顺序。移动终端时，可在分组操作中指定可选的 `before`，表示插到哪个终端之前。浏览器和本机窗口读取同一份顺序。详见[终端协议](../protocol.md#terminal)。

## 通知

主机 `status` 中的每个 `TerminalStatus` 在终端需要有人处理时带上 `attention`：`waiting` 表示在等待回答（或在运行中有待回答的问题），`done` 和 `failed` 表示有还没人看过的结果。电脑本机 Deskway Shell 中获得焦点的窗格（pane 的 `focus`，直到 `blur`）不报告 `attention`。这一组变化时，主机会重新发送状态。页面在每次建立连接和切到前台或后台时发送 `visible {on}`。终端开始需要处理时（`waiting` 需持续 5 秒），服务器通知电脑所有者的每个浏览器一次：该浏览器有页面在前台时不通知；订阅了 Web Push 的浏览器收到推送；其余浏览器的已打开页面收到 `notify {device, terminal, number, state, count}` 并自行显示。推送内容与 `notify` 相同，按 RFC 8291 为该浏览器加密，并用服务器的 VAPID 密钥（RFC 8292）签名。`GET /api/push` 返回该密钥和当前订阅，`PUT /api/push` 订阅，`DELETE /api/push` 取消。服务器只接受 Google、Apple、Mozilla 和 Microsoft 推送服务的 HTTPS 地址，推送服务回复 404 或 410 时删除该订阅。

账号通知默认关闭。登录后用 `GET /api/notifications` 读取设置，向 `POST /api/notifications` 发送同源 JSON 请求。`action` 为 `enable` 或 `disable` 时控制整个账号，为 `mute` 或 `unmute` 时控制指定的 `event`（`waiting`、`done`、`failed`）。两种渠道共用这些设置，同一终端的同类事件每 30 秒最多提醒一次。

用 `webhook` 设置公网 HTTPS 地址 `url`（端口 443）和 `format`（`json` 或 `text`）。用 `format` 更改格式，`test-webhook` 测试送达，`clear` 移除。浏览器在前台时仍发送 Webhook。服务器用 POST 发送 JSON，不跟随重定向，失败不重试。`json` 格式包含 `event`、`terminal`（编号）和 `text`。例如，3 号终端执行完成时，`text` 格式发送 `{"msg_type":"text","content":{"text":"Deskway · #3 · done"}}`。

## 更新与撤销

服务器按电脑保存密钥更新队列。电脑检查重置或移除状态，执行撤销，再处理队列。密钥更新使用 AES-GCM 封装新电脑密钥，并生成随机的 96 位随机数。封装密钥由 HKDF-SHA256 从旧电脑密钥派生，`info` 依次包含 `rekey`、账号标识、电脑标识和源版本，各字段带长度前缀。附加认证数据在这些字段之后加入更新标识和目标版本。版本号采用十进制文本。每条更新写入成功后才确认。 [英文协议文档](../protocol.md)
