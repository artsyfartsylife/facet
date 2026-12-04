// Casual solvable generator.
//
// Every puzzle is built by peeling: a cube only earns its true exit arrow
// once that ray is already clear, so the recorded order always solves.
// Removing cubes only opens rays, so any other clear arrow (a decoy that
// happens to be free, or a true arrow taken early) leaves a still-solvable
// board. Difficulty is a 5-level wave — relax, build, harder, peak, reset —
// with the baseline creeping up. We keep a wide pool of obvious exits so the
// player is never funneled down a single path. Decoys are blocked along that
// solution, so they bump if you tap them, and they stay a minority on Easy.

import { hashSeed, mulberry32 } from './rng.js';
import { DIR_NAMES, DIR_VEC, VIEW, idx, perpDirs } from './constants.js';
import { makeShape } from './shapes.js';

const PHASES = ['relax', 'build', 'harder', 'peak', 'reset'];

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function waveFor(level) {
  const phaseIndex = (level - 1) % 5;
  const cycle = Math.floor((level - 1) / 5);
  const creep = clamp(cycle / 10, 0, 1);
  return { phaseIndex, phase: PHASES[phaseIndex], cycle, creep };
}

export function specFor(difficulty, level) {
  const wave = waveFor(level);
  const { phaseIndex, creep } = wave;
  const t = clamp((level - 1) / 28, 0, 1);
  let base = lerp(80, 200, t);
  if (level > 29) base = lerp(200, 214, clamp((level - 29) / 24, 0, 1));
  const waveMul = [0.92, 1, 1.06, 1.12, 0.9][phaseIndex];
  const diffMul = difficulty === 'easy' ? 0.94 : difficulty === 'medium' ? 1.06 : 1.16;
  const target = clamp(Math.round(base * waveMul * diffMul), 60, 220);

  // Open-move bands sit inside the casual ranges and dip toward the peak.
  const bands = {
    easy: {
      target: [14, 12, 11, 9, 13],
      min: [12, 10, 9, 8, 11],
      max: [15, 14, 13, 11, 15],
    },
    medium: {
      target: [10, 8, 7, 6, 9],
      min: [8, 7, 6, 6, 7],
      max: [10, 10, 9, 8, 10],
    },
    hard: {
      target: [7, 6, 5, 4, 6],
      min: [5, 5, 4, 4, 5],
      max: [7, 7, 6, 6, 7],
    },
  }[difficulty];
  const shift = creep >= 0.75 ? 1 : 0;
  const floor = difficulty === 'easy' ? 8 : difficulty === 'medium' ? 6 : 4;
  const openTarget = Math.max(floor, bands.target[phaseIndex] - shift);
  const openMin = Math.max(floor - (difficulty === 'hard' ? 1 : 0), bands.min[phaseIndex] - shift);
  const openMax = bands.max[phaseIndex];

  const decoyBase = {
    easy: [0.14, 0.2, 0.28, 0.36, 0.16],
    medium: [0.34, 0.42, 0.5, 0.58, 0.36],
    hard: [0.52, 0.62, 0.72, 0.8, 0.55],
  }[difficulty][phaseIndex];
  const decoyRate = clamp(decoyBase + creep * 0.04, 0.08, 0.85);

  const lives = difficulty === 'easy' ? null : difficulty === 'medium' ? 5 : 3;
  const size = target <= 108 ? 5 : target <= 176 ? 6 : 7;

  return {
    difficulty,
    level,
    ...wave,
    size,
    target,
    lives,
    openTarget,
    openMin,
    openMax,
    decoyRate,
    // A second decoy (3 arrowed faces) is uncommon, and mostly a Hard peak thing.
    secondDecoyChance: difficulty === 'hard' ? 0.22 + phaseIndex * 0.02 : difficulty === 'medium' ? 0.08 : 0.02,
    trapLookChance: difficulty === 'easy' ? 0.35 : difficulty === 'medium' ? 0.55 : 0.72,
    noise: 1.1,
    attempts: difficulty === 'hard' ? 5 : 4,
  };
}

