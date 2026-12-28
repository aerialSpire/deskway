<p align="center"><img src="docs/images/logo.png" width="96" alt="Deyrion 標誌"></p>

<h1 align="center">Deyrion</h1>

<p align="center"><b>隨時隨地，方便地使用每一台裝置</b></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-Hans.md">简体中文</a> · <b>繁體中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deyrion/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deyrion" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deyrion 是開源、可自行架設的遠端控制工具，內建 MCP。支援的瀏覽器可開啟 Windows 與 macOS 桌面，也可存取 Windows、macOS 與 Linux 的終端機及檔案。接到電腦的手機、平板和模擬器也用同樣方式開啟。Claude Code、Codex 和 ChatGPT 等 AI 用戶端透過 MCP 連線。

Deskway 已更名為 Deyrion。`deskway` 指令、發行檔名和資料目錄保持不變。

<p align="center"><img src="docs/images/workspace-zh-hant.png" width="860" alt="左側是遠端桌面，右側上方是終端機，下方是專案檔案"></p>

## 使用情境

**跨平台開發測試**

> 在公司開發機上完成程式實作，到 Windows 和 Mac 上完成全面測試並截圖確認，最後發布到 Linux 測試伺服器。

<p align="center"><img src="docs/images/use-case-build-zh-hant.png" width="760" alt="跨平台開發測試"></p>

開發機提交並打包，Windows 與 Mac 完成測試並截圖，Linux 測試伺服器完成發布。

**跨電腦搬檔案**

> 把我這個月的調研檔案從所有電腦桌面收集到本機。

<p align="center"><img src="docs/images/use-case-files-zh-hant.png" width="760" alt="跨電腦搬檔案"></p>

逐台篩選桌面上的本月檔案，彙整到本機並驗證完整性。

**人機接力**

> 在 Windows 上裝好新版本，完成後截圖給我。

<p align="center"><img src="docs/images/use-case-handoff-zh-hant.png" width="760" alt="人機接力"></p>

AI 完成安裝後回傳截圖，隨後可在手機上開啟遠端桌面接手操作。

**遠端排障與維運**

> 每天早上檢查測試服務叢集的異常日誌和執行狀態，產出巡檢報告。

<p align="center"><img src="docs/images/use-case-operations-zh-hant.png" width="760" alt="遠端排障與維運"></p>

逐台檢查服務狀態、資源占用與錯誤日誌，彙整產出巡檢報告。定時執行由 AI 用戶端提供。

支援 Claude Code、Codex、ChatGPT 及其他支援 MCP 的 AI 用戶端。

## 功能特色

- **AI 遠端操作**　透過 MCP 連接 AI 用戶端，一台電腦最多可同時供八個 AI 裝置和你使用。
- **遠端辦公**　用手機、平板或電腦的瀏覽器開啟遠端桌面、終端機或檔案。
- **跨平台遠端控制**　Windows 和 macOS 支援完整的遠端桌面。Linux 支援終端機、檔案和 AI 操作，可選裝虛擬桌面。電腦在線上時，已登入的瀏覽器可在無人值守時連線。
- **手機和模擬器**　電腦可以帶入 Android 裝置、iPhone、iPad 和模擬器。Android 手機也可以安裝 Deyrion App。[裝置](docs/zh-Hant/devices.md)
- **自行架設與權限控管**　帳號、網頁版與中繼在自行架設的伺服器上執行。電腦和瀏覽器使用帳號密碼登入，AI 依裝置逐台授權，分三個權限等級，AI 操作留有紀錄。

## 快速開始

