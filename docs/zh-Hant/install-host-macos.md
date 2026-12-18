# 在 macOS 上安裝 Deskway Host

[English](../install-host-macos.md) · [简体中文](../zh-Hans/install-host-macos.md) · 繁體中文 · [日本語](../ja/install-host-macos.md) · [Deutsch](../de/install-host-macos.md) · [Español](../es/install-host-macos.md) · [Português (Brasil)](../pt-BR/install-host-macos.md)

在需要遠端控制的 Mac 上安裝 Deskway Host。它會在選單列顯示圖示。在瀏覽器中開啟這台 Mac 的桌面，即可查看畫面、使用鍵盤和剪貼簿，並在桌面工作階段中傳送檔案。桌面控制需要螢幕錄製及輔助使用權限。也可以在電腦詳細資訊頁面開啟「終端機」或「檔案」。登入 macOS 前，這台 Mac 會顯示為離線。

安裝前請準備：

- 配有 Apple 晶片或 Intel 處理器的 Mac，執行 macOS 15 或更新版本。發行版應用程式是通用二進位執行檔，兩種 Mac 使用同一安裝檔。
- Deskway 伺服器位址（例如 `https://desk.example.net`）和這台 Mac 所屬的 Deskway 帳號。架設方式請參閱[自行架設](self-hosting.md)。

<a name="1-download-and-install"></a>

## 1. 下載並安裝