export function raycast(occ, S, x, y, z, dir) {
  const v = DIR_VEC[dir];
  let cx = x + v[0];
  let cy = y + v[1];
  let cz = z + v[2];
  let gap = 0;
  while (cx >= 0 && cy >= 0 && cz >= 0 && cx < S && cy < S && cz < S) {
    if (occ[idx(cx, cy, cz, S)]) return { clear: false, gap, bx: cx, by: cy, bz: cz };
    gap++;
    cx += v[0];
    cy += v[1];
    cz += v[2];
  }
  return { clear: true, gap, bx: -1, by: -1, bz: -1 };
}

function outwardScore(c, dir, S) {
  const v = DIR_VEC[dir];
  const cx = c.x - (S - 1) / 2;
  const cy = c.y - (S - 1) / 2;
  const cz = c.z - (S - 1) / 2;
  return cx * v[0] + cy * v[1] + cz * v[2];
}

function viewDot(dir) {
  const v = DIR_VEC[dir];
  return v[0] * VIEW[0] + v[1] * VIEW[1] + v[2] * VIEW[2];
}

function construct(cells, S, rng, params) {
  const n = cells.length;
  const occ = new Uint8Array(S * S * S);
  const cellIndex = new Int32Array(S * S * S);
  cellIndex.fill(-1);
  for (let i = 0; i < n; i++) {
    const c = cells[i];
    const id = idx(c.x, c.y, c.z, S);
    occ[id] = 1;
    cellIndex[id] = i;
  }

  const solDir = new Int16Array(n);
  solDir.fill(-1);
  const plannedDir = new Int16Array(n);
  plannedDir.fill(-1);
  const depth = new Int16Array(n);
  const assigned = new Uint8Array(n);
  const clearSince = new Int16Array(n * 6);
  clearSince.fill(-1);

  function isClear(ci, dir) {
    const c = cells[ci];
    return raycast(occ, S, c.x, c.y, c.z, dir).clear;
  }

  for (let ci = 0; ci < n; ci++) {
    for (let d = 0; d < 6; d++) {
      if (isClear(ci, d)) clearSince[ci * 6 + d] = 0;
    }
  }

  // Who becomes free if `ci` leaves? Only the nearest cube on each axis,
  // and only when the rest of that ray is empty once `ci` is gone.
  function unlocksOf(ci) {
    const gained = [];
    const c = cells[ci];
    const id = idx(c.x, c.y, c.z, S);
    occ[id] = 0;
    for (let d = 0; d < 6; d++) {
      const v = DIR_VEC[d];
      let x = c.x + v[0];
      let y = c.y + v[1];
      let z = c.z + v[2];
      let gap = 0;
      let found = -1;
      while (x >= 0 && y >= 0 && z >= 0 && x < S && y < S && z < S) {
        const id2 = idx(x, y, z, S);
        if (occ[id2]) {
          found = cellIndex[id2];
          break;
        }
        gap++;
        x += v[0];
        y += v[1];
        z += v[2];
      }
      if (found >= 0 && !assigned[found]) {
        const openDir = d ^ 1;
        const jc = cells[found];
        if (raycast(occ, S, jc.x, jc.y, jc.z, openDir).clear) {
          gained.push({
            ci: found,
            dir: openDir,
            chain: (depth[ci] || 1) + 1,
            gap,
          });
        }
      }
    }
    occ[id] = 1;
    return gained;
  }

  function lineRun(ci, dir) {
    let best = 1;
    const c0 = cells[ci];
    for (let axis = 0; axis < 3; axis++) {
      let run = 1;
      for (const sign of [-1, 1]) {
        let x = c0.x;
        let y = c0.y;
        let z = c0.z;
        while (true) {
          if (axis === 0) x += sign;
          else if (axis === 1) y += sign;
          else z += sign;
          if (x < 0 || y < 0 || z < 0 || x >= S || y >= S || z >= S) break;
          const j = cellIndex[idx(x, y, z, S)];
          if (j < 0 || plannedDir[j] !== dir) break;
          run++;
        }
      }
      if (run > best) best = run;
    }
    return best;
  }

  const pool = [];
  function addPool(ci, dir, chain) {
    assigned[ci] = 1;
    plannedDir[ci] = dir;
    depth[ci] = chain;
    pool.push({ ci, dir });
  }

  const dirCount = [0, 0, 0, 0, 0, 0];
  const opening = [];
  for (let ci = 0; ci < n; ci++) {
    let bestDir = -1;
    let bestS = -1e9;
    for (let d = 0; d < 6; d++) {
      if (clearSince[ci * 6 + d] < 0) continue;
      const s = outwardScore(cells[ci], d, S) * 2 + viewDot(d) * 0.35 + rng() * 0.5;
      if (s > bestS) {
        bestS = s;
        bestDir = d;
      }
    }
    if (bestDir < 0) continue;
    const u = unlocksOf(ci);
    opening.push({ ci, dir: bestDir, unlocks: u.length, score: u.length * 3 + bestS });
  }
  opening.sort((a, b) => b.score - a.score || a.ci - b.ci);

  function tryAddOpening(allowRun) {
    for (const o of opening) {
      if (pool.length >= params.openTarget) break;
      if (assigned[o.ci]) continue;
      // Re-pick the direction to spread arrows around, still preferring outward.
      let bestDir = o.dir;
      let bestS = -1e9;
      for (let d = 0; d < 6; d++) {
        if (clearSince[o.ci * 6 + d] < 0) continue;
        let s = outwardScore(cells[o.ci], d, S) * 2 - dirCount[d] * 1.7 + rng() * 0.4;
        if (!allowRun && lineRun(o.ci, d) >= 4) s -= 6;
        if (s > bestS) {
          bestS = s;
          bestDir = d;
        }
      }
      if (!allowRun && lineRun(o.ci, bestDir) >= 5 && pool.length >= params.openMin) continue;
      addPool(o.ci, bestDir, 1);
      dirCount[bestDir]++;
    }
  }
  tryAddOpening(false);
  if (pool.length < params.openMin) tryAddOpening(true);

  const order = [];
  let step = 0;
  let guard = n + 2;
  while (order.length < n && guard-- > 0) {
    if (pool.length === 0) {
      let found = null;
      let foundSince = -1;
      for (let ci = 0; ci < n; ci++) {
        if (assigned[ci]) continue;
        for (let d = 0; d < 6; d++) {
          const since = clearSince[ci * 6 + d];
          if (since < 0) continue;
          if (!isClear(ci, d)) continue;
          if (since >= foundSince) {
            foundSince = since;
            found = { ci, dir: d };
          }
        }
      }
      if (!found) return null;
      addPool(found.ci, found.dir, 1);
    }

    const desired = Math.max(0, params.openTarget - (pool.length - 1));
    let best = null;
    let bestScore = -1e18;
    for (let pi = 0; pi < pool.length; pi++) {
      const p = pool[pi];
      const gained = unlocksOf(p.ci);
      // Prefer freeing a cube that was touching the blocker, so its arrow
      // visibly pointed into that neighbor a moment ago.
      const touching = gained.filter((g) => g.gap === 0).length;
      let score = -Math.abs(gained.length - desired) * 5;
      score += Math.min(gained.length, params.openMax) * 1.2;
      score += touching * 0.8;
      score -= lineRun(p.ci, p.dir) > 3 ? 2 : 0;
      score += rng() * params.noise;
      if (score > bestScore) {
        bestScore = score;
        best = { p, gained };
      }
    }

    const { p, gained } = best;
    solDir[p.ci] = p.dir;
    order.push(p.ci);
    const c = cells[p.ci];
    occ[idx(c.x, c.y, c.z, S)] = 0;
    const pix = pool.findIndex((q) => q.ci === p.ci);
    pool.splice(pix, 1);
    step++;

    for (const g of gained) {
      const k = g.ci * 6 + g.dir;
      if (clearSince[k] < 0) clearSince[k] = step;
    }

    const sorted = gained.slice().sort((a, b) => {
      if ((a.gap === 0) !== (b.gap === 0)) return a.gap === 0 ? -1 : 1;
      if (lineRun(a.ci, a.dir) !== lineRun(b.ci, b.dir)) return lineRun(a.ci, a.dir) - lineRun(b.ci, b.dir);
      return rng() - 0.5;
    });

    const want = Math.max(0, params.openTarget - pool.length);
    const cap = Math.max(0, params.openMax - pool.length);
    let added = 0;
    for (const g of sorted) {
      if (added >= cap) break;
      if (added >= want && pool.length >= params.openMin) break;
      if (assigned[g.ci]) continue;
      if (lineRun(g.ci, g.dir) >= 4 && pool.length >= params.openMin) continue;
      addPool(g.ci, g.dir, g.chain);
      added++;
    }
    if (pool.length < params.openMin) {
      for (const g of sorted) {
        if (pool.length >= params.openMin) break;
        if (assigned[g.ci]) continue;
        addPool(g.ci, g.dir, g.chain);
      }
    }
    if (pool.length < Math.min(params.openMin, n - order.length)) {
      const stale = [];
      for (let ci = 0; ci < n; ci++) {
        if (assigned[ci]) continue;
        let bd = -1;
        let bs = -1;
        for (let d = 0; d < 6; d++) {
          const s = clearSince[ci * 6 + d];
          if (s > bs && isClear(ci, d)) {
            bs = s;
            bd = d;
          }
        }
        if (bd >= 0) stale.push({ ci, dir: bd, since: bs });
      }
      stale.sort((a, b) => b.since - a.since || a.ci - b.ci);
      for (const s of stale) {
        if (pool.length >= params.openTarget) break;
        if (pool.length >= params.openMin && s.since < step) break;
        addPool(s.ci, s.dir, depth[s.ci] || 1);
      }
    }
  }

  if (order.length !== n) return null;

  const arrows = assignArrows(cells, solDir, order, S, rng, params, occ);
  return { solDir, order, arrows, depth };
}

