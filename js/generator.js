// Dense snake-arrow mazes on the surface of a white polycube.
//
// 1. Tile: the whole surface is cut into snakes (random walks that may bend
//    over convex edges), so every cell starts covered.
// 2. Peel: play the level forward. Every arrow whose lane is clear leaves.
//    When nothing is clear, repair a stuck arrow (turn it around, split it,
//    or as a last resort cut out a one-cell stub that can leave). Repairs only
//    touch arrows still on the board, so the recorded order stays valid.
// Arrows only ever leave, so any free arrow can be taken at any time and a
// level can never dead-end.

import { hashSeed, mulberry32 } from './rng.js';
import { buildSurface, laneOf, headDir, VOXEL } from './surface.js';

export { VOXEL };

const PHASES = ['relax', 'build', 'harder', 'peak', 'breather'];

const SHAPES = {
  cube: [[0, 0, 0]],
  slab: [[0, 0, 0], [1, 0, 0]],
  corner: [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
  L: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0]],
  stair: [[0, 0, 0], [1, 0, 0], [1, 1, 0]],
  notch: [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1],
  ],
};

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function waveFor(level) {
  const phaseIndex = (level - 1) % 5;
  const cycle = Math.floor((level - 1) / 5);
  const creep = clamp(cycle / 10, 0, 1);
  return { phaseIndex, phase: PHASES[phaseIndex], cycle, creep };
}

// Waves of easy and hard inside every difficulty: relax, build, harder, peak,
// breather. "outward" is how often a snake's head is turned toward the nearer
// way out (higher = more arrows free at once = easier). Cells per voxel edge
// set how dense and how many arrows.
export function specFor(difficulty, level) {
  const wave = waveFor(level);
  const p = wave.phaseIndex;
  const table = {
    easy: { g: [8, 9, 9, 10, 8], outward: [0.92, 0.85, 0.78, 0.7, 0.9], long: [0.25, 0.3, 0.35, 0.4, 0.25] },
    medium: { g: [9, 10, 10, 11, 9], outward: [0.8, 0.7, 0.6, 0.5, 0.78], long: [0.3, 0.35, 0.4, 0.45, 0.3] },
    hard: { g: [10, 11, 11, 12, 10], outward: [0.66, 0.55, 0.45, 0.35, 0.62], long: [0.35, 0.4, 0.45, 0.5, 0.35] },
  }[difficulty];
  const g = clamp(table.g[p] + (wave.creep > 0.5 && p >= 2 ? 1 : 0), 6, 12);
  const outward = clamp(table.outward[p] - wave.creep * 0.08, 0.25, 0.95);
  const lives = difficulty === 'easy' ? null : difficulty === 'medium' ? 5 : 3;
  return { difficulty, level, ...wave, g, outward, longRate: table.long[p], lives };
}

function shapeNameFor(level, phaseIndex, rng) {
  if (level <= 4) return 'cube';
  if (phaseIndex === 0 || phaseIndex === 4) return 'cube';
  const r = rng();
  if (r < 0.55) return 'cube';
  const pool = level > 12 ? ['slab', 'corner', 'L', 'stair', 'notch'] : ['slab', 'corner', 'stair'];
  return pool[(rng() * pool.length) | 0];
}

