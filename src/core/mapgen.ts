// 程序地圖生成：種子決定性、大塊區域、河 3 格寬連續、平原+沙漠單連通。
// 比例目標 plain 47.6 / desert 20.8 / mountain 20.5 / river 11.1（±2%）。
export type Terrain = "plain" | "desert" | "mountain" | "river";
export type Rng = () => number;

/** mulberry32：小而快的種子 RNG，給 mapgen / createGame / sim 共用。 */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const seededRng = mulberry32;

export const TERRAIN_TARGET: Record<Terrain, number> = {
  plain: 0.476,
  desert: 0.208,
  mountain: 0.205,
  river: 0.111,
};

export function oilCountFor(size: number): number {
  if (size >= 50) return 10;
  if (size >= 40) return 7;
  return 4;
}

/** 低頻 value noise（雙線性插值 + 一層高頻），產生大塊區域。 */
function noiseField(size: number, rng: Rng, cells: number): Float64Array {
  const g = cells + 1;
  const grid = new Float64Array(g * g);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  const g2 = cells * 2 + 1;
  const grid2 = new Float64Array(g2 * g2);
  for (let i = 0; i < grid2.length; i++) grid2[i] = rng();
  const sample = (gridArr: Float64Array, gg: number, x: number, y: number) => {
    const fx = (x / (size - 1)) * (gg - 1);
    const fy = (y / (size - 1)) * (gg - 1);
    const x0 = Math.min(gg - 2, Math.floor(fx));
    const y0 = Math.min(gg - 2, Math.floor(fy));
    const tx = fx - x0;
    const ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const v00 = gridArr[y0 * gg + x0] as number;
    const v10 = gridArr[y0 * gg + x0 + 1] as number;
    const v01 = gridArr[(y0 + 1) * gg + x0] as number;
    const v11 = gridArr[(y0 + 1) * gg + x0 + 1] as number;
    return (
      v00 * (1 - sx) * (1 - sy) + v10 * sx * (1 - sy) +
      v01 * (1 - sx) * sy + v11 * sx * sy
    );
  };
  const out = new Float64Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      out[y * size + x] = sample(grid, g, x, y) * 0.78 + sample(grid2, g2, x, y) * 0.22;
  return out;
}

/**
 * 刻一條 3 格寬的河：從一邊走到對邊，航向緩慢彎曲（meander），
 * 沿途蓋 3x3 印章（中心線 ±1），保證寬度 3 且連續。
 * 回傳中心線格子（給支流匯入用）。
 */
function carveRiver(
  size: number,
  terrain: Terrain[],
  rng: Rng,
  start: { x: number; y: number },
  heading: number,
  maxSteps: number,
): { x: number; y: number }[] {
  const center: { x: number; y: number }[] = [];
  let x = start.x;
  let y = start.y;
  let h = heading;
  const stamp = (cx: number, cy: number) => {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const px = cx + dx;
        const py = cy + dy;
        if (px >= 0 && py >= 0 && px < size && py < size) terrain[py * size + px] = "river";
      }
  };
  for (let step = 0; step < maxSteps; step++) {
    center.push({ x: Math.round(x), y: Math.round(y) });
    stamp(Math.round(x), Math.round(y));
    // 航向隨機漂移，但保留往目標邊的偏壓
    h += (rng() - 0.5) * 0.55;
    const bias = heading - h;
    h += Math.max(-0.22, Math.min(0.22, bias * 0.35));
    x += Math.cos(h);
    y += Math.sin(h);
    if (x < -1 || y < -1 || x > size || y > size) break;
  }
  return center;
}

function countTerrain(terrain: Terrain[], t: Terrain): number {
  let n = 0;
  for (const c of terrain) if (c === t) n++;
  return n;
}

/** 平原+沙漠 4 連通分量（回傳每格分量 id 與各分量大小）。 */
function landComponents(size: number, terrain: Terrain[]): { comp: Int32Array; sizes: number[] } {
  const comp = new Int32Array(size * size).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < size * size; s++) {
    const t = terrain[s];
    if ((t !== "plain" && t !== "desert") || comp[s] !== -1) continue;
    const id = sizes.length;
    let n = 0;
    stack.length = 0;
    stack.push(s);
    comp[s] = id;
    while (stack.length) {
      const c = stack.pop() as number;
      n++;
      const cx = c % size;
      const cy = Math.floor(c / size);
      const nb = [
        cx > 0 ? c - 1 : -1,
        cx < size - 1 ? c + 1 : -1,
        cy > 0 ? c - size : -1,
        cy < size - 1 ? c + size : -1,
      ];
      for (const m of nb) {
        if (m < 0 || comp[m] !== -1) continue;
        const mt = terrain[m];
        if (mt === "plain" || mt === "desert") {
          comp[m] = id;
          stack.push(m);
        }
      }
    }
    sizes.push(n);
  }
  return { comp, sizes };
}

/**
 * 保證 plain+desert 單連通：把小分量用最便宜的路（穿山優先、穿河最貴）
 * 接到最大分量，路徑格改 plain（隘口）。改動格數很少，不破壞比例。
 */
