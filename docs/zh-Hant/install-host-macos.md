# 在 macOS 上安裝 Deskway Host

[English](../install-host-macos.md) · [简体中文](../zh-Hans/install-host-macos.md) · 繁體中文

在需要遠端控制的 Mac 上安裝 Deskway Host。它會在選單列顯示圖示。在瀏覽器中開啟這台 Mac 的桌面，即可查看畫面、使用鍵盤和剪貼簿，並在桌面工作階段中傳送檔案。桌面控制需要螢幕錄製及輔助使用權限。也可以在電腦詳細資訊頁面開啟「終端」或「檔案」。登入 macOS 前，這台 Mac 會顯示為離線。

安裝前請準備：

- 配有 Apple 晶片或 Intel 處理器的 Mac，執行 macOS 15 或更新版本。發行版應用程式是通用二進位執行檔，兩種 Mac 使用同一安裝檔。
- Deskway 伺服器位址（例如 `https://desk.example.net`）和這台 Mac 所屬的 Deskway 帳號。架設方式請參閱[自行架設](self-hosting.md)。
- 已登入該帳號並獲核准的瀏覽器，用於核准這台 Mac。

<a name="1-download-and-install"></a>

## 1. 下載並安裝

1. 開啟 [Releases 頁面](https://github.com/aerialSpire/deskway/releases)，在最新版本的「Assets」中下載 `DeskwayHost-macos-universal.dmg`。同一區的 `deskway-macos-arm64` 和 `deskway-macos-x64` 是連接 AI 用戶端的程式。
2. 開啟 DMG，將 `Deskway.app` 拖到「應用程式」資料夾。
3. 從「應用程式」開啟 Deskway。圖示是白底三色 D。

發行版應用程式使用臨時簽章（ad-hoc），未經過 Apple 公證。如果 macOS 提示無法驗證此應用，開啟「系統設定」→「隱私與安全性」，在靠近底部的位置找到關於 Deskway 的提示，選擇「仍要開啟」。每個版本只需操作一次。

需要自行建置時，參閱[從原始碼建置](#building-from-source)。

<a name="2-grant-permissions"></a>

## 2. 授予權限

在選單列點選單色的 Deskway Host 圖示開啟面板。缺少必要權限時，狀態會顯示「需要 macOS 權限」。

1. 點選「授權螢幕錄製」，然後在開啟的「系統設定」頁面中為 Deskway Host 開啟權限。macOS 提示結束並重新開啟應用時，確認操作，或在面板中點選「重新啟動 Deskway」。
2. 點選「授權輔助使用」，然後在「系統設定」中為 Deskway Host 開啟權限。授權後遠端滑鼠和鍵盤才能控制這台 Mac。

面板會顯示「螢幕錄製已授權」或「輔助使用已授權」，直到兩項權限都已授予。如果關掉了請求，可在面板中選擇「開啟螢幕錄製設定」或「開啟輔助使用設定」。

若希望傳輸檔案或讓 AI 操作檔案時免去逐個資料夾授權，點選「開啟完整磁碟存取權設定」，為 Deskway Host 開啟這項可選權限。macOS 提示時選擇「結束並重新開啟」，或點選面板中的「重新啟動 Deskway」。

臨時簽章對應某一特定建置，因此更新後 macOS 可能再次要求授權。

<a name="3-sign-in-this-mac"></a>

## 3. 登入這台 Mac

1. 在「登入這台電腦」下填寫「伺服器位址」、「帳號」和「密碼」，再點選「登入」。
2. 在確認視窗中核對帳號與伺服器。只有在使用自己的帳號時才選擇「允許」。選擇「暫不」仍可登入，遠端存取會保持關閉。日後可在面板中選擇「允許遠端連線」。
3. 面板提示等待已登入的裝置核准，並顯示六位確認碼。在已核准的瀏覽器中處理「有新的電腦請求加入」請求，或在「我的裝置」中核准。確認碼一致時才核准。
4. 面板顯示「線上」後，這台 Mac 會出現在瀏覽器的電腦清單中。

如需連線[本機伺服器](self-hosting.md#local-mode)，在「在這個網路中找到」中選擇伺服器，即可填入「伺服器位址」。只有一個結果時會自動選取。也可以從本機伺服器的啟動記錄取得指紋，貼上完整的 `https://name.local:port#ca=<64 hex digits>` 位址。Host 會在自己的連線中使用驗證過的根憑證。如需在這台 Mac 的瀏覽器中開啟該伺服器，請按[憑證指南](self-hosting.md#local-mode)操作。

要在這台 Mac 上為區域網路提供服務，在登入頁面選擇「在這台電腦上執行本機服務」。如果已登入，開啟「進階」，選擇「在這台電腦上執行本機服務…」。選擇「執行本機服務」確認，再選擇「完成設定」。依照提示在登入鑰匙圈中將本機伺服器的根憑證設為 SSL 信任，在瀏覽器中設定管理員密碼。Host 會自動加入。執行本機服務時，「開機自動啟動」和「防止電腦睡眠」會保持開啟。

要清除本機伺服器檔案並讓 Host 退出，在停止對話框勾選「同時刪除本機服務的資料」，再選擇「停止並刪除」。檔案位於 `~/Library/Application Support/Deskway/local-server/`。

<a name="4-allow-the-devices-you-control-from"></a>

## 4. 允許控制這台 Mac 的裝置

新核准的 Mac 會信任帳號中已核准的裝置。如果用於存取這台 Mac 的瀏覽器尚未受到信任，需要在這台 Mac 上新增它。

- 裝置可以掃描 QR 碼時，在面板開啟「裝置授權管理」。在裝置頁面選擇「新增」（清單為空時選擇「新增裝置」），用該裝置掃描 QR 碼，再在該裝置上選擇「新增」。
- 裝置無法掃描 QR 碼時，在它的瀏覽器中開啟 Deskway，點選這台 Mac，選擇「請求控制」，再在 Mac 上選擇「允許」。

「裝置授權管理」頁面列出所有可控制這台 Mac 的裝置。

<a name="starting-at-login-and-staying-awake"></a>

## 登入時啟動與防止睡眠

完成設定後，「開機自動啟動」與「防止電腦睡眠」會自動開啟。

- 「開機自動啟動」在登入 macOS 後開啟 Deskway Host。如果面板顯示「登入項目待核准」，點選「在系統設定中核准登入項目」，並在「通用」→「登入項目與延伸功能」中允許 Deskway。
- 「防止電腦睡眠」在 Deskway Host 執行時阻止系統因閒置而進入睡眠。使用電池且電量低於 15% 時，Deskway 會撤銷該設定發出的請求，插上電源或電量回到 15% 及以上時重新請求。進行中的工作階段有各自的防止睡眠請求。工作階段之間螢幕仍可關閉，桌面工作階段會喚醒螢幕。

停止本機服務後，可以分別開關這兩項設定。在面板中登出也會移除登入項，並取消防止電腦睡眠。如果 macOS 拒絕移除登入項，選擇「重試關閉登入時自動啟動」。

Mac 筆記型電腦合蓋後會睡眠。macOS 的闔蓋模式需要外接電源、螢幕和鍵盤，以及滑鼠或觸控板。Deskway 無法變更 macOS 的這一行為。

<a name="using-a-mac-remotely"></a>

## 遠端使用 Mac

- 用遠端鍵盤的 Command 鍵輸入 Mac 快捷鍵，例如 ⌘C 和 ⌘V。
- Mac 有多個螢幕時，瀏覽器會顯示各螢幕的預覽，並可切換。
- 新版瀏覽器會在本機繪製指標，舊版瀏覽器則在影片中顯示指標。若要從影片中省略指標，請在啟動 Deskway Host 時設定環境變數 `DESKWAY_CAPTURE_CURSOR=0`。
- 要鎖定 Mac，在遠端鍵盤上傳送 Control-Command-Q。只要 macOS 使用者仍處於登入狀態且已授予權限，就可在遠端畫面中的鎖定畫面輸入 Mac 密碼。從 macOS 登出會關閉 Deskway Host。
- 剪貼簿共享預設關閉，可在工作階段工具列中開啟。開啟後，任意一端複製的文字、HTML 和圖片都可在另一端貼上。在 Mac 上複製的檔案可用「取到本機」取回。
- 「傳送檔案或圖片」支援雙向傳輸。發到 Mac 的檔案會進入「下載項目」→「Deskway」，並放入剪貼簿。macOS 可能在首次使用時詢問是否允許存取「下載項目」。
- 只要 macOS 提供可擷取的畫面，未接螢幕的 Mac 也可以遠端控制。
- 工作階段期間，Deskway Host 的選單和面板會出現在影片中。帶斷開按鈕的提示和畫面邊框仍會顯示在 Mac 本機。

設定及登入權杖存放在 `~/Library/Application Support/Deskway/host.json`。

普通 AI 指令使用 `$SHELL -lc`，未設定 `SHELL` 時用 `/bin/zsh -lc`。Deskway 會將互動式 shell 新增的目錄追加到 PATH。若登入設定重設 PATH，這些目錄會被清除。

<a name="terminal-and-files"></a>

## 終端機與檔案

「終端」回到上次離開的 shell，或在主目錄中開啟一個登入 shell。它使用 `$SHELL -l`，未設定 `SHELL` 時使用 `/bin/zsh -l`。「檔案」從主目錄開啟，可按 macOS 帳號的權限瀏覽、上傳和下載檔案。終端機和檔案均不需要螢幕錄製或輔助使用權限。macOS 禁止存取資料夾時，檔案瀏覽畫面會在該資料夾處顯示原因。Host 面板提供可選的「開啟完整磁碟存取權設定」。shell 使用 Deskway Host 的隱私權限，可能與 macOS「終端機」應用的權限不同。

在終端機畫面的工具列選擇「終端」，可傳回正在執行的 shell，也可選擇「新增終端機」。鎖定畫面或切換 macOS 使用者會結束目前終端機或檔案工作階段。保留的終端機仍會執行，傳回並解鎖 Mac 後，可從原頁面繼續中斷的傳輸。從 macOS 登出會結束主機和所有終端機。僅查看的主機不提供終端機和檔案功能。

在本機主機面板的「終端機」一欄點選「開啟」，即可開啟 Deskway Shell。用「+」新增分頁，透過設定中的快速鍵向右或向下分割窗格，拖曳分隔線即可調整大小。設定也可選擇已安裝的等寬字型、調整文字大小和變更快速鍵。其他裝置正在使用的窗格會顯示裝置名稱與「接管」。對方離開終端機後，原窗格會自動接回。連線中斷時，最多等待 60 秒。關閉視窗或關閉遠端存取後，shell 會繼續執行。

面板或 Deskway Shell 視窗開啟時，即使已最小化，Deskway 也會留在程式塢。

<a name="updating"></a>

## 更新

在選單列選單選「結束」退出 Deskway Host，下載新版本的 DMG，再替換「應用程式」中的 `Deskway.app`。macOS 可能再次請求權限。

<a name="uninstalling"></a>

## 解除安裝

如果這台 Mac 正在執行本機服務，先開啟停止對話框。要清除本機伺服器資料並讓 Mac 退出伺服器，勾選「同時刪除本機服務的資料」。預設保留 `~/Library/Application Support/Deskway/local-server/` 中的資料。

在 Host 面板點選「登出」。如果這台 Mac 執行過自己的本機服務，請核准 macOS 移除 Deskway Host 新增的根憑證。然後在瀏覽器中開啟這台 Mac 的 ⋯ 選單，選擇「從帳號中移除」，退出 Deskway Host，再將 `Deskway.app` 從「應用程式」移到垃圾桶。若要一併清除設定，請刪除 `~/Library/Application Support/Deskway`。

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
| 面板一直等待已登入的裝置核准 | 用已核准的瀏覽器在「我的裝置」中核准這台 Mac |