1. 開啟 [Releases 頁面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下載 `DeskwayHost-macos-universal.dmg`。同一區的 `deskway-macos-arm64` 和 `deskway-macos-x64` 是連接 AI 用戶端的程式。
2. 開啟 DMG，將 `Deskway.app` 拖到「應用程式」資料夾。
3. 從應用程式資料夾開啟 Deskway。

<a name="3-sign-in-this-mac"></a>

## 2. 登入這台電腦

開啟 Deskway Host 面板。在「登入這台電腦」下輸入「伺服器位址」、「帳號」和「密碼」，再點選「登入」。核對帳號和伺服器後，可允許自己的帳號遠端連線。面板顯示「線上」後，電腦會出現在瀏覽器清單中。

如需連線[本機伺服器](self-hosting.md#local-mode)，在「在這個網路中找到」中選擇伺服器，即可填入「伺服器位址」。只有一個結果時會自動選取。也可以從本機伺服器的啟動記錄取得指紋，貼上完整的 `https://name.local:port#ca=<64 hex digits>` 位址。Host 會在自己的連線中使用驗證過的根憑證。如需在這台 Mac 的瀏覽器中開啟該伺服器，請按[憑證指南](self-hosting.md#local-mode)操作。

要在這台 Mac 上為區域網路提供服務，在登入頁面選擇「在這台電腦上執行本機服務」。如果已登入，開啟「進階」，選擇「在這台電腦上執行本機服務…」。選擇「執行本機服務」確認，再選擇「完成設定」。依照提示在登入鑰匙圈中將本機伺服器的根憑證設為 SSL 信任，在瀏覽器中設定管理員密碼。選擇「輸入本機服務密碼」註冊這台電腦。執行本機服務時，「開機自動啟動」和「防止電腦睡眠」會保持開啟。

要清除本機伺服器檔案並讓 Host 退出，在停止對話框勾選「同時刪除本機服務的資料」，再選擇「停止並刪除」。檔案位於 `~/Library/Application Support/Deskway/local-server/`。

<a name="2-grant-permissions"></a>

## 3. 授予 macOS 權限

從選單列開啟 Deskway Host 面板。點選「授權螢幕錄製」並在系統設定中允許 Deskway Host，再依提示重新開啟程式，也可從面板選「重新啟動 Deskway」。選「授權輔助使用」後，在系統設定中允許輔助使用。若須存取受保護的資料夾，可在面板選「開啟完整磁碟存取權設定」。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 從瀏覽器連線

以帳號密碼登入 Deskway 網頁，再從電腦清單開啟這台電腦。瀏覽器顯示「在這台電腦上重新登入」時，請在主機面板用目前的密碼重新登入。

## 登入時啟動與防止睡眠

完成設定後，「開機自動啟動」與「防止電腦睡眠」會自動開啟。

- 「開機自動啟動」在登入 macOS 後開啟 Deskway Host。如果面板顯示「登入項目待核准」，點選「在系統設定中核准登入項目」，並在「通用」→「登入項目與延伸功能」中允許 Deskway。
- 「防止電腦睡眠」在 Deskway Host 執行時阻止系統因閒置而進入睡眠。使用電池且電量低於 15% 時，Deskway 會撤銷該設定發出的請求，插上電源或電量回到 15% 及以上時重新請求。進行中的工作階段有各自的防止睡眠請求。工作階段之間螢幕仍可關閉，桌面工作階段會喚醒螢幕。

停止本機服務後，可以分別開關這兩項設定。在面板中登出也會移除登入項，並取消防止電腦睡眠。若當時 macOS 未移除登入項，Deskway Host 下次在未登入狀態下開啟時會再移除一次。

Mac 筆記型電腦合蓋後會睡眠。macOS 的闔蓋模式需要外接電源、螢幕和鍵盤，以及滑鼠或觸控板。Deskway 無法變更 macOS 的這一行為。

<a name="using-a-mac-remotely"></a>

## 遠端使用 Mac

- 用遠端鍵盤的 Command 鍵輸入 Mac 快捷鍵，例如 ⌘C 和 ⌘V。
- Mac 有多個螢幕時，瀏覽器會顯示各螢幕的預覽，並可切換。
- 新版瀏覽器會在本機繪製指標，舊版瀏覽器則在影片中顯示指標。若要從影片中省略指標，請在啟動 Deskway Host 時設定環境變數 `DESKWAY_CAPTURE_CURSOR=0`。
- 要鎖定 Mac，在遠端鍵盤上傳送 Control-Command-Q。只要 macOS 使用者仍處於登入狀態且已授予權限，就可在遠端畫面中的鎖定畫面輸入 Mac 密碼。從 macOS 登出會關閉 Deskway Host。
- 剪貼簿共享預設關閉，可在工作階段工具列中開啟。開啟後，任意一端複製的文字、HTML 和圖片都可在另一端貼上。在 Mac 上複製的檔案可用「取到本機」取回。
- 「傳送檔案或圖片」會將內容傳到 Mac。檔案會存入 `Downloads/Deskway`，也會放到剪貼簿。macOS 初次使用時可能會詢問是否允許存取下載資料夾。取回檔案及剪貼簿操作請見[遠端控制](overview.md#remote-control)。
- 只要 macOS 提供可擷取的畫面，未接螢幕的 Mac 也可以遠端控制。
- 工作階段期間，Deskway Host 的選單和面板會出現在影片中。帶斷開按鈕的提示和畫面邊框仍會顯示在 Mac 本機。

設定及登入權杖存放在 `~/Library/Application Support/Deskway/host.json`。

普通 AI 指令使用 `$SHELL -lc`，未設定 `SHELL` 時用 `/bin/zsh -lc`。Deskway 會將互動式 shell 新增的目錄追加到 PATH。若登入設定重設 PATH，這些目錄會被清除。

<a name="terminal-and-files"></a>

## 終端機與檔案

在 Dock 中選擇「結束」或按 Command+Q 會關閉面板和 Deskway Shell 視窗。Deskway Host 會繼續在背景執行。若要停止受控端，請從選單列的 Deskway Host 圖示選單中選擇「結束」。

「檔案」從主目錄開啟，可按 macOS 帳號的權限瀏覽、上傳和下載檔案。終端機和檔案均不需要螢幕錄製或輔助使用權限。macOS 禁止存取資料夾時，檔案瀏覽畫面會在該資料夾處顯示原因。Host 面板提供可選的「開啟完整磁碟存取權設定」。shell 使用 Deskway Host 的隱私權限，可能與 macOS「終端機」應用的權限不同。

在電腦詳細資訊頁面選取「終端機」，可開啟現有的 Shell 或啟動一個。[側邊欄](overview.md#workspace)會列出這台電腦的終端機，頂端的工具圖示可切換到桌面和檔案。[終端機](overview.md#terminal)一節說明 Shell 選擇及起始資料夾。

Mac 鎖定後，可在「終端機」或「檔案」輸入目前登入的本機帳戶密碼。螢幕會保持鎖定。電腦解除鎖定前，這部裝置以同一個 Deskway 登入重新連線，無須再次驗證。開啟 Deskway Host 中的「鎖定畫面時存取」後，目前登入使用者已獲准連線的瀏覽器就不必驗證密碼。此設定預設關閉，桌面仍保持鎖定，也不影響 AI 控制。保留的終端機會繼續執行，中斷的傳輸可在原頁面繼續。切換使用者會結束工作區存取，登出會結束主機和所有終端機。設為僅查看的電腦只提供桌面查看。

### Deskway Shell

在主機面板的「終端機」一列點選「開啟」。用「+」新增分頁，透過「設定」中的快速鍵向右或向下分割窗格，拖曳分隔線即可調整大小。設定也可選擇已安裝的等寬字型、調整文字大小和變更快速鍵。

沿分頁列拖曳分頁即可調整並儲存順序。拖到邊緣並停留可捲動查看更多分頁，按 **Esc** 可回到原位。按 **Ctrl+Shift+Page Up** 或 **Ctrl+Shift+Page Down** 可將目前的分頁向左或向右移動一位。

**Command+W** 關閉目前的窗格，**Option+Command+W** 關閉所在的分頁，**Shift+Command+W** 關閉 Shell 視窗。**Ctrl+Tab** 和 **Ctrl+Shift+Tab** 也可切換至下一個或上一個分頁。按 **Command+J** 跳到下一個等待中的終端機，按 **Command+Home** 或 **Command+End** 捲到頂端或底端，按 **Command+A** 選取終端機中的所有文字。

有多個 Shell 可用時，可在「設定」的「新終端機使用」選擇新分頁和窗格使用的 Shell。

「群組」側欄依群組列出終端機。拖曳側欄邊緣可調整寬度，按兩下邊緣可還原預設寬度。點選群組標題可收合或展開，標題顯示執行中的數量和總數。項目第一行顯示標題或目前目錄及終端機編號，例如 #7。第二行顯示執行狀態或群組名稱及最近活動時間，第三行靠右顯示 Shell 類型。精簡模式只顯示第一行。按兩下窗格標題可切換標題和目前目錄。成員與排序請見[終端機群組](overview.md#terminal-groups)。

將窗格標題或側欄項目拖到窗格上即可分割。左、右各占全高的三分之一，中間欄的上、下三分之一用來上下分割。預覽會顯示「放在左側」、「放在右側」、「放在上方」或「放在下方」。將窗格標題拖到同一分頁另一個窗格的中央可「交換位置」。在中央放下側欄項目或嘗試跨分頁交換等操作遭拒時，會顯示原因。

開啟或關閉出錯時，訊息顯示在受影響的窗格內，可選「重試」或「關閉此窗格」。其他裝置正在使用的窗格會顯示裝置名稱與「接管」。對方離開終端機後，原窗格會自動接回。連線中斷時，最多等待 60 秒。關閉視窗或關閉遠端存取後，shell 會繼續執行。

面板或 Deskway Shell 視窗開啟時，即使已最小化，Deskway 也會留在程式塢。

<a name="updating"></a>

## 更新

在選單列選單選「結束」退出 Deskway Host，下載新版本的 DMG，再替換「應用程式」中的 `Deskway.app`。macOS 可能再次請求權限。

<a name="uninstalling"></a>

## 解除安裝

如果這台 Mac 正在執行本機服務，先開啟停止對話框。要清除本機伺服器資料並讓 Mac 退出伺服器，勾選「同時刪除本機服務的資料」。預設保留 `~/Library/Application Support/Deskway/local-server/` 中的資料。

在 Host 面板點選「登出」。如果這台 Mac 執行過自己的本機服務，請核准 macOS 移除 Deskway Host 新增的根憑證。然後在瀏覽器的「我的裝置」中開啟這台 Mac 的頁面，從 ⋯ 選單中選擇「從帳號中移除」，退出 Deskway Host，再將 `Deskway.app` 從「應用程式」移到垃圾桶。若要一併清除設定，請刪除 `~/Library/Application Support/Deskway`。

<a name="building-from-source"></a>

## 從原始碼建置

在裝有 macOS 15 或更新版本的 Apple 晶片 Mac 上，安裝 [Rust](https://rustup.rs/)、Go、CMake 和 Apple 命令列開發工具（`xcode-select --install`），再執行：

```sh
./scripts/build-mac-host.sh --install          # build, install to /Applications and open it
./scripts/build-mac-host.sh --dmg              # bin/DeskwayHost-macos-arm64.dmg (Apple silicon only)
./scripts/build-mac-host.sh --universal-dmg    # bin/DeskwayHost-macos-universal.dmg (Apple silicon and Intel)
```

`--universal-dmg` 需要 Intel Rust 目標，安裝指令為 `rustup target add x86_64-apple-darwin`。再執行一次 `--install` 可原地更新已安裝的應用。

<a name="troubleshooting"></a>

## 故障排查

| 現象 | 檢查方法 |
|---|---|
| 瀏覽器中黑屏 | 為已安裝的 Deskway Host 開啟螢幕錄製權限，然後重新開啟應用 |
| 有畫面，滑鼠和鍵盤不可用 | 為 Deskway Host 開啟輔助使用權限 |
| 更新後權限已開，但仍提示缺少權限 | 在「系統設定」的兩個權限清單中移除 Deskway Host，再重新授權 |
| 「連不上伺服器」 | 確認伺服器位址可在這台 Mac 的 Safari 中開啟 |
| 從瀏覽器連線 | 在本機以目前的帳號密碼重新登入。 |
