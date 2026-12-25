# 協定

[English](../protocol.md) · [简体中文](../zh-Hans/protocol.md) · 繁體中文

信令使用 WebSocket，影音及控制資料使用 WebRTC。伺服器要求信令協定版本為 18，各端須使用相同版本。凡是變更 AI 用戶端使用的伺服器 HTTP API 或信令，都必須提高協定版本。

## 電腦資源

主機透過 `vitals {cpu?, memory, disks}` 回報 CPU、記憶體和磁碟使用量（Android 不提供 CPU 使用率）。瀏覽器從本機 WebRTC 統計資料測量這部裝置到電腦的往返時間。

## 建立連線

每個工作階段對應一台裝置。目標是電腦帶入的裝置時，`challenge` 和 `offer` 會帶上 `device`。省略時指電腦本身，其裝置 ID 與電腦識別碼相同。`thumb.device` 對預覽的意義相同。詳見[裝置](devices.md)。

電腦為每次連線發出一次性亂數，有效期限為 60 秒。瀏覽器以電腦金鑰為 SDP 請求產生驗證碼。電腦驗證後才接受請求，瀏覽器也會先驗證電腦的回覆，再套用回覆。ICE 重新啟動沿用原有的 DTLS 指紋。

瀏覽器請求的驗證資料依序包含 `offer-v5`、帳號識別碼、電腦識別碼、十進位密碼版本、登入識別碼、工作階段識別碼、一次性亂數、頁面識別碼、裝置識別碼，以及請求 SDP 的原始 SHA-256 摘要。回覆使用 `answer-v5` 並附上回覆 SDP 摘要。AI 請求繼續使用原有的 `offer-v3` 格式。每個欄位前加上 32 位元大端序的位元組長度。詳見[電腦金鑰測試向量](../../proto/host-key-vectors.json)。

AI 用戶端使用 P-256 簽章證明身分。電腦會檢查對應授權，並要求至少有一台裝置的開關允許 AI。只有裝置的開關允許瀏覽器存取時，電腦才接受瀏覽器連線到該裝置。MCP 用戶端以首次連線時記住的傳輸金鑰驗證電腦。

電腦在註冊資料或驗證碼驗證失敗時回傳 `auth`，同步金鑰期間回傳 `sync_pending`，關閉 AI 控制時回傳 `ai_off`。這些結果和其他結束原因都可用於信令的 `bye` 和控制通道的 `end`。

在安裝版 Windows 主機上，無人登入時會使用 `no_user_session`，已登入的使用者面板未連線時則使用 `panel_unavailable`。切換 Windows 使用者時，所有遠端工作階段都會以 `user_changed` 結束。`panel_unavailable` 僅用於 `bye` 和 `end`。舊版瀏覽器會顯示一般連線提示。

只有資料通道的瀏覽器請求會建立工作區工作階段。電腦最多接受十六個，第十七個會收到 `full`。相同登入和頁面識別碼可取代原有工作階段，帶有 `force` 的請求會收到 `forbidden`。`status` 的 `holder`、`ai_sessions` 和 `workspaces` 分別列出桌面、AI 及工作區工作階段，`proxied` 列出電腦帶入的裝置，每台裝置帶有自己螢幕的 `holder`。`ai_levels` 給出允許 AI 使用的各裝置權限等級，`ai_input` 列出最近 30 秒內 AI 操作過的裝置。伺服器為清單中的工作階段恢復路由，並結束清單中已移除的工作階段。裝置清單的 `controller` 只顯示桌面工作階段，`ai` 給出 `state`、`level`、`browser`、`admin` 和 `sessions`，每個 AI 工作階段帶有 `id`、`name`、開始時間 `since` 和 `paused`。

瀏覽器用 `ai-control{device, session, action}` 暫停（`pause`）、繼續（`resume`）或結束（`end`）某個 AI 工作階段，由伺服器轉給主機。暫停的工作階段保持連線，呼叫會以 `paused` 遭拒絕。

同一支手機的兩筆項目連結後，伺服器用 `linked-use{device, use}` 告訴各主機另一筆項目的使用情形：`free`、`ai` 或 `held`。不是 `free` 時，AI 透過這筆項目送出的輸入會以 `in_use` 遭拒絕。有人從其中一筆接手手機時，另一筆的主機會收到 `release{device, by}`，並結束其螢幕上的工作階段。

