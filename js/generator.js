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

// --- arrows must point away from themselves -----------------------------------
//
// An arrow's nose has to lead out of its own body: its way out may not run
// over any of its own cells (it would hit itself), and the nose may not sit
// inside its own coil, walled in by its own body on both sides.
export function selfTangled(S, cells, dir, lane = (c, d) => laneOf(S, c, d)) {
  if (dir < 0) return true;
  const head = cells[cells.length - 1];
  const body = new Set(cells);
  if (lane(head, dir).cells.some((c) => body.has(c))) return true;
  if (cells.length < 4) return false;
  const hits = (d) => lane(head, d).cells.some((c) => body.has(c));
  return hits(dir ^ 2) && hits(dir ^ 3);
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
  const own = new Int32Array(S.N).fill(-1); // every arrow still in the level
  const arrows = [];
  const repairs = { flip: 0, split: 0, stub: 0, drop: 0 };
  // Would this orientation sit nose to nose with an arrow across an edge?
  const faces = (cells, dir, self) => {
    const A = exitInfo(S, lane, cells, dir);
    if (!A || A.len > FACE_NEAR) return false;
    const seen = new Set([A.x]);
    let ring = [A.x];
    const owners = new Set();
    for (let r = 0; r <= FACE_NEAR + 1; r++) {
      const next = [];
      for (const c of ring) {
        if (own[c] !== -1 && own[c] !== self) owners.add(own[c]);
        for (let k = 0; k < 4; k++) {
          if (S.kind[c * 4 + k] !== 0) continue;
          const nb = S.nbr[c * 4 + k];
          if (!seen.has(nb)) {
            seen.add(nb);
            next.push(nb);
          }
        }
      }
      ring = next;
    }
    for (const id of owners) {
      const b = arrows[id];
      if (facingInfo(S, A, exitInfo(S, lane, b.cells, b.dir))) return true;
    }
    return false;
  };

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
      if (L.exit && !selfTangled(S, seq, d, lane)) out.push({ cells: seq, dir: d, len: L.cells.length });
    }
    return out;
  };
  const chooseOrientation = (cells) => {
    let opts = orientOptions(cells);
    const calm = opts.filter((o) => !faces(o.cells, o.dir, -1));
    if (calm.length) opts = calm;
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
    for (const c of a.cells) {
      occ[c] = a.id;
      own[c] = a.id;
    }
    return a;
  };
  const retire = (a) => {
    a.alive = false;
    for (const c of a.cells) if (occ[c] === a.id) occ[c] = -1;
  };
  const discard = (a) => {
    for (const c of a.cells) if (own[c] === a.id) own[c] = -1;
  };
  const isFree = (a) => !selfTangled(S, a.cells, a.dir, lane) && laneClear(a.cells[a.cells.length - 1], a.dir);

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
    for (const calmOnly of [true, false]) {
    for (const a of stuck) {
      if (a.cells.length < 2) continue;
      const rev = a.cells.slice().reverse();
      const d = headDir(S, rev);
      if (calmOnly && faces(rev, d, a.id)) continue;
      if (laneClear(rev[rev.length - 1], d) && !selfTangled(S, rev, d, lane)) {
        a.cells = rev;
        a.dir = d;
        repairs.flip++;
        fixed = true;
        break;
      }
    }
    if (fixed) break;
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
          if (!laneClear(seq[seq.length - 1], d) || selfTangled(S, seq, d, lane)) continue;
          const score = Math.min(P.length, Q.length) + rng() * 0.5;
          if (!bestSplit || score > bestSplit.score) bestSplit = { a, seq, d, other: pc.other, score };
        }
      }
      if (bestSplit && bestSplit.score >= 3) break;
    }
    if (bestSplit) {
      const { a, seq, d, other } = bestSplit;
      retire(a);
      discard(a);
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
      discard(a);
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
    discard(small);
    small.removal = -3;
    live = arrows.filter((x) => x.alive);
    repairs.drop++;
  }
  return { arrows: arrows.filter((a) => a.removal >= 0), repairs, waves, lane };
}