function ensureLandConnected(size: number, terrain: Terrain[]): void {
  for (let guard = 0; guard < 40; guard++) {
    const { comp, sizes } = landComponents(size, terrain);
    if (sizes.length <= 1) return;
    let main = 0;
    for (let i = 1; i < sizes.length; i++) if ((sizes[i] as number) > (sizes[main] as number)) main = i;
    // Dijkstra：從最大分量出發，穿山 cost 3、穿河 cost 9、陸地 0，找到最近的小分量格
    const dist = new Float64Array(size * size).fill(Infinity);
    const prev = new Int32Array(size * size).fill(-1);
    const done = new Uint8Array(size * size);
    // 簡單 binary heap
    const heap: number[] = [];
    const push = (c: number) => {
      heap.push(c);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if ((dist[heap[p] as number] as number) <= (dist[heap[i] as number] as number)) break;
        const tmp = heap[p] as number;
        heap[p] = heap[i] as number;
        heap[i] = tmp;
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
          const tmp = heap[m] as number;
          heap[m] = heap[i] as number;
          heap[i] = tmp;
          i = m;
        }
      }
      return top;
    };
    for (let c = 0; c < size * size; c++)
      if (comp[c] === main) {
        dist[c] = 0;
        push(c);
      }
    let target = -1;
    const seenComps = new Set<number>();
    while (heap.length) {
      const c = pop();
      if (done[c]) continue;
      done[c] = 1;
      if (comp[c] !== -1 && comp[c] !== main && !seenComps.has(comp[c] as number)) {
        seenComps.add(comp[c] as number);
        // 只處理「路徑上有山可鑿」的分量；純被河隔開的靠蓋橋，不鑿河
        let cur = c;
        let hasMountain = false;
        while (cur !== -1) {
          if (terrain[cur] === "mountain") {
            hasMountain = true;
            break;
          }
          cur = prev[cur] as number;
        }
        if (hasMountain) {
          target = c;
          break;
        }
      }
      const cx = c % size;
      const cy = Math.floor(c / size);
      const nb = [
        cx > 0 ? c - 1 : -1,
        cx < size - 1 ? c + 1 : -1,
        cy > 0 ? c - size : -1,
        cy < size - 1 ? c + size : -1,
      ];
      for (const m of nb) {
        if (m < 0 || done[m]) continue;
        const mt = terrain[m] as Terrain;
        // 河可穿越搜尋（蓋橋）但不鑿斷；山 cost 3 是要鑿的隘口
        const w = mt === "mountain" ? 3 : mt === "river" ? 9 : 0.01;
        const nd = (dist[c] as number) + w;
        if (nd < (dist[m] as number)) {
          dist[m] = nd;
          prev[m] = c;
          push(m);
        }
      }
    }
    if (target < 0) return;
    let cur = target;
    while (cur !== -1) {
      if (terrain[cur] === "mountain") terrain[cur] = "plain";
      cur = prev[cur] as number;
    }
  }
}

