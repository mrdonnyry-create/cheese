/**
 * 《列國棋局》Kingdoms Gambit — vanilla TS + canvas SPA / PWA client.
 * Single player runs the core engine locally; multiplayer talks REST + WS
 * to the Worker per CONTRACT.md and only sends action intents.
 */
import {
  PRICE, MP, VISION, AP_PER_TURN, AP_CAP, START_BUDGET,
  OUTPOST_AP, OUTPOST_COST, BARRACKS_AP, BARRACKS_COST, RECRUIT_AP,
  DISSOLVE_COST, REBUILD_COST, REBUILD_AP, OIL_INCOME,
  createGame, budgetFor, validCapital, advanceCapitalPicks,
  emptyArmy, armyCost, botArmy, startGame, currentNation, computeClaims,
  incomeFor, territoryCount, areAllied, pactActive, alliesOf, allianceChance,
  visibleCells, reachableMoves, recruitCells, applyAction, previewAction,
} from "../core/engine";
import type {
  PieceType, Difficulty, Phase, GameState, ArmyCounts, MoveOption,
} from "../core/engine";
import { botStep, newBotCtx } from "../core/bot";
import { filterView } from "../core/view";

/* ============================== i18n ============================== */
type Lang = "zh" | "en";
let lang: Lang = (localStorage.getItem("lieguo.lang") as Lang) || "zh";
const DICT: Record<string, { zh: string; en: string }> = {
  title: { zh: "列國棋局", en: "Kingdoms Gambit" },
  subtitle: { zh: "圈地 · 結盟 · 滅國的西洋棋戰爭", en: "Territory · Alliances · Conquest — a chess war" },
  single: { zh: "單人對戰", en: "Single Player" },
  codex: { zh: "圖鑑", en: "Codex" },
  tutorial: { zh: "教學", en: "How to Play" },
  multiplayer: { zh: "多人連線", en: "Multiplayer" },
  createRoom: { zh: "建立房間", en: "Create Room" },
  joinRoom: { zh: "加入房間碼", en: "Join by Code" },
  quickMatch: { zh: "快速配對", en: "Quick Match" },
  resumeOnline: { zh: "連線續局", en: "Resume Online" },
  continueGame: { zh: "繼續單人對局", en: "Continue Single Player" },
  install: { zh: "安裝到主畫面", en: "Install App" },
  back: { zh: "← 返回", en: "← Back" },
  home: { zh: "回主畫面", en: "Home" },
  newGame: { zh: "新對局", en: "New Game" },
  start: { zh: "開始", en: "Start" },
  mapSize: { zh: "地圖尺寸", en: "Map Size" },
  sizeFast: { zh: "快局", en: "Fast" },
  sizeBalanced: { zh: "均衡", en: "Balanced" },
  sizeGrand: { zh: "宏大", en: "Grand" },
  nations: { zh: "國家數", en: "Nations" },
  difficulty: { zh: "難度", en: "Difficulty" },
  easy: { zh: "簡單", en: "Easy" },
  normal: { zh: "普通", en: "Normal" },
  hard: { zh: "困難", en: "Hard" },
  seed: { zh: "種子碼（可空）", en: "Seed (optional)" },
  seedPh: { zh: "隨機", en: "Random" },
  yourName: { zh: "你的名字", en: "Your Name" },
  namePh: { zh: "例如：Ludu", en: "e.g. Ludu" },
  botFill: { zh: "空位由電腦補齊", en: "Fill empty seats with bots" },
  roomCode: { zh: "房間碼", en: "Room Code" },
  codePh: { zh: "輸入 4–8 碼房間碼", en: "Enter room code" },
  join: { zh: "加入", en: "Join" },
  create: { zh: "建立", en: "Create" },
  match: { zh: "開始配對", en: "Find Match" },
  waitingRoom: { zh: "等待室", en: "Waiting Room" },
  copyCode: { zh: "複製房間碼", en: "Copy Code" },
  copied: { zh: "已複製", en: "Copied" },
  host: { zh: "房主", en: "Host" },
  ready: { zh: "準備", en: "Ready" },
  notReady: { zh: "未準備", en: "Not ready" },
  bot: { zh: "電腦", en: "Bot" },
  emptySeat: { zh: "空位", en: "Empty" },
  you: { zh: "你", en: "You" },
  startGame: { zh: "開始對局", en: "Start Game" },
  searching: { zh: "配對中，等待其他玩家…（也可直接開始，電腦補位）", en: "Searching for players… (or start now with bots)" },
  matched: { zh: "已配對到房間", en: "Matched into a room" },
  noSessions: { zh: "還沒有連線對局紀錄。建立或加入房間後會出現在這裡，關掉也能回來續局。", en: "No online games yet. Rooms you create or join appear here so you can resume later." },
  resume: { zh: "續局", en: "Resume" },
  remove: { zh: "刪除", en: "Delete" },
  leave: { zh: "離開", en: "Leave" },
  seat: { zh: "座位", en: "Seat" },
  round: { zh: "回合", en: "Round" },
  money: { zh: "金錢", en: "Gold" },
  territory: { zh: "領土", en: "Land" },
  income: { zh: "收入", en: "Income" },
  pickCapital: { zh: "選擇首都", en: "Pick Your Capital" },
  pickCapitalHint: { zh: "點地圖選位置（不能在河上、離別國首都夠遠），先選的人預算較少。", en: "Tap the map (not on a river, far from other capitals). Earlier pickers get less budget." },
  waitingPick: { zh: "等待 {name} 選首都…", en: "Waiting for {name} to pick a capital…" },
  confirmCapital: { zh: "定都於此", en: "Found Capital Here" },
  invalidCapital: { zh: "這裡不能定都（河上或離別國首都太近）", en: "Cannot found a capital here (river, or too close to another capital)" },
  budget: { zh: "預算", en: "Budget" },
  buildArmy: { zh: "配軍隊", en: "Build Your Army" },
  armyHint: { zh: "王免費。沒花完的錢會留作開局資金。", en: "The King is free. Unspent gold becomes your starting treasury." },
  remaining: { zh: "剩餘", en: "Left" },
  presetBalanced: { zh: "均衡", en: "Balanced" },
  presetSwarm: { zh: "兵海圈地", en: "Pawn Swarm" },
  presetElite: { zh: "精銳突襲", en: "Elite Strike" },
  clear: { zh: "清空", en: "Clear" },
  confirmArmy: { zh: "出征", en: "March Out" },
  waitingArmy: { zh: "已送出軍隊，等待其他玩家…", en: "Army sent. Waiting for other players…" },
  yourTurn: { zh: "你的回合", en: "Your Turn" },
  turnOf: { zh: "{name} 行動中…", en: "{name} is moving…" },
  endTurn: { zh: "結束回合", en: "End Turn" },
  recruit: { zh: "招募", en: "Recruit" },
  diplomacy: { zh: "外交", en: "Diplomacy" },
  log: { zh: "戰報", en: "Log" },
  surrender: { zh: "投降", en: "Surrender" },
  surrenderQ: { zh: "確定投降？你的國家將被淘汰（可繼續觀戰）。", en: "Surrender? Your nation is eliminated (you may keep watching)." },
  cancel: { zh: "取消", en: "Cancel" },
  confirm: { zh: "確定", en: "Confirm" },
  selectPiece: { zh: "點一隻自己的棋子移動；拖曳平移、雙指縮放地圖。", en: "Tap one of your pieces to move. Drag to pan, pinch to zoom." },
  notYourTurn: { zh: "還沒輪到你", en: "Not your turn yet" },
  recruitHint: { zh: "點綠色格子招募{piece}（{price} 金 + {ap} AP）", en: "Tap a green cell to recruit {piece} ({price} gold + {ap} AP)" },
  recruitWhere: { zh: "新棋生在首都或軍營周圍 8 格。", en: "New pieces spawn beside your capital or a barracks." },
  buildOutpost: { zh: "蓋哨站", en: "Outpost" },
  buildBarracks: { zh: "蓋軍營", en: "Barracks" },
  rebuild: { zh: "重建首都", en: "Rebuild Capital" },
  ally: { zh: "盟友", en: "Ally" },
  pact: { zh: "停戰 {n} 回合", en: "Truce {n} rounds" },
  propose: { zh: "提議結盟", en: "Propose Alliance" },
  dissolve: { zh: "解除結盟", en: "Break Alliance" },
  dissolveHint: { zh: "付 {cost} 金補償，之後 5 回合不能互打。", en: "Pay {cost} gold; neither side may attack for 5 rounds." },
  gift: { zh: "贈金", en: "Gift" },
  chance: { zh: "成功率約 {n}%", en: "~{n}% chance" },
  inviteTitle: { zh: "結盟邀請", en: "Alliance Invitation" },
  inviteBody: { zh: "{name} 邀請你結盟，並贈送 {gift} 金。接受後雙方不能互打。", en: "{name} invites you to ally and offers {gift} gold. Allies cannot attack each other." },
  accept: { zh: "接受結盟", en: "Accept" },
  decline: { zh: "拒絕", en: "Decline" },
  eliminated: { zh: "你的王已被吃，國家滅亡。現在是上帝視角，可繼續看下去。", en: "Your King has fallen. God view unlocked — keep watching if you like." },
  godView: { zh: "上帝視角", en: "God View" },
  winner: { zh: "{name} 統一列國！", en: "{name} rules the kingdoms!" },
  youWin: { zh: "你贏了！", en: "You Win!" },
  gameOver: { zh: "對局結束", en: "Game Over" },
  speed: { zh: "電腦速度", en: "Bot Speed" },
  slow: { zh: "慢", en: "Slow" },
  fast: { zh: "快", en: "Fast" },
  instant: { zh: "瞬間", en: "Instant" },
  deadline: { zh: "剩餘時間", en: "Time Left" },
  connecting: { zh: "連線中…", en: "Connecting…" },
  reconnecting: { zh: "斷線了，自動重連中…", en: "Disconnected — reconnecting…" },
  connected: { zh: "已連線", en: "Connected" },
  netError: { zh: "連線失敗，請檢查網路後再試。", en: "Connection failed. Check your network and retry." },
  roomNotFound: { zh: "找不到這個房間（可能已過期）。", en: "Room not found (it may have expired)." },
  overwriteQ: { zh: "已有單人存檔，開新局會覆蓋它。確定？", en: "A single-player save exists. Starting over will overwrite it. Sure?" },
  savedAt: { zh: "存檔", en: "Saved" },
  pieces: { zh: "棋子", en: "Pieces" },
  terrainBuild: { zh: "地形與建築", en: "Terrain & Buildings" },
  price: { zh: "價格", en: "Price" },
  moveCap: { zh: "移動上限", en: "Move Cap" },
  vision: { zh: "視野", en: "Vision" },
  moveCost: { zh: "地形耗點", en: "Terrain Cost" },
  king: { zh: "王", en: "King" }, queen: { zh: "后", en: "Queen" },
  rook: { zh: "車", en: "Rook" }, bishop: { zh: "象", en: "Bishop" },
  knight: { zh: "馬", en: "Knight" }, pawn: { zh: "兵", en: "Pawn" },
  plain: { zh: "平原", en: "Plain" }, desert: { zh: "沙漠", en: "Desert" },
  mountain: { zh: "山", en: "Mountain" }, river: { zh: "河", en: "River" },
  outpost: { zh: "哨站", en: "Outpost" }, barracks: { zh: "軍營", en: "Barracks" },
  bridge: { zh: "橋", en: "Bridge" }, oil: { zh: "石油", en: "Oil" },
  capital: { zh: "首都", en: "Capital" },
  ap: { zh: "AP", en: "AP" },
  cellInfo: { zh: "{terrain} · {owner}", en: "{terrain} · {owner}" },
  noOwner: { zh: "無主之地", en: "Unclaimed" },
  disputed: { zh: "爭議區", en: "Disputed" },
  dead: { zh: "滅亡", en: "Fallen" },
  waitingOthers: { zh: "等待其他玩家…", en: "Waiting for other players…" },
  undo: { zh: "撤銷上一步", en: "Undo" },
  restartTurn: { zh: "重來本回合", en: "Restart turn" },
  undoLeft: { zh: "剩 {n} 次", en: "{n} left" },
  reclaim: { zh: "奪回控制", en: "Reclaim control" },
  joining: { zh: "加入中…", en: "Joining…" },
  joiningRetry: { zh: "加入中…重試 {n}/{max}", en: "Joining… retry {n}/{max}" },
  connRestored: { zh: "連線已恢復", en: "Connection restored" },
  revealTitle: { zh: "確認移動", en: "Confirm Move" },
  revealBody: { zh: "此移動將揭露 {n} 格新區域，確認後不可撤銷。", en: "This move reveals {n} new cells and cannot be undone once confirmed." },
  irreversibleBody: { zh: "此動作不可撤銷，確認後立即生效。", en: "This action cannot be undone once confirmed." },
  movePreviewLine: { zh: "{piece}：({fx}, {fy}) → ({tx}, {ty}) · {ap} AP", en: "{piece}: ({fx}, {fy}) → ({tx}, {ty}) · {ap} AP" },
  actionPreviewLine: { zh: "{what} · {ap} AP", en: "{what} · {ap} AP" },
  dontRemind: { zh: "單人模式不再提醒", en: "Don't remind me in single player" },
};
function t(key: string, vars?: Record<string, string | number>): string {
  let s = (DICT[key] && DICT[key][lang]) || key;
  if (vars) for (const k of Object.keys(vars)) s = s.replace("{" + k + "}", String(vars[k]));
  return s;
}
function setLang(l: Lang) {
  lang = l;
  localStorage.setItem("lieguo.lang", l);
  document.documentElement.lang = l === "zh" ? "zh-Hant" : "en";
  render();
}

/* ============================== constants / helpers ============================== */
const PIECE_TYPES: PieceType[] = ["king", "queen", "rook", "bishop", "knight", "pawn"];
const ARMY_TYPES: PieceType[] = ["queen", "rook", "bishop", "knight", "pawn"];
const GLYPH: Record<PieceType, { zh: string; en: string }> = {
  king: { zh: "王", en: "K" }, queen: { zh: "后", en: "Q" }, rook: { zh: "車", en: "R" },
  bishop: { zh: "象", en: "B" }, knight: { zh: "馬", en: "N" }, pawn: { zh: "兵", en: "P" },
};
const ROLE: Record<PieceType, { zh: string; en: string }> = {
  king: { zh: "國之心臟 · 被吃即滅國", en: "Heart of the nation — lose him, lose all" },
  queen: { zh: "全能獵手 · 直斜皆行", en: "All-round hunter, straight and diagonal" },
  rook: { zh: "直線重炮", en: "Straight-line heavy gun" },
  bishop: { zh: "斜線刺客", en: "Diagonal assassin" },
  knight: { zh: "跳躍奇襲 · 無視地形", en: "Leaping raider, ignores terrain" },
  pawn: { zh: "圈地主力 · 唯一能佔領土", en: "Territory maker — only pawns claim land" },
};
const HOW: Record<PieceType, { zh: string; en: string }> = {
  king: { zh: "八方向逐格走。所有國家的王位置永遠可見；王被吃，棋子、領土與金錢全歸吃王者。", en: "Steps one cell in any of 8 directions. Every King is always visible; whoever captures a King inherits that nation's pieces, land and gold." },
  queen: { zh: "沿直線或斜線滑行，沿途地形耗點加總，不能跳過棋子。視野最遠，獵王主力。", en: "Slides straight or diagonal, paying terrain cost along the way; cannot jump pieces. Longest vision — the prime King-hunter." },
  rook: { zh: "沿直線滑行，沿途地形耗點加總，不能跳過棋子。", en: "Slides in straight lines, paying terrain cost along the way; cannot jump pieces." },
  bishop: { zh: "沿斜線滑行，沿途地形耗點加總，不能跳過棋子。", en: "Slides diagonally, paying terrain cost along the way; cannot jump pieces." },
  knight: { zh: "跳 L 形（2+1），一次 2 AP，無視中間地形與棋子，一回合最多跳兩次。", en: "Leaps in an L (2+1) for 2 AP, ignoring terrain and pieces in between; at most twice per turn." },
  pawn: { zh: "八方向逐格走。只有兵能圈地：自身 3×3 是領土，兵/哨站圍起來的區域也算（斜接算封閉）。兵還能蓋哨站與軍營、重建首都。", en: "Steps in 8 directions. Only pawns claim land: their 3×3, plus areas enclosed by pawns/outposts (diagonal contact seals). Pawns also build outposts, barracks and rebuild capitals." },
};
const NATION_COLORS = ["#e3b341", "#e05252", "#4a90d9", "#4caf7d", "#9b6dd6", "#e8862e", "#d7dee8", "#3aa6a0"];
const NATION_NAMES: { zh: string; en: string }[] = [
  { zh: "金獅國", en: "Golden Lion" }, { zh: "赤炎國", en: "Crimson" },
  { zh: "蒼藍國", en: "Azure" }, { zh: "翠林國", en: "Verdant" },
  { zh: "紫電國", en: "Violet" }, { zh: "橙沙國", en: "Amber" },
  { zh: "霜白國", en: "Frost" }, { zh: "玄武國", en: "Onyx" },
];
const TERRAIN_COLOR: Record<string, string> = {
  plain: "#7d9b63", desert: "#d9b36c", mountain: "#757d8a", river: "#3e7cb1",
};
const TERRAIN_COST_UI: Record<string, number> = { plain: 1, desert: 2, mountain: 3, river: 3 };

const $app = document.getElementById("app") as HTMLElement;
function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
let rng: () => number = Math.random;
function toast(msg: string, bad = false) {
  let wrap = document.querySelector(".toast-wrap") as HTMLElement | null;
  if (!wrap) { wrap = document.createElement("div"); wrap.className = "toast-wrap"; document.body.appendChild(wrap); }
  const el = document.createElement("div");
  el.className = "toast" + (bad ? " bad" : "");
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3200);
  while (wrap.children.length > 3) wrap.firstChild?.remove();
}
function confirmModal(msg: string): Promise<boolean> {
  return new Promise((res) => {
    const ov = document.createElement("div");
    ov.className = "overlay modal-wrap";
    ov.innerHTML = `<div class="modal"><p>${esc(msg)}</p>
      <div class="row" style="margin-top:14px">
        <button class="btn small" data-a="no" style="flex:1">${t("cancel")}</button>
        <button class="btn small gold" data-a="yes" style="flex:1">${t("confirm")}</button>
      </div></div>`;
    ov.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).dataset?.a;
      if (a || e.target === ov) { ov.remove(); res(a === "yes"); }
    });
    document.body.appendChild(ov);
  });
}

