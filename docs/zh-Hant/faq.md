# 常見問題

[English](../faq.md) · [简体中文](../zh-Hans/faq.md) · 繁體中文

關於 Deskway 的常見問題與簡要回答。

<a name="is-deskway-free"></a>

## Deskway 要付費嗎？

Deskway 以 AGPL-3.0 開源，可免費使用。

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Claude Code 或 Codex 能操作它所在裝置以外的其他裝置嗎？

可以。透過 MCP 接入 Deskway 後，它可以使用你帳號下每台已允許 AI 控制的裝置。[AI 用戶端](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## 支援哪些 AI 用戶端？

支援 Claude Code、Codex、ChatGPT 及其他支援 MCP 的 AI 用戶端。裝置上的 AI 用戶端透過 `deskway` 程式接入；伺服器開啟遠端 MCP 後，手機和雲端 AI 應用程式透過 HTTPS 接入。

<a name="what-can-the-ai-do-on-a-computer"></a>

## AI 能在裝置上做什麼？

在 Windows 和 macOS 上，AI 可以查看螢幕、操作滑鼠和鍵盤、執行指令、讀寫檔案，以及開啟或退出應用。Linux 主機支援指令、檔案和連接埠通道。

<a name="how-is-the-ai-kept-under-control"></a>

## 怎麼管住 AI？

AI 控制預設關閉，需逐台裝置開啟。每個 AI 用戶端都要在已登入的瀏覽器中核准。多個獲准的 AI 用戶端可同時使用同一台裝置。可從主機面板中斷個別 AI 工作階段，也可停止所有 AI 控制。每台裝置都會記錄 AI 呼叫的工具及結果。

<a name="do-i-need-a-domain-or-a-public-server"></a>

## 需要網域或公開網路伺服器嗎？

區域網路內可在 Windows 或 macOS 的 Deskway Host 選取在此裝置上執行本機服務。如需開放外網連線，請參閱[自行架設](self-hosting.md#quick-install)。

異地裝置若已加入同一個虛擬區域網路，也能[透過虛擬網路使用本機模式](self-hosting.md#virtual-lan)，無須另租伺服器。

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## 裝置前沒有人時能連線嗎？

已註冊的裝置在線上並允許遠端存取時，可以無人值守連線。Windows 使用者的面板保持連線時，即使鎖定也能存取桌面。macOS 啟用登入時啟動後，可在登入後的鎖定畫面連線。Linux 的 systemd 服務提供終端機與檔案存取。

<a name="do-i-need-to-install-an-app-to-connect"></a>

## 連線時需要安裝用戶端嗎？

不需要。用手機、平板或桌面裝置的瀏覽器開啟伺服器位址即可，也可以安裝為應用程式（PWA）。只有要遠端控制的裝置需要安裝 Deskway Host。

<a name="where-does-the-data-go"></a>

## 資料會經過哪裡？

畫面、桌面聲音及輸入皆採端對端加密。瀏覽器會優先與遠端裝置直接連線。部署在公開網路時，若無法直連，可透過自架中繼轉送加密資料。本機模式必須能直接連線，使用虛擬區域網路時也一樣。AI 控制期間，截圖與指令輸出會傳送給目前使用的 AI 服務。

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Deskway 和 RustDesk 有什麼不同？

Deskway 和 RustDesk 均可自行架設，Chrome 遠端桌面使用 Google 的服務。Deskway 原生提供 MCP，具備 AI 權限機制和操作紀錄。RustDesk 的被控端涵蓋更廣，包括 Linux 桌面和 Android。[完整比較](comparison.md)

## 關閉分頁後，終端機裡的程式會停止嗎？

關閉窗格或瀏覽器分頁後，程式會繼續在裝置上執行。從側邊欄重新開啟原來的終端機即可繼續。若要停止程式，請選擇「結束終端機」並確認。詳見[瀏覽器中的終端機](overview.md#terminal)。

## 為什麼鎖定畫面後存取檔案還要輸入密碼？

預設情況下，裝置鎖定後，終端機和檔案會要求輸入這台裝置目前使用者的系統密碼。可在主機面板中調整「鎖定畫面時存取」。詳見[建立工作階段](security.md#session-admission)。
