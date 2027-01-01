# 裝置

[English](../devices.md) · [简体中文](../zh-Hans/devices.md) · 繁體中文 · [日本語](../ja/devices.md) · [Deutsch](../de/devices.md) · [Español](../es/devices.md) · [Português (Brasil)](../pt-BR/devices.md)

帳號裡的裝置包括執行 Deyrion Host 的電腦，以及這些電腦帶入的手機、平板和模擬器。你和 AI 用戶端看到同一份清單，每台裝置依各自的開關使用。

| 類型 | 加入方式 | 所屬主機 |
|---|---|---|
| 電腦（Windows、macOS、Linux） | Deyrion Host 登入帳號 | 自己 |
| Android 手機或平板、Android 模擬器 | 電腦透過 ADB 連接 | 該電腦 |
| iPhone、iPad、iOS 模擬器 | 電腦透過 WebDriverAgent 連接 | 該電腦 |
| 安裝 Deyrion App 的 Android 手機或平板 | App 登入帳號 | 自己 |

每台裝置都有一組看不出來源的 ID。電腦沿用原有 ID；電腦帶入的裝置由該電腦產生 ID，不會透露序號、UDID 或位址。同一支手機接到另一台電腦時，會是另一筆項目。

<a name="turn-a-device-on"></a>

## 啟用裝置

電腦會回報找得到的手機、平板和模擬器，最多 64 台。它們列在「我的裝置」的「手機和平板」中，按下「啟用」之前誰都無法開啟。啟用本身不會給任何權限，啟用後請另外設定存取權限。

也可以讓電腦自動啟用新找到的裝置。開啟這台電腦的詳細資料頁，在「自動啟用新裝置」中勾選類型：手機、平板、Android 模擬器、iOS 模擬器。設定只對這台電腦有效，已經找到的裝置也適用。你停用過的裝置不會自動啟用，存取權限仍要另外開啟。電腦找到過裝置後，才會出現這項設定。

在裝置選單選擇「停用」，裝置就會離開工作區，它的存取設定、連結以及 Deyrion 頁面上的 AI 紀錄也會清除。只要電腦還找得到，就能再次啟用。

伺服器預設每個帳號最多 10 台電腦，每台電腦最多啟用 32 台裝置（`deskway-server -max-hosts`、`-max-proxied`）。調低上限不會移除現有項目，只是不再接受新的。

<a name="access"></a>

## 存取權限

每台裝置有自己的開關，由帳號的瀏覽器簽署，再由提供該裝置的電腦驗證。兩項設定都在裝置詳細資料頁，AI 控制也可以在「我的裝置」中裝置名稱旁邊修改。放寬 AI 權限時會先請你確認：

| 設定 | 允許的操作 |
|---|---|
| 「允許瀏覽器存取」 | 帳號的瀏覽器開啟裝置畫面（本身執行 Deyrion 的裝置還包括終端機和檔案） |
| 「允許 AI 控制」：「檢視」 | 截圖、等待畫面變化、讀取介面元素、視窗和應用程式清單 |
| 「基本」 | 「檢視」的所有操作，加上輕觸、點擊、手勢、按鍵、輸入、開啟和關閉應用程式 |
| 「完整」 | 「基本」的所有操作，加上指令、檔案、剪貼簿、安裝和解除安裝應用程式、日誌、通知和開發者工具；在 Windows 電腦和 Mac 上還能以管理員身分執行指令 |

電腦和安裝 Deyrion App 的手機預設允許帳號的瀏覽器存取，可以關閉。電腦帶入的裝置則要等你允許，之前誰都無法使用。

「允許瀏覽器存取」在裝置頁面關閉和重新開啟，不影響 AI 控制。「遠端存取」是電腦或手機本機上的另一個開關，關閉後瀏覽器和 AI 都無法存取，只能在本機重新開啟。任一開關關閉時，瀏覽器不會收到該裝置的畫面、負載、終端機清單和通知，裝置頁面會說明是哪個開關已關閉。

關閉開關或調低權限後，已開啟的工作階段從下一次呼叫起生效。系統本身的權限要求不變，例如 Android 和 iOS 的系統提示、macOS 的隱私設定。在電腦上，AI 工具以執行 Deyrion Host 的使用者身分執行，因此電腦上的「完整」可以動到該使用者能存取的一切。「基本」可以操作螢幕上的任何內容，包括終端機視窗。

在裝置功能推出前設定的開關維持原有範圍：當時已開啟的 AI 控制就是「完整」。

<a name="two-entries-of-one-phone"></a>

## 同一支手機的兩筆項目

