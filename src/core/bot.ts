// Bot 決策：性格決定想幹嘛，難度決定做得多好。
// 不作弊：只用 visibleCells + 敵王位置（公開）+ 公開地形；霧中棋子當空地評估。
// 結盟僵局修復：盟友上限 2、不與領先者結盟、全員盟友/盟約過久/鄰近弱盟友解盟、
// 25 回合無交戰由引擎強制破盟（forcedBreakAlliances）。
import {
  MAX_ALLIES,
  PRICE,
  allianceChance,
  alliesOf,
  applyMove,
  applyRecruit,
  areAllied,
  barracksAt,
  buildBarracks,
  buildOutpost,
  computeClaims,
  dissolveAlliance,
  hasBridge,
  inBounds,
  leaderOf,
  outpostAt,
  pactActive,
  pieceVisibleTo,
  proposeAlliance,
  reachableMoves,
  rebuildCapital,
  recruitCells,
  terrainAt,
  visibleCells,
  type GameState,
  type MoveOption,
  type Nation,
  type Piece,
  type PieceType,
  type Rng,
} from "./engine";

export interface BotCtx {
  actions: number;
  diplomacyDone: boolean;
  recruited: number;
  field: Float64Array | null; // 朝敵王距離場（本回合快取）
}
export const newBotCtx = (): BotCtx => ({
  actions: 0,
  diplomacyDone: false,
  recruited: 0,
  field: null,
});

// 前端逐格動畫呼叫 botStep 不帶 ctx 時，依回合自動重置
const ctxStore = new WeakMap<GameState, Map<string, BotCtx>>();
function defaultCtx(state: GameState, nationId: number): BotCtx {
  let m = ctxStore.get(state);
  if (!m) {
    m = new Map();
    ctxStore.set(state, m);
  }
  const nation = state.nations[nationId] as Nation;
  const key = `${nationId}:${nation.turnCount}:${state.round}`;
  let ctx = m.get(key);
  if (!ctx) {
    ctx = newBotCtx();
    m.clear();
    m.set(key, ctx);
  }
  return ctx;
}

const VALUE: Record<PieceType, number> = {
  king: 100000,
  queen: 160,
  rook: 100,
  bishop: 70,
  knight: 60,
  pawn: 20,
};

/** 多源 Dijkstra 距離場：來源 = 非盟友敵王（公開位置），弱國王權重較高。 */
function enemyKingField(
  state: GameState,
  nationId: number,
  strengths: number[],
): Float64Array {
  const size = state.size;
  const N = size * size;
  const dist = new Float64Array(N).fill(Infinity);
  const kings = state.pieces.filter(
    (p) =>
      p.type === "king" &&
      p.nation !== nationId &&
      state.nations[p.nation]?.alive &&
      !areAllied(state, nationId, p.nation) &&
      !pactActive(state, nationId, p.nation),
  );
  if (!kings.length) return dist;
  const weakest = Math.min(...kings.map((k) => strengths[k.nation] as number));
  const heap: number[] = [];
  const push = (c: number) => {
    heap.push(c);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((dist[heap[p] as number] as number) <= (dist[heap[i] as number] as number)) break;
      const t = heap[p] as number;
      heap[p] = heap[i] as number;
      heap[i] = t;
      i = p;
    }
  };
  const pop = (): number => {
    const top = heap[0] as number;
    const last = heap.pop() as number;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && (dist[heap[l] as number] as number) < (dist[heap[m] as number] as number)) m = l;
        if (r < heap.length && (dist[heap[r] as number] as number) < (dist[heap[m] as number] as number)) m = r;
        if (m === i) break;
        const t = heap[m] as number;
        heap[m] = heap[i] as number;
        heap[i] = t;
        i = m;
      }
    }
    return top;
  };
  for (const k of kings) {
    const offset = Math.min(24, Math.max(0, ((strengths[k.nation] as number) - weakest) / 30));
    const c = k.y * size + k.x;
    if (offset < (dist[c] as number)) {
      dist[c] = offset;
      push(c);
    }
  }
  const done = new Uint8Array(N);
  while (heap.length) {
    const c = pop();
    if (done[c]) continue;
    done[c] = 1;
    const cx = c % size;
    const cy = Math.floor(c / size);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (!inBounds(state, x, y)) continue;
        const t = terrainAt(state, x, y);
        const w =
          t === "river" ? (hasBridge(state, x, y) ? 1 : 5) : t === "mountain" ? 3 : t === "desert" ? 2 : 1;
        const m = y * size + x;
        const nd = (dist[c] as number) + w;
        if (nd < (dist[m] as number)) {
          dist[m] = nd;
          push(m);
        }
      }
  }
  return dist;
}

