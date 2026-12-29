# 列國棋局 Kingdoms Gambit — Web

單一 Cloudflare Worker 同時服務：內嵌靜態資產（PWA 前端）、REST 建房/加入/配對 API、以及權威的 Room Durable Object（SQLite storage、hibernatable WebSocket、Alarm 計時）。配對佇列用 KV 簡單實作，沒有另外的 Lobby DO。

介面合約見 `CONTRACT.md`。核心引擎在 `src/core/`、前端在 `src/client/` + `index.html`、Worker 在 `src/worker/worker.ts`。

## 建置

需要 [bun](https://bun.sh)。

```sh
bun build.mjs
```

產出：

| 檔案 | 說明 |
|---|---|
| `dist/app.js` | 前端 bundle（minified） |
| `src/worker/assets.ts` | **build 產生的**內嵌資產（index.html、app.js、style.css、manifest、sw.js、icons、立繪 webp）；不要手寫/手改 |
| `dist/worker.js` | Worker 單檔 bundle，匯出 `RoomDO` + default fetch |
| `dist/deploy-metadata.json` | Cloudflare script-upload API 用的 metadata（bindings + migrations） |

設定環境變數 `ROOMS_KV_ID=<kv namespace id>` 再 build，metadata 裡的 KV id 就會是真的；沒設會放 placeholder 並印警告。

## 部署（GitHub push 自動部署，主要路線）

Repo：https://github.com/DuJunTeng/Cheese- ，push 到 `main` 由 Cloudflare Workers Builds 自動部署到 https://lieguo.mrdonnyry.workers.dev 。

Cloudflare 後台綁定設定（Workers & Pages → lieguo → Settings → Build）：

| 欄位 | 值 |
|---|---|
| Git repository | `DuJunTeng/Cheese-` |
| Production branch | `main` |
| Build command | `bun run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

注意：立繪/圖示等二進位圖片不在 repo 裡（snapshot push 只能推文字檔），它們以 base64 內嵌在已 commit 的 `src/worker/assets.ts`；`build.mjs` 在圖片檔缺席時會保留既有內嵌圖片，所以 CI build 不會弄丟。要換圖時在本機把新圖放進 `public/` 跑 `bun build.mjs`，再把更新後的 `src/worker/assets.ts` 一起推上去。

`wrangler.toml`：`name = "lieguo"`、DO binding `ROOM`（class `RoomDO`）、migration `new_sqlite_classes = ["RoomDO"]`、KV binding `ROOMS`（既有 namespace `lieguo-rooms`，id 已填）。手動部署也可以：`bunx wrangler deploy`（[build] 會先跑 bun build.mjs）。

## 部署（Cloudflare API）

用 Workers script upload API 上傳 `dist/worker.js` 作為 `worker.js` module，metadata 用 `dist/deploy-metadata.json` 的內容：

```json
{
  "name": "lieguo",
  "main_module": "worker.js",
  "compatibility_date": "2026-12-01",
  "bindings": [
    { "type": "durable_object_namespace", "name": "ROOM", "class_name": "RoomDO" },
    { "type": "kv_namespace", "name": "ROOMS", "namespace_id": "<ROOMS_KV_ID>" }
  ],
  "migrations": { "new_tag": "v1", "new_sqlite_classes": ["RoomDO"] }
}
```

之後還要把 workers.dev 子網域或自訂 route 指向這個 script，前端與 API 同源即可（WS 用 `wss://<host>/api/rooms/:id/ws?token=...`）。

## 協議

REST：

- `POST /api/rooms` `{name, config:{size:30|40|50, nationCount:4-8, difficulty, botFill}}` → `{roomId, code, token, seat}`
- `POST /api/rooms/join` `{code, name}` → `{roomId, code, token, seat}`
- `POST /api/matchmaking` `{name, config}` → `{roomId, code, token, seat, matched}`（有同設定等待房就加入，否則建房等待；`matched:false` 時前端逾時後可由房主 start，bot 補齊）
- `GET /api/rooms/:id/status?token=` → `{phase, round, currentSeat, myTurn, mySeat, hostSeat, config, deadline, seats}`
- `WS /api/rooms/:id/ws?token=`
- `GET /api/health`

WebSocket Client → DO：`{type:"action",action}`、`{type:"start"}`（房主）、`{type:"config",config}`（房主、等待室）、`{type:"ready",ready?}`、`{type:"ping"}`。

DO → Client：`{type:"state",seq,view,seats,config,phase,deadline,mySeat,hostSeat,currentSeat,round}`、`{type:"reject",message}`、`{type:"event",text}`、`{type:"pong"}`。`view` 是逐座位 `filterView()` 的結果（敵方 money/ap/personality 與霧中棋子不下發；終局或滅國觀戰才給上帝視角），`deadline` 是目前階段的 epoch ms 截止時間（無計時則 `null`）。

## 權威與計時規則

- 座位 seat index = nationId；真人佔前段座位，bot 補滿 `nationCount`。token 只存 SHA-256 hash。
- 每個 intent 先做形狀/階段/回合檢查，再交核心 `applyAction()` 驗證；被拒絕時還原快照，不留痕。引擎 events 只送給行動者，其他人從自己的 filtered view/log 得知，避免霧中資訊外洩。
- 等待室：房主改 config、ready 標記、房主 start（`botFill:false` 時需滿員；ready 不擋 start，避免 AFK 卡房）。
- 選首都輪流：bot 自動選；真人 60 秒逾時自動代選。
- 配軍隊同時提交：收齊或 90 秒逾時（未提交用 `botArmy` 預設）後 `startGame`。
- 回合 120 秒：逾時該回合由 bot 接管；連續 3 次逾時標記 abandoned，之後自動接管；重連（同 token）奪回控制並清逾時計數。行動本身也會清連續逾時計數。
- bot / abandoned 回合由 DO 自動跑 `botFullTurn` 並廣播；長 bot 連段會切到 alarm 繼續，避免單次請求燒完 CPU。
- 外交邀請（真人收件）：牆鐘 180 秒逾時自動拒絕並退款（託管金由引擎處理）；接受/拒絕可不在自己回合送。
- 房間碼存 KV（`code:<CODE>` → roomId，TTL 24h）；等待室 24h 未開始回收、終局 24h 後清除（storage + KV）。
- 狀態（game JSON、seats、config、seq、deadline、邀請截止、RNG state）每次變更都寫 DO storage；WS 用 hibernation API，斷線重連送最新快照。

注意：KV 是最終一致性，配對在極端同時請求下可能建出兩個等待房（後者成為新的等待房），MVP 可接受。Worker bundle 含內嵌圖片約 1–2 MiB，build 會在超過 3 MiB（免費方案）/ 10 MiB（付費）時警告。

## 本機驗證

```sh
bun build.mjs
bun test/worker-test.mjs
```

`test/worker-test.mjs` 用 mock DO storage/WebSocket/KV 測協議：建房/加入/狀態 token 驗證、非房主 start 被拒、選首都→配軍隊→開局、偽造 intent（非自己回合、假 pieceId）被 reject 且不廣播、`filterView` 不洩漏敵方 money/ap/personality、選首都與回合逾時接管、連續逾時 abandoned。用 `bunx wrangler dev` 也可以跑真 Worker 手動雙開瀏覽器測。
