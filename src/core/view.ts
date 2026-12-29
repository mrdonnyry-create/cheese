// 逐玩家視角過濾：霧只看敵王。viewer=null 為上帝視角（觀戰/終局）。
import {
  areAllied,
  computeClaims,
  currentNation,
  territoryCount,
  visibleCells,
  type Barracks,
  type GameState,
  type LogEntry,
  type Outpost,
  type Personality,
  type Piece,
  type Terrain,
} from "./engine";

export interface ViewNation {
  id: number;
  name: string;
  colorIdx: number;
  isHuman: boolean;
  alive: boolean;
  territoryCount: number;
  capital: { x: number; y: number } | null; // 敵首都僅視野內送
  capitalAlive: boolean;
  extraCapitals: { x: number; y: number }[];
  money?: number; // 只有自己（上帝視角全送）
  ap?: number;
  personality?: Personality; // 只有自己（上帝視角全送）
  betrayals: number;
}

export interface PlayerView {
  size: number;
  terrain: Terrain[];
  oil: number[];
  phase: GameState["phase"];
  round: number;
  difficulty: GameState["difficulty"];
  order: number[];
  turnPos: number;
  currentNation: number | null;
  pickOrder: number[];
  pickPos: number;
  myNation: number | null;
  nations: ViewNation[];
  pieces: Piece[];
  outposts: Outpost[];
  barracks: Barracks[];
  bridges: number[];
  claimsOwner: number[]; // -1 = 無/未知/爭議
  claimsDisputed: boolean[];
  alliances: [number, number][];
  allianceSince: Record<string, number>;
  pacts: { a: number; b: number; untilRound: number }[];
  betrayalBoost: { nation: number; untilRound: number }[];
  invites: { from: number; to: number; gift: number; expiresRound: number }[];
  armiesSubmitted: number[];
  log: LogEntry[];
  winner: number | null;
  winReason: string;
  lastCombatRound: number;
  deadline?: number; // worker 加
}

export function filterView(state: GameState, viewerNationId: number | null): PlayerView {
  const claims = computeClaims(state);
  const god = viewerNationId === null || state.phase === "ended";
  const viewer = viewerNationId;
  const vis = !god && viewer !== null ? visibleCells(state, viewer, claims) : null;
  const cellVisible = (x: number, y: number) =>
    god || (vis !== null && vis.has(y * state.size + x));
  const friendly = (nationId: number) =>
    god || nationId === viewer || (viewer !== null && areAllied(state, viewer, nationId));

  const pieces = state.pieces.filter((p) => {
    if (friendly(p.nation)) return true;
    if (p.type === "king") return true; // 敵王永遠可見
    return cellVisible(p.x, p.y);
  });
  const outposts = state.outposts.filter((o) => friendly(o.nation) || cellVisible(o.x, o.y));
  const barracks = state.barracks.filter((b) => friendly(b.nation) || cellVisible(b.x, b.y));

  const claimsOwner = claims.owner.map((owner, cell) => {
    if (owner < 0) return -1;
    if (friendly(owner)) return owner;
    return vis !== null && vis.has(cell) ? owner : -1;
  });
  const claimsDisputed = claims.disputed.map(
    (d, cell) => d && (god || (vis !== null && vis.has(cell))),
  );

  const nations: ViewNation[] = state.nations.map((n) => {
    const isSelf = god || n.id === viewer;
    const capitalVisible =
      n.capital !== null && (friendly(n.id) || cellVisible(n.capital.x, n.capital.y));
    return {
      id: n.id,
      name: n.name,
      colorIdx: n.colorIdx,
      isHuman: n.isHuman,
      alive: n.alive,
      territoryCount: territoryCount(state, n.id, claims),
      capital: capitalVisible ? n.capital : null,
      capitalAlive: capitalVisible ? n.capitalAlive : false,
      extraCapitals: n.extraCapitals.filter((c) => friendly(n.id) || cellVisible(c.x, c.y)),
      money: isSelf ? n.money : undefined,
      ap: isSelf ? n.ap : undefined,
      personality: isSelf ? n.personality : undefined,
      betrayals: n.betrayals,
    };
  });

  return {
    size: state.size,
    terrain: [...state.terrain],
    oil: [...state.oil],
    phase: state.phase,
    round: state.round,
    difficulty: state.difficulty,
    order: [...state.order],
    turnPos: state.turnPos,
    currentNation: state.order.length ? currentNation(state) : null,
    pickOrder: [...state.pickOrder],
    pickPos: state.pickPos,
    myNation: viewer,
    nations,
    pieces: pieces.map((p) => ({ ...p, building: p.building ? { ...p.building } : null })),
    outposts: outposts.map((o) => ({ ...o, anchored: [...o.anchored] })),
    barracks: barracks.map((b) => ({ ...b })),
    bridges: [...state.bridges],
    claimsOwner,
    claimsDisputed,
    alliances: state.alliances.map(([a, b]) => [a, b] as [number, number]),
    allianceSince: { ...state.allianceSince },
    pacts: state.pacts.map((p) => ({ ...p })),
    betrayalBoost: state.betrayalBoost.map((b) => ({ ...b })),
    invites:
      viewer === null
        ? state.invites.map((i) => ({ ...i }))
        : state.invites
            .filter((i) => i.from === viewer || i.to === viewer)
            .map((i) => ({ ...i })),
    armiesSubmitted: Object.keys(state.pendingArmies).map(Number),
    // log 原樣下傳（含 code/params 供前端在地化；舊條目無 code 時前端 fallback text）
    log: state.log
      .slice(-50)
      .map((l) => ({ ...l, ...(l.params ? { params: { ...l.params } } : {}) })),
    winner: state.winner,
    winReason: state.winReason,
    lastCombatRound: state.lastCombatRound,
  };
}
