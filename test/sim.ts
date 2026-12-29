// 核心引擎驗證：bun run test/sim.ts
// 地圖比例/連通/油量（30 種子 × 3 尺寸）、偽造 action 全拒、filterView 不洩漏、
// 託管邀請、軍營招募、結盟上限/強制破盟、bot-vs-bot 全局分勝負。
import {
  advanceCapitalPicks,
  advanceTurn,
  applyAction,
  areAllied,
  buildBarracks,
  cloneState,
  createGame,
  currentNation,
  diffVisible,
  isIrreversibleAction,
  LOG_CODES,
  mulberry32,
  newlyVisibleCount,
  previewAction,
  reachableMoves,
  recruitCells,
  startGame,
  startTurn,
  validateAction,
  visibleCells,
  type Action,
  type GameState,
} from "../src/core/engine";
import { generateMap, oilCountFor, TERRAIN_TARGET } from "../src/core/mapgen";
import { botFullTurn } from "../src/core/bot";
import { filterView } from "../src/core/view";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`✗ ${msg}`);
  }
}
function section(name: string) {
  console.log(`\n== ${name} ==`);
}

// ---------- 1. mapgen：30 種子 × 3 尺寸 ----------
section("mapgen 30 seeds x 3 sizes");
for (const size of [30, 40, 50] as const) {
  let worstDev = 0;
  let oilBad = 0;
  let desertOilMin = Infinity;
  let riverCompMin = 1;
  let nonMountainBad = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const { terrain, oil } = generateMap(size, seed * 7919 + size);
    const N = size * size;
    const cnt = { plain: 0, desert: 0, mountain: 0, river: 0 };
    for (const t of terrain) cnt[t]++;
    for (const k of Object.keys(cnt) as (keyof typeof cnt)[]) {
      worstDev = Math.max(worstDev, Math.abs(cnt[k] / N - TERRAIN_TARGET[k]));
    }
    if (oil.length !== oilCountFor(size)) oilBad++;
    desertOilMin = Math.min(desertOilMin, oil.filter((c) => terrain[c] === "desert").length);
    // 河 8 連通最大分量占比
    const seen = new Uint8Array(N);
    let best = 0;
    for (let s = 0; s < N; s++) {
      if (terrain[s] !== "river" || seen[s]) continue;
      let n = 0;
      const stack = [s];
      seen[s] = 1;
      while (stack.length) {
        const c = stack.pop() as number;
        n++;
        const x = c % size;
        const y = Math.floor(c / size);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const px = x + dx;
            const py = y + dy;
            if (px < 0 || py < 0 || px >= size || py >= size) continue;
            const m = py * size + px;
            if (terrain[m] === "river" && !seen[m]) {
              seen[m] = 1;
              stack.push(m);
            }
          }
      }
      best = Math.max(best, n);
    }
    riverCompMin = Math.min(riverCompMin, best / cnt.river);
    // 非山（plain+desert+river）單連通：山不封死
    const seen2 = new Uint8Array(N);
    let comps = 0;
    for (let s = 0; s < N; s++) {
      if (terrain[s] === "mountain" || seen2[s]) continue;
      comps++;
      const stack = [s];
      seen2[s] = 1;
      while (stack.length) {
        const c = stack.pop() as number;
        const x = c % size;
        const y = Math.floor(c / size);
        for (const m of [x > 0 ? c - 1 : -1, x < size - 1 ? c + 1 : -1, y > 0 ? c - size : -1, y < size - 1 ? c + size : -1]) {
          if (m >= 0 && !seen2[m] && terrain[m] !== "mountain") {
            seen2[m] = 1;
            stack.push(m);
          }
        }
      }
    }
    if (comps !== 1) nonMountainBad++;
  }
  console.log(
    `size ${size}: worstDev ${(worstDev * 100).toFixed(2)}% oilBad ${oilBad} desertOilMin ${desertOilMin}/${oilCountFor(size)} riverCompMin ${riverCompMin.toFixed(3)} nonMountainBad ${nonMountainBad}`,
  );
  assert(worstDev <= 0.02, `size ${size} 比例偏差 <=2%`);
  assert(oilBad === 0, `size ${size} 油量正確`);
  assert(desertOilMin >= Math.ceil(oilCountFor(size) * 0.6), `size ${size} 油多在沙漠`);
  assert(riverCompMin >= 0.95, `size ${size} 河連續`);
  assert(nonMountainBad === 0, `size ${size} 山不封死`);
}
{
  const a = generateMap(40, 12345);
  const b = generateMap(40, 12345);
  const c = generateMap(40, 54321);
  assert(JSON.stringify(a) === JSON.stringify(b), "mapgen 種子決定性");
  assert(JSON.stringify(a.terrain) !== JSON.stringify(c.terrain), "不同種子不同地圖");
}

