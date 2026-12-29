# lieguo-web 介面合約（所有子 agent 遵守）

專案：~/workspace/lieguo-web/，TypeScript，bun 建置。無框架前端（vanilla TS + canvas），Worker 單一腳本服務靜態資產（內嵌）+ API + DO。

## 檔案所有權
- 核心：src/core/mapgen.ts, src/core/engine.ts, src/core/bot.ts, src/core/view.ts, test/sim.ts
- 前端：src/client/main.ts, src/client/style.css, public/manifest.webmanifest, public/sw.js, index.html（根目錄）
- Worker：src/worker/worker.ts（API+靜態服務+Room DO+Lobby DO）, wrangler.toml, build.mjs, deploy 說明
- 共用型別只放 src/core/engine.ts 匯出；前端/worker import from "../core/engine" 等相對路徑。

## 核心 API（engine.ts 必須匯出）
型別：PieceType, Personality, Difficulty, Phase("capital"|"army"|"playing"|"ended"), Terrain, Nation, Piece, Outpost, Barracks, GameState, ArmyCounts, MoveOption, LogEntry
常數：PRICE, MP, VISION, AP_PER_TURN=10, AP_CAP=20, START_BUDGET=600, OUTPOST_AP/COST, BARRACKS_AP=2/BARRACKS_COST=100, RECRUIT_AP=1, DISSOLVE_COST=20, REBUILD_COST/AP, OIL_INCOME=15
函數：
- createGame(opts:{size:30|40|50, nationCount:number, difficulty:Difficulty, seed?:number, humanSeats:number[]}, rng): GameState
  Nation 含 isHuman（依 humanSeats）、personality（隱藏）、alive, money, ap, capital:{x,y}|null, capitalAlive, colorIdx
  GameState 含 size, terrain:Terrain[]（長 size*size）, oil:number[]（格 index）, pieces, outposts, barracks, bridges:number[], alliances:[number,number][], allianceSince:Record<string,number>, pacts:{a,b,untilRound}[], invites:{from,to,gift,expiresRound}[], betrayalBoost:{nation,untilRound}[], order:number[], turnPos, round, pickOrder, pickPos, phase, log, winner, seed, difficulty, nextPieceId, lastCombatRound
- budgetFor(state,nationId), validCapital(state,x,y), pickCapital(state,nationId,x,y):{ok,message}
- botPickCapital(state,nationId,rng), advanceCapitalPicks(state,rng):boolean（bot 自動選完直到輪到真人或結束）
- emptyArmy(), armyCost(a), botArmy(personality,budget,rng)
- startGame(state, armies:Record<number,ArmyCounts>, rng)（緊密集群佈置：王在首都、強子內圈、兵外圈朝敵、避開正對敵王同列/斜線、不進河不貼敵首都）
- currentNation(state), computeClaims(state):{owner:Int16Array-like number[], disputed:boolean[]}（只有兵 3x3 + 圍地（兵/哨站為牆、斜接算封閉、敵子挖洞）+ 首都格；重疊爭議）
- incomeFor, territoryCount, areAllied, pactActive, alliesOf, strength, allianceChance(state,from,to,gift)
- proposeAlliance(state,from,to,gift):{ok,message,pending?:boolean}（對 bot 立即擲骰；對真人建立 invite pending，贈金託管）
- respondAlliance(state,to,from,accept):{ok,message}
- dissolveAlliance(state,a,b):{ok,message}（付20、5回合停戰 pact）
- visibleCells(state,nationId):Set<number>, pieceVisibleTo(state,viewer,piece,vis?)
- pieceAt, outpostAt, barracksAt, hasBridge, canPieceMove, reachableMoves(state,piece):MoveOption[]（MoveOption={x,y,cost,path:{x,y}[],captureId?}）
- applyMove(state,pieceId,opt):string[]（驗證 AP/歸屬由呼叫端先查；吃子、踩首都毀首都、踩軍營/哨站 +2AP、蓋橋施工、王被吃滅國全歸吃者、翻臉判定與雙倍AP）
- recruitCells(state,nationId)（首都/軍營周圍8格空陸地）, applyRecruit(state,nationId,type,x,y):{ok,message}
- buildOutpost(state,pieceId), buildBarracks(state,pieceId)（兵在自己領土，2AP+100）, rebuildCapital(state,pieceId)
- startTurn(state,nationId)（AP+10上限20、雙倍+20、收入、橋完工、邀請到期退款）, advanceTurn(state):number（輪轉 order、round++ 時起始後移）
- surrender(state,nationId), checkWin(state)
- validateAction(state,nationId,action):{ok,message} 與 applyAction(state,nationId,action,rng):{ok,message,events:string[]}
  Action = {kind:"move",pieceId,x,y}|{kind:"recruit",pieceType,x,y}|{kind:"outpost",pieceId}|{kind:"barracks",pieceId}|{kind:"rebuild",pieceId}|{kind:"endTurn"}|{kind:"propose",to,gift}|{kind:"respond",from,accept}|{kind:"dissolve",to}|{kind:"surrender"}|{kind:"capital",x,y}|{kind:"army",army:ArmyCounts}
  applyAction 是伺服器權威入口：查 phase/回合/AP/歸屬/合法性，非法回 ok:false 不改狀態（先複製驗證或確保失敗不留痕）。

