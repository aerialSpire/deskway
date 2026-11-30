# Deskway 概覽

[English](overview.md) · [简体中文](overview.zh-Hans.md) · 繁體中文

Deskway 是可自行架設的遠端存取工具，內建 MCP。你和 AI 助理可以用同一批電腦工作。伺服器可以架設在有公開位址的 Linux 主機上，也可以在自己的區域網路內以本機模式執行。在每台要存取的電腦上安裝 Deskway Host。

<a name="parts"></a>

## 系統組成

| 元件 | 執行位置 | 用途 |
|---|---|---|
| 伺服器（`deskway-server`） | 你管理的 Linux 伺服器或區域網路內的電腦 | 一個 Go 二進位程式，負責帳號、裝置核准、訊號、TURN 中繼和網頁端 |
| 網頁端 | 受支援的瀏覽器 | 登入、管理裝置和控制電腦。可安裝為網頁應用程式（PWA） |
| Deskway Host | Windows、macOS 和 Linux 電腦 | Windows 和 macOS 支援桌面存取，三個平台均支援終端機、檔案及 AI 工具 |
| `deskway` | 執行 AI 用戶端的電腦 | 讓 Claude Code 等 MCP 用戶端連到你的電腦，支援 Windows、macOS 和 Linux |

網路條件允許時，瀏覽器透過 WebRTC 直接與電腦傳輸畫面和輸入。否則，經由你架設的 TURN 中繼轉發加密流量。伺服器內建中繼，公開網路模式下還可設定[其他中繼節點](self-hosting.zh-Hant.md#relay-nodes)。連線或重新連線時，瀏覽器在驗證電腦回應的同時保留電腦回報的連線路徑，採用回應後即可嘗試這些路徑。

<a name="features"></a>

## 功能

<a name="remote-control"></a>

### 遠端控制

- 用手機、平板或電腦上的受支援瀏覽器開啟 Windows 或 macOS 的遠端畫面。手機和平板提供指標模式、觸控板、螢幕鍵盤以及本機輸入法。支援安裝的瀏覽器可以把網頁應用程式裝到桌面或主螢幕。網頁應用程式的圖示是藍底白色 D，Deskway Host 的圖示是白底三色 D。
- 在工作階段工具列選擇「直連」或「中繼」，即可開啟「連線詳情」。「連線路徑」一行會顯示同一個網路直連、網際網路直連或中繼，其他行顯示可用的中繼位址及瀏覽器使用的中繼協定。
- 「我的電腦」顯示已安裝的 Host 版本、CPU、記憶體、系統磁碟占用和到伺服器的延遲。開啟電腦詳細資訊可查看 CPU 型號及各磁碟容量。
- 電腦有多個螢幕時，瀏覽器會顯示各螢幕的預覽，你可以隨時切換。
- 畫質可選「更清晰」或「更流暢」。前者讓文字更清楚，後者最高 24 fps。
- Windows 支援操作鎖定畫面、登入畫面和使用者帳號控制（UAC）提示。
- 只要 macOS 提供可擷取的顯示畫面，沒接螢幕的 Mac 也能遠端控制。
- 共享剪貼簿可在兩端傳遞文字和 HTML。在遠端電腦上複製的圖片和檔案會在「剪貼簿」中等你取回。你發出的檔案會存入遠端使用者的 `Downloads/Deskway` 資料夾，並放到遠端電腦的剪貼簿中。

  ![剪貼簿面板顯示待取回的檔案及傳送檔案的按鈕](images/clipboard-zh-hant.png)

- 主機線上且系統和設定允許時，已核准的裝置即使無人值守也能連線。Deskway Host 常駐 Windows 通知區域或 macOS 選單列。
- 在 Windows 和 macOS 上，瀏覽器和主機面板可以使用同一組 Deskway 終端機。離開後 shell 會繼續執行，也可以從瀏覽器或電腦本機接管。Linux 的「終端」開啟主機上的登入 shell。所有支援的平台都能用「檔案」管理遠端檔案。
- 同一時間只有一台裝置可透過瀏覽器遠端控制電腦。你的另一台裝置可以接管，原裝置隨後也可以接回來。

<a name="accounts-and-devices"></a>

### 帳號與裝置

- 一台伺服器可以多人共用。管理員在「成員管理」中建立帳號，每個人只能看到和控制自己的電腦。
- 在新瀏覽器中用密碼登入，或新增電腦、AI 用戶端時，先核對確認碼，再用已核准的裝置核准請求。
- 每台電腦維護自己的受信任裝置清單。新核准的電腦會信任帳號中已核准的裝置。若電腦尚未信任某台裝置，可掃描電腦顯示的 QR 碼，或在電腦上確認控制請求。手機遺失後，可在「我的裝置」中移除。
- 帳號由你自己的服務管理，不需要第三方帳號。設定和復原帳號使用一次性連結。詳見[帳號](accounts.zh-Hant.md)。

<a name="ai-control"></a>

### AI 控制

- 本機 AI 用戶端透過 `deskway mcp` 連線，不需要帳號密碼。在瀏覽器中核對六位確認碼後核准。伺服器[開啟遠端 MCP](self-hosting.zh-Hant.md#remote-mcp)後，遠端應用可以使用伺服器的 HTTPS 端點。
- 每台電腦預設關閉 AI 控制。AI 用戶端正在控制桌面主機時，主機會顯示提示。你和 AI 用戶端可以透過各自的工作階段使用同一個桌面。如果 AI 遇到需要你確認的對話框，可以開啟桌面處理，再讓 AI 繼續。你可以在瀏覽器或電腦本機單獨結束 AI 工作階段，自己的連線可以繼續。主機會記錄每次 AI 工具呼叫及其結果。
- 工具涵蓋螢幕、滑鼠和鍵盤、指令和程式、檔案、剪貼簿、視窗和應用、輔助使用樹及連接埠隧道。詳見 [AI 用戶端](ai-clients.zh-Hant.md)。

<a name="operation"></a>

### 執行方式

- 伺服器是一個二進位程式，使用一個主要狀態檔案。公開網路模式可從 Let's Encrypt 獲取 HTTPS 憑證，並依帳號限制 TURN 頻寬。本機模式使用直連和自己的憑證授權單位。
- 介面有英文、簡體中文和繁體中文，預設跟隨裝置語言。

<a name="security"></a>

## 安全

- 每個瀏覽器、電腦和 AI 用戶端各有自己的裝置金鑰。裝置驗證開啟時，主機會驗證受信任裝置簽章的連線提議，或驗證經認證的工作階段發出的恢復連線權杖。瀏覽器會驗證主機的簽章回應。雙方驗證彼此的金鑰後，簽章將兩端繫結到對應的 WebRTC DTLS 指紋，訊號伺服器無法擷取工作階段或自行新增受信任裝置。
- WebRTC 對畫面和輸入進行端對端加密，中繼無法讀取。
- 網頁端程式碼由伺服器提供。控制伺服器的人可以變更瀏覽器執行的程式碼。請在你信任的電腦上執行伺服器。

完整的信任模型見[安全](security.zh-Hant.md)。

<a name="supported-platforms"></a>

## 支援的平台

| 元件 | 平台 |
|---|---|
| 伺服器 | 採用 systemd 的 Linux（x86-64 或 ARM64）。支援 Go 1.26+ 的平台均可建置 |
| 網頁端 | 桌面和行動裝置上的新版 Chrome、Edge 和 Safari。其他支援 WebRTC 和 H.264 的瀏覽器也可能可用，自動化測試使用 Chrome |
| Deskway Host | Windows 10 和 11（x64）、macOS 15 或更新版本（Apple 晶片和 Intel）、Debian 12 或 Ubuntu 22.04 及更新版本（x86-64 和 ARM64，AI 工作環境） |
| `deskway`（AI 用戶端） | Windows（x64、ARM64）、macOS（Apple 晶片、Intel）、Linux（x86-64、ARM64） |

Linux 支援終端機、檔案和 AI 工具。遠端查看和控制桌面需要 Windows 或 macOS 主機。Deskway 用於無人值守地存取自己已註冊的電腦。若要控制 Android 裝置，或臨時協助操作別人的電腦，請使用其他工具。公開網路架設需要 Linux 伺服器和網域。本機模式在你自己的網路內執行。

<a name="where-to-go-next"></a>

## 相關指南

- [自行架設](self-hosting.zh-Hant.md)介紹如何架設伺服器。
- 按系統安裝 Deskway Host：[Windows](install-host-windows.zh-Hant.md)、[macOS](install-host-macos.zh-Hant.md) 或 [Linux](install-host-linux.zh-Hant.md)。
- [AI 用戶端](ai-clients.zh-Hant.md)介紹如何連線 AI 用戶端。
- [帳號](accounts.zh-Hant.md)說明帳號和核准流程。
- [架構](architecture.md)、[協議](protocol.md)和[工作階段生命週期](session-lifecycle.md)說明 Deskway 的實現。
