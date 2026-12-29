// 《列國棋局》核心引擎：純函數、無 DOM/網路、GameState 可 JSON 序列化。
// 規則依 design-decisions.md + CONTRACT.md：軍營招募、霧只看敵王、
// 結盟上限 2 / 25 回合無交戰強制破盟、外交邀請託管、順序輪轉。
import { generateMap, mulberry32, type Rng, type Terrain } from "./mapgen";

export type { Terrain, Rng };
export { mulberry32 };
export type PieceType = "king" | "queen" | "rook" | "bishop" | "knight" | "pawn";
export type Personality = "expander" | "turtle" | "raider" | "diplomat" | "hunter" | "opportunist";
export type Difficulty = "easy" | "normal" | "hard";
export type Phase = "capital" | "army" | "playing" | "ended";

export const PRICE: Record<PieceType, number> = { king: 0, queen: 160, rook: 100, bishop: 70, knight: 60, pawn: 20 };
export const MP: Record<PieceType, number> = { king: 3, queen: 8, rook: 6, bishop: 5, knight: 4, pawn: 3 };
export const VISION: Record<PieceType, number> = { king: 3, queen: 4, rook: 3, bishop: 3, knight: 3, pawn: 2 };
export const PIECE_NAME: Record<PieceType, string> = { king: "王", queen: "后", rook: "車", bishop: "象", knight: "馬", pawn: "兵" };
export const TERRAIN_COST: Record<Terrain, number> = { plain: 1, desert: 2, mountain: 3, river: 3 };
export const TERRAIN_NAME: Record<Terrain, string> = { plain: "平原", desert: "沙漠", mountain: "山", river: "河" };
export const AP_PER_TURN = 10;
export const AP_CAP = 20;
export const START_BUDGET = 600;
export const OUTPOST_AP = 2;
export const OUTPOST_COST = 30;
export const BARRACKS_AP = 2;
export const BARRACKS_COST = 100;
export const RECRUIT_AP = 1;
export const DISSOLVE_COST = 20;
export const REBUILD_COST = 100;
export const REBUILD_AP = 2;
export const OIL_INCOME = 15;
export const WIN_TERRITORY_SHARE = 0.9;
export const MAX_ALLIES = 2;
export const FORCED_BREAK_ROUNDS = 25;
export const INVITE_TTL_ROUNDS = 2;

export const NATION_NAMES = ["金獅國", "赤炎國", "蒼藍國", "翠林國", "紫電國", "橙沙國", "霜白國", "玄武國"];
export const NATION_COLORS = ["#e3b341", "#e05252", "#4a90d9", "#4caf7d", "#9b6dd6", "#e8862e", "#d7dee8", "#3aa6a0"];
const PERSONALITIES: Personality[] = ["expander", "turtle", "raider", "diplomat", "hunter", "opportunist"];

export interface Nation {
  id: number;
  name: string;
  colorIdx: number;
  isHuman: boolean;
  personality: Personality; // 隱藏，view 不送給別人
  alive: boolean;
  money: number;
  ap: number;
  capital: { x: number; y: number } | null;
  capitalAlive: boolean;
  extraCapitals: { x: number; y: number }[]; // 滅國繼承的首都格（永久領土 + 招募點）
  betrayals: number;
  turnCount: number;
}
export interface Piece {
  id: number;
  nation: number;
  type: PieceType;
  x: number;
  y: number;
  moved: boolean;
  jumps: number; // 馬本回合已跳次數
  building: { x: number; y: number; readyTurn: number } | null; // 蓋橋施工
}
export interface Outpost {
  id: number;
  nation: number;
  x: number;
  y: number;
  anchored: number[]; // 錨住的圍地區域 cell idx
}
export interface Barracks {
  id: number;
  nation: number;
  x: number;
  y: number;
}
export interface LogEntry {
  round: number;
  text: string; // 中文原文，不寫座標（view 可直接送）；無 code 的舊條目靠它 fallback
  kind: "info" | "war" | "diplo" | "sys";
  code?: string; // 穩定事件碼（見 LOG_CODES），供前端在地化戰報；舊存檔/舊 log 無此欄位
  params?: Record<string, string | number>; // 與 code 成對出現（可為空物件）
}

/**
 * 戰報事件碼全清單（前端對照表以此為準，新增 log 點必須同步加碼）。
 * params 語意：a = 主體國家 id、b = 對象國家 id（結盟類 a=提議者、b=被提議者；
 * 解除/翻臉/強制破盟 a=發動或較小 id 方）、piece = 行動棋種、captured = 被吃棋種、
 * amount = 金額、gift = 贈金、ap/apNow = AP 增量/現值、anchored = 錨住格數、
 * count = 國家數、percent = 領土門檻 %、rounds = 停戰/加倍回合數、
 * round = 回合、reason = forced_break 原因（stalemate|final_two）。
 */
export const LOG_CODES: string[] = [
  "game.start",
  "capital.picked",
  "war.start",
  "alliance.proposed",
  "alliance.formed",
  "alliance.rejected",
  "alliance.dissolved",
  "alliance.forced_break",
  "alliance.betrayed",
  "invite.expired",
  "capture",
  "king.eliminated",
  "outpost.destroyed",
  "barracks.destroyed",
  "capital.destroyed",
  "bridge.building",
  "bridge.built",
  "recruit",
  "build.outpost",
  "build.barracks",
  "rebuild",
  "income",
  "round.start",
  "surrender",
  "win.last",
  "win.territory",
];
export type ArmyCounts = Record<Exclude<PieceType, "king">, number>;

export interface GameState {
  version: number;
  size: number;
  seed: number;
  difficulty: Difficulty;
  phase: Phase;
  round: number;
  terrain: Terrain[];
  oil: number[]; // cell idx
  nations: Nation[];
  pieces: Piece[];
  outposts: Outpost[];
  barracks: Barracks[];
  bridges: number[]; // cell idx
  alliances: [number, number][];
  allianceSince: Record<string, number>;
  pacts: { a: number; b: number; untilRound: number }[];
  invites: { from: number; to: number; gift: number; expiresRound: number }[];
  betrayalBoost: { nation: number; untilRound: number }[];
  inviteCd: { a: number; b: number; untilRound: number }[];
  aggression: { attacker: number; victim: number; untilRound: number }[];
  order: number[];
  turnPos: number;
  pickOrder: number[];
  pickPos: number;
  pendingArmies: Record<number, ArmyCounts>;
  log: LogEntry[];
  winner: number | null;
  winReason: string;
  nextPieceId: number;
  lastCombatRound: number;
}

export interface MoveOption {
  x: number;
  y: number;
  cost: number;
  path: { x: number; y: number }[];
  captureId?: number;
  betrayal?: boolean;
  buildBridge?: boolean;
  destroysOutpost?: boolean;
  destroysBarracks?: boolean;
}

export type Action =
  | { kind: "move"; pieceId: number; x: number; y: number }
  | { kind: "recruit"; pieceType: PieceType; x: number; y: number }
  | { kind: "outpost"; pieceId: number }
  | { kind: "barracks"; pieceId: number }
  | { kind: "rebuild"; pieceId: number }
  | { kind: "endTurn" }
  | { kind: "propose"; to: number; gift: number }
  | { kind: "respond"; from: number; accept: boolean }
  | { kind: "dissolve"; to: number }
  | { kind: "surrender" }
  | { kind: "capital"; x: number; y: number }
  | { kind: "army"; army: ArmyCounts };

// ---------- 小工具 ----------
export const idx = (state: GameState, x: number, y: number) => y * state.size + x;
export const inBounds = (state: GameState, x: number, y: number) =>
  x >= 0 && y >= 0 && x < state.size && y < state.size;
export function terrainAt(state: GameState, x: number, y: number): Terrain {
  return state.terrain[y * state.size + x] ?? "plain";
}
export function landCells(state: GameState): number {
  let n = 0;
  for (const t of state.terrain) if (t !== "river") n++;
  return n;
}
export function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i] as T;
    a[i] = a[j] as T;
    a[j] = t;
  }
  return a;
}
export function log(
  state: GameState,
  text: string,
  kind: LogEntry["kind"] = "info",
  code?: string,
  params?: Record<string, string | number>,
) {
  state.log.push({ round: state.round, text, kind, code, params });
  if (state.log.length > 400) state.log.splice(0, state.log.length - 400);
}
const allianceKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

// ---------- 開局 ----------
export function createGame(
  opts: { size: 30 | 40 | 50; nationCount: number; difficulty: Difficulty; seed?: number; humanSeats: number[] },
  rng: Rng,
): GameState {
  const size = opts.size;
  const nationCount = Math.max(2, Math.min(8, Math.floor(opts.nationCount)));
  const seed = (opts.seed ?? Math.floor(rng() * 0xffffffff)) >>> 0;
  const { terrain, oil } = generateMap(size, seed);
  const humanSeats = new Set(opts.humanSeats);
  const botPersonalities = shuffle(
    Array.from({ length: nationCount }, (_, i) => PERSONALITIES[i % PERSONALITIES.length] as Personality),
    rng,
  );
  const nations: Nation[] = Array.from({ length: nationCount }, (_, i) => ({
    id: i,
    name: NATION_NAMES[i] as string,
    colorIdx: i,
    isHuman: humanSeats.has(i),
    personality: botPersonalities[i] as Personality,
    alive: true,
    money: 0,
    ap: AP_PER_TURN,
    capital: null,
    capitalAlive: false,
    extraCapitals: [],
    betrayals: 0,
    turnCount: 0,
  }));
  const state: GameState = {
    version: 2,
    size,
    seed,
    difficulty: opts.difficulty,
    phase: "capital",
    round: 1,
    terrain,
    oil,
    nations,
    pieces: [],
    outposts: [],
    barracks: [],
    bridges: [],
    alliances: [],
    allianceSince: {},
    pacts: [],
    invites: [],
    betrayalBoost: [],
    inviteCd: [],
    aggression: [],
    order: [],
    turnPos: 0,
    pickOrder: shuffle(nations.map((n) => n.id), rng),
    pickPos: 0,
    pendingArmies: {},
    log: [],
    winner: null,
    winReason: "",
    nextPieceId: 1,
    lastCombatRound: 0,
  };
  log(state, `新局開始：${nationCount} 國爭霸。依隨機順序選首都，先選者預算較少。`, "sys", "game.start", { count: nationCount });
  return state;
}