function cellsPerEdge(shapeName, gCube) {
  const voxels = SHAPES[shapeName].length;
  if (voxels === 1) return gCube;
  // Keep roughly the same cell count as a cube of this level would have.
  const exposed = { slab: 10, corner: 14, L: 18, stair: 14, notch: 24 }[shapeName] || 6 * voxels;
  return clamp(Math.round(Math.sqrt((6 * gCube * gCube * 1.05) / exposed)), 4, gCube);
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

// --- 1. tiling ------------------------------------------------------------

function tile(S, rng, spec) {
  const N = S.N;
  const owner = new Int32Array(N).fill(-1);
  const snakes = [];
  const walkable = (c, d) => {
    const k = S.kind[c * 4 + d];
    return k === 0 || k === 1;
  };
  const freeDeg = (c) => {
    let n = 0;
    for (let d = 0; d < 4; d++) if (walkable(c, d) && owner[S.nbr[c * 4 + d]] === -1) n++;
    return n;
  };
  const order = shuffle(Array.from({ length: N }, (_, i) => i), rng);
  // Start new snakes in tight spots first so few single cells are left over.
  let ptr = 0;
  const pickStart = () => {
    while (ptr < N && owner[order[ptr]] !== -1) ptr++;
    let best = -1;
    let bestDeg = 9;
    let looked = 0;
    for (let i = ptr; i < N && looked < 24; i++) {
      const c = order[i];
      if (owner[c] !== -1) continue;
      looked++;
      const dg = freeDeg(c);
      if (dg < bestDeg) {
        bestDeg = dg;
        best = c;
        if (dg <= 1) break;
      }
    }
    return best;
  };
  const wantLen = () => {
    const r = rng();
    if (r < spec.longRate) return 8 + ((rng() * 9) | 0);
    if (r < spec.longRate + 0.3) return 4 + ((rng() * 4) | 0);
    return 2 + ((rng() * 3) | 0);
  };
  const extend = (path, want, id) => {
    let prevD = -1;
    while (path.length < want) {
      const cur = path[path.length - 1];
      let total = 0;
      const opts = [];
      for (let d = 0; d < 4; d++) {
        if (!walkable(cur, d)) continue;
        const nb = S.nbr[cur * 4 + d];
        if (owner[nb] !== -1) continue;
        let w = d === prevD ? 2.2 : 1;
        if (freeDeg(nb) <= 1) w *= 2.5; // hug corners and walls
        opts.push({ nb, w, arriving: S.arrive[cur * 4 + d] });
        total += w;
      }
      if (!opts.length) break;
      let roll = rng() * total;
      let pick = opts[0];
      for (const o of opts) {
        roll -= o.w;
        if (roll <= 0) {
          pick = o;
          break;
        }
      }
      owner[pick.nb] = id;
      path.push(pick.nb);
      prevD = pick.arriving;
    }
  };
  for (;;) {
    const start = pickStart();
    if (start < 0) break;
    const id = snakes.length;
    owner[start] = id;
    const path = [start];
    const want = wantLen();
    extend(path, want, id);
    if (path.length < want) {
      path.reverse();
      extend(path, want, id);
    }
    snakes.push(path);
  }
  // Fold single cells into a neighbouring snake end where possible.
  for (let i = 0; i < snakes.length; i++) {
    const sn = snakes[i];
    if (sn.length !== 1) continue;
    const c = sn[0];
    for (let d = 0; d < 4 && sn.length === 1; d++) {
      if (!walkable(c, d)) continue;
      const nb = S.nbr[c * 4 + d];
      const other = owner[nb];
      if (other === i || other < 0) continue;
      const os = snakes[other];
      if (os.length >= 16) continue;
      if (os[os.length - 1] === nb) os.push(c);
      else if (os[0] === nb) os.unshift(c);
      else continue;
      owner[c] = other;
      sn.length = 0;
    }
  }
  return snakes.filter((s) => s.length > 0);
}

// --- 2. peel ----------------------------------------------------------------

function makeLaneCache(S) {
  const cache = new Array(S.N * 4);
  return (c, d) => {
    const k = c * 4 + d;
    let v = cache[k];
    if (!v) {
      v = laneOf(S, c, d);
      cache[k] = v;
    }
    return v;
  };
}

function peel(S, snakes, rng, spec) {
  const lane = makeLaneCache(S);
  const occ = new Int32Array(S.N).fill(-1);
  const arrows = [];
  const repairs = { flip: 0, split: 0, stub: 0, drop: 0 };

  const laneClear = (c, d) => {
    if (d < 0) return false;
    const L = lane(c, d);
    if (!L.exit) return false;
    for (const x of L.cells) if (occ[x] !== -1) return false;
    return true;
  };
  const orientOptions = (cells) => {
    const out = [];
    if (cells.length === 1) {
      for (let d = 0; d < 4; d++) {
        const L = lane(cells[0], d);
        if (L.exit) out.push({ cells, dir: d, len: L.cells.length });
      }
      return out;
    }
    for (const seq of [cells, cells.slice().reverse()]) {
      const d = headDir(S, seq);
      if (d < 0) continue;
      const L = lane(seq[seq.length - 1], d);
      if (L.exit) out.push({ cells: seq, dir: d, len: L.cells.length });
    }
    return out;
  };
  const chooseOrientation = (cells) => {
    const opts = orientOptions(cells);
    if (!opts.length) return { cells, dir: cells.length > 1 ? headDir(S, cells) : 0 };
    if (opts.length === 1) return opts[0];
    if (rng() < spec.outward) {
      let best = opts[0];
      for (const o of opts) if (o.len < best.len) best = o;
      return best;
    }
    let worst = opts[0];
    for (const o of opts) if (o.len > worst.len) worst = o;
    return worst;
  };
  const add = (o) => {
    const a = { id: arrows.length, cells: o.cells, dir: o.dir, alive: true, removal: -1 };
    arrows.push(a);
    for (const c of a.cells) occ[c] = a.id;
    return a;
  };
  const retire = (a) => {
    a.alive = false;
    for (const c of a.cells) if (occ[c] === a.id) occ[c] = -1;
  };
  const isFree = (a) => laneClear(a.cells[a.cells.length - 1], a.dir);

  for (const sn of snakes) add(chooseOrientation(sn));

  let rank = 0;
  let live = arrows.slice();
  const waves = [];
  let guard = 0;
  while (live.length && guard++ < 20000) {
    const free = live.filter(isFree);
    if (free.length) {
      waves.push(free.length);
      for (const a of free) {
        a.removal = rank++;
        retire(a);
      }
      live = live.filter((a) => a.alive);
      continue;
    }
    // Stuck. Try the gentlest repair first.
    const stuck = shuffle(live.slice(), rng);
    let fixed = false;
    // a) turn an arrow around
    for (const a of stuck) {
      if (a.cells.length < 2) continue;
      const rev = a.cells.slice().reverse();
      const d = headDir(S, rev);
      if (laneClear(rev[rev.length - 1], d)) {
        a.cells = rev;
        a.dir = d;
        repairs.flip++;
        fixed = true;
        break;
      }
    }
    if (fixed) continue;
    // b) split an arrow in two so one piece (2+ cells) can leave
    let bestSplit = null;
    for (const a of stuck) {
      const n = a.cells.length;
      if (n < 3) continue;
      for (let k = 1; k < n; k++) {
        const P = a.cells.slice(0, k);
        const Q = a.cells.slice(k);
        const pieces = [
          { seq: P, other: Q },
          { seq: P.slice().reverse(), other: Q },
          { seq: Q, other: P },
          { seq: Q.slice().reverse(), other: P },
        ];
        for (const pc of pieces) {
          const seq = pc.seq;
          if (seq.length < 2) continue;
          const d = headDir(S, seq);
          if (!laneClear(seq[seq.length - 1], d)) continue;
          const score = Math.min(P.length, Q.length) + rng() * 0.5;
          if (!bestSplit || score > bestSplit.score) bestSplit = { a, seq, d, other: pc.other, score };
        }
      }
      if (bestSplit && bestSplit.score >= 3) break;
    }
    if (bestSplit) {
      const { a, seq, d, other } = bestSplit;
      retire(a);
      a.removal = -2; // replaced
      add({ cells: seq, dir: d });
      add(chooseOrientation(other));
      live = arrows.filter((x) => x.alive);
      repairs.split++;
      continue;
    }
    // c) cut a one-cell stub that can leave
    let stub = null;
    for (const a of stuck) {
      for (let i = 0; i < a.cells.length && !stub; i++) {
        const c = a.cells[i];
        for (const d of shuffle([0, 1, 2, 3], rng)) {
          if (laneClear(c, d)) {
            stub = { a, i, d };
            break;
          }
        }
      }
      if (stub) break;
    }
    if (stub) {
      const { a, i, d } = stub;
      const pre = a.cells.slice(0, i);
      const post = a.cells.slice(i + 1);
      retire(a);
      a.removal = -2;
      add({ cells: [a.cells[i]], dir: d });
      if (pre.length) add(chooseOrientation(pre));
      if (post.length) add(chooseOrientation(post));
      live = arrows.filter((x) => x.alive);
      repairs.stub++;
      continue;
    }
    // d) nothing here can ever leave (walls all round): leave a gap.
    let small = stuck[0];
    for (const a of stuck) if (a.cells.length < small.cells.length) small = a;
    retire(small);
    small.removal = -3;
    live = arrows.filter((x) => x.alive);
    repairs.drop++;
  }
  return { arrows: arrows.filter((a) => a.removal >= 0), repairs, waves, lane };
}

// --- level ------------------------------------------------------------------

export function generateLevel(difficulty, level, opts = {}) {
  const spec = specFor(difficulty, level);
  if (opts.g) spec.g = opts.g;
  const rng = mulberry32(hashSeed('facet9|' + difficulty + '|' + level));
  const shape = shapeNameFor(level, spec.phaseIndex, rng);
  const voxels = SHAPES[shape].map(([x, y, z]) => ({ x, y, z }));
  const g = cellsPerEdge(shape, spec.g);
  const S = buildSurface(voxels, g);
  const snakes = tile(S, rng, spec);
  const { arrows: raw, repairs, waves, lane } = peel(S, snakes, rng, spec);
  raw.sort((a, b) => a.removal - b.removal);
  const arrows = raw.map((a, i) => {
    const head = a.cells[a.cells.length - 1];
    const L = lane(head, a.dir);
    let cross = false;
    for (const c of a.cells) if (S.nd[c] !== S.nd[head]) cross = true;
    return { id: i, cells: a.cells, dir: a.dir, lane: L.cells, removal: i, cross, gone: false };
  });
  let covered = 0;
  for (const a of arrows) covered += a.cells.length;
  return {
    difficulty,
    level,
    phase: spec.phase,
    phaseIndex: spec.phaseIndex,
    shape,
    g,
    surface: S,
    arrows,
    lives: spec.lives,
    cellCount: S.N,
    covered,
    repairs,
    waves,
  };
}

// --- shared rules -----------------------------------------------------------

export function occupancy(puzzle) {
  const occ = new Int32Array(puzzle.surface.N).fill(-1);
  for (const a of puzzle.arrows) if (!a.gone) for (const c of a.cells) occ[c] = a.id;
  return occ;
}

// First arrow standing in this arrow's lane, and how many clear cells lie
// before it. blocker -1 means the way out is clear.
export function firstBlocker(arrow, occ) {
  for (let i = 0; i < arrow.lane.length; i++) {
    const id = occ[arrow.lane[i]];
    if (id !== -1 && id !== arrow.id) return { blocker: id, steps: i };
  }
  return { blocker: -1, steps: arrow.lane.length };
}

// A player who only ever taps random free arrows must always finish.
export function greedyClear(puzzle, seed) {
  const rng = mulberry32(seed >>> 0);
  const occ = new Int32Array(puzzle.surface.N).fill(-1);
  for (const a of puzzle.arrows) for (const c of a.cells) occ[c] = a.id;
  const alive = new Set(puzzle.arrows.map((a) => a.id));
  let freeSum = 0;
  let freeMin = Infinity;
  let steps = 0;
  while (alive.size) {
    const free = [];
    for (const id of alive) {
      const a = puzzle.arrows[id];
      if (firstBlocker(a, occ).blocker === -1) free.push(a);
    }
    if (!free.length) return { ok: false, left: alive.size };
    if (alive.size >= 4) {
      freeSum += free.length;
      freeMin = Math.min(freeMin, free.length);
      steps++;
    }
    const pick = free[(rng() * free.length) | 0];
    alive.delete(pick.id);
    for (const c of pick.cells) occ[c] = -1;
  }
  return { ok: true, left: 0, freeAvg: steps ? freeSum / steps : 0, freeMin: freeMin === Infinity ? 0 : freeMin };
}

// Largest connected empty region (in cells) at level start.
export function largestGap(puzzle) {
  const S = puzzle.surface;
  const occ = occupancy(puzzle);
  const seen = new Uint8Array(S.N);
  let best = 0;
  for (let c = 0; c < S.N; c++) {
    if (occ[c] !== -1 || seen[c]) continue;
    let size = 0;
    const stack = [c];
    seen[c] = 1;
    while (stack.length) {
      const x = stack.pop();
      size++;
      for (let d = 0; d < 4; d++) {
        const nb = S.nbr[x * 4 + d];
        if (nb < 0 || seen[nb] || occ[nb] !== -1) continue;
        seen[nb] = 1;
        stack.push(nb);
      }
    }
    best = Math.max(best, size);
  }
  return best;
}

export function analyze(puzzle) {
  const lengths = puzzle.arrows.map((a) => a.cells.length);
  const n = lengths.length;
  const play = greedyClear(puzzle, 7);
  return {
    arrows: n,
    coverage: puzzle.covered / puzzle.cellCount,
    gap: largestGap(puzzle),
    avgLen: lengths.reduce((s, x) => s + x, 0) / n,
    long: lengths.filter((x) => x >= 8).length / n,
    maxLen: Math.max(...lengths),
    singles: lengths.filter((x) => x === 1).length / n,
    cross: puzzle.arrows.filter((a) => a.cross).length / n,
    freeAvg: play.freeAvg,
    freeMin: play.freeMin,
    solvable: play.ok,
  };
}
