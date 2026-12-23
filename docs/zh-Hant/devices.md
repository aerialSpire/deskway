# 裝置

[English](../devices.md) · [简体中文](../zh-Hans/devices.md) · 繁體中文

帳號下的裝置包含執行 Deskway Host 的電腦，以及由這些電腦連接的手機、平板與模擬器。使用者與 AI 用戶端看到的是同一份清單，每台裝置依各自的開關使用。

| 類型 | 加入方式 | 所屬主機 |
|---|---|---|
| 電腦（Windows、macOS、Linux） | Deskway Host 登入帳號 | 本身 |
| Android 手機或平板、Android 模擬器 | 電腦透過 ADB 連接 | 該電腦 |
| iPhone、iPad、iOS 模擬器 | 電腦透過 WebDriverAgent 連接 | 該電腦 |
| 安裝 Deskway App 的 Android 手機 | App 登入帳號 | 本身 |

每台裝置都有一組不透明的 ID。電腦沿用原本的 ID；電腦連接的裝置由該電腦產生 ID，不會對外顯示序號、UDID 或位址。同一支手機接到另一台電腦時，會是另一筆項目。

## 啟用裝置

電腦會回報它能連接的手機、平板與模擬器。這些裝置會出現在**我的裝置**，啟用前任何人都無法開啟。啟用本身不會授予任何權限，請接著設定存取權限。

伺服器預設每個帳號最多 10 台電腦、每台電腦最多啟用 32 台裝置（`deskway-server -max-hosts`、`-max-proxied`）。調低上限不會刪除既有項目，只是不再接受新的。

## 存取權限

每台裝置都有獨立的開關，由帳號的瀏覽器簽署，並由提供該裝置的電腦驗證：

| 設定 | 允許的操作 |
|---|---|
| 瀏覽器存取 | 帳號的瀏覽器開啟裝置畫面（電腦另含終端機與檔案） |
| AI 控制：僅檢視 | 截圖、等待畫面變化、讀取介面元素、視窗與 App 清單 |
| AI 控制：基本控制 | 僅檢視的所有操作，另加點按、點擊、手勢、按鍵、輸入、開啟與關閉 App |
| AI 控制：完整控制 | 基本控制的所有操作，另加指令、檔案、剪貼簿、安裝與移除 App、記錄檔、通知與開發工具 |
| 系統管理員權限 | AI 以系統管理員身分執行指令（僅限電腦） |

關閉開關或調低等級後，已開啟的工作階段會從下一次呼叫起套用。系統本身的授權依然有效：Android 與 iOS 的系統提示、macOS 的隱私權設定。在電腦上，AI 工具以執行 Deskway Host 的使用者權限運作，因此電腦上的完整控制可觸及該使用者能存取的一切。

裝置功能推出前設定的開關保留原本的範圍：當時已開啟的 AI 控制即為完整控制。

## 同一支手機的兩筆項目

手機安裝了 Deskway App，又同時透過 ADB 接到電腦時，會有兩筆項目。可在裝置詳細資料中將兩者連結，清單會標示為同一支手機，並可在兩者間切換。兩筆項目各自保有開關與 AI 操作記錄。

## 透過 ADB 連接 Android

電腦需安裝 Android SDK Platform-Tools（`adb`），並執行 ADB 服務（`adb start-server`）。Deskway 只使用已在執行的 ADB 服務，不會自行啟動。

- **USB**：在手機上開啟 USB 偵錯，連接後在手機上允許這台電腦。
- **無線偵錯**：依手機「無線偵錯」畫面的提示，先以 `adb pair HOST:PORT` 配對，再以 `adb connect HOST:PORT` 連線。
- **模擬器**：啟動後即會出現在清單中。

畫面由 scrcpy-server 5.2 提供，電腦第一次使用時會從 GitHub 上的 scrcpy 發行版本下載，並在使用前驗證 SHA-256。

| 顯示為 | 意思 | 處理方式 |
|---|---|---|
| 未授權 | 手機尚未允許這台電腦 | 解鎖手機並允許 USB 偵錯 |
| 離線 | ADB 與手機中斷連線 | 重新插拔傳輸線，或執行 `adb reconnect` |
| 失敗 | 手機沒有回應電腦 | 在電腦上執行 `adb devices -l` 檢查 |

## 操作記錄

每台電腦會保存 AI 用戶端在本機及其連接裝置上的操作記錄。每筆記錄都會註明目標裝置與連接方式。裝置詳細資料頁只顯示該裝置的記錄。

## 命令列

```sh
deskway devices                                   # 帳號下的裝置（JSON）
deskway call Pixel screenshot --save screen.jpg   # 將截圖存成檔案
deskway call Pixel app_install '{"path":"/home/me/app-debug.apk"}'
deskway call Pixel app_open '{"name":"com.example.app"}'
deskway call Pixel logs '{"lines":200,"filter":"example"}'
```

裝置可用 ID 指定；名稱沒有重複時也可用名稱。`deskway call` 呼叫失敗時結束代碼為 1，JSON 會說明原因。呼叫中的檔案路徑是裝置所屬主機上的路徑：APK 在其他地方建置時，請先由 AI 用戶端以 `copy_to` 複製到該主機。