/* ============================== storage ============================== */
const LS_SAVE = "lieguo.single.save.v1";
const LS_SESSIONS = "lieguo.sessions.v1";
const LS_NAME = "lieguo.name";
const LS_SPEED = "lieguo.botSpeed";
interface SingleSave {
  current: GameState;
  turnStart: GameState | null;
  actionLog: string[];
  savedAt: number;
  god: boolean;
}
/** Load a single-player save, accepting every historical shape:
 *  current {current,turnStart,actionLog,savedAt,god},
 *  previous {state,savedAt,god}, and a bare GameState. */
function loadSave(): SingleSave | null {
  try {
    const s = localStorage.getItem(LS_SAVE);
    if (!s) return null;
    const raw = JSON.parse(s) as any;
    const isState = (v: any) => !!v && Array.isArray(v.nations) && Array.isArray(v.terrain);
    if (isState(raw?.current)) {
      return {
        current: raw.current,
        turnStart: isState(raw.turnStart) ? raw.turnStart : null,
        actionLog: Array.isArray(raw.actionLog) ? raw.actionLog.filter((x: any) => typeof x === "string").slice(-200) : [],
        savedAt: typeof raw.savedAt === "number" ? raw.savedAt : Date.now(),
        god: !!raw.god,
      };
    }
    if (isState(raw?.state)) {
      return { current: raw.state, turnStart: null, actionLog: [], savedAt: raw.savedAt ?? Date.now(), god: !!raw.god };
    }
    if (isState(raw)) {
      return { current: raw, turnStart: null, actionLog: [], savedAt: Date.now(), god: false };
    }
    return null;
  } catch { return null; }
}
function writeSave() {
  if (!G.state) return;
  try {
    const save: SingleSave = {
      current: G.state,
      turnStart: turnStartSnapshot,
      actionLog: actionLog.slice(-200),
      savedAt: Date.now(),
      god: G.god,
    };
    localStorage.setItem(LS_SAVE, JSON.stringify(save));
  } catch { /* storage full: keep playing */ }
}
function clearSave() { localStorage.removeItem(LS_SAVE); }

interface Session { roomId: string; code: string; token: string; seat: number; name: string; updatedAt: number; phase?: string }
function loadSessions(): Session[] {
  try { return JSON.parse(localStorage.getItem(LS_SESSIONS) || "[]") as Session[]; } catch { return []; }
}
function upsertSession(s: Session) {
  const list = loadSessions().filter((x) => x.roomId !== s.roomId);
  list.unshift(s);
  localStorage.setItem(LS_SESSIONS, JSON.stringify(list.slice(0, 12)));
}
function removeSession(roomId: string) {
  localStorage.setItem(LS_SESSIONS, JSON.stringify(loadSessions().filter((x) => x.roomId !== roomId)));
}

/* ============================== app state ============================== */
type Screen = "home" | "singleSetup" | "codex" | "tutorial" | "mpCreate" | "mpJoin" | "mpMatch" | "sessions" | "waiting" | "game";
let screen: Screen = "home";
let codexSel: PieceType | null = null;

interface ViewLike {
  size: number; terrain: string[]; oil: number[]; phase: Phase | string; round: number;
  order: number[]; turnPos: number; currentNation: number;
  pieces: any[]; outposts: any[]; barracks: any[]; bridges: number[];
  claimsOwner: number[]; nations: any[]; log: any[]; winner: number | null;
  pickOrder: number[]; pickPos: number; myNation: number | null;
  alliances: [number, number][]; pacts: any[]; invites: any[]; deadline?: number;
}
interface GameUI {
  mode: "single" | "multi";
  state: GameState | null;          // single only (authoritative local)
  view: ViewLike | null;
  myNation: number;
  god: boolean;
  busy: boolean;                     // bots running (single)
  selectedId: number | null;
  moves: MoveOption[];
  recruitType: PieceType | null;
  recruitCellsSet: Set<number>;
  capitalPreview: { x: number; y: number } | null;
  movePreview: { pieceId: number; x: number; y: number; path: { x: number; y: number }[] } | null;
  army: Record<string, number> | null;
  armySent: boolean;
  speed: number;                     // ms between bot steps
  endedShown: boolean;
}
const G: GameUI = {
  mode: "single", state: null, view: null, myNation: 0, god: false, busy: false,
  selectedId: null, moves: [], recruitType: null, recruitCellsSet: new Set(),
  capitalPreview: null, movePreview: null, army: null, armySent: false,
  speed: Number(localStorage.getItem(LS_SPEED) ?? 180), endedShown: false,
};
/* ---- single-player undo snapshots (memory only; turnStart + actionLog persist) ---- */
interface TurnSnapshot { state: GameState; actionLogLen: number }
const UNDO_STACK_MAX = 30;
const TURN_SNAPSHOTS_MAX = 3;
const ACTION_LOG_MAX = 200;
let undoStack: TurnSnapshot[] = [];            // state before each player action
let turnStartSnapshot: GameState | null = null;
let turnStartActionLogLen = 0;
let recentTurnSnapshots: TurnSnapshot[] = [];  // last ≤3 player-turn starts
let actionLog: string[] = [];                  // player action kinds, ≤200
let turnStartCaptured = false;                 // turnStart already taken for this player turn
function cloneState<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }
function resetSingleUndo() {
  undoStack = []; turnStartSnapshot = null; turnStartActionLogLen = 0;
  recentTurnSnapshots = []; actionLog = []; turnStartCaptured = false;
}
/** Capture the turn-start snapshot the first time we observe a fresh player turn. */
function maybeNotePlayerTurnStart() {
  if (G.mode !== "single" || !G.state) return;
  const st = G.state as any;
  if (st.phase !== "playing" || currentNationSafe() !== G.myNation) {
    if (st.phase === "playing") turnStartCaptured = false;
    return;
  }
  if (turnStartCaptured) return;
  turnStartCaptured = true;
  turnStartSnapshot = cloneState(G.state);
  turnStartActionLogLen = actionLog.length;
  recentTurnSnapshots.push({ state: cloneState(G.state), actionLogLen: actionLog.length });
  if (recentTurnSnapshots.length > TURN_SNAPSHOTS_MAX)
    recentTurnSnapshots.splice(0, recentTurnSnapshots.length - TURN_SNAPSHOTS_MAX);
}
function restoreSingleState(state: GameState) {
  G.state = cloneState(state);
  G.selectedId = null; G.moves = []; G.recruitType = null; G.recruitCellsSet = new Set();
  const me = (G.state as any).nations?.[G.myNation];
  G.god = (G.state as any).phase === "playing" && !!me && me.alive === false;
  G.endedShown = (G.state as any).phase === "ended";
  refreshSingleView();
  writeSave();
  updateGameUI();
  checkInvites();
  void maybeRunBots(); // restored into a bot turn (e.g. undoing off-turn diplomacy)
}
function singleUndo() {
  if (G.mode !== "single" || !G.state || G.busy) return; // never during bot turns
  const entry = undoStack.pop();
  if (!entry) return;
  actionLog.pop();
  // If this steps back across a turn boundary (e.g. undoing endTurn after the
  // bots have played), re-point turnStart at that earlier turn's snapshot.
  const restoredRound = (entry.state as any).round;
  const curRound = (G.state as any).round;
  if (restoredRound !== curRound || !turnStartSnapshot) {
    const match = [...recentTurnSnapshots].reverse()
      .find((s) => (s.state as any).round === restoredRound && s.actionLogLen <= actionLog.length);
    if (match) {
      turnStartSnapshot = cloneState(match.state);
      turnStartActionLogLen = match.actionLogLen;
    }
  }
  // Restored state is normally mid player-turn (do not re-capture turnStart);
  // off-turn diplomacy snapshots restore into a bot turn instead.
  turnStartCaptured = safe(() => currentNation(entry.state), -1) === G.myNation;
  restoreSingleState(entry.state);
}
function singleRestartTurn() {
  if (G.mode !== "single" || !G.state || G.busy || !turnStartSnapshot) return;
  undoStack = [];
  actionLog = actionLog.slice(0, turnStartActionLogLen);
  turnStartCaptured = true;
  restoreSingleState(turnStartSnapshot);
}

/* multiplayer connection */
interface UndoInfo { undoable: boolean; reason?: string; remaining?: number }
const MPX = {
  ws: null as WebSocket | null, roomId: "", code: "", token: "", seat: -1,
  hostSeat: -1, seats: [] as any[], config: null as any, phase: "",
  deadline: 0, connected: false, reconnects: 0, closedByUser: false,
  matched: null as boolean | null, pingTimer: 0 as unknown as ReturnType<typeof setInterval>,
  undo: null as UndoInfo | null,
  lastSeq: -1,
  reconnectTimer: 0 as unknown as ReturnType<typeof setTimeout> | 0,
  pongTimer: 0 as unknown as ReturnType<typeof setTimeout> | 0,
  everConnected: false,
  connBanner: "" as "" | "reconnecting" | "restored",
  connBannerTimer: 0 as unknown as ReturnType<typeof setTimeout> | 0,
};
/* Optimistic preview of one interior (own-territory, non-capture) move. */
let optimistic: { pieceId: number; fromX: number; fromY: number; toX: number; toY: number;
  timer: ReturnType<typeof setTimeout> } | null = null;
function clearOptimistic(revert: boolean) {
  if (!optimistic) return;
  clearTimeout(optimistic.timer);
  if (revert && G.view) {
    const p = G.view.pieces.find((x: any) => x.id === optimistic!.pieceId);
    if (p && p.x === optimistic.toX && p.y === optimistic.toY) {
      p.x = optimistic.fromX; p.y = optimistic.fromY;
    }
  }
  optimistic = null;
}
let installPrompt: any = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; if (screen === "home") render(); });

function nationName(n: any, idx?: number): string {
  const i = idx ?? n?.id ?? 0;
  const raw = n?.name as string | undefined;
  if (raw) {
    const hit = NATION_NAMES.find((x) => x.zh === raw);
    if (hit) return hit[lang];
    return raw;
  }
  return (NATION_NAMES[i % NATION_NAMES.length] as any)[lang];
}
function nationColor(n: any, idx?: number): string {
  if (n?.color) return n.color;
  const ci = typeof n?.colorIdx === "number" ? n.colorIdx : (idx ?? n?.id ?? 0);
  return NATION_COLORS[((ci % 8) + 8) % 8] as string;
}
function viewNation(id: number): any { return G.view?.nations?.[id]; }

/* ============================== battle-log formatter ============================== */
/* Engine LogEntry may carry code + params (nation ids in params.a/b, piece
 * type in params.piece, money in params.amount/gift). Convention used here:
 * a = actor, b = target/other party. Unknown codes and entries without a
 * code fall back to the engine's Chinese text. */
export interface LogEntryLike {
  round?: number; text?: string; kind?: string;
  code?: string; params?: Record<string, string | number>;
}
const EN_NATION_NAMES = ["Golden Lion", "Crimson", "Azure", "Verdant", "Violet", "Amber", "Frost", "Onyx"];
const PIECE_LABEL: Record<string, { zh: string; en: string }> = {
  king: { zh: "王", en: "King" }, queen: { zh: "后", en: "Queen" },
  rook: { zh: "車", en: "Rook" }, bishop: { zh: "象", en: "Bishop" },
  knight: { zh: "馬", en: "Knight" }, pawn: { zh: "兵", en: "Pawn" },
};
export function formatLog(entry: LogEntryLike, forLang: Lang, nations?: any[] | null): string {
  const fallback = String(entry?.text ?? "");
  const code = entry?.code;
  if (!code) return fallback;
  const p = entry.params || {};
  const num = (...keys: string[]): number | undefined => {
    for (const k of keys) if (typeof p[k] === "number") return p[k] as number;
    return undefined;
  };
  const nameOf = (id: number | undefined): string => {
    if (id === undefined || !Number.isFinite(id)) return "?";
    const n = nations?.[id];
    const ci = typeof n?.colorIdx === "number" ? n.colorIdx : id;
    if (forLang === "en") return EN_NATION_NAMES[((ci % 8) + 8) % 8] as string;
    if (n?.name) return String(n.name);
    return (NATION_NAMES[((ci % 8) + 8) % 8] as { zh: string }).zh;
  };
  const A = nameOf(num("a"));
  const B = nameOf(num("b"));
  const hasB = num("b") !== undefined;
  const piece = typeof p.piece === "string" ? (PIECE_LABEL[p.piece]?.[forLang] ?? p.piece) : "";
  const piece2 = typeof p.piece2 === "string" ? (PIECE_LABEL[p.piece2]?.[forLang] ?? p.piece2)
    : typeof p.captured === "string" ? (PIECE_LABEL[p.captured]?.[forLang] ?? p.captured) : "";
  const amount = num("amount", "gift", "cost", "budget", "income");
  const gift = num("gift", "amount");
  const round = num("round") ?? entry.round;
  const count = num("count", "nationCount", "n", "nations");
  const zh = forLang === "zh";
  switch (code) {
    case "game.start":
      return zh ? `新局開始：${count ?? "?"} 國爭霸。依隨機順序選首都，先選者預算較少。`
        : `A new game begins: ${count ?? "?"} nations contend. Capitals are picked in random order; earlier pickers get less budget.`;
    case "capital.picked":
      return zh ? `${A} 定都${amount !== undefined ? `，開局預算 ${amount}` : ""}。`
        : `${A} founded its capital${amount !== undefined ? ` (starting budget ${amount})` : ""}.`;
    case "war.start": case "game.war_start": case "battle.start": case "armies.deployed":
      return zh ? "各國軍隊佈置完成，戰爭開始。吃掉敵王或佔領 90% 陸地獲勝。"
        : "Armies are deployed — war begins. Capture every rival King or claim 90% of the land to win.";
    case "alliance.proposed":
      return zh ? `${A} 向 ${B} 提議結盟${gift ? `，贈金 ${gift} 託管中` : ""}。`
        : `${A} proposed an alliance to ${B}${gift ? `, offering ${gift} gold (held in escrow)` : ""}.`;
    case "alliance.formed":
      return zh ? `${A} 與 ${B} 結盟${gift ? `（贈金 ${gift}）` : ""}。`
        : `${A} and ${B} formed an alliance${gift ? ` (gift of ${gift} gold)` : ""}.`;
    case "alliance.rejected":
      return zh ? `${B} 拒絕了 ${A} 的結盟邀請${gift ? "，贈金退回" : ""}。`
        : `${B} rejected ${A}'s alliance invitation${gift ? "; the gift was refunded" : ""}.`;
    case "alliance.dissolved":
      return zh ? `${A} 解除與 ${B} 的結盟${amount !== undefined ? `，付 ${amount} 錢補償` : ""}，5 回合內不能互打。`
        : `${A} dissolved its alliance with ${B}${amount !== undefined ? `, paying ${amount} gold in compensation` : ""}; neither may attack for 5 rounds.`;
    case "alliance.forced_break":
      return hasB
        ? (zh ? `久無戰事，${A} 與 ${B} 的盟約被迫解除，5 回合停戰。`
          : `After long peace, the alliance between ${A} and ${B} was forcibly dissolved; 5-round truce.`)
        : (zh ? "只剩兩國，盟約強制解除，5 回合停戰。"
          : "Only two nations remain — their alliance was forcibly dissolved; 5-round truce.");
    case "alliance.betrayed": case "betrayal":
      return zh ? `⚔ ${A} 翻臉攻擊盟友 ${B}！${B} 接下來 5 回合 AP 雙倍。`
        : `⚔ ${A} betrayed its ally ${B}! ${B} gains double AP for the next 5 rounds.`;
    case "invite.expired":
      return zh ? `${A} 對 ${B} 的結盟邀請到期${gift ? "，贈金退回" : ""}。`
        : `${A}'s alliance invitation to ${B} expired${gift ? "; the gift was refunded" : ""}.`;
    case "capture":
      if (piece && piece2)
        return zh ? `${A} 的${piece}吃掉 ${B} 的${piece2}。`
          : `${A}'s ${piece} captured ${B}'s ${piece2}.`;
      if (piece)
        return zh ? `${A} 吃掉 ${B} 的${piece}。`
          : `${A} captured ${B}'s ${piece}.`;
      return zh ? `${A} 吃掉 ${B} 的一隻棋子。` : `${A} captured one of ${B}'s pieces.`;
    case "eliminated": case "king.eliminated":
      return hasB
        ? (zh ? `👑 ${B} 的王被 ${A} 吃掉，滅國！其棋子、領土與錢全歸 ${A}。`
          : `👑 ${B}'s King fell to ${A} — ${B} is eliminated! Its pieces, land and gold go to ${A}.`)
        : (zh ? `👑 ${A} 滅國！` : `👑 ${A} has been eliminated!`);
    case "capital.destroyed":
      return hasB
        ? (zh ? `🏚 ${A} 攻陷 ${B} 的首都！首都毀掉（可花錢重建）。`
          : `🏚 ${A} razed ${B}'s capital! It can be rebuilt for gold.`)
        : (zh ? `🏚 ${A} 的首都被攻陷毀掉。` : `🏚 ${A}'s capital was razed.`);
    case "barracks.destroyed":
      return hasB
        ? (zh ? `${A} 拆掉 ${B} 的軍營，+2 AP。` : `${A} destroyed ${B}'s barracks (+2 AP).`)
        : (zh ? `${A} 的軍營被拆掉。` : `${A}'s barracks was destroyed.`);
    case "outpost.destroyed":
      return hasB
        ? (zh ? `${A} 拆掉 ${B} 的哨站，+2 AP。` : `${A} destroyed ${B}'s outpost (+2 AP).`)
        : (zh ? `${A} 的哨站被拆掉。` : `${A}'s outpost was destroyed.`);
    case "bridge.built":
      return zh ? `${A} 的橋完工了。` : `${A}'s bridge is complete.`;
    case "bridge.building": case "build.bridge":
      return zh ? `${A} 的${piece || "棋子"}在河上施工蓋橋，下回合不能動。`
        : `${A}'s ${piece || "piece"} is building a bridge and cannot move next turn.`;
    case "recruit":
      return zh ? `${A} 招募${piece || "新棋"}${amount !== undefined ? `（${amount} 金）` : ""}。`
        : `${A} recruited a ${piece || "new piece"}${amount !== undefined ? ` (${amount} gold)` : ""}.`;
    case "build.outpost": {
      const cells = num("cells", "anchored");
      return zh ? `${A} 蓋哨站${cells ? `，錨住 ${cells} 格圍地為永久領土` : ""}。`
        : `${A} built an outpost${cells ? `, anchoring ${cells} enclosed cells as permanent land` : ""}.`;
    }
    case "build.barracks":
      return zh ? `${A} 蓋軍營，新棋可在其周圍招募。`
        : `${A} built a barracks; new pieces can be recruited around it.`;
    case "rebuild": case "capital.rebuilt":
      return zh ? `${A} 重建首都。` : `${A} rebuilt its capital.`;
    case "income": {
      const ap = num("ap", "apGain");
      return zh ? `第 ${round ?? "?"} 回合：${A} 收入 +${amount ?? "?"} 錢${ap !== undefined ? `，AP +${ap}` : ""}。`
        : `Round ${round ?? "?"}: ${A} gained +${amount ?? "?"} gold income${ap !== undefined ? ` and +${ap} AP` : ""}.`;
    }
    case "round.start":
      return zh ? `—— 第 ${round ?? "?"} 回合 ——` : `—— Round ${round ?? "?"} ——`;
    case "surrender":
      return zh ? `${A} 投降，滅亡。` : `${A} surrendered and is eliminated.`;
    case "win.last":
      return zh ? `🏆 ${A} 成為最後存活的國家，獲勝！`
        : `🏆 ${A} is the last nation standing and wins!`;
    case "win.territory":
      return zh ? `🏆 ${A} 領土達陸地 90%，獲勝！`
        : `🏆 ${A} claimed 90% of the land and wins!`;
    default:
      return fallback;
  }
}

