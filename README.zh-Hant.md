<p align="center"><img src="docs/images/logo.png" width="96" alt="Deskway 標誌"></p>

<h1 align="center">Deskway</h1>

<p align="center"><b>隨時隨地，使用你的每一台電腦</b></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-Hans.md">简体中文</a> · <b>繁體中文</b></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deskway/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deskway" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deskway 是可自行架設的開放原始碼遠端存取工具，內建 MCP。你和你的 AI 助理可以使用同一批電腦工作。

<p align="center"><img src="docs/images/interface-zh-hant-desktop.png" width="760" alt="Deskway 網頁版的電腦清單，其中一台正由 AI 控制"></p>

## 功能特色

- **AI 遠端操作**　透過 MCP 連接 AI 用戶端。你和 AI 可以透過各自的工作階段同時使用同一台電腦。
- **遠端辦公**　用手機、平板或電腦的瀏覽器開啟遠端桌面、終端機或檔案。
- **跨平台遠端控制**　Windows 和 macOS 支援完整的遠端桌面。Linux 支援終端機、檔案和 AI 操作。電腦在線上時，即使無人值守，已核准的裝置也能連線。
- **自行架設與權限控管**　你自己的伺服器提供帳號、網頁版與中繼。你可以核准裝置，逐台開啟 AI 控制權限，並查看各台電腦的 AI 操作紀錄。

## 快速開始

1. **架設服務。** 若要開放外網連線，請將網域指向採用 systemd 的 Debian 或 Ubuntu 伺服器的公開 IPv4 位址，開放所需連接埠，並在執行前將下列指令的網域換成自己的網域。[公開網路架設](docs/zh-Hant/self-hosting.md#quick-install)

   ```sh
   installer=$(curl -fsSL https://github.com/aerialSpire/deskway/releases/latest/download/install-server.sh) && printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net
   ```

   若只在區域網路內使用，可在 Windows 或 macOS 的 Deskway Host 選擇「執行本機服務」。[本機模式](docs/zh-Hant/self-hosting.md#local-mode)

2. **安裝 Deskway Host。** 從 [Releases](https://github.com/aerialSpire/deskway/releases) 下載，安裝到每台要使用的電腦。讓電腦登入後，在已登入並獲核准的瀏覽器中核准這台電腦。[Windows](docs/zh-Hant/install-host-windows.md) · [macOS](docs/zh-Hant/install-host-macos.md) · [Linux](docs/zh-Hant/install-host-linux.md)

   如果有人提供帳號並要求你安裝 Deskway，尤其是以退款、解除帳戶凍結為由，請勿安裝，小心詐騙。[如何通報](SECURITY.md#reporting-abuse)
3. **連線。** 用瀏覽器開啟伺服器位址並登入，或透過 MCP 連接 AI 用戶端。[瀏覽器存取](docs/zh-Hant/overview.md#remote-control) · [本機安裝 AI 用戶端](docs/zh-Hant/ai-clients.md#connect-an-ai-client-with-a-local-install) · [連接遠端 AI 應用程式](docs/zh-Hant/ai-clients.md#connect-a-remote-application)

## 文件

| 指南 | 內容 |
|---|---|
| [概覽](docs/zh-Hant/overview.md) | 系統組成、功能與支援的平台。 |
| [自行架設](docs/zh-Hant/self-hosting.md) | 公開網路與區域網路架設、Docker、中繼節點及升級。 |
| [Windows 主機端](docs/zh-Hant/install-host-windows.md) | 安裝系統服務並核准電腦。 |
| [macOS 主機端](docs/zh-Hant/install-host-macos.md) | 安裝應用程式並授予 macOS 權限。 |
| [Linux 主機端](docs/zh-Hant/install-host-linux.md) | 註冊無桌面的主機，並以 systemd 啟動。 |
| [AI 用戶端](docs/zh-Hant/ai-clients.md) | 連接本機 MCP 用戶端或遠端應用程式。 |
| [帳號](docs/zh-Hant/accounts.md) | 邀請成員、核准瀏覽器及復原帳號。 |
| [主機資源用量](docs/zh-Hant/host-resources.md) | Windows、macOS 和 Linux 的實測記憶體與 CPU 用量。 |
| [安全性](docs/zh-Hant/security.md) | 裝置金鑰、工作階段加密及信任邊界。 |
| [產品比較](docs/zh-Hant/comparison.md) | Deskway、RustDesk 和 Chrome 遠端桌面的功能比較。 |

[文件索引](docs/zh-Hant/README.md)

## 產品比較

Deskway 內建 MCP，網頁版由你自己的伺服器提供。RustDesk 支援自行架設訊號與中繼服務，Chrome 遠端桌面則使用 Google 的服務。[完整比較](docs/zh-Hant/comparison.md)

## 參與貢獻與安全

參與專案請閱讀[貢獻指南](CONTRIBUTING.md)。建置、測試和發布流程見[開發指南](docs/development.md)。請依[安全政策](SECURITY.md)私下回報漏洞。

## 授權條款

Deskway 採用 [GNU Affero 通用公共授權條款 v3.0](LICENSE)（AGPL-3.0）。如果你透過網路提供修改版給其他人使用，就必須向這些使用者提供其原始碼。

各發行管道的授權聲明與對應原始碼請見[發行原始碼與授權條款](docs/release-licenses.md)。
