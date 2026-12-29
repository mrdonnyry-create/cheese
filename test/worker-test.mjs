// Protocol test for the Room DO using mock storage / WebSocket / KV.
// Run after building:  bun build.mjs && bun test/worker-test.mjs
//
// Covers: room init/join/status token checks, non-host start rejection,
// capital -> army -> playing flow, forged-intent rejection (off-turn and
// bogus piece), filterView non-leakage (enemy money/ap/personality),
// capital-pick and turn timeout takeover, abandoned after 3 timeouts.

import worker, { RoomDO } from "../dist/worker.js";

let failures = 0;
function check(name, cond, extra = "") {
  if (cond) {
    console.log(`ok   ${name}`);
  } else {
    failures++;
    console.log(`FAIL ${name} ${extra}`);
  }
}

// Fake clock so alarm deadlines can be crossed instantly.
let fakeNow = Date.now();
Date.now = () => fakeNow;
const advanceClock = (ms) => {
  fakeNow += ms;
};

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

class MockStorage {
  constructor() {
    this.map = new Map();
    this.alarmAt = null;
  }
  async get(key) {
    return this.map.get(key);
  }
  async put(key, value) {
    this.map.set(key, structuredClone(value));
  }
  async delete(key) {
    return this.map.delete(key);
  }
  async setAlarm(t) {
    this.alarmAt = t;
  }
  async deleteAlarm() {
    this.alarmAt = null;
  }
}

class MockCtx {
  constructor() {
    this.storage = new MockStorage();
    this.sockets = new Set();
  }
  acceptWebSocket(ws) {
    ws.ctx = this;
    this.sockets.add(ws);
  }
  getWebSockets() {
    return [...this.sockets];
  }
}

class MockWS {
  constructor() {
    this.sent = [];
    this.attachment = null;
    this.closed = false;
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.ctx?.sockets.delete(this);
  }
  serializeAttachment(v) {
    this.attachment = v;
  }
  deserializeAttachment() {
    return this.attachment;
  }
  states() {
    return this.sent.filter((m) => m.type === "state");
  }
  lastState() {
    return this.states().at(-1);
  }
  rejects() {
    return this.sent.filter((m) => m.type === "reject");
  }
}

class MockKV {
  constructor() {
    this.map = new Map();
  }
  async get(k) {
    return this.map.get(k) ?? null;
  }
  async put(k, v) {
    this.map.set(k, v);
  }
  async delete(k) {
    this.map.delete(k);
  }
}