function exposed(occ, S, x, y, z, face) {
  const v = DIR_VEC[face];
  const nx = x + v[0];
  const ny = y + v[1];
  const nz = z + v[2];
  if (nx < 0 || ny < 0 || nz < 0 || nx >= S || ny >= S || nz >= S) return true;
  return !occ[idx(nx, ny, nz, S)];
}

function chooseFace(cell, dir, occ0, occ, S, rng) {
  const faces = perpDirs(dir);
  let best = faces[0];
  let bestS = -1e9;
  for (const f of faces) {
    let s = rng() * 0.55;
    if (exposed(occ0, S, cell.x, cell.y, cell.z, f)) s += 3.2;
    if (exposed(occ, S, cell.x, cell.y, cell.z, f)) s += 0.6;
    const dot = viewDot(f);
    if (dot > 0.15) s += 2.4 * dot;
    if (s > bestS) {
      bestS = s;
      best = f;
    }
  }
  return best;
}

function pickDecoyDir(cell, face, used, occ, S, rng, trapLookChance) {
  const options = [];
  for (const d of perpDirs(face)) {
    if (used.has(d)) continue;
    const hit = raycast(occ, S, cell.x, cell.y, cell.z, d);
    if (hit.clear) continue;
    options.push({ d, gap: hit.gap });
  }
  if (!options.length) return null;
  const wantLook = rng() < trapLookChance;
  options.sort((a, b) => {
    const af = a.gap >= 1 ? 1 : 0;
    const bf = b.gap >= 1 ? 1 : 0;
    if (wantLook && af !== bf) return bf - af;
    if (!wantLook && af !== bf) return af - bf;
    return rng() - 0.5;
  });
  return options[0].d;
}