手機安裝了 Deyrion App，又接到電腦上時，會有兩筆項目。接到兩台電腦上也一樣。要連結這兩筆，請開啟其中一筆的詳細資料頁，在「同一台裝置」中選擇另一筆。選好後，選單會多出兩項：

- 「優先使用這一項」把這筆設為首選。
- 「一項離線時自動切換」讓另一筆在首選離線時接手。未開啟時，離線項目的頁面會提議改用另一筆，由你決定。

兩筆各自保留 ID、開關和 AI 操作記錄。不論從哪一筆開啟，同一時間只有一個人能使用這支手機的螢幕。有人透過其中一筆使用手機時，AI 透過另一筆送出的輸入會遭拒絕，並傳回 `in_use`。

開啟「一項離線時自動切換」後，AI 用戶端用任一筆的名稱都會得到首選項目；首選離線時得到另一筆。ID 永遠只指那一筆。已送出的呼叫不會改由另一筆重送。

<a name="what-the-browser-offers"></a>

## 瀏覽器提供的功能

| 裝置 | 畫面和輸入 | 多指觸控 | 共用剪貼簿 | 傳送檔案和圖片到桌面 | 終端機和檔案 |
|---|---|---|---|---|---|
| 有螢幕的電腦 | 有 | 無 | 有 | 有 | 有 |
| 透過 ADB 的 Android | 有 | 有 | 僅文字 | 無 | 無 |
| iPhone、iPad、iOS 模擬器 | 有 | 有 | 無 | 無 | 無 |
| Deyrion Android App | 有 | 有 | 無 | 無 | 有，需在手機上允許「檔案」 |