export function budgetFor(state: GameState, nationId: number): number {
  const pos = state.pickOrder.indexOf(nationId);
  const penalty = Math.min(50, Math.max(0, state.nations.length - 1 - pos) * 10);
  return START_BUDGET - penalty;
}

/** 首都最小間距：依圖大小/國家數縮放；若無格可選自動放寬（避免卡死）。 */
export function capitalSpacing(state: GameState): number {
  const base = Math.max(5, Math.min(13, Math.floor((state.size * 0.62) / Math.sqrt(state.nations.length))));
  for (let s = base; s >= 2; s--) {
    if (anyCapitalCell(state, s)) return s;
  }
  return 2;
}
function anyCapitalCell(state: GameState, spacing: number): boolean {
  for (let y = 0; y < state.size; y++)
    for (let x = 0; x < state.size; x++) {
      if (terrainAt(state, x, y) === "river") continue;
      if (
        state.nations.every(
          (n) => !n.capital || Math.max(Math.abs(n.capital.x - x), Math.abs(n.capital.y - y)) >= spacing,
        )
      )
        return true;
    }
  return false;
}
export function validCapital(state: GameState, x: number, y: number): boolean {
  if (!inBounds(state, x, y) || terrainAt(state, x, y) === "river") return false;
  const spacing = capitalSpacing(state);
  return state.nations.every(
    (n) => !n.capital || Math.max(Math.abs(n.capital.x - x), Math.abs(n.capital.y - y)) >= spacing,
  );
}

function scoreCapitalCell(state: GameState, personality: Personality, x: number, y: number): number {
  let plain = 0, mountain = 0, desert = 0, river = 0;
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      if (!inBounds(state, x + dx, y + dy)) continue;
      const t = terrainAt(state, x + dx, y + dy);
      if (t === "plain") plain++;
      else if (t === "mountain") mountain++;
      else if (t === "desert") desert++;
      else river++;
    }
  const oilNear = state.oil.some((c) => {
    const ox = c % state.size;
    const oy = Math.floor(c / state.size);
    return Math.max(Math.abs(ox - x), Math.abs(oy - y)) <= 6;
  })
    ? 1
    : 0;
  const edgeDist = Math.min(x, y, state.size - 1 - x, state.size - 1 - y);
  const edgeBonus = Math.min(edgeDist, 4) * 2; // 不要貼邊，集群放不下
  switch (personality) {
    case "expander": return plain * 3 + mountain - desert - river + edgeBonus;
    case "turtle": return mountain * 3 + plain - desert + edgeBonus;
    case "raider": return desert * 2 + oilNear * 40 + plain + edgeBonus;
    case "hunter": return plain * 2 + mountain + desert + edgeBonus;
    case "diplomat": return plain * 2 + mountain * 2 - river + edgeBonus;
    case "opportunist": return plain * 2 + oilNear * 25 + mountain + edgeBonus;
  }
}

export function botPickCapital(state: GameState, nationId: number, rng: Rng): { ok: boolean; message: string } {
  const nation = state.nations[nationId] as Nation;
  const spacing = capitalSpacing(state);
  let best: { x: number; y: number } | null = null;
  let bestScore = -Infinity;
  for (let y = 0; y < state.size; y++)
    for (let x = 0; x < state.size; x++) {
      if (terrainAt(state, x, y) === "river") continue;
      if (
        !state.nations.every(
          (n) => !n.capital || Math.max(Math.abs(n.capital.x - x), Math.abs(n.capital.y - y)) >= spacing,
        )
      )
        continue;
      const s = scoreCapitalCell(state, nation.personality, x, y) + rng() * 18;
      if (s > bestScore) {
        bestScore = s;
        best = { x, y };
      }
    }
  if (!best) return { ok: false, message: "找不到可定都的格子" };
  return pickCapital(state, nationId, best.x, best.y);
}

/** bot 自動選首都，直到輪到真人（回 true）或全部選完進 army（回 false）。 */
export function advanceCapitalPicks(state: GameState, rng: Rng): boolean {
  while (state.phase === "capital" && state.pickPos < state.pickOrder.length) {
    const nid = state.pickOrder[state.pickPos] as number;
    const nation = state.nations[nid] as Nation;
    if (nation.isHuman) return true;
    const res = botPickCapital(state, nid, rng);
    if (!res.ok) state.pickPos++;
  }
  if (state.phase === "capital" && state.pickPos >= state.pickOrder.length) state.phase = "army";
  return false;
}

export function pickCapital(
  state: GameState,
  nationId: number,
  x: number,
  y: number,
): { ok: boolean; message: string } {
  if (state.phase !== "capital") return { ok: false, message: "現在不是選首都階段" };
  if (state.pickOrder[state.pickPos] !== nationId) return { ok: false, message: "還沒輪到你選首都" };
  if (!validCapital(state, x, y)) return { ok: false, message: "這格不能定都（河或離其他首都太近）" };
  const nation = state.nations[nationId] as Nation;
  nation.capital = { x, y };
  nation.capitalAlive = true;
  state.pickPos++;
  log(state, `${nation.name} 定都，開局預算 ${budgetFor(state, nationId)}。`, "sys", "capital.picked", { a: nationId, amount: budgetFor(state, nationId) });
  if (state.pickPos >= state.pickOrder.length) state.phase = "army";
  return { ok: true, message: `${nation.name} 定都完成` };
}

// ---------- 配軍隊 ----------
export const emptyArmy = (): ArmyCounts => ({ queen: 0, rook: 0, bishop: 0, knight: 0, pawn: 0 });
export function armyCost(a: ArmyCounts): number {
  return (Object.keys(a) as (keyof ArmyCounts)[]).reduce((s, k) => s + (a[k] || 0) * PRICE[k], 0);
}
export function botArmy(personality: Personality, budget: number, rng: Rng): ArmyCounts {
  const plans: Record<Personality, ArmyCounts> = {
    expander: { queen: 0, rook: 1, bishop: 0, knight: 1, pawn: 14 },
    turtle: { queen: 0, rook: 2, bishop: 2, knight: 0, pawn: 7 },
    raider: { queen: 0, rook: 0, bishop: 1, knight: 4, pawn: 11 },
    diplomat: { queen: 1, rook: 1, bishop: 1, knight: 1, pawn: 8 },
    hunter: { queen: 2, rook: 1, bishop: 0, knight: 1, pawn: 6 },
    opportunist: { queen: 1, rook: 1, bishop: 1, knight: 2, pawn: 7 },
  };
  const a = { ...plans[personality] };
  while (armyCost(a) > budget) {
    if (a.pawn > 4) a.pawn--;
    else if (a.knight > 0) a.knight--;
    else if (a.bishop > 0) a.bishop--;
    else if (a.rook > 0) a.rook--;
    else if (a.queen > 0) a.queen--;
    else break;
  }
  while (budget - armyCost(a) >= PRICE.pawn && rng() < 0.75) a.pawn++;
  return a;
}

/**
 * 緊密初始集群：王在首都、強子內圈、兵外圈朝最近敵首都方向。
 * 避開與敵王同列/同行/同斜線（滑行棋一線狙擊）、不進河、不貼敵首都。
 */
function placeArmies(state: GameState, armies: Record<number, ArmyCounts>) {
  const occupied = new Set<number>();
  const add = (nationId: number, type: PieceType, x: number, y: number) => {
    state.pieces.push({
      id: state.nextPieceId++,
      nation: nationId,
      type,
      x,
      y,
      moved: false,
      jumps: 0,
      building: null,
    });
    occupied.add(y * state.size + x);
  };
  for (const nation of state.nations) {
    const cap = nation.capital as { x: number; y: number };
    add(nation.id, "king", cap.x, cap.y);
  }
  const enemyCapitals = (nationId: number) =>
    state.nations.filter((n) => n.id !== nationId && n.capital).map((n) => n.capital as { x: number; y: number });
  const onEnemyKingLine = (nationId: number, x: number, y: number) =>
    enemyCapitals(nationId).some(
      (c) => c.x === x || c.y === y || Math.abs(c.x - x) === Math.abs(c.y - y),
    );
  const nearEnemyCapital = (nationId: number, x: number, y: number) =>
    enemyCapitals(nationId).some((c) => Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) < 2);

  for (const nation of state.nations) {
    const cap = nation.capital as { x: number; y: number };
    const army = armies[nation.id] ?? emptyArmy();
    const strong: PieceType[] = [];
    const pawns: PieceType[] = [];
    (Object.keys(army) as (keyof ArmyCounts)[]).forEach((k) => {
      for (let i = 0; i < (army[k] || 0); i++) (k === "pawn" ? pawns : strong).push(k);
    });
    strong.sort((a, b) => PRICE[b] - PRICE[a]);
    const enemies = enemyCapitals(nation.id);
    const nearest = enemies.sort(
      (a, b) =>
        Math.max(Math.abs(a.x - cap.x), Math.abs(a.y - cap.y)) -
        Math.max(Math.abs(b.x - cap.x), Math.abs(b.y - cap.y)),
    )[0];
    const dirx = nearest ? Math.sign(nearest.x - cap.x) : 0;
    const diry = nearest ? Math.sign(nearest.y - cap.y) : 0;

    const cells: { x: number; y: number; r: number; toward: number; badLine: boolean }[] = [];
    for (let r = 1; r <= 6; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cap.x + dx;
          const y = cap.y + dy;
          if (!inBounds(state, x, y)) continue;
          if (terrainAt(state, x, y) === "river") continue;
          if (occupied.has(y * state.size + x)) continue;
          if (nearEnemyCapital(nation.id, x, y)) continue;
          cells.push({
            x,
            y,
            r,
            toward: dx * dirx + dy * diry,
            badLine: onEnemyKingLine(nation.id, x, y),
          });
        }
    const used = new Set<number>();
    const take = (pool: typeof cells) => {
      for (const c of pool) {
        const cell = c.y * state.size + c.x;
        if (!used.has(cell) && !occupied.has(cell)) {
          used.add(cell);
          return c;
        }
      }
      return null;
    };
    // 強子：內圈優先、避開敵王線
    const inner = [...cells].sort(
      (a, b) => a.r - b.r || Number(a.badLine) - Number(b.badLine) || b.toward - a.toward,
    );
    for (const t of strong) {
      const c = take(inner);
      if (c) add(nation.id, t, c.x, c.y);
    }
    // 兵：外圈（r=2 起）朝敵方向優先，緊密不散開到 r>3（除非放不下）
    const outer = [...cells].sort((a, b) => {
      const ra = a.r < 2 ? a.r + 10 : a.r;
      const rb = b.r < 2 ? b.r + 10 : b.r;
      return ra - rb || b.toward - a.toward || Number(a.badLine) - Number(b.badLine);
    });
    for (const t of pawns) {
      const c = take(outer);
      if (c) add(nation.id, t, c.x, c.y);
    }
  }
}

