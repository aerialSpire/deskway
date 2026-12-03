# 常見問題

[English](../faq.md) · [简体中文](../zh-Hans/faq.md) · 繁體中文

關於 Deskway 的常見問題與簡要回答。

<a name="is-deskway-free"></a>

## Deskway 要付費嗎？

不用。Deskway 以 AGPL-3.0 開源，可免費使用。如果使用公開網路伺服器，只需負擔伺服器本身的費用。

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Claude Code 或 Codex 能操作它所在電腦以外的其他電腦嗎？

可以。透過 MCP 接入 Deskway 後，它可以使用你帳號下每台已允許 AI 控制的電腦。[AI 用戶端](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## 支援哪些 AI 用戶端？

支援 Claude Code、Codex、ChatGPT 及其他支援 MCP 的 AI 用戶端。電腦上的 AI 用戶端透過 `deskway` 程式接入；伺服器開啟遠端 MCP 後，手機和雲端 AI 應用程式透過 HTTPS 接入。

<a name="what-can-the-ai-do-on-a-computer"></a>

## AI 能在電腦上做什麼？

在 Windows 和 macOS 上，AI 可以查看螢幕、操作滑鼠和鍵盤、執行指令、讀寫檔案，以及開啟或退出應用。在 Linux 上可以執行指令和讀寫檔案。

<a name="how-is-the-ai-kept-under-control"></a>

## 怎麼管住 AI？

AI 控制預設關閉，需逐台電腦開啟。每個 AI 用戶端都要在已登入的瀏覽器中核准。可隨時在瀏覽器或電腦上停止 AI 工作階段，每台電腦都會記錄 AI 呼叫的工具及結果。

<a name="do-i-need-a-domain-or-a-public-server"></a>

## 需要網域或公開網路伺服器嗎？

區域網路內不需要：在 Windows 或 macOS 的 Deskway Host 選擇「執行本機服務」即可。若要從任何地方連線，在網域指向的 Debian 或 Ubuntu 伺服器上用一行指令完成安裝。[自行架設](self-hosting.md#quick-install)

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## 電腦前沒有人時能連線嗎？

可以。Windows 上 Deskway Host 以系統服務執行，鎖定畫面和登入畫面也能連線。macOS 上登入時自動啟動，登入後的鎖定畫面可以連線。Linux 上以 systemd 服務執行。

<a name="do-i-need-to-install-an-app-to-connect"></a>

## 連線時需要安裝用戶端嗎？

不需要。用手機、平板或電腦的瀏覽器開啟伺服器位址即可，也可以安裝為應用程式（PWA）。只有要遠端控制的電腦需要安裝 Deskway Host。

<a name="where-does-the-data-go"></a>

## 資料會經過哪裡？

畫面與輸入端對端加密。網路允許時在瀏覽器和電腦之間直連，否則經自架中繼轉送，中繼僅轉送加密資料。AI 控制期間，截圖與指令輸出會傳送給目前使用的 AI 服務。

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Deskway 和 RustDesk 有什麼不同？

Deskway 和 RustDesk 均可自行架設，Chrome 遠端桌面使用 Google 的服務。Deskway 原生提供 MCP，具備 AI 權限機制和操作紀錄。RustDesk 的被控端涵蓋更廣，包括 Linux 桌面和 Android。[完整比較](comparison.md)
