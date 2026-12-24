# Deskway 與其他工具比較

[English](../comparison.md) · [简体中文](../zh-Hans/comparison.md) · 繁體中文 · [日本語](../ja/comparison.md) · [Deutsch](../de/comparison.md) · [Español](../es/comparison.md) · [Português (Brasil)](../pt-BR/comparison.md)

本頁比較 Deskway、RustDesk 和 Chrome 遠端桌面，依據各專案截至 2026 年 11 月的公開文件和程式碼儲存庫。Deskway 的功能見[概覽](overview.md)。其他兩款工具的出處列在表格下方。如有過時或有誤之處，請提交 issue 並附上出處連結。

| | Deskway | RustDesk | Chrome 遠端桌面 |
|---|---|---|---|
| 透過 MCP 進行 AI 遠端操作 | 內建 | 有社群專案，上游也有尚未合併的內建 MCP 提案 [1](#source-1) [2](#source-2) | 無 [6](#source-6) |
| AI 權限管理 | 先核准各 AI 用戶端，再依裝置授權，分三個等級 | 上游提案尚未合併。社群專案最多提供權杖登入或逐項工具確認 [2](#source-2) [3](#source-3) | 無 [6](#source-6) |
| 人與 AI 使用同一台電腦 | 各自使用獨立工作階段，可同時連線 | 尚未合併的提案允許讓使用者觀看並接手控制 [2](#source-2) | 無 [6](#source-6) |
| AI 操作紀錄 | 每次工具呼叫均記錄在遠端電腦上 | 無。Server Pro 的稽核紀錄涵蓋連線 [4](#source-4) | 無 [6](#source-6) |
| 訊號與中繼 | 由你自己的伺服器提供。裝置直連，或經內建 TURN 中繼轉發 | 預設使用公用伺服器，也可自行架設 ID 伺服器和中繼伺服器 [5](#source-5) | Google 的服務 [7](#source-7) |
| 網頁端 | 由你自己的伺服器提供 | 達到規模門檻的 Server Pro 方案支援自行架設網頁端 [4](#source-4) | 由 Google 在 remotedesktop.google.com 提供 [6](#source-6) |
| 帳號 | 由你自己的伺服器管理 | 使用裝置 ID 和密碼。Server Pro 支援使用者帳號、OIDC 單一登入和 LDAP [4](#source-4) | Google 帳號 [7](#source-7) |
| 控制端 | 桌面和行動裝置上的瀏覽器 | 桌面、行動及網頁用戶端 [5](#source-5) | 電腦瀏覽器及行動應用程式 [6](#source-6) |
| 被控端 | Windows、macOS、Linux（終端機、檔案及 AI 工具，可選裝虛擬桌面）；由電腦帶入的 Android、iPhone、iPad 及其模擬器；安裝 Deskway App 的 Android | Windows、macOS、Linux、Android [5](#source-5) | Windows、macOS、Linux [6](#source-6) |

Chrome 遠端桌面的 AI 項標為「無」，表示其文件未列出相應功能。

<a name="sources"></a>

## 出處

1. <a name="source-1"></a>RustDesk 的社群 MCP 專案，例如 [YaoxinCS/RustdeskMCP](https://github.com/YaoxinCS/RustdeskMCP)、[sandraschi/rustdesk-mcp](https://github.com/sandraschi/rustdesk-mcp) 和 [Cocos666a/rustdesk-mcp](https://github.com/Cocos666a/rustdesk-mcp)。
2. <a name="source-2"></a>RustDesk 的 Pull Request [#16470](https://github.com/rustdesk/rustdesk/pull/16470)（仍開放），提議內建 MCP 伺服器，讓 AI 助手控制遠端工作階段，源自討論 [#16246](https://github.com/rustdesk/rustdesk/discussions/16246)。
3. <a name="source-3"></a>[1](#source-1) 中各社群專案的 README。
4. <a name="source-4"></a>[RustDesk 定價及 Server Pro 常見問題](https://rustdesk.com/pricing/)。
5. <a name="source-5"></a>RustDesk 的[用戶端文件](https://rustdesk.com/docs/en/client/)和[自行架設文件](https://rustdesk.com/docs/en/self-host/)。
6. <a name="source-6"></a>Chrome 遠端桌面說明中的[使用 Chrome 遠端桌面存取另一台電腦](https://support.google.com/chrome/answer/1649523)。
7. <a name="source-7"></a>Chrome 企業版說明中的[面向管理員的 Chrome 遠端桌面](https://support.google.com/chrome/a/answer/2799701)。