export function startGame(state: GameState, armies: Record<number, ArmyCounts>, rng: Rng) {
  if (state.phase !== "army" && state.phase !== "capital") return;
  const finalArmies: Record<number, ArmyCounts> = {};
  for (const nation of state.nations) {
    const budget = budgetFor(state, nation.id);
    let army = armies[nation.id] ?? state.pendingArmies[nation.id];
    if (!army) army = botArmy(nation.personality, budget, rng);
    if (armyCost(army) > budget) army = botArmy(nation.personality, budget, rng);
    finalArmies[nation.id] = army;
    nation.money = budget - armyCost(army);
    nation.ap = AP_PER_TURN;
    nation.alive = true;
  }
  placeArmies(state, finalArmies);
  state.pendingArmies = {};
  state.order = [...state.pickOrder];
  state.turnPos = 0;
  state.round = 1;
  state.lastCombatRound = 0;
  state.phase = "playing";
  log(state, "各國軍隊佈置完成，戰爭開始。吃掉敵王或佔領 90% 陸地獲勝。", "sys", "war.start", {});
  startTurn(state, currentNation(state));
}

export function currentNation(state: GameState): number {
  return state.order[state.turnPos] as number;
}

// ---------- 領土 ----------
export interface Claims {
  owner: number[]; // 每格有效領主，-1 = 無/爭議
  disputed: boolean[];
  claims: number[][]; // 每格主張者（含爭議）
  enclosed: Record<number, number[]>; // nation -> 圍起來的格子
}

export function computeClaims(state: GameState): Claims {
  const size = state.size;
  const N = size * size;
  const claims: number[][] = Array.from({ length: N }, () => []);
  const enclosed: Record<number, number[]> = {};
  const alliedCache = new Map<string, boolean>();
  const allied = (a: number, b: number) => {
    const k = allianceKey(a, b);
    let v = alliedCache.get(k);
    if (v === undefined) {
      v = areAllied(state, a, b);
      alliedCache.set(k, v);
    }
    return v;
  };
  for (const nation of state.nations) {
    if (!nation.alive) {
      enclosed[nation.id] = [];
      continue;
    }
    const mine = new Set<number>();
    const walls = new Set<number>();
    const addRadius1 = (x: number, y: number) => {
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if (inBounds(state, x + dx, y + dy)) mine.add((y + dy) * size + (x + dx));
    };
    for (const p of state.pieces) {
      if (p.nation !== nation.id || p.type !== "pawn") continue;
      walls.add(p.y * size + p.x);
      addRadius1(p.x, p.y);
    }
    for (const o of state.outposts) {
      if (o.nation !== nation.id) continue;
      walls.add(o.y * size + o.x);
      addRadius1(o.x, o.y);
      for (const c of o.anchored) mine.add(c);
    }
    const capitalCells = new Set<number>();
    if (nation.capital && nation.capitalAlive) {
      const c = nation.capital.y * size + nation.capital.x;
      mine.add(c);
      capitalCells.add(c);
    }
    for (const c of nation.extraCapitals) {
      const cell = c.y * size + c.x;
      mine.add(cell);
      capitalCells.add(cell);
    }
    // 圍地：邊界 4 方向 flood，牆（兵/哨站）擋路，斜接算封閉
    const enc: number[] = [];
    if (walls.size >= 4) {
      const reached = new Uint8Array(N);
      const stack: number[] = [];
      for (let x = 0; x < size; x++) stack.push(x, (size - 1) * size + x);
      for (let y = 0; y < size; y++) stack.push(y * size, y * size + size - 1);
      while (stack.length) {
        const c = stack.pop() as number;
        if (reached[c] || walls.has(c)) continue;
        reached[c] = 1;
        const cx = c % size;
        const cy = Math.floor(c / size);
        if (cx > 0) stack.push(c - 1);
        if (cx < size - 1) stack.push(c + 1);
        if (cy > 0) stack.push(c - size);
        if (cy < size - 1) stack.push(c + size);
      }
      for (let c = 0; c < N; c++) {
        if (!reached[c] && !walls.has(c)) {
          enc.push(c);
          mine.add(c);
        }
      }
    }
    enclosed[nation.id] = enc;
    // 敵子（非盟友）周圍挖洞，首都格除外
    for (const p of state.pieces) {
      if (p.nation === nation.id || allied(nation.id, p.nation)) continue;
      if (!(state.nations[p.nation]?.alive)) continue;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = p.x + dx;
          const y = p.y + dy;
          if (!inBounds(state, x, y)) continue;
          const c = y * size + x;
          if (!capitalCells.has(c)) mine.delete(c);
        }
    }
    for (const c of mine) (claims[c] as number[]).push(nation.id);
  }
  const owner = new Array<number>(N).fill(-1);
  const disputed = new Array<boolean>(N).fill(false);
  for (let c = 0; c < N; c++) {
    const owners = claims[c] as number[];
    if (owners.length === 1) owner[c] = owners[0] as number;
    else if (owners.length > 1) disputed[c] = true;
  }
  return { owner, disputed, claims, enclosed };
}

export function territoryCount(state: GameState, nationId: number, claims?: Claims): number {
  const c = claims ?? computeClaims(state);
  let n = 0;
  for (let cell = 0; cell < c.owner.length; cell++) {
    if (c.owner[cell] === nationId && state.terrain[cell] !== "river") n++;
  }
  return n;
}

export function incomeFor(state: GameState, nationId: number, claims?: Claims): number {
  const c = claims ?? computeClaims(state);
  let sum = 0;
  for (let cell = 0; cell < c.owner.length; cell++) {
    if (c.owner[cell] !== nationId) continue;
    const t = state.terrain[cell];
    if (t === "plain" || t === "mountain") sum += 1;
  }
  const oilSet = new Set(state.oil);
  for (const p of state.pieces) {
    if (p.nation === nationId && oilSet.has(p.y * state.size + p.x)) sum += OIL_INCOME;
  }
  return sum;
}

// ---------- 關係 ----------
export function areAllied(state: GameState, a: number, b: number): boolean {
  return state.alliances.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}
export function pactActive(state: GameState, a: number, b: number): boolean {
  return state.pacts.some(
    (p) => ((p.a === a && p.b === b) || (p.a === b && p.b === a)) && state.round < p.untilRound,
  );
}
export function alliesOf(state: GameState, a: number): number[] {
  const out: number[] = [];
  for (const [x, y] of state.alliances) {
    if (x === a) out.push(y);
    else if (y === a) out.push(x);
  }
  return out;
}
export function strength(state: GameState, nationId: number, claims?: Claims): number {
  const c = claims ?? computeClaims(state);
  let s = territoryCount(state, nationId, c) * 1.2 + Math.min(state.nations[nationId]?.money ?? 0, 800) * 0.4;
  for (const p of state.pieces) {
    if (p.nation !== nationId) continue;
    s += p.type === "king" ? 200 : PRICE[p.type];
  }
  return s;
}
export function leaderOf(state: GameState, claims?: Claims): number | null {
  const c = claims ?? computeClaims(state);
  let best: number | null = null;
  let bestS = -Infinity;
  for (const n of state.nations) {
    if (!n.alive) continue;
    const s = strength(state, n.id, c);
    if (s > bestS) {
      bestS = s;
      best = n.id;
    }
  }
  return best;
}

export function allianceChance(
  state: GameState,
  from: number,
  to: number,
  gift: number,
  claimsCache?: Claims,
): { pct: number; reasons: string[] } {
  const claims = claimsCache ?? computeClaims(state);
  const reasons: string[] = [];
  if (alliesOf(state, from).length >= MAX_ALLIES || alliesOf(state, to).length >= MAX_ALLIES) {
    return { pct: 0, reasons: [`盟友上限 ${MAX_ALLIES} 國`] };
  }
  let pct = 25;
  reasons.push("基礎 25%");
  const attackersOf = (victim: number) =>
    new Set(
      state.aggression
        .filter((g) => g.victim === victim && g.untilRound >= state.round)
        .map((g) => g.attacker),
    );
  const atkA = attackersOf(from);
  const atkB = attackersOf(to);
  const common = [...atkA].filter((c) => atkB.has(c) && c !== from && c !== to);
  if (common.length) {
    pct += 25;
    reasons.push("共同敵人 +25%");
    const leader = leaderOf(state, claims);
    if (leader !== null && common.includes(leader)) {
      pct += 10;
      reasons.push("共同敵人是最強國 +10%");
    }
  }
  const sa = strength(state, from, claims);
  const sb = strength(state, to, claims);
  if (sa > sb) {
    pct += 10;
    reasons.push("你比對方強 +10%");
  } else if (sa < sb / 2) {
    pct -= 15;
    reasons.push("你弱不到對方一半 −15%");
  }
  const giftBonus = Math.min(25, Math.round(gift / 4));
  if (giftBonus > 0) {
    pct += giftBonus;
    reasons.push(`送錢誠意 +${giftBonus}%`);
  }
  const capA = state.nations[from]?.capital;
  const capB = state.nations[to]?.capital;
  let bordering =
    capA && capB ? Math.max(Math.abs(capA.x - capB.x), Math.abs(capA.y - capB.y)) < state.size * 0.36 : false;
  if (!bordering) {
    const pa = state.pieces.filter((p) => p.nation === from);
    const pb = state.pieces.filter((p) => p.nation === to);
    outer: for (const p of pa)
      for (const q of pb) {
        if (Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) <= 6) {
          bordering = true;
          break outer;
        }
      }
  }
  if (!bordering) {
    pct += 10;
    reasons.push("不接壤 +10%");
  }
  const betrayals = state.nations[from]?.betrayals ?? 0;
  if (betrayals > 0) {
    pct -= 20 * betrayals;
    reasons.push(`背叛紀錄 ×${betrayals} −${20 * betrayals}%`);
  }
  const share = territoryCount(state, from, claims) / Math.max(1, landCells(state));
  if (share >= 0.3 || sa >= sb * 3) {
    pct -= 30;
    reasons.push("你快贏了 −30%");
  }
  const aliveCount = state.nations.filter((n) => n.alive).length;
  if (aliveCount <= 3) {
    pct -= 20;
    reasons.push("終局階段 −20%");
  }
  const bAllies = alliesOf(state, to).length;
  if (bAllies > 0) {
    pct -= 10 * bAllies;
    reasons.push(`對方已有 ${bAllies} 個盟友 −${10 * bAllies}%`);
  }
  pct = Math.max(5, Math.min(95, pct));
  return { pct, reasons };
}