/* Reject reason codes (undo + general) -> human text. */
const REJECT_REASONS: Record<string, { zh: string; en: string }> = {
  fog: { zh: "探霧不可撤：這步揭露了新視野", en: "Cannot undo: that move revealed new fog" },
  capture: { zh: "吃子後不可撤", en: "Cannot undo after a capture" },
  diplomacy: { zh: "外交後不可撤", en: "Cannot undo after diplomacy" },
  end_turn: { zh: "回合已結束，不可撤", en: "Cannot undo: the turn has ended" },
  limit: { zh: "本回合撤銷次數已用完", en: "Undo limit for this turn reached" },
  no_undo: { zh: "沒有可撤銷的步驟", en: "Nothing to undo" },
  nothing: { zh: "沒有可撤銷的步驟", en: "Nothing to undo" },
  empty: { zh: "沒有可撤銷的步驟", en: "Nothing to undo" },
  not_your_turn: { zh: "還沒輪到你", en: "Not your turn yet" },
  game_over: { zh: "對局已結束", en: "The game is over" },
  phase: { zh: "目前階段不能這樣做", en: "Not allowed in this phase" },
  abandoned: { zh: "你已被電腦接管，請先奪回控制", en: "A bot has taken over your seat — reclaim control first" },
  not_abandoned: { zh: "你仍在控制中", en: "You are still in control" },
  build: { zh: "蓋建築後不可撤", en: "Cannot undo after building" },
  recruit: { zh: "招募後不可撤", en: "Cannot undo after recruiting" },
  invalid: { zh: "這步不合法", en: "That move is not legal" },
};
function rejectReasonText(reason: unknown, message?: unknown): string {
  if (typeof reason === "string" && REJECT_REASONS[reason]) return REJECT_REASONS[reason][lang];
  if (typeof message === "string" && message) return message;
  if (typeof reason === "string" && reason) return reason;
  return "✕";
}
function myTurn(): boolean {
  return !!G.view && G.view.phase === "playing" && G.view.currentNation === G.myNation && !G.god;
}
function pieceById(id: number | null): any {
  return G.view?.pieces.find((p) => p.id === id) || null;
}

/* ============================== screens ============================== */
const CFG = { size: 40 as 30 | 40 | 50, nationCount: 6, difficulty: "normal" as Difficulty, seed: "", botFill: true };
function playerName(): string { return localStorage.getItem(LS_NAME) || ""; }

function render() {
  document.title = t("title") + " Kingdoms Gambit";
  updateConnBanner();
  if (screen === "home") renderHome();
  else if (screen === "singleSetup") renderSingleSetup();
  else if (screen === "codex") renderCodex();
  else if (screen === "tutorial") renderTutorial();
  else if (screen === "mpCreate" || screen === "mpJoin" || screen === "mpMatch") renderMpForm(screen);
  else if (screen === "sessions") renderSessions();
  else if (screen === "waiting") renderWaiting();
  else if (screen === "game") renderGame();
}
function go(s: Screen) { screen = s; render(); window.scrollTo(0, 0); }
function langToggleHTML(): string {
  return `<button class="chip-btn ${lang === "zh" ? "on" : ""}" data-lang="zh">中文</button>
          <button class="chip-btn ${lang === "en" ? "on" : ""}" data-lang="en">English</button>`;
}
function bindLang(root: ParentNode) {
  root.querySelectorAll("[data-lang]").forEach((b) =>
    b.addEventListener("click", () => setLang((b as HTMLElement).dataset.lang as Lang)));
}
function pageHead(title: string): string {
  return `<div class="page-head"><button class="back" id="btn-back">${t("back")}</button>
    <h2>${esc(title)}</h2>${langToggleHTML()}</div>`;
}
function bindPageHead() {
  document.getElementById("btn-back")?.addEventListener("click", () => go("home"));
  bindLang($app);
}

function renderHome() {
  const save = loadSave();
  const saveInfo = save
    ? `${t("round")} ${save.current.round} · ${save.current.nations.length} ${t("nations")} · ${new Date(save.savedAt).toLocaleString(lang === "zh" ? "zh-TW" : "en")}`
    : "";
  $app.innerHTML = `
  <div class="hero"><div class="hero-bg"></div><div class="hero-shade"></div>
    <div class="hero-in">
      <div class="hero-top">${langToggleHTML()}</div>
      <div class="title"><h1>${lang === "zh" ? "列國棋局" : "KINGDOMS"}</h1>
        <div class="en">${lang === "zh" ? "KINGDOMS GAMBIT" : "GAMBIT"}</div>
        <div class="sub">${t("subtitle")}</div></div>
      <div class="menu">
        ${save ? `<div class="continue-bar"><span>▶ <b>${t("continueGame")}</b><br><span class="muted small">${esc(saveInfo)}</span></span>
          <span class="sp"></span><button class="btn small gold" id="btn-continue">${t("resume")}</button></div>` : ""}
        <button class="btn gold" id="btn-single">${t("single")}<span class="en-s">${lang === "zh" ? "SINGLE PLAYER" : ""}</span></button>
        <div class="sect">— ${t("multiplayer")} —</div>
        <div class="grid4">
          <button class="btn ghost" id="btn-create">${t("createRoom")}</button>
          <button class="btn ghost" id="btn-join">${t("joinRoom")}</button>
          <button class="btn ghost" id="btn-match">${t("quickMatch")}</button>
          <button class="btn ghost" id="btn-sessions">${t("resumeOnline")}</button>
        </div>
        <div class="grid2">
          <button class="btn ghost" id="btn-codex">${t("codex")}<span class="en-s">${lang === "zh" ? "CODEX" : ""}</span></button>
          <button class="btn ghost" id="btn-tutorial">${t("tutorial")}</button>
        </div>
        ${installPrompt ? `<button class="btn ghost small" id="btn-install">⬇ ${t("install")}</button>` : ""}
      </div>
    </div>
  </div>`;
  bindLang($app);
  const on = (id: string, fn: () => void) => document.getElementById(id)?.addEventListener("click", fn);
  on("btn-single", () => go("singleSetup"));
  on("btn-codex", () => go("codex"));
  on("btn-tutorial", () => go("tutorial"));
  on("btn-create", () => go("mpCreate"));
  on("btn-join", () => go("mpJoin"));
  on("btn-match", () => go("mpMatch"));
  on("btn-sessions", () => go("sessions"));
  on("btn-continue", continueSingle);
  on("btn-install", async () => { installPrompt?.prompt(); installPrompt = null; render(); });
}

function configFormHTML(withSeed: boolean, withBotFill: boolean): string {
  const sizeBtn = (s: number, label: string) =>
    `<button data-size="${s}" class="${CFG.size === s ? "on" : ""}">${s}×${s}<br><span class="small">${label}</span></button>`;
  const diffBtn = (d: Difficulty) =>
    `<button data-diff="${d}" class="${CFG.difficulty === d ? "on" : ""}">${t(d)}</button>`;
  return `
  <div class="card"><h3>${t("mapSize")}</h3>
    <div class="seg" id="seg-size">${sizeBtn(30, t("sizeFast"))}${sizeBtn(40, t("sizeBalanced"))}${sizeBtn(50, t("sizeGrand"))}</div>
    <div class="row" style="margin-top:12px"><span>${t("nations")}（4–8）</span><span class="sp"></span>
      <div class="stepper"><button id="nat-minus">−</button><span class="val" id="nat-val">${CFG.nationCount}</span><button id="nat-plus">＋</button></div></div>
    <h3 style="margin-top:14px">${t("difficulty")}</h3>
    <div class="seg" id="seg-diff">${diffBtn("easy")}${diffBtn("normal")}${diffBtn("hard")}</div>
    ${withSeed ? `<label class="f" style="margin-top:12px">${t("seed")}<input id="in-seed" inputmode="numeric" placeholder="${t("seedPh")}" value="${esc(CFG.seed)}"></label>` : ""}
    ${withBotFill ? `<div class="row" style="margin-top:14px"><span>${t("botFill")}</span><span class="sp"></span>
      <div class="toggle ${CFG.botFill ? "on" : ""}" id="tg-botfill"><span class="tk"></span></div></div>` : ""}
  </div>`;
}
function bindConfigForm() {
  document.querySelectorAll("#seg-size button").forEach((b) => b.addEventListener("click", () => {
    CFG.size = Number((b as HTMLElement).dataset.size) as 30 | 40 | 50;
    if (CFG.size === 50 && CFG.nationCount < 6) CFG.nationCount = 8;
    render();
  }));
  document.querySelectorAll("#seg-diff button").forEach((b) => b.addEventListener("click", () => {
    CFG.difficulty = (b as HTMLElement).dataset.diff as Difficulty; render();
  }));
  const setNat = (d: number) => {
    CFG.nationCount = Math.min(8, Math.max(4, CFG.nationCount + d));
    const v = document.getElementById("nat-val"); if (v) v.textContent = String(CFG.nationCount);
  };
  document.getElementById("nat-minus")?.addEventListener("click", () => setNat(-1));
  document.getElementById("nat-plus")?.addEventListener("click", () => setNat(1));
  document.getElementById("in-seed")?.addEventListener("input", (e) => { CFG.seed = (e.target as HTMLInputElement).value; });
  document.getElementById("tg-botfill")?.addEventListener("click", () => { CFG.botFill = !CFG.botFill; render(); });
}
function nameFieldHTML(): string {
  return `<label class="f">${t("yourName")}<input id="in-name" maxlength="16" placeholder="${t("namePh")}" value="${esc(playerName())}"></label>`;
}
function readName(): string {
  const v = (document.getElementById("in-name") as HTMLInputElement | null)?.value.trim() || "";
  const name = v || (lang === "zh" ? "玩家" : "Player");
  localStorage.setItem(LS_NAME, name);
  return name;
}

function renderSingleSetup() {
  $app.innerHTML = `<div class="page">${pageHead(t("single"))}
    ${configFormHTML(true, false)}
    <button class="btn gold" id="btn-start-single">${t("start")}</button>
    <p class="muted small" style="text-align:center">${lang === "zh"
      ? "每一步自動存檔，關掉也能回來繼續。離線也能玩。"
      : "Auto-saved every step — close it and resume anytime. Works offline."}</p></div>`;
  bindPageHead(); bindConfigForm();
  document.getElementById("btn-start-single")?.addEventListener("click", async () => {
    if (loadSave() && !(await confirmModal(t("overwriteQ")))) return;
    startSingle();
  });
}

function renderMpForm(kind: Screen) {
  const title = kind === "mpCreate" ? t("createRoom") : kind === "mpJoin" ? t("joinRoom") : t("quickMatch");
  const body = kind === "mpJoin"
    ? `<div class="card">${nameFieldHTML()}
        <label class="f" style="margin-top:12px">${t("roomCode")}
          <input id="in-code" maxlength="8" autocapitalize="characters" placeholder="${t("codePh")}" style="text-transform:uppercase;letter-spacing:.2em;font-size:18px"></label></div>
       <button class="btn gold" id="btn-go">${t("join")}</button>`
    : `<div class="card" style="margin-bottom:12px">${nameFieldHTML()}</div>
       ${configFormHTML(false, true)}
       <button class="btn gold" id="btn-go">${kind === "mpCreate" ? t("create") : t("match")}</button>`;
  $app.innerHTML = `<div class="page">${pageHead(title)}${body}</div>`;
  bindPageHead(); bindConfigForm();
  document.getElementById("btn-go")?.addEventListener("click", () => {
    if (kind === "mpCreate") void mpCreate();
    else if (kind === "mpJoin") void mpJoin();
    else void mpMatch();
  });
}

function renderSessions() {
  const list = loadSessions();
  $app.innerHTML = `<div class="page">${pageHead(t("resumeOnline"))}
    ${list.length === 0 ? `<div class="card"><p class="muted">${t("noSessions")}</p></div>` :
      list.map((s) => `<div class="card session-row">
        <div style="flex:1"><b style="letter-spacing:.18em;color:var(--gold)">${esc(s.code || s.roomId.slice(0, 6))}</b>
          <div class="muted small">${esc(s.name)} · ${t("seat")} ${s.seat + 1} · ${new Date(s.updatedAt).toLocaleString(lang === "zh" ? "zh-TW" : "en")}</div></div>
        <button class="btn small gold" data-resume="${esc(s.roomId)}">${t("resume")}</button>
        <button class="btn small danger" data-del="${esc(s.roomId)}">${t("remove")}</button></div>`).join("")}
  </div>`;
  bindPageHead();
  $app.querySelectorAll("[data-resume]").forEach((b) => b.addEventListener("click", () => {
    const s = loadSessions().find((x) => x.roomId === (b as HTMLElement).dataset.resume);
    if (s) connectRoom(s.roomId, s.code, s.token, s.seat, s.name);
  }));
  $app.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
    removeSession((b as HTMLElement).dataset.del as string); render();
  }));
}

function renderCodex() {
  const cards = PIECE_TYPES.map((p) => `
    <button class="piece-card" data-piece="${p}">
      <img src="/${p}-thumb.webp" alt="${t(p)}" loading="lazy">
      <div class="pc-in"><span class="price-badge">${PRICE[p] === 0 ? "—" : PRICE[p]}</span>
        <div class="nm">${t(p)} <span class="muted small">${GLYPH[p][lang === "zh" ? "en" : "zh"]}</span></div>
        <div class="role">${ROLE[p][lang]}</div></div>
    </button>`).join("");
  const terr = (["plain", "desert", "mountain", "river"] as const).map((k) => `
    <div class="terrain-row"><span class="sw" style="background:${TERRAIN_COLOR[k]}"></span>
      <div style="flex:1"><b>${t(k)}</b><div class="muted small">${{
        plain: lang === "zh" ? "移動耗 1，領土每格產 1 金。富裕但好打。" : "Move cost 1; claimed cells yield 1 gold. Rich but exposed.",
        desert: lang === "zh" ? "移動耗 2，領土不產金。石油多在這裡。" : "Move cost 2; claimed cells yield nothing. Oil hides here.",
        mountain: lang === "zh" ? "移動耗 3，領土每格產 1 金（挖礦），站上去視野 +2。天然屏障。" : "Move cost 3; claimed cells yield 1 gold (mining); +2 vision on top. A natural wall.",
        river: lang === "zh" ? "進河蓋橋：耗 3 並停一回合施工，橋好後走 1。" : "Entering builds a bridge: cost 3 and a turn of work; then crossing costs 1.",
      }[k]}</div></div><span class="muted small">${t("moveCost")} ${TERRAIN_COST_UI[k]}</span></div>`).join("");
  const builds = ([
    ["outpost", "#8a6a3b", lang === "zh" ? `兵花 ${OUTPOST_AP} AP + ${OUTPOST_COST} 金蓋，錨住圍地成永久領土，視野 3。被踩掉者 +2 AP。` : `Pawn builds for ${OUTPOST_AP} AP + ${OUTPOST_COST} gold; anchors enclosed land permanently, vision 3. Capturer gains +2 AP.`],
    ["barracks", "#6b4a8a", lang === "zh" ? `兵在自己領土花 ${BARRACKS_AP} AP + ${BARRACKS_COST} 金蓋；招募點（周圍 8 格），不限次數。被踩掉者 +2 AP。` : `Pawn builds on own land for ${BARRACKS_AP} AP + ${BARRACKS_COST} gold; a recruitment point (8 surrounding cells), unlimited uses. Capturer gains +2 AP.`],
    ["bridge", "#a9805a", lang === "zh" ? "棋子進河自動施工，完工後所有人可普通走過。" : "Built automatically when a piece enters a river; afterwards anyone may cross." ],
    ["oil", "#22242c", lang === "zh" ? `位置公開。有棋子站上去，每回合 +${OIL_INCOME} 金；只圍起來不算。` : `Publicly marked. A piece standing on it earns +${OIL_INCOME} gold per turn; enclosing alone earns nothing.`],
    ["capital", "#e3b341", lang === "zh" ? `永久領土 + 招募點。被敵棋踩進去就毀掉（不滅國），兵可花 ${REBUILD_AP} AP + ${REBUILD_COST} 金重建。` : `Permanent land and a recruitment point. An enemy stepping in razes it (not elimination); a pawn can rebuild for ${REBUILD_AP} AP + ${REBUILD_COST} gold.`],
  ] as const).map(([k, c, d]) => `
    <div class="terrain-row"><span class="sw" style="background:${c}"></span>
      <div style="flex:1"><b>${t(k)}</b><div class="muted small">${d}</div></div></div>`).join("");
  $app.innerHTML = `<div class="page">${pageHead(t("codex"))}
    <h3 style="margin:0;color:var(--gold);letter-spacing:.15em">${t("pieces")}</h3>
    <div class="codex-grid">${cards}</div>
    <h3 style="margin:4px 0 0;color:var(--gold);letter-spacing:.15em">${t("terrainBuild")}</h3>
    <div class="card">${terr}${builds}</div></div>`;
  bindPageHead();
  $app.querySelectorAll("[data-piece]").forEach((b) => b.addEventListener("click", () => {
    codexSel = (b as HTMLElement).dataset.piece as PieceType; showPieceDetail();
  }));
}
function showPieceDetail() {
  const p = codexSel; if (!p) return;
  const ov = document.createElement("div");
  ov.className = "overlay";
  ov.innerHTML = `<div class="sheet">
    <h3>${t(p)} · ${ROLE[p][lang]}<button class="x" data-x>✕</button></h3>
    <img src="/${p}.webp" alt="${t(p)}" style="width:100%;max-height:46dvh;object-fit:cover;object-position:top;border-radius:10px">
    <div class="stat-grid">
      <div class="stat"><b>${PRICE[p] === 0 ? "—" : PRICE[p]}</b><span>${t("price")}</span></div>
      <div class="stat"><b>${MP[p]}</b><span>${t("moveCap")}</span></div>
      <div class="stat"><b>${VISION[p]}</b><span>${t("vision")}</span></div>
      <div class="stat"><b>${GLYPH[p][lang]}</b><span>${lang === "zh" ? "棋盤字" : "Glyph"}</span></div>
    </div>
    <p>${HOW[p][lang]}</p>
    <div class="row">
      <button class="btn small" data-prev style="flex:1">← ${t(PIECE_TYPES[(PIECE_TYPES.indexOf(p) + 5) % 6] as PieceType)}</button>
      <button class="btn small" data-next style="flex:1">${t(PIECE_TYPES[(PIECE_TYPES.indexOf(p) + 1) % 6] as PieceType)} →</button>
    </div></div>`;
  ov.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    if (e.target === ov || el.dataset.x !== undefined) ov.remove();
    else if (el.dataset.prev !== undefined) { codexSel = PIECE_TYPES[(PIECE_TYPES.indexOf(p) + 5) % 6] as PieceType; ov.remove(); showPieceDetail(); }
    else if (el.dataset.next !== undefined) { codexSel = PIECE_TYPES[(PIECE_TYPES.indexOf(p) + 1) % 6] as PieceType; ov.remove(); showPieceDetail(); }
  });
  document.body.appendChild(ov);
}

