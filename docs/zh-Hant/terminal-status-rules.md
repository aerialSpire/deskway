# 終端機狀態規則

[English](../terminal-status-rules.md) · [简体中文](../zh-Hans/terminal-status-rules.md) · 繁體中文 · [日本語](../ja/terminal-status-rules.md) · [Deutsch](../de/terminal-status-rules.md) · [Español](../es/terminal-status-rules.md) · [Português (Brasil)](../pt-BR/terminal-status-rules.md)

Deskway 會追蹤每個 Shell 的最近輸出、終端機響鈴和通知，支援 OSC 9 文字通知和 OSC 777 `notify;title;body`。控制端連線到終端機或本機終端機窗格取得焦點時，響鈴和通知會清除。

響鈴和通知只是提醒。「等候處理」篩選和跳到下一個等候終端機的快速鍵只包含需要輸入的終端機。Codex 提問後可能仍在執行，問題回答前該終端機也會列在「需關注」中。檢視終端機會把提醒和未讀結果標為已讀，但不會回答問題或核准要求。「需關注」依序列出正在等候的終端機、未讀的失敗和未讀的完成。點選數字可檢視所有電腦的清單，側邊欄和直向篩選依同樣規則只顯示所選電腦。

## 程式報告

主機會回應 [OSC 7501](https://www.superlogical.com/rex/docs/build/program-status) 查詢，直接從 PTY 輸出讀取應用程式名稱、狀態和受阻原因，無須比對處理程序。報告中的訊息和標題不會對外顯示，應用程式名稱不會改變按鍵處理方式。

- 若同時收到受阻和執行中的狀態，會優先顯示受阻狀態。子工作結束不代表上層工作已完成。
- 最上層工作的狀態回報（包括閒置狀態）在清除前決定工作狀態。Codex 執行期間，Deskway 仍會依據標題辨識待回答的問題。指定 ID 清除時，會一併移除該節點及其子節點。重設終端機會清除所有記錄。
- Done 表示本輪結束，Error 表示失敗。新的 Shell 提示字元（OSC 133 A）或最後一個符合規則的處理程序結束時，會清除執行狀態。未讀結果會保留到檢視或被新結果替換，閒置狀態不會清除最上層工作尚未讀取的結果。

Claude Code 2.1.295 及之後的版本需要收到查詢的回應。部分終端機複用器或 Windows ConPTY 版本可能會使程式收不到回應。

## 後備規則

程式沒有回報狀態時，可用 JSON 規則依標題、響鈴或通知判斷 `working`、`waiting` 或 `done`。規則檔只包含 JSON，不能執行指令。瀏覽器中的終端機和 Deskway Shell 會據此顯示執行圓環、完成標記或提醒標記，群組和終端機列上的標記請見[終端機群組](overview.md#terminal-groups)。

## 規則檔案

將 `*.json` 放入主機設定目錄的 `status-rules` 資料夾，重新啟動主機端後生效。

| 主機端 | 預設目錄 |
| --- | --- |
| Windows 服務 | `%ProgramData%\Deskway\status-rules` |
| Windows 獨立執行 | `%APPDATA%\Deskway\status-rules` |
| macOS | `~/Library/Application Support/Deskway/status-rules` |
| Linux | `$XDG_STATE_HOME/deskway/status-rules` 或 `~/.local/state/deskway/status-rules` |

如果設定了 `DESKWAY_HOME`，請使用 `$DESKWAY_HOME/status-rules`。建置時會嵌入 `host/status-rules/` 下的所有 JSON 檔案，新增內建規則只需在該目錄加入一個 JSON 檔案。使用者檔案依檔名順序載入，相同 `id` 會覆蓋內建規則。主機會略過無效的檔案，並在啟動時寫入記錄檔。

內建的 `claude-code` 和 `codex` 規則可以用本機驗證過的規則覆蓋。Deskway 讀取的是這些 CLI 本身發出的訊號：

- `claude-code` 可辨識標題中的旋轉符號、工作結束後的閒置標題，以及要求授權或輸入的通知。將 `preferredNotifChannel` 設為 `iterm2` 可開啟 OSC 9 通知。
- `codex` 可辨識執行中的標記、工作結束後的 `Agent turn complete` 通知、兩種 `Action Required` 標題，以及核准要求和提問通知。執行中的標記停止只會清除執行中狀態，不代表已完成。可在 Codex 中開啟 `tui.notifications`。

能否收到通知取決於程式和終端機焦點。

## 版本 1

下面的程式在編譯時更新標題，需要確認時傳送通知。

```json
{
  "version": 1,
  "id": "build-runner",
  "name": "Build Runner",
  "detect": { "process": ["build-runner"] },
  "states": [
    { "when": { "notice": { "contains_any": ["Approval required"] } }, "state": "waiting" },
    { "when": { "title": { "prefix_any": ["Build Runner compiling"] } }, "state": "working" },
    { "when": { "title": { "prefix_none": ["Build Runner compiling"] } }, "after": "working", "state": "done" }
  ]
}
```

- `id` 使用 1 到 64 個小寫英文字母、數字或連字元。`name` 最多 64 個字元。
- `detect.process` 最多可指定 32 個處理程序名稱，每個名稱最多 64 個字元。比對時會略過執行檔的副檔名，不區分大小寫。清單留空即可停用規則。
- Windows 會檢查終端機作業中仍在執行的處理程序，略過 Shell 本身。每次檢查只讀取一次處理程序快照。即使啟動程式已結束，仍能辨識子處理程序。macOS 和 Linux 則會檢查前景處理程序群組。最近十秒有輸出或規則正在生效時，最多每秒取樣一次。最後一個符合規則的處理程序結束後規則停止生效，未讀結果仍可保留。
- macOS 和 Linux 可在 `detect` 中用 `version_dir` 比對以版本號命名的程式。例如 `builder/versions/2.3.1` 填寫 `builder/versions`。取樣名稱必須與解析後的檔名一致。覆寫現有規則時，預設會沿用原本的版本目錄。
- `when` 中的 `title`（OSC 0/2）、`notice`（OSC 9/777）和 `bell`（`true` 或 `false`）必須同時滿足。每條通知只判斷一次，文字保留到提醒清除。
- 標題和通知可選 `prefix_any`、`contains_any` 或 `equals_any`，逐字比對，區分大小寫。每項最多 32 個字串，每串最多 64 個字元。
- 標題還可用 `prefix_none` 排除指定字首。`after` 限制前一狀態，例如僅在 `working` 後將停止轉動的標題判為完成。
- 每個檔案最多 256 KiB，最多 32 條 `states`。以第一條符合的規則決定狀態，可用 `working`、`waiting`、`done`、`error` 或 `idle`。等待原因 `reason` 可選 `permission`、`question` 或 `auth`。閒置時會清除標記，終端機列不再包含 `status`。