// ---------- 輔助：開一局 bot 局 ----------
function newBotGame(size: 30 | 40 | 50, nationCount: number, seed: number): GameState {
  const rng = mulberry32(seed);
  const state = createGame(
    { size, nationCount, difficulty: "normal", seed, humanSeats: [] },
    rng,
  );
  advanceCapitalPicks(state, rng);
  startGame(state, {}, rng);
  return state;
}

// ---------- 2. 初始集群 / JSON 序列化 ----------
section("initial cluster + JSON roundtrip");
{
  const state = newBotGame(50, 8, 42);
  assert(state.phase === "playing", "開局進 playing");
  for (const n of state.nations) {
    const king = state.pieces.find((p) => p.nation === n.id && p.type === "king");
    assert(!!king && king.x === n.capital?.x && king.y === n.capital?.y, `${n.name} 王在首都`);
    const mine = state.pieces.filter((p) => p.nation === n.id);
    const maxR = Math.max(
      ...mine.map((p) => Math.max(Math.abs(p.x - (n.capital?.x ?? 0)), Math.abs(p.y - (n.capital?.y ?? 0)))),
    );
    assert(maxR <= 4, `${n.name} 緊密集群 maxR=${maxR} <=4`);
    assert(
      mine.every((p) => state.terrain[p.y * state.size + p.x] !== "river"),
      `${n.name} 初始棋子不進河`,
    );
  }
  const revived = JSON.parse(JSON.stringify(state)) as GameState;
  assert(JSON.stringify(revived) === JSON.stringify(state), "GameState JSON roundtrip 無損");
  const rng = mulberry32(7);
  botFullTurn(revived, currentNation(revived), rng);
  advanceTurn(revived);
  assert(revived.phase === "playing" || revived.phase === "ended", "revived state 可繼續跑");
}