function doReq(path, body) {
  return new Request(`https://room-do${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function makeRoom({ humans = 2, nationCount = 4 } = {}) {
  const ctx = new MockCtx();
  const env = { ROOMS: new MockKV() };
  const room = new RoomDO(ctx, env);
  const tokens = [];
  for (let i = 0; i < humans; i++) tokens.push(`token-${i}-${Math.random()}`);
  const init = await room.fetch(
    doReq("/init", {
      roomId: "test-room",
      code: "ABC234",
      config: { size: 30, nationCount, difficulty: "normal", botFill: true },
      name: "Alice",
      tokenHash: await sha256Hex(tokens[0]),
      mmKey: null,
    }),
  );
  if (!init.ok) throw new Error("init failed");
  const sockets = [new MockWS()];
  await room.handleSocket(sockets[0], 0);
  for (let seat = 1; seat < humans; seat++) {
    const join = await room.fetch(
      doReq("/join", { name: `P${seat}`, tokenHash: await sha256Hex(tokens[seat]) }),
    );
    const data = await join.json();
    if (!join.ok || data.seat !== seat) throw new Error(`join failed for seat ${seat}`);
    const ws = new MockWS();
    sockets.push(ws);
    await room.handleSocket(ws, seat);
  }
  const send = (seat, msg) => room.webSocketMessage(sockets[seat], JSON.stringify(msg));
  return { room, ctx, env, sockets, tokens, send };
}

// Pick a capital for whichever human is up, scanning candidate cells until
// the engine accepts one.
async function pickCapitals({ sockets, send }) {
  for (let guard = 0; guard < 40; guard++) {
    const state = sockets[0].lastState();
    if (!state || state.phase !== "capital") return state;
    const view = state.view;
    const picker = view.pickOrder[view.pickPos];
    if (picker >= sockets.length) throw new Error("bot pick was not auto-driven");
    const size = view.size;
    const before = sockets[picker].states().length;
    let accepted = false;
    outer: for (const step of [6, 4, 3, 2, 1]) {
      for (let y = 2; y < size - 2; y += step) {
        for (let x = 2; x < size - 2; x += step) {
          await send(picker, { type: "action", action: { kind: "capital", x, y } });
          const now = sockets[picker].lastState();
          if (
            sockets[picker].states().length > before &&
            (now.phase !== "capital" || now.view.pickPos !== view.pickPos)
          ) {
            accepted = true;
            break outer;
          }
        }
      }
    }
    if (!accepted) throw new Error(`no valid capital found for seat ${picker}`);
  }
  throw new Error("capital phase did not finish");
}

const ZERO_ARMY = { king: 0, queen: 0, rook: 0, bishop: 0, knight: 0, pawn: 0 };

// ---------------------------------------------------------------- main flow
{
  const t = await makeRoom({ humans: 2, nationCount: 4 });
  const { room, sockets, tokens, send } = t;

  check("lobby state broadcast", sockets[0].lastState()?.phase === "lobby");
  check("both seats listed", sockets[0].lastState()?.seats.length === 2);

  // Status endpoint token checks.
  const badStatus = await room.fetch(doReq(`/status?tokenHash=${await sha256Hex("nope")}`));
  check("status rejects bad token", badStatus.status === 401);
  const goodStatus = await room.fetch(doReq(`/status?tokenHash=${await sha256Hex(tokens[1])}`));
  const goodData = await goodStatus.json();
  check("status ok for seat 1", goodStatus.ok && goodData.mySeat === 1 && goodData.phase === "lobby");

  // Non-host cannot start or change config.
  await send(1, { type: "start" });
  check("non-host start rejected", sockets[1].rejects().length > 0);
  await send(1, { type: "config", config: { size: 50 } });
  check("non-host config rejected", sockets[1].rejects().length > 1);
  check("still lobby after forged start", sockets[0].lastState()?.phase === "lobby");

  // Ping/pong + ready.
  await send(1, { type: "ping" });
  check("ping -> pong", sockets[1].sent.some((m) => m.type === "pong"));
  await send(1, { type: "ready" });
  check("ready flag broadcast", sockets[0].lastState()?.seats[1].ready === true);

  // Host starts; capital phase (bots auto-pick, humans pick via scan).
  await send(0, { type: "start" });
  let state = sockets[0].lastState();
  check("game started", ["capital", "army"].includes(state.phase), `phase=${state.phase}`);
  state = await pickCapitals(t);
  check("capital phase completed", state.phase === "army", `phase=${state.phase}`);
  check("army deadline set", typeof state.deadline === "number" && state.deadline > fakeNow);

  // Over-budget army rejected.
  const rejectsBefore = sockets[0].rejects().length;
  await send(0, { type: "action", action: { kind: "army", army: { ...ZERO_ARMY, queen: 200 } } });
  check("over-budget army rejected", sockets[0].rejects().length > rejectsBefore);

  // Both submit -> playing.
  await send(0, { type: "action", action: { kind: "army", army: { ...ZERO_ARMY, pawn: 4 } } });
  check("still army until all submit", sockets[0].lastState()?.phase === "army");
  await send(1, { type: "action", action: { kind: "army", army: { ...ZERO_ARMY, pawn: 4 } } });
  state = sockets[0].lastState();
  check("playing after armies submitted", state.phase === "playing", `phase=${state.phase}`);

  // filterView non-leakage for both human seats.
  for (let seat = 0; seat < 2; seat++) {
    const view = sockets[seat].lastState().view;
    const nations = view.nations ?? [];
    const personalityLeak = nations.some(
      (n, i) => i !== seat && n.personality !== undefined,
    );
    check(`seat ${seat} view hides enemy personality`, !personalityLeak);
    const enemyLeak = nations.some(
      (n, i) => i !== seat && (typeof n.money === "number" || typeof n.ap === "number"),
    );
    check(`seat ${seat} view hides enemy money/ap`, !enemyLeak);
    const inviteLeak = (view.invites ?? []).some((i) => i.from !== seat && i.to !== seat);
    check(`seat ${seat} view hides unrelated invites`, !inviteLeak);
  }

  // Forged intents: off-turn player acting, bogus piece for current player.
  const current = state.currentSeat;
  check("a human or bot is current", Number.isInteger(current));
  if (current < 2) {
    const other = 1 - current;
    const otherStates = sockets[other].states().length;
    const witnessStates = sockets[current].states().length;
    await send(other, { type: "action", action: { kind: "endTurn" } });
    check("off-turn endTurn rejected", sockets[other].rejects().length > 0);
    await send(other, {
      type: "action",
      action: { kind: "move", pieceId: 999999, x: 0, y: 0 },
    });
    check(
      "forged intent does not broadcast state",
      sockets[other].states().length === otherStates &&
        sockets[current].states().length === witnessStates,
    );
    const curRejects = sockets[current].rejects().length;
    await send(current, {
      type: "action",
      action: { kind: "move", pieceId: 999999, x: 0, y: 0 },
    });
    check("bogus piece move rejected", sockets[current].rejects().length > curRejects);
  } else {
    console.log("note: bot opened the game; off-turn forged-intent checks skipped");
  }

  // Turn timeouts: nobody acts; alarms should bot-takeover and eventually
  // mark a human abandoned (or the game ends).
  let abandoned = false;
  for (let i = 0; i < 40 && !abandoned; i++) {
    advanceClock(121_000);
    await room.alarm();
    const s = sockets[0].lastState();
    if (s.phase === "ended") break;
    abandoned = s.seats.some((x) => x.abandoned);
  }
  const finalState = sockets[0].lastState();
  check(
    "repeated timeouts -> abandoned or game ended",
    abandoned || finalState.phase === "ended",
    `phase=${finalState.phase} seats=${JSON.stringify(finalState.seats)}`,
  );

  // Reconnect reclaims control.
  if (abandoned && finalState.phase !== "ended") {
    const seat = finalState.seats.find((x) => x.abandoned).seat;
    const ws = new MockWS();
    await room.handleSocket(ws, seat);
    check(
      "reconnect clears abandoned",
      ws.lastState()?.seats[seat].abandoned === false,
    );
    check("reconnect gets snapshot", ws.lastState()?.view != null);
  }
}

// ------------------------------------------------------- capital timeout
{
  const t = await makeRoom({ humans: 1, nationCount: 4 });
  await t.send(0, { type: "start" });
  let state = t.sockets[0].lastState();
  if (state.phase === "capital") {
    const pickPos = state.view.pickPos;
    advanceClock(61_000);
    await t.room.alarm();
    state = t.sockets[0].lastState();
    check(
      "capital pick timeout auto-picks",
      state.phase !== "capital" || state.view.pickPos > pickPos,
      `phase=${state.phase}`,
    );
  } else {
    console.log("note: capital phase already passed; timeout check skipped");
  }
  // Army timeout -> default armies -> playing.
  if (state.phase === "army") {
    advanceClock(91_000);
    await t.room.alarm();
    state = t.sockets[0].lastState();
    check("army timeout starts game", state.phase === "playing", `phase=${state.phase}`);
  }
}

// ------------------------------------------------- invite wall-clock expiry
{
  const t = await makeRoom({ humans: 2, nationCount: 4 });
  await t.send(0, { type: "start" });
  await pickCapitals(t);
  await t.send(0, { type: "action", action: { kind: "army", army: { ...ZERO_ARMY, pawn: 4 } } });
  await t.send(1, { type: "action", action: { kind: "army", army: { ...ZERO_ARMY, pawn: 4 } } });
  check("invite test reached playing", t.sockets[0].lastState()?.phase === "playing");
  await t.send(0, { type: "action", action: { kind: "propose", to: 1, gift: 0 } });
  const inviteSeen = (t.sockets[1].lastState()?.view.invites ?? []).some(
    (i) => i.from === 0 && i.to === 1,
  );
  check("human invite pending in recipient view", inviteSeen);
  advanceClock(181_000);
  await t.room.alarm();
  const inviteGone = !(t.sockets[1].lastState()?.view.invites ?? []).some(
    (i) => i.from === 0 && i.to === 1,
  );
  check("invite auto-rejected after wall-clock expiry", inviteGone);
}

// ------------------------------------------------- soft intra-turn undo
async function startPlaying(humans = 2) {
  const t = await makeRoom({ humans, nationCount: 4 });
  await t.send(0, { type: "start" });
  await pickCapitals(t);
  for (let seat = 0; seat < humans; seat++) {
    await t.send(seat, { type: "action", action: { kind: "army", army: { ...ZERO_ARMY, pawn: 4 } } });
  }
  if (t.sockets[0].lastState()?.phase !== "playing") throw new Error("not playing");
  return t;
}

// Try pawn moves (destinations ordered by `outward`) until one succeeds
// with the wanted undo outcome; returns {pieceId, from, state} or null.
async function tryMovesUntil(t, seat, outward, wantReason) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const state = t.sockets[seat].lastState();
    if (state.phase !== "playing" || state.currentSeat !== seat) return null;
    const view = state.view;
    const capital = view.nations[seat].capital ?? { x: 0, y: 0 };
    const candidates = [];
    for (const p of view.pieces) {
      if (p.nation !== seat || p.type !== "pawn" || p.moved) continue;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (!dx && !dy) continue;
          const x = p.x + dx, y = p.y + dy;
          if (x < 0 || y < 0 || x >= view.size || y >= view.size) continue;
          const capDist = Math.max(Math.abs(x - capital.x), Math.abs(y - capital.y));
          candidates.push({ pieceId: p.id, from: { x: p.x, y: p.y }, x, y, capDist });
        }
      }
    }
    candidates.sort((a, b) => (outward ? b.capDist - a.capDist : a.capDist - b.capDist));
    let moved = false;
    for (const c of candidates) {
      const before = t.sockets[seat].states().length;
      await t.send(seat, { type: "action", action: { kind: "move", pieceId: c.pieceId, x: c.x, y: c.y } });
      if (t.sockets[seat].states().length === before) continue; // rejected
      moved = true;
      const now = t.sockets[seat].lastState();
      const reason = now.undo?.undoable ? null : now.undo?.reason;
      if (reason === wantReason) return { ...c, state: now };
      break; // successful but wrong outcome; re-scan from the new state
    }
    if (!moved) return null;
  }
  return null;
}

{
  // 腹地移動可撤銷：棋子回原位、seq 遞增、prevSeq 對上、remaining 遞減。
  let done = false;
  for (let roomTry = 0; roomTry < 3 && !done; roomTry++) {
    const t = await startPlaying(2);
    const seat = t.sockets[0].lastState().currentSeat;
    if (seat >= 2) continue;
    const found = await tryMovesUntil(t, seat, false, null);
    if (!found) continue;
    check("interior move is undoable", found.state.undo.undoable === true && found.state.undo.remaining === 5);
    const other = 1 - seat;
    check(
      "non-current seat sees undo not_your_turn",
      t.sockets[other].lastState().undo.undoable === false &&
        t.sockets[other].lastState().undo.reason === "not_your_turn",
    );
    const seqBefore = found.state.seq;
    await t.send(seat, { type: "undo" });
    const after = t.sockets[seat].lastState();
    const piece = after.view.pieces.find((p) => p.id === found.pieceId);
    check("undo restores piece position", piece?.x === found.from.x && piece?.y === found.from.y);
    check("undo seq increments with prevSeq chain", after.seq > seqBefore && after.prevSeq === seqBefore);
    check("undo remaining decrements", after.undo.remaining === 4 && after.undo.undoable === false);
    check(
      "undo actor receives event text",
      t.sockets[seat].sent.some((m) => m.type === "event" && m.text.includes("撤銷")),
    );
    done = true;
  }
  check("undoable interior move scenario completed", done);
}

{
  // 探霧移動後 undo 被拒（reason fog）。
  let done = false;
  for (let roomTry = 0; roomTry < 3 && !done; roomTry++) {
    const t = await startPlaying(2);
    const seat = t.sockets[0].lastState().currentSeat;
    if (seat >= 2) continue;
    const found = await tryMovesUntil(t, seat, true, "fog");
    if (!found) continue;
    check("fog-revealing move blocks undo", found.state.undo.undoable === false && found.state.undo.reason === "fog");
    const rejectsBefore = t.sockets[seat].rejects().length;
    await t.send(seat, { type: "undo" });
    const rej = t.sockets[seat].rejects().at(-1);
    check(
      "undo after fog move rejected with reason fog",
      t.sockets[seat].rejects().length > rejectsBefore && rej.reason === "fog",
    );
    done = true;
  }
  check("fog undo scenario completed", done);
}

{
  // 吃子後 undo 被拒（reason capture）。把敵兵放到我方兵旁邊再吃。
  const t = await startPlaying(2);
  const seat = t.sockets[0].lastState().currentSeat;
  const rec = t.room.record;
  const g = rec.game;
  const own = g.pieces.find((p) => p.nation === seat && p.type === "pawn");
  const enemy = g.pieces.find((p) => p.nation >= 2 && p.type === "pawn");
  let target = null;
  for (let dy = -1; dy <= 1 && !target; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const x = own.x + dx, y = own.y + dy;
      if (x < 0 || y < 0 || x >= g.size || y >= g.size) continue;
      if (g.pieces.some((p) => p.x === x && p.y === y)) continue;
      if (g.nations.some((n) => n.capital?.x === x && n.capital?.y === y)) continue;
      if (g.terrain[y * g.size + x] === "river") continue;
      target = { x, y };
      break;
    }
  }
  enemy.x = target.x;
  enemy.y = target.y;
  enemy.moved = false;
  own.moved = false;
  g.nations[seat].ap = Math.max(g.nations[seat].ap, 10);
  g.alliances = g.alliances.filter(([a, b]) => a !== seat && b !== seat);
  g.pacts = g.pacts.filter((p) => p.a !== seat && p.b !== seat);
  rec.undoTurnKey = null; // re-baseline seen tiles on next broadcast
  await t.room.persistAndBroadcast();
  const before = t.sockets[seat].states().length;
  await t.send(seat, { type: "action", action: { kind: "move", pieceId: own.id, x: target.x, y: target.y } });
  const after = t.sockets[seat].lastState();
  check("capture move applied", t.sockets[seat].states().length > before && !after.view.pieces.some((p) => p.id === enemy.id));
  check("capture blocks undo", after.undo.undoable === false && after.undo.reason === "capture", JSON.stringify(after.undo));
  await t.send(seat, { type: "undo" });
  const rej = t.sockets[seat].rejects().at(-1);
  check("undo after capture rejected with reason capture", rej?.reason === "capture");
}

// -------------------------------------- reconnect connId + reclaim
{
  const t = await makeRoom({ humans: 2, nationCount: 4 });
  const oldWs = t.sockets[0];
  const watcher = t.sockets[1];
  const newWs = new MockWS();
  await t.room.handleSocket(newWs, 0);
  check("new connection supersedes old socket", oldWs.closed === true);
  check("seat connected via new socket", watcher.lastState().seats[0].connected === true);
  const watcherStates = watcher.states().length;
  await t.room.webSocketClose(oldWs);
  check(
    "stale socket close does not disconnect or broadcast",
    watcher.states().length === watcherStates &&
      watcher.lastState().seats[0].connected === true,
  );
  // reclaim clears abandoned/timeouts.
  t.room.record.seats[0].abandoned = true;
  t.room.record.seats[0].timeouts = 2;
  await t.room.persistAndBroadcast();
  check("abandoned flag broadcast", watcher.lastState().seats[0].abandoned === true);
  await t.room.webSocketMessage(newWs, JSON.stringify({ type: "reclaim" }));
  check(
    "reclaim clears abandoned",
    watcher.lastState().seats[0].abandoned === false &&
      t.room.record.seats[0].timeouts === 0,
  );
  newWs.close();
  await t.room.webSocketClose(newWs);
  check("current socket close marks disconnected", watcher.lastState().seats[0].connected === false);
}

// ------------------------------------------- Worker REST + static assets
{
  const rooms = new Map();
  const env = {
    ROOMS: new MockKV(),
    ROOM: {
      idFromName: (name) => name,
      get: (id) => {
        if (!rooms.has(id)) rooms.set(id, new RoomDO(new MockCtx(), env));
        const room = rooms.get(id);
        return { fetch: (req) => room.fetch(req) };
      },
    },
  };
  const post = (path, body) =>
    worker.fetch(
      new Request(`https://lieguo.test${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
    );
  const config = { size: 30, nationCount: 4, difficulty: "normal", botFill: true };

  const created = await (await post("/api/rooms", { name: "Alice", config })).json();
  check("REST create room", !!created.roomId && !!created.code && created.seat === 0);
  check("roomId equals code (direct DO addressing)", created.roomId === created.code);
  // Join must not depend on the KV code index: delete it, then join.
  env.ROOMS.map.delete(`code:${created.code}`);
  const joined = await (
    await post("/api/rooms/join", { code: created.code.toLowerCase(), name: "Bob" })
  ).json();
  check("REST join by code without KV index (case-insensitive)", joined.seat === 1 && joined.roomId === created.roomId);
  const badJoin = await post("/api/rooms/join", { code: "ZZZZZZ", name: "Eve" });
  check("REST join bad code 404", badJoin.status === 404);

  const mm1 = await (await post("/api/matchmaking", { name: "Carol", config })).json();
  const mm2 = await (await post("/api/matchmaking", { name: "Dave", config })).json();
  check("matchmaking first waits", mm1.matched === false && mm1.seat === 0);
  check("matchmaking second matched into same room", mm2.matched === true && mm2.roomId === mm1.roomId && mm2.seat === 1);

  const status = await worker.fetch(
    new Request(`https://lieguo.test/api/rooms/${created.roomId}/status?token=${created.token}`),
    env,
  );
  const statusData = await status.json();
  check("REST status", status.ok && statusData.phase === "lobby" && statusData.mySeat === 0);

  for (const [path, typePart] of [
    ["/", "text/html"],
    ["/app.js", "javascript"],
    ["/style.css", "text/css"],
    ["/manifest.webmanifest", "manifest"],
    ["/sw.js", "javascript"],
    ["/hero.webp", "image/webp"],
    ["/icons/icon-192.png", "image/png"],
  ]) {
    const res = await worker.fetch(new Request(`https://lieguo.test${path}`), env);
    check(`static ${path}`, res.ok && (res.headers.get("content-type") ?? "").includes(typePart));
    await res.arrayBuffer();
  }
  const api404 = await worker.fetch(new Request("https://lieguo.test/api/nope"), env);
  check("unknown api 404", api404.status === 404);
}

console.log(failures ? `\n${failures} failure(s)` : "\nall checks passed");
process.exit(failures ? 1 : 0);
