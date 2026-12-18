# 在 Windows 上安裝 Deskway Host

[English](../install-host-windows.md) · [简体中文](../zh-Hans/install-host-windows.md) · 繁體中文 · [日本語](../ja/install-host-windows.md) · [Deutsch](../de/install-host-windows.md) · [Español](../es/install-host-windows.md) · [Português (Brasil)](../pt-BR/install-host-windows.md)

在需要遠端控制的電腦上安裝 Deskway Host。Windows 啟動後，須先有人在電腦上登入，才能從遠端連線。只要該使用者的 Deskway Host 面板保持連線，鎖定畫面後仍可連線。

安裝前請準備：

- 配有 x64 處理器的 64 位 Windows 10 或 Windows 11。
- 這台電腦的管理員帳號，用於安裝。
- Deskway 伺服器位址（例如 `https://desk.example.net`）和這台電腦所屬的 Deskway 帳號。架設方式請參閱[自行架設](self-hosting.md)。

<a name="1-download"></a>

## 1. 下載安裝程式

開啟 [Releases 頁面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下載 `DeskwayHost-Setup-windows-x64.exe`。同處另一個 `.exe` 檔案 `deskway-windows-x64.exe` 用於連線 AI 用戶端。

發布的安裝程式未進行程式碼簽章。開啟檔案時，Windows SmartScreen 可能顯示「Windows 已保護您的電腦」。選擇「其他資訊」，確認檔名為 `DeskwayHost-Setup-windows-x64.exe`，再選擇「仍要執行」。

需要自行建置時，參閱[從原始碼建置](#building-from-source)。

<a name="2-install"></a>

## 2. 安裝

1. 執行 `DeskwayHost-Setup-windows-x64.exe`，開啟「安裝 Deskway Host」視窗。
2. 點選「安裝」。Windows 請求管理員權限時，選擇「是」。
3. 安裝程式啟動系統服務後會顯示「安裝完成」。

面板中斷連線時，所有遠端工作階段都會結束。Deskway 代理程式的服務最多會嘗試啟動面板三次。如果面板仍無法連線，兩項 Deskway 服務都會停止，電腦將離線。服務可隨 Windows 啟動，也可在再次開啟 Deskway Host 時啟動。

在通知區域圖示中選擇「結束」後，Deskway 會先詢問是否停止服務。確認並核准 Windows 管理員權限提示後，兩項服務將停止，面板會關閉，電腦將離線。

<a name="3-sign-in-this-computer"></a>

## 3. 登入這台電腦

開啟 Deskway Host 面板。在「登入這台電腦」下輸入「伺服器位址」、「帳號」和「密碼」，再點選「登入」。核對帳號和伺服器後，可允許自己的帳號遠端連線。面板顯示「線上」後，電腦會出現在瀏覽器清單中。

如需連線[本機伺服器](self-hosting.md#local-mode)，在「在這個網路中找到」中選擇伺服器，即可填入「伺服器位址」。只有一個結果時會自動選取。也可以從本機伺服器的啟動記錄取得指紋，貼上完整的 `https://name.local:port#ca=<64 hex digits>` 位址。Host 會在自己的連線中使用驗證過的根憑證。如需在本機瀏覽器中開啟該伺服器，請按[憑證指南](self-hosting.md#local-mode)操作。

要在本機為區域網路提供服務，在登入頁面選擇「在這台電腦上執行本機服務」。如果已登入，開啟「進階」，選擇「在這台電腦上執行本機服務…」。選擇「執行本機服務」確認，再選擇「完成設定」。Windows 會請求管理員核准。只有提出啟動請求的面板所屬 Windows 帳號，以及 Administrators 組成員，才能開啟「完成設定」的連結。選擇「開啟」可前往本機服務的登入頁面。Windows 會請求將本機伺服器的根憑證新增為整台電腦上的瀏覽器信任。登出或解除安裝時會移除 Host 新增的根憑證。在瀏覽器設定管理員密碼後，選擇「輸入本機服務密碼」註冊這台電腦。安裝程式允許專用網路中的裝置連入隨附的伺服器。執行本機服務時，「開機自動啟動」及「防止電腦睡眠」會保持開啟。

以管理員權限退出 Host 帳號，也會關閉本機服務，並恢復原來的自動啟動和防止睡眠設定，與停止本機服務的效果相同。

停止對話框預設保留本機伺服器資料。若要清除資料並讓 Host 退出本機伺服器，勾選「同時刪除本機服務的資料」，選擇「停止並刪除」，再核准管理員權限提示。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 從瀏覽器連線

以帳號密碼登入 Deskway 網頁，再從電腦清單開啟這台電腦。瀏覽器顯示「在這台電腦上重新登入」時，請在主機面板用目前的密碼重新登入。

## 終端機與檔案

登入 Windows 後，在電腦詳細資訊頁面選擇「終端機」或「檔案」。一般 AI 指令優先使用 `PATH` 上的第一個 `pwsh.exe`，其次是 `%ProgramFiles%\PowerShell\7\pwsh.exe`，最後使用 Windows 系統資料夾裡的 Windows PowerShell。檔案瀏覽畫面從使用者設定資料夾開啟，根目錄列出各驅動器。你可以按 Windows 帳號的權限瀏覽、上傳、替換和下載檔案。

在電腦詳細資訊頁面選取「終端機」，可開啟現有的 Shell 或啟動一個。[側邊欄](overview.md#workspace)會列出這台電腦的終端機，頂端的工具圖示可切換到桌面和檔案。[終端機](overview.md#terminal)一節說明 Shell 選擇及起始資料夾。

Windows 鎖定後，可在「終端機」或「檔案」輸入目前登入帳戶的密碼。螢幕會保持鎖定。電腦解除鎖定前，這部裝置以同一個 Deskway 登入重新連線，無須再次驗證。若要處理安全提示或解除鎖定，請前往桌面。開啟 Deskway Host 中的「鎖定畫面時存取」後，目前登入使用者已獲准連線的瀏覽器就不必驗證密碼。此設定預設關閉，桌面仍保持鎖定，也不影響 AI 控制。保留的終端機在鎖定期間會繼續執行。登出或切換 Windows 使用者會結束其終端機。中斷的上傳可在原頁面繼續。設為僅查看的電腦只提供桌面查看。

### Deskway Shell

在主機面板的「終端機」一列點選「開啟」。用「+」新增分頁，透過「設定」中的快速鍵向右或向下分割窗格，拖曳分隔線即可調整大小。設定也可選擇已安裝的等寬字型、調整文字大小和變更快速鍵。

沿分頁列拖曳分頁即可調整並儲存順序。拖到邊緣並停留可捲動查看更多分頁，按 **Esc** 可回到原位。按 **Ctrl+Shift+Page Up** 或 **Ctrl+Shift+Page Down** 可將目前的分頁向左或向右移動一位。

按 **Alt+Shift+J** 跳到下一個等待中的終端機，按 **Ctrl+Shift+Home** 或 **Ctrl+Shift+End** 捲到頂端或底端，按 **Ctrl+Shift+A** 選取終端機中的所有文字。

有多個 Shell 可用時，可在「設定」的「新終端機使用」選擇新分頁和窗格使用的 Shell。

「群組」側欄依群組列出終端機。拖曳側欄邊緣可調整寬度，按兩下邊緣可還原預設寬度。點選群組標題可收合或展開，標題顯示執行中的數量和總數。項目第一行顯示標題或目前目錄及終端機編號，例如 #7。第二行顯示執行狀態或群組名稱及最近活動時間，第三行靠右顯示 Shell 類型。精簡模式只顯示第一行。按兩下窗格標題可切換標題和目前目錄。成員與排序請見[終端機群組](overview.md#terminal-groups)。

將窗格標題或側欄項目拖到窗格上即可分割。左、右各占全高的三分之一，中間欄的上、下三分之一用來上下分割。預覽會顯示「放在左側」、「放在右側」、「放在上方」或「放在下方」。將窗格標題拖到同一分頁另一個窗格的中央可「交換位置」。在中央放下側欄項目或嘗試跨分頁交換等操作遭拒時，會顯示原因。

開啟或關閉出錯時，訊息顯示在受影響的窗格內，可選「重試」或「關閉此窗格」。如果顯示終端機連線忙碌，可以稍候再重試，期間仍可在「設定」中變更預設 Shell。

其他裝置正在使用的窗格會顯示裝置名稱與「接管」。對方離開終端機後，原窗格會自動接回。連線中斷時，最多等待 60 秒。關閉視窗或關閉遠端存取後，shell 會繼續執行。

<a name="settings-in-the-panel"></a>

## 面板設定

| 設定 | 用途 |
|---|---|
| 「開機自動啟動」 | 預設開啟。關閉後，主機不會隨系統重新啟動而啟動，並顯示為離線 |
| 「防止電腦睡眠」 | Deskway Host 執行時請求 Windows 防止閒置睡眠。螢幕仍可關閉 |
| 「中斷連線後自動鎖定畫面」 | 遠端桌面工作階段結束時鎖定 Windows |
| 「登出」 | 停止在這台電腦上使用目前帳號。重新登入同一個帳號可恢復原來的電腦項目。若要從帳號移除電腦，請在「我的裝置」中開啟該電腦的頁面，從 ⋯ 選單中選擇「從帳號中移除」 |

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

重新執行 `DeskwayHost-Setup-windows-x64.exe`，或在 Windows「設定」→「應用」中找到 Deskway Host 並選擇「解除安裝」，再在安裝程式中選擇「解除安裝」。預設保留這台電腦的登入資訊和獲准控制的裝置，供重新安裝時使用。若要一併清除，請勾選對應的選項。解除安裝對話框也有「同時刪除本機服務的資料」核取方塊，用於清除 `%ProgramData%\Deskway\local-server\`。解除安裝會結束所有 Deskway 終端機及其中執行的程式；有終端機開著時，解除安裝對話框會寫明數量。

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
| 從瀏覽器連線 | 在本機以目前的帳號密碼重新登入。 |
| 無法新增更多電腦 | 每個帳號最多 10 台電腦。可在「我的裝置」中開啟閒置電腦的頁面，從 ⋯ 選單中選擇「從帳號中移除」 |
| 瀏覽器顯示「這台電腦需要更新」 | 把 Deskway Host 更新到伺服器所用的版本 |