function renderTutorial() {
  const zh = lang === "zh";
  const steps: [string, string][] = zh ? [
    ["目標", "吃掉所有敵國的王，或佔領 90% 陸地。王被吃＝滅國，棋子、領土、金錢全歸吃王者。"],
    ["選首都、配軍隊", "依隨機順序輪流選首都（先選預算較少），再用預算自由配軍隊，沒花完的留作開局資金。首都周圍緊密佈置，王在首都、強子內圈、兵外圈。"],
    ["行動點 AP", `每回合 +${AP_PER_TURN} AP（可攢，上限 ${AP_CAP}），自由分配給多隻棋子。移動逐格扣地形耗點（平原 1、沙漠 2、山 3、蓋橋進河 3），每隻棋另有移動上限；招募 ${RECRUIT_AP} AP、蓋哨站 ${OUTPOST_AP} AP、蓋軍營 ${BARRACKS_AP} AP，吃子不額外扣。`],
    ["圈地賺錢", "只有兵能圈地：兵的 3×3 是領土，兵/哨站圍起來的區域也算（斜接算封閉，敵子闖入會挖洞）。平原與山領土每格產 1 金，石油格有人站 +15/回合。兩國重疊的格子是爭議區，不產錢。"],
    ["招募與建築", `新棋只能生在首都或軍營周圍 8 格，出生當回合不能動。兵可在自己領土蓋軍營（${BARRACKS_COST} 金）推進招募點，蓋哨站（${OUTPOST_COST} 金）把圍地錨成永久領土。首被踩毀可花 ${REBUILD_COST} 金重建。`],
    ["外交", `提議結盟可附贈金提高成功率（對電腦擲骰、對真人等對方接受）。盟友不能互打；和平解除付 ${DISSOLVE_COST} 金＋5 回合停戰；結盟中直接攻擊是翻臉，被翻臉的一方 5 回合 AP 雙倍。`],
    ["霧與王", "地形永遠可見，霧只藏敵方棋子與建築；自己領土內全可見，山上視野 +2。所有國家的王位置永遠看得到——獵王與護王同時進行。"],
    ["存檔與續局", "單人每步自動存檔、離線可玩；多人房間存在伺服器，用房間碼或「連線續局」回來接著打。"],
  ] : [
    ["Goal", "Capture every rival King, or claim 90% of the land. A fallen King's pieces, land and gold all go to the capturer."],
    ["Capital & Army", "Pick capitals in random order (earlier pickers get less budget), then spend the budget on any army you like; leftovers become starting gold. Pieces deploy tightly around the capital — King on it, strong pieces inside, pawns outside."],
    ["Action Points", `Gain ${AP_PER_TURN} AP per turn (bankable up to ${AP_CAP}), shared freely among your pieces. Movement pays terrain cost per cell (plain 1, desert 2, mountain 3, bridging a river 3) and each piece has a move cap. Recruiting costs ${RECRUIT_AP} AP, outposts ${OUTPOST_AP}, barracks ${BARRACKS_AP}; captures cost nothing extra.`],
    ["Territory & Gold", "Only pawns claim land: their 3×3, plus anything enclosed by pawns/outposts (diagonal contact seals; intruders dig holes). Plain and mountain land yields 1 gold per cell; standing on oil yields +15/turn. Overlaps are disputed and yield nothing."],
    ["Recruiting & Building", `New pieces spawn beside your capital or a barracks and cannot move that turn. Pawns build barracks (${BARRACKS_COST} gold) on own land to push recruitment forward, and outposts (${OUTPOST_COST}) to anchor enclosed land forever. A razed capital can be rebuilt for ${REBUILD_COST}.`],
    ["Diplomacy", `Offer a gift to raise alliance odds (dice vs bots, accept/decline vs humans). Allies cannot attack each other; dissolving peacefully costs ${DISSOLVE_COST} gold plus a 5-round truce; attacking an ally is betrayal — the victim gains double AP for 5 rounds.`],
    ["Fog & Kings", "Terrain is always visible; fog hides enemy pieces and buildings only. Your own land is fully visible and mountains grant +2 vision. Every King is always visible — hunt and guard at once."],
    ["Saving & Resuming", "Single player auto-saves every step and works offline; online rooms live on the server — return via room code or Resume Online."],
  ];
  $app.innerHTML = `<div class="page">${pageHead(t("tutorial"))}
    <div class="card tut">${steps.map(([h, b], i) =>
      `<h3><span class="step-n">${i + 1}</span>${esc(h)}</h3><p>${esc(b)}</p>`).join("")}</div>
    <button class="btn gold" id="btn-tut-single">${t("single")}</button></div>`;
  bindPageHead();
  document.getElementById("btn-tut-single")?.addEventListener("click", () => go("singleSetup"));
}

/* ============================== waiting room ============================== */
function renderWaiting() {
  const isHost = MPX.seat === MPX.hostSeat;
  const seats = MPX.seats.length ? MPX.seats : [{ seat: MPX.seat, name: playerName(), host: isHost, ready: false }];
  const cfg = MPX.config || {};
  const seatRow = (s: any, i: number) => {
    const seatIdx = typeof s.seat === "number" ? s.seat : i;
    const isBot = s.isBot || s.bot;
    const name = s.name || s.playerName || (isBot ? t("bot") : t("emptySeat"));
    return `<div class="seat-row"><span class="dot" style="background:${NATION_COLORS[seatIdx % 8]}"></span>
      <div style="flex:1"><b>${esc(name)}</b>${seatIdx === MPX.seat ? ` <span class="muted small">(${t("you")})</span>` : ""}
        <div class="muted small">${t("seat")} ${seatIdx + 1}${seatIdx === MPX.hostSeat || s.host || s.isHost ? " · " + t("host") : ""}${isBot ? " · " + t("bot") : ""}</div></div>
      <span class="${s.ready ? "" : "muted"} small" style="${s.ready ? "color:var(--good);font-weight:800" : ""}">${isBot ? "✓" : s.ready ? "✓ " + t("ready") : t("notReady")}</span></div>`;
  };
  $app.innerHTML = `<div class="page">${pageHead(t("waitingRoom"))}
    <div class="card" style="text-align:center">
      <div class="muted small">${t("roomCode")}</div>
      <div class="code-big">${esc(MPX.code || "—")}</div>
      <button class="btn small" id="btn-copy">${t("copyCode")}</button>
      <div class="row" style="justify-content:center;margin-top:10px">
        <span class="conn-dot ${MPX.connected ? "" : "off"}"></span>
        <span class="small muted">${MPX.connected ? t("connected") : t("reconnecting")}</span></div>
      ${MPX.matched === false ? `<p class="small" style="color:var(--gold)">${t("searching")}</p>` : ""}
    </div>
    <div class="card"><h3>${t("nations")}</h3>${seats.map(seatRow).join("")}</div>
    ${isHost ? configFormHTML(false, true) : `<div class="card"><h3>${t("mapSize")}</h3>
      <p class="muted">${cfg.size || CFG.size}×${cfg.size || CFG.size} · ${cfg.nationCount || CFG.nationCount} ${t("nations")} · ${t(cfg.difficulty || CFG.difficulty)}</p></div>`}
    ${mySeatAbandoned() ? `<button class="btn gold" id="btn-reclaim">${t("reclaim")}</button>` : ""}
    ${isHost
      ? `<button class="btn gold" id="btn-start-mp">${t("startGame")}</button>`
      : `<button class="btn gold" id="btn-ready">${t("ready")} ✓</button>`}
    <button class="btn ghost" id="btn-leave">${t("leave")}</button>
  </div>`;
  bindPageHead();
  if (isHost) {
    bindConfigForm();
    // host config edits go to the server
    if (!$app.dataset.cfgHook) {
      $app.dataset.cfgHook = "1";
      $app.addEventListener("click", () => {
        if (screen === "waiting" && MPX.seat === MPX.hostSeat) setTimeout(sendConfig, 60);
      });
    }
  }
  document.getElementById("btn-copy")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(MPX.code); toast(t("copied")); } catch { toast(MPX.code); }
  });
  document.getElementById("btn-start-mp")?.addEventListener("click", () => { sendConfig(); wsSend({ type: "start" }); });
  document.getElementById("btn-ready")?.addEventListener("click", () => wsSend({ type: "ready" }));
  document.getElementById("btn-leave")?.addEventListener("click", () => { closeWs(); go("home"); });
  document.getElementById("btn-reclaim")?.addEventListener("click", () => wsSend({ type: "reclaim" }));
}
function sendConfig() {
  if (MPX.seat !== MPX.hostSeat) return;
  wsSend({ type: "config", config: { size: CFG.size, nationCount: CFG.nationCount, difficulty: CFG.difficulty, botFill: CFG.botFill } });
}

/* ============================== game screen ============================== */
let canvas: HTMLCanvasElement | null = null;
let boardSizePx = 320;
const cam = { scale: 8, ox: 0, oy: 0, fittedFor: 0 };
let terrainCache: { key: string; cvs: HTMLCanvasElement } | null = null;

function renderGame() {
  $app.innerHTML = `
  <div class="game">
    <div class="hud" id="hud"></div>
    <div class="order-bar" id="order-bar"></div>
    <div class="board-wrap" id="board-wrap">
      <canvas id="board"></canvas>
      <div class="banner" id="banner" style="display:none"></div>
      <div class="board-tools">
        <button id="bt-home" title="${t("home")}">⌂</button>
        <button id="bt-zoom-in">＋</button>
        <button id="bt-zoom-out">−</button>
        <button id="bt-fit">⛶</button>
        <button id="bt-capital">♔</button>
      </div>
    </div>
    <div class="action-bar" id="action-bar"></div>
  </div>`;
  canvas = document.getElementById("board") as HTMLCanvasElement;
  bindBoardPointer(canvas);
  const on = (id: string, fn: () => void) => document.getElementById(id)?.addEventListener("click", fn);
  on("bt-home", () => { if (G.mode === "multi") { /* keep ws + session for resume */ } go("home"); });
  on("bt-zoom-in", () => zoomAt(boardSizePx / 2, boardSizePx / 2, 1.35));
  on("bt-zoom-out", () => zoomAt(boardSizePx / 2, boardSizePx / 2, 1 / 1.35));
  on("bt-fit", fitBoard);
  on("bt-capital", centerOnCapital);
  layoutBoard();
  updateGameUI();
}
function layoutBoard() {
  const wrap = document.getElementById("board-wrap");
  if (!wrap || !canvas) return;
  const w = wrap.clientWidth, h = wrap.clientHeight;
  boardSizePx = Math.max(240, Math.min(w, h || w));
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  canvas.style.width = boardSizePx + "px";
  canvas.style.height = boardSizePx + "px";
  canvas.width = Math.round(boardSizePx * dpr);
  canvas.height = Math.round(boardSizePx * dpr);
  if (G.view && cam.fittedFor !== G.view.size) fitBoard(false);
  drawBoard();
}
window.addEventListener("resize", () => { if (screen === "game") layoutBoard(); });
function fitBoard(redraw = true) {
  if (!G.view) return;
  cam.scale = boardSizePx / G.view.size;
  cam.ox = 0; cam.oy = 0; cam.fittedFor = G.view.size;
  if (redraw) drawBoard();
}
function clampCam() {
  if (!G.view) return;
  const minS = boardSizePx / G.view.size * 0.92;
  cam.scale = Math.min(boardSizePx / 5, Math.max(minS, cam.scale));
  const span = G.view.size * cam.scale, m = 48;
  cam.ox = Math.min(m, Math.max(boardSizePx - span - m, cam.ox));
  cam.oy = Math.min(m, Math.max(boardSizePx - span - m, cam.oy));
}
function zoomAt(cx: number, cy: number, f: number) {
  const wx = (cx - cam.ox) / cam.scale, wy = (cy - cam.oy) / cam.scale;
  cam.scale *= f; clampCam();
  cam.ox = cx - wx * cam.scale; cam.oy = cy - wy * cam.scale;
  clampCam(); drawBoard();
}
function centerOnCapital() {
  const me = viewNation(G.myNation);
  const cap = me?.capital || G.view?.pieces.find((p) => p.nation === G.myNation && p.type === "king");
  if (!cap || !G.view) return;
  cam.scale = Math.max(cam.scale, boardSizePx / Math.min(G.view.size, 24));
  cam.ox = boardSizePx / 2 - (cap.x + 0.5) * cam.scale;
  cam.oy = boardSizePx / 2 - (cap.y + 0.5) * cam.scale;
  clampCam(); drawBoard();
}