1. **架設服務。** 若要開放外網連線，請將網域指向採用 systemd 的 Debian 或 Ubuntu 伺服器的公開 IPv4 位址，開放所需連接埠，並將下列指令中的網域替換為實際網域後執行。[公開網路架設](docs/zh-Hant/self-hosting.md#quick-install)

   ```sh
   releases=https://github.com/aerialSpire/deyrion/releases &&
     page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
     tag=${page##*/} &&
     installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
     printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
   ```

   若只在區域網路內使用，可在 Windows 或 macOS 的 Deyrion Host 選擇「在這台電腦上執行本機服務」。[本機模式](docs/zh-Hant/self-hosting.md#local-mode)

   裝置已加入同一個虛擬區域網路時，由受控電腦執行本機服務即可。[虛擬區域網路](docs/zh-Hant/self-hosting.md#virtual-lan)

2. **安裝 Deyrion Host。** 從 [Releases](https://github.com/aerialSpire/deyrion/releases) 下載，安裝到每台要使用的電腦。在電腦上輸入帳號密碼登入。[Windows](docs/zh-Hant/install-host-windows.md) · [macOS](docs/zh-Hant/install-host-macos.md) · [Linux](docs/zh-Hant/install-host-linux.md)

   如有他人提供帳號並要求安裝 Deyrion，尤其以退款、解凍帳戶等為由，請勿安裝，謹防詐騙。[如何檢舉](SECURITY.md#reporting-abuse)
3. **連線。** 用瀏覽器開啟伺服器位址並登入，或透過 MCP 連接 AI 用戶端。[瀏覽器存取](docs/zh-Hant/overview.md#remote-control) · [本機安裝 AI 用戶端](docs/zh-Hant/ai-clients.md#connect-an-ai-client-with-a-local-install) · [連接遠端 AI 應用程式](docs/zh-Hant/ai-clients.md#connect-a-remote-application)

## 文件

| 指南 | 內容 |
|---|---|
| [概覽](docs/zh-Hant/overview.md) | 系統組成、功能與支援的平台。 |
| [自行架設](docs/zh-Hant/self-hosting.md) | 公開網路與區域網路架設、Docker、中繼節點及升級。 |
| [Windows 主機端](docs/zh-Hant/install-host-windows.md) | 安裝系統服務並在電腦上登入。 |
| [macOS 主機端](docs/zh-Hant/install-host-macos.md) | 安裝應用程式並授予 macOS 權限。 |
| [Linux 主機端](docs/zh-Hant/install-host-linux.md) | 註冊無桌面的主機，並以 systemd 啟動。 |
| [AI 用戶端](docs/zh-Hant/ai-clients.md) | 連接本機 MCP 用戶端或遠端應用程式。 |
| [終端機狀態規則](docs/zh-Hant/terminal-status-rules.md) | 瞭解終端機狀態辨識規則，設定 Web Push 和 Webhook 提醒。 |
| [帳號](docs/zh-Hant/accounts.md) | 邀請成員、管理登入及復原帳號。 |
| [裝置](docs/zh-Hant/devices.md) | 手機、平板和模擬器的啟用、存取權限和項目連結。 |
| [主機資源用量](docs/zh-Hant/host-resources.md) | Windows、macOS 和 Linux 的實測記憶體與 CPU 用量。 |
| [常見問題](docs/zh-Hant/faq.md) | 費用、AI 用戶端、權限機制與資料流向。 |
| [安全性](docs/zh-Hant/security.md) | 裝置金鑰、工作階段加密及信任邊界。 |
| [產品比較](docs/zh-Hant/comparison.md) | Deyrion、RustDesk 和 Chrome 遠端桌面的功能比較。 |

[文件索引](docs/zh-Hant/README.md)

## 產品比較

Deyrion 內建 MCP，網頁版由自行架設的伺服器提供。RustDesk 支援自行架設訊號與中繼服務，Chrome 遠端桌面則使用 Google 的服務。[完整比較](docs/zh-Hant/comparison.md)

## 參與貢獻與安全

參與專案請閱讀[貢獻指南](CONTRIBUTING.md)。建置、測試和發布流程見[開發指南](docs/development.md)。請依[安全政策](SECURITY.md)私下回報漏洞。

專案討論見 [GitHub Discussions](https://github.com/aerialSpire/deyrion/discussions)。

## 授權條款

Deyrion 採用 [GNU Affero 通用公共授權條款 v3.0](LICENSE)（AGPL-3.0）。透過網路提供修改版給其他人使用時，必須向這些使用者提供其原始碼。

各發行管道的授權聲明與對應原始碼請見[發行原始碼與授權條款](docs/release-licenses.md)。

瀏覽器和主機終端均隨附採用 SIL Open Font License 1.1 的 Maple Mono NL。[字型詳情](web/static/vendor/README.md#maple-mono)

### WebView2 Loader 附加授權

依據 GNU Affero 通用公共授權條款第 3 版第 7 條授予的附加授權，可將 Deyrion 與 Microsoft 官方 WebView2 SDK 中未經修改的 Microsoft WebView2 Loader 連結，並可在不將該載入器的原始碼納入對應原始碼的情況下散布所得的著作。AGPL 的原始碼要求仍適用於受該授權條款約束的其餘部分。該載入器仍受其自身授權條款約束。