// ---------- 3. 偽造 action 全拒且不改狀態 ----------
section("forged actions rejected, state unchanged");
{
  const rng = mulberry32(99);
  const state = createGame(
    { size: 30, nationCount: 4, difficulty: "normal", seed: 99, humanSeats: [0, 1] },
    rng,
  );
  const snapshot = () => JSON.stringify(state);
  const expectReject = (nationId: number, action: Action, label: string) => {
    const before = snapshot();
    const res = applyAction(state, nationId, action, rng);
    assert(!res.ok, `偽造拒絕：${label}（${res.message}）`);
    assert(snapshot() === before, `偽造不改狀態：${label}`);
    assert(!validateAction(state, nationId, action).ok, `validateAction 同步拒絕：${label}`);
  };
  // 選首都階段
  const picker = state.pickOrder[state.pickPos] as number;
  const other = (picker + 1) % 4;
  expectReject(other, { kind: "capital", x: 5, y: 5 }, "非選位者選首都");
  const riverCell = state.terrain.findIndex((t) => t === "river");
  expectReject(
    picker,
    { kind: "capital", x: riverCell % state.size, y: Math.floor(riverCell / state.size) },
    "首都選在河裡",
  );
  expectReject(picker, { kind: "move", pieceId: 1, x: 0, y: 0 }, "選首都階段移動");
  expectReject(picker, { kind: "army", army: { queen: 9, rook: 0, bishop: 0, knight: 0, pawn: 0 } }, "選首都階段配軍");
  advanceCapitalPicks(state, rng);
  // 若輪到真人，用 applyAction 合法選完
  while (state.phase === "capital") {
    const nid = state.pickOrder[state.pickPos] as number;
    let done = false;
    outer: for (let y = 2; y < state.size - 2; y++)
      for (let x = 2; x < state.size - 2; x++) {
        if (applyAction(state, nid, { kind: "capital", x, y }, rng).ok) {
          done = true;
          break outer;
        }
      }
    assert(done, "真人合法選首都成功");
  }
  assert(state.phase === "army", "選完首都進 army");
  expectReject(0, { kind: "army", army: { queen: 9, rook: 0, bishop: 0, knight: 0, pawn: 0 } }, "軍隊超預算");
  expectReject(0, { kind: "army", army: { queen: -1, rook: 0, bishop: 0, knight: 0, pawn: 0 } }, "軍隊負數");
  const army = { queen: 1, rook: 1, bishop: 1, knight: 1, pawn: 8 };
  assert(applyAction(state, 0, { kind: "army", army }, rng).ok, "真人0 配軍成功");
  assert(applyAction(state, 1, { kind: "army", army }, rng).ok, "真人1 配軍成功並開局");
  assert(state.phase === "playing", "配軍收齊自動 startGame");

  const cur = currentNation(state);
  const notCur = state.nations.find((n) => n.id !== cur && n.alive)?.id as number;
  const myPiece = state.pieces.find((p) => p.nation === cur) as (typeof state.pieces)[number];
  const enemyPiece = state.pieces.find((p) => p.nation !== cur) as (typeof state.pieces)[number];
  expectReject(notCur, { kind: "endTurn" }, "非回合者結束回合");
  expectReject(cur, { kind: "move", pieceId: enemyPiece.id, x: enemyPiece.x, y: enemyPiece.y }, "移動敵方棋子");
  expectReject(cur, { kind: "move", pieceId: myPiece.id, x: (myPiece.x + 15) % state.size, y: myPiece.y }, "移動到不可達格");
  expectReject(cur, { kind: "move", pieceId: 99999, x: 0, y: 0 }, "移動不存在棋子");
  expectReject(cur, { kind: "recruit", pieceType: "king", x: 0, y: 0 }, "招募王");
  expectReject(cur, { kind: "recruit", pieceType: "pawn", x: 0, y: 0 }, "在首都/軍營外招募");
  expectReject(cur, { kind: "propose", to: notCur, gift: 99999 }, "贈金超過持有錢");
  expectReject(cur, { kind: "propose", to: cur, gift: 0 }, "跟自己結盟");
  expectReject(cur, { kind: "respond", from: notCur, accept: true }, "回覆不存在邀請");
  expectReject(cur, { kind: "dissolve", to: notCur }, "解除不存在盟約");
  expectReject(cur, { kind: "barracks", pieceId: enemyPiece.id }, "用敵方棋子蓋軍營");
  expectReject(99, { kind: "endTurn" }, "不存在的國家");
  // 合法 endTurn 推進
  const before = snapshot();
  assert(applyAction(state, cur, { kind: "endTurn" }, rng).ok, "合法 endTurn");
  assert(snapshot() !== before && currentNation(state) !== cur, "endTurn 輪轉到下一家");
}