function assignArrows(cells, solDir, order, S, rng, params) {
  const n = cells.length;
  const occ = new Uint8Array(S * S * S);
  const occ0 = new Uint8Array(S * S * S);
  for (const c of cells) {
    const id = idx(c.x, c.y, c.z, S);
    occ[id] = 1;
    occ0[id] = 1;
  }
  const arrows = Array.from({ length: n }, () => []);
  const want = Math.round(params.decoyRate * n);
  // Earlier cubes still have neighbors around, so a blocked decoy is easy to place.
  const early = order.slice();
  const decoySet = new Set();
  for (let i = 0; i < early.length && decoySet.size < want; i++) {
    const ci = early[i];
    const bias = 1 - i / n;
    if (rng() < 0.25 + bias * 0.9) decoySet.add(ci);
  }
  for (let i = 0; i < early.length && decoySet.size < want; i++) decoySet.add(early[i]);

  const facesAll = [0, 1, 2, 3, 4, 5];
  for (let s = 0; s < order.length; s++) {
    const ci = order[s];
    const d = solDir[ci];
    const cell = cells[ci];
    const face = chooseFace(cell, d, occ0, occ, S, rng);
    arrows[ci].push({ faceId: face, dirId: d, role: 'true' });
    if (decoySet.has(ci)) {
      const usedDirs = new Set([d]);
      const usedFaces = new Set([face]);
      const extras = rng() < params.secondDecoyChance ? 2 : 1;
      const faces = facesAll.slice();
      for (let i = faces.length - 1; i > 0; i--) {
        const j = (rng() * (i + 1)) | 0;
        const tmp = faces[i];
        faces[i] = faces[j];
        faces[j] = tmp;
      }
      let placed = 0;
      for (const f of faces) {
        if (placed >= extras) break;
        if (usedFaces.has(f)) continue;
        const dir = pickDecoyDir(cell, f, usedDirs, occ, S, rng, params.trapLookChance);
        if (dir == null) continue;
        arrows[ci].push({ faceId: f, dirId: dir, role: 'decoy' });
        usedDirs.add(dir);
        usedFaces.add(f);
        placed++;
      }
    }
    occ[idx(cell.x, cell.y, cell.z, S)] = 0;
  }
  return arrows;
}