function hash2(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function terrainCanvas(view: ViewLike): HTMLCanvasElement {
  const key = view.size + ":" + view.terrain.length + ":" + view.terrain.slice(0, 64).join(",");
  if (terrainCache?.key === key) return terrainCache.cvs;
  const S = view.size, cell = 18;
  const cvs = document.createElement("canvas");
  cvs.width = S * cell; cvs.height = S * cell;
  const c = cvs.getContext("2d") as CanvasRenderingContext2D;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const terr = view.terrain[y * S + x] || "plain";
    c.fillStyle = TERRAIN_COLOR[terr] || "#888";
    c.fillRect(x * cell, y * cell, cell, cell);
    const r1 = hash2(x, y), r2 = hash2(y + 91, x + 47);
    c.strokeStyle = "rgba(0,0,0,0.16)"; c.lineWidth = 1.4; c.beginPath();
    if (terr === "mountain") { // little peak
      const px = x * cell + cell * (0.3 + r1 * 0.4), py = y * cell + cell * 0.72;
      c.moveTo(px - cell * 0.3, py); c.lineTo(px, py - cell * 0.48); c.lineTo(px + cell * 0.3, py);
      c.stroke();
      c.strokeStyle = "rgba(255,255,255,0.5)"; c.beginPath();
      c.moveTo(px - cell * 0.1, py - cell * 0.32); c.lineTo(px, py - cell * 0.48); c.lineTo(px + cell * 0.1, py - cell * 0.32); c.stroke();
    } else if (terr === "desert") { // dune wave
      const py = y * cell + cell * (0.35 + r1 * 0.35);
      c.strokeStyle = "rgba(146,104,38,0.45)";
      c.moveTo(x * cell + 2, py);
      c.quadraticCurveTo(x * cell + cell / 2, py - cell * 0.28, x * cell + cell - 2, py);
      c.stroke();
    } else if (terr === "river") { // flow streak
      c.strokeStyle = "rgba(255,255,255,0.35)";
      const py = y * cell + cell * (0.3 + r1 * 0.4);
      c.moveTo(x * cell + 2, py); c.lineTo(x * cell + cell * (0.45 + r2 * 0.4), py); c.stroke();
    } else { // plain grass ticks
      c.strokeStyle = "rgba(52,84,38,0.4)";
      const px = x * cell + cell * (0.25 + r1 * 0.5), py = y * cell + cell * (0.55 + r2 * 0.3);
      c.moveTo(px, py); c.lineTo(px - 2, py - cell * 0.3);
      c.moveTo(px + 3, py); c.lineTo(px + 4, py - cell * 0.34);
      c.stroke();
    }
  }
  // oil markers
  for (const idx of view.oil || []) {
    const x = idx % S, y = Math.floor(idx / S);
    c.fillStyle = "#191b21";
    c.beginPath(); c.arc(x * cell + cell / 2, y * cell + cell / 2, cell * 0.24, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#e3b341"; c.lineWidth = 1.6; c.stroke();
    c.fillStyle = "#e3b341";
    c.beginPath(); c.arc(x * cell + cell / 2, y * cell + cell / 2, cell * 0.08, 0, Math.PI * 2); c.fill();
  }
  terrainCache = { key, cvs };
  return cvs;
}

/** Cells the viewer can see (for fog dimming). Single: engine-exact. Multi: approximated from view. */
function visibleSet(): Set<number> | null {
  const v = G.view; if (!v || G.god || v.phase === "ended") return null;
  if (G.mode === "single" && G.state) {
    try { return visibleCells(G.state, G.myNation); } catch { /* fall through */ }
  }
  const S = v.size, set = new Set<number>();
  const add = (cx: number, cy: number, r: number) => {
    for (let y = Math.max(0, cy - r); y <= Math.min(S - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(S - 1, cx + r); x++) set.add(y * S + x);
  };
  const allies = new Set(alliesOfView(G.myNation));
  for (const p of v.pieces) {
    if (p.nation !== G.myNation && !allies.has(p.nation)) continue;
    let r = VISION[p.type as PieceType] ?? 3;
    if (v.terrain[p.y * S + p.x] === "mountain") r += 2;
    add(p.x, p.y, r);
  }
  for (const o of v.outposts) if (o.nation === G.myNation || allies.has(o.nation)) add(o.x, o.y, 3);
  (v.claimsOwner || []).forEach((o, i) => { if (o === G.myNation || allies.has(o)) set.add(i); });
  return set;
}
function alliesOfView(id: number): number[] {
  const out: number[] = [];
  for (const [a, b] of G.view?.alliances || []) { if (a === id) out.push(b); if (b === id) out.push(a); }
  return out;
}

function drawBoard() {
  if (!canvas || !G.view || screen !== "game") return;
  const v = G.view, S = v.size;
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const c = canvas.getContext("2d") as CanvasRenderingContext2D;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = "#101218"; c.fillRect(0, 0, boardSizePx, boardSizePx);
  const { scale, ox, oy } = cam;
  const X = (x: number) => ox + x * scale, Y = (y: number) => oy + y * scale;
  // terrain
  c.imageSmoothingEnabled = scale < 18;
  c.drawImage(terrainCanvas(v), ox, oy, S * scale, S * scale);
  // territory tint + borders
  const claims = v.claimsOwner || [];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const o = claims[y * S + x];
    if (o === undefined || o < 0) continue;
    c.fillStyle = nationColor(viewNation(o), o) + "55";
    c.fillRect(X(x), Y(y), scale + 0.5, scale + 0.5);
  }
  if (scale >= 6) {
    c.lineWidth = Math.max(1, scale * 0.09);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = claims[y * S + x];
      if (o === undefined || o < 0) continue;
      c.strokeStyle = nationColor(viewNation(o), o);
      c.beginPath();
      if (claims[y * S + x + 1] !== o || x === S - 1) { c.moveTo(X(x + 1), Y(y)); c.lineTo(X(x + 1), Y(y + 1)); }
      if (y === S - 1 || claims[(y + 1) * S + x] !== o) { c.moveTo(X(x), Y(y + 1)); c.lineTo(X(x + 1), Y(y + 1)); }
      if (x === 0 || claims[y * S + x - 1] !== o) { c.moveTo(X(x), Y(y)); c.lineTo(X(x), Y(y + 1)); }
      if (y === 0 || claims[(y - 1) * S + x] !== o) { c.moveTo(X(x), Y(y)); c.lineTo(X(x + 1), Y(y)); }
      c.stroke();
    }
  }
  // grid
  if (scale >= 9) {
    c.strokeStyle = "rgba(0,0,0,0.13)"; c.lineWidth = 1; c.beginPath();
    for (let i = 0; i <= S; i++) {
      c.moveTo(X(i), Y(0)); c.lineTo(X(i), Y(S));
      c.moveTo(X(0), Y(i)); c.lineTo(X(S), Y(i));
    }
    c.stroke();
  }
  // bridges
  for (const idx of v.bridges || []) {
    const x = idx % S, y = Math.floor(idx / S);
    c.fillStyle = "#a9805a";
    c.fillRect(X(x) + scale * 0.08, Y(y) + scale * 0.3, scale * 0.84, scale * 0.4);
    c.strokeStyle = "rgba(70,45,20,0.8)"; c.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      c.beginPath();
      c.moveTo(X(x) + scale * (0.08 + i * 0.21), Y(y) + scale * 0.3);
      c.lineTo(X(x) + scale * (0.08 + i * 0.21), Y(y) + scale * 0.7);
      c.stroke();
    }
  }
  // capitals
  v.nations.forEach((n, i) => {
    if (!n?.capital) return;
    const { x, y } = n.capital;
    const col = nationColor(n, i);
    c.fillStyle = n.capitalAlive === false ? "rgba(40,40,46,0.85)" : col;
    const px = X(x), py = Y(y), s = scale;
    c.beginPath(); // little castle / flag
    c.moveTo(px + s * 0.18, py + s * 0.86); c.lineTo(px + s * 0.18, py + s * 0.34);
    c.lineTo(px + s * 0.36, py + s * 0.34); c.lineTo(px + s * 0.36, py + s * 0.2);
    c.lineTo(px + s * 0.64, py + s * 0.2); c.lineTo(px + s * 0.64, py + s * 0.34);
    c.lineTo(px + s * 0.82, py + s * 0.34); c.lineTo(px + s * 0.82, py + s * 0.86);
    c.closePath(); c.fill();
    c.strokeStyle = "rgba(0,0,0,0.55)"; c.lineWidth = 1; c.stroke();
    if (n.capitalAlive === false) {
      c.strokeStyle = "#e05252"; c.lineWidth = Math.max(1.4, scale * 0.1);
      c.beginPath(); c.moveTo(px + s * 0.2, py + s * 0.2); c.lineTo(px + s * 0.8, py + s * 0.85); c.stroke();
    }
  });
  // outposts & barracks
  const building = (x: number, y: number, nation: number, kind: "outpost" | "barracks") => {
    const px = X(x), py = Y(y), s = scale, col = nationColor(viewNation(nation), nation);
    c.fillStyle = "#2b2f3a"; c.strokeStyle = col; c.lineWidth = Math.max(1.2, s * 0.09);
    if (kind === "outpost") {
      c.beginPath();
      c.moveTo(px + s * 0.5, py + s * 0.14); c.lineTo(px + s * 0.8, py + s * 0.86); c.lineTo(px + s * 0.2, py + s * 0.86);
      c.closePath(); c.fill(); c.stroke();
      c.fillStyle = col; c.beginPath(); c.arc(px + s * 0.5, py + s * 0.42, Math.max(1.6, s * 0.1), 0, Math.PI * 2); c.fill();
    } else {
      c.beginPath();
      c.rect(px + s * 0.16, py + s * 0.44, s * 0.68, s * 0.44); c.fill(); c.stroke();
      c.beginPath();
      c.moveTo(px + s * 0.1, py + s * 0.46); c.lineTo(px + s * 0.5, py + s * 0.16); c.lineTo(px + s * 0.9, py + s * 0.46);
      c.closePath(); c.fillStyle = col; c.fill();
    }
  };
  for (const o of v.outposts || []) building(o.x, o.y, o.nation, "outpost");
  for (const b of v.barracks || []) building(b.x, b.y, b.nation, "barracks");
  // fog dim (terrain stays visible: light fog)
  const vis = visibleSet();
  if (vis) {
    c.fillStyle = "rgba(10,12,20,0.42)";
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++)
      if (!vis.has(y * S + x)) c.fillRect(X(x), Y(y), scale + 0.5, scale + 0.5);
  }
  // recruit cells
  if (G.recruitType) {
    c.fillStyle = "rgba(76,175,125,0.5)"; c.strokeStyle = "#4caf7d"; c.lineWidth = 1.6;
    for (const idx of G.recruitCellsSet) {
      const x = idx % S, y = Math.floor(idx / S);
      c.fillRect(X(x) + 1, Y(y) + 1, scale - 2, scale - 2);
      c.strokeRect(X(x) + 1, Y(y) + 1, scale - 2, scale - 2);
    }
  }
  // reachable moves
  for (const m of G.moves) {
    const cx = X(m.x) + scale / 2, cy = Y(m.y) + scale / 2;
    if (m.captureId !== undefined && m.captureId !== null) {
      c.strokeStyle = "#ff5a5a"; c.lineWidth = Math.max(2, scale * 0.13);
      c.beginPath(); c.arc(cx, cy, scale * 0.44, 0, Math.PI * 2); c.stroke();
    } else {
      c.fillStyle = "rgba(255,240,200,0.85)";
      c.beginPath(); c.arc(cx, cy, Math.max(2.2, scale * 0.15), 0, Math.PI * 2); c.fill();
      c.strokeStyle = "rgba(90,64,10,0.8)"; c.lineWidth = 1; c.stroke();
    }
    if (scale >= 20) {
      c.fillStyle = "#fff3d6"; c.font = `700 ${Math.min(13, scale * 0.34)}px sans-serif`;
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(String(m.cost), cx, cy - scale * 0.34);
    }
  }
  // capital preview
  if (G.capitalPreview) {
    const { x, y } = G.capitalPreview;
    c.strokeStyle = "#e3b341"; c.lineWidth = 2.6;
    c.strokeRect(X(x) + 1.5, Y(y) + 1.5, scale - 3, scale - 3);
    c.strokeStyle = "rgba(227,179,65,0.4)"; c.lineWidth = 1.4;
    c.strokeRect(X(x - 4), Y(y - 4), scale * 9, scale * 9);
  }
  // confirm-before-reveal preview: path + destination ring (no info revealed yet)
  if (G.movePreview) {
    const mp = G.movePreview;
    const piece = v.pieces.find((p) => p.id === mp.pieceId);
    c.strokeStyle = "#e3b341"; c.lineWidth = Math.max(2, scale * 0.14);
    c.setLineDash([scale * 0.28, scale * 0.18]);
    c.beginPath();
    if (piece) c.moveTo(X(piece.x) + scale / 2, Y(piece.y) + scale / 2);
    for (const step of mp.path) c.lineTo(X(step.x) + scale / 2, Y(step.y) + scale / 2);
    c.lineTo(X(mp.x) + scale / 2, Y(mp.y) + scale / 2);
    c.stroke(); c.setLineDash([]);
    c.strokeStyle = "#ff5a5a"; c.lineWidth = Math.max(2.2, scale * 0.15);
    c.beginPath();
    c.arc(X(mp.x) + scale / 2, Y(mp.y) + scale / 2, scale * 0.46, 0, Math.PI * 2);
    c.stroke();
  }
  // pieces
  const sorted = [...v.pieces].sort((a, b) => (a.type === "king" ? 1 : 0) - (b.type === "king" ? 1 : 0));
  for (const p of sorted) {
    const cx = X(p.x) + scale / 2, cy = Y(p.y) + scale / 2;
    const r = Math.max(4.5, scale * (p.type === "king" ? 0.46 : 0.42));
    const col = nationColor(viewNation(p.nation), p.nation);
    c.beginPath(); c.arc(cx, cy + r * 0.08, r, 0, Math.PI * 2);
    c.fillStyle = "rgba(0,0,0,0.35)"; c.fill();
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fillStyle = col; c.fill();
    c.lineWidth = Math.max(1.4, scale * 0.08);
    c.strokeStyle = p.id === G.selectedId ? "#fff3d6" : "rgba(12,12,16,0.85)";
    c.stroke();
    if (p.id === G.selectedId) {
      c.beginPath(); c.arc(cx, cy, r + Math.max(2, scale * 0.1), 0, Math.PI * 2);
      c.strokeStyle = "#e3b341"; c.lineWidth = 2; c.stroke();
    }
    c.fillStyle = ["#d7dee8", "#e3b341"].includes(col) ? "#23202a" : "#ffffff";
    c.font = `800 ${Math.max(8, r * 1.18)}px "Noto Sans TC",sans-serif`;
    c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(GLYPH[p.type as PieceType]?.[lang] || "?", cx, cy + r * 0.04);
    if (p.building) {
      c.fillStyle = "#e3b341"; c.font = `700 ${Math.max(8, scale * 0.4)}px sans-serif`;
      c.fillText("⚒", cx + r * 0.75, cy - r * 0.75);
    }
    if (p.moved && p.nation === G.myNation && scale >= 12) {
      c.fillStyle = "rgba(255,255,255,0.75)";
      c.beginPath(); c.arc(cx + r * 0.72, cy + r * 0.72, Math.max(1.6, scale * 0.07), 0, Math.PI * 2); c.fill();
    }
  }
}

function bindBoardPointer(cv: HTMLCanvasElement) {
  const pointers = new Map<number, { x: number; y: number }>();
  let downAt = 0, downPos = { x: 0, y: 0 }, moved = false, pinchDist = 0;
  const pos = (e: PointerEvent) => {
    const r = cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  cv.addEventListener("pointerdown", (e) => {
    cv.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pos(e));
    if (pointers.size === 1) { downAt = Date.now(); downPos = pos(e); moved = false; }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()] as any[];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  cv.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId) as { x: number; y: number };
    const cur = pos(e);
    pointers.set(e.pointerId, cur);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()] as any[];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinchDist);
      pinchDist = d; moved = true;
    } else if (pointers.size === 1) {
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      if (Math.hypot(cur.x - downPos.x, cur.y - downPos.y) > 9) moved = true;
      if (moved) { cam.ox += dx; cam.oy += dy; clampCam(); drawBoard(); }
    }
  });
  const up = (e: PointerEvent) => {
    const wasTap = pointers.size === 1 && !moved && Date.now() - downAt < 450;
    const p = pos(e);
    pointers.delete(e.pointerId);
    if (wasTap && G.view) {
      const cx = Math.floor((p.x - cam.ox) / cam.scale);
      const cy = Math.floor((p.y - cam.oy) / cam.scale);
      if (cx >= 0 && cy >= 0 && cx < G.view.size && cy < G.view.size) onCellTap(cx, cy);
    }
  };
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", (e) => pointers.delete(e.pointerId));
  cv.addEventListener("wheel", (e) => {
    e.preventDefault();
    const p = pos(e as unknown as PointerEvent);
    zoomAt(p.x, p.y, e.deltaY < 0 ? 1.16 : 1 / 1.16);
  }, { passive: false });
  cv.addEventListener("dblclick", (e) => {
    const p = pos(e as unknown as PointerEvent);
    zoomAt(p.x, p.y, cam.scale > boardSizePx / (G.view?.size || 40) * 2.2 ? 0.45 : 2);
  });
}

/* ============================== game HUD / action bar ============================== */
function territoryOf(id: number): number {
  const n = viewNation(id);
  if (typeof n?.territoryCount === "number") return n.territoryCount;
  if (G.mode === "single" && G.state) { try { return territoryCount(G.state, id); } catch { /* noop */ } }
  return (G.view?.claimsOwner || []).filter((o) => o === id).length;
}
function updateGameUI() {
  if (screen !== "game" || !G.view) return;
  const v = G.view, me = viewNation(G.myNation);
  const hud = document.getElementById("hud");
  const orderBar = document.getElementById("order-bar");
  const bar = document.getElementById("action-bar");
  const banner = document.getElementById("banner");
  if (!hud || !orderBar || !bar || !banner) return;

  const income = G.mode === "single" && G.state
    ? safe(() => incomeFor(G.state as GameState, G.myNation), null)
    : (typeof me?.income === "number" ? me.income : null);
  hud.innerHTML = `
    <span class="pill">${t("round")} <b>${v.round}</b></span>
    ${G.god ? `<span class="pill"><b>${t("godView")}</b></span>` : `
    <span class="pill">🪙 <b>${me?.money ?? "—"}</b>${income !== null ? ` <span class="muted">+${income}</span>` : ""}</span>
    <span class="pill">${t("ap")} <b>${me?.ap ?? "—"}</b><span class="muted">/${AP_CAP}</span></span>
    <span class="pill">${t("territory")} <b>${territoryOf(G.myNation)}</b></span>`}
    ${G.mode === "multi" ? `<span class="pill" id="hud-deadline" style="display:none">⏱ <b></b></span>
      <span class="conn-dot ${MPX.connected ? "" : "off"}" title="${MPX.connected ? t("connected") : t("reconnecting")}"></span>` : ""}
    <span style="flex:1"></span>
    <button class="icon-btn" id="hud-log" title="${t("log")}">≡</button>
    <button class="icon-btn" id="hud-lang">${lang === "zh" ? "EN" : "中"}</button>`;
  document.getElementById("hud-log")?.addEventListener("click", showLog);
  document.getElementById("hud-lang")?.addEventListener("click", () => setLang(lang === "zh" ? "en" : "zh"));
  tickDeadline();

  const order = (v.phase === "capital" ? v.pickOrder : v.order) || [];
  const curId = v.phase === "capital" ? order[v.pickPos] : v.currentNation;
  const allies = new Set(alliesOfView(G.myNation));
  orderBar.innerHTML = order.map((id) => {
    const n = viewNation(id);
    const pact = (v.pacts || []).find((p) => (p.a === G.myNation && p.b === id) || (p.b === G.myNation && p.a === id));
    return `<span class="nation-chip ${id === curId ? "cur" : ""} ${n && n.alive === false ? "dead" : ""}">
      <span class="dot" style="background:${nationColor(n, id)}"></span>${esc(nationName(n, id))}${id === G.myNation ? ` (${t("you")})` : ""}
      <span class="muted">${territoryOf(id)}</span>
      ${allies.has(id) ? `<span class="tag">${t("ally")}</span>` : ""}
      ${pact ? `<span class="tag pact">${t("pact", { n: Math.max(0, pact.untilRound - v.round) })}</span>` : ""}
    </span>`;
  }).join("");

  // banner
  let bannerText = "", bannerBad = false;
  if (G.mode === "multi" && !MPX.connected) { bannerText = t("reconnecting"); bannerBad = true; }
  else if (v.phase === "capital") {
    const picker = v.pickOrder[v.pickPos];
    bannerText = picker === G.myNation ? t("pickCapital") : t("waitingPick", { name: nationName(viewNation(picker), picker) });
  } else if (v.phase === "army") bannerText = G.armySent ? t("waitingArmy") : t("buildArmy");
  else if (v.phase === "playing") {
    bannerText = G.god ? t("godView")
      : myTurn() ? t("yourTurn")
      : t("turnOf", { name: nationName(viewNation(v.currentNation), v.currentNation) });
  } else if (v.phase === "ended") {
    bannerText = v.winner === G.myNation ? t("youWin") : t("winner", { name: nationName(viewNation(v.winner ?? -1), v.winner ?? 0) });
  }
  banner.textContent = bannerText;
  banner.className = "banner" + (bannerBad ? " bad" : "");
  banner.style.display = bannerText ? "" : "none";

  bar.innerHTML = (G.mode === "multi" && mySeatAbandoned()
    ? `<div class="ab-row"><button class="btn gold" id="ab-reclaim">${t("reclaim")}</button></div>` : "")
    + actionBarHTML();
  bindActionBar();
  drawBoard();
}
function safe<T>(fn: () => T, fallback: T): T { try { return fn(); } catch { return fallback; } }