function formAlliance(state: GameState, a: number, b: number) {
  state.alliances.push([a, b]);
  state.allianceSince[allianceKey(a, b)] = state.round;
}
function breakAlliance(state: GameState, a: number, b: number) {
  state.alliances = state.alliances.filter(([x, y]) => !((x === a && y === b) || (x === b && y === a)));
  delete state.allianceSince[allianceKey(a, b)];
}

/**
 * 提議結盟。對 bot 立即擲骰；對真人建立 invite，贈金託管（先扣款，
 * 拒絕/到期退款，接受才轉給對方）。ok = 動作合法已執行；accepted = 是否結盟成功。
 */
export function proposeAlliance(
  state: GameState,
  from: number,
  to: number,
  gift: number,
  rng: Rng = Math.random,
): { ok: boolean; message: string; pending?: boolean; accepted?: boolean; pct?: number } {
  const na = state.nations[from];
  const nb = state.nations[to];
  if (state.phase !== "playing") return { ok: false, message: "對局進行中才能外交" };
  if (!na || !nb || from === to) return { ok: false, message: "外交對象不合法" };
  if (!na.alive || !nb.alive) return { ok: false, message: "對方已滅國" };
  if (areAllied(state, from, to)) return { ok: false, message: "已經是盟友了" };
  if (alliesOf(state, from).length >= MAX_ALLIES) return { ok: false, message: `盟友上限 ${MAX_ALLIES} 國` };
  if (alliesOf(state, to).length >= MAX_ALLIES) return { ok: false, message: `對方盟友已達上限 ${MAX_ALLIES} 國` };
  if (!Number.isFinite(gift) || gift < 0 || Math.floor(gift) !== gift)
    return { ok: false, message: "贈金不合法" };
  if (gift > na.money) return { ok: false, message: "錢不夠送禮" };
  const cd = state.inviteCd.find((c) => c.a === from && c.b === to && c.untilRound > state.round);
  if (cd) return { ok: false, message: `邀請冷卻中，第 ${cd.untilRound} 回合才能再邀` };
  if (state.invites.some((i) => i.from === from && i.to === to))
    return { ok: false, message: "已有一封待回覆的邀請" };

  if (nb.isHuman) {
    na.money -= gift; // 託管
    state.invites.push({ from, to, gift, expiresRound: state.round + INVITE_TTL_ROUNDS });
    log(state, `${na.name} 向 ${nb.name} 提議結盟${gift ? `，贈金 ${gift} 託管中` : ""}。`, "diplo", "alliance.proposed", { a: from, b: to, gift });
    return { ok: true, pending: true, message: `已向 ${nb.name} 提議結盟，等待回覆（贈金託管）。` };
  }
  const { pct } = allianceChance(state, from, to, gift);
  if (rng() * 100 < pct) {
    na.money -= gift;
    nb.money += gift;
    formAlliance(state, from, to);
    log(state, `${na.name} 與 ${nb.name} 結盟${gift ? `（贈金 ${gift}）` : ""}。`, "diplo", "alliance.formed", { a: from, b: to, gift });
    return { ok: true, accepted: true, pct, message: `${nb.name} 接受結盟！（成功率 ${pct}%）` };
  }
  state.inviteCd = state.inviteCd.filter((c) => !(c.a === from && c.b === to));
  state.inviteCd.push({ a: from, b: to, untilRound: state.round + 3 });
  log(state, `${nb.name} 拒絕了 ${na.name} 的結盟邀請。`, "diplo", "alliance.rejected", { a: from, b: to, gift });
  return {
    ok: true,
    accepted: false,
    pct,
    message: `${nb.name} 拒絕了（成功率 ${pct}%），贈金未扣除，3 回合內不能再邀。`,
  };
}

export function respondAlliance(
  state: GameState,
  to: number,
  from: number,
  accept: boolean,
): { ok: boolean; message: string } {
  const i = state.invites.findIndex((inv) => inv.from === from && inv.to === to);
  if (i < 0) return { ok: false, message: "沒有這封結盟邀請" };
  const invite = state.invites[i] as { from: number; to: number; gift: number; expiresRound: number };
  const na = state.nations[from] as Nation;
  const nb = state.nations[to] as Nation;
  state.invites.splice(i, 1);
  if (state.round > invite.expiresRound) {
    na.money += invite.gift;
    return { ok: false, message: "邀請已到期，贈金已退回" };
  }
  if (!accept) {
    na.money += invite.gift;
    state.inviteCd = state.inviteCd.filter((c) => !(c.a === from && c.b === to));
    state.inviteCd.push({ a: from, b: to, untilRound: state.round + 3 });
    log(state, `${nb.name} 拒絕了 ${na.name} 的結盟邀請，贈金退回。`, "diplo", "alliance.rejected", { a: from, b: to, gift: invite.gift });
    return { ok: true, message: `已拒絕 ${na.name} 的結盟邀請。` };
  }
  if (areAllied(state, from, to) || alliesOf(state, from).length >= MAX_ALLIES || alliesOf(state, to).length >= MAX_ALLIES) {
    na.money += invite.gift;
    return { ok: false, message: "盟友已達上限，邀請失效，贈金退回" };
  }
  nb.money += invite.gift;
  formAlliance(state, from, to);
  log(state, `${na.name} 與 ${nb.name} 結盟${invite.gift ? `（贈金 ${invite.gift}）` : ""}。`, "diplo", "alliance.formed", { a: from, b: to, gift: invite.gift });
  return { ok: true, message: `與 ${na.name} 結盟成功！` };
}

export function dissolveAlliance(
  state: GameState,
  a: number,
  b: number,
): { ok: boolean; message: string } {
  const na = state.nations[a];
  const nb = state.nations[b];
  if (!na || !nb) return { ok: false, message: "外交對象不合法" };
  if (!areAllied(state, a, b)) return { ok: false, message: "不是盟友" };
  if (na.money < DISSOLVE_COST)
    return { ok: false, message: `解除結盟要付 ${DISSOLVE_COST} 錢補償，錢不夠` };
  na.money -= DISSOLVE_COST;
  nb.money += DISSOLVE_COST;
  breakAlliance(state, a, b);
  state.pacts.push({ a, b, untilRound: state.round + 5 });
  log(state, `${na.name} 解除與 ${nb.name} 的結盟，付 ${DISSOLVE_COST} 錢補償，5 回合內不能互打。`, "diplo", "alliance.dissolved", { a, b, amount: DISSOLVE_COST, rounds: 5 });
  return { ok: true, message: `已解除結盟，付 ${DISSOLVE_COST} 錢，5 回合內不能打 ${nb.name}。` };
}

/** 邀請到期退款（startTurn 時呼叫）。 */
export function expireInvites(state: GameState): string[] {
  const events: string[] = [];
  const remaining: typeof state.invites = [];
  for (const inv of state.invites) {
    if (state.round > inv.expiresRound) {
      const na = state.nations[inv.from];
      if (na) na.money += inv.gift;
      const msg = `${state.nations[inv.from]?.name} 對 ${state.nations[inv.to]?.name} 的結盟邀請到期，贈金退回。`;
      log(state, msg, "diplo", "invite.expired", { a: inv.from, b: inv.to, gift: inv.gift });
      events.push(msg);
    } else remaining.push(inv);
  }
  state.invites = remaining;
  return events;
}

/** 25 回合無交戰且有盟約 → 強制破盟（免補償、5 回合停戰、邀請冷卻防立刻重結）。 */
export function forcedBreakAlliances(state: GameState): string[] {
  if (state.phase !== "playing" || !state.alliances.length) return [];
  if (state.round - state.lastCombatRound < FORCED_BREAK_ROUNDS) return [];
  const events: string[] = [];
  const pairs = [...state.alliances];
  for (const [a, b] of pairs) {
    breakAlliance(state, a, b);
    state.pacts.push({ a, b, untilRound: state.round + 5 });
    state.inviteCd.push({ a, b: b, untilRound: state.round + 8 });
    state.inviteCd.push({ a: b, b: a, untilRound: state.round + 8 });
    const msg = `久無戰事，${state.nations[a]?.name} 與 ${state.nations[b]?.name} 的盟約被迫解除，5 回合停戰。`;
    log(state, msg, "diplo", "alliance.forced_break", { a, b, rounds: 5, reason: "stalemate" });
    events.push(msg);
  }
  state.lastCombatRound = state.round;
  return events;
}

// ---------- 視野（霧只藏敵方非王棋子/哨站/軍營/首都） ----------
export function visibleCells(state: GameState, nationId: number, claims?: Claims): Set<number> {
  const c = claims ?? computeClaims(state);
  const vis = new Set<number>();
  for (let cell = 0; cell < c.claims.length; cell++) {
    if ((c.claims[cell] as number[]).includes(nationId)) vis.add(cell);
  }
  const addRadius = (x: number, y: number, r: number) => {
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++)
        if (inBounds(state, x + dx, y + dy)) vis.add((y + dy) * state.size + (x + dx));
  };
  for (const p of state.pieces) {
    if (p.nation !== nationId) continue;
    addRadius(p.x, p.y, VISION[p.type] + (terrainAt(state, p.x, p.y) === "mountain" ? 2 : 0));
  }
  for (const o of state.outposts) if (o.nation === nationId) addRadius(o.x, o.y, 3);
  for (const b of state.barracks) if (b.nation === nationId) addRadius(b.x, b.y, 3);
  const nation = state.nations[nationId];
  if (nation?.capital && nation.capitalAlive) addRadius(nation.capital.x, nation.capital.y, 3);
  return vis;
}