function longestRun(cells, dirs, S) {
  const cellIndex = new Int32Array(S * S * S);
  cellIndex.fill(-1);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    cellIndex[idx(c.x, c.y, c.z, S)] = i;
  }
  let max = 1;
  for (let axis = 0; axis < 3; axis++) {
    const groups = new Map();
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const key = axis === 0 ? c.y + ',' + c.z : axis === 1 ? c.x + ',' + c.z : c.x + ',' + c.y;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = []));
      g.push(i);
    }
    for (const g of groups.values()) {
      g.sort((a, b) => {
        const ca = cells[a];
        const cb = cells[b];
        const va = axis === 0 ? ca.x : axis === 1 ? ca.y : ca.z;
        const vb = axis === 0 ? cb.x : axis === 1 ? cb.y : cb.z;
        return va - vb;
      });
      let run = 1;
      for (let i = 1; i < g.length; i++) {
        const pa = cells[g[i - 1]];
        const pb = cells[g[i]];
        const va = axis === 0 ? pa.x : axis === 1 ? pa.y : pa.z;
        const vb = axis === 0 ? pb.x : axis === 1 ? pb.y : pb.z;
        if (vb === va + 1 && dirs[g[i]] === dirs[g[i - 1]]) run++;
        else run = 1;
        if (run > max) max = run;
      }
    }
  }
  return max;
}

