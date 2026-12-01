# 在 Windows 上安裝 Deskway Host

[English](../install-host-windows.md) · [简体中文](../zh-Hans/install-host-windows.md) · 繁體中文

在需要遠端控制的電腦上安裝 Deskway Host。它在 Windows 上作為系統服務執行，因此在鎖定畫面和登入畫面也能連線。

安裝前請準備：

- 配有 x64 處理器的 64 位 Windows 10 或 Windows 11。
- 這台電腦的管理員帳號，用於安裝。
- Deskway 伺服器位址（例如 `https://desk.example.net`）和這台電腦所屬的 Deskway 帳號。架設方式請參閱[自行架設](self-hosting.md)。
- 已登入該帳號並獲核准的瀏覽器，用於核准這台電腦。

<a name="1-download"></a>

## 1. 下載安裝程式

開啟 [Releases 頁面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下載 `DeskwayHost-Setup-windows-x64.exe`。同處另一個 `.exe` 檔案 `deskway-windows-x64.exe` 用於連線 AI 用戶端。

發布的安裝程式未進行程式碼簽章。開啟檔案時，Windows SmartScreen 可能顯示「Windows 已保護您的電腦」。選擇「其他資訊」，確認檔名為 `DeskwayHost-Setup-windows-x64.exe`，再選擇「仍要執行」。

需要自行建置時，參閱[從原始碼建置](#building-from-source)。

<a name="2-install"></a>

## 2. 安裝

1. 執行 `DeskwayHost-Setup-windows-x64.exe`，開啟「安裝 Deskway Host」視窗。
2. 點選「安裝」。Windows 請求管理員權限時，選擇「是」。
3. 安裝程式會安裝並啟動系統服務，然後顯示「安裝完成」。點選「完成」。

Deskway Host 隨 Windows 啟動。可在通知區域（系統匣）找到白底三色 D 圖示。

<a name="3-sign-in-this-computer"></a>

## 3. 登入這台電腦

安裝結束後會開啟 Deskway Host 面板。以後可在托盤圖示選單中選擇「開啟 Deskway Host」。

1. 在「登入這台電腦」下填寫「伺服器位址」、「帳號」和「密碼」，點選「登入」。
2. 在確認視窗中核對帳號與伺服器。只有在使用自己的帳號時才選擇「允許」。選擇「暫不」仍可登入，遠端存取會保持關閉。接著，Windows 會要求管理員核准。日後可在面板中選擇「允許遠端連線」。
3. 面板提示等待已登入的裝置核准，並顯示六位確認碼。已核准的瀏覽器會顯示「有新的電腦請求加入」請求，其中包含電腦名稱、位址和確認碼。確認碼一致時才核准，可直接處理提示，也可前往「我的裝置」。
4. 面板顯示「線上」後，電腦會出現在瀏覽器的電腦清單中。

如需連線[本機伺服器](self-hosting.md#local-mode)，在「在這個網路中找到」中選擇伺服器，即可填入「伺服器位址」。只有一個結果時會自動選取。也可以從本機伺服器的啟動記錄取得指紋，貼上完整的 `https://name.local:port#ca=<64 hex digits>` 位址。Host 會在自己的連線中使用驗證過的根憑證。如需在本機瀏覽器中開啟該伺服器，請按[憑證指南](self-hosting.md#local-mode)操作。

要在本機為區域網路提供服務，在登入頁面選擇「在這台電腦上執行本機服務」。如果已登入，開啟「進階」，選擇「在這台電腦上執行本機服務…」。選擇「執行本機服務」確認，再選擇「完成設定」。Windows 會請求管理員核准。只有提出啟動請求的面板所屬 Windows 帳號，以及 Administrators 組成員，才能開啟「完成設定」或「查看」的連結。Windows 會請求將本機伺服器的根憑證新增為整台電腦上的瀏覽器信任。登出或解除安裝時會移除 Host 新增的根憑證。在瀏覽器設定管理員密碼後，Host 會自動加入。安裝程式允許專用網路中的裝置連入隨附的伺服器。執行本機服務時，「開機自動啟動」及「防止電腦睡眠」會保持開啟。

以管理員權限退出 Host 帳號，也會關閉本機服務，並恢復原來的自動啟動和防止睡眠設定，與停止本機服務的效果相同。

停止對話框預設保留本機伺服器資料。若要清除資料並讓 Host 退出本機伺服器，勾選「同時刪除本機服務的資料」，選擇「停止並刪除」，再核准管理員權限提示。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 允許控制這台電腦的裝置

新核准的電腦會信任帳號中已核准的裝置。如果用於存取這台電腦的瀏覽器尚未受到信任，需要在這台電腦上新增它。

- 裝置可以掃描 QR 碼時，在 Deskway Host 面板開啟「裝置授權管理」。在裝置頁面選擇「新增」（清單為空時選擇「新增裝置」），用該裝置掃描 QR 碼，再在該裝置上選擇「新增」。
- 裝置無法掃描 QR 碼時，在它的瀏覽器中開啟 Deskway，點選這台電腦，選擇「請求控制」，再在這台電腦上選擇「允許」。

「裝置授權管理」頁面列出所有可以控制這台電腦的裝置，也可在這裡移除裝置。

<a name="terminal-and-files"></a>

## 終端機與檔案

登入 Windows 後，在電腦詳細資訊頁面選擇「終端」或「檔案」。終端機和 AI 指令優先使用 `PATH` 上的第一個 `pwsh.exe`，其次是 `%ProgramFiles%\PowerShell\7\pwsh.exe`，最後使用 Windows 系統資料夾裡的 Windows PowerShell。檔案瀏覽畫面從使用者設定資料夾開啟，根目錄列出各驅動器。你可以按 Windows 帳號的權限瀏覽、上傳、替換和下載檔案。

「終端」會回到上次離開的 shell，或啟動一個新 shell。在終端機畫面的工具列選擇「終端」，可以傳回正在執行的 shell，也可選擇「新增終端機」。Windows 鎖定或顯示安全提示時，先接管桌面並解鎖，再使用這些功能。保留的終端機在鎖定時仍會執行。Windows 使用者登出或切換後，其終端機會結束。解鎖後可在原瀏覽器頁面繼續中斷的上傳。設為僅查看的電腦只提供桌面查看。

在電腦本機，點選主機面板「終端機」一欄中的「開啟」。只要主機程式還在執行，即使等待核准或連不上伺服器，也能開啟終端機視窗。分頁按編號排列，目前 shell 對應的分頁會突出顯示。點選分頁可傳回相應的 shell，用「+」新建，或在目前連線的分頁上點「×」並確認後結束 shell。關閉視窗會讓 shell 繼續執行。瀏覽器正在使用的分頁可以在本機接管。瀏覽器的終端機清單也可對本機正在使用的終端機選擇「接管」。shell 退出或被其他裝置接管時，視窗會顯示提示。

<a name="settings-in-the-panel"></a>

## 面板設定

| 設定 | 用途 |
|---|---|
| 「開機自動啟動」 | 預設開啟。關閉後，主機不會隨系統重新啟動而啟動，並顯示為離線 |
| 「防止電腦睡眠」 | Deskway Host 執行時請求 Windows 防止閒置睡眠。螢幕仍可關閉 |
| 「中斷連線後自動鎖定畫面」 | 遠端桌面工作階段結束時鎖定 Windows |
| 「登出」 | 停止在這台電腦上使用目前帳號。重新登入同一個帳號可恢復原來的電腦項目。若要從帳號移除電腦，請在該電腦的 ⋯ 選單中選擇「從帳號中移除」 |

使用電池且電量低於 15% 時，Deskway 會撤銷該設定發出的防止睡眠請求。插上電源或電量回到 15% 及以上時會重新請求。進行中的工作階段有各自的防止睡眠請求。支援 Modern Standby（新式待機）的裝置用電池供電時，Windows 可能自行結束請求；接通電源時 Deskway 會再次請求。

電腦前的人始終能看到電腦是否正被控制，並可在螢幕提示或面板中結束任何工作階段。

<a name="keeping-a-laptop-reachable-with-its-lid-closed"></a>

### 合上筆記型電腦蓋後保持可連線

在 Windows 中，依次開啟「控制台」→「硬體和音效」→「電源選項」→「選擇關閉蓋子的功能」。在「接通電源」一欄把「關閉蓋子時」設為「不採取任何操作」，然後儲存變更。

<a name="updating"></a>

## 更新

下載新版本的 `DeskwayHost-Setup-windows-x64.exe` 並執行。安裝程式會檢測已安裝的版本並提供「更新」選項。登入資訊和獲准控制的裝置會保留。

<a name="uninstalling"></a>

## 解除安裝

重新執行 `DeskwayHost-Setup-windows-x64.exe`，或在 Windows「設定」→「應用」中找到 Deskway Host 並選擇「解除安裝」，再在安裝程式中選擇「解除安裝」。預設保留這台電腦的登入資訊和獲准控制的裝置，供重新安裝時使用。若要一併清除，請勾選對應的選項。解除安裝對話框也有「同時刪除本機服務的資料」核取方塊，用於清除 `%ProgramData%\Deskway\local-server\`。

<a name="building-from-source"></a>

## 從原始碼建置

在 Windows 上安裝 [Rust](https://rustup.rs/)（stable，使用 MSVC 工具鏈）、Visual Studio C++ 建置工具和 CMake，再執行：

```powershell
cargo build --locked --release -p deskway-host
```

產生檔案為 `target\release\deskway-host.exe`。將其複製或重新命名為 `DeskwayHost-Setup-windows-x64.exe` 後執行。程式看到檔名含有 `setup` 時會開啟安裝介面。

如需內建本機伺服器，先用 Go 建置 `./cmd/deskway-server`，再把 `DESKWAY_SERVER_EXE` 設為產生的 `deskway-server.exe` 的絕對路徑，然後建置 Host。

想在不安裝服務的情況下試用，可執行 `scripts\try-local.ps1`。指令稿會在一台 Windows 電腦上建置並啟動伺服器和主機。首次執行時，開啟指令稿輸出的連結並設定管理員帳號，再用該帳號註冊試用主機。
在同一個 PowerShell 工作階段中執行 `.\target\release\deskway-host.exe remote-access on`，即可允許連線至試用主機。

<a name="troubleshooting"></a>

## 故障排查

| 現象 | 檢查方法 |
|---|---|
| 「你在 Windows 的確認視窗裡點了「否」，沒有做任何變更。」 | 重新執行安裝程式，在 Windows 請求權限時點選「是」 |
| 「連不上伺服器」 | 確認位址正確，並且能在這台電腦的瀏覽器中開啟 |
| 登入時提示密碼錯誤 | 使用設定或復原帳號時選擇的密碼 |
| 面板一直等待已登入的裝置核准 | 用已核准的瀏覽器在「我的裝置」中核准電腦 |
| 無法新增更多電腦 | 每個帳號最多 10 台電腦。可在閒置電腦的 ⋯ 選單中選擇「從帳號中移除」 |
| 瀏覽器顯示「這台電腦需要更新」 | 把 Deskway Host 更新到伺服器所用的版本 |