// ---------- 4. 外交託管 / 結盟上限 / 強制破盟 ----------
section("diplomacy escrow / ally cap / forced break");
{
  const rng = mulberry32(123);
  const state = createGame(
    { size: 30, nationCount: 5, difficulty: "normal", seed: 123, humanSeats: [0, 1, 2, 3, 4] },
    rng,
  );
  while (state.phase === "capital") {
    const nid = state.pickOrder[state.pickPos] as number;
    outer: for (let y = 2; y < state.size - 2; y++)
      for (let x = 2; x < state.size - 2; x++)
        if (applyAction(state, nid, { kind: "capital", x, y }, rng).ok) break outer;
  }
  for (let i = 0; i < 5; i++) {
    applyAction(state, i, { kind: "army", army: { queen: 0, rook: 1, bishop: 0, knight: 1, pawn: 10 } }, rng);
  }
  assert(state.phase === "playing", "五真人局開局");
  for (const n of state.nations) n.money = 500;
  // 託管：提議扣款、拒絕退款
  const m0 = state.nations[0]?.money as number;
  const prop = applyAction(state, 0, { kind: "propose", to: 1, gift: 80 }, rng);
  assert(prop.ok && state.invites.length === 1, "對真人提議建立 pending invite");
  assert(state.nations[0]?.money === m0 - 80, "贈金託管扣款");
  assert(applyAction(state, 1, { kind: "respond", from: 0, accept: false }, rng).ok, "拒絕邀請");
  assert(state.nations[0]?.money === m0, "拒絕後贈金退回");
  // 託管到期退款
  state.inviteCd = [];
  applyAction(state, 0, { kind: "propose", to: 1, gift: 60 }, rng);
  assert(state.nations[0]?.money === m0 - 60, "再次託管扣款");
  state.round += 5;
  (state.nations[0] as (typeof state.nations)[number]).turnCount = 0; // 避免收入干擾退款斷言
  startTurn(state, 0);
  assert(state.invites.length === 0 && state.nations[0]?.money === m0, "邀請到期自動退款");
  // 接受結盟轉帳
  state.inviteCd = [];
  const m1 = state.nations[1]?.money as number;
  applyAction(state, 0, { kind: "propose", to: 1, gift: 50 }, rng);
  assert(applyAction(state, 1, { kind: "respond", from: 0, accept: true }, rng).ok, "接受邀請");
  assert(areAllied(state, 0, 1) && state.nations[1]?.money === m1 + 50, "結盟成立且贈金轉給對方");
  // 盟友上限 2
  state.alliances.push([0, 2], [0, 3]);
  const capRes = applyAction(state, 0, { kind: "propose", to: 4, gift: 0 }, rng);
  assert(!capRes.ok, "盟友達上限 2 不能再提議");
  // 強制破盟：25 回合無交戰
  state.lastCombatRound = state.round - 25;
  startTurn(state, 1);
  assert(state.alliances.length === 0, "25 回合無交戰強制破盟");
  assert(state.pacts.length >= 3, "強制破盟附 5 回合停戰");
}

// ---------- 5. 軍營招募 ----------
section("barracks recruitment");
{
  const state = newBotGame(30, 4, 555);
  const rng = mulberry32(1);
  const cur = currentNation(state);
  const nation = state.nations[cur] as (typeof state.nations)[number];
  nation.money = 1000;
  nation.ap = 20;
  // 找一隻在自己領土的兵蓋軍營（首都旁的兵領土內）
  const pawn = state.pieces.find((p) => p.nation === cur && p.type === "pawn");
  assert(!!pawn, "有兵可蓋軍營");
  if (pawn) {
    const res = buildBarracks(state, pawn.id);
    assert(res.ok, `蓋軍營成功（${res.message}）`);
    const cells = recruitCells(state, cur);
    const nearBarracks = cells.some(
      (c) => Math.max(Math.abs(c.x - pawn.x), Math.abs(c.y - pawn.y)) === 1,
    );
    assert(nearBarracks, "招募格含軍營周圍 8 格");
    // 無限招募：連招 3 隻（不同格）
    let recruited = 0;
    for (const cell of [...cells]) {
      if (recruited >= 3) break;
      const r = applyAction(state, cur, { kind: "recruit", pieceType: "pawn", x: cell.x, y: cell.y }, rng);
      if (r.ok) recruited++;
    }
    assert(recruited === 3, `軍營/首都無限招募連招 3 隻（實際 ${recruited}）`);
  }
}

// ---------- 6. filterView 不洩漏 ----------
section("filterView fog");
{
  const state = newBotGame(40, 6, 777);
  const rng = mulberry32(3);
  // 跑幾回合讓棋子散開
  for (let i = 0; i < 12 && state.phase === "playing"; i++) {
    botFullTurn(state, currentNation(state), rng);
    advanceTurn(state);
  }
  for (const viewer of state.nations.filter((n) => n.alive).map((n) => n.id)) {
    const view = filterView(state, viewer);
    const vis = visibleCells(state, viewer);
    const leaked = view.pieces.filter(
      (p) =>
        p.nation !== viewer &&
        p.type !== "king" &&
        !areAllied(state, viewer, p.nation) &&
        !vis.has(p.y * state.size + p.x),
    );
    assert(leaked.length === 0, `viewer ${viewer} 無敵方非王棋子洩漏`);
    const enemyKingsInView = view.pieces.filter((p) => p.type === "king" && p.nation !== viewer);
    const enemyKingsAlive = state.pieces.filter(
      (p) => p.type === "king" && p.nation !== viewer && state.nations[p.nation]?.alive,
    );
    assert(enemyKingsInView.length === enemyKingsAlive.length, `viewer ${viewer} 敵王全可見`);
    const moneyLeaked = view.nations.some(
      (n) => n.id !== viewer && (n.money !== undefined || n.ap !== undefined || n.personality !== undefined),
    );
    assert(!moneyLeaked, `viewer ${viewer} 敵 money/ap/personality 不送`);
    const inviteLeaked = view.invites.some((i) => i.from !== viewer && i.to !== viewer);
    assert(!inviteLeaked, `viewer ${viewer} invites 只送相關`);
    const territoryLeaked = view.claimsOwner.some(
      (owner, cell) =>
        owner >= 0 && owner !== viewer && !areAllied(state, viewer, owner) && !vis.has(cell),
    );
    assert(!territoryLeaked, `viewer ${viewer} 敵領土只送視野內`);
    const barracksLeaked = view.barracks.some(
      (b) => b.nation !== viewer && !areAllied(state, viewer, b.nation) && !vis.has(b.y * state.size + b.x),
    );
    assert(!barracksLeaked, `viewer ${viewer} 敵軍營只送視野內`);
  }
  const god = filterView(state, null);
  assert(god.pieces.length === state.pieces.length, "上帝視角全棋子");
}