export function pieceVisibleTo(
  state: GameState,
  viewer: number,
  piece: Piece,
  vis?: Set<number>,
): boolean {
  if (piece.nation === viewer || piece.type === "king") return true;
  if (areAllied(state, viewer, piece.nation)) return true; // 盟友全棋子可見，避免霧中誤觸翻臉
  const v = vis ?? visibleCells(state, viewer);
  return v.has(piece.y * state.size + piece.x);
}

// ---------- 移動 ----------
export function pieceAt(state: GameState, x: number, y: number): Piece | undefined {
  return state.pieces.find((p) => p.x === x && p.y === y);
}
export function outpostAt(state: GameState, x: number, y: number): Outpost | undefined {
  return state.outposts.find((o) => o.x === x && o.y === y);
}
export function barracksAt(state: GameState, x: number, y: number): Barracks | undefined {
  return state.barracks.find((b) => b.x === x && b.y === y);
}
export function hasBridge(state: GameState, x: number, y: number): boolean {
  return state.bridges.includes(y * state.size + x);
}
function enterCost(state: GameState, x: number, y: number): { cost: number; buildBridge: boolean } {
  const t = terrainAt(state, x, y);
  if (t === "river") {
    return hasBridge(state, x, y) ? { cost: 1, buildBridge: false } : { cost: 3, buildBridge: true };
  }
  return { cost: TERRAIN_COST[t], buildBridge: false };
}

export function canPieceMove(state: GameState, piece: Piece): boolean {
  const nation = state.nations[piece.nation] as Nation;
  if (!nation.alive || nation.ap <= 0 || state.phase !== "playing") return false;
  if (piece.building && nation.turnCount < piece.building.readyTurn) return false;
  if (piece.type === "knight") return piece.jumps < 2 && nation.ap >= 2;
  return !piece.moved;
}

type CellKind = "empty" | "capture" | "betray" | "blocked" | "outpost" | "barracks";
function classifyCell(
  state: GameState,
  piece: Piece,
  x: number,
  y: number,
): { kind: CellKind; target?: Piece } {
  const target = pieceAt(state, x, y);
  if (target) {
    if (target.nation === piece.nation) return { kind: "blocked" };
    if (areAllied(state, piece.nation, target.nation)) return { kind: "betray", target };
    if (pactActive(state, piece.nation, target.nation)) return { kind: "blocked" };
    return { kind: "capture", target };
  }
  const op = outpostAt(state, x, y);
  if (op && op.nation !== piece.nation) {
    if (pactActive(state, piece.nation, op.nation)) return { kind: "blocked" };
    return { kind: areAllied(state, piece.nation, op.nation) ? "betray" : "outpost" };
  }
  const bk = barracksAt(state, x, y);
  if (bk && bk.nation !== piece.nation) {
    if (pactActive(state, piece.nation, bk.nation)) return { kind: "blocked" };
    return { kind: areAllied(state, piece.nation, bk.nation) ? "betray" : "barracks" };
  }
  // 踩敵/盟友首都：停戰期不可踩，盟友首都算翻臉
  for (const n of state.nations) {
    if (n.id === piece.nation || !n.alive || !n.capitalAlive || !n.capital) continue;
    if (n.capital.x === x && n.capital.y === y) {
      if (pactActive(state, piece.nation, n.id)) return { kind: "blocked" };
      if (areAllied(state, piece.nation, n.id)) return { kind: "betray" };
      return { kind: "empty" };
    }
  }
  return { kind: "empty" };
}

export function reachableMoves(state: GameState, piece: Piece): MoveOption[] {
  const nation = state.nations[piece.nation] as Nation;
  if (!canPieceMove(state, piece)) return [];
  const options: MoveOption[] = [];
  const toOption = (
    x: number,
    y: number,
    cost: number,
    path: { x: number; y: number }[],
    c: { kind: CellKind; target?: Piece },
    buildBridge: boolean,
  ): MoveOption => ({
    x,
    y,
    cost,
    path,
    captureId: c.target?.id,
    betrayal: c.kind === "betray" || undefined,
    buildBridge: buildBridge || undefined,
    destroysOutpost: c.kind === "outpost" || (c.kind === "betray" && !!outpostAt(state, x, y)) || undefined,
    destroysBarracks: c.kind === "barracks" || (c.kind === "betray" && !!barracksAt(state, x, y)) || undefined,
  });

  if (piece.type === "knight") {
    for (const [dx, dy] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const) {
      const x = piece.x + dx;
      const y = piece.y + dy;
      if (!inBounds(state, x, y)) continue;
      const c = classifyCell(state, piece, x, y);
      if (c.kind === "blocked") continue;
      const buildBridge = terrainAt(state, x, y) === "river" && !hasBridge(state, x, y);
      options.push(toOption(x, y, 2, [{ x, y }], c, buildBridge));
    }
    return options;
  }

  const maxCost = Math.min(MP[piece.type], nation.ap);
  if (piece.type === "rook" || piece.type === "bishop" || piece.type === "queen") {
    const dirs: [number, number][] = [];
    if (piece.type !== "bishop") dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
    if (piece.type !== "rook") dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
    for (const [dx, dy] of dirs) {
      let cost = 0;
      const path: { x: number; y: number }[] = [];
      let x = piece.x;
      let y = piece.y;
      for (;;) {
        x += dx;
        y += dy;
        if (!inBounds(state, x, y)) break;
        const ec = enterCost(state, x, y);
        if (cost + ec.cost > maxCost) break;
        const c = classifyCell(state, piece, x, y);
        if (c.kind === "blocked") break;
        cost += ec.cost;
        path.push({ x, y });
        options.push(toOption(x, y, cost, [...path], c, ec.buildBridge));
        if (c.kind !== "empty" || ec.buildBridge) break;
      }
    }
    return options;
  }

  // 兵、王：八方向 Dijkstra（Dial bucket，cost 上限小）
  const size = state.size;
  const start = piece.y * size + piece.x;
  const dist = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const terminal = new Set<number>();
  const buckets: number[][] = Array.from({ length: maxCost + 1 }, () => []);
  (buckets[0] as number[]).push(start);
  for (let d = 0; d <= maxCost; d++) {
    const bucket = buckets[d] as number[];
    while (bucket.length) {
      const cell = bucket.pop() as number;
      if (dist.get(cell) !== d || terminal.has(cell)) continue;
      const cx = cell % size;
      const cy = Math.floor(cell / size);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const x = cx + dx;
          const y = cy + dy;
          if (!inBounds(state, x, y)) continue;
          const c = classifyCell(state, piece, x, y);
          if (c.kind === "blocked") continue;
          const ec = enterCost(state, x, y);
          const nd = d + ec.cost;
          if (nd > maxCost) continue;
          const cell2 = y * size + x;
          if (nd < (dist.get(cell2) ?? Infinity)) {
            dist.set(cell2, nd);
            prev.set(cell2, cell);
            if (c.kind !== "empty" || ec.buildBridge) terminal.add(cell2);
            else terminal.delete(cell2);
            (buckets[nd] as number[]).push(cell2);
          }
        }
    }
  }
  for (const [cell, cost] of dist) {
    if (cell === start || cost === 0) continue;
    const x = cell % size;
    const y = Math.floor(cell / size);
    const c = classifyCell(state, piece, x, y);
    const path: { x: number; y: number }[] = [];
    let cur: number | undefined = cell;
    while (cur !== undefined && cur !== start) {
      path.unshift({ x: cur % size, y: Math.floor(cur / size) });
      cur = prev.get(cur);
    }
    options.push(toOption(x, y, cost, path, c, enterCost(state, x, y).buildBridge));
  }
  return options;
}

function triggerBetrayal(state: GameState, attackerId: number, victimId: number, events: string[]) {
  const attacker = state.nations[attackerId] as Nation;
  const victim = state.nations[victimId] as Nation;
  breakAlliance(state, attackerId, victimId);
  state.betrayalBoost = state.betrayalBoost.filter((b) => b.nation !== victimId);
  state.betrayalBoost.push({ nation: victimId, untilRound: state.round + 5 });
  attacker.betrayals++;
  const msg = `⚔ ${attacker.name} 翻臉攻擊盟友 ${victim.name}！${victim.name} 接下來 5 回合 AP 雙倍。`;
  log(state, msg, "war", "alliance.betrayed", { a: attackerId, b: victimId, rounds: 5 });
  events.push(msg);
}

/**
 * 執行一步移動（呼叫端先查歸屬/AP；applyAction 會完整驗證）。
 * 吃子、踩首都毀首都、踩軍營/哨站 +2AP、蓋橋施工、王被吃滅國全歸吃者、翻臉雙倍 AP。
 */
