# 在 Linux 上安裝 Deskway Host

[English](../install-host-linux.md) · [简体中文](../zh-Hans/install-host-linux.md) · 繁體中文 · [日本語](../ja/install-host-linux.md) · [Deutsch](../de/install-host-linux.md) · [Español](../es/install-host-linux.md) · [Português (Brasil)](../pt-BR/install-host-linux.md)

Deskway Host 在 Linux 上作為無桌面服務執行。你可以用瀏覽器操作終端機和檔案，也可以讓已核准的 AI 用戶端執行指令、處理檔案和開啟隧道。電腦還可以執行一個選用的[虛擬桌面](#virtual-desktop-optional)。

<a name="what-you-need"></a>

## 事前準備

- 採用 systemd 的 Debian 12 或 Ubuntu 22.04 及更新版本，支援 x86-64（`amd64`）及 ARM64（`arm64`）。發行版的程式使用 glibc 2.35，並動態連結 OpenSSL 3.0（`libssl.so.3` 和 `libcrypto.so.3`）。請安裝發行版提供的 OpenSSL 執行階段程式庫和 CA 憑證。
- Deskway 伺服器位址、帳號和密碼，以及已登入該帳號的瀏覽器。架設方式請參閱[自行架設](self-hosting.md)。
- 安裝服務需要管理員權限。執行服務需要一個帶主目錄的專用一般使用者。已登入的瀏覽器或獲核准的 AI 用戶端擁有該使用者的操作權限。請使用非特權帳號，只有打算授予對應權限時才設定 sudo 權限。

<a name="1-download-and-verify"></a>

## 1. 下載並驗證

從 [Releases 頁面](https://github.com/aerialSpire/deskway/releases)選用含 Linux 主機安裝檔的發行標籤。在新的下載目錄中執行以下指令。

```sh
tag=RELEASE_TAG
arch=$(dpkg --print-architecture)
package="deskway-host-linux-$arch"
base="https://github.com/aerialSpire/deskway/releases/download/$tag"
curl -fLO "$base/$package.tar.gz" &&
  curl -fLO "$base/SHA256SUMS" &&
  awk -v file="$package.tar.gz" '$2 == file' SHA256SUMS | sha256sum --check &&
  tar -xzf "$package.tar.gz" &&
  cd "$package"
```

驗證須為封存檔輸出 `OK` 才會解壓縮。

<a name="2-install-and-enroll"></a>

## 2. 安裝並註冊

範例使用 Linux 使用者 `deskway-host`。將伺服器位址和 Deskway 登入帳號換成你自己的值，依照提示輸入密碼。

```sh
sudo useradd --create-home --shell /bin/bash deskway-host
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sudo -H -u deskway-host /usr/local/bin/deskway-host enroll \
  --server https://desk.example.net --user me --name "Build server"
```

連線[本機伺服器](self-hosting.md#local-mode)時，將完整的 `https://name.local:port#ca=<64 hex digits>` 位址傳給 `--server`。指紋來自本機伺服器的啟動記錄。註冊時會將驗證過的根憑證存到 Host 的狀態目錄，供它連線時使用。要在這台電腦的瀏覽器中開啟伺服器，請按[憑證指南](self-hosting.md#local-mode)操作。

註冊程式儲存電腦的登入資訊後退出。註冊程式和主機服務使用同一個狀態目錄，即主機使用者的 `$XDG_STATE_HOME/deskway` 或 `~/.local/state/deskway`。範例使用預設的主目錄路徑。如果設定 `XDG_STATE_HOME`，註冊、服務以及本機指令都要使用同一個絕對路徑。

輸入密碼後，核對帳號與伺服器，輸入 `y` 以允許遠端連線。無人值守註冊時，可傳入 `--allow-remote` 以開啟遠端存取。沒有終端機且未傳入此參數時，遠端存取會保持關閉。日後可在主機電腦上執行 `sudo -H -u deskway-host /usr/local/bin/deskway-host remote-access on` 開啟。

<a name="3-start-the-host"></a>

## 3. 啟動服務

```sh
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway-host.service
sudo journalctl -u deskway-host.service -f
```

電腦登入後即可在網頁的電腦清單中看到。若需重新登入，請先停止服務，再以服務帳號在原有狀態目錄執行註冊指令，接著重新啟動服務。

要讓已核准的 [AI 用戶端](ai-clients.md)使用這台電腦，在瀏覽器「我的裝置」的「權限」中為它開啟「允許 AI 控制」。

<a name="terminal-and-files"></a>

## 終端機與檔案

Linux 電腦線上時，在詳細資訊頁面的桌面提示下方選取「終端機」或「檔案」。檔案檢視可直接開啟主機使用者的家目錄，無須啟動 Shell。用清單上方的路徑前往上級目錄或根目錄，捲動可查看更多專案，選擇「重新整理」可查看變更。用資料夾選單建立資料夾，用各專案的選單重新命名或刪除。開啟指向資料夾的符號連結時，頁面顯示解析後的路徑，操作作用於該資料夾中的專案。刪除符號連結只會移除連結本身。檔案瀏覽畫面按主機使用者權限操作，可顯示隱藏項目。主機會把每次操作的裝置、路徑及結果寫入標準輸出，由 systemd 寫入記錄。

在檔案工具列選擇「上傳」，或把檔案拖入目前資料夾。下載一般檔案時，在該專案的選單中選擇「下載」。傳輸逐個進行。終端機和檔案瀏覽畫面底部的欄都可開啟傳輸清單，顯示等待、中斷、傳輸中、完成及失敗的任務。只要仍在原頁面，工作階段重新連線後傳輸會自動繼續。清單會標記通過 SHA-256 驗證的檔案。只要來源仍可用，失敗或取消的傳輸可以選擇「重試」。

Deskway 不限制上傳大小。若同名專案是一般檔案，比較兩份檔案的大小和日期後可選「跳過」或「取代」，也可將選擇用於本批次其餘的同名檔案。替換時，原檔案會保留到上傳完成並通過驗證。如果原檔案發生變化，檔案瀏覽畫面會再次詢問。要重新處理，可在傳輸項目中選擇「選擇」。資料夾和符號連結不能替換。

如果瀏覽器的儲存對話框允許寫入檔案，下載內容會直接寫入所選檔案，Deskway 不設大小限制。在瀏覽器開始關閉檔案之前均可取消。若取消下載，儲存對話框新建的檔案可能會保持為空。如果網頁由 Deskway 的檔案串流 Service Worker 控制，也可以直接透過瀏覽器的下載管理員下載，Deskway 同樣不設大小限制。兩種方式都無法使用時，每個下載最多占用 64 MiB 記憶體。驗證後，在傳輸項目上選擇「儲存」，將檔案交給瀏覽器。關閉該項目或離開工作階段即可釋放記憶體。

搜尋時，「檔案」會將檔名和搜尋字詞都轉成小寫，再找出檔名中包含該字詞的項目。

主機會在目標路徑旁暫存上傳，保留檔名格式 `.deskway-upload-<32 lowercase hex digits>.partial`。檔案瀏覽畫面會列出仍在使用的暫存檔，並阻止重新命名或刪除。取消上傳或所屬工作階段已無法繼續時，主機會移除暫存檔。主機意外停止後遺留的暫存檔滿 1 小時才會清除，檢查時機為啟動時掃描主機使用者的主目錄，以及列出任意資料夾時。每次傳輸在記錄中記錄一次裝置、方向、路徑、大小、結果以及是否替換原檔案。

在電腦詳細資訊頁面選取「終端機」，可開啟現有的 Shell 或啟動一個。[側邊欄](overview.md#workspace)會列出這台電腦的終端機、常用位置和磁碟。Shell 選擇、起始資料夾及操作方式請見[終端機](overview.md#terminal)。搜尋和路徑建議請見[檔案](overview.md#files)。

「中斷連線」會讓終端機及其程式繼續執行。其他裝置或分頁正在使用電腦時，Deskway 會在接管前詢問。回到終端機時，如果較早的輸出已被丟棄，終端機會以瀏覽器語言顯示提示。重播會恢復括號貼上、替代畫面等私有模式。丟棄舊輸出後，顏色、非全螢幕程式的游標位置、捲動區域和字元集可能遺失。全螢幕程式收到終端機尺寸後會重繪，shell 則會重繪提示字元。

在終端機的斷開對話框中，選擇「關閉終端機並中斷連線」可結束 shell 和它的作業。關閉失敗時，Deskway 會在仍連線的終端機中顯示錯誤。也可輸入 `exit`。停止、更新或重新啟動主機都會結束終端機及其作業。主機會將終端機的開啟、離開、傳回及關閉寫入標準輸出，由 systemd 寫入記錄。

要從另一個瀏覽器連線，使用同一帳號的密碼登入。詳見[帳號](accounts.md)。

已核准的 AI 用戶端也可執行指令、處理檔案和開啟隧道。在已登入的瀏覽器中核准 AI 用戶端，並管理各台電腦的 AI 權限。

AI 指令使用 `$SHELL -lc`，未設定 `SHELL` 時用 `/bin/sh -lc`。Deskway 會將主機使用者的互動式 shell 新增的目錄追加到 PATH。Debian 等系統的登入設定若重設 PATH，這些目錄會被清除。

<a name="virtual-desktop-optional"></a>

## 虛擬桌面（選用）

主機可以執行一個獨立的圖形桌面，供需要螢幕的程式使用。它不會顯示或接手電腦原有的桌面。裝好所需套件後，電腦頁面會像其他桌面電腦一樣顯示螢幕，已核准的 AI 用戶端也能使用螢幕、視窗、應用程式和介面元素的工具。有裝置開啟螢幕，或 AI 用戶端開啟應用程式、送出輸入時，桌面才會啟動。沒有人連線時桌面會繼續執行，程式保持開啟。預覽和 AI 截圖不會啟動桌面。沒有人觀看時，不會擷取也不會編碼畫面。

主機本身不需要圖形套件。桌面需要顯示伺服器、視窗管理員和幾個程式。發行套件附有用 apt 安裝它們的指令碼，以管理員身分執行一次：

```sh
sudo sh install-linux-desktop.sh
```

指令碼會列出要安裝的套件，略過已有的。安裝內容包括 Xvfb、Openbox、終端機（LXTerminal）、檔案管理員（PCManFM）、文字編輯器（Mousepad）、Firefox ESR、包含中日韓文字的字型、有拼音輸入的 fcitx5，以及讓程式向 AI 工具描述控制項的 AT-SPI。在 Debian 上，Firefox ESR 來自 Debian。Ubuntu 只以 snap 提供 Firefox，無法在系統服務下執行，因此指令碼會加入 Mozilla 的套件庫（`/etc/apt/sources.list.d/deskway-mozilla.sources`）及其簽署金鑰。接著重新啟動服務，主機就會提供桌面：

```sh
sudo systemctl restart deskway-host.service
```

沒有安裝這些套件時，主機只提供終端機和檔案。

桌面畫面用 Cisco 的 OpenH264 程式庫編碼，Deskway 不包含這個程式庫。桌面第一次啟動時，主機從 `ciscobinary.openh264.org` 下載適合電腦處理器的 Cisco 版本（約 0.7 MB），與 Deskway 中記錄的總和檢查碼核對後，存到桌面的資料夾。之後每次啟動都會再次核對。如果無法下載（例如電腦不能上網），桌面不會啟動，主機會回報原因。下載遵循主機的 Proxy 設定（`HTTPS_PROXY`）。Cisco 的二進位檔只在虛擬桌面執行時使用。停止桌面就停止使用，刪除 `openh264` 資料夾即可移除。它的授權條款在原始碼的 `third_party/openh264/BINARY_LICENSE.txt`。

OpenH264 Video Codec provided by Cisco Systems, Inc.

桌面上的操作：

- 底部中央的 Dock 依序放著終端機、檔案管理員、瀏覽器和編輯器，後面是其他開著視窗的應用程式。按圖示可啟動應用程式、切換到視窗或將它最小化。有多個視窗時，按一下會列出這些視窗。按右鍵可開啟新視窗、最小化或關閉該應用程式的視窗。
- **Super+空白鍵**或 Dock 的第一個按鈕用來搜尋已開啟的視窗和已安裝的應用程式。輸入應用程式在任一語言中的部分名稱，再按 **Enter**。
- **Alt+Tab** 切換視窗。拖曳標題列可移動視窗，拖曳邊緣可調整大小。
- 安裝 fcitx5 後，用 **Ctrl+空白鍵** 在鍵盤配置和拼音之間切換。

螢幕預設為 1920×1080，可設為其他尺寸，最大 3840×2160，以 8 像素為單位。也可以跟隨控制桌面的瀏覽器視窗，在視窗大小穩定後調整。調整時已開啟的視窗會保留。

桌面與控制它的瀏覽器共用文字剪貼簿。傳送到桌面的檔案存放在主機使用者的下載資料夾（在環境變數或 `~/.config/user-dirs.dirs` 中設定了 `XDG_DOWNLOAD_DIR` 時以它為準）。桌面沒有聲音，也沒有鎖定畫面。

<a name="the-desktop-command"></a>

### desktop 指令

以主機使用者身分執行，並使用與服務相同的狀態目錄：

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host desktop status
```

| 指令 | 作用 |
|---|---|
| `desktop status` | 顯示桌面已停止、正在啟動或執行中，以及螢幕尺寸。 |
| `desktop start` | 立即啟動桌面，不等裝置或 AI 用戶端。 |
| `desktop stop` | 停止桌面並關閉其中的程式。有裝置開啟螢幕，或 AI 用戶端開啟應用程式、送出輸入時會再次啟動。 |
| `desktop restart` | 停止後重新啟動桌面。 |
| `desktop resolution 1600x900` | 設定螢幕尺寸，立即生效並用於之後的啟動。 |
| `desktop adaptive on` 或 `off` | 開啟或關閉跟隨瀏覽器視窗大小。 |
| `desktop diagnose` | 列出缺少的套件、中文輸入和編碼器下載的狀態，以及桌面記錄檔的結尾。服務停止時也能執行。 |

`start`、`stop` 和 `restart` 需要服務正在執行。服務停止時，`resolution` 和 `adaptive` 會儲存設定，啟動後生效。

如果顯示伺服器意外停止，主機會重新啟動桌面，等待時間從 1 秒逐步增加到 1 分鐘，原本開啟的程式會關閉。如果停止的是視窗管理員、Dock 或輸入法，只會重新啟動該程式，視窗保持開啟。停止或重新啟動主機服務會結束桌面及其中的程式。

顯示伺服器只監聽本機 socket，不監聽網路，而且只接受出示桌面金鑰的程式。主機每次啟動都會產生新金鑰，只有主機使用者能讀取。桌面的設定、金鑰和記錄檔存放在主機狀態目錄的 `desktop` 資料夾，例如 `~/.local/state/deskway/desktop`。桌面程式的輸出寫入其中的 `desktop.log`，Cisco 的程式庫在 `openh264` 資料夾。桌面上的程式和終端機、AI 指令一樣，以主機使用者的身分執行。

<a name="stop-ai-control-locally"></a>

## 在本機停止 AI 控制

以主機使用者的身分執行下列指令。該使用者必須能讀取狀態目錄，並能向執行中的主機傳送訊號。

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host stop-ai
```

此指令結束正在進行的 AI 工作階段，直到已登入的瀏覽器在「我的裝置」中重新開啟「允許 AI 控制」。服務未執行時也可以執行，此時使用電腦儲存的 AI 設定。指令會回報已經停止 AI 控制，或 AI 控制本來就未開啟。無法確認結果時傳回非零退出狀態。

能執行指令的 AI 用戶端和主機使用同一個系統使用者。要確保中斷行為異常的用戶端，請停止服務。這也會結束 AI 用戶端啟動的所有程式。指令為 `sudo systemctl stop deskway-host.service`。

<a name="updating"></a>

## 更新

按上面的步驟下載並驗證新安裝檔，然後從解壓縮後的目錄執行：

```sh
sudo systemctl stop deskway-host.service
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start deskway-host.service
```

服務會沿用原有電腦登入資訊及 AI 設定。停止服務會結束 AI 用戶端在這台電腦上啟動的指令和程式。

<a name="uninstalling"></a>

## 解除安裝

在「我的裝置」中開啟 Linux 電腦的頁面，從選單中選擇「從帳號中移除」，再停用並移除服務。

```sh
sudo systemctl disable --now deskway-host.service
sudo rm /etc/systemd/system/deskway-host.service /usr/local/bin/deskway-host
sudo systemctl daemon-reload
```

若要一併清除本機的登入資訊和設定，請刪除主機使用者的 Deskway 狀態目錄。