// ---------- 7. bot-vs-bot 全局模擬 ----------
section("bot-vs-bot full games");
const configs: { size: 30 | 40 | 50; nations: number; seeds: number[] }[] = [
  { size: 30, nations: 4, seeds: [11, 22] },
  { size: 40, nations: 6, seeds: [33, 44] },
  { size: 50, nations: 6, seeds: [55] },
  { size: 50, nations: 8, seeds: [66] },
];
for (const cfg of configs) {
  for (const seed of cfg.seeds) {
    const t0 = performance.now();
    const state = newBotGame(cfg.size, cfg.nations, seed);
    const rng = mulberry32(seed * 31 + 7);
    let allianceFullCoverRounds = 0;
    let lastRoundChecked = 0;
    while (state.phase === "playing" && state.round <= 300) {
      botFullTurn(state, currentNation(state), rng);
      if (state.phase !== "playing") break;
      advanceTurn(state);
      if (state.round !== lastRoundChecked) {
        lastRoundChecked = state.round;
        const alive = state.nations.filter((n) => n.alive).map((n) => n.id);
        if (alive.length > 1) {
          const fullCover = alive.every((a) =>
            alive.every((b) => a === b || areAllied(state, a, b)),
          );
          if (fullCover) allianceFullCoverRounds++;
        }
      }
    }
    const ms = Math.round(performance.now() - t0);
    console.log(
      `size ${cfg.size} nations ${cfg.nations} seed ${seed}: winner ${state.winner} (${state.winReason}) round ${state.round} pieces ${state.pieces.length} alliances ${state.alliances.length} fullCoverRounds ${allianceFullCoverRounds} ${ms}ms`,
    );
    assert(state.phase === "ended" && state.winner !== null, `bot 局分勝負 size${cfg.size} seed${seed}`);
    assert(allianceFullCoverRounds === 0, `盟網不全覆蓋 size${cfg.size} seed${seed}`);
  }
}