export function analyze(puzzle) {
  const S = puzzle.size;
  const blocks = puzzle.blocks;
  const n = blocks.length;
  const occ = new Uint8Array(S * S * S);
  for (const b of blocks) occ[idx(b.x, b.y, b.z, S)] = 1;

  const order = puzzle.solution;
  const openCounts = [];
  let openMin = Infinity;
  let openMax = 0;
  let openSum = 0;
  let considered = 0;
  let inBand = 0;
  const openMinBand = puzzle.openMin ?? 1;
  const openMaxBand = puzzle.openMax ?? 99;

  function countOpen() {
    let c = 0;
    for (let i = 0; i < n; i++) {
      if (!occ[idx(blocks[i].x, blocks[i].y, blocks[i].z, S)]) continue;
      const b = blocks[i];
      for (let a = 0; a < b.arrows.length; a++) {
        if (raycast(occ, S, b.x, b.y, b.z, b.arrows[a].dirId).clear) c++;
      }
    }
    return c;
  }

  let openMinMain = Infinity;
  for (let s = 0; s < order.length; s++) {
    const open = countOpen();
    openCounts.push(open);
    openSum += open;
    if (open < openMin) openMin = open;
    if (open > openMax) openMax = open;
    const remaining = n - s;
    if (remaining >= openMaxBand) {
      considered++;
      if (open < openMinMain) openMinMain = open;
      if (open >= openMinBand && open <= openMaxBand) inBand++;
    }
    const b = blocks[order[s]];
    const hit = raycast(occ, S, b.x, b.y, b.z, b.solutionDirId);
    if (!hit.clear) {
      return { ok: false, reason: 'solution blocked at step ' + s, openCounts };
    }
    occ[idx(b.x, b.y, b.z, S)] = 0;
  }

  // Dependency: closest original cube on the true exit ray must leave first.
  const full = new Uint8Array(S * S * S);
  const at = new Int32Array(S * S * S);
  at.fill(-1);
  for (let i = 0; i < n; i++) {
    const b = blocks[i];
    const id = idx(b.x, b.y, b.z, S);
    full[id] = 1;
    at[id] = i;
  }
  const pred = new Int32Array(n);
  pred.fill(-1);
  for (let i = 0; i < n; i++) {
    const b = blocks[i];
    const hit = raycast(full, S, b.x, b.y, b.z, b.solutionDirId);
    if (!hit.clear) pred[i] = at[idx(hit.bx, hit.by, hit.bz, S)];
  }
  const memo = new Int16Array(n);
  memo.fill(-1);
  const stack = new Uint8Array(n);
  function chain(i) {
    if (memo[i] >= 0) return memo[i];
    if (stack[i]) return 1;
    stack[i] = 1;
    const d = pred[i] < 0 ? 1 : chain(pred[i]) + 1;
    stack[i] = 0;
    memo[i] = d;
    return d;
  }
  let depth = 1;
  for (let i = 0; i < n; i++) depth = Math.max(depth, chain(i));

  let decoys = 0;
  let multi = 0;
  let traps = 0;
  let lookFreeCubes = 0;
  const dirs = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const b = blocks[i];
    if (b.arrows.length >= 2) multi++;
    let cubeTrap = false;
    for (const a of b.arrows) {
      if (a.role === 'decoy') decoys++;
      const hit = raycast(full, S, b.x, b.y, b.z, a.dirId);
      if (!hit.clear && hit.gap >= 1) {
        traps++;
        cubeTrap = true;
      }
    }
    if (cubeTrap) lookFreeCubes++;
    dirs[i] = b.solutionDirId;
  }

  const openAvg = order.length ? openSum / order.length : 0;
  return {
    ok: true,
    blocks: n,
    openAvg,
    openMin: openMin === Infinity ? 0 : openMin,
    openMinMain: openMinMain === Infinity ? (openMin === Infinity ? 0 : openMin) : openMinMain,
    openMax,
    inBand: considered ? inBand / considered : 1,
    considered,
    depth,
    decoyRate: n ? decoys / n : 0,
    decoyCubes: multi / n,
    multiRate: multi / n,
    traps,
    lookFreeCubes,
    maxRun: longestRun(blocks, dirs, S),
    phase: puzzle.phase,
    openTarget: puzzle.openTarget,
    openMinBand,
    openMaxBand,
  };
}

export function simulateSolution(puzzle) {
  const report = analyze(puzzle);
  return report.ok;
}

export function randomPlayout(puzzle, seed) {
  const rng = mulberry32(seed >>> 0);
  const S = puzzle.size;
  const blocks = puzzle.blocks;
  const n = blocks.length;
  const alive = new Uint8Array(n);
  alive.fill(1);
  const occ = new Uint8Array(S * S * S);
  for (let i = 0; i < n; i++) occ[idx(blocks[i].x, blocks[i].y, blocks[i].z, S)] = 1;
  let left = n;
  const guardMax = n + 1;
  let guard = guardMax;
  while (left > 0 && guard-- > 0) {
    let seen = 0;
    let pickI = -1;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const b = blocks[i];
      for (let a = 0; a < b.arrows.length; a++) {
        if (!raycast(occ, S, b.x, b.y, b.z, b.arrows[a].dirId).clear) continue;
        seen++;
        if (rng() < 1 / seen) pickI = i;
      }
    }
    if (seen === 0) return { ok: false, left };
    alive[pickI] = 0;
    const b = blocks[pickI];
    occ[idx(b.x, b.y, b.z, S)] = 0;
    left--;
  }
  return { ok: left === 0, left };
}