第九個 AI 裝置會收到 `full`。已連線的裝置可取代自己的工作階段。代理為轉送的 `tools/call` 附上內部欄位 `caller`（32 個十六進位字元），目標是電腦帶入的裝置時再附上 `device`，並在呼叫端離開時送出 `caller/left` 通知。缺少有效識別碼的呼叫會收到 JSON-RPC 錯誤 −32600。如果其他呼叫端在 `screenshot`、`ui_tree` 或 `windows` 開始之後操作過畫面，滑鼠、觸控和鍵盤工具會傳回 `screen_changed`。請重新截圖再決定下一步。指定視窗、介面元素或應用程式的操作仍可執行。

整合與工作區工作階段共用 `workspace-access`、`workspace-unlock` 和 `workspace-unlock-result`。系統密碼驗證成功後，主機會在這次鎖定期間為目前的電腦使用者記住已驗證的瀏覽器登入。該登入的其他頁面和重新連線會收到工作區可用的狀態。主機只在記憶體中保留驗證結果。實際驗證密碼時才會寫入稽核紀錄。瀏覽器可用 `terminal-rename{id, name}` 重新命名清單中的終端機，也可用 `terminal-seen{id}` 清除目前連線所持有終端機的通知。

## 終端機群組

主機會儲存手動排列的終端機順序。移動終端機時，群組操作可指定選用的 `before`，表示插到哪個終端機之前。瀏覽器與本機視窗會讀取同一份順序。詳見[終端機協定](../protocol.md#terminal)。

## 通知

主機 `status` 中的每個 `TerminalStatus` 在終端機需要有人處理時會帶上 `attention`：`waiting` 表示正在等候回答（或執行中有待回答的問題），`done` 和 `failed` 表示有尚未有人看過的結果。在電腦本機 Deskway Shell 中取得焦點的窗格（窗格的 `focus`，直到 `blur`）不回報 `attention`。這組內容有變化時，主機會重新傳送狀態。頁面在每次建立連線，以及切到前景或背景時傳送 `visible {on}`。終端機開始需要處理時（`waiting` 須持續 5 秒），伺服器會通知電腦擁有者的每個瀏覽器一次：該瀏覽器有頁面在前景時不通知；已訂閱 Web Push 的瀏覽器收到推播；其他瀏覽器已開啟的頁面收到 `notify {device, terminal, number, state, count}` 並自行顯示。推播內容與 `notify` 相同，依 RFC 8291 為該瀏覽器加密，並以伺服器的 VAPID 金鑰（RFC 8292）簽署。`GET /api/push` 回傳此金鑰與目前的訂閱，`PUT /api/push` 訂閱，`DELETE /api/push` 取消。伺服器只接受 Google、Apple、Mozilla 和 Microsoft 推播服務的 HTTPS 位址，推播服務回應 404 或 410 時會刪除該訂閱。

帳號通知預設關閉。登入後用 `GET /api/notifications` 讀取設定，向 `POST /api/notifications` 傳送同源 JSON 請求。`action` 為 `enable` 或 `disable` 時控制整個帳號，為 `mute` 或 `unmute` 時控制指定的 `event`（`waiting`、`done`、`failed`）。兩種管道共用這些設定，同一終端機的同類事件每 30 秒最多提醒一次。

用 `webhook` 設定公開 HTTPS 網址 `url`（連接埠 443）和 `format`（`json` 或 `text`）。用 `format` 變更格式，`test-webhook` 測試傳送，`clear` 移除。瀏覽器在前景時仍傳送 Webhook。伺服器用 POST 傳送 JSON，不跟隨重新導向，失敗時不重試。`json` 格式包含 `event`、`terminal`（編號）和 `text`。例如，3 號終端機執行完畢時，`text` 格式傳送 `{"msg_type":"text","content":{"text":"Deskway · #3 · done"}}`。

## 更新與撤銷

伺服器為各台電腦保存金鑰更新佇列。電腦檢查重設與移除狀態，執行撤銷後才處理佇列。金鑰更新使用 AES-GCM 包裝新電腦金鑰，並產生 96 位元的隨機 nonce。包裝金鑰由 HKDF-SHA256 從舊電腦金鑰衍生，`info` 依序包含 `rekey`、帳號識別碼、電腦識別碼及來源版本，各欄位都有長度前綴。附加驗證資料在這些欄位之後加入更新識別碼和目標版本。版本以十進位文字表示。逐筆寫入成功後回覆確認。

裝置開關決定誰能使用一台裝置。簽署資料以 `device-switch` 開頭，依序包含帳號識別碼、電腦識別碼、密碼版本、更新識別碼、計數器、裝置識別碼、AI 允許位元、權限等級（`view`、`basic` 或 `full`，AI 關閉時為空字串）、瀏覽器位元、管理員位元和恢復用亂數。管理員位元只對電腦本身有效。每台裝置有獨立的計數器。

[英文協定文件](../protocol.md)