// ---------- 8. log 事件碼 + 撤銷輔助 ----------
section("log codes + undo helpers");
{
  const state = newBotGame(30, 4, 2024);
  const codes = state.log.map((l) => l.code);
  assert(codes.includes("game.start"), "log 有 game.start");
  assert(codes.filter((c) => c === "capital.picked").length === 4, "log 有 4 筆 capital.picked");
  assert(codes.includes("war.start"), "log 有 war.start");
  assert(
    state.log.every(
      (l) => !!l.code && LOG_CODES.includes(l.code) && !!l.params && typeof l.params === "object",
    ),
    "開局 log 全帶合法 code + params",
  );
  const picked = state.log.find((l) => l.code === "capital.picked");
  assert(typeof picked?.params?.a === "number" && typeof picked?.params?.amount === "number",
    "capital.picked params 帶國家 id + 預算");
  // view 原樣下傳 code/params（params 深拷貝）；舊 log 無 code 只帶 text
  const view = filterView(state, currentNation(state));
  assert(view.log.length > 0 && view.log.every((l) => !!l.code && !!l.params),
    "filterView log 帶 code/params");
  const src = state.log[state.log.length - 1] as (typeof state.log)[number];
  const dst = view.log[view.log.length - 1] as (typeof view.log)[number];
  assert(
    dst.code === src.code && dst.params !== src.params &&
      JSON.stringify(dst.params) === JSON.stringify(src.params),
    "view params 深拷貝下傳",
  );
  state.log.push({ round: 1, text: "舊戰報", kind: "info" });
  const v2 = filterView(state, null);
  const old = v2.log[v2.log.length - 1] as (typeof v2.log)[number];
  assert(old.text === "舊戰報" && !old.code, "舊 log 無 code 時 text 原樣下傳（前端 fallback）");
}
{
  // 結盟成立/拒絕事件碼 + 外交不可逆
  const s1 = newBotGame(30, 4, 31337);
  const cur = currentNation(s1);
  const other = s1.nations.find((n) => n.id !== cur)?.id as number;
  const before = cloneState(s1);
  const action: Action = { kind: "propose", to: other, gift: 0 };
  assert(applyAction(s1, cur, action, () => 0).ok && areAllied(s1, cur, other), "propose 結盟成立");
  const formed = s1.log.find((l) => l.code === "alliance.formed");
  assert(formed?.params?.a === cur && formed?.params?.b === other, "alliance.formed params a/b");
  const irr = isIrreversibleAction(before, s1, cur, action);
  assert(irr.irreversible && irr.reason === "diplomacy", "外交 action 不可逆（diplomacy）");

  const s2 = newBotGame(30, 4, 31337);
  const cur2 = currentNation(s2);
  const other2 = s2.nations.find((n) => n.id !== cur2)?.id as number;
  applyAction(s2, cur2, { kind: "propose", to: other2, gift: 0 }, () => 0.999);
  assert(
    s2.log.some((l) => l.code === "alliance.rejected") && !areAllied(s2, cur2, other2),
    "log 有 alliance.rejected 且未結盟",
  );
}
{
  // 吃子事件碼 + 不可逆（capture）
  const s = newBotGame(30, 4, 4242);
  const cur = currentNation(s);
  (s.nations[cur] as (typeof s.nations)[number]).ap = 20;
  const atk = s.pieces.find((p) => p.nation === cur && p.type === "pawn") as (typeof s.pieces)[number];
  const victim = s.pieces.find((p) => p.nation !== cur && p.type === "pawn") as (typeof s.pieces)[number];
  let placed = false;
  outer: for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const x = atk.x + dx;
      const y = atk.y + dy;
      if (x < 0 || y < 0 || x >= s.size || y >= s.size) continue;
      if (s.terrain[y * s.size + x] === "river") continue;
      if (s.pieces.some((p) => p.x === x && p.y === y)) continue;
      if (s.nations.some((n) => n.capital && n.capital.x === x && n.capital.y === y)) continue;
      victim.x = x;
      victim.y = y;
      placed = true;
      break outer;
    }
  assert(placed, "吃子場景佈置成功");
  const opt = reachableMoves(s, atk).find((m) => m.x === victim.x && m.y === victim.y);
  assert(opt?.captureId === victim.id, "吃子步合法");
  const before = cloneState(s);
  const action: Action = { kind: "move", pieceId: atk.id, x: victim.x, y: victim.y };
  assert(applyAction(s, cur, action, mulberry32(1)).ok, "吃子執行成功");
  const cap = s.log.find((l) => l.code === "capture");
  assert(
    cap?.params?.a === cur && cap?.params?.b === victim.nation &&
      cap?.params?.piece === "pawn" && cap?.params?.captured === "pawn",
    "capture params a/b/piece/captured",
  );
  const irr = isIrreversibleAction(before, s, cur, action);
  assert(irr.irreversible && irr.reason === "capture", "吃子不可逆（capture）");
}
{
  // 腹地移動 / 招募可逆；endTurn 不可逆
  const s = newBotGame(30, 4, 5151);
  const cur = currentNation(s);
  const nation = s.nations[cur] as (typeof s.nations)[number];
  nation.ap = 20;
  nation.money = 1000;
  let moveAction: Action | null = null;
  for (const p of s.pieces.filter((p) => p.nation === cur)) {
    const opt = reachableMoves(s, p).find(
      (m) =>
        !m.captureId && !m.betrayal && !m.buildBridge && !m.destroysOutpost && !m.destroysBarracks &&
        !s.nations.some((n) => n.capital && n.capital.x === m.x && n.capital.y === m.y),
    );
    if (opt) {
      moveAction = { kind: "move", pieceId: p.id, x: opt.x, y: opt.y };
      break;
    }
  }
  assert(!!moveAction, "找到腹地移動步");
  if (moveAction) {
    const before = cloneState(s);
    assert(applyAction(s, cur, moveAction, mulberry32(2)).ok, "腹地移動執行成功");
    assert(!isIrreversibleAction(before, s, cur, moveAction).irreversible, "腹地移動可逆");
  }
  const cell = recruitCells(s, cur)[0];
  assert(!!cell, "有招募格");
  if (cell) {
    const before = cloneState(s);
    const action: Action = { kind: "recruit", pieceType: "pawn", x: cell.x, y: cell.y };
    assert(applyAction(s, cur, action, mulberry32(3)).ok, "招募執行成功");
    const rec = s.log.find((l) => l.code === "recruit");
    assert(rec?.params?.a === cur && rec?.params?.piece === "pawn", "recruit params a/piece");
    assert(!isIrreversibleAction(before, s, cur, action).irreversible, "招募可逆");
  }
  const beforeEnd = cloneState(s);
  assert(applyAction(s, cur, { kind: "endTurn" }, mulberry32(4)).ok, "endTurn 執行成功");
  const irrEnd = isIrreversibleAction(beforeEnd, s, cur, { kind: "endTurn" });
  assert(irrEnd.irreversible && irrEnd.reason === "end_turn", "endTurn 不可逆（end_turn）");
}
{
  // cloneState 深拷貝 + visible diff
  const s = newBotGame(30, 4, 6060);
  const copy = cloneState(s);
  assert(copy !== s && copy.pieces !== s.pieces && copy.nations !== s.nations, "cloneState 非同參考");
  const origX = (s.pieces[0] as (typeof s.pieces)[number]).x;
  const origMoney = (s.nations[0] as (typeof s.nations)[number]).money;
  const origLogLen = s.log.length;
  (copy.pieces[0] as (typeof copy.pieces)[number]).x = origX + 1;
  (copy.nations[0] as (typeof copy.nations)[number]).money = origMoney + 999;
  copy.log.push({ round: 1, text: "x", kind: "info", code: "game.start", params: {} });
  const cap = copy.nations.find((n) => n.capital)?.capital as { x: number; y: number };
  cap.x += 1;
  assert(
    (s.pieces[0] as (typeof s.pieces)[number]).x === origX &&
      (s.nations[0] as (typeof s.nations)[number]).money === origMoney &&
      s.log.length === origLogLen,
    "cloneState 深拷貝（改複本不動原 state）",
  );
  assert(newlyVisibleCount(new Set([1, 2, 3]), new Set([2, 3, 4, 5])) === 2, "newlyVisibleCount 計新格");
  assert(newlyVisibleCount(new Set([1, 2]), new Set([1, 2])) === 0, "newlyVisibleCount 無新格為 0");
  const diff = diffVisible(new Set([1, 2, 3]), new Set([3, 4]));
  assert(diff.size === 1 && diff.has(4), "diffVisible 回新格集合");
  // 全局 bot 局 log 碼皆在清單內（抽查終局殘存 log）
  const g = newBotGame(30, 4, 11);
  const rng = mulberry32(11 * 31 + 7);
  while (g.phase === "playing" && g.round <= 300) {
    botFullTurn(g, currentNation(g), rng);
    if (g.phase !== "playing") break;
    advanceTurn(g);
  }
  assert(
    g.log.every((l) => !!l.code && LOG_CODES.includes(l.code) && !!l.params),
    "bot 全局 log 全帶合法 code + params",
  );
  assert(g.log.some((l) => l.code === "win.last" || l.code === "win.territory"),
    "終局 log 有 win.* 事件碼");
}