export function applyMove(state: GameState, pieceId: number, opt: MoveOption): string[] {
  const events: string[] = [];
  const piece = state.pieces.find((p) => p.id === pieceId);
  if (!piece) return events;
  const nation = state.nations[piece.nation] as Nation;
  nation.ap -= opt.cost;
  if (piece.type === "knight") piece.jumps++;
  else piece.moved = true;
  piece.x = opt.x;
  piece.y = opt.y;

  const target = opt.captureId !== undefined ? state.pieces.find((p) => p.id === opt.captureId) : undefined;
  const opAtDest = outpostAt(state, opt.x, opt.y);
  const bkAtDest = barracksAt(state, opt.x, opt.y);
  const capitalVictim = state.nations.find(
    (n) =>
      n.id !== nation.id && n.alive && n.capitalAlive && n.capital &&
      n.capital.x === opt.x && n.capital.y === opt.y,
  );

  // 翻臉判定（攻擊盟友棋子/哨站/軍營/首都）
  if (opt.betrayal) {
    const victimId = target?.nation ?? opAtDest?.nation ?? bkAtDest?.nation ?? capitalVictim?.id;
    if (victimId !== undefined && areAllied(state, nation.id, victimId)) {
      triggerBetrayal(state, nation.id, victimId, events);
    }
  }

  if (target) {
    const tn = state.nations[target.nation] as Nation;
    state.pieces = state.pieces.filter((p) => p.id !== target.id);
    state.aggression.push({ attacker: nation.id, victim: tn.id, untilRound: state.round + 5 });
    state.lastCombatRound = state.round;
    const msg = `${nation.name} 的${PIECE_NAME[piece.type]}吃掉 ${tn.name} 的${PIECE_NAME[target.type]}。`;
    log(state, msg, "war", "capture", { a: nation.id, b: tn.id, piece: piece.type, captured: target.type });
    events.push(msg);
    if (target.type === "king") eliminate(state, nation.id, tn.id, events);
  }

  const op = outpostAt(state, opt.x, opt.y);
  if (op && op.nation !== nation.id && !areAllied(state, nation.id, op.nation)) {
    const on = state.nations[op.nation] as Nation;
    state.outposts = state.outposts.filter((o) => o.id !== op.id);
    nation.ap = Math.min(AP_CAP, nation.ap + 2);
    state.lastCombatRound = state.round;
    state.aggression.push({ attacker: nation.id, victim: on.id, untilRound: state.round + 5 });
    const msg = `${nation.name} 拆掉 ${on.name} 的哨站，+2 AP。`;
    log(state, msg, "war", "outpost.destroyed", { a: nation.id, b: on.id, ap: 2 });
    events.push(msg);
  }
  const bk = barracksAt(state, opt.x, opt.y);
  if (bk && bk.nation !== nation.id && !areAllied(state, nation.id, bk.nation)) {
    const bn = state.nations[bk.nation] as Nation;
    state.barracks = state.barracks.filter((b) => b.id !== bk.id);
    nation.ap = Math.min(AP_CAP, nation.ap + 2);
    state.lastCombatRound = state.round;
    state.aggression.push({ attacker: nation.id, victim: bn.id, untilRound: state.round + 5 });
    const msg = `${nation.name} 拆掉 ${bn.name} 的軍營，+2 AP。`;
    log(state, msg, "war", "barracks.destroyed", { a: nation.id, b: bn.id, ap: 2 });
    events.push(msg);
  }

  for (const n of state.nations) {
    if (
      n.id !== nation.id && n.alive && n.capitalAlive && n.capital &&
      n.capital.x === opt.x && n.capital.y === opt.y && !areAllied(state, nation.id, n.id)
    ) {
      n.capitalAlive = false;
      state.lastCombatRound = state.round;
      state.aggression.push({ attacker: nation.id, victim: n.id, untilRound: state.round + 5 });
      const msg = `🏚 ${nation.name} 攻陷 ${n.name} 的首都！首都毀掉（可花 ${REBUILD_COST} 錢重建）。`;
      log(state, msg, "war", "capital.destroyed", { a: nation.id, b: n.id, amount: REBUILD_COST });
      events.push(msg);
    }
  }

  if (opt.buildBridge) {
    piece.building = { x: opt.x, y: opt.y, readyTurn: nation.turnCount + 2 };
    const msg = `${nation.name} 的${PIECE_NAME[piece.type]}在河上施工蓋橋，下回合不能動。`;
    log(state, msg, "info", "bridge.building", { a: nation.id, piece: piece.type });
    events.push(msg);
  }
  checkWin(state, false);
  return events;
}

function eliminate(state: GameState, capturerId: number, deadId: number, events: string[]) {
  const capturer = state.nations[capturerId] as Nation;
  const dead = state.nations[deadId] as Nation;
  dead.alive = false;
  const looted = dead.money;
  capturer.money += dead.money;
  dead.money = 0;
  dead.ap = 0;
  for (const p of state.pieces) {
    if (p.nation === deadId) {
      p.nation = capturerId;
      p.moved = true;
      p.jumps = 2;
      p.building = null;
    }
  }
  for (const o of state.outposts) if (o.nation === deadId) o.nation = capturerId;
  for (const b of state.barracks) if (b.nation === deadId) b.nation = capturerId;
  if (dead.capital && dead.capitalAlive) capturer.extraCapitals.push({ ...dead.capital });
  for (const c of dead.extraCapitals) capturer.extraCapitals.push({ ...c });
  dead.extraCapitals = [];
  dead.capitalAlive = false;
  state.alliances = state.alliances.filter(([x, y]) => x !== deadId && y !== deadId);
  for (const k of Object.keys(state.allianceSince)) {
    const [a, b] = k.split("-").map(Number);
    if (a === deadId || b === deadId) delete state.allianceSince[k];
  }
  // 託管邀請：死者提議的贈金歸吃者，死者為對象的退回提議者
  for (const inv of state.invites) {
    if (inv.from === deadId) capturer.money += inv.gift;
    else if (inv.to === deadId) {
      const proposer = state.nations[inv.from];
      if (proposer) proposer.money += inv.gift;
    }
  }
  state.invites = state.invites.filter((i) => i.from !== deadId && i.to !== deadId);
  state.betrayalBoost = state.betrayalBoost.filter((b) => b.nation !== deadId);
  const msg = `👑 ${dead.name} 的王被 ${capturer.name} 吃掉，滅國！其棋子、領土與錢全歸 ${capturer.name}。`;
  log(state, msg, "war", "king.eliminated", { a: capturerId, b: deadId, amount: looted });
  events.push(msg);
}

export function checkWin(state: GameState, territory = true) {
  if (state.phase !== "playing" || state.winner !== null) return;
  const alive = state.nations.filter((n) => n.alive);
  // 只剩兩國且結盟 = 永遠分不出勝負，強制解除（5 回合停戰）
  if (alive.length === 2 && areAllied(state, (alive[0] as Nation).id, (alive[1] as Nation).id)) {
    const a = (alive[0] as Nation).id;
    const b = (alive[1] as Nation).id;
    breakAlliance(state, a, b);
    state.pacts.push({ a, b, untilRound: state.round + 5 });
    log(state, `只剩兩國，${(alive[0] as Nation).name} 與 ${(alive[1] as Nation).name} 的盟約強制解除，5 回合停戰。`, "diplo", "alliance.forced_break", { a, b, rounds: 5, reason: "final_two" });
  }
  if (alive.length === 1) {
    state.winner = (alive[0] as Nation).id;
    state.winReason = "最後存活的國家";
    state.phase = "ended";
    log(state, `🏆 ${(alive[0] as Nation).name} 成為最後存活的國家，獲勝！`, "sys", "win.last", { a: (alive[0] as Nation).id });
    return;
  }
  if (!territory || alive.length === 0) return;
  const claims = computeClaims(state);
  const land = landCells(state);
  for (const n of alive) {
    if (territoryCount(state, n.id, claims) >= land * WIN_TERRITORY_SHARE) {
      state.winner = n.id;
      state.winReason = "領土達陸地 90%";
      state.phase = "ended";
      log(state, `🏆 ${n.name} 領土達陸地 90%，獲勝！`, "sys", "win.territory", { a: n.id, percent: Math.round(WIN_TERRITORY_SHARE * 100) });
      return;
    }
  }
}

// ---------- 招募 / 哨站 / 軍營 / 重建 ----------
/** 招募格：首都（含繼承首都）/軍營周圍 8 格的空陸地。無限招募（受 AP/錢限制）。 */
export function recruitCells(state: GameState, nationId: number): { x: number; y: number }[] {
  const nation = state.nations[nationId] as Nation;
  const centers: { x: number; y: number }[] = [];
  if (nation.capital && nation.capitalAlive) centers.push(nation.capital);
  centers.push(...nation.extraCapitals);
  for (const b of state.barracks) if (b.nation === nationId) centers.push(b);
  const out: { x: number; y: number }[] = [];
  const seen = new Set<number>();
  for (const c of centers) {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const x = c.x + dx;
        const y = c.y + dy;
        if (!inBounds(state, x, y)) continue;
        const cell = y * state.size + x;
        if (seen.has(cell)) continue;
        if (terrainAt(state, x, y) === "river") continue;
        if (pieceAt(state, x, y)) continue;
        const op = outpostAt(state, x, y);
        if (op && op.nation !== nationId) continue;
        const bk = barracksAt(state, x, y);
        if (bk && bk.nation !== nationId) continue;
        seen.add(cell);
        out.push({ x, y });
      }
  }
  return out;
}

export function applyRecruit(
  state: GameState,
  nationId: number,
  type: PieceType,
  x: number,
  y: number,
): { ok: boolean; message: string } {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return { ok: false, message: "國家不存在或已滅國" };
  if (type === "king") return { ok: false, message: "王不能買" };
  if (!PRICE[type] && PRICE[type] !== 0) return { ok: false, message: "棋種不合法" };
  if (nation.ap < RECRUIT_AP) return { ok: false, message: "AP 不夠" };
  if (nation.money < PRICE[type]) return { ok: false, message: "錢不夠" };
  if (!recruitCells(state, nationId).some((c) => c.x === x && c.y === y)) {
    return { ok: false, message: "招募只能放在首都/軍營周圍 8 格的空陸地" };
  }
  nation.ap -= RECRUIT_AP;
  nation.money -= PRICE[type];
  state.pieces.push({
    id: state.nextPieceId++,
    nation: nationId,
    type,
    x,
    y,
    moved: true, // 出生當回合不能動
    jumps: 2,
    building: null,
  });
  log(state, `${nation.name} 招募${PIECE_NAME[type]}。`, "info", "recruit", {
    a: nationId,
    piece: type,
    amount: PRICE[type],
  });
  return { ok: true, message: `招募${PIECE_NAME[type]}，本回合不能動。` };
}

