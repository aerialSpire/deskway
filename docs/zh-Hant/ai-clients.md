# AI 用戶端

[English](../ai-clients.md) · [简体中文](../zh-Hans/ai-clients.md) · 繁體中文 · [日本語](../ja/ai-clients.md) · [Deutsch](../de/ai-clients.md) · [Español](../es/ai-clients.md) · [Português (Brasil)](../pt-BR/ai-clients.md)

Deskway 透過[模型上下文協議](https://modelcontextprotocol.io)（MCP）向 AI 用戶端提供操作[裝置](devices.md)的工具。裝置包括電腦、手機、平板和模擬器。AI 可以查看螢幕、操作滑鼠、鍵盤和觸控、執行指令、讀寫檔案，以及開啟或結束應用程式。支援 Claude Code、Codex、ChatGPT 及其他支援 MCP 的 AI 用戶端。

開啟「我的裝置」→「新增 AI 用戶端」，選擇 AI 應用程式的連線方式。

| 連線方式 | Deskway 在哪裡執行 | 複製按鈕 |
|---|---|---|
| 「本機安裝」（MCP 透過 stdio 傳輸） | 在執行 AI 用戶端的電腦上安裝 `deskway`。它會以帳號中一部裝置的身分登入。 | 「複製安裝提示詞」 |
| 「遠端連線」（MCP 透過 HTTPS 傳輸） | 你的 Deskway 伺服器會依照用戶端設定檔執行程式。支援遠端 MCP 的 AI 應用程式可透過 HTTPS 直接連線。 | 「複製 MCP 位址」 |

Codex 支援這兩種方式。

<a name="safeguards"></a>

## 權限管控

變更密碼會撤銷本機及遠端 AI 用戶端的授權。以新密碼登入後，重新核准用戶端。電腦會檢查用戶端的授權，以及所呼叫裝置的存取權限。

本機 AI 用戶端用自己的裝置金鑰登入。在已登入的瀏覽器輸入用戶端顯示的 16 字元確認碼，再核准請求。點選「複製安裝提示詞」後，伺服器只在接下來的 10 分鐘內接受新的本機 AI 登入。遠端應用程式使用下文所述的瀏覽器授權流程。

每台裝置預設關閉 AI 控制。核准 AI 用戶端後，還需要為各台裝置選擇 AI 權限：在「我的裝置」中裝置名稱旁邊，或在裝置詳細資料頁 AI 卡片的「允許 AI 控制」中選擇。它決定 AI 用戶端能做什麼：「檢視」、「基本」或「完整」（[各級允許的操作](devices.md#access)）。每次呼叫都會依此檢查，已開啟的工作階段也一樣。一台電腦可同時接受八個 AI 裝置。可在主機面板中中斷個別 AI 工作階段，也可停止所有 AI 控制。每台電腦都會記錄 AI 呼叫的工具及結果，包括對它帶入的手機和模擬器的呼叫。可在裝置詳細資料頁查看，也可用 `audit_read` 工具讀取。

電腦的「完整」包含管理員權限，選擇時會先請你確認。原本是「完整」但沒有管理員權限的電腦，再選一次「完整」即可取得。在 Windows 上，已登入的系統使用者必須是管理員。在 Mac 上，每次使用時都需要有人在 Mac 上確認。Linux 主機以執行主機服務的使用者身分執行指令和檔案操作，不允許提權。Linux 上的 `run` 和帶指令的 `proc_start` 使用 `$SHELL -lc`。互動式 `proc_start` 使用 `$SHELL -l`。未設定 `SHELL` 時預設使用 `/bin/sh`。執行指令時，Deskway 會將主機使用者的互動式 shell 新增的目錄追加到 PATH。Debian 等系統的登入設定若重設 PATH，這些目錄會被清除。

<a name="requirements"></a>

## 使用條件

- 本機連線時，執行 AI 的電腦須使用 Windows（x64 或 ARM64）、macOS（Apple 晶片或 Intel）或 Linux（x64 或 ARM64）。Linux 發行版程式需要 glibc 2.35 或更新版本、OpenSSL 3.0 和 CA 憑證。Debian 12 和 Ubuntu 22.04 及更新版本可提供這些依賴。請用自己的使用者帳號執行 `deskway`。
- 伺服器可提供與 AI 所在電腦相符的 `deskway` 程式。Linux 發行套件已包含這些程式。管理員也可按[自行架設第 5 步](self-hosting.md#5-ai-client-programs)手動提供。
- 遠端電腦須執行目前版本的 Deskway Host。版本過舊時會顯示「Deskway Host 版本過舊，更新後即可使用 AI 控制。」

<a name="connect-an-ai-client-with-a-local-install"></a>

## 透過本機安裝連接 AI 用戶端

1. 在瀏覽器中開啟「我的裝置」，選擇「新增 AI 用戶端」。
2. 點選「複製安裝提示詞」，把提示詞貼到 AI 用戶端。接下來 10 分鐘內可以發起新的本機 AI 登入。
3. AI 用戶端依照提示詞操作。它從你的伺服器下載適用系統的 `deskway` 程式，驗證 SHA-256 後執行 `deskway login`。該指令會顯示確認碼。隨後，用戶端將 `deskway mcp` 新增為 MCP 伺服器。
4. 瀏覽器顯示「AI 用戶端「Claude Code」請求加入」等加入請求時，輸入 AI 用戶端顯示的確認碼，相符後即可核准。
5. 在「我的裝置」中，為 AI 可以使用的每台裝置選擇 AI 權限，選項在裝置名稱旁邊。

連線成功後，用戶端會在「我的裝置」中標示為「本機 AI 用戶端」。若要手動設定，選擇「本機安裝」，展開「不用提示詞，手動接入」。這裡會列出各系統的下載連結和下文所述的指令。

<a name="connect-a-remote-application"></a>

## 連接遠端應用程式

1. 開啟「我的裝置」→「新增 AI 用戶端」→「遠端連線」，點選「複製 MCP 位址」。請保留這個以 `/mcp` 結尾的 HTTPS 位址，供日後連線使用。
2. 將位址填入 AI 應用程式，從應用程式發起連線。應用程式會在瀏覽器中開啟 Deskway 的核准頁面，僅供這次登入使用。
3. 在發起連線的電腦上，使用已登入 Deskway 的瀏覽器開啟核准頁面。核對「應用程式名稱」和「回呼位址」，再點選「核准」。如果頁面在未登入的瀏覽器中開啟，點選「複製頁面連結」，再用同一台電腦上已登入的瀏覽器開啟。點選「取消」可拒絕授權。

如果回呼位址是 `127.0.0.1:3123` 或 `[::1]:3123` 這類回送位址，瀏覽器會把核准結果送回同一台電腦上的程式。請只在發起連線的那台電腦上核准。

每個經核准的應用程式在「我的裝置」中只有一個「遠端應用程式 · HTTPS」項目，即使你在多部裝置上登入該程式也是如此。開啟該項目的選單，選擇「移除」，即可結束該程式的所有登入。每個帳號最多可連接 32 個遠端應用程式。伺服器設定請參閱[自行架設](self-hosting.md#remote-mcp)。

<a name="connection-progress-and-diagnostics"></a>

### 連線進度與診斷資訊

開啟「我的裝置」→「新增 AI 用戶端」→「遠端連線」，在「連線進度」中查看 Deskway 為你的帳號記錄的最近一次連線。已登入的瀏覽器開啟有效的核准頁面時，Deskway 就會開始記錄。

| 進度 | Deskway 記錄的事件 |
|---|---|
| 等待核准 | 已登入的瀏覽器開啟了核准頁面。 |
| 已核准 | Deskway 簽發了有效期限為 2 分鐘的登入碼。 |
| 登入碼已過期 | Deskway 已簽發登入碼，但應用程式未在期限內用它換取權杖。 |
| 已登入 | 應用程式已用登入碼換取權杖。 |
| 已連線 | Deskway 收到該應用程式送到 `/mcp` 的第一個通過驗證的要求。 |
| 已取消、失敗或要求已過期 | 核准遭取消、傳回錯誤，或核准要求已過期。 |

Deskway 無法判斷瀏覽器在哪台電腦上開啟、是否有程式在監聽回呼，或應用程式是否探索到工具。進度紀錄存放在伺服器的記憶體中，重新啟動後會清空。

點選「複製診斷資訊」可複製 Deskway 的來源位址和 MCP 位址、連線階段、應用程式名稱、用戶端和瀏覽器的使用者代理、可取得的錯誤碼和說明、回呼的主機名稱和連接埠、回呼是否使用回送位址，以及 UTC 時間戳記。診斷資訊會省略核准連結、要求金鑰、回呼路徑和查詢參數、授權碼、OAuth 狀態值、權杖、Cookie、裝置金鑰和帳號密碼。

OAuth 錯誤可能附有 `error_description`，說明原因和需要檢查的項目。例如，`invalid_request` 可能指出要求重複送出了 `resource`。

<a name="client-setup-notes"></a>

### 用戶端設定說明

- **Codex（本機安裝）**。安裝 `deskway` 並登入 Deskway 後，執行 `codex mcp add deskway -- /full/path/to/deskway mcp`。
- **Codex（遠端連線）**。執行 `codex mcp add deskway --url https://desk.example.net/mcp`。若要重新發起登入，執行 `codex mcp login deskway`。
- **Claude Code（遠端連線）**。執行 `claude mcp add --transport http deskway https://desk.example.net/mcp`。
- **ChatGPT 網頁版**。使用 MCP 位址和 OAuth 新增自訂連接器或應用程式。如果需要選擇註冊方式，請選擇動態用戶端註冊（DCR）。Deskway 目前尚未支援 ChatGPT 的用戶端中繼資料文件（CIMD）。

<a name="manual-setup"></a>

## 手動設定

在「新增 AI 用戶端」中選擇「本機安裝」，展開「不用提示詞，手動接入」。從伺服器下載適用於目前系統的檔案，並驗證 SHA-256。將檔案存到使用者資料夾，命名為 `deskway`（Windows 上為 `deskway.exe`）。在 macOS 和 Linux 上，執行 `chmod +x /full/path/to/deskway` 將檔案設為可執行。點選「複製安裝提示詞」後，請在 10 分鐘內用完整路徑執行登入指令。

```sh
/full/path/to/deskway login --server https://desk.example.net --user me --name "Local AI client"
```

指令會輸出確認碼後結束。在瀏覽器輸入確認碼並核准請求，接著執行 `/full/path/to/deskway login --wait`，核准後它就會結束。然後在應用的 MCP 設定中加入 `deskway mcp`，使用完整路徑。

```json
{ "command": "/full/path/to/deskway", "args": ["mcp"] }
```

執行 `deskway devices` 檢查設定。它會列出該帳號的裝置，以及每台裝置是否開啟 AI 控制和對應的權限等級。

<a name="commands"></a>

## 指令

| 指令 | 用途 |
|---|---|
| `deskway login URL --user NAME [--name NAME]` | 登入此電腦。使用[本機伺服器](self-hosting.md#local-mode)時請傳入含憑證指紋的完整位址。登入需在瀏覽器中核准。 |
| `deskway logout [--forget]` | 登出。`--forget` 也會刪除裝置金鑰。 |
| `deskway mcp` | 由 AI 用戶端啟動的 MCP 伺服器，使用 stdio。 |
| `deskway gateway --listen IP:PORT` | 在回送位址上透過 HTTP 向遠端 AI 用戶端提供 MCP。 |
| `deskway gateway --listen unix:PATH` | 在 Linux 和 macOS 上透過私有 Unix 套接字提供 HTTP MCP。 |
| `deskway devices` | 以 JSON 列出帳號的裝置：類型、所屬主機、存取權限、AI 權限等級，以及缺少的工具。 |
| `deskway call DEVICE TOOL [JSON] [--save FILE]` | 以 AI 用戶端的方式呼叫一次工具。`--save` 把截圖存成檔案。 |
| `deskway screenshot DEVICE FILE` | 儲存截圖。 |
| `deskway run DEVICE COMMAND` | 執行指令。 |
| `deskway open DEVICE APP` | 開啟應用程式。 |
| `deskway install DEVICE PATH` | 在手機或模擬器上安裝 App。 |
| `deskway type DEVICE TEXT`、`deskway key DEVICE KEYS` | 輸入文字或按鍵。 |
| `deskway copy-to DEVICE FROM TO`、`deskway copy-from DEVICE FROM TO` | 將檔案複製到裝置，或從裝置複製出來。 |

裝置指令是 `deskway call` 的簡寫，呼叫失敗時結束代碼為 1。以手機為例的完整流程，以及每個路徑指哪台機器，請參閱[裝置](devices.md#from-the-command-line)。

預設情況下，使用同一個 Deskway 設定的 AI 用戶端會共用一個代理，並對每台正在使用的電腦共用一條連線。以 `--own-proxy` 啟動的閘道器使用自己的代理和連線。

`deskway` 在 Windows 上將登入資訊保存在 `%LOCALAPPDATA%\Deskway\cli`，在 macOS 上保存在 `~/Library/Application Support/Deskway/cli`。在 Linux 上，若 `XDG_STATE_HOME` 是絕對路徑，則使用 `$XDG_STATE_HOME/deskway/cli`，否則使用 `~/.local/state/deskway/cli`。可透過 `DESKWAY_CLI_HOME` 指定其他目錄。在 Linux 上，狀態目錄權限為 `0700`，儲存未封裝裝置金鑰的 `device.json` 權限為 `0600`。

<a name="serve-mcp-over-http"></a>

## 透過 HTTP 提供 MCP

需要讓遠端 MCP 用戶端透過 HTTPS 連線時，可執行閘道器。先讓 `deskway` 登入並獲核准，再用同一使用者和同一設定啟動閘道器。

```sh
deskway gateway --listen 127.0.0.1:8765
```

閘道器在 `http://127.0.0.1:8765/mcp` 提供 Streamable HTTP，也可監聽 `[::1]`。任何本機程序都可存取監聽位址。開放遠端存取前，在閘道器前面架設提供身分驗證的 HTTPS 伺服器，在轉發前把請求體限制為 2 MiB。任何能存取閘道器的人都能以該已核准的 Deskway AI 用戶端身分操作。如果前端伺服器會保留公開的 Host 標頭，請設定 `--public-host mcp.example.net`，若 HTTPS 使用非預設連接埠也要寫上。請求若帶 Origin 標頭，其來源必須與請求的本機 HTTP 位址或所設定的公開 HTTPS 位址相符。

在 Linux 和 macOS 上，同一使用者執行的監督程式可透過 Unix 套接字連線。

```sh
mkdir -m 700 "$HOME/deskway-gateway"
deskway gateway --listen "unix:$HOME/deskway-gateway/mcp.sock" --own-proxy
```

套接字應使用絕對路徑。上級目錄須已存在、屬於閘道器使用者，且沒有授予組或其他使用者權限。在 macOS 上，該目錄也不能有延伸功能存取控制清單。閘道器以 `0600` 權限建立套接字。透過套接字向 `/mcp` 傳送 HTTP 請求。存取由 Unix 權限控制，該監聽介面不檢查 `Host` 和 `Origin`。Windows 不支援 `unix:` 形式。

指定 `--own-proxy` 後，閘道器在同一程序內執行自己的代理。監督程式必須透過 stdin 管道啟動閘道器，並在閘道器需要執行期間保持唯一的寫入端開啟。關閉管道或退出會停止閘道器。在 Unix 上，`SIGTERM` 和 `SIGINT` 也會停止閘道器。正常退出時閘道器會移除套接字。套接字路徑已存在時啟動失敗。遇到 `SIGKILL` 等強制退出，監督程式必須先確認閘道器程序已經停止，刪除套接字檔案後再重新啟動。其他 Deskway 用戶端若需同時使用共享代理，請為閘道器設定單獨的設定目錄。

閘道器開始提供 HTTP 服務時會在 stderr 寫入一行就緒訊息。TCP 使用 `Gateway listening at http://IP:PORT/mcp`，顯示實際繫結的位址與連接埠。Unix 套接字使用 `Gateway listening at unix:PATH`。啟動失敗會在 stderr 報錯並以非零狀態退出。`deskway logout` 清除設定的登入狀態，或閘道器的代理無法續期時，閘道器會釋放連線並在 stderr 報錯。登入失效時以狀態碼 3 退出。強制退出後，遠端電腦檢測到連線遺失時會釋放 AI 控制。

閘道器支援使用初始化交握的 MCP `2025-06-18` 和 `2025-11-25`，也支援使用逐請求後設資料與 `server/discover` 的 `2026-07-28`。請求彼此獨立，不依賴 HTTP 連線，回應使用 JSON。用戶端在初始化時請求閘道器不支援的 `2025-03-26`，閘道器會改為提供 `2025-11-25`。如果用戶端支援，可以使用該版本。每個閘道器程序只對應一個獲核准身分。不同身分需要各自的 `DESKWAY_CLI_HOME` 目錄及程序。

HTTP 閘道器採用無狀態傳輸。相同設定檔的 HTTP 請求共用一個呼叫端。每條 `deskway mcp` 連線有自己的呼叫端，即使多個視窗共用同一個代理。

工具呼叫等待傳回時，電腦保留 AI 控制工作階段。連續 10 分鐘沒有工具呼叫、工具回應或隧道流量時，電腦會釋放它。共享代理也會在最後一個用戶端斷開連線，或呼叫 `release` 時釋放工作階段。閘道器提供與 `deskway mcp` 相同的工具註解。`copy_to`、`copy_from`、`tunnel`、`tunnel_list` 和 `tunnel_close` 使用執行 Deskway 的電腦上的路徑或連接埠，請透過 stdio 呼叫。

CLI 的用法、診斷資訊、閘道器的 JSON-RPC 錯誤及工具錯誤以英文顯示。

<a name="remote-call-limits"></a>

### 遠端呼叫限制

- `--call-timeout-seconds` 預設為 240 秒，包含連線到電腦所需的時間。到達截止時間時，代理會丟棄仍在排隊的呼叫。已發出的呼叫在超時後仍可能生效，請在重試前核實結果。連線關閉時，閘道器不會重發呼叫。
- `--max-result-chars` 預設將工具結果 JSON 序列化後的長度限制為 150,000 個字元。最小值為 512 個字元，預留傳回限制錯誤的空間。超過上限時會拒絕全部結果。工具支援時可請求較少的輸出，或請閘道器運維人員提高上限。與遠端電腦之間的連線仍有 1 MiB 的訊息限制。

每個 HTTP POST 最多可攜帶 2 MiB JSON，包含 MCP 請求後設資料。閘道器同時處理最多 32 個請求，佔滿時傳回 HTTP `503`。

所有轉發呼叫都可能需要等待連線建立或恢復。下表只列連線就緒後各工具本身的等待時間和輸出。

| 工具 | 時間及結果大小 |
|---|---|
| `devices`、`device_info` | 清單和裝置資訊不等待指定時間。結果大小隨裝置或螢幕數量增加。 |
| `release` | 代理釋放連線並傳回一條簡短確認。 |
| `audit_read` | 讀取有大小上限的稽核紀錄。單頁可能超過結果限制。減小 `limit`，用 `offset` 繼續讀取。 |
| `screenshot` | 擷取最多等待 15 秒。Base64 在新增 JSON 欄位前就會比 JPEG 大約多三分之一。細節多的截圖可能超過上限，可減小 `max_width`。 |
| `wait_for` | 最多等待 60 秒，另加一次輪詢與擷取。傳回少量狀態和計時資訊。 |
| `click`、`move`、`drag`、`scroll`、`key`、`type` | 傳送輸入並傳回簡短確認。 |
| `gesture` | 最多 10 根手指，每根 1 到 100 個點。依 `duration_ms` 播放，預設 400 毫秒，最長 10 秒。 |
| `run`、`proc_read`、`proc_start` | `run` 最多等 600 秒，`proc_read` 最多等 30 秒。可縮短 `wait_ms`。`proc_start` 會短暫等待初始輸出。三者都可能傳回大量資料，可將輸出重定向到檔案，再用 `fs_read` 分段讀取。透過 ADB 連接的 Android 裝置沒有 `proc_read`，`wait_ms` 時間一到，`run` 就會停止指令。 |
| `proc_write`、`proc_kill` | 向程式傳送輸入或停止程式。寫入可能需要等程式讀取，停止時最多等 5 秒供程式退出。兩者的傳回結果都很小。 |
| `proc_list`、`fs_list` | 程式記錄和目錄項目可能超過結果限制。可改為列出內容較少的資料夾。 |
| `fs_read` | 每次最多讀 256 KiB。文字或 Base64 可能超過限制。可減小 `length`，用 `next` 繼續。 |
| `fs_stat`、`fs_write`、`fs_hash`、`fs_move`、`fs_delete` | 一般傳回較小的結果。耗時取決於檔案、目錄及儲存裝置。計算雜湊值要讀取整個檔案，遞迴刪除要遍歷目錄樹。 |
| `clipboard_get`、`clipboard_set` | 讀取會傳回剪貼簿文字，可能超過上限。寫入只傳回簡短確認。 |
| `windows`、`app_list`、`ui_tree` | 視窗、應用和輔助使用的清單可能超過上限。呼叫 `ui_tree` 時可減少層數或節點數。 |
| `window_act`、`app_open`、`app_quit`、`ui_act` | 執行操作，一般傳回較小的結果。`app_quit` 最多等待 5 秒。在執行 Deskway App 的手機上，`app_open` 也會等 App 到前景，最多約 5 秒。 |
| `app_install`、`app_uninstall` | 裝置完成後傳回較小的結果。App 較大時，耗時取決於裝置。 |
| `logs` | 預設傳回最後 200 行，最多 5,000 行。結果超過上限時使用 `filter`，或減少 `lines`。 |
| `notifications` | 清單隨顯示的通知增加。回覆或清除通知時傳回較小的結果。 |
| `virtual_devices` | 建立、啟動和清除模擬器可能需要一分鐘以上。 |
| `copy_to`、`copy_from`、`tunnel`、`tunnel_list`、`tunnel_close` | 透過 stdio 提供。 |

<a name="updates"></a>

## 重新安裝

伺服器升級後，只有通訊協定版本變更才需要重新安裝本機 AI 用戶端。請在已登入的瀏覽器開啟「我的裝置 → 新增 AI 用戶端」，複製安裝提示詞，再交給 AI。重新安裝時，請保留目前的登入狀態與裝置金鑰，並在原路徑取代 Deskway。如果程式正在執行而鎖住檔案，請先在原資料夾內將舊檔案重新命名（例如改為 deskway.old.exe），再以原檔名儲存新程式。原有的 MCP 設定已指向該路徑。請從你信任的伺服器安裝。

<a name="tools"></a>

## 工具

例如，可以讓 AI 用戶端完成這些操作：

- 把公司工作站上的 Design.pdf 複製到我的 MacBook 的下載資料夾。
- 在公司工作站上開啟影象應用，產生一張藍色山景。
- 如果你的 AI 用戶端支援定時任務，可以讓它每天上午 9 點整理 MacBook 上前一天的工作筆記。

工具在 [`proto/tools.json`](../../proto/tools.json) 中定義。`devices` 會列出帳號的裝置，並在 `missing_tools` 中列出同類裝置可以有、但這台裝置沒有的工具。所有提供檔案工具的裝置都能使用 `copy_to` 和 `copy_from`。

| 類別 | 工具 | 權限 | 裝置 |
|---|---|---|---|
| 裝置 | `device_info` | 檢視 | 全部 |
| 紀錄 | `audit_read` | 檢視 | 主機 |
| 螢幕 | `screenshot`、`wait_for` | 檢視 | 所有有螢幕的裝置 |
| 滑鼠與鍵盤 | `click`、`move`、`drag`、`scroll`、`key`、`type` | 基本 | 所有有螢幕的裝置 |
| 觸控 | `gesture`（最多 10 根手指） | 基本 | 手機 |
| 視窗與應用程式 | `windows`、`app_list` | 檢視 | 所有有螢幕的裝置 |
| | `app_open`、`app_quit` | 基本 | 所有有螢幕的裝置 |
| | `window_act` | 基本 | 電腦 |
| 輔助使用樹 | `ui_tree` | 檢視 | 所有有螢幕的裝置 |
| | `ui_act` | 基本 | 所有有螢幕的裝置 |
| 指令 | `run` | 完整 | iOS 以外的所有裝置 |
| 程式 | `proc_start`、`proc_write`、`proc_read`、`proc_kill`、`proc_list` | 完整 | 主機 |
| Deskway 終端機 | `terminal_list`、`terminal_read`、`terminal_write`、`terminal_open`、`terminal_rename`、`terminal_close` | 完整 | 主機 |
| 檔案 | `fs_list`、`fs_stat`、`fs_read`、`fs_write`、`fs_hash`、`fs_move`、`fs_delete` | 完整 | 全部 |
| 剪貼簿 | `clipboard_get`、`clipboard_set` | 完整 | 所有有螢幕的裝置 |
| 安裝 App | `app_install`、`app_uninstall` | 完整 | 手機 |
| 日誌 | `logs` | 完整 | 手機 |
| 通知 | `notifications`（列出、回覆、清除） | 完整 | 執行 Deskway App 的手機 |
| 模擬器 | `virtual_devices`（列出、建立、啟動、停止、清除、刪除） | 完整 | 裝有 Xcode 的 Mac |
| 網路 | `tunnel`（從執行 AI 的電腦存取裝置回送位址上的連接埠）、`tunnel_list`、`tunnel_close` | 完整 | 主機 |

「主機」是自己執行 Deskway 的電腦和手機。「手機」包括手機、平板和模擬器。有些裝置缺少所屬類別的部分工具：

- **Linux 電腦**安裝[虛擬桌面](install-host-linux.md#virtual-desktop-optional)後才有螢幕類工具。安裝前，`device_info` 會回報空的螢幕清單。對執行主機的使用者，`signed_in` 為 `true`。
- **Deskway Android App** 不能讀取剪貼簿、結束 App、安裝 App 或讀取日誌。在 App 中允許「檔案」後，指令和檔案可以存取手機儲存空間，`device_info` 會以 `files` 提供該資料夾；允許之前只限 App 自己的資料夾。
- **iPhone 和 iPad 實機**沒有 `run`、檔案、剪貼簿和日誌工具。模擬器只缺 `run`。

「基本」權限下，`app_open` 接受應用程式名稱或 `http`、`https` 網址；傳入路徑或引數需要「完整」。`app_install` 讀取的是提供該裝置的電腦上的檔案，因此那台電腦也需要「完整」權限。請先用 `copy_to` 把檔案複製過去。呼叫遭拒絕時，錯誤訊息和紀錄都會寫明原因：`ai_off`（未開啟 AI 控制）、`not_allowed`（權限等級不足）、`paused`（有人暫停了工作階段）或 `in_use`（有人正透過[另一筆項目](devices.md#two-entries-of-one-phone)使用這支手機）。

`devices` 的 `in_use_by` 列出正在使用各台裝置的 AI 裝置。各呼叫端共用檔案和剪貼簿，並各自保留最近一次截圖。如果其他呼叫端在 `screenshot`、`ui_tree` 或 `windows` 開始之後操作過畫面，滑鼠、觸控和鍵盤工具會傳回 `screen_changed`。請重新截圖再決定下一步。滑鼠工具使用截圖中的位置，因此必須重新截圖才能繼續。指定視窗、介面元素或應用程式的操作仍可執行。

`proc_list` 只列仍有記錄的 AI 用戶端所啟動的程式。每條記錄含 `started_by`（啟動者名稱）和 `mine`（是否由目前使用的同一個 AI 用戶端裝置啟動）。仍在執行的程式還會以秒為單位回報 `running_for`。所有 AI 用戶端都可讀取或停止其中任意程式。

釋放 AI 控制工作階段後，程式仍會執行。呼叫發出後，如果在收到回應前斷開，結果可能不明。重連後先用 `proc_list` 查詢已經啟動的程式，再決定是否重試。用 `proc_read` 讀取輸出與退出程式碼。如果偏移超出末尾，工具會傳回空文字及目前的末尾偏移。

Deskway 終端機是使用者在 Shell 視窗和瀏覽器中看得到的終端機，`run` 和 `proc_start` 啟動的程式不在其中。`terminal_list` 會列出這些終端機，並顯示使用者看到的編號與名稱。`terminal_read` 可讀取終端機目前的畫面，或從某個偏移開始讀取輸出，不會接手終端機。`terminal_write` 會在終端機中輸入，AI 用戶端就像使用者的裝置一樣持有該終端機。若有人正在使用，呼叫會傳回 `held`，加上 `take` 才會接手。對方會看到終端機已由該 AI 用戶端接手，也能用相同方式接手回去。若持有者在 10 秒內輸入過，還需要加上 `force`。工具說明會提醒 AI 用戶端：終端機被別人接手後，20 秒內不要搶回。AI 工作階段結束時，它持有的終端機會隨之釋出。

`terminal_open` 會開啟新的終端機，也可以用 `cwd` 指定資料夾。使用者會在自己的終端機清單中看到它，也能接手，適合想隨時查看或接著完成的工作，例如另開一個 AI 工作階段。AI 工作階段結束後，這個終端機仍會保持開啟。`terminal_rename` 可為終端機重新命名，不會接手。`terminal_close` 會結束終端機的 Shell 和其中執行的所有程式，`take` 與 `force` 的規則和 `terminal_write` 相同。電腦鎖定時無法使用這些工具，即使開啟「鎖定畫面時存取」也一樣。

<a name="troubleshooting"></a>

## 故障排查

| 現象 | 檢查方法 |
|---|---|
| 本機登入立即遭拒 | 在「新增 AI 用戶端」中再次點選「複製安裝提示詞」。接下來 10 分鐘內可以發起新的本機登入。 |
| `timed out waiting for OAuth callback` | 查看「遠端連線」。如果已核准但登入碼已過期，請從應用程式重新發起連線，再到發起連線的電腦上用已登入的瀏覽器核准。 |
| `invalid_client` 提到用戶端中繼資料文件 | 應用程式使用用戶端中繼資料文件（CIMD）表明身分。Deskway 無法取得該文件，或文件未列出 Deskway 接受的回呼位址。Deskway 接受 `https` 回呼，以及 `http://127.0.0.1` 或 `http://[::1]` 的本機回呼。`localhost` 回呼會略過。如果應用程式提供動態用戶端註冊（DCR），請改用該方式。 |
| `invalid_request` 指出 `resource` 重複 | 查看 `error_description`。授權要求只能送出一次 `resource`，值須為以 `/mcp` 結尾的完整 MCP 位址。如果應用程式已自動加入這個參數，請移除重複的設定。 |
| SHA-256 不相符 | 先不要執行檔案。從伺服器重新下載一次。如果還是不一致，請聯絡伺服器管理員。 |
| `devices` 能列出裝置，但呼叫遭拒絕並傳回 `ai_off` | 在「我的裝置」中這台裝置的名稱旁邊選擇 AI 權限。如果有人在電腦前停止了 AI 控制，在此處重新選擇。 |
| `not_allowed` | 該工具需要更高的 AI 權限，請在同一處調整。 |
| `offline` | 無法連線到裝置或它所屬的電腦。如果同一支手機連結了另一筆項目，錯誤訊息會寫出它的名稱。 |
| 工具不受支援 | 這台裝置不提供該工具。呼叫 `devices` 查看它缺少哪些工具。 |
| 檔案操作被拒絕 | 確認工作區使用者對該路徑有相應權限。 |