export function generateMap(size: number, seed: number): { terrain: Terrain[]; oil: number[] } {
  const rng = mulberry32(seed >>> 0);
  const N = size * size;
  const terrain: Terrain[] = new Array<Terrain>(N).fill("plain");

  // ---- 河：主河道貫穿 + 支流補足到目標量 ----
  const riverTarget = Math.round(N * TERRAIN_TARGET.river);
  const horizontal = rng() < 0.5;
  const startPos = Math.floor(size * (0.25 + rng() * 0.5));
  const heading = horizontal ? (rng() < 0.5 ? 0 : Math.PI) : rng() < 0.5 ? Math.PI / 2 : -Math.PI / 2;
  const start = horizontal
    ? { x: heading === 0 ? 0 : size - 1, y: startPos }
    : { x: startPos, y: heading > 0 ? 0 : size - 1 };
  const center = carveRiver(size, terrain, rng, start, heading, size * 3);
  // 支流：從主河中段往另一邊走，直到河量接近目標
  let branchGuard = 0;
  while (countTerrain(terrain, "river") < riverTarget * 0.92 && branchGuard++ < 4 && center.length > 8) {
    const mid = center[Math.floor(center.length * (0.3 + rng() * 0.4))] as { x: number; y: number };
    const bh = heading + (rng() < 0.5 ? 1 : -1) * (Math.PI / 2.4) + (rng() - 0.5) * 0.5;
    const deficit = riverTarget - countTerrain(terrain, "river");
    carveRiver(size, terrain, rng, mid, bh, Math.max(5, Math.min(size, Math.round(deficit / 2.6))));
  }
  // 河量微調：太多就把「河鄰居最多」的河格填回（不切斷主河），太少就拓寬河岸
  let guard = 0;
  while (countTerrain(terrain, "river") > riverTarget * 1.02 && guard++ < N) {
    let best = -1;
    let bestScore = -1;
    for (let c = 0; c < N; c++) {
      if (terrain[c] !== "river") continue;
      const cx = c % size;
      const cy = Math.floor(c / size);
      if (cx === 0 || cy === 0 || cx === size - 1 || cy === size - 1) continue;
      let rn = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) if (terrain[(cy + dy) * size + cx + dx] === "river") rn++;
      const score = rn + rng() * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best < 0 || bestScore < 7) break;
    terrain[best] = "plain";
  }
  guard = 0;
  while (countTerrain(terrain, "river") < riverTarget * 0.98 && guard++ < N) {
    // 找與河相鄰、河鄰居 >=2 的陸地格拓寬
    const candidates: number[] = [];
    for (let c = 0; c < N; c++) {
      if (terrain[c] === "river") continue;
      const cx = c % size;
      const cy = Math.floor(c / size);
      let rn = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const px = cx + dx;
          const py = cy + dy;
          if (px >= 0 && py >= 0 && px < size && py < size && terrain[py * size + px] === "river") rn++;
        }
      if (rn >= 3) candidates.push(c);
    }
    if (!candidates.length) break;
    terrain[candidates[Math.floor(rng() * candidates.length)] as number] = "river";
  }

  // ---- 其餘地形：噪聲分位數精確配額，大塊區域 ----
  const riverCount = countTerrain(terrain, "river");
  const land = N - riverCount;
  const mountainTarget = Math.min(land, Math.round(N * TERRAIN_TARGET.mountain));
  const desertTarget = Math.min(land - mountainTarget, Math.round(N * TERRAIN_TARGET.desert));
  const elevation = noiseField(size, rng, Math.max(3, Math.round(size / 9)));
  const moisture = noiseField(size, rng, Math.max(3, Math.round(size / 9)));
  const landCells: number[] = [];
  for (let c = 0; c < N; c++) if (terrain[c] !== "river") landCells.push(c);
  const byElevation = [...landCells].sort((a, b) => (elevation[b] as number) - (elevation[a] as number));
  const mountainSet = new Set(byElevation.slice(0, mountainTarget));
  const rest = landCells.filter((c) => !mountainSet.has(c));
  const byDryness = [...rest].sort((a, b) => (moisture[a] as number) - (moisture[b] as number));
  const desertSet = new Set(byDryness.slice(0, desertTarget));
  for (const c of landCells) {
    terrain[c] = mountainSet.has(c) ? "mountain" : desertSet.has(c) ? "desert" : "plain";
  }

  // ---- 山/河不封死：plain+desert 單連通 ----
  ensureLandConnected(size, terrain);

  // ---- 比例再平衡：隘口把山改成平原後，把平原凹口填回山 ----
  {
    const plainGoal = Math.round(N * TERRAIN_TARGET.plain);
    const mountainGoal = Math.round(N * TERRAIN_TARGET.mountain);
    let guard2 = 0;
    while (
      countTerrain(terrain, "plain") > plainGoal + 2 &&
      countTerrain(terrain, "mountain") < mountainGoal &&
      guard2++ < N
    ) {
      let best = -1;
      let bestScore = 1; // 至少 2 個山鄰居才填，避免切斷陸地
      for (let c = 0; c < N; c++) {
        if (terrain[c] !== "plain") continue;
        const cx = c % size;
        const cy = Math.floor(c / size);
        let mn = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const px = cx + dx;
            const py = cy + dy;
            if (px >= 0 && py >= 0 && px < size && py < size && terrain[py * size + px] === "mountain") mn++;
          }
        const score = mn + rng() * 0.4;
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
      }
      if (best < 0) break;
      terrain[best] = "mountain";
    }
  }

  // 再平衡可能封住小口袋，最後再確保一次連通（只動少數格）
  ensureLandConnected(size, terrain);

  // ---- 石油：多在沙漠、彼此拉開距離 ----
  const want = oilCountFor(size);
  const desertCells: number[] = [];
  const otherCells: number[] = [];
  for (let c = 0; c < N; c++) {
    if (terrain[c] === "desert") desertCells.push(c);
    else if (terrain[c] === "plain" || terrain[c] === "mountain") otherCells.push(c);
  }
  const shuffleInPlace = (arr: number[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = arr[i] as number;
      arr[i] = arr[j] as number;
      arr[j] = t;
    }
    return arr;
  };
  const oil: number[] = [];
  const desertQuota = Math.ceil(want * 0.7);
  const tryPick = (pool: number[], quota: number, minDist: number) => {
    for (const c of shuffleInPlace([...pool])) {
      if (oil.length >= quota) break;
      const cx = c % size;
      const cy = Math.floor(c / size);
      const ok = oil.every((o) => {
        const ox = o % size;
        const oy = Math.floor(o / size);
        return Math.max(Math.abs(ox - cx), Math.abs(oy - cy)) >= minDist;
      });
      if (ok) oil.push(c);
    }
  };
  const spacing = Math.max(4, Math.floor(size / 6));
  tryPick(desertCells, desertQuota, spacing);
  tryPick(otherCells, want, spacing);
  tryPick(desertCells, want, spacing);
  tryPick([...desertCells, ...otherCells], want, Math.max(3, spacing - 2));
  tryPick([...desertCells, ...otherCells], want, 1);
  oil.sort((a, b) => a - b);
  return { terrain, oil };
}