interface Candidate {
  score: number;
  run: () => void;
}

/** 做一步（外交/招募/建設/移動）。回傳是否做了動作；false = 本回合結束。 */
export function botStep(
  state: GameState,
  nationId: number,
  rng: Rng,
  ctxArg?: BotCtx,
): boolean {
  const nation = state.nations[nationId] as Nation;
  if (!nation?.alive || state.phase !== "playing") return false;
  const ctx = ctxArg ?? defaultCtx(state, nationId);
  if (ctx.actions >= 26) return false;
  const diff = state.difficulty;
  const claims = computeClaims(state);
  const size = state.size;

  // 一次掃描算各國領土/收入/強度
  const territory = new Array<number>(state.nations.length).fill(0);
  const income = new Array<number>(state.nations.length).fill(0);
  for (let cell = 0; cell < claims.owner.length; cell++) {
    const owner = claims.owner[cell] as number;
    if (owner < 0) continue;
    const t = state.terrain[cell];
    if (t !== "river") territory[owner] = (territory[owner] as number) + 1;
    if (t === "plain" || t === "mountain") income[owner] = (income[owner] as number) + 1;
  }
  const strengths = state.nations.map((n) => {
    let s = (territory[n.id] as number) * 1.2 + Math.min(n.money, 800) * 0.4;
    return s;
  });
  for (const p of state.pieces) {
    strengths[p.nation] =
      (strengths[p.nation] as number) + (p.type === "king" ? 200 : PRICE[p.type]);
  }
  const myStrength = strengths[nationId] as number;
  const leader = leaderOf(state, claims);
  const leaderIsThreat =
    leader !== null && leader !== nationId && (strengths[leader] as number) > myStrength * 1.6;
  const aliveOthers = state.nations.filter((n) => n.alive && n.id !== nationId);
  const allies = alliesOf(state, nationId);

  // ---------- 外交（每回合一次）：先評估解盟，再考慮結盟 ----------
  if (!ctx.diplomacyDone) {
    ctx.diplomacyDone = true;
    // 解盟評估
    if (allies.length && nation.money >= 20) {
      const allAllied = aliveOthers.length > 0 && aliveOthers.every((n) => allies.includes(n.id));
      const myKing = state.pieces.find((p) => p.nation === nationId && p.type === "king");
      let dissolveTarget: number | null = null;
      let dissolveScore = -Infinity;
      for (const allyId of allies) {
        const age = state.round - (state.allianceSince[`${Math.min(nationId, allyId)}-${Math.max(nationId, allyId)}`] ?? state.round);
        const allyStrength = strengths[allyId] as number;
        const allyKing = state.pieces.find((p) => p.nation === allyId && p.type === "king");
        const kingDist =
          myKing && allyKing
            ? Math.max(Math.abs(myKing.x - allyKing.x), Math.abs(myKing.y - allyKing.y))
            : 99;
        const neighbor = kingDist <= Math.max(10, size * 0.32);
        const maxAge = nation.personality === "diplomat" ? 30 : 20;
        let want = false;
        let score = 0;
        if (allAllied) {
          want = true;
          score = 100 - allyStrength / 20; // 先打最弱的
        } else if (aliveOthers.length <= 2 && age >= 6) {
          want = true;
          score = 80;
        } else if (age >= maxAge && (allyId === leader || allyStrength < myStrength * 0.7)) {
          want = true;
          score = 60 + age;
        } else if (
          neighbor &&
          allyStrength < myStrength * 0.45 &&
          state.round >= 25 &&
          nation.personality !== "diplomat" &&
          rng() < 0.6
        ) {
          want = true;
          score = 50;
        }
        if (want && score > dissolveScore) {
          dissolveScore = score;
          dissolveTarget = allyId;
        }
      }
      if (dissolveTarget !== null) {
        const res = dissolveAlliance(state, nationId, dissolveTarget);
        if (res.ok) {
          ctx.actions++;
          return true;
        }
      }
    }
    // 結盟提議：盟友上限 2、不與領先者結盟
    if (allies.length < MAX_ALLIES && allies.length < aliveOthers.length - 1) {
      const allyChance =
        nation.personality === "diplomat" ? 0.75 :
        nation.personality === "opportunist" ? 0.55 :
        leaderIsThreat ? 0.65 : 0.22;
      if (rng() < allyChance) {
        const targets = aliveOthers.filter(
          (n) =>
            !allies.includes(n.id) &&
            n.id !== leader &&
            alliesOf(state, n.id).length < MAX_ALLIES &&
            !pactActive(state, nationId, n.id) &&
            !state.inviteCd.some((c) => c.a === nationId && c.b === n.id && c.untilRound > state.round) &&
            !state.invites.some((i) => i.from === nationId && i.to === n.id),
        );
        let best: { id: number; pct: number; gift: number } | null = null;
        for (const t of targets) {
          const gift = nation.personality === "diplomat" && nation.money >= 250 ? 50 : 0;
          const { pct } = allianceChance(state, nationId, t.id, gift, claims);
          const score = pct + (leaderIsThreat ? 20 : 0);
          if (!best || score > best.pct) best = { id: t.id, pct: score, gift };
        }
        const threshold = nation.personality === "diplomat" ? 32 : 38;
        if (best && best.pct >= threshold) {
          const res = proposeAlliance(state, nationId, best.id, best.gift, rng);
          if (res.ok) {
            ctx.actions++;
            return true;
          }
        }
      }
    }
  }

  // ---------- 移動/建設/招募候選 ----------
  const vis = visibleCells(state, nationId, claims);
  const myClaims = new Uint8Array(size * size);
  for (let cell = 0; cell < claims.claims.length; cell++) {
    if ((claims.claims[cell] as number[]).includes(nationId)) myClaims[cell] = 1;
  }
  if (!ctx.field) ctx.field = enemyKingField(state, nationId, strengths);
  const field = ctx.field;
  const fieldAt = (x: number, y: number) => field[y * size + x] as number;

  const myPieces = state.pieces.filter((p) => p.nation === nationId);
  const visibleEnemies = state.pieces.filter(
    (p) => p.nation !== nationId && pieceVisibleTo(state, nationId, p, vis),
  );
  const oilSet = new Set(state.oil);
  const oilFree = state.oil
    .filter((c) => !state.pieces.some((p) => p.y * size + p.x === c))
    .map((c) => ({ x: c % size, y: Math.floor(c / size) }));
  const lateGame = state.round >= 35 || aliveOthers.length <= 3;
  const huntWeight = aliveOthers.length <= 1 ? 10 : state.round >= 60 ? 7.5 : lateGame ? 5.6 : 4.2;
  const expansionScale = state.round < 12 ? 1 : state.round < 30 ? 0.55 : state.round < 90 ? 0.3 : 0;

  const radiusGain = (x: number, y: number): number => {
    let gain = 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const cx = x + dx;
        const cy = y + dy;
        if (!inBounds(state, cx, cy)) continue;
        if (myClaims[cy * size + cx]) continue;
        const t = terrainAt(state, cx, cy);
        gain += t === "plain" || t === "mountain" ? 1 : 0.25;
      }
    return gain;
  };
  const distTo = (x: number, y: number, pts: { x: number; y: number }[]) =>
    pts.length ? Math.min(...pts.map((p) => Math.max(Math.abs(p.x - x), Math.abs(p.y - y)))) : 99;

  const candidates: Candidate[] = [];
  // 招募格被自己棋子堵住時，移動讓位（錢多卻招不到兵是囤錢主因）
  const recruitRing = new Set<number>();
  if (nation.money >= 250) {
    const centers: { x: number; y: number }[] = [];
    if (nation.capital && nation.capitalAlive) centers.push(nation.capital);
    centers.push(...nation.extraCapitals);
    for (const b of state.barracks) if (b.nation === nationId) centers.push(b);
    for (const c of centers)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if ((dx || dy) && inBounds(state, c.x + dx, c.y + dy))
            recruitRing.add((c.y + dy) * size + (c.x + dx));
  }

  for (const piece of myPieces) {
    const moves = reachableMoves(state, piece);
    for (const mv of moves) {
      let score = -mv.cost * 0.6;
      const destVisible = vis.has(mv.y * size + mv.x);
      const target =
        mv.captureId !== undefined
          ? state.pieces.find((p) => p.id === mv.captureId)
          : undefined;
      if (target) {
        if (!pieceVisibleTo(state, nationId, target, vis)) {
          score += 0.5; // 霧中棋子：當空地
        } else if (mv.betrayal) {
          const wantsBetray =
            target.type === "king"
              ? nation.personality !== "diplomat" || diff === "hard"
              : nation.personality === "opportunist" && VALUE[target.type] >= 100 && rng() < 0.5;
          if (!wantsBetray) continue;
          score += VALUE[target.type] * 0.9 - 40;
        } else {
          score += VALUE[target.type] * 0.55;
          score += (income[target.nation] as number) * 0.25; // 富裕鄰居優先
          if (leaderIsThreat && target.nation === leader) score += 30;
          if (nation.personality === "hunter") score += VALUE[target.type] * 0.35;
          // 破牆：吃掉敵王身邊的護衛是滅國前置，大幅加分
          const targetKing = state.pieces.find(
            (p) => p.nation === target.nation && p.type === "king",
          );
          const kingDist = targetKing
            ? Math.max(Math.abs(targetKing.x - mv.x), Math.abs(targetKing.y - mv.y))
            : 99;
          if (kingDist <= 2) score += state.round >= 60 ? 62 : 42;
          else if (kingDist === 3) score += 18;
          if (diff !== "easy" && target.type !== "king" && kingDist > 2) {
            // 反吃風險：只看最強守衛的價值（兵牆不該嚇退后）
            const defenders = visibleEnemies.filter(
              (e) =>
                e.nation === target.nation &&
                e.id !== target.id &&
                Math.max(Math.abs(e.x - mv.x), Math.abs(e.y - mv.y)) <= 3,
            );
            if (defenders.length) {
              const strongest = Math.max(...defenders.map((e) => VALUE[e.type]));
              score -= Math.min(VALUE[piece.type] * 0.22, strongest * 0.16);
            }
          }
        }
      }
      if (mv.destroysOutpost && destVisible && !mv.betrayal) score += 26;
      if (mv.destroysBarracks && destVisible && !mv.betrayal) score += 38;
      // 踩敵首都（僅視野內已知才加分）
      if (destVisible) {
        const capVictim = state.nations.find(
          (n) =>
            n.id !== nationId && n.alive && n.capitalAlive && n.capital &&
            n.capital.x === mv.x && n.capital.y === mv.y && !areAllied(state, nationId, n.id),
        );
        if (capVictim) score += 45;
      }
      const fieldGain = fieldAt(piece.x, piece.y) - fieldAt(mv.x, mv.y);
      if (mv.buildBridge) {
        score += (nation.personality === "expander" ? 14 : 8) + Math.max(0, fieldGain) * 3;
      }
      if (oilSet.has(mv.y * size + mv.x)) {
        score += nation.personality === "raider" ? 42 : 26;
      }
      if (piece.type === "pawn") {
        const gain = radiusGain(mv.x, mv.y);
        const w =
          nation.personality === "expander" ? 13 : nation.personality === "turtle" ? 7 : 10;
        score += gain * w * expansionScale;
        const frontier = distTo(mv.x, mv.y, oilFree);
        if (frontier < 12) score += (12 - frontier) * 0.5;
        if (lateGame) score += Math.max(0, fieldGain) * (state.round >= 90 ? 4.5 : 1.6); // 終局兵也壓向敵王
        if (nation.personality === "turtle" && nation.capital && !lateGame) {
          const d = Math.max(Math.abs(mv.x - nation.capital.x), Math.abs(mv.y - nation.capital.y));
          if (d > 9) score -= (d - 9) * 3;
        }
      } else if (piece.type === "king") {
        const danger = distTo(
          mv.x,
          mv.y,
          visibleEnemies.filter((e) => !areAllied(state, nationId, e.nation)),
        );
        score += Math.min(danger, 8) * 2.2;
        if (claims.owner[mv.y * size + mv.x] === nationId) score += 6;
        if (target && target.type !== "king") score -= 25;
        // 王不要遠離己方大軍
        const guardDist = distTo(mv.x, mv.y, myPieces.filter((p) => p.id !== piece.id));
        if (guardDist > 4) score -= (guardDist - 4) * 2;
      } else {
        // 戰鬥棋：沿距離場朝敵王推進（跨河靠橋/施工）
        score += fieldGain * huntWeight * (nation.personality === "hunter" ? 1.4 : 1);
        const nearEnemy = distTo(
          mv.x,
          mv.y,
          visibleEnemies.filter((e) => !areAllied(state, nationId, e.nation)),
        );
        if (nearEnemy <= 3) score += (4 - nearEnemy) * 2;
        // 落點貼近敵王 = 下回合威脅滅國
        const enemyKingsNear = state.pieces.filter(
          (p) => p.type === "king" && p.nation !== nationId && !areAllied(state, nationId, p.nation),
        );
        const kd = distTo(mv.x, mv.y, enemyKingsNear);
        if (kd <= 1) score += 55;
        else if (kd === 2) score += 26;
        else if (kd === 3) score += 10;
        // 落點威脅：被便宜棋子盯上又無支援 = 送子；有支援才敢深入破牆
        const support = myPieces.some(
          (p) => p.id !== piece.id && Math.max(Math.abs(p.x - mv.x), Math.abs(p.y - mv.y)) <= 2,
        );
        if (kd <= 2 && support) score += 22;
        if (!target || target.type !== "king") {
          const threatened = visibleEnemies.some((e) => {
            if (areAllied(state, nationId, e.nation)) return false;
            if (VALUE[e.type] >= VALUE[piece.type]) return false;
            const range = e.type === "pawn" || e.type === "king" || e.type === "knight" ? 3 : 6;
            return Math.max(Math.abs(e.x - mv.x), Math.abs(e.y - mv.y)) <= range;
          });
          if (threatened) score -= VALUE[piece.type] * (support ? 0.14 : 0.34);
        }
        if (nation.personality === "raider" && piece.type === "knight") {
          const owners = claims.claims[mv.y * size + mv.x] as number[];
          if (owners.some((o) => o !== nationId && !areAllied(state, nationId, o))) score += 18;
        }
        if (nation.personality === "turtle" && nation.capital && !lateGame) {
          const d = Math.max(Math.abs(mv.x - nation.capital.x), Math.abs(mv.y - nation.capital.y));
          if (d > 10) score -= (d - 10) * 2.5;
        }
      }
      if (piece.type !== "pawn" && piece.type !== "king" && state.round >= 15) {
        score += 48 + (target ? 18 : 0);
      }
      if (
        recruitRing.has(piece.y * size + piece.x) &&
        !recruitRing.has(mv.y * size + mv.x)
      ) {
        score += 16;
      }
      if (score <= 1) continue;
      const capturedPiece: Piece = piece;
      const capturedMove: MoveOption = mv;
      candidates.push({
        score,
        run: () => {
          applyMove(state, capturedPiece.id, capturedMove);
          ctx.actions++;
        },
      });
    }

    // 蓋哨站
    if (
      piece.type === "pawn" &&
      !piece.building &&
      terrainAt(state, piece.x, piece.y) !== "river" &&
      nation.money >= 90 &&
      nation.ap >= 2 &&
      !outpostAt(state, piece.x, piece.y) &&
      !barracksAt(state, piece.x, piece.y) &&
      !state.outposts.some(
        (o) => o.nation === nationId && Math.max(Math.abs(o.x - piece.x), Math.abs(o.y - piece.y)) < 4,
      )
    ) {
      const enc = new Set(claims.enclosed[nationId] ?? []);
      let nearEnc = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = piece.x + dx;
          const y = piece.y + dy;
          if (inBounds(state, x, y) && enc.has(y * size + x)) nearEnc++;
        }
      const farFromCap =
        !nation.capital ||
        Math.max(Math.abs(piece.x - nation.capital.x), Math.abs(piece.y - nation.capital.y)) >= 6;
      if (nearEnc >= 3 || (nation.money >= 260 && farFromCap)) {
        const pid = piece.id;
        candidates.push({
          score: 50 + nearEnc * 6 + Math.min(36, nation.money / 12),
          run: () => {
            buildOutpost(state, pid);
            ctx.actions++;
          },
        });
      }
    }

    // 蓋軍營：前線兵在自己領土、離首都/既有軍營夠遠、朝敵方向
    if (
      piece.type === "pawn" &&
      !piece.building &&
      terrainAt(state, piece.x, piece.y) !== "river" &&
      nation.money >= 150 &&
      nation.ap >= 2 &&
      claims.owner[piece.y * size + piece.x] === nationId &&
      !barracksAt(state, piece.x, piece.y) &&
      !outpostAt(state, piece.x, piece.y)
    ) {
      const myBarracks = state.barracks.filter((b) => b.nation === nationId);
      const capDist = nation.capital
        ? Math.max(Math.abs(piece.x - nation.capital.x), Math.abs(piece.y - nation.capital.y))
        : 99;
      const bkDist = myBarracks.length
        ? Math.min(...myBarracks.map((b) => Math.max(Math.abs(b.x - piece.x), Math.abs(b.y - piece.y))))
        : 99;
      const maxBarracks = 4 + Math.floor(state.round / 14);
      if (capDist >= 7 && bkDist >= 7 && myBarracks.length < maxBarracks) {
        const pid = piece.id;
        const frontBonus = Math.max(0, 14 - fieldAt(piece.x, piece.y)) * 1.2;
        candidates.push({
          score: 66 + frontBonus + Math.min(40, nation.money / 14),
          run: () => {
            buildBarracks(state, pid);
            ctx.actions++;
          },
        });
      }
    }

    // 重建首都
    if (
      !nation.capitalAlive &&
      nation.money >= 140 &&
      nation.ap >= 2 &&
      terrainAt(state, piece.x, piece.y) !== "river" &&
      claims.owner[piece.y * size + piece.x] === nationId
    ) {
      const pid = piece.id;
      candidates.push({
        score: 85,
        run: () => {
          rebuildCapital(state, pid);
          ctx.actions++;
        },
      });
    }
  }

  // ---------- 招募（首都/軍營周圍，無限次，受 AP/錢限制） ----------
  const pieceCap = size >= 50 ? 42 : size >= 40 ? 36 : 30;
  if (
    nation.ap >= 1 &&
    ctx.recruited < 3 &&
    nation.money >= PRICE.pawn &&
    myPieces.length < pieceCap
  ) {
    const pawnCount = myPieces.filter((p) => p.type === "pawn").length;
    const want: PieceType[] =
      nation.personality === "expander" ? ["pawn", "pawn", "knight", "rook"] :
      nation.personality === "turtle" ? ["rook", "bishop", "pawn", "queen"] :
      nation.personality === "raider" ? ["knight", "pawn", "knight", "bishop"] :
      nation.personality === "hunter" ? ["queen", "rook", "knight", "pawn"] :
      nation.personality === "diplomat" ? ["pawn", "bishop", "knight", "rook"] :
      ["queen", "knight", "pawn", "rook"];
    let chosen: PieceType | null = null;
    if (nation.money >= 320) chosen = "queen";
    else if (nation.money >= 300 && nation.personality !== "expander") chosen = "rook";
    for (const t of want) {
      if (chosen) break;
      const reserve = nation.personality === "hunter" && t !== "queen" ? 60 : 0;
      if (nation.money >= PRICE[t] + reserve) {
        chosen = t;
        break;
      }
    }
    if (chosen && pawnCount < 3 && nation.money >= PRICE.pawn) chosen = "pawn";
    if (chosen === "pawn" && pawnCount >= 16) chosen = nation.money >= PRICE.knight ? "knight" : null;
    if (myPieces.length >= 24 && chosen !== "queen" && nation.money < 500) chosen = null;
    const queenCount = myPieces.filter((p) => p.type === "queen").length;
    if (queenCount >= 7 || myPieces.length >= 26) chosen = null; // 省 AP 給移動，別囤后
    if (chosen) {
      const cells = recruitCells(state, nationId);
      if (cells.length) {
        // 生在最靠近敵王的招募格（前線軍營優先發揮）
        const cell = [...cells].sort(
          (a, b) => fieldAt(a.x, a.y) - fieldAt(b.x, b.y),
        )[0] as { x: number; y: number };
        const type = chosen;
        const urgency = pawnCount < 6 ? 48 : type === "pawn" ? (state.round < 30 ? 32 : 18) : 44;
        candidates.push({
          score: urgency + Math.min(42, nation.money / 14),
          run: () => {
            const res = applyRecruit(state, nationId, type, cell.x, cell.y);
            ctx.actions++;
            if (res.ok) ctx.recruited++;
          },
        });
      }
    }
  }

  if (!candidates.length) return false;
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] as Candidate;

  if (diff === "easy") {
    if (nation.ap <= 4 && rng() < 0.45) return false;
    if (rng() < 0.35 && candidates.length > 2) {
      (candidates[Math.floor(rng() * Math.min(5, candidates.length))] as Candidate).run();
      return true;
    }
  }
  if (diff === "hard" && best.score < 34 && nation.ap >= 10 && nation.ap < 18 && ctx.actions > 0) {
    if (rng() < 0.6) return false; // 攢 AP 等爆發
  }
  if (best.score < 6 && ctx.actions > 0) return false;
  best.run();
  return true;
}

/** 跑完整個 bot 回合（不含 advanceTurn，呼叫端負責推進）。回傳事件文字。 */
export function botFullTurn(state: GameState, nationId: number, rng: Rng): string[] {
  const ctx = newBotCtx();
  const events: string[] = [];
  for (let i = 0; i < 60; i++) {
    const before = state.log.length;
    const did = botStep(state, nationId, rng, ctx);
    if (state.log.length > before) {
      events.push(...state.log.slice(before).map((l) => l.text));
    }
    if (!did || state.phase !== "playing") break;
  }
  return events;
}
