# Deskway 与其他工具对比

[English](../comparison.md) · 简体中文 · [繁體中文](../zh-Hant/comparison.md) · [日本語](../ja/comparison.md) · [Deutsch](../de/comparison.md) · [Español](../es/comparison.md) · [Português (Brasil)](../pt-BR/comparison.md)

本页对比 Deskway、RustDesk 和 Chrome 远程桌面，依据各项目截至 2026 年 11 月的公开文档和代码仓库。Deskway 的功能见[概览](overview.md)。其他两款工具的出处列在表格下方。如有过时或有误之处，请提交 issue 并附上出处链接。

| | Deskway | RustDesk | Chrome 远程桌面 |
|---|---|---|---|
| 通过 MCP 进行 AI 远程操控 | 内置 | 有社区项目，上游也有尚未合并的内置 MCP 提案 [1](#source-1) [2](#source-2) | 无 [6](#source-6) |
| AI 权限管理 | 先批准各 AI 客户端，再按设备授权，分三个级别 | 上游提案尚未合并。社区项目最多提供令牌登录或逐项工具确认 [2](#source-2) [3](#source-3) | 无 [6](#source-6) |
| 人与 AI 使用同一台电脑 | 各自使用独立会话，可同时连接 | 尚未合并的提案允许人工旁观并接管 [2](#source-2) | 无 [6](#source-6) |
| AI 操作记录 | 每次工具调用均记录在受控电脑上 | 无。Server Pro 的审计日志涵盖连接 [4](#source-4) | 无 [6](#source-6) |
| 信令与中继 | 由你自己的服务器提供。设备直连，或经内置 TURN 中继转发 | 默认使用公共服务器，也可自建 ID 服务器和中继服务器 [5](#source-5) | Google 的服务 [7](#source-7) |
| 网页端 | 由你自己的服务器提供 | 达到规模门槛的 Server Pro 方案支持自建网页端 [4](#source-4) | 由 Google 在 remotedesktop.google.com 提供 [6](#source-6) |
| 账号 | 由你自己的服务器管理 | 使用设备 ID 和密码。Server Pro 支持用户账号、OIDC 单点登录和 LDAP [4](#source-4) | Google 账号 [7](#source-7) |
| 控制端 | 桌面和移动设备上的浏览器 | 桌面、移动及网页客户端 [5](#source-5) | 电脑浏览器及移动应用 [6](#source-6) |
| 受控端 | Windows、macOS、Linux（终端、文件及 AI 工具，可选装虚拟桌面）；通过电脑接入的 Android、iPhone、iPad 及其模拟器；安装 Deskway 应用的 Android | Windows、macOS、Linux、Android [5](#source-5) | Windows、macOS、Linux [6](#source-6) |

Chrome 远程桌面的 AI 项标为「无」，表示其文档未列出相应功能。

<a name="sources"></a>

## 出处

1. <a name="source-1"></a>RustDesk 的社区 MCP 项目，例如 [YaoxinCS/RustdeskMCP](https://github.com/YaoxinCS/RustdeskMCP)、[sandraschi/rustdesk-mcp](https://github.com/sandraschi/rustdesk-mcp) 和 [Cocos666a/rustdesk-mcp](https://github.com/Cocos666a/rustdesk-mcp)。
2. <a name="source-2"></a>RustDesk 的拉取请求 [#16470](https://github.com/rustdesk/rustdesk/pull/16470)（仍开放），提议内置 MCP 服务器，让 AI 助手控制远程会话，源自讨论 [#16246](https://github.com/rustdesk/rustdesk/discussions/16246)。
3. <a name="source-3"></a>[1](#source-1) 中各社区项目的 README。
4. <a name="source-4"></a>[RustDesk 定价及 Server Pro 常见问题](https://rustdesk.com/pricing/)。
5. <a name="source-5"></a>RustDesk 的[客户端文档](https://rustdesk.com/docs/en/client/)和[自行部署文档](https://rustdesk.com/docs/en/self-host/)。
6. <a name="source-6"></a>Chrome 远程桌面帮助中的[使用 Chrome 远程桌面访问另一台计算机](https://support.google.com/chrome/answer/1649523)。
7. <a name="source-7"></a>Chrome 企业版帮助中的[面向管理员的 Chrome 远程桌面](https://support.google.com/chrome/a/answer/2799701)。