// --- 3. no head-on pairs across an edge ----------------------------------------
//
// Two arrows on neighbouring faces that both point at the same edge, nose to
// nose, look like they block each other for good, even though each one just
// flies off the shape. Turn one of them so a level never shows that.

const FACE_NEAR = 2; // both noses this close to the edge (cells)

function exitInfo(S, lane, cells, dir) {
  const head = cells[cells.length - 1];
  const L = lane(head, dir);
  const e = L.cells.length ? L.cells[L.cells.length - 1] : head;
  if (S.kind[e * 4 + dir] !== 1) return null;
  return { e, x: S.nbr[e * 4 + dir], len: L.cells.length };
}

function facingInfo(S, A, B) {
  if (!A || !B || A.len > FACE_NEAR || B.len > FACE_NEAR) return false;
  if (S.nd[B.e] !== S.nd[A.x] || S.nd[A.e] !== S.nd[B.x]) return false;
  const near = 1.6 * S.s;
  return cellDist(S, B.e, A.x) <= near && cellDist(S, A.e, B.x) <= near;
}

export function facingPairs(S, list, lane) {
  const info = list.map((a) => exitInfo(S, lane, a.cells, a.dir));
  const pairs = [];
  for (let i = 0; i < list.length; i++) {
    if (!info[i] || info[i].len > FACE_NEAR) continue;
    for (let j = i + 1; j < list.length; j++) {
      if (facingInfo(S, info[i], info[j])) pairs.push([list[i], list[j]]);
    }
  }
  return pairs;
}

function cellDist(S, a, b) {
  const dx = S.pos[a * 3] - S.pos[b * 3];
  const dy = S.pos[a * 3 + 1] - S.pos[b * 3 + 1];
  const dz = S.pos[a * 3 + 2] - S.pos[b * 3 + 2];
  return Math.hypot(dx, dy, dz);
}

// Clear the board with the game's own rule (a lane must be empty and end at
// an edge). Returns arrows in a valid removal order, or null if stuck.
export function clearOrder(S, list, lane) {
  const n = list.length;
  const occ = new Int32Array(S.N).fill(-1);
  for (let i = 0; i < n; i++) for (const c of list[i].cells) occ[c] = i;
  const need = new Int32Array(n);
  const unblocks = Array.from({ length: n }, () => []);
  const queue = [];
  for (let i = 0; i < n; i++) {
    const a = list[i];
    const L = lane(a.cells[a.cells.length - 1], a.dir);
    if (!L.exit || selfTangled(S, a.cells, a.dir, lane)) {
      need[i] = -1;
      continue;
    }
    const by = new Set();
    for (const c of L.cells) if (occ[c] !== -1) by.add(occ[c]);
    need[i] = by.size;
    for (const j of by) unblocks[j].push(i);
    if (!by.size) queue.push(i);
  }
  const order = [];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    order.push(list[i]);
    for (const k of unblocks[i]) if (--need[k] === 0) queue.push(k);
  }
  return order.length === n ? order : null;
}

