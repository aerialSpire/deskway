# 自行架設 Deskway 伺服器

[English](../self-hosting.md) · [简体中文](../zh-Hans/self-hosting.md) · 繁體中文

<a name="local-mode"></a>

## 本機模式

在家庭或辦公室網路內的一台電腦上執行伺服器。本機模式在同一個網路內直連，不需要網域、對外開放的伺服器、STUN 或 TURN。

在 Windows 或 macOS 上，開啟 Deskway Host，選擇「執行本機服務」。選擇「完成設定」，在瀏覽器裡設定管理員密碼。在 Deskway Host 中選擇「輸入本機服務密碼」讓這台電腦登入。選擇「開啟」可在預設瀏覽器中瀏覽本機服務。系統提示時，請接受憑證。啟動本機服務也會開啟自動啟動和防止睡眠。選擇「停止」或關閉設定中的開關，會開啟同一個確認對話框。預設不勾選刪除選項，所以下次啟動時仍可使用原帳號、電腦和本機位址。要清除帳號、電腦和登入記錄，並讓這台 Host 退出本機伺服器，請勾選「同時刪除本機服務的資料」，再選擇「停止並刪除」。再次啟動時需要重新設定。

套用變更之前，Host 會先移走資料目錄。移動失敗時，資料和設定會保持原樣。Host 會在啟動時重試清除殘留檔案。

在無桌面的電腦上，可以直接執行伺服器。

```sh
deskway-server -local -listen :18499 -guide-listen :18498 -local-name "Office computer"
```

`-listen` 指定 HTTPS 監聽位址。`-guide-listen` 為必填項，用於指定憑證設定頁面的純 HTTP 監聽位址。兩者使用不同連接埠。可將兩個監聽位址設為同一個非回送的區域網路私有位址，也可都省略連接埠前的位址以監聽所有區域網路介面。本機模式拒絕預設值 `-listen 127.0.0.1:8080`。`-local-name` 預設使用電腦的主機名，最多接受 40 個 UTF-8 字元。本機模式下請省略 `-domain`、`-tls-cert`、`-tls-key`、`-public-ip` 和 `-stun`。

本機伺服器有私有 IPv4 位址時，可以在已登入的網頁端使用「掃描開啟」，把憑證指南的純 HTTP 位址作為 QR 碼分享。

也可開啟規範化的 `.local` 主機名，例如電腦名為 `SEAN_ASUS` 時存取 `http://sean-asus.local:18498/`。規範化會把 ASCII 字母轉為小寫，並將連續的不支援字元替換為一個連字元。也可以用伺服器的區域網路 IP 加同一連接埠存取。mDNS 回應使用啟動時已加入介面的目前位址。要透過新介面發布位址，請重新啟動伺服器。

在執行本機伺服器的電腦上查看啟動記錄，核對指南中的 CA 指紋。安裝前，確認下載的根憑證也有相同的 SHA-256 指紋。DER 憑證可用 `openssl x509 -inform DER -in deskway-ca.crt -noout -fingerprint -sha256` 核對。依指南安裝憑證，再選擇「繼續」。透過區域網路 IP 開啟指南時，瀏覽器會以同一個 IP 和 HTTPS 連接埠開啟服務，無需 mDNS。瀏覽器透過本機服務的 CA 驗證 HTTPS 位址。區域網路 IP、`.local` 主機名稱和 HTTPS `localhost` 都使用相同的伺服器身分登入。備份伺服器時，把 `local-ca/` 和狀態檔案一起保留，裝置才能繼續信任該伺服器。

使用本機伺服器的主機名執行 `deskway-server admin-link -data FILE -url https://sean-asus.local:18499`，可產生管理員設定或重設連結。設定密碼後，開啟服務網址即可正常登入。

在本機服務面板選擇「完成設定」建立管理員，再選「輸入本機服務密碼」註冊這台電腦。「開啟」會進入網頁登入畫面。

要從 Deskway Host 面板加入，在「在這個網路中找到」中選擇本機伺服器。面板會將完整位址填入「伺服器位址」，只有一個結果時會自動選取。自行輸入時，請使用 `https://sean-asus.local:18499#ca=<64 hex digits>`，指紋從本機伺服器的啟動記錄取得。將位址貼到「伺服器位址」，或傳給 `deskway-host enroll --server`，再在電腦上輸入帳號密碼。若要登入 AI 用戶端，執行 `deskway login '<address>' --user me`，再到已登入的瀏覽器核對六位確認碼。