## bot.ts
- botStep(state,nationId,rng):boolean（做一步，含外交解盟評估/邀請、招募、蓋軍營/哨站、移動吃子、跨河朝敵王距離場）
- botFullTurn(state,nationId,rng):string[]
- 規則：盟友上限2、不與領先者結盟、全員盟友/盟約過久/鄰近弱盟友解盟、25回合無交戰強制破盟（lastCombatRound）、兵圈地淨增益、不作弊（只用 visibleCells + 敵王位置）

## view.ts
- filterView(state, viewerNationId|null): PlayerView
  viewer null = 上帝視角（觀戰/終局）。否則：自己+盟友全棋子；敵方僅王 + 視野內棋子/哨站/軍營/首都；敵領土只送視野內格；自己領土全送；nations 公開欄位（alive, territoryCount, colorIdx, isHuman）但敵 money/ap 不送（自己送）；log 過濾座標（只送與 viewer 相關或公開事件，簡單做法：log 文字已由引擎產生，view 只送最近50條且移除含座標的敵方事件——引擎 log 不寫座標即可）；invites 只送與 viewer 相關；alliances/pacts 公開送。
  PlayerView 含 terrain, oil, size, phase, round, order, turnPos, currentNation, pieces（過濾後）, outposts, barracks, bridges, claimsOwner（過濾後，-1未知）, nations, log, winner, pickOrder/pickPos, myNation, deadline?（worker 加）

## mapgen.ts
- generateMap(size, seed): {terrain:Terrain[], oil:number[]}
  比例目標 plain47.6/desert20.8/mountain20.5/river11.1（±2%），大塊區域、河3格寬連續、山不封死（plain+desert flood fill 單連通或有隘口）、油 50→10/40→7/30→4 多在沙漠、種子決定性。

## Worker 協議
REST：POST /api/rooms {name,config:{size,nationCount,difficulty,botFill}} → {roomId,code,token,seat}
POST /api/rooms/join {code,name} → {roomId,token,seat} 或錯誤
POST /api/matchmaking {name,config} → {roomId,code,token,seat,matched}（簡單佇列：有等待房就加入，否則建房等待，逾時前端可開始 bot 補）
GET /api/rooms/:id/status?token= → {phase,round,currentSeat,myTurn,seats}
WS /api/rooms/:id/ws?token= （token 也可首訊息 HELLO；MVP 用 query，wss 加密）
Client→DO：{type:"action",action} {type:"start"} {type:"config",config} {type:"ready"} {type:"ping"}
DO→Client：{type:"state",seq,view,seats,config,phase,deadline,mySeat,hostSeat} {type:"reject",message} {type:"event",text} {type:"pong"}
DO 儲存：state JSON + seats（含 token hash）+ config + seq + deadline，storage.put；Alarm 管回合120秒逾時 bot 接管、選首都60秒自動代選、配軍隊90秒預設、外交邀請逾時（真人邀請 expiresAt 牆鐘，DO alarm 處理）、lobby 24h 回收。
房間碼 KV：code→roomId，TTL 24h。DO 名稱 = roomId。
座位 seat index 對應 nationId（開局時真人座位洗牌分配 nation，bot 補齊；簡化：seat 順序即 nation 順序，真人 nation = seat，bot nation 補滿 nationCount）。
選首都：phase capital，依 pickOrder 輪流，bot 自動選，真人送 capital action；配軍隊：phase army，真人同時送 army action，收齊或逾時 startGame。
回合：playing，currentNation 為 bot 時 DO 自動跑 botFullTurn 並廣播；真人回合 deadline=now+120s，逾時 bot 接管該回合（連續3次標 abandoned 自動接管，重連奪回）。

## 前端
單頁：主畫面（hero 圖、單人對戰 Single Player/圖鑑 Codex/多人：建立房間/加入房間碼/快速配對/連線續局、語言切換中文/English 記 localStorage）
單人：尺寸30/40/50、國家數4-8、難度、選首都、配軍隊、對局（canvas 地圖：地形色+紋路簡化版、領土、棋子字、霧只看敵王、點選棋子顯示可達格、招募/外交/結束回合、順序顯示、停戰剩餘、存檔 localStorage 續局、滅國上帝視角+bot速度）
多人：建房/加入/配對/續局（localStorage sessions）、等待室（座位、設定、開始）、對局同棋盤 UI 但狀態來自 WS view、送 action intent、外交邀請彈窗接受/拒絕、倒數顯示、斷線自動重連。
圖鑑：六棋立繪卡片+數值；教學：簡化版說明頁（至少規則圖文，8關互動可省略但報告說明）。
PWA：manifest（name 列國棋局 Kingdoms Gambit、icons any192/512+maskable512+apple180）、sw.js 預快取 / 與資產、/api 不快取、離線單人可玩。
前端不得 import worker；單人直接用 core 引擎本地跑。

## 建置/部署
build.mjs：bun build 前端 main.ts → dist/app.js，worker.ts → dist/worker.js，並把 index.html/css/manifest/sw/icons/立繪以 base64 或文字內嵌進 worker（assets.ts 由 build 產生，worker import）。
wrangler.toml 供一鍵部署；實際部署用 Cloudflare connector execute API 上傳（metadata bindings: DO ROOM/Lobby?、KV ROOMS、migrations new_sqlite_classes）。