function pawnBuildCheck(
  state: GameState,
  pieceId: number,
  ap: number,
  cost: number,
  what: string,
): { ok: boolean; message: string; piece?: Piece; nation?: Nation } {
  const piece = state.pieces.find((p) => p.id === pieceId);
  if (!piece || piece.type !== "pawn") return { ok: false, message: `只有兵能蓋${what}` };
  const nation = state.nations[piece.nation] as Nation;
  if (!nation.alive) return { ok: false, message: "國家已滅國" };
  if (nation.ap < ap) return { ok: false, message: `蓋${what}要 ${ap} AP` };
  if (nation.money < cost) return { ok: false, message: `蓋${what}要 ${cost} 錢` };
  if (piece.building) return { ok: false, message: "這隻兵正在蓋橋施工" };
  if (terrainAt(state, piece.x, piece.y) === "river") return { ok: false, message: `河裡不能蓋${what}` };
  return { ok: true, message: "", piece, nation };
}

export function buildOutpost(state: GameState, pieceId: number): { ok: boolean; message: string } {
  const chk = pawnBuildCheck(state, pieceId, OUTPOST_AP, OUTPOST_COST, "哨站");
  if (!chk.ok) return chk;
  const piece = chk.piece as Piece;
  const nation = chk.nation as Nation;
  if (outpostAt(state, piece.x, piece.y)) return { ok: false, message: "這格已有哨站" };
  if (barracksAt(state, piece.x, piece.y)) return { ok: false, message: "這格已有軍營" };
  nation.ap -= OUTPOST_AP;
  nation.money -= OUTPOST_COST;
  const claims = computeClaims(state);
  const enc = new Set(claims.enclosed[nation.id] ?? []);
  const anchored: number[] = [];
  const seen = new Set<number>();
  const stack: number[] = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const x = piece.x + dx;
      const y = piece.y + dy;
      if (inBounds(state, x, y) && enc.has(y * state.size + x)) stack.push(y * state.size + x);
    }
  while (stack.length) {
    const c = stack.pop() as number;
    if (seen.has(c) || !enc.has(c)) continue;
    seen.add(c);
    anchored.push(c);
    const cx = c % state.size;
    const cy = Math.floor(c / state.size);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (inBounds(state, cx + dx, cy + dy)) stack.push((cy + dy) * state.size + (cx + dx));
  }
  state.outposts.push({ id: state.nextPieceId++, nation: nation.id, x: piece.x, y: piece.y, anchored });
  const msg = anchored.length
    ? `${nation.name} 蓋哨站，錨住 ${anchored.length} 格圍地為永久領土。`
    : `${nation.name} 蓋哨站。`;
  log(state, msg, "info", "build.outpost", { a: nation.id, amount: OUTPOST_COST, anchored: anchored.length });
  checkWin(state);
  return { ok: true, message: msg };
}

export function buildBarracks(state: GameState, pieceId: number): { ok: boolean; message: string } {
  const chk = pawnBuildCheck(state, pieceId, BARRACKS_AP, BARRACKS_COST, "軍營");
  if (!chk.ok) return chk;
  const piece = chk.piece as Piece;
  const nation = chk.nation as Nation;
  if (barracksAt(state, piece.x, piece.y)) return { ok: false, message: "這格已有軍營" };
  if (outpostAt(state, piece.x, piece.y)) return { ok: false, message: "這格已有哨站" };
  const claims = computeClaims(state);
  if (claims.owner[piece.y * state.size + piece.x] !== nation.id) {
    return { ok: false, message: "軍營只能蓋在自己領土（無爭議）" };
  }
  nation.ap -= BARRACKS_AP;
  nation.money -= BARRACKS_COST;
  state.barracks.push({ id: state.nextPieceId++, nation: nation.id, x: piece.x, y: piece.y });
  const msg = `${nation.name} 蓋軍營，新棋可在其周圍招募。`;
  log(state, msg, "info", "build.barracks", { a: nation.id, amount: BARRACKS_COST });
  return { ok: true, message: msg };
}

/** 首都被毀後，任一己方棋子站在自己領土陸地格上重建（2AP + 100 錢）。 */
export function rebuildCapital(state: GameState, pieceId: number): { ok: boolean; message: string } {
  const piece = state.pieces.find((p) => p.id === pieceId);
  if (!piece) return { ok: false, message: "棋子不存在" };
  const nation = state.nations[piece.nation] as Nation;
  if (nation.capitalAlive) return { ok: false, message: "首都還在" };
  if (nation.ap < REBUILD_AP) return { ok: false, message: `重建要 ${REBUILD_AP} AP` };
  if (nation.money < REBUILD_COST) return { ok: false, message: `重建要 ${REBUILD_COST} 錢` };
  if (terrainAt(state, piece.x, piece.y) === "river") return { ok: false, message: "河裡不能建首都" };
  const claims = computeClaims(state);
  if (claims.owner[piece.y * state.size + piece.x] !== nation.id) {
    return { ok: false, message: "只能在自己領土（無爭議）重建首都" };
  }
  nation.ap -= REBUILD_AP;
  nation.money -= REBUILD_COST;
  nation.capital = { x: piece.x, y: piece.y };
  nation.capitalAlive = true;
  const msg = `${nation.name} 重建首都。`;
  log(state, msg, "info", "rebuild", { a: nation.id, amount: REBUILD_COST });
  return { ok: true, message: msg };
}

// ---------- 回合 ----------
export function startTurn(state: GameState, nationId: number) {
  const nation = state.nations[nationId] as Nation;
  nation.turnCount++;
  expireInvites(state);
  forcedBreakAlliances(state);
  for (const p of state.pieces) {
    if (p.nation !== nationId) continue;
    p.moved = false;
    p.jumps = 0;
    if (p.building && nation.turnCount >= p.building.readyTurn) {
      const cell = p.building.y * state.size + p.building.x;
      if (!state.bridges.includes(cell)) {
        state.bridges.push(cell);
        log(state, `${nation.name} 的橋完工了。`, "info", "bridge.built", { a: nationId });
      }
      p.building = null;
    }
  }
  if (nation.turnCount > 1) {
    const income = incomeFor(state, nationId);
    nation.money += income;
    const boosted = state.betrayalBoost.some((b) => b.nation === nationId && state.round <= b.untilRound);
    const gain = boosted ? AP_PER_TURN * 2 : AP_PER_TURN;
    nation.ap = Math.min(AP_CAP, nation.ap + gain);
    if (nation.isHuman) {
      log(state, `第 ${state.round} 回合：收入 +${income} 錢，AP +${gain}（現有 ${nation.ap}）。`, "sys", "income", { a: nationId, amount: income, ap: gain, apNow: nation.ap, round: state.round });
    }
  }
  state.betrayalBoost = state.betrayalBoost.filter((b) => state.round <= b.untilRound);
  state.pacts = state.pacts.filter((p) => state.round < p.untilRound);
  state.inviteCd = state.inviteCd.filter((c) => c.untilRound > state.round);
  state.aggression = state.aggression.filter((g) => g.untilRound >= state.round);
}

/** 結束目前國家回合，輪轉 order（每輪起始後移一位），回傳下一家 id。 */
export function advanceTurn(state: GameState): number {
  checkWin(state);
  if (state.phase === "ended") return currentNation(state);
  for (let guard = 0; guard < 100; guard++) {
    state.turnPos++;
    if (state.turnPos >= state.order.length) {
      state.turnPos = 0;
      state.round++;
      const first = state.order.shift();
      if (first !== undefined) state.order.push(first);
      log(state, `—— 第 ${state.round} 回合 ——`, "sys", "round.start", { round: state.round });
      forcedBreakAlliances(state);
      expireInvites(state);
    }
    const nid = currentNation(state);
    if ((state.nations[nid] as Nation).alive) {
      startTurn(state, nid);
      return nid;
    }
  }
  return currentNation(state);
}

export function surrender(state: GameState, nationId: number): { ok: boolean; message: string } {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return { ok: false, message: "國家不存在或已滅國" };
  if (state.phase !== "playing") return { ok: false, message: "對局進行中才能投降" };
  nation.alive = false;
  nation.capitalAlive = false;
  nation.ap = 0;
  state.pieces = state.pieces.filter((p) => p.nation !== nationId);
  state.outposts = state.outposts.filter((o) => o.nation !== nationId);
  state.barracks = state.barracks.filter((b) => b.nation !== nationId);
  state.alliances = state.alliances.filter(([x, y]) => x !== nationId && y !== nationId);
  for (const k of Object.keys(state.allianceSince)) {
    const [a, b] = k.split("-").map(Number);
    if (a === nationId || b === nationId) delete state.allianceSince[k];
  }
  for (const inv of state.invites) {
    if (inv.to === nationId) {
      const proposer = state.nations[inv.from];
      if (proposer) proposer.money += inv.gift;
    }
  }
  state.invites = state.invites.filter((i) => i.from !== nationId && i.to !== nationId);
  state.betrayalBoost = state.betrayalBoost.filter((b) => b.nation !== nationId);
  log(state, `${nation.name} 投降，滅亡。`, "sys", "surrender", { a: nationId });
  checkWin(state, false);
  if (state.phase === "playing" && currentNation(state) === nationId) advanceTurn(state);
  return { ok: true, message: `${nation.name} 已投降。` };
}

// ---------- 撤銷輔助（純函數，供 worker/client 做 undo 快照與判定） ----------
/** 深拷貝整個 GameState（undo 快照 / 權威驗證複本共用）。 */
export function cloneState(state: GameState): GameState {
  return typeof structuredClone === "function"
    ? structuredClone(state)
    : (JSON.parse(JSON.stringify(state)) as GameState);
}

/** after 比 before 新看見的格子（探霧判定：呼叫端比對本回合 turnSeenTiles）。 */
export function diffVisible(before: Set<number>, after: Set<number>): Set<number> {
  const out = new Set<number>();
  for (const cell of after) if (!before.has(cell)) out.add(cell);
  return out;
}

/** after 比 before 新看見的格數；>0 表示這步探了霧，呼叫端應視為不可撤銷。 */
export function newlyVisibleCount(before: Set<number>, after: Set<number>): number {
  let n = 0;
  for (const cell of after) if (!before.has(cell)) n++;
  return n;
}

export type IrreversibleReason =
  | "capture"
  | "destroy"
  | "diplomacy"
  | "end_turn"
  | "elimination"
  | "phase";

