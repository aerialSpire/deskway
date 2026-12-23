# 常見問題

[English](../faq.md) · [简体中文](../zh-Hans/faq.md) · 繁體中文 · [日本語](../ja/faq.md) · [Deutsch](../de/faq.md) · [Español](../es/faq.md) · [Português (Brasil)](../pt-BR/faq.md)

關於 Deskway 的常見問題與簡要回答。

<a name="is-deskway-free"></a>

## Deskway 要付費嗎？

Deskway 以 AGPL-3.0 開源，可免費使用。

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Claude Code 或 Codex 能操作它所在電腦以外的其他電腦嗎？

可以。透過 MCP 接入 Deskway 後，它可以使用你帳號下每台已允許 AI 控制的電腦，以及這些電腦帶入的[手機、平板和模擬器](devices.md)。[AI 用戶端](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## 支援哪些 AI 用戶端？

支援 Claude Code、Codex、ChatGPT 及其他支援 MCP 的 AI 用戶端。電腦上的 AI 用戶端透過 `deskway` 程式接入；伺服器開啟遠端 MCP 後，手機和雲端 AI 應用程式透過 HTTPS 接入。

<a name="what-can-the-ai-do-on-a-computer"></a>

## AI 能在電腦上做什麼？

AI 可以查看螢幕、操作滑鼠和鍵盤、執行指令、讀寫檔案，以及開啟或結束應用程式。在 Linux 上，安裝選用的[虛擬桌面](install-host-linux.md#virtual-desktop-optional)後才能使用螢幕和應用程式。實際允許哪些操作，取決於裝置的 AI 權限。[存取權限](devices.md#access)

<a name="how-is-the-ai-kept-under-control"></a>

## 怎麼管住 AI？

AI 控制預設關閉，需逐台裝置開啟並選擇權限等級。每個 AI 用戶端都要在已登入的瀏覽器中核准。一台電腦可同時接受八個 AI 裝置。在瀏覽器中可暫停或結束某個 AI 工作階段。在主機面板中可中斷個別 AI 工作階段，也可停止所有 AI 控制。每台電腦都會記錄 AI 呼叫的工具及結果。

<a name="do-i-need-a-domain-or-a-public-server"></a>

## 需要網域或公開網路伺服器嗎？

區域網路內可在 Windows 或 macOS 的 Deskway Host 選取「在這台電腦上執行本機服務」。如需開放外網連線，請參閱[自行架設](self-hosting.md#quick-install)。

如果裝置已加入同一個[虛擬區域網路](self-hosting.md#virtual-lan)，由受控電腦執行本機服務即可，不需要另外的伺服器。

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## 電腦前沒有人時能連線嗎？

已註冊的電腦在線上並允許遠端存取時，可以無人值守連線。Windows 使用者的面板保持連線時，即使鎖定也能存取桌面。macOS 啟用登入時啟動後，可在登入後的鎖定畫面連線。Linux 的 systemd 服務提供終端機與檔案存取，安裝[虛擬桌面](install-host-linux.md#virtual-desktop-optional)後也能存取它的桌面。

<a name="do-i-need-to-install-an-app-to-connect"></a>

## 連線時需要安裝用戶端嗎？

不需要。用手機、平板或電腦的瀏覽器開啟伺服器位址即可，也可以安裝為應用程式（PWA）。只有要遠端控制的電腦需要安裝 Deskway Host。

<a name="can-i-control-a-phone-an-emulator-or-a-simulator"></a>

## 能控制手機或模擬器嗎？

可以。把它接到執行 Deskway Host 的電腦，再到「我的裝置」啟用。Android 手機也可以安裝 Deskway App，這樣就不需要電腦。[裝置](devices.md)

<a name="where-does-the-data-go"></a>

## 資料會經過哪裡？

畫面、桌面聲音及輸入皆採端對端加密。網路允許時在瀏覽器和電腦之間直連，否則經自架中繼轉送，中繼僅轉送加密資料。本機模式沒有中繼，兩端必須能直連，使用虛擬區域網路時也一樣。AI 控制期間，截圖與指令輸出會傳送給目前使用的 AI 服務。

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Deskway 和 RustDesk 有什麼不同？

Deskway 和 RustDesk 均可自行架設，Chrome 遠端桌面使用 Google 的服務。Deskway 原生提供 MCP，具備 AI 權限機制和操作紀錄。RustDesk 還能顯示 Linux 電腦原有的桌面。Deskway 在 Linux 上執行的是獨立的虛擬桌面。[完整比較](comparison.md)

<a name="does-closing-a-tab-stop-a-command"></a>

## 關閉分頁會停止正在執行的指令嗎？

不會。關閉窗格或瀏覽器分頁後，終端機仍在電腦上執行，從側邊欄重新開啟即可繼續。若要停止程式，請選擇「結束終端機」並確認。詳見[瀏覽器中的終端機](overview.md#terminal)。

<a name="why-does-a-locked-computer-ask-for-a-password"></a>

## 電腦鎖定後為什麼要輸入密碼？

預設情況下，電腦鎖定時使用終端機和檔案需要輸入目前登入使用者的系統密碼。在 Windows 和 macOS 上，可在 Deskway Host 中開啟「鎖定畫面時存取」省去這一步。詳見[建立工作階段](security.md#session-admission)。