function actionBarHTML(): string {
  const v = G.view as ViewLike;
  if (v.phase === "capital") {
    const mine = v.pickOrder[v.pickPos] === G.myNation;
    const budget = myBudget();
    if (!mine) return `<div class="sel-info">${t("waitingOthers")}</div>`;
    return `<div class="sel-info"><b>${t("pickCapital")}</b> · ${t("budget")} <b>${budget}</b><br>${t("pickCapitalHint")}</div>
      <div class="ab-row"><button class="btn gold" id="ab-capital" ${G.capitalPreview ? "" : "disabled"}>${t("confirmCapital")}${G.capitalPreview ? ` (${G.capitalPreview.x + 1}, ${G.capitalPreview.y + 1})` : ""}</button></div>`;
  }
  if (v.phase === "army") {
    if (G.armySent) return `<div class="sel-info">${t("waitingArmy")}</div>`;
    return `<div class="sel-info"><b>${t("buildArmy")}</b> · ${t("budget")} <b>${myBudget()}</b> · ${t("armyHint")}</div>
      <div class="ab-row"><button class="btn gold" id="ab-army">${t("buildArmy")}</button></div>`;
  }
  if (v.phase === "ended") {
    return `<div class="sel-info"><b>${t("gameOver")}</b></div>
      <div class="ab-row">
        ${G.mode === "single" ? `<button class="btn gold" id="ab-new">${t("newGame")}</button>` : ""}
        <button class="btn" id="ab-home">${t("home")}</button>
      </div>`;
  }
  // playing
  const sel = pieceById(G.selectedId);
  let info = t("selectPiece");
  if (G.recruitType) info = t("recruitHint", { piece: t(G.recruitType), price: PRICE[G.recruitType], ap: RECRUIT_AP });
  else if (sel) info = `<b>${t(sel.type)}</b> · ${t("moveCap")} ${MP[sel.type as PieceType]} · ${t("vision")} ${VISION[sel.type as PieceType]}${sel.building ? " · ⚒" : ""}`;
  const canAct = myTurn() && !G.busy;
  const pawnSel = sel && sel.type === "pawn" && sel.nation === G.myNation;
  const me = viewNation(G.myNation);
  const showRebuild = pawnSel && me?.capital && me.capitalAlive === false;
  const undoRow = G.mode === "single"
    ? `<div class="ab-row undo-row">
        <button class="btn small" id="ab-undo" ${undoStack.length && !G.busy ? "" : "disabled"}>↩ ${t("undo")}</button>
        <button class="btn small" id="ab-restart-turn" ${turnStartSnapshot && !G.busy ? "" : "disabled"}>${t("restartTurn")}</button>
      </div>`
    : `<div class="ab-row undo-row">
        <button class="btn small" id="ab-undo" ${MPX.undo?.undoable ? "" : "disabled"}>↩ ${t("undo")}${typeof MPX.undo?.remaining === "number" ? ` · ${t("undoLeft", { n: MPX.undo.remaining })}` : ""}</button>
        ${MPX.undo && !MPX.undo.undoable && MPX.undo.reason
          ? `<span class="undo-reason">${esc(rejectReasonText(MPX.undo.reason))}</span>` : ""}
      </div>`;
  return `
    <div class="sel-info">${info}</div>
    ${undoRow}
    ${pawnSel && canAct ? `<div class="ab-row">
      <button class="btn small" id="ab-outpost">${t("buildOutpost")} ${OUTPOST_COST}🪙/${OUTPOST_AP}AP</button>
      <button class="btn small" id="ab-barracks">${t("buildBarracks")} ${BARRACKS_COST}🪙/${BARRACKS_AP}AP</button>
      ${showRebuild ? `<button class="btn small" id="ab-rebuild">${t("rebuild")} ${REBUILD_COST}🪙/${REBUILD_AP}AP</button>` : ""}
    </div>` : ""}
    <div class="ab-row">
      <button class="btn" id="ab-recruit" ${canAct ? "" : "disabled"}>${t("recruit")}</button>
      <button class="btn" id="ab-diplo" ${G.god ? "disabled" : ""}>${t("diplomacy")}</button>
      <button class="btn gold end" id="ab-end" ${canAct ? "" : "disabled"}>${t("endTurn")}</button>
    </div>
    ${G.mode === "single" ? `<div class="speed-row"><span>${t("speed")}</span>
      <div class="seg" id="seg-speed">
        ${[[450, t("slow")], [180, t("normal")], [60, t("fast")], [0, t("instant")]].map(([ms, label]) =>
          `<button data-ms="${ms}" class="${G.speed === ms ? "on" : ""}">${label}</button>`).join("")}
      </div>
      ${!G.god ? `<button class="btn small danger" id="ab-surrender">${t("surrender")}</button>` : ""}
    </div>` : `<div class="speed-row"><span class="muted">${MPX.code ? t("roomCode") + " " + esc(MPX.code) : ""}</span><span style="flex:1"></span>
      ${!G.god ? `<button class="btn small danger" id="ab-surrender">${t("surrender")}</button>` : ""}</div>`}`;
}
function bindActionBar() {
  const on = (id: string, fn: () => void) => document.getElementById(id)?.addEventListener("click", fn);
  on("ab-capital", confirmCapital);
  on("ab-army", showArmySheet);
  on("ab-recruit", showRecruitSheet);
  on("ab-diplo", showDiplomacy);
  on("ab-end", () => void doAction({ kind: "endTurn" }));
  on("ab-outpost", () => { if (G.selectedId !== null) void gatedDoAction({ kind: "outpost", pieceId: G.selectedId }, OUTPOST_AP, t("buildOutpost")); });
  on("ab-barracks", () => { if (G.selectedId !== null) void gatedDoAction({ kind: "barracks", pieceId: G.selectedId }, BARRACKS_AP, t("buildBarracks")); });
  on("ab-rebuild", () => { if (G.selectedId !== null) void gatedDoAction({ kind: "rebuild", pieceId: G.selectedId }, REBUILD_AP, t("rebuild")); });
  on("ab-home", () => go("home"));
  on("ab-new", () => go("singleSetup"));
  on("ab-reclaim", () => wsSend({ type: "reclaim" }));
  on("ab-undo", () => {
    if (G.mode === "single") singleUndo();
    else { clearOptimistic(true); G.selectedId = null; G.moves = []; wsSend({ type: "undo" }); updateGameUI(); }
  });
  on("ab-restart-turn", singleRestartTurn);
  on("ab-surrender", async () => { if (await confirmModal(t("surrenderQ"))) void doAction({ kind: "surrender" }); });
  document.querySelectorAll("#seg-speed button").forEach((b) => b.addEventListener("click", () => {
    G.speed = Number((b as HTMLElement).dataset.ms);
    localStorage.setItem(LS_SPEED, String(G.speed));
    updateGameUI();
  }));
}
function myBudget(): number {
  if (G.mode === "single" && G.state) return safe(() => budgetFor(G.state as GameState, G.myNation), START_BUDGET);
  const v = G.view;
  if (v) {
    const pos = v.pickOrder.indexOf(G.myNation);
    const penalty = Math.min(50, Math.max(0, v.nations.length - 1 - pos) * 10);
    const me = viewNation(G.myNation);
    if (typeof me?.money === "number" && v.phase === "army" && me.money > 0) return me.money;
    return START_BUDGET - penalty;
  }
  return START_BUDGET;
}

/* ============================== sheets ============================== */
function openSheet(html: string): HTMLElement {
  const ov = document.createElement("div");
  ov.className = "overlay";
  ov.innerHTML = `<div class="sheet">${html}</div>`;
  ov.addEventListener("click", (e) => {
    if (e.target === ov || (e.target as HTMLElement).dataset.x !== undefined) ov.remove();
  });
  document.body.appendChild(ov);
  return ov;
}
function showLog() {
  const entries = [...(G.view?.log || [])].slice(-60).reverse();
  openSheet(`<h3>${t("log")}<button class="x" data-x>✕</button></h3>
    <div class="log-list">${entries.length
      ? entries.map((e: any) => `<div class="le"><span class="rd">${t("round")} ${e.round ?? ""}</span>${esc(typeof e === "string" ? e : formatLog(e, lang, G.view?.nations))}</div>`).join("")
      : `<p class="muted">—</p>`}</div>`);
}
function showRecruitSheet() {
  const me = viewNation(G.myNation);
  const cells = recruitCellList();
  const ov = openSheet(`<h3>${t("recruit")}<button class="x" data-x>✕</button></h3>
    <p class="muted small">${t("recruitWhere")} 🪙 ${me?.money ?? "—"} · AP ${me?.ap ?? "—"}</p>
    <div class="recruit-grid">${ARMY_TYPES.map((p) => `
      <button class="recruit-card" data-recruit="${p}" ${((me?.money ?? 0) < PRICE[p] || (me?.ap ?? 0) < RECRUIT_AP || cells.length === 0) ? "disabled" : ""}>
        <img src="/${p}-thumb.webp" alt="${t(p)}">
        <div class="rc-in">${t(p)}<span>${PRICE[p]} 🪙 · ${RECRUIT_AP} AP</span></div>
      </button>`).join("")}</div>
    ${cells.length === 0 ? `<p class="small" style="color:var(--bad)">${lang === "zh" ? "首都/軍營周圍沒有空位。" : "No free cell beside your capital or barracks."}</p>` : ""}`);
  ov.querySelectorAll("[data-recruit]").forEach((b) => b.addEventListener("click", () => {
    G.recruitType = (b as HTMLElement).dataset.recruit as PieceType;
    G.recruitCellsSet = new Set(cells);
    G.selectedId = null; G.moves = [];
    ov.remove(); updateGameUI();
  }));
}
function showDiplomacy() {
  const v = G.view as ViewLike;
  const allies = new Set(alliesOfView(G.myNation));
  const rows = v.nations.map((n, i) => {
    if (i === G.myNation || !n || n.alive === false) return "";
    const pact = (v.pacts || []).find((p) => (p.a === G.myNation && p.b === i) || (p.b === G.myNation && p.a === i));
    const pending = (v.invites || []).some((iv) => iv.from === G.myNation && iv.to === i);
    const chance = allianceChanceUI(i, 0);
    return `<div class="diplo-row"><span class="dot" style="background:${nationColor(n, i)}"></span>
      <div style="flex:1"><b>${esc(nationName(n, i))}</b>
        <div class="muted small">${t("territory")} ${territoryOf(i)}${n.isHuman ? " · " + (lang === "zh" ? "真人" : "Human") : " · " + t("bot")}
        ${allies.has(i) ? ` · <span style="color:var(--gold)">${t("ally")}</span>` : ""}
        ${pact ? ` · ${t("pact", { n: Math.max(0, pact.untilRound - v.round) })}` : ""}
        ${pending ? ` · ${lang === "zh" ? "邀請已送出" : "Invite sent"}` : ""}</div></div>
      ${allies.has(i)
        ? `<button class="btn small danger" data-dissolve="${i}">${t("dissolve")}</button>`
        : `<button class="btn small gold" data-propose="${i}" ${pending ? "disabled" : ""}>${t("propose")}${chance !== null && !n.isHuman ? `<br><span class="small">${t("chance", { n: chance })}</span>` : ""}</button>`}
    </div>`;
  }).join("");
  const ov = openSheet(`<h3>${t("diplomacy")}<button class="x" data-x>✕</button></h3>
    <p class="muted small">${lang === "zh"
      ? "盟友不能互打。解除結盟付 " + DISSOLVE_COST + " 金＋5 回合停戰；攻擊盟友是翻臉，對方 5 回合 AP 雙倍。"
      : "Allies cannot attack each other. Dissolving costs " + DISSOLVE_COST + " gold + 5-round truce; attacking an ally is betrayal (victim: double AP for 5 rounds)."}</p>
    ${rows || `<p class="muted">—</p>`}`);
  ov.querySelectorAll("[data-dissolve]").forEach((b) => b.addEventListener("click", async () => {
    const to = Number((b as HTMLElement).dataset.dissolve);
    ov.remove();
    if (await confirmModal(t("dissolveHint", { cost: DISSOLVE_COST }))) void doAction({ kind: "dissolve", to });
  }));
  ov.querySelectorAll("[data-propose]").forEach((b) => b.addEventListener("click", () => {
    const to = Number((b as HTMLElement).dataset.propose);
    ov.remove(); showPropose(to);
  }));
}
function showPropose(to: number) {
  const me = viewNation(G.myNation);
  const maxGift = Math.max(0, Math.min(300, me?.money ?? 0));
  let gift = 0;
  const n = viewNation(to);
  const ov = openSheet(`<h3>${t("propose")} · ${esc(nationName(n, to))}<button class="x" data-x>✕</button></h3>
    <div class="row"><span>${t("gift")}</span><span class="sp"></span>
      <div class="stepper"><button id="gift-minus">−</button><span class="val" id="gift-val">0</span><button id="gift-plus">＋</button></div></div>
    <p class="muted small" id="gift-chance"></p>
    <button class="btn gold" id="btn-propose" style="width:100%;margin-top:8px">${t("propose")}</button>`);
  const upd = () => {
    (ov.querySelector("#gift-val") as HTMLElement).textContent = String(gift);
    const ch = allianceChanceUI(to, gift);
    (ov.querySelector("#gift-chance") as HTMLElement).textContent =
      n?.isHuman ? (lang === "zh" ? "對方接受才成立，贈金先託管、拒絕退回。" : "Takes effect if they accept; gift is escrowed and refunded on decline.")
        : ch !== null ? t("chance", { n: ch }) : "";
  };
  ov.querySelector("#gift-minus")?.addEventListener("click", () => { gift = Math.max(0, gift - 20); upd(); });
  ov.querySelector("#gift-plus")?.addEventListener("click", () => { gift = Math.min(maxGift, gift + 20); upd(); });
  ov.querySelector("#btn-propose")?.addEventListener("click", () => {
    ov.remove(); void doAction({ kind: "propose", to, gift });
  });
  upd();
}
function allianceChanceUI(to: number, gift: number): number | null {
  const pct = (st: GameState) => {
    const r: any = allianceChance(st, G.myNation, to, gift);
    if (typeof r === "number") return Math.round(r <= 1 ? r * 100 : r);
    if (r && typeof r.pct === "number") return Math.round(r.pct);
    return null;
  };
  if (G.mode === "single" && G.state) return safe(() => pct(G.state as GameState), null);
  const pseudo = pseudoState();
  if (pseudo) return safe(() => pct(pseudo), null);
  return null;
}

/* army sheet (shared single/multi) */
function defaultArmy(budget: number): Record<string, number> {
  const a: Record<string, number> = { queen: 1, rook: 1, bishop: 1, knight: 1, pawn: 6 };
  const cost = () => ARMY_TYPES.reduce((s, p) => s + PRICE[p] * (a[p] || 0), 0);
  while (cost() > budget && (a.pawn || 0) > 2) a.pawn = (a.pawn || 0) - 1;
  while (cost() + PRICE.pawn <= budget - 40) a.pawn = (a.pawn || 0) + 1;
  return a;
}
function showArmySheet() {
  const budget = myBudget();
  if (!G.army) G.army = defaultArmy(budget);
  const army = G.army;
  const costOf = () => safe(() => armyCost(toArmyCounts(army)), ARMY_TYPES.reduce((s, p) => s + PRICE[p] * (army[p] || 0), 0));
  const ov = openSheet(`<h3>${t("buildArmy")}<button class="x" data-x>✕</button></h3>
    <p class="muted small">${t("armyHint")}</p>
    <div class="row" style="gap:6px;margin-bottom:6px">
      <button class="btn small" data-preset="balanced" style="flex:1">${t("presetBalanced")}</button>
      <button class="btn small" data-preset="swarm" style="flex:1">${t("presetSwarm")}</button>
      <button class="btn small" data-preset="elite" style="flex:1">${t("presetElite")}</button>
      <button class="btn small" data-preset="clear" style="flex:1">${t("clear")}</button>
    </div>
    <div id="army-rows"></div>
    <div class="row" style="margin-top:12px;font-size:15px">
      <span>${t("budget")} <b>${budget}</b></span><span class="sp"></span>
      <span>${t("remaining")} <b id="army-left" style="color:var(--gold)"></b></span></div>
    <button class="btn gold" id="btn-army-go" style="width:100%;margin-top:10px">${t("confirmArmy")}</button>`);
  const rowsEl = ov.querySelector("#army-rows") as HTMLElement;
  const drawRows = () => {
    rowsEl.innerHTML = ARMY_TYPES.map((p) => `
      <div class="army-row"><img src="/${p}-thumb.webp" alt="${t(p)}">
        <div style="flex:1"><div class="nm">${t(p)}</div>
          <div class="meta">${PRICE[p]} 🪙 · ${t("moveCap")} ${MP[p]} · ${t("vision")} ${VISION[p]} · ${ROLE[p][lang]}</div></div>
        <div class="stepper"><button data-dec="${p}">−</button><span class="val">${army[p] || 0}</span><button data-inc="${p}">＋</button></div>
      </div>`).join("");
    rowsEl.querySelectorAll("[data-inc]").forEach((b) => b.addEventListener("click", () => {
      const p = (b as HTMLElement).dataset.inc as PieceType;
      if (costOf() + PRICE[p] <= budget) { army[p] = (army[p] || 0) + 1; drawRows(); }
      else toast(lang === "zh" ? "預算不足" : "Over budget", true);
    }));
    rowsEl.querySelectorAll("[data-dec]").forEach((b) => b.addEventListener("click", () => {
      const p = (b as HTMLElement).dataset.dec as PieceType;
      army[p] = Math.max(0, (army[p] || 0) - 1); drawRows();
    }));
    const left = budget - costOf();
    const leftEl = ov.querySelector("#army-left") as HTMLElement;
    leftEl.textContent = String(left);
    leftEl.style.color = left < 0 ? "var(--bad)" : "var(--gold)";
    (ov.querySelector("#btn-army-go") as HTMLButtonElement).disabled = left < 0;
  };
  ov.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
    const kind = (b as HTMLElement).dataset.preset;
    const set = (a: Record<string, number>) => { for (const p of ARMY_TYPES) army[p] = a[p] || 0; };
    if (kind === "clear") set({});
    else if (kind === "swarm") { set({ knight: 1, pawn: 0 }); while (costOf() + PRICE.pawn <= budget - 20) army.pawn = (army.pawn || 0) + 1; }
    else if (kind === "elite") { set({ queen: 1, rook: 2, bishop: 1, knight: 1, pawn: 2 }); while (costOf() > budget && (army.rook || 0) > 1) army.rook = (army.rook || 0) - 1; }
    else set(defaultArmy(budget));
    drawRows();
  }));
  ov.querySelector("#btn-army-go")?.addEventListener("click", () => {
    ov.remove();
    confirmArmy(toArmyCounts(army));
  });
  drawRows();
}
function toArmyCounts(a: Record<string, number>): ArmyCounts {
  const base: any = safe(() => ({ ...emptyArmy() }), {});
  for (const p of ARMY_TYPES) base[p] = a[p] || 0;
  if ("king" in base) base.king = 1;
  return base as ArmyCounts;
}