Host 和 CLI 會驗證並儲存固定的根憑證，用於各自的連線。在 Windows 或 macOS 上，若本機服務由這台 Host 執行，Host 還可以把該服務的根憑證新增到瀏覽器信任儲存區。開啟設定或帳號連結時，請按系統提示確認。Host 登出時會移除自己新增的根憑證。若要在瀏覽器中開啟另一台本機伺服器，請按該伺服器的憑證指南操作。

<a name="quick-install"></a>

## 快速安裝

在使用 systemd 的 Debian 或 Ubuntu 伺服器上，將網域的 DNS A 記錄指向伺服器的公開 IPv4 位址，並[開放防火牆連接埠](#open-the-firewall)。安裝 `curl` 和 `ca-certificates` 後，把指令中的網域換成你自己的網域，在伺服器上執行。

```sh
installer=$(curl -fsSL https://github.com/aerialSpire/deskway/releases/latest/download/install-server.sh) &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net
```

安裝程式透過 DNS 查詢網域的公開 IPv4 位址供 TURN 使用，驗證發布封存檔，並檢查安裝後的服務是否正在執行。如果仍需要設定，安裝程式會輸出一次性管理員連結。請在 1 小時內開啟連結，按[首次登入](#7-first-sign-in-and-adding-people)操作。可加上 `--version TAG` 指定發行標籤。如果要從原始碼建置或自訂安裝，請參考[手動安裝](#install-by-hand)。如需允許應用直接連線伺服器的 MCP 位址，參閱[遠端 MCP](#remote-mcp)。

以下是範例值，請替換成你的實際值。

| 範例 | 說明 |
|---|---|
| `desk.example.net` | 你的網域 |
| `203.0.113.10` | 伺服器的公開 IPv4 位址 |
| `me` | 第一個帳號（管理員）的登入帳號 |

<a name="1-what-you-need"></a>

## 1. 事前準備

- 使用 systemd 並具有公開 IPv4 位址的 Linux 伺服器。以下指令適用於 Debian 12 或 Ubuntu 22.04 及更新版本，支援 x86-64（`amd64`）及 ARM64（`arm64`）。少數幾人使用時，1 vCPU 和 512 MB 記憶體即可。TURN 中繼可用的頻寬比 CPU 更重要。
- 一個網域，其 DNS `A` 記錄指向該 IPv4 位址。
- TCP 443 連接埠須直達伺服器，以便伺服器自行獲取 Let's Encrypt 憑證。若負載平衡器或其他代理擋在前面，或已有網頁伺服器在占用連接埠 443，請參閱[使用反向 Proxy](#behind-a-reverse-proxy)。
- `sudo` 權限。

<a name="open-the-firewall"></a>

### 開放防火牆連接埠

在服務商的防火牆（安全群組）及伺服器自身的防火牆（如果開啟）中，允許以下傳入連接埠。

| 連接埠 | 用途 |
|---|---|
| TCP 443 | HTTPS、訊號、簽發憑證 |
| TCP 和 UDP 3478 | STUN 和 TURN |
| UDP 49160–49359 | TURN 中繼流量 |

使用 `ufw` 的範例：

```sh
sudo ufw allow 443/tcp
sudo ufw allow 3478
sudo ufw allow 49160:49359/udp
```

以管理員身分登入，開啟「中繼」，選擇「檢查」。檢查會逐一回報主中繼及各線上節點的監聽連接埠能否存取，以及需要開放哪些連接埠。只要至少一個監聽連接埠回應，還會回報目前瀏覽器是否成功透過中繼傳輸流量。若傳輸未成功，請開放中繼的 UDP 監聽連接埠和 UDP 中繼連接埠範圍。瀏覽器所在網路阻止 UDP 時，也會出現相同結果。

`getent -s dns ahostsv4 desk.example.net.` 應顯示伺服器的公開 IPv4 位址。

<a name="install-by-hand"></a>

## 手動安裝

<a name="2-download-the-server"></a>

### 2. 下載伺服器程式

下載對應架構的封存檔，驗證後再解壓縮。

```sh
sudo apt-get update && sudo apt-get install -y curl ca-certificates

tag=v0.1.0   # the release to run; see https://github.com/aerialSpire/deskway/releases
arch=$(dpkg --print-architecture)   # amd64 or arm64
base="https://github.com/aerialSpire/deskway/releases/download/$tag"
curl -fLO "$base/deskway-server-linux-$arch.tar.gz"
curl -fLO "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf "deskway-server-linux-$arch.tar.gz" &&
  cd "deskway-server-linux-$arch"
```

解壓縮前確認歸檔檔名旁顯示 `OK`。然後繼續第 4 步。

如需在容器中執行伺服器，參閱[在 Docker 中執行](#running-in-docker)。

<a name="3-or-build-the-server-from-source"></a>

### 3. 從原始碼建置伺服器

如果已下載發行版，繼續第 4 步。若要從原始碼建置，安裝 Git 和 [Go 1.26 或更新版本](https://go.dev/dl/)。

`go version` 應顯示 `go1.26` 或更新版本。然後建置伺服器，準備發行套件中的同一組檔案。

```sh
git clone https://github.com/aerialSpire/deskway.git deskway
cd deskway
git checkout v0.1.0   # the release you want to run; omit to build the latest main
go build -o bin/deskway-server ./cmd/deskway-server

mkdir -p ~/deskway-server
cp bin/deskway-server deploy/systemd/deskway.service LICENSE ~/deskway-server/
cd ~/deskway-server
```

網頁端已經嵌入二進位程式。你也可在另一台電腦上建置後複製二進位程式。Go 不需要額外工具即可交叉編譯，因此在 Windows 或 macOS 上也可以執行。

```sh
GOOS=linux GOARCH=amd64 go build -o bin/deskway-server ./cmd/deskway-server
```

<a name="4-install-the-server-and-prepare-its-state-directory"></a>

### 4. 安裝伺服器並準備狀態目錄

在含有 `deskway-server` 的資料夾中安裝二進位程式，並建立系統使用者和狀態目錄。

```sh
sudo install -m 755 deskway-server /usr/local/bin/deskway-server
sudo useradd --system --user-group --home-dir /var/lib/deskway --shell /usr/sbin/nologin deskway
sudo install -d -m 700 -o deskway -g deskway /var/lib/deskway
```

服務啟動後，按[第 7 步](#7-first-sign-in-and-adding-people)建立管理員帳號。

<a name="5-ai-client-programs-automatic-for-releases"></a>

### 5. AI 用戶端程式（發行版自動下載）

發行版伺服器會在啟動時於背景從對應的 GitHub Release 下載缺少的 Windows x64、macOS 和 Linux 版 `deskway` 程式。儲存到 `/var/lib/deskway/clients/.release/<file name>` 前會驗證每個程式的 SHA-256。啟動時，伺服器會替換雜湊值與發行版不符的快取檔。自動下載需要能透過 HTTPS 存取 GitHub 及其發布檔案主機，還需要對 clients 資料夾有寫入權限，或對父目錄有寫入權限以便建立該資料夾。設定 `-fetch-clients=false` 可關閉外部下載。伺服器仍可使用雜湊值與其發行版一致的快取程式。

原始碼建置、離線伺服器或自訂用戶端程式可直接將檔案放在 `/var/lib/deskway/clients`，即狀態檔案旁的 `clients` 資料夾。可用 `-clients` 指定其他位置。以下名稱須完全一致，手動放置的檔案優先使用。

| 檔名 | 平台 |
|---|---|
| `deskway-windows-x64.exe` | Windows x64 |
| `deskway-windows-arm64.exe` | Windows ARM（需自行建置，見下文） |
| `deskway-macos-arm64` | 配有 Apple 晶片的 macOS |
| `deskway-macos-x64` | 配有 Intel 處理器的 macOS |
| `deskway-linux-x64` | Linux x64 |
| `deskway-linux-arm64` | Linux ARM64 |

離線安裝發行版時，使用對應版本的發布檔案。自行建置時，在 Windows 上執行 `scripts\build-ai-clients.ps1 <folder>`，指令稿會建置 x64 版。如果已安裝 `aarch64-pc-windows-msvc` Rust 目標，也會建置 ARM64 版。`scripts/build-ai-clients.sh <folder>` 在 Mac 上建置兩個 macOS 版本，在 Linux 上則按本機架構建置。在 Debian 或 Ubuntu 上建置 Linux 版本，需要安裝 `libssl-dev` 和 `pkg-config`。將產生的檔案複製到 `/var/lib/deskway/clients`，並使用上表中的檔名。

伺服器每次請求時都會讀取此資料夾，不需要重新啟動。替換為更新版本後，已設定好的 AI 用戶端會在 1 小時內自行更新，參閱 [AI 用戶端](ai-clients.md)。

登入後（第 7 步），開啟「新增 AI 用戶端」→「本機安裝」，查看下載、驗證或儲存錯誤。展開「不用提示詞，手動接入」可查看可下載的程式。伺服器會記錄下載失敗，並在 1 分鐘後於背景重試。重新開啟頁面可查看最新狀態。

<a name="6-start-the-service"></a>

### 6. 啟動服務

第 2 步或第 3 步準備的資料夾中有經過安全加固的 systemd 單元範本 `deskway.service`。在該資料夾中填入網域和 IP 位址並安裝。

```sh
deskway_domain=desk.example.net
deskway_public_ip=203.0.113.10

sed -e "s/@DOMAIN@/$deskway_domain/g" -e "s/@IP@/$deskway_public_ip/g" deskway.service \
  | sudo tee /etc/systemd/system/deskway.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway
```

單元以 `deskway` 使用者身分在連接埠 443 執行伺服器。`-domain` 會自動取得 Let's Encrypt 憑證並快取至 `/var/lib/deskway/certs`。`-public-ip` 開啟內建 TURN 中繼。兩項同時開啟時，TCP 443 也支援透過 TLS 傳輸 TURN，供阻止常用 TURN 連接埠的網路連線。防火牆仍需開放相同的連接埠。

`sudo systemctl status deskway` 應顯示 `active (running)`。`sudo journalctl -u deskway -n 20 --no-pager` 的輸出應包含 `TURN relay on port 3478` 和 `listening on :443`。現在開啟 `https://desk.example.net` 應看到登入頁。首次存取可能要等幾秒簽發憑證。

<a name="7-first-sign-in-and-adding-people"></a>

## 7. 首次登入與新增成員

開啟安裝程式產生的一次性連結。手動安裝後，或需要新連結時，在 Deskway 服務執行期間，以執行服務的使用者身分執行下列指令。這樣服務才能存取指令產生的連結檔案和鎖檔案。

```sh
sudo -u deskway /usr/local/bin/deskway-server admin-link -data /var/lib/deskway/state.json -url https://desk.example.net
```

`-url` 填公開的 HTTPS 來源位址，若使用非預設連接埠也要填上。`-data` 使用與服務相同的路徑。連結只可用一次，1 小時後過期。若尚無管理員，頁面會要求設定登入帳號（例如 `me`）和密碼。已有管理員時，可用該連結重設密碼。兩種情況都會登入目前的瀏覽器。

要為其他人新增帳號，開啟姓名下方的選單，選擇「成員管理」，再選擇「建立使用者」。複製包含邀請連結和帳號的訊息，私下傳送給對方。成員可在 7 天內用連結設定密碼並登入。在新瀏覽器中使用帳號密碼登入。詳見[帳號](accounts.md)。

<a name="8-add-your-first-computer"></a>

## 8. 新增第一台電腦

在需要控制的電腦上安裝 Deskway Host，並用該電腦所屬的帳號登入 `https://desk.example.net`。

- Windows：[在 Windows 上安裝 Deskway Host](install-host-windows.md)
- macOS：[在 macOS 上安裝 Deskway Host](install-host-macos.md)
- Linux：[在 Linux 上安裝 Deskway Host](install-host-linux.md)

每個帳號最多可以新增 10 台電腦。

<a name="9-verify-from-another-network"></a>

## 9. 從其他網路驗證連線

在手機上關閉 Wi-Fi，透過行動網路開啟 `https://desk.example.net`。使用帳號密碼登入。開啟電腦，測試桌面、終端機或檔案。工作階段工具列顯示「直連」或「中繼」。工作階段可用且顯示「中繼」時，就能確認正在使用 TURN。如需單獨測試中繼是否可達，以管理員身分開啟「中繼」，選擇「檢查」。

<a name="relay-nodes"></a>

## 中繼節點

可以在靠近電腦的地區執行中繼節點，縮短需要 TURN 的工作階段路徑。帳號、訊號和網站都在主伺服器上。中繼節點轉發加密的工作階段流量，需要能存取的公開 IPv4 位址。只需為主伺服器設定網域和 HTTPS 憑證，TCP 443 後備路徑也由主伺服器提供。

在各節點開放以下傳入連接埠，並允許傳出 HTTPS 存取主伺服器。

| 連接埠 | 用途 |
|---|---|
| TCP 和 UDP 3478 | STUN 和 TURN |
| UDP 49160–49359 | TURN 中繼流量 |

把相同的 `deskway-server` 二進位程式放到節點。在 HTTPS 網頁端以管理員身分登入，從帳號選單開啟「中繼」，選擇「新增中繼」。在 10 分鐘內在節點上執行產生的指令。每個權杖只可用一次。

```sh
deskway-server relay -join https://desk.example.net -token TOKEN
```

如果加入請求來自公開 IPv4 位址，主伺服器可據此推斷中繼位址。如果主伺服器位於反向 Proxy 後面，或節點的傳入位址不同，請用 `-public-ip` 指定節點的公開 IPv4 位址。使用 `-turn-port`、`-turn-min-port` 和 `-turn-max-port` 可變更連接埠，並要在節點開放相應連接埠。

節點在 `-data` 指定的目錄中（預設 `deskway-relay`）將身分資訊、金鑰及註冊時收到的按帳號上限儲存到私有檔案 `relay.json`。重新啟動時使用同一目錄和連接埠設定。首次執行後可省略 `-token`。若要修改對外公佈的位址或 TURN 連接埠，需要用新的權杖和資料目錄重新註冊，並移除舊項目。

如需使用 systemd，節點使用主伺服器的單元範本。先以 `deskway` 使用者身分、帶 `-data /var/lib/deskway` 註冊一次，停止前台程序，再替換單元的 `ExecStart` 行。

```ini
ExecStart=/usr/local/bin/deskway-server relay -join https://desk.example.net -data /var/lib/deskway
```

如果自訂了 TURN 連接埠或連接埠範圍，請在單元中保留相應引數。在「中繼」中選擇「重新整理」，可查看最新線上狀態或最後活動時間。伺服器會向各台電腦提供可用往返時間最短的中繼。如果沒有這樣的節點，會使用已設定的主中繼，否則選第一個線上節點。連線會自行決定是否使用中繼，並優先直連。移除節點後，主伺服器不再提供該節點，也不再更新其憑證資料。要結束剩餘流量，請停止節點上的程序。

主伺服器使用 `-multi-relay` 時，瀏覽器或 CLI 與主機可以為同一次連線並行收集主中繼和一個線上地區節點的候選位址。ICE 重新啟動時會更新中繼設定。此引數預設關閉。

<a name="running-in-docker"></a>

## 在 Docker 中執行

伺服器還發布為容器映象 `ghcr.io/aerialspire/deskway-server`，支援 `linux/amd64` 和 `linux/arm64`。映象只包含伺服器二進位程式，以非特權使用者（uid 65532）執行，資料保存在 `/data`。用容器可替代第 2 至 6 步。第 1 步的防火牆設定和第 7 步之後的操作仍需完成。

使用主機網路。TURN 中繼需要 UDP 3478 和整個 49160–49359 連接埠範圍，也需要知道伺服器的實際公開網路位址。藉助 Docker 代理對映 200 個連接埠，速度慢且容易出問題。

```sh
tag=0.1.0   # the release version, without the leading "v"
image=ghcr.io/aerialspire/deskway-server:$tag

sudo install -d -m 700 -o 65532 -g 65532 /var/lib/deskway
sudo docker run -d --name deskway --restart unless-stopped --network host \
  -v /var/lib/deskway:/data "$image" \
  -data /data/state.json -listen :443 -domain desk.example.net -public-ip 203.0.113.10
```

容器能以非特權使用者繫結連接埠 443。用 `sudo docker logs deskway` 查看伺服器記錄。在正在執行的容器內產生連結，再按第 7 步開啟。

```sh
sudo docker exec deskway /usr/local/bin/deskway-server admin-link -data /data/state.json -url https://desk.example.net
```

映象會在啟動時獲取 AI 用戶端程式，快取至掛載捲上的 `/data/clients/.release`。離線架設時，在上述伺服器引數後追加 `-fetch-clients=false`。可按第 5 步把程式放到宿主機的 `/var/lib/deskway/clients`，確保 uid 65532 可讀取。

升級時，先拉取新版本，再停止容器並備份資料。

```sh
sudo docker stop deskway && sudo docker rm deskway
sudo cp -a /var/lib/deskway /var/lib/deskway.bak-$(date +%F)
```

若要改用自動下載，在啟動新容器前移出宿主機 `clients` 資料夾中手動放入的程式。留在該目錄裡的程式優先使用。用同一個 `docker run` 指令和新標籤啟動容器。

<a name="server-options"></a>

## 伺服器選項

在單元的 `ExecStart` 行設定以下引數。

| 引數 | 預設值 | 用途 |
|---|---|---|
| `-listen` | `127.0.0.1:8080` | 監聽位址。使用 `-domain` 或 `-tls-cert` 時用 `:443` |
| `-data` | `deskway-data/state.json` | 狀態檔案。使用 `certs`、`local-ca` 和 `clients` 資料夾時，它們與狀態檔案放在同一目錄 |
| `-local` | 關閉 | 以[本機模式](#local-mode)執行，使用本機 CA 和 mDNS 發現 |
| `-guide-listen` | | 本機模式下憑證指南的純 HTTP 位址 |
| `-local-name` | 主機名 | 本機模式對外公佈的名稱，最多 40 個 UTF-8 字元 |
| `-domain` | | 透過連接埠 443 為該網域自動獲取 Let's Encrypt 憑證。連接埠 80 可保持關閉 |
| `-tls-cert`、`-tls-key` | | 用自有憑證和金鑰檔案取代 `-domain` |
| `-public-host` | | 使用自有憑證且憑證未指定唯一具體 DNS 名稱時，指定 TURN over TLS 的公開網路主機名 |
| `-public-ip` | | 主伺服器的公開 IPv4 位址，開啟內建 TURN 中繼 |
| `-turn-port` | `3478` | TURN 連接埠，支援 UDP 和 TCP |
| `-turn-min-port`、`-turn-max-port` | `49160`、`49359` | 中繼連接埠範圍，防火牆須開放相同範圍 |
| `-relay-account-mbps` | `30` | 每個中繼中各帳號可用的頻寬，雙向合計。新節點加入時會收到此值 |
| `-stun` | | TURN 關閉時向用戶端提供的 STUN URL，使用逗號分隔 |
| `-clients` | 狀態檔案旁的 `clients` | AI 用戶端程式目錄 |
| `-fetch-clients` | `true` | 從伺服器對應的 GitHub Release 獲取缺少的 AI 用戶端程式。用 `-fetch-clients=false` 關閉外部下載 |
| `-remote-mcp` | 關閉 | 允許已核准的遠端應用透過 HTTPS 存取 `/mcp` |
| `-mcp-public-url` | 儘可能從 HTTPS 設定推斷 | 遠端 MCP 的公開 HTTPS 來源位址，例如 `https://desk.example.net` |

<a name="remote-mcp"></a>

### 遠端 MCP

遠端 MCP 預設關閉。開啟需要 Linux x64 或 ARM64 伺服器和公開的 HTTPS 位址。發布的伺服器容器缺少 AI 用戶端程式所需的共享庫，無法執行該程式。請在 Linux 上直接安裝伺服器。

未啟用遠端 MCP 時，「我的裝置」→「新增 AI 用戶端」仍會顯示「遠端連線」。系統管理員會看到啟動選項 `-remote-mcp`，成員會看到聯絡伺服器系統管理員的提示。在區域網路模式下，所有人都會看到提示，說明遠端 MCP 需要公開的 HTTPS 伺服器，因此在目前的模式下無法使用。

安裝與伺服器同一發行版的 Deskway AI 用戶端，使用[第 5 步列出的檔名和下載目錄](#5-ai-client-programs-automatic-for-releases)。用發行版的 `SHA256SUMS` 驗證檔案，再以 `755` 權限安裝。該程式需要 glibc 2.35 或更新版本、OpenSSL 3（Debian 12 和 Ubuntu 22.04 上為 `libssl3`）及系統 CA 憑證。升級伺服器時一併更新該程式。

- **使用安裝程式。** 執行帶 `--remote-mcp` 的[快速安裝指令](#quick-install)前，先把可執行檔案放到 `/var/lib/deskway/clients`。例如在 x64 上執行 `sudo install -D -m 755 deskway-linux-x64 /var/lib/deskway/clients/deskway-linux-x64`。已有用安裝程式架設的伺服器，可用相同引數和網域開啟，用 `--no-remote-mcp` 關閉。重新執行安裝程式時若兩個選項都省略，或執行 `deskway-server upgrade`，都會保留原設定。安裝程式只能修改保留原始空格格式、帶或不帶 `-remote-mcp` 的隨附 `ExecStart` 指令。自訂了指令或使用 `ExecStart` 覆蓋設定時，請按下文手動操作。安裝程式開啟 MCP 之前，新伺服器程式會檢查 AI 用戶端程式。如果切換後服務無法啟動，安裝程式會顯示近期記錄，恢復之前的服務單元並重新啟動。
- **手動開啟。** 在單元的 `ExecStart` 行加入 `-remote-mcp`，再執行 `sudo systemctl daemon-reload` 和 `sudo systemctl restart deskway`。移除引數並重復兩條指令即可關閉。要事先檢查 AI 用戶端程式，請以執行服務的使用者身分執行 `deskway-server remote-mcp-check -data /var/lib/deskway/state.json`。如果服務設定了 `-clients` 目錄，執行檢查時也要傳入。檢查使用磁碟上的程式，可在服務執行時執行。

如果 HTTPS 由反向 Proxy 終止，或伺服器無法從網域或憑證推斷公開的來源位址，請在伺服器指令中設定 `-mcp-public-url https://desk.example.net`。把 `/mcp`、`/.well-known/oauth-*`、`/oauth/` 和常規網頁端路由（包括 `/api/mcp/approval` 和 `/api/ai/remote`）轉發給 Deskway。保留 `Authorization` 及 MCP 標頭，設定 `X-Forwarded-Proto: https`。伺服器的 AI 用戶端必須能存取和驗證該公開 HTTPS 來源位址，才能登入並使用訊號。

伺服器把已核准的遠端應用程式金鑰存放在狀態檔案旁的 `mcp/` 資料夾。關閉遠端 MCP 會讓相關路由無法存取，但保留已核准應用程式的紀錄和設定檔。若要結束某個應用程式的全部登入，請在「我的裝置」中開啟「遠端應用程式 · HTTPS」項目的選單，選擇「移除」。詳見[安全](security.md#remote-applications-through-the-deskway-server)。

在網頁端開啟「新增 AI 用戶端」→「遠端連線」，點選「複製 MCP 位址」。在瀏覽器所在的電腦上進入 Deskway 原始碼目錄，用 Node.js 20 或更新版本執行下列指令，並填入複製的位址。

```sh
node scripts/check-mcp.mjs https://desk.example.net/mcp
```

在已登入的瀏覽器中開啟指令輸出的授權 URL，並核准「Deskway MCP check」。檢查會回報發現、授權、初始化、工具和該應用可見的電腦。加上 `--refresh` 可檢查重新整理權杖輪換和舊權杖被拒絕的行為。重用舊權杖會使這次登入失效。檢查完成後，在「我的裝置」中移除「Deskway MCP check」。按 [AI 用戶端指南](ai-clients.md#connect-a-remote-application)把同一 HTTPS 位址填入應用。

伺服器允許每個位址有 16 項待核准的授權，總計 256 項。每個位址可有 32 個未使用的用戶端註冊，總計可有 1,024 個註冊。每個帳號可有 32 份授權。沒有有效授權的註冊在 24 小時未使用後會過期。MCP 端點每分鐘最多接受每份已認證授權 240 個請求。未認證請求按位址計算，上限也是每分鐘 240 個。

<a name="your-own-certificate"></a>

### 使用自己的憑證

把單元中的 `-domain @DOMAIN@` 換成 `-tls-cert /etc/deskway/fullchain.pem -tls-key /etc/deskway/privkey.pem`。`deskway` 使用者須能讀取這兩個檔案，例如所有者為 `root`、組為 `deskway`、權限為 `640`。`ProtectSystem=strict` 保持 `/etc` 可讀。使用 `-public-ip` 開啟中繼時，如果憑證只有一個不含萬用字元的 DNS 名稱，Deskway 會據此推斷 TURN 主機名。憑證有多個 DNS 名稱或含萬用字元時，用 `-public-host` 指定憑證覆蓋的具體公開網路主機名，例如為 `*.example.net` 指定 `desk.example.net`。伺服器在啟動時讀取憑證，續期後執行 `sudo systemctl restart deskway`。

<a name="behind-a-reverse-proxy"></a>

### 使用反向 Proxy

建議讓 Deskway 直接監聽連接埠 443。如果另一台網頁伺服器已使用此連接埠，Deskway 可在它之後執行，並受以下限制。

- 代理必須轉發 WebSocket 升級，並設定 `X-Forwarded-Proto: https`。
- Deskway 會把所有請求視為來自代理。AI 用戶端的核准提示顯示代理位址。密碼失敗次數的限制也適用於所有使用者，所以一個人反覆輸錯密碼，可能暫時阻止其他人登入。
- Deskway 不使用由代理轉發的用戶端位址標頭，因此按呼叫方位址計數的 MCP 上限使用代理的套接字位址。
- 在代理後使用純 HTTP 監聽時，中繼仍直接使用連接埠 3478 和 49160–49359。要在 HTTPS 連接埠提供 TURN over TLS，TLS 必須由 Deskway 終止。

Caddy 預設滿足這兩項代理要求。最小設定如下。

```
desk.example.net {
    reverse_proxy 127.0.0.1:8080
}
```

在 Deskway 單元中，把 `-listen :443 -domain @DOMAIN@` 換成 `-listen 127.0.0.1:8080`，移除 `AmbientCapabilities=` 和 `CapabilityBoundingSet=` 兩行。它們只用於讓伺服器繫結連接埠 443。

<a name="upgrading"></a>

## 升級

<a name="fresh-state-cutover"></a>

### 切換至全新狀態目錄

此版本採用新的狀態格式和信令協定。停止伺服器並保留備份，以新的狀態目錄啟動。重新產生帳號連結，逐台更新 Host 並在本機登入。輸入新密碼前，先清除舊網站資料，包括 Service Worker 和快取，再連上網路開啟新版網頁。

先查看版本說明並[備份伺服器資料](#backup-and-restore)。目前安裝的二進位程式支援 `upgrade-check` 時，可以在服務執行期間執行此指令，讀取最近一次儲存的狀態並檢查協議相容情況。

```sh
sudo -u deskway /usr/local/bin/deskway-server upgrade-check -data /var/lib/deskway/state.json
```

退出狀態 0 表示所有已註冊的電腦都回報目前或更新的協議版本。退出狀態 1 會列出 `previous`、`older` 和 `unknown` 的電腦。先讓版本未知的電腦上線，更新被檢查標出的電腦，然後再次執行檢查，再升級到下一個協議版本。標記為 `pending` 的電腦不影響檢查結果。退出狀態 2 表示檢查失敗。

<a name="automated-upgrade"></a>

### 自動升級

重新執行安裝程式即可升級 systemd 安裝。安裝程式會驗證下載的檔案，並用新版程式檢查服務目前的狀態檔案，接著替換程式並重新啟動服務。如果狀態格式不相容，請[切換至全新狀態目錄](#fresh-state-cutover)。如果安裝程式無法判斷狀態檔案路徑，請[手動升級](#upgrade-by-hand)。加上 `--version TAG` 可指定發行版本。

```sh
installer=$(curl -fsSL https://github.com/aerialSpire/deskway/releases/latest/download/install-server.sh) &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net
```

<a name="upgrade-by-hand"></a>

按第 2 步取得新版，或按第 3 步從原始碼建置。停止服務後，用新版程式執行 `upgrade-check -state-only -data FILE`，並指定服務目前的狀態檔案。檢查通過後，按第 4 步安裝並啟動服務。如果狀態格式不相容，請[切換至全新狀態目錄](#fresh-state-cutover)。

<a name="after-upgrading"></a>

### 升級後

更新每台電腦上的 Deskway Host。Windows 上執行新版 `DeskwayHost-Setup-windows-x64.exe`，選擇「更新」。macOS 上退出 Deskway Host，在「應用程式」中替換 `Deskway.app`。Linux 請按[更新指南](install-host-linux.md#updating)操作。詳見[相容版本範圍](../protocol.md#versions-and-capabilities)。

發行版伺服器會在啟動時獲取新版本的 AI 用戶端程式。請更新你仍想繼續提供的手動安裝檔。AI 用戶端會在 1 小時內檢查更新。瀏覽器會獲取新版網頁端，並顯示「Deskway 有新版本，重新載入後生效。」。

<a name="backup-and-restore"></a>

## 備份與恢復

服務儲存的內容都在 `/var/lib/deskway`：`state.json`（帳號、裝置、核准記錄）、`state.json.links`（帳號連結）、`certs/`、`clients/`，以及開啟遠端 MCP 時的 `mcp/`（已核准應用的 AI 設定和裝置金鑰）。為保證副本一致，請停止服務，並在服務恢復執行後再產生連結。

```sh
sudo systemctl stop deskway
sudo tar -C /var/lib -czf deskway-backup.tar.gz deskway
sudo systemctl start deskway
```

恢復時，停止服務，將資料夾放回原位，所有者設為 `deskway`、權限設為 `700`，再啟動服務。

<a name="troubleshooting"></a>

## 故障排查

帳號連結檔案無法讀取時，先停止伺服器，將 `state.json.links` 移至其他位置後再啟動，並產生新連結。若密碼遭擅自重設，請先取回伺服器管理權限，使用新產生的重設連結設定密碼，再在各台電腦重新登入。

用 `sudo journalctl -u deskway -n 100 --no-pager` 查看記錄。

| 現象 | 檢查方法 |
|---|---|
| HTTPS 頁面打不開 | DNS 記錄應指向此伺服器，兩處防火牆均須開放 TCP 443。用 `sudo ss -ltnp 'sport = :443'` 確認沒有其他程式監聽 443，並檢查記錄中是否有憑證錯誤 |
| 記錄有憑證錯誤 | 連接埠 443 必須直達此伺服器。Let's Encrypt 會限制重複失敗的請求。解決問題後稍等再試 |
| 管理員連結過期或已使用 | 按第 7 步產生新連結 |
| 在同一個網路能連線，使用行動數據則失敗 | `-public-ip` 須為伺服器的公開網路位址，兩處防火牆均須開放 TCP/UDP 3478 和 UDP 49160–49359 |
| 網路只允許 TCP 443，能登入但連不上電腦 | 開啟 `-public-ip`，由 Deskway 在連接埠 443 終止 TLS。確認記錄顯示 `TURN over TLS at` 及公開網路主機名，並且瀏覽器和主機均信任憑證 |
| 電腦顯示需要重新登入 | 在這台電腦的 Deskway Host 中輸入帳號密碼 |
| 「新增 AI 用戶端」→「本機安裝」提示伺服器沒有用戶端程式 | 檢查頁面提示及伺服器記錄。使用手動放置的程式時，按第 5 步核對檔名 |
| 瀏覽器顯示「這台電腦需要更新」 | 把該電腦的 Deskway Host 更新到伺服器所用的版本 |