AI 用戶端能用的功能更多，各裝置支援的工具請參閱 [AI 用戶端](ai-clients.md#tools)。

<a name="look-into-a-device"></a>

## 查看裝置內部

這些檢視在畫面之外顯示裝置上的內容，裝置支援時才會出現。

| 檢視 | 顯示內容 | 可執行的操作 | 適用裝置 |
|---|---|---|---|
| 「App」 | 已安裝的應用程式；電腦上還包括執行中的程式 | 開啟、結束；手機上還能解除安裝 | 所有有螢幕的裝置 |
| 「介面元素」 | 視窗裡的元素，以及類型、值和位置；選取的元素會在畫面上框出 | 按下、聚焦、設定值、切換、選取、展開、收合 | 所有有螢幕的裝置 |
| 「日誌」 | 系統日誌的最新內容 | 篩選、暫停 | 透過 ADB 的 Android、模擬器 |
| 「通知」 | 手機目前顯示的通知 | 回覆 | Deyrion Android App |

- **手機和模擬器**：在畫面工具列按「裝置工具」，面板會開在畫面旁邊，視窗較窄時開在下方。按面板中的「單獨開啟」，可以把檢視放到獨立的位置。
- **任何裝置**：在工作區開啟裝置選單，選擇要看的檢視。

電腦的這些檢視和終端機、檔案一樣，要先解鎖工作區。要操作裝置，請在同一頁面保持該裝置的桌面開啟。

<a name="while-an-ai-client-works"></a>

## AI 用戶端操作時

- 畫面上會標示 AI 用戶端點擊、拖曳的位置，以及正在操作的元素。標示只畫在你的瀏覽器裡，不會出現在截圖或錄影中。
- 畫面工具列和裝置詳細資料頁的 AI 卡片會顯示用戶端名稱。按名稱可選擇「暫停」、「繼續」或「結束工作階段」。暫停後用戶端仍保持連線，但對這台電腦及其帶入裝置的呼叫都會遭拒絕，直到你選擇繼續。結束工作階段後，只要 AI 控制還開著，用戶端就能重新連線。

<a name="android-over-adb"></a>

## 透過 ADB 連接 Android

電腦透過 ADB 伺服器連接 Android 裝置。已有 ADB 伺服器在執行時，Deyrion 會直接使用。沒有的話，用以下任一方式安裝 `adb`：

- 執行 `deskway-host android setup --install-adb --accept-sdk-license`，把 Google 的 Platform-Tools 下載到 Deyrion 自己的資料夾。加上這個選項代表你接受 [Google 的條款](https://developer.android.com/studio/terms)。之後沒有 ADB 伺服器執行時，Deyrion 會自動啟動它。Google 沒有提供 ARM64 Linux 版本，請安裝發行版的 `adb` 套件。
- 使用現有的 `adb`，每次開機後執行 `adb start-server`。不是由 Deyrion 安裝的 `adb`，Deyrion 不會啟動。

接著連接裝置：

- **USB**：在手機上開啟 USB 偵錯，接上後在手機上允許這台電腦。
- **無線偵錯**：先用 `deskway-host android pair HOST:PORT CODE` 配對一次，再用 `deskway-host android connect HOST:PORT` 連線。配對碼和兩個位址都在手機的「無線偵錯」頁面。中斷時執行 `deskway-host android disconnect HOST:PORT`。
- **模擬器**：啟動後就會出現在清單中。

同時用 USB 和無線偵錯連接的手機只算一台裝置。`deskway-host android status` 會列出找到的裝置。這些指令由電腦前的人執行，AI 工具無法執行。

| 顯示為 | 意思 | 處理方式 |
|---|---|---|
| 需要授權 | 手機還沒有允許這台電腦 | 解鎖手機並允許 USB 偵錯 |
| 離線 | ADB 與手機失去連線 | 重新插上連接線，或執行 `adb reconnect` |
| 無法連線 | 手機沒有回應電腦 | 在電腦上執行 `adb devices -l` 檢查 |
| 無法與其他裝置區分 | 手機沒有提供序號，或序號與另一支已連接的手機相同 | 每次只接其中一支 |

沒有對應按鍵的文字（例如中文或帶重音的字母）會經由手機的剪貼簿輸入，並留在剪貼簿裡。

<a name="ios-over-webdriveragent"></a>

## 透過 WebDriverAgent 連接 iOS

iPhone、iPad 和 iOS 模擬器透過 WebDriverAgent 連接。有人開啟裝置或 AI 使用裝置時啟動，最後一次使用約一分鐘後停止。

- **模擬器**需要裝有 Xcode 的 Mac。啟動中的模擬器會自動出現。第一次使用時要建置 WebDriverAgent，需要幾分鐘。
- **Mac 上的實機**還需要你的 Apple 開發團隊。用 USB 連接，點一下「信任」，開啟「開發者模式」，然後執行一次：

  ```sh
  deskway-host ios setup --team TEAM_ID --bundle-prefix com.example.deskway
  ```

  這個指令會用你的團隊建置並簽署 WebDriverAgent，並在每台已連接的裝置上啟動一次。使用免費 Apple 帳號時，簽章 7 天後到期，再次開啟裝置就會更新。
- **Windows 或 Linux 上的實機**需要先在 Mac 上簽署並裝好 WebDriverAgent，並在這台電腦上安裝 go-ios。請傳入簽署時使用的 bundle 前置字串：

  ```sh
  deskway-host ios setup --go-ios --bundle-prefix com.example.deskway
  ```

  Windows 還需要「Apple 裝置」App 或 iTunes，Linux 還需要 `usbmuxd` 套件。

`deskway-host ios status` 會列出找到的裝置，`deskway-host ios diagnose` 會說明要修正什麼。已連接但還沒執行過 WebDriverAgent 的實機，這兩個指令都會啟動它一次。完成這一步後才能開啟實機。

| 顯示為 | 意思 | 處理方式 |
|---|---|---|
| 需要授權 | 裝置還沒有信任這台電腦 | 解鎖裝置，用 USB 連接並點一下「信任」 |
| 需要設定 | 缺少簽署、開發者模式或第一次檢查 | 執行 `deskway-host ios diagnose` |
| 離線 | 裝置未連接 | 重新插上連接線 |
| 無法連線 | 模擬器沒有畫面 | 在「模擬器」App 中檢查 |

與電腦或 Android 手機不同的地方：

- 觸控要等手指放開才會在裝置上執行，所以拖曳結束後才看得到效果。
- 檔案、日誌和剪貼簿的 AI 工具只適用於模擬器。檔案路徑以 App 開頭：`/<bundle id>/…` 是該 App 的資料夾，例如 `/com.example.app/Documents`。
- 在 Mac 上，macOS 允許 Deyrion Host 使用相機時，實機畫面經由 USB 傳送，因為 macOS 把它當成相機。否則由 WebDriverAgent 傳送，畫格率較低。
- WebDriverAgent 沒有登入機制。它只監聽本機回送位址，網路上的其他裝置無法連到。但在它執行期間，這台電腦上的任何程式都能透過它控制裝置。

<a name="the-deskway-app-for-android"></a>

## Deyrion Android App

App 讓 Android 11 以上的手機成為獨立的主機，不需要 root、ADB 或電腦。

1. 從 [Releases](https://github.com/aerialSpire/deyrion/releases) 下載 `Deskway-android-unsigned.apk`，依照[簽署說明](../../android/README.md#sign-a-release)用自己的金鑰簽署。Android 只能安裝簽署過的 App。請保管好金鑰，更新時必須使用同一把。
2. 在手機上安裝簽署後的 APK 並開啟。
3. 用帳號名稱和密碼登入你自己的 Deyrion 伺服器。
4. 核對帳號與伺服器。選擇「允許遠端存取」即可開放連線。選擇「暫不允許」會保持登入，遠端存取仍然關閉。之後可隨時切換「遠端存取」。如果應用程式無法確認設定，主機會保持停止。可直接重試或選擇「暫不允許」，無需重新登入。再依需要允許以下功能：

| App 中的名稱 | Android 權限 | 用途 |
|---|---|---|
| 「操控」 | Deyrion 無障礙服務 | 來自瀏覽器和 AI 用戶端的輸入、截圖、讀取介面元素、開啟 App |
| 「即時畫面」 | 螢幕錄影，每次開始時 Android 都會詢問 | 在瀏覽器查看即時畫面 |
| 「通知」 | 通知存取權 | 列出、回覆及清除通知 |
| 「檔案」 | 所有檔案的存取權 | 在瀏覽器的檔案和終端機中，以及透過 AI 用戶端使用手機裡的相片、下載內容、文件和其他檔案 |

允許即時畫面期間，瀏覽器才會顯示螢幕；開啟操控期間，瀏覽器才能輸入。

如果 App 原本正在執行並且已開啟遠端存取，更新 App 後，或手機重新開機並解鎖一次後，App 會自動恢復連線，但需要再次允許即時畫面。

遠端開啟手機畫面時會自動點亮螢幕，並在畫面開啟期間保持亮著；AI 工具查看或操作螢幕時也會點亮，持續一分鐘。檔案和終端機不需要點亮螢幕。

App 無法略過密碼、PIN 碼或圖形鎖：手機鎖定後，需要有人在手機上解鎖；在較新的 Android 上（從 Android 15 的一次更新開始），鎖定也會結束**即時畫面**。如果手機固定放在一處，並且要在無人看管時使用，請關閉螢幕鎖定密碼。關閉後，拿到手機的人都能直接使用。App 中的**不設螢幕鎖定密碼**會顯示目前的設定，並可開啟對應的設定頁面。

小米、Redmi 和 POCO 手機還會擋下 App 開啟其他 App，而且沒有任何提示。要使用 `app_open`，請在手機設定的 App 權限裡，允許 Deyrion 在背景執行時開啟新視窗。

Android 不允許 App 執行以下操作，所以 Deyrion App 做不到：

- 讀取剪貼簿、結束其他 App、安裝或解除安裝 App、讀取系統日誌。需要這些功能時，請透過 ADB 把手機接到電腦。
- 顯示鎖定畫面和受 App 保護的畫面。這些畫面在瀏覽器中是黑色，AI 截圖會遭拒絕。
- 在其他 App 中按下所有按鍵。文字、編輯鍵和手機本身的按鍵可以使用；按鍵無法執行時，AI 工具會傳回錯誤。Android 13 以上支援的按鍵較多。

允許「檔案」後，檔案工具會開啟手機的共用儲存空間（`/storage/emulated/0`，也就是 `/sdcard`），AI 用戶端可以從 `device_info` 得知這個資料夾。終端機和指令以 App 本身的權限執行，同樣能存取。沒有允許時，只能使用 App 自己的資料夾。其他 App 的私有資料（例如通訊軟體的聊天記錄）以及 `Android/data`、`Android/obb`，Android 一律不開放。

<a name="a-linux-computers-virtual-desktop"></a>

## Linux 電腦的虛擬桌面

Linux 電腦提供終端機和檔案。用 `install-linux-desktop.sh` [安裝選用的虛擬桌面](install-host-linux.md#virtual-desktop-optional)後，還會有螢幕，用法和其他有螢幕的電腦相同，開關也一樣。

- **何時啟動**：有人開啟螢幕，或 AI 用戶端開啟應用程式、送出輸入時啟動。「我的裝置」的預覽、截圖和其他唯讀的 AI 工具不會啟動已停止的桌面。沒有人連線時，桌面和其中的應用程式會繼續執行。
- **桌面上有什麼**：Dock 上有終端機、檔案管理員、Firefox 和文字編輯器。可以搜尋應用程式和視窗（**Super+空白鍵**），也可以使用拼音輸入（**Ctrl+空白鍵**）。
- **顯示在哪裡**：只顯示在 Deyrion 裡，其中的程式不會出現在電腦自己的桌面上。
- **AI 工具**：螢幕工具、剪貼簿、`windows`、`window_act`、`app_list`、`app_open`、`app_quit`、`ui_tree` 和 `ui_act`。程式透過 AT-SPI 描述自己的控制項，GTK、Qt 和 Firefox 都支援。遇到不支援的程式，`ui_tree` 會說明，AI 用戶端會改用截圖操作。
- **多人觀看**：開啟 `desktop adaptive on` 後，螢幕大小會跟著正在控制它的瀏覽器。其他觀看者不會改變螢幕大小。

<a name="optional-components"></a>

## 選用元件

Deyrion Host 不包含這些元件。第一次需要或執行對應指令時，它會從發行者下載，並核對 Deyrion 中記錄的 SHA-256。不相符的下載會刪除，不會使用。下載遵循電腦的 Proxy 設定（`HTTPS_PROXY`）。

| 元件 | 用途 | 檢查 | 安裝或修復 |
|---|---|---|---|
| scrcpy-server 5.2 | 透過 ADB 的 Android 裝置畫面 | `deskway-host android status` | `deskway-host android setup` |
| Platform-Tools（`adb`）37.0.3 | 電腦沒有 ADB 伺服器時使用 | `deskway-host android status` | `deskway-host android setup --install-adb --accept-sdk-license` |
| WebDriverAgent 16.15.3（原始碼） | 在 Mac 上連接 iPhone、iPad 和模擬器 | `deskway-host ios diagnose` | 帶上開發團隊執行 `deskway-host ios setup`，或第一次使用模擬器時自動安裝 |
| go-ios 1.3.2 | 在 Windows 和 Linux 上連接 iPhone 和 iPad | `deskway-host ios status` | 帶上 bundle 前置字串執行 `deskway-host ios setup --go-ios` |
| Linux 桌面套件 | 虛擬桌面 | `deskway-host desktop diagnose` | `sudo sh install-linux-desktop.sh`，然後重新啟動服務 |
| Cisco OpenH264 2.7.0 | 虛擬桌面的畫面編碼 | `deskway-host desktop diagnose` | 啟動桌面 |

scrcpy-server 和 OpenH264 每次使用前都會再次核對，不相符時會重新下載。Platform-Tools、go-ios 和 WebDriverAgent 在解壓縮前核對。要修復它們，請在 Deyrion Host 的資料夾中刪除已解壓縮的資料夾（Platform-Tools 在 `android`，另外兩個在 `ios`），再執行一次對應指令。

<a name="records"></a>

## 操作紀錄

每台電腦會保存 AI 用戶端在本機及其帶入裝置上的操作紀錄。每筆紀錄註明是哪台裝置，以及經由什麼方式連接。裝置詳細資料頁的「AI 操作記錄」只顯示該裝置的紀錄。

<a name="from-the-command-line"></a>

## 命令列

`deskway` 是 [AI 用戶端程式](ai-clients.md)。下面的例子在一台電腦上建置 App，再到手機 `Pixel` 上試用。手機接在名為 `Mac mini` 的電腦上。`deskway devices` 的 `host` 會列出裝置所屬的主機。

```sh
# 在執行 deskway 的電腦上：APK 在這裡建置。
./gradlew assembleDebug

deskway devices                                     # 帳號裡的裝置（JSON）

# 從這台電腦複製到手機所連接的電腦。
deskway copy-to "Mac mini" "$PWD/app/build/outputs/apk/debug/app-debug.apk" /Users/me/app-debug.apk

deskway install Pixel /Users/me/app-debug.apk       # Mac mini 上的路徑，不是手機上的
deskway open Pixel com.example.app                  # app_list 列出的套件名稱
deskway call Pixel logs '{"lines":200,"filter":"example"}'
deskway screenshot Pixel screen.jpg                 # 存在這台電腦上
```

| 指令中的路徑 | 指哪台機器上的路徑 |
|---|---|
| `copy-to DEVICE FROM TO` | `FROM` 在執行 `deskway` 的電腦上，`TO` 在指定的裝置上 |
| `copy-from DEVICE FROM TO` | `FROM` 在指定的裝置上，`TO` 在執行 `deskway` 的電腦上 |
| `install DEVICE PATH` | 在提供該裝置的電腦上，而且必須是它自己的磁碟 |
| `screenshot DEVICE FILE`、`call … --save FILE` | 在執行 `deskway` 的電腦上 |
| `run` 和 `fs_*` 工具 | 在指定的裝置上 |

安裝 App 時，手機和提供檔案的電腦都需要「完整」權限。

裝置可以用 ID 指定；名稱沒有重複時也可以用名稱。呼叫失敗時指令的結束代碼為 1，JSON 會寫明原因。其他指令請參閱 [AI 用戶端](ai-clients.md#commands)。