// Any clear arrow keeps the designated exits of whoever remains solvable,
// because cubes only leave.
export function verifyPreserved(puzzle, seed) {
  const rng = mulberry32((seed ^ 0x51ed) >>> 0);
  const S = puzzle.size;
  const blocks = puzzle.blocks;
  const n = blocks.length;
  const alive = new Uint8Array(n);
  alive.fill(1);
  const occ = new Uint8Array(S * S * S);
  for (let i = 0; i < n; i++) occ[idx(blocks[i].x, blocks[i].y, blocks[i].z, S)] = 1;

  function designatedWorks() {
    const occ2 = occ.slice();
    const rest = [];
    for (let i = 0; i < n; i++) if (alive[i]) rest.push(i);
    rest.sort((a, b) => blocks[a].solutionStep - blocks[b].solutionStep);
    for (const i of rest) {
      const b = blocks[i];
      if (!raycast(occ2, S, b.x, b.y, b.z, b.solutionDirId).clear) return false;
      occ2[idx(b.x, b.y, b.z, S)] = 0;
    }
    return true;
  }

  if (!designatedWorks()) return false;
  const steps = Math.min(10, Math.max(3, (n / 8) | 0));
  for (let s = 0; s < steps; s++) {
    let seen = 0;
    let pickI = -1;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const b = blocks[i];
      for (let a = 0; a < b.arrows.length; a++) {
        if (!raycast(occ, S, b.x, b.y, b.z, b.arrows[a].dirId).clear) continue;
        seen++;
        if (rng() < 1 / seen) pickI = i;
      }
    }
    if (seen === 0) return false;
    alive[pickI] = 0;
    const b = blocks[pickI];
    occ[idx(b.x, b.y, b.z, S)] = 0;
    if (!designatedWorks()) return false;
  }
  return true;
}

function materialize(cells, built, params, shapeName, seed) {
  const blocks = cells.map((c, i) => {
    const arrows = built.arrows[i].map((a) => ({
      face: DIR_NAMES[a.faceId],
      dir: DIR_NAMES[a.dirId],
      faceId: a.faceId,
      dirId: a.dirId,
      role: a.role,
    }));
    return {
      x: c.x,
      y: c.y,
      z: c.z,
      arrows,
      solutionDir: DIR_NAMES[built.solDir[i]],
      solutionDirId: built.solDir[i],
      solutionStep: 0,
    };
  });
  built.order.forEach((ci, step) => {
    blocks[ci].solutionStep = step;
  });
  const puzzle = {
    difficulty: params.difficulty,
    level: params.level,
    seed,
    size: params.size,
    lives: params.lives,
    phase: params.phase,
    phaseIndex: params.phaseIndex,
    cycle: params.cycle,
    creep: params.creep,
    shape: shapeName,
    openTarget: params.openTarget,
    openMin: params.openMin,
    openMax: params.openMax,
    decoyRateTarget: params.decoyRate,
    blocks,
    solution: built.order.slice(),
  };
  const stats = analyze(puzzle);
  puzzle.stats = stats;
  puzzle.score = scoreOf(stats, params);
  return puzzle;
}

function scoreOf(stats, params) {
  if (!stats.ok) return -1e9;
  let s = 0;
  s -= Math.abs(stats.openAvg - params.openTarget) * 8;
  s += stats.inBand * 60;
  if (stats.openMin < 1) s -= 5000;
  else if (stats.openMin < params.openMin) s -= (params.openMin - stats.openMin) * 10;
  if (stats.openMax > params.openMax + 3) s -= (stats.openMax - params.openMax) * 4;
  s -= Math.abs(stats.multiRate - params.decoyRate) * 30;
  s -= Math.max(0, stats.maxRun - 4) * 6;
  // Single-file chains feel like a puzzle. A deep-but-wide board is fine.
  if (stats.openAvg < params.openMin) s -= 40;
  s += Math.min(stats.traps, 24) * 0.35;
  if (params.difficulty !== 'easy' && stats.traps < 2) s -= 6;
  return s;
}

function buildAttempt(rng, params, seed) {
  const shape = makeShape(rng, params.size, params.target);
  if (shape.cells.length < 8) return null;
  const built = construct(shape.cells, params.size, rng, params);
  if (!built) return null;
  const puzzle = materialize(shape.cells, built, params, shape.name, seed);
  if (!puzzle.stats.ok) return null;
  return puzzle;
}

export function generateLevel(difficulty, level) {
  const params = specFor(difficulty, level);
  const seed = hashSeed(difficulty + ':' + level + ':facet-casual-1');
  let best = null;
  for (let a = 0; a < params.attempts; a++) {
    const rng = mulberry32((seed ^ Math.imul(a + 1, 0x9e3779b1)) >>> 0);
    const puzzle = buildAttempt(rng, params, seed);
    if (!puzzle) continue;
    if (!best || puzzle.score > best.score) best = puzzle;
  }
  if (!best) {
    const rng = mulberry32(seed);
    best = buildAttempt(rng, { ...params, openMin: 1, openTarget: Math.max(4, params.openTarget) }, seed);
  }
  if (!best) throw new Error('Failed to generate ' + difficulty + ' level ' + level);
  return best;
}