/* ============================== view / pseudo-state ============================== */
function refreshSingleView() {
  if (!G.state) return;
  const st = G.state as any;
  const viewer = G.god || st.phase === "ended" ? null : G.myNation;
  const v = safe(() => filterView(G.state as GameState, viewer) as unknown as ViewLike, null);
  if (v) { G.view = normalizeView(v); return; }
  // fallback: build a view straight from state (should not happen)
  const claims = safe(() => computeClaims(G.state as GameState), null);
  G.view = normalizeView({
    size: st.size, terrain: st.terrain, oil: st.oil, phase: st.phase, round: st.round,
    order: st.order, turnPos: st.turnPos, currentNation: safe(() => currentNation(G.state as GameState), st.order?.[st.turnPos] ?? 0),
    pieces: st.pieces, outposts: st.outposts, barracks: st.barracks, bridges: st.bridges,
    claimsOwner: claims ? Array.from(claims.owner as any) : new Array(st.size * st.size).fill(-1),
    nations: st.nations, log: st.log, winner: st.winner,
    pickOrder: st.pickOrder, pickPos: st.pickPos, myNation: G.myNation,
    alliances: st.alliances, pacts: st.pacts, invites: st.invites,
  });
}
function normalizeView(v: any): ViewLike {
  v.oil = (v.oil || []).map((o: any) => (typeof o === "number" ? o : o.y * v.size + o.x));
  v.bridges = (v.bridges || []).map((b: any) => (typeof b === "number" ? b : b.y * v.size + b.x));
  v.claimsOwner = v.claimsOwner ? Array.from(v.claimsOwner) : new Array(v.size * v.size).fill(-1);
  v.alliances = v.alliances || []; v.pacts = v.pacts || []; v.invites = v.invites || [];
  v.outposts = v.outposts || []; v.barracks = v.barracks || []; v.log = v.log || [];
  v.order = v.order || []; v.pickOrder = v.pickOrder || [];
  if (typeof v.currentNation !== "number") v.currentNation = v.order[v.turnPos ?? 0] ?? -1;
  return v as ViewLike;
}
/** Rebuild a state-shaped object from the server view so core helpers can run client-side (multiplayer hints). */
function pseudoState(): GameState | null {
  const v = G.view; if (!v) return null;
  return {
    size: v.size, terrain: v.terrain, oil: v.oil, pieces: v.pieces,
    outposts: v.outposts, barracks: v.barracks, bridges: v.bridges,
    alliances: v.alliances, pacts: v.pacts, invites: v.invites,
    order: v.order, turnPos: v.turnPos, round: v.round, phase: v.phase,
    pickOrder: v.pickOrder, pickPos: v.pickPos, log: v.log, winner: v.winner,
    allianceSince: (v as any).allianceSince || {}, inviteCd: [], aggression: [],
    betrayalBoost: (v as any).betrayalBoost || [], pendingArmies: {},
    nextPieceId: 99999, lastCombatRound: (v as any).lastCombatRound ?? 0,
    seed: 0, difficulty: (v as any).difficulty || "normal", version: 1, winReason: "",
    nations: v.nations.map((n: any, i: number) => ({
      id: i, isHuman: !!n?.isHuman, alive: n?.alive !== false,
      money: n?.money ?? 0, ap: n?.ap ?? 0, capital: n?.capital ?? null,
      capitalAlive: n?.capitalAlive !== false, colorIdx: n?.colorIdx ?? i,
      personality: n?.personality || "expander", name: n?.name || "",
      extraCapitals: n?.extraCapitals || [], betrayals: n?.betrayals ?? 0, turnCount: (v.round ?? 0) + 1,
    })),
  } as unknown as GameState;
}
function movesFor(piece: any): MoveOption[] {
  if (G.mode === "single" && G.state) {
    const stPiece = (G.state as any).pieces.find((p: any) => p.id === piece.id) || piece;
    const r = safe(() => reachableMoves(G.state as GameState, stPiece), null);
    if (r) return r;
  } else {
    const pseudo = pseudoState();
    if (pseudo) {
      const r = safe(() => reachableMoves(pseudo, piece), null);
      if (r && r.length) return r;
      if (r && (viewNation(G.myNation)?.ap ?? 0) <= 0) return r;
    }
  }
  return localMoves(piece);
}
/** Approximate reachable cells from the view alone (multiplayer fallback if core helper can't run on a view). */
function localMoves(piece: any): MoveOption[] {
  const v = G.view as ViewLike, S = v.size;
  const ap = viewNation(G.myNation)?.ap ?? AP_PER_TURN;
  const cap = Math.min(MP[piece.type as PieceType] ?? 3, ap);
  const bridges = new Set(v.bridges);
  const at = new Map<number, any>();
  for (const p of v.pieces) at.set(p.y * S + p.x, p);
  const allies = new Set(alliesOfView(G.myNation));
  const cost = (x: number, y: number) => {
    const terr = v.terrain[y * S + x] || "plain";
    if (terr === "river" && bridges.has(y * S + x)) return 1;
    return TERRAIN_COST_UI[terr] ?? 1;
  };
  const out = new Map<number, MoveOption>();
  const consider = (x: number, y: number, c: number, path: { x: number; y: number }[]): boolean => {
    if (x < 0 || y < 0 || x >= S || y >= S || c > cap) return false;
    const occ = at.get(y * S + x);
    if (occ && (occ.nation === G.myNation || allies.has(occ.nation))) return false;
    const prev = out.get(y * S + x);
    if (!prev || c < prev.cost) out.set(y * S + x, { x, y, cost: c, path, captureId: occ ? occ.id : undefined } as MoveOption);
    return !occ; // can continue past only if empty
  };
  const dirs8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  if (piece.type === "knight") {
    const jumps = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
    const first: { x: number; y: number }[] = [];
    for (const [dx, dy] of jumps) if (consider(piece.x + dx, piece.y + dy, 2, [])) first.push({ x: piece.x + dx, y: piece.y + dy });
    for (const f of first) for (const [dx, dy] of jumps) consider(f.x + dx, f.y + dy, 4, [f]);
  } else if (piece.type === "queen" || piece.type === "rook" || piece.type === "bishop") {
    const dirs = piece.type === "rook" ? dirs8.slice(0, 4) : piece.type === "bishop" ? dirs8.slice(4) : dirs8;
    for (const [dx, dy] of dirs) {
      let x = piece.x, y = piece.y, c = 0; const path: { x: number; y: number }[] = [];
      for (;;) {
        x += dx; y += dy;
        if (x < 0 || y < 0 || x >= S || y >= S) break;
        c += cost(x, y);
        if (!consider(x, y, c, [...path])) break;
        path.push({ x, y });
      }
    }
  } else { // king / pawn: 8-direction steps (Dijkstra)
    const dist = new Map<number, number>([[piece.y * S + piece.x, 0]]);
    const pq: [number, number, number][] = [[0, piece.x, piece.y]];
    while (pq.length) {
      pq.sort((a, b) => a[0] - b[0]);
      const [c, x, y] = pq.shift() as [number, number, number];
      if (c > (dist.get(y * S + x) ?? Infinity)) continue;
      for (const [dx, dy] of dirs8) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        const nc = c + cost(nx, ny);
        if (nc > cap || nc >= (dist.get(ny * S + nx) ?? Infinity)) continue;
        if (!consider(nx, ny, nc, [])) continue;
        dist.set(ny * S + nx, nc);
        pq.push([nc, nx, ny]);
      }
    }
  }
  return [...out.values()];
}
function recruitCellList(): number[] {
  const norm = (cells: any[]): number[] => cells.map((c) =>
    typeof c === "number" ? c : c.y * (G.view as ViewLike).size + c.x);
  if (G.mode === "single" && G.state) {
    const r = safe(() => recruitCells(G.state as GameState, G.myNation), null);
    if (r) return norm(r as any[]);
  } else {
    const pseudo = pseudoState();
    if (pseudo) {
      const r = safe(() => recruitCells(pseudo, G.myNation), null);
      if (r && (r as any[]).length) return norm(r as any[]);
    }
  }
  const v = G.view as ViewLike, S = v.size, out = new Set<number>();
  const occupied = new Set(v.pieces.map((p) => p.y * S + p.x));
  const anchors: { x: number; y: number }[] = [];
  const me = viewNation(G.myNation);
  if (me?.capital && me.capitalAlive !== false) anchors.push(me.capital);
  for (const b of v.barracks) if (b.nation === G.myNation) anchors.push(b);
  for (const a of anchors) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const x = a.x + dx, y = a.y + dy;
    if (x < 0 || y < 0 || x >= S || y >= S) continue;
    if (v.terrain[y * S + x] === "river" || occupied.has(y * S + x)) continue;
    out.add(y * S + x);
  }
  return [...out];
}

/* ============================== board interaction ============================== */
function onCellTap(x: number, y: number) {
  const v = G.view as ViewLike;
  if (v.phase === "capital") {
    if (v.pickOrder[v.pickPos] !== G.myNation) return;
    if (G.mode === "single" && G.state && !safe(() => validCapital(G.state as GameState, x, y), true)) {
      toast(t("invalidCapital"), true); return;
    }
    if (v.terrain[y * v.size + x] === "river") { toast(t("invalidCapital"), true); return; }
    G.capitalPreview = { x, y };
    updateGameUI();
    return;
  }
  if (v.phase !== "playing") return;
  const idx = y * v.size + x;
  if (G.recruitType) {
    if (G.recruitCellsSet.has(idx)) {
      const type = G.recruitType;
      void (async () => {
        if (await confirmBeforeReveal({ kind: "recruit", pieceType: type, x, y }, RECRUIT_AP, t("recruit") + " " + t(type))) {
          G.recruitType = null; G.recruitCellsSet = new Set();
          void doAction({ kind: "recruit", pieceType: type, x, y });
        }
      })();
    } else { G.recruitType = null; G.recruitCellsSet = new Set(); updateGameUI(); }
    return;
  }
  const move = G.moves.find((m) => m.x === x && m.y === y);
  if (move && G.selectedId !== null) {
    if (!myTurn() || G.busy) { toast(t("notYourTurn"), true); return; }
    const pid = G.selectedId;
    void gatedDoAction({ kind: "move", pieceId: pid, x, y }, move.cost);
    return;
  }
  const piece = v.pieces.find((p) => p.x === x && p.y === y);
  if (piece && piece.nation === G.myNation && !G.god) {
    G.selectedId = piece.id;
    G.moves = movesFor(piece);
    updateGameUI();
    return;
  }
  G.selectedId = null; G.moves = [];
  const owner = (v.claimsOwner || [])[idx];
  const terr = v.terrain[idx] || "plain";
  toast(t("cellInfo", {
    terrain: t(terr) + (v.oil.includes(idx) ? " · " + t("oil") : ""),
    owner: piece ? `${nationName(viewNation(piece.nation), piece.nation)} ${t(piece.type)}`
      : owner !== undefined && owner >= 0 ? nationName(viewNation(owner), owner) : t("noOwner"),
  }));
  updateGameUI();
}
function confirmCapital() {
  if (!G.capitalPreview) return;
  const { x, y } = G.capitalPreview;
  G.capitalPreview = null;
  void doAction({ kind: "capital", x, y });
}
function confirmArmy(army: ArmyCounts) {
  if (G.mode === "multi") {
    G.armySent = true;
    wsSend({ type: "action", action: { kind: "army", army } });
    updateGameUI();
    return;
  }
  // single: bots pick armies, then start
  const st = G.state as any;
  const armies: Record<number, ArmyCounts> = { [G.myNation]: army };
  st.nations.forEach((n: any, i: number) => {
    if (i === G.myNation) return;
    armies[i] = safe(() => botArmy(n.personality, budgetFor(G.state as GameState, i), rng), toArmyCounts(defaultArmy(START_BUDGET)));
  });
  safe(() => startGame(G.state as GameState, armies, rng), undefined);
  G.army = null; G.armySent = false;
  actionLog.push("army");
  turnStartCaptured = false;
  afterSingleChange();
  centerOnCapital();
}

/* ============================== confirm-before-reveal ============================== */
/* Ludu: 對方棋子應該是最終確認後才顯現，不然看到就撤銷了。
   會揭露新格（含空地）或不可逆（吃子/毀建築）的動作，送出前先預覽+確認；
   取消 = 不送 intent、零情報揭露。不揭露的腹地移動不跳框，維持即時+可撤銷。
   多人不可關閉；單人可勾「不再提醒」。伺服器不可逆屏障不變（雙保險）。 */
const LS_REVEAL_OFF = "lieguo.revealConfirmOff";
let revealGateOpen = false;
async function confirmBeforeReveal(action: Action, apCost: number, what?: string): Promise<boolean> {
  if (G.god || !G.view || G.view.phase !== "playing") return true;
  if (G.mode === "single" && localStorage.getItem(LS_REVEAL_OFF) === "1") return true;
  const st = G.mode === "single" ? G.state : pseudoState();
  if (!st) return true;
  const preview = safe(() => previewAction(st, G.myNation, action as any), null);
  let newly = preview?.newlyVisible ?? 0;
  let needs = !!preview?.needsConfirm;
  // Conservative multiplayer check: destination outside own vision always
  // reveals at least itself, even if the pseudo-state preview could not run.
  if (action.kind === "move") {
    const ownVis = safe(() => visibleCells(st, G.myNation), null);
    const dest = (action.y as number) * st.size + (action.x as number);
    if (ownVis && !ownVis.has(dest)) { needs = true; newly = Math.max(newly, 1); }
  }
  if (!needs || revealGateOpen) return !revealGateOpen;
  revealGateOpen = true;
  const piece = action.pieceId !== undefined ? pieceById(action.pieceId as number) : null;
  const opt = action.kind === "move"
    ? G.moves.find((m) => m.x === action.x && m.y === action.y) : null;
  if (action.kind === "move" && piece) {
    G.movePreview = { pieceId: piece.id, x: action.x as number, y: action.y as number, path: opt?.path ?? [] };
    drawBoard();
  }
  const line = action.kind === "move" && piece
    ? t("movePreviewLine", { piece: t(piece.type), fx: piece.x + 1, fy: piece.y + 1, tx: (action.x as number) + 1, ty: (action.y as number) + 1, ap: apCost })
    : t("actionPreviewLine", { what: what ?? action.kind, ap: apCost });
  const body = newly > 0 ? t("revealBody", { n: newly }) : t("irreversibleBody");
  const allowOff = G.mode === "single";
  const result = await new Promise<{ ok: boolean; off: boolean }>((res) => {
    const ov = document.createElement("div");
    ov.className = "overlay modal-wrap";
    ov.innerHTML = `<div class="modal"><h3>${t("revealTitle")}</h3>
      <p>${esc(line)}</p><p>${esc(body)}</p>
      ${allowOff ? `<button class="btn small" data-a="off" style="width:100%;margin-top:10px">☐ ${t("dontRemind")}</button>` : ""}
      <div class="row" style="margin-top:14px">
        <button class="btn small" data-a="no" style="flex:1">${t("cancel")}</button>
        <button class="btn small gold" data-a="yes" style="flex:1">${t("confirm")}</button>
      </div></div>`;
    let off = false;
    ov.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).dataset?.a;
      if (a === "off") {
        off = !off;
        (e.target as HTMLElement).textContent = (off ? "☑ " : "☐ ") + t("dontRemind");
        return;
      }
      if (a || e.target === ov) { ov.remove(); res({ ok: a === "yes", off }); }
    });
    document.body.appendChild(ov);
  });
  G.movePreview = null;
  revealGateOpen = false;
  drawBoard();
  if (result.ok && result.off && allowOff) localStorage.setItem(LS_REVEAL_OFF, "1");
  return result.ok;
}
async function gatedDoAction(action: Action, apCost: number, what?: string) {
  if (await confirmBeforeReveal(action, apCost, what)) void doAction(action);
}

/* ============================== action dispatch ============================== */
type Action = Record<string, unknown> & { kind: string };
async function doAction(action: Action) {
  if (G.mode === "multi") {
    // Optimistic preview: only an interior move (destination in own
    // territory, no capture, no building/capital/river involved). The next
    // server state is authoritative; a reject reverts the piece.
    if (action.kind === "move" && !optimistic && G.view && MPX.connected) {
      const v = G.view, S = v.size;
      const x = action.x as number, y = action.y as number;
      const piece = pieceById(action.pieceId as number);
      const opt = G.moves.find((m) => m.x === x && m.y === y);
      const idx = y * S + x;
      const buildingThere = [...(v.outposts || []), ...(v.barracks || [])]
        .some((b: any) => b.x === x && b.y === y && b.nation !== G.myNation);
      if (piece && piece.nation === G.myNation && opt
        && (opt.captureId === undefined || opt.captureId === null)
        && (v.claimsOwner || [])[idx] === G.myNation
        && !buildingThere && v.terrain[idx] !== "river") {
        const fromX = piece.x, fromY = piece.y;
        piece.x = x; piece.y = y;
        optimistic = {
          pieceId: piece.id, fromX, fromY, toX: x, toY: y,
          timer: setTimeout(() => { clearOptimistic(true); updateGameUI(); }, 5000),
        };
      }
    }
    wsSend({ type: "action", action });
    if (action.kind === "move" || action.kind === "endTurn") { G.selectedId = null; G.moves = []; updateGameUI(); }
    return;
  }
  // Answering an alliance invite is allowed while bots are paused waiting for it.
  if (!G.state || (G.busy && action.kind !== "respond")) return;
  const phaseBefore = (G.state as any).phase;
  const snapshotBefore = phaseBefore === "playing" ? cloneState(G.state) : null;
  const logLenBefore = (G.state as any).log?.length ?? 0;
  const res = safe(() => applyAction(G.state as GameState, G.myNation, action as any, rng),
    { ok: false, message: "error", events: [] as string[] });
  if (!res.ok) { toast(res.message || "✕", true); return; }
  if (snapshotBefore) {
    undoStack.push({ state: snapshotBefore, actionLogLen: actionLog.length });
    if (undoStack.length > UNDO_STACK_MAX) undoStack.splice(0, undoStack.length - UNDO_STACK_MAX);
  }
  actionLog.push(action.kind);
  if (actionLog.length > ACTION_LOG_MAX) actionLog.splice(0, actionLog.length - ACTION_LOG_MAX);
  if (action.kind === "endTurn") turnStartCaptured = false;
  // Prefer coded log entries (rendered in the UI language) over raw events.
  const newCoded = ((G.state as any).log || []).slice(logLenBefore).filter((e: any) => e?.code);
  if (newCoded.length) for (const e of newCoded.slice(0, 3)) toast(formatLog(e, lang, G.view?.nations));
  else for (const ev of res.events || []) toast(ev);
  if (action.kind === "move") {
    // keep the piece selected if it can still move
    const p = pieceById(G.selectedId);
    refreshSingleView();
    const p2 = pieceById(G.selectedId);
    if (p2 && myTurn()) G.moves = movesFor(p2); else { G.selectedId = null; G.moves = []; }
    void p;
  } else { G.selectedId = null; G.moves = []; }
  afterSingleChange();
}
function afterSingleChange() {
  const st = G.state as any;
  if (!st) return;
  // human eliminated -> god view, bots keep playing
  const me = st.nations[G.myNation];
  if (st.phase === "playing" && me && me.alive === false && !G.god) {
    G.god = true;
    toast(t("eliminated"));
  }
  if (st.phase === "capital") safe(() => advanceCapitalPicks(G.state as GameState, rng), false);
  refreshSingleView();
  maybeNotePlayerTurnStart();
  if (st.phase === "ended") {
    clearSave();
    if (!G.endedShown) { G.endedShown = true; }
  } else writeSave();
  if (screen !== "game") go("game"); else updateGameUI();
  if (st.phase === "army" && !G.armySent) showArmySheet();
  void maybeRunBots();
  checkInvites();
}
let inviteOpen = false;
function checkInvites() {
  if (inviteOpen || !G.view || G.god) return;
  const inv = (G.view.invites || []).find((iv: any) => iv.to === G.myNation);
  if (!inv) return;
  inviteOpen = true;
  const from = inv.from as number;
  const ov = document.createElement("div");
  ov.className = "overlay modal-wrap";
  ov.innerHTML = `<div class="modal"><h3>🤝 ${t("inviteTitle")}</h3>
    <p>${t("inviteBody", { name: esc(nationName(viewNation(from), from)), gift: inv.gift ?? 0 })}</p>
    <div class="row" style="margin-top:14px">
      <button class="btn small danger" data-a="no" style="flex:1">${t("decline")}</button>
      <button class="btn small gold" data-a="yes" style="flex:1">${t("accept")}</button>
    </div></div>`;
  ov.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).dataset?.a;
    if (!a) return;
    ov.remove(); inviteOpen = false;
    void doAction({ kind: "respond", from, accept: a === "yes" });
  });
  document.body.appendChild(ov);
}