// ---------- 9. 揭露前確認 previewAction ----------
section("confirm-before-reveal preview");
{
  const s = newBotGame(50, 8, 777);
  const cur = currentNation(s);
  (s.nations[cur] as (typeof s.nations)[number]).ap = 20;
  const snapshot = JSON.stringify(s);
  let interior: Action | null = null;
  let frontier: Action | null = null;
  for (const p of s.pieces.filter((p) => p.nation === cur)) {
    for (const m of reachableMoves(s, p)) {
      if (m.captureId || m.betrayal) continue;
      const a: Action = { kind: "move", pieceId: p.id, x: m.x, y: m.y };
      const pv = previewAction(s, cur, a);
      if (pv.ok && !pv.needsConfirm && pv.newlyVisible === 0 && !interior) interior = a;
      if (pv.ok && pv.needsConfirm && pv.newlyVisible > 0 && !pv.irreversible && !frontier) frontier = a;
    }
  }
  assert(!!interior, "找到不揭露的腹地移動（不跳確認）");
  assert(!!frontier, "找到揭露新格的移動（跳確認）");
  assert(JSON.stringify(s) === snapshot, "previewAction 不動原 state（取消零揭露的前提）");
  if (frontier) {
    // 確認後真的揭露，且揭露格數與預覽一致
    const beforeVis = visibleCells(s, cur);
    const pv = previewAction(s, cur, frontier);
    assert(applyAction(s, cur, frontier, mulberry32(5)).ok, "確認後移動執行成功");
    const gained = newlyVisibleCount(beforeVis, visibleCells(s, cur));
    assert(gained === pv.newlyVisible && gained > 0, "實際揭露格數 = 預覽 newlyVisible");
  }
  // 偽造/非法 action：preview ok=false、needsConfirm=false（交給引擎/伺服器拒絕）
  const bad = previewAction(s, cur, { kind: "move", pieceId: 999999, x: 0, y: 0 });
  assert(!bad.ok && !bad.needsConfirm, "非法 action preview 不跳確認");
}
{
  // 吃子必確認（不可逆），即使不揭露新格
  const s = newBotGame(30, 4, 4242);
  const cur = currentNation(s);
  (s.nations[cur] as (typeof s.nations)[number]).ap = 20;
  const atk = s.pieces.find((p) => p.nation === cur && p.type === "pawn") as (typeof s.pieces)[number];
  const victim = s.pieces.find((p) => p.nation !== cur && p.type === "pawn") as (typeof s.pieces)[number];
  let placed = false;
  outer2: for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const x = atk.x + dx, y = atk.y + dy;
      if (x < 0 || y < 0 || x >= s.size || y >= s.size) continue;
      if (s.terrain[y * s.size + x] === "river") continue;
      if (s.pieces.some((p) => p.x === x && p.y === y)) continue;
      if (s.nations.some((n) => n.capital && n.capital.x === x && n.capital.y === y)) continue;
      victim.x = x; victim.y = y; placed = true; break outer2;
    }
  assert(placed, "吃子預覽場景佈置成功");
  const pv = previewAction(s, cur, { kind: "move", pieceId: atk.id, x: victim.x, y: victim.y });
  assert(pv.ok && pv.irreversible && pv.reason === "capture" && pv.needsConfirm,
    "吃子 preview 判定不可逆且需確認");
  assert(s.pieces.some((p) => p.id === victim.id), "preview 後被吃棋子還在（未送出零效果）");
}
{
  // 多人 pseudo-state 情境：霧中敵子不在 view 內，往霧中移動仍判定揭露
  const s = newBotGame(50, 8, 888);
  const cur = currentNation(s);
  (s.nations[cur] as (typeof s.nations)[number]).ap = 20;
  const view = filterView(s, cur);
  const pseudo = {
    ...s,
    pieces: view.pieces, outposts: view.outposts, barracks: view.barracks,
    nations: s.nations.map((n, i) => ({ ...n, capital: view.nations[i]?.capital ?? null })),
  } as GameState;
  const vis = visibleCells(pseudo, cur);
  let fogMove: Action | null = null;
  for (const p of pseudo.pieces.filter((p) => p.nation === cur)) {
    for (const m of reachableMoves(pseudo, p)) {
      if (!vis.has(m.y * s.size + m.x)) { fogMove = { kind: "move", pieceId: p.id, x: m.x, y: m.y }; break; }
    }
    if (fogMove) break;
  }
  assert(!!fogMove, "找到往霧中格的移動");
  if (fogMove) {
    const pv = previewAction(pseudo, cur, fogMove);
    assert(pv.needsConfirm && pv.newlyVisible > 0, "pseudo-state 往霧移動判定需確認");
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) throw new Error(`${failed} assertions failed`);