/**
 * 這步 action 執行後（before → after）還能不能撤銷回快照。
 * 不可逆：吃子、拆哨站/軍營、毀首都、滅國（含投降）、結盟/邀請/解盟/停戰變化、
 * 外交類 action、endTurn、phase 變化。移動/招募/蓋建築/重建本身可逆
 * （探霧不在此判定：呼叫端用 visibleCells + newlyVisibleCount 比對 turnSeenTiles）。
 */
export function isIrreversibleAction(
  before: GameState,
  after: GameState,
  actor: number,
  action: Action,
): { irreversible: boolean; reason?: IrreversibleReason } {
  // action 本身即不可逆（優先於狀態 diff，避免 endTurn 觸發的破盟/到期誤報 diplomacy）
  if (action.kind === "endTurn") return { irreversible: true, reason: "end_turn" };
  if (action.kind === "propose" || action.kind === "respond" || action.kind === "dissolve")
    return { irreversible: true, reason: "diplomacy" };
  if (action.kind === "surrender") return { irreversible: true, reason: "elimination" };

  // 滅國（王被吃等；投降已在上面攔截）
  for (const n of before.nations) {
    if (n.alive && after.nations[n.id] && !after.nations[n.id]?.alive)
      return { irreversible: true, reason: "elimination" };
  }
  // 吃子：非 actor 的棋子消失（滅國轉移不消失，已在上面攔截）
  const afterPieceIds = new Set(after.pieces.map((p) => p.id));
  for (const p of before.pieces) {
    if (p.nation !== actor && !afterPieceIds.has(p.id))
      return { irreversible: true, reason: "capture" };
  }
  // 拆哨站/軍營、毀首都
  const afterOutpostIds = new Set(after.outposts.map((o) => o.id));
  if (before.outposts.some((o) => o.nation !== actor && !afterOutpostIds.has(o.id)))
    return { irreversible: true, reason: "destroy" };
  const afterBarracksIds = new Set(after.barracks.map((b) => b.id));
  if (before.barracks.some((b) => b.nation !== actor && !afterBarracksIds.has(b.id)))
    return { irreversible: true, reason: "destroy" };
  for (const n of before.nations) {
    if (n.capitalAlive && after.nations[n.id] && !after.nations[n.id]?.capitalAlive)
      return { irreversible: true, reason: "destroy" };
  }
  // 結盟/邀請/停戰變化（含翻臉破盟、強制破盟）
  const diploKey = (s: GameState) =>
    JSON.stringify([
      s.alliances.map(([x, y]) => allianceKey(x, y)).sort(),
      s.invites.map((i) => `${i.from}>${i.to}:${i.gift}:${i.expiresRound}`).sort(),
      s.pacts.map((p) => `${allianceKey(p.a, p.b)}:${p.untilRound}`).sort(),
    ]);
  if (diploKey(before) !== diploKey(after))
    return { irreversible: true, reason: "diplomacy" };

  if (before.phase !== after.phase) return { irreversible: true, reason: "phase" };
  return { irreversible: false };
}

export interface ActionPreview {
  ok: boolean;
  /** 執行後新揭露的格數（含空地）；ok=false 時為 0。 */
  newlyVisible: number;
  irreversible: boolean;
  reason?: IrreversibleReason;
  /** 前端閘門：會揭露新格或不可逆 → 送出前必須先確認。 */
  needsConfirm: boolean;
}

/**
 * 揭露前確認（confirm-before-reveal）的純函數判定：在複本上試跑 action，
 * 不動原 state。玩家移動揭露敵子後即使不能撤銷，仍可利用情報改後續行動，
 * 所以揭露必須發生在「最終確認」之後——前端用此判定決定要不要先跳確認框，
 * 取消就不送 intent、零情報揭露。伺服器不可逆屏障維持不變（雙保險）。
 * 多人前端以 filterView 還原的 pseudo-state 呼叫：霧中敵子不在 state 內，
 * 但目的地若在霧中，移動後必揭露該格 → newlyVisible>0，仍會觸發確認。
 */
export function previewAction(state: GameState, nationId: number, action: Action): ActionPreview {
  const beforeVis = visibleCells(state, nationId);
  const copy = cloneState(state);
  const res = applyAction(copy, nationId, action, () => 0.5);
  if (!res.ok)
    return { ok: false, newlyVisible: 0, irreversible: false, needsConfirm: false };
  const newlyVisible = newlyVisibleCount(beforeVis, visibleCells(copy, nationId));
  const irr = isIrreversibleAction(state, copy, nationId, action);
  return {
    ok: true,
    newlyVisible,
    irreversible: irr.irreversible,
    reason: irr.reason,
    needsConfirm: newlyVisible > 0 || irr.irreversible,
  };
}

// ---------- 權威驗證入口 ----------

function applyActionInner(
  state: GameState,
  nationId: number,
  action: Action,
  rng: Rng,
): { ok: boolean; message: string; events: string[] } {
  const nation = state.nations[nationId];
  if (!nation) return { ok: false, message: "國家不存在", events: [] };
  if (!action || typeof action !== "object" || typeof action.kind !== "string") {
    return { ok: false, message: "動作不合法", events: [] };
  }
  const needTurn = () =>
    state.phase === "playing" && nation.alive && currentNation(state) === nationId;

  switch (action.kind) {
    case "capital": {
      const res = pickCapital(state, nationId, action.x, action.y);
      if (!res.ok) return { ...res, events: [] };
      advanceCapitalPicks(state, rng);
      return { ok: true, message: res.message, events: [res.message] };
    }
    case "army": {
      if (state.phase !== "army") return { ok: false, message: "現在不是配軍隊階段", events: [] };
      const army = action.army;
      if (!army || typeof army !== "object") return { ok: false, message: "軍隊編制不合法", events: [] };
      const clean = emptyArmy();
      for (const k of Object.keys(clean) as (keyof ArmyCounts)[]) {
        const v = army[k];
        if (!Number.isInteger(v) || v < 0 || v > 40)
          return { ok: false, message: "軍隊編制不合法", events: [] };
        clean[k] = v;
      }
      const budget = budgetFor(state, nationId);
      if (armyCost(clean) > budget)
        return { ok: false, message: `軍隊費用超過預算 ${budget}`, events: [] };
      state.pendingArmies[nationId] = clean;
      const humans = state.nations.filter((n) => n.isHuman);
      if (humans.length && humans.every((n) => state.pendingArmies[n.id])) {
        startGame(state, {}, rng);
        return { ok: true, message: "軍隊佈置完成，戰爭開始。", events: ["戰爭開始。"] };
      }
      return { ok: true, message: "軍隊編制已送出，等待其他玩家。", events: [] };
    }
    case "move": {
      if (!needTurn()) return { ok: false, message: "還沒輪到你，或對局未進行", events: [] };
      const piece = state.pieces.find((p) => p.id === action.pieceId);
      if (!piece || piece.nation !== nationId)
        return { ok: false, message: "棋子不存在或不屬於你", events: [] };
      const opt = reachableMoves(state, piece).find((m) => m.x === action.x && m.y === action.y);
      if (!opt) return { ok: false, message: "這步不合法（移動力/AP/阻擋/停戰）", events: [] };
      const events = applyMove(state, piece.id, opt);
      return { ok: true, message: events[0] ?? "移動完成", events };
    }
    case "recruit": {
      if (!needTurn()) return { ok: false, message: "還沒輪到你，或對局未進行", events: [] };
      const res = applyRecruit(state, nationId, action.pieceType, action.x, action.y);
      return { ...res, events: res.ok ? [res.message] : [] };
    }
    case "outpost":
    case "barracks":
    case "rebuild": {
      if (!needTurn()) return { ok: false, message: "還沒輪到你，或對局未進行", events: [] };
      const piece = state.pieces.find((p) => p.id === action.pieceId);
      if (!piece || piece.nation !== nationId)
        return { ok: false, message: "棋子不存在或不屬於你", events: [] };
      const res =
        action.kind === "outpost"
          ? buildOutpost(state, piece.id)
          : action.kind === "barracks"
            ? buildBarracks(state, piece.id)
            : rebuildCapital(state, piece.id);
      return { ...res, events: res.ok ? [res.message] : [] };
    }
    case "endTurn": {
      if (!needTurn()) return { ok: false, message: "還沒輪到你，或對局未進行", events: [] };
      advanceTurn(state);
      return { ok: true, message: "回合結束", events: [] };
    }
    case "propose": {
      if (!nation.alive) return { ok: false, message: "已滅國", events: [] };
      const res = proposeAlliance(state, nationId, action.to, action.gift, rng);
      return { ok: res.ok, message: res.message, events: res.ok ? [res.message] : [] };
    }
    case "respond": {
      if (!nation.alive) return { ok: false, message: "已滅國", events: [] };
      if (typeof action.accept !== "boolean")
        return { ok: false, message: "回覆不合法", events: [] };
      const res = respondAlliance(state, nationId, action.from, action.accept);
      return { ...res, events: res.ok ? [res.message] : [] };
    }
    case "dissolve": {
      if (!nation.alive || state.phase !== "playing")
        return { ok: false, message: "對局未進行或已滅國", events: [] };
      const res = dissolveAlliance(state, nationId, action.to);
      return { ...res, events: res.ok ? [res.message] : [] };
    }
    case "surrender": {
      const res = surrender(state, nationId);
      return { ...res, events: res.ok ? [res.message] : [] };
    }
    default:
      return { ok: false, message: "未知動作", events: [] };
  }
}

/**
 * 伺服器權威入口：先在複本上驗證+執行，合法才寫回原 state；
 * 非法動作回 ok:false 且原 state 完全不變。
 */
export function applyAction(
  state: GameState,
  nationId: number,
  action: Action,
  rng: Rng = Math.random,
): { ok: boolean; message: string; events: string[] } {
  const copy = cloneState(state);
  const res = applyActionInner(copy, nationId, action, rng);
  if (!res.ok) return res;
  for (const k of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[k];
  Object.assign(state, copy);
  return res;
}

export function validateAction(
  state: GameState,
  nationId: number,
  action: Action,
): { ok: boolean; message: string } {
  const copy = cloneState(state);
  const res = applyActionInner(copy, nationId, action, () => 0.5);
  return { ok: res.ok, message: res.message };
}