/* bot loop (single player, step-by-step for watchability + speed control) */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function maybeRunBots() {
  if (G.mode !== "single" || !G.state || G.busy) return;
  const st = G.state as any;
  if (st.phase !== "playing") return;
  if (currentNationSafe() === G.myNation && !G.god) return;
  G.busy = true;
  updateGameUI();
  try {
    let guard = 0;
    while (st.phase === "playing" && guard++ < 400) {
      const cur = currentNationSafe();
      if (cur === G.myNation && !G.god) break;
      if (cur < 0) break;
      // one bot turn, step by step
      let steps = 0;
      const ctx = safe(() => newBotCtx(), undefined);
      while (st.phase === "playing" && currentNationSafe() === cur && steps++ < 120) {
        const did = safe(() => botStep(G.state as GameState, cur, rng, ctx), false);
        refreshSingleView(); updateGameUI();
        if (!did) break;
        if (G.speed > 0) await sleep(G.speed);
        if (screen !== "game") { /* keep simulating quietly */ }
      }
      if (st.phase === "playing" && currentNationSafe() === cur) {
        safe(() => applyAction(G.state as GameState, cur, { kind: "endTurn" } as any, rng), null);
      }
      const me = st.nations[G.myNation];
      if (me && me.alive === false && !G.god) { G.god = true; toast(t("eliminated")); }
      refreshSingleView(); writeSave(); updateGameUI();
      checkInvites();
      while (inviteOpen) await sleep(250);
      if (G.speed > 0) await sleep(Math.min(G.speed, 220));
    }
  } finally {
    G.busy = false;
    refreshSingleView();
    maybeNotePlayerTurnStart();
    if (st.phase === "ended") clearSave(); else writeSave();
    updateGameUI();
    checkInvites();
  }
}
function currentNationSafe(): number {
  if (!G.state) return -1;
  return safe(() => currentNation(G.state as GameState),
    (G.state as any).order?.[(G.state as any).turnPos] ?? -1);
}

/* ============================== single player flow ============================== */
function startSingle() {
  const seed = CFG.seed.trim() ? (parseInt(CFG.seed, 10) >>> 0) : Math.floor(Math.random() * 2 ** 31);
  rng = mulberry32(seed ^ 0x9e3779b9);
  G.mode = "single"; G.myNation = 0; G.god = false; G.busy = false;
  G.selectedId = null; G.moves = []; G.recruitType = null; G.capitalPreview = null;
  G.army = null; G.armySent = false; G.endedShown = false;
  resetSingleUndo();
  terrainCache = null; cam.fittedFor = 0;
  G.state = createGame(
    { size: CFG.size, nationCount: CFG.nationCount, difficulty: CFG.difficulty, seed, humanSeats: [0] },
    rng,
  );
  safe(() => advanceCapitalPicks(G.state as GameState, rng), false);
  refreshSingleView();
  writeSave();
  go("game");
  if ((G.state as any).phase === "army") showArmySheet();
}
function continueSingle() {
  const save = loadSave();
  if (!save) { go("singleSetup"); return; }
  G.mode = "single"; G.myNation = 0; G.god = !!save.god; G.busy = false;
  G.selectedId = null; G.moves = []; G.recruitType = null; G.capitalPreview = null;
  G.army = null; G.armySent = false; G.endedShown = false;
  terrainCache = null; cam.fittedFor = 0;
  resetSingleUndo();
  G.state = save.current;
  actionLog = [...save.actionLog];
  if (save.turnStart) {
    turnStartSnapshot = cloneState(save.turnStart);
    turnStartActionLogLen = actionLog.length;
    recentTurnSnapshots = [{ state: cloneState(save.turnStart), actionLogLen: actionLog.length }];
    // Only "captured" if we resume inside that same player turn; if bots are
    // still to play, the next player turn must capture a fresh snapshot.
    turnStartCaptured = (save.current as any).phase === "playing"
      && safe(() => currentNation(save.current), -1) === G.myNation;
  }
  rng = Math.random;
  const st = G.state as any;
  if (st.phase === "capital") safe(() => advanceCapitalPicks(G.state as GameState, rng), false);
  refreshSingleView();
  maybeNotePlayerTurnStart(); // old saves: current position becomes the restart point
  writeSave();
  go("game");
  if (st.phase === "army") showArmySheet();
  else { void maybeRunBots(); checkInvites(); }
}

/* ============================== multiplayer (REST + WS) ============================== */
async function apiPost(path: string, body: unknown): Promise<any> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || ("HTTP " + res.status)) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data;
}
function mpConfig() {
  return { size: CFG.size, nationCount: CFG.nationCount, difficulty: CFG.difficulty, botFill: CFG.botFill };
}
async function mpCreate() {
  const name = readName();
  try {
    const d = await apiPost("/api/rooms", { name, config: mpConfig() });
    MPX.matched = null;
    connectRoom(d.roomId, d.code || "", d.token, d.seat ?? 0, name);
  } catch (e) { toast((e as Error).message || t("netError"), true); }
}
async function mpJoin() {
  const name = readName();
  const code = ((document.getElementById("in-code") as HTMLInputElement | null)?.value || "").trim().toUpperCase();
  if (!code) { toast(t("codePh"), true); return; }
  const btn = document.getElementById("btn-go") as HTMLButtonElement | null;
  const btnLabel = btn?.textContent || "";
  // A freshly created room can briefly 404 while the code propagates
  // (KV eventual consistency), and mobile networks drop requests: retry
  // 404/network failures up to 4 times with growing delays before erroring.
  const MAX_RETRIES = 4;
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (btn) {
      btn.disabled = true;
      btn.textContent = attempt === 0 ? t("joining") : t("joiningRetry", { n: attempt, max: MAX_RETRIES });
    }
    try {
      const d = await apiPost("/api/rooms/join", { code, name });
      MPX.matched = null;
      connectRoom(d.roomId, d.code || code, d.token, d.seat ?? 0, name);
      return;
    } catch (e) {
      lastErr = e as Error & { status?: number };
      const status = (e as { status?: number }).status;
      const retryable = status === undefined || status === 404 || status >= 500;
      if (!retryable || attempt === MAX_RETRIES) break;
      await sleep(600 * 2 ** attempt); // 0.6s, 1.2s, 2.4s, 4.8s
    }
  }
  if (btn) { btn.disabled = false; btn.textContent = btnLabel; }
  const msg = lastErr?.message || "";
  const status = (lastErr as { status?: number } | null)?.status;
  toast(status === 404 || /404|not.?found/i.test(msg) ? t("roomNotFound") : msg || t("netError"), true);
}
async function mpMatch() {
  const name = readName();
  toast(t("searching"));
  try {
    const d = await apiPost("/api/matchmaking", { name, config: mpConfig() });
    MPX.matched = typeof d.matched === "boolean" ? d.matched : null;
    if (d.matched) toast(t("matched"));
    connectRoom(d.roomId, d.code || "", d.token, d.seat ?? 0, name);
  } catch (e) { toast((e as Error).message || t("netError"), true); }
}
function connectRoom(roomId: string, code: string, token: string, seat: number, name: string) {
  closeWs();
  G.mode = "multi"; G.state = null; G.god = false; G.busy = false;
  G.selectedId = null; G.moves = []; G.recruitType = null; G.capitalPreview = null;
  G.army = null; G.armySent = false; G.endedShown = false; G.view = null;
  terrainCache = null; cam.fittedFor = 0;
  MPX.roomId = roomId; MPX.code = code; MPX.token = token; MPX.seat = seat;
  MPX.hostSeat = seat === 0 ? 0 : -1; MPX.seats = []; MPX.config = mpConfig();
  MPX.phase = ""; MPX.deadline = 0; MPX.reconnects = 0; MPX.closedByUser = false;
  MPX.undo = null; MPX.lastSeq = -1; MPX.everConnected = false; MPX.connBanner = "";
  clearOptimistic(false);
  G.myNation = seat;
  upsertSession({ roomId, code, token, seat, name, updatedAt: Date.now() });
  go("waiting");
  openWs();
}
function openWs() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${location.host}/api/rooms/${encodeURIComponent(MPX.roomId)}/ws?token=${encodeURIComponent(MPX.token)}`;
  let ws: WebSocket;
  try { ws = new WebSocket(url); } catch { scheduleReconnect(); return; }
  MPX.ws = ws;
  ws.addEventListener("open", () => {
    const wasReconnect = MPX.everConnected;
    MPX.connected = true; MPX.reconnects = 0; MPX.everConnected = true;
    if (MPX.reconnectTimer) { clearTimeout(MPX.reconnectTimer); MPX.reconnectTimer = 0; }
    clearInterval(MPX.pingTimer);
    MPX.pingTimer = setInterval(() => wsSend({ type: "ping" }), 25000);
    if (wasReconnect) showConnBanner("restored");
    else { MPX.connBanner = ""; updateConnBanner(); }
    if (screen === "waiting") render(); else updateGameUI();
  });
  ws.addEventListener("message", (e) => {
    let msg: any;
    try { msg = JSON.parse(String(e.data)); } catch { return; }
    onWsMessage(msg);
  });
  ws.addEventListener("close", (ev: CloseEvent) => {
    if (MPX.ws === ws) MPX.ws = null;
    MPX.connected = false;
    if (ev.code === 4409) {
      // Server kicked this socket: same seat connected elsewhere.
      // Do not auto-reconnect or two tabs would kick each other forever.
      MPX.closedByUser = true;
      toast(lang === "en" ? "This seat connected in another tab/window." : "這個座位已在其他分頁/視窗連線。", true);
      if (screen === "waiting") render(); else updateGameUI();
      return;
    }
    clearInterval(MPX.pingTimer);
    if (MPX.pongTimer) { clearTimeout(MPX.pongTimer); MPX.pongTimer = 0; }
    if (!MPX.closedByUser && MPX.roomId) {
      showConnBanner("reconnecting");
      if (screen === "waiting") render(); else updateGameUI();
      scheduleReconnect();
    }
  });
  ws.addEventListener("error", () => { try { ws.close(); } catch { /* noop */ } });
}
function scheduleReconnect() {
  if (MPX.closedByUser || !MPX.roomId || MPX.reconnectTimer) return;
  // Exponential backoff: 1s, 2s, 4s, 8s, then capped at 15s.
  const delay = Math.min(15000, 1000 * 2 ** MPX.reconnects++);
  MPX.reconnectTimer = setTimeout(() => {
    MPX.reconnectTimer = 0;
    if (!MPX.closedByUser && MPX.roomId && !MPX.connected) openWs();
  }, delay);
}
function closeWs() {
  MPX.closedByUser = true;
  clearInterval(MPX.pingTimer);
  if (MPX.reconnectTimer) { clearTimeout(MPX.reconnectTimer); MPX.reconnectTimer = 0; }
  if (MPX.pongTimer) { clearTimeout(MPX.pongTimer); MPX.pongTimer = 0; }
  MPX.connBanner = "";
  updateConnBanner();
  try { MPX.ws?.close(); } catch { /* noop */ }
  MPX.ws = null; MPX.connected = false;
}
function wsSend(obj: unknown) {
  if (MPX.ws && MPX.ws.readyState === WebSocket.OPEN) MPX.ws.send(JSON.stringify(obj));
  else if (["action", "undo", "reclaim"].includes((obj as any)?.type)) toast(t("reconnecting"), true);
}
function mySeatAbandoned(): boolean {
  return MPX.seats.some((s: any) => s && s.seat === MPX.seat && s.abandoned);
}
/* Non-blocking connection banner pinned to the top of the screen. */
function showConnBanner(kind: "reconnecting" | "restored") {
  MPX.connBanner = kind;
  if (MPX.connBannerTimer) { clearTimeout(MPX.connBannerTimer); MPX.connBannerTimer = 0; }
  if (kind === "restored") {
    MPX.connBannerTimer = setTimeout(() => {
      MPX.connBannerTimer = 0;
      if (MPX.connBanner === "restored") { MPX.connBanner = ""; updateConnBanner(); }
    }, 2500);
  }
  updateConnBanner();
}
function updateConnBanner() {
  let el = document.getElementById("conn-banner") as HTMLElement | null;
  const show = !!MPX.connBanner && !!MPX.roomId && !MPX.closedByUser;
  if (!show) { if (el) el.style.display = "none"; return; }
  if (!el) {
    el = document.createElement("div");
    el.id = "conn-banner";
    document.body.appendChild(el);
  }
  el.className = "conn-banner" + (MPX.connBanner === "restored" ? " ok" : "");
  el.textContent = MPX.connBanner === "restored" ? "✓ " + t("connRestored") : "⚠ " + t("reconnecting");
  el.style.display = "";
}
/** Returning to the tab/app: probe immediately instead of waiting out backoff.
 *  A socket that looks OPEN after sleep may be a zombie — ping it and
 *  force a reconnect if no pong comes back. */
function probeConnection() {
  if (!MPX.roomId || MPX.closedByUser) return;
  if (MPX.ws && MPX.ws.readyState === WebSocket.OPEN) {
    wsSend({ type: "ping" });
    if (MPX.pongTimer) clearTimeout(MPX.pongTimer);
    MPX.pongTimer = setTimeout(() => {
      MPX.pongTimer = 0;
      try { MPX.ws?.close(); } catch { /* close handler schedules reconnect */ }
    }, 3000);
    return;
  }
  if (MPX.ws && MPX.ws.readyState === WebSocket.CONNECTING) return;
  if (MPX.reconnectTimer) { clearTimeout(MPX.reconnectTimer); MPX.reconnectTimer = 0; }
  MPX.reconnects = 0;
  showConnBanner("reconnecting");
  openWs();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") probeConnection();
});
window.addEventListener("pageshow", probeConnection);
window.addEventListener("online", probeConnection);
function onWsMessage(msg: any) {
  if (msg.type === "pong") {
    if (MPX.pongTimer) { clearTimeout(MPX.pongTimer); MPX.pongTimer = 0; }
    return;
  }
  if (msg.type === "reject") {
    clearOptimistic(true); // roll back any optimistic preview
    toast(rejectReasonText(msg.reason, msg.message), true);
    updateGameUI();
    return;
  }
  if (msg.type === "event") {
    if (msg.code) toast(formatLog(msg, lang, G.view?.nations));
    else if (msg.text) toast(String(msg.text));
    return;
  }
  if (msg.type !== "state") return;
  // Drop stale/duplicate snapshots. A prevSeq that does not match our lastSeq
  // (missed messages while disconnected, server restart, …) is NOT an error:
  // the snapshot is authoritative, so just accept it and resync lastSeq.
  if (typeof msg.seq === "number") {
    if (msg.seq <= MPX.lastSeq) return;
    void msg.prevSeq; // mismatch with MPX.lastSeq is fine — snapshot wins, no error
    MPX.lastSeq = msg.seq;
  }
  clearOptimistic(false); // server state supersedes the preview
  const undoInfo = msg.undo ?? msg.view?.undo;
  if (undoInfo && typeof undoInfo === "object") {
    MPX.undo = {
      undoable: !!undoInfo.undoable,
      reason: typeof undoInfo.reason === "string" ? undoInfo.reason : undefined,
      remaining: typeof undoInfo.remaining === "number" ? undoInfo.remaining : undefined,
    };
  }
  if (Array.isArray(msg.seats)) MPX.seats = msg.seats;
  if (msg.config) MPX.config = msg.config;
  if (typeof msg.hostSeat === "number") MPX.hostSeat = msg.hostSeat;
  if (typeof msg.mySeat === "number") { MPX.seat = msg.mySeat; G.myNation = msg.mySeat; }
  MPX.phase = msg.phase || msg.view?.phase || MPX.phase;
  MPX.deadline = typeof msg.deadline === "number" ? msg.deadline
    : typeof msg.view?.deadline === "number" ? msg.view.deadline : 0;
  const sess = loadSessions().find((s) => s.roomId === MPX.roomId);
  if (sess) upsertSession({ ...sess, code: MPX.code || sess.code, seat: MPX.seat, updatedAt: Date.now(), phase: MPX.phase });

  const view = msg.view ? normalizeView(msg.view) : null;
  const inGame = !!view && ["capital", "army", "playing", "ended"].includes(String(view.phase));
  if (!inGame) {
    if (screen !== "waiting") go("waiting"); else render();
    return;
  }
  const prevPhase = G.view?.phase;
  G.view = view;
  if (typeof view.myNation === "number") G.myNation = view.myNation;
  const me = viewNation(G.myNation);
  if (view.phase === "playing" && me && me.alive === false) G.god = true;
  if (view.phase !== "army") G.armySent = false;
  // refresh selection hints against the new authoritative state
  if (G.selectedId !== null) {
    const p = pieceById(G.selectedId);
    if (p && p.nation === G.myNation) G.moves = movesFor(p);
    else { G.selectedId = null; G.moves = []; }
  }
  if (G.recruitType) G.recruitCellsSet = new Set(recruitCellList());
  if (screen !== "game") go("game");
  else updateGameUI();
  if (view.phase === "army" && prevPhase !== "army" && !G.armySent) showArmySheet();
  checkInvites();
}

/* deadline countdown (multiplayer) */
function tickDeadline() {
  const el = document.getElementById("hud-deadline") as HTMLElement | null;
  if (!el) return;
  if (!MPX.deadline || G.mode !== "multi") { el.style.display = "none"; return; }
  const left = Math.max(0, Math.round((MPX.deadline - Date.now()) / 1000));
  el.style.display = "";
  el.className = "pill" + (left <= 15 ? " warn" : "");
  el.innerHTML = `⏱ <b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</b>`;
}
setInterval(tickDeadline, 500);

/* ============================== boot ============================== */
document.documentElement.lang = lang === "zh" ? "zh-Hant" : "en";
render();
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => { /* offline support is best-effort */ });
  });
}