function untangleFacing(S, peeled, lane, rng, repairs) {
  let list = peeled.slice().sort((a, b) => a.removal - b.removal).map((a) => ({ cells: a.cells, dir: a.dir }));
  repairs.unface = 0;
  repairs.unfaceFail = 0;
  const involved = (cand, others) => {
    const A = exitInfo(S, lane, cand.cells, cand.dir);
    if (!A || A.len > FACE_NEAR) return false;
    for (const o of others) if (o !== cand && facingInfo(S, A, exitInfo(S, lane, o.cells, o.dir))) return true;
    return false;
  };
  // Fixes for one arrow, gentlest first: turn it round, split its nose off,
  // leave its nose cell empty, and last of all take the arrow out.
  const tiersFor = (a) => {
    const turn = [];
    const split = [];
    const trim = [];
    if (a.cells.length === 1) {
      for (let d = 0; d < 4; d++) if (d !== a.dir && lane(a.cells[0], d).exit) turn.push([{ cells: a.cells, dir: d }]);
    } else {
      const rev = a.cells.slice().reverse();
      const d = headDir(S, rev);
      if (d >= 0 && lane(rev[rev.length - 1], d).exit && !selfTangled(S, rev, d, lane)) turn.push([{ cells: rev, dir: d }]);
      const body = a.cells.slice(0, -1);
      const nose = a.cells[a.cells.length - 1];
      const bodyOpts = [];
      if (body.length === 1) {
        for (let k = 0; k < 4; k++) if (lane(body[0], k).exit) bodyOpts.push({ cells: body, dir: k });
      } else {
        for (const seq of [body, body.slice().reverse()]) {
          const k = headDir(S, seq);
          if (k >= 0 && lane(seq[seq.length - 1], k).exit && !selfTangled(S, seq, k, lane)) bodyOpts.push({ cells: seq, dir: k });
        }
      }
      for (const bo of bodyOpts) {
        for (let k = 0; k < 4; k++) if (k !== a.dir && lane(nose, k).exit) split.push([bo, { cells: [nose], dir: k }]);
        trim.push([bo]);
      }
    }
    return [shuffle(turn, rng), shuffle(split, rng), shuffle(trim, rng), [[]]];
  };
  // Put one-cell arrows back into cells a fix left empty, where they fit.
  const refill = (cells, cur) => {
    for (const c of cells) {
      let placed = false;
      // first, grow a neighbour's tail into the cell
      for (let k = 0; k < 4 && !placed; k++) {
        if (S.kind[c * 4 + k] === 2) continue;
        const nb = S.nbr[c * 4 + k];
        const j = cur.findIndex((x) => x.cells[0] === nb && x.cells.length < 12);
        if (j < 0 || S.kind[nb * 4 + (S.arrive[c * 4 + k] ^ 1)] === 2) continue;
        if (cur[j].cells.length === 1) continue;
        const grown = { cells: [c, ...cur[j].cells], dir: cur[j].dir };
        if (selfTangled(S, grown.cells, grown.dir, lane)) continue;
        const next = cur.slice();
        next[j] = grown;
        const order = clearOrder(S, next, lane);
        if (!order) continue;
        cur = order;
        placed = true;
        repairs.refill = (repairs.refill || 0) + 1;
      }
      if (placed) continue;
      for (const d of shuffle([0, 1, 2, 3], rng)) {
        if (!lane(c, d).exit) continue;
        const r = { cells: [c], dir: d };
        const next = cur.concat([r]);
        if (involved(r, next)) continue;
        const order = clearOrder(S, next, lane);
        if (!order) continue;
        cur = order;
        repairs.refill = (repairs.refill || 0) + 1;
        break;
      }
    }
    return cur;
  };
  const stuck = new Set();
  for (let guard = 0; guard < 400; guard++) {
    const pairs = facingPairs(S, list, lane).filter(([p, q]) => !(stuck.has(p) && stuck.has(q)));
    if (!pairs.length) break;
    const [p, q] = pairs[0];
    // Change the shorter one when it comes to cutting.
    const both = p.cells.length <= q.cells.length ? [p, q] : [q, p];
    const tiers = both.map(tiersFor);
    // Turning or splitting: try first the fixes that leave the new pieces
    // free from the start, so the level doesn't get harder than planned.
    const occ = new Int32Array(S.N).fill(-1);
    list.forEach((x, i) => {
      for (const c of x.cells) occ[c] = i;
    });
    const freeNow = (a, rep) => {
      const ai = list.indexOf(a);
      let f = 0;
      for (const r of rep) {
        const L = lane(r.cells[r.cells.length - 1], r.dir);
        if (L.exit && L.cells.every((c) => occ[c] === -1 || (occ[c] === ai && !rep.some((x) => x.cells.includes(c))))) f++;
      }
      return f;
    };
    const plans = [];
    for (let w = 0; w < 2; w++)
      for (let t = 0; t < 2; t++)
        for (const rep of tiers[w][t]) plans.push({ t, a: both[w], rep, f: freeNow(both[w], rep) });
    plans.sort((x, y) => y.f - x.f || x.t - y.t);
    const steps = [plans];
    for (let t = 2; t < 4; t++) steps.push([0, 1].flatMap((w) => tiers[w][t].map((rep) => ({ t, a: both[w], rep }))));
    let done = false;
    for (const step of steps) {
      for (const { t, a, rep } of step) {
        const next = list.filter((x) => x !== a).concat(rep);
        if (rep.some((r) => involved(r, next))) continue;
        const order = clearOrder(S, next, lane);
        if (!order) continue;
        list = order;
        if (t >= 2) list = refill(a.cells.filter((c) => !rep.some((r) => r.cells.includes(c))), list);
        done = true;
        repairs.unface++;
        if (t === 2) repairs.unfaceTrim = (repairs.unfaceTrim || 0) + 1;
        if (t === 3) repairs.unfaceDrop = (repairs.unfaceDrop || 0) + 1;
        break;
      }
      if (done) break;
    }
    if (!done) {
      repairs.unfaceFail++;
      stuck.add(p);
      stuck.add(q);
    }
  }
  return list;
}

// --- level ------------------------------------------------------------------

export function generateLevel(difficulty, level, opts = {}) {
  const spec = specFor(difficulty, level);
  if (opts.g) spec.g = opts.g;
  const seed = 'facet9|' + difficulty + '|' + level;
  let rng = mulberry32(hashSeed(seed));
  const shape = shapeNameFor(level, spec.phaseIndex, rng);
  const voxels = SHAPES[shape].map(([x, y, z]) => ({ x, y, z }));
  const g = cellsPerEdge(shape, spec.g);
  const S = buildSurface(voxels, g);
  // Build the board; if fixing head-on pairs left a hole bigger than a few
  // cells, start again from a new seed (same shape and size).
  let best = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) rng = mulberry32(hashSeed(seed + '|' + attempt));
    const snakes = tile(S, rng, spec);
    const { arrows: peeled, repairs, lane } = peel(S, snakes, rng, spec);
    const raw = untangleFacing(S, peeled, lane, rng, repairs);
    const gap = gapOf(S, raw);
    if (!best || gap < best.gap) best = { raw, repairs, lane, gap };
    if (gap <= 3) break;
  }
  const { raw, repairs, lane } = best;
  const waves = clearRounds(S, raw, lane);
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

function gapOf(S, list) {
  const occ = new Int32Array(S.N).fill(-1);
  list.forEach((a, i) => {
    for (const c of a.cells) occ[c] = i;
  });
  return largestGap({ surface: S, arrows: [], occ });
}

// How many arrows come free in each round when every free arrow is fired.
function clearRounds(S, list, lane) {
  const occ = new Int32Array(S.N).fill(-1);
  list.forEach((a, i) => {
    for (const c of a.cells) occ[c] = i;
  });
  const alive = new Set(list.map((_, i) => i));
  const rounds = [];
  while (alive.size) {
    const free = [];
    for (const i of alive) {
      const a = list[i];
      const L = lane(a.cells[a.cells.length - 1], a.dir);
      if (L.exit && L.cells.every((c) => occ[c] === -1)) free.push(i);
    }
    if (!free.length) break;
    rounds.push(free.length);
    for (const i of free) {
      alive.delete(i);
      for (const c of list[i].cells) occ[c] = -1;
    }
  }
  return rounds;
}

// --- shared rules -----------------------------------------------------------

export function occupancy(puzzle) {
  const occ = new Int32Array(puzzle.surface.N).fill(-1);
  for (const a of puzzle.arrows) if (!a.gone) for (const c of a.cells) occ[c] = a.id;
  return occ;
}

// First arrow standing in this arrow's lane, and how many clear cells lie
// before it. blocker -1 means the way out is clear. The arrow's own body
// counts too: an arrow whose way out runs over itself is never free.
export function firstBlocker(arrow, occ) {
  for (let i = 0; i < arrow.lane.length; i++) {
    const id = occ[arrow.lane[i]];
    if (id !== -1) return { blocker: id, steps: i };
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
  const occ = puzzle.occ || occupancy(puzzle);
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
