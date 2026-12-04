// Snake-arrow mazes on the faces of a white polycube.
//
// An arrow can leave when every cell straight ahead of its head, out to the
// face edge, is free of other arrows. Placement is the reverse of that order:
// the last arrow to leave is drawn first. Each newer arrow (it leaves sooner)
// must keep its own lane clear of arrows already on the board, so the recorded
// order always works. Its body may sit in an older lane; that is the block,
// and it clears when this arrow leaves first. Arrows only ever leave, so any
// currently free arrow can be taken and the rest stays solvable.

import { hashSeed, mulberry32 } from './rng.js';

const PHASES = ['relax', 'build', 'harder', 'peak', 'reset'];

const DIRS = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

const FACE_DEFS = [
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, -1, 0], u: [0, 0, 1], v: [1, 0, 0] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], u: [0, 1, 0], v: [1, 0, 0] },
];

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

export const VOXEL = 1.72;

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function waveFor(level) {
  const phaseIndex = (level - 1) % 5;
  const cycle = Math.floor((level - 1) / 5);
  const creep = clamp(cycle / 12, 0, 1);
  return { phaseIndex, phase: PHASES[phaseIndex], cycle, creep };
}

export function specFor(difficulty, level) {
  const wave = waveFor(level);
  const bases = {
    easy: [48, 58, 66, 76, 50],
    medium: [86, 100, 112, 124, 92],
    hard: [126, 142, 156, 170, 132],
  }[difficulty];
  const caps = { easy: [40, 80], medium: [80, 130], hard: [120, 180] }[difficulty];
  const creepAdd = wave.creep * (difficulty === 'easy' ? 10 : 14);
  const target = clamp(Math.round(bases[wave.phaseIndex] + creepAdd), caps[0], caps[1]);
  const blockChance = {
    easy: [0.16, 0.26, 0.36, 0.46, 0.18],
    medium: [0.26, 0.36, 0.46, 0.56, 0.28],
    hard: [0.34, 0.44, 0.54, 0.62, 0.36],
  }[difficulty][wave.phaseIndex];
  const lives = difficulty === 'easy' ? null : difficulty === 'medium' ? 5 : 3;
  return { difficulty, level, ...wave, target, blockChance, lives, caps };
}

function shapeNameFor(level, phaseIndex, rng) {
  if (level <= 2) return 'cube';
  if (level <= 6 && phaseIndex <= 1) return rng() < 0.7 ? 'cube' : 'slab';
  const casual = ['cube', 'slab', 'corner'];
  const chunky = ['corner', 'L', 'stair', 'notch', 'slab', 'cube'];
  const pool = phaseIndex >= 2 || level > 10 ? chunky : casual;
  return pool[(rng() * pool.length) | 0];
}

function voxelsOf(name) {
  return SHAPES[name].map(([x, y, z]) => ({ x, y, z }));
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function add3(a, b, s = 1) {
  return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
}

export function extractFaces(voxels) {
  const set = new Set(voxels.map((v) => v.x + ',' + v.y + ',' + v.z));
  const n = voxels.length;
  const cx = voxels.reduce((s, v) => s + v.x, 0) / n;
  const cy = voxels.reduce((s, v) => s + v.y, 0) / n;
  const cz = voxels.reduce((s, v) => s + v.z, 0) / n;
  const world = (x, y, z) => [(x - cx) * VOXEL, (y - cy) * VOXEL, (z - cz) * VOXEL];
  const faces = [];
  for (const def of FACE_DEFS) {
    const squares = [];
    for (const v of voxels) {
      const nx = v.x + def.n[0];
      const ny = v.y + def.n[1];
      const nz = v.z + def.n[2];
      if (set.has(nx + ',' + ny + ',' + nz)) continue;
      squares.push({
        u: dot([v.x, v.y, v.z], def.u),
        v: dot([v.x, v.y, v.z], def.v),
        x: v.x,
        y: v.y,
        z: v.z,
      });
    }
    squares.sort((a, b) => a.v - b.v || a.u - b.u);
    const has = new Map(squares.map((s) => [s.u + ',' + s.v, s]));
    const used = new Set();
    for (const s of squares) {
      const key = s.u + ',' + s.v;
      if (used.has(key)) continue;
      let nu = 1;
      while (has.has(s.u + nu + ',' + s.v) && !used.has(s.u + nu + ',' + s.v)) nu++;
      let nv = 1;
      for (;;) {
        let ok = true;
        for (let i = 0; i < nu; i++) {
          const k = s.u + i + ',' + (s.v + nv);
          if (!has.has(k) || used.has(k)) ok = false;
        }
        if (!ok) break;
        nv++;
      }
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) used.add(s.u + i + ',' + (s.v + j));
      }
      const corner = has.get(s.u + ',' + s.v);
      const center = world(corner.x, corner.y, corner.z);
      const origin = add3(add3(add3(center, def.n, VOXEL / 2), def.u, -VOXEL / 2), def.v, -VOXEL / 2);
      faces.push({
        nu,
        nv,
        n: def.n,
        u: def.u,
        v: def.v,
        ox: origin[0],
        oy: origin[1],
        oz: origin[2],
        su: nu * VOXEL,
        sv: nv * VOXEL,
      });
    }
  }
  return faces;
}

function gridFor(faces, target) {
  const exposed = faces.reduce((s, f) => s + f.nu * f.nv, 0);
  const maxSide = faces.reduce((m, f) => Math.max(m, f.nu, f.nv), 1);
  const cellsWant = (target * 6.6) / 0.88;
  let g = Math.round(Math.sqrt(cellsWant / exposed));
  g = Math.min(g, Math.floor(14 / maxSide));
  return clamp(g, 6, 14);
}

function laneCells(u, v, dir, gw, gh, blocked) {
  const d = DIRS[dir];
  const cells = [];
  let x = u + d.x;
  let y = v + d.y;
  while (x >= 0 && y >= 0 && x < gw && y < gh) {
    if (blocked && blocked.has(x + ',' + y)) return null;
    cells.push({ u: x, v: y });
    x += d.x;
    y += d.y;
  }
  return cells;
}

function packFace(gw, gh, rng, blockChance) {
  const body = new Int16Array(gw * gh);
  body.fill(-1);
  const at = (u, v) => u + v * gw;
  const arrows = [];
  const lanes = [];

  function laneHits(u, v, dir, extra) {
    const d = DIRS[dir];
    let x = u + d.x;
    let y = v + d.y;
    while (x >= 0 && y >= 0 && x < gw && y < gh) {
      if (body[at(x, y)] !== -1) return true;
      if (extra && extra.has(x + ',' + y)) return true;
      x += d.x;
      y += d.y;
    }
    return false;
  }

  function blocksExisting(cells) {
    let n = 0;
    const seen = new Set();
    for (const c of cells) {
      for (let i = 0; i < lanes.length; i++) {
        if (seen.has(i)) continue;
        if (lanes[i].has(c.u + ',' + c.v)) {
          seen.add(i);
          n++;
        }
      }
    }
    return n;
  }

  function candidates(wantBlock, mode) {
    const found = [];
    const tries = mode === 'short' ? 48 : 32;
    for (let t = 0; t < tries; t++) {
      const u0 = (rng() * gw) | 0;
      const v0 = (rng() * gh) | 0;
      if (body[at(u0, v0)] !== -1) continue;
      const path = [{ u: u0, v: v0 }];
      const seen = new Set([u0 + ',' + v0]);
      let want = 4;
      if (mode === 'long') want = 12 + ((rng() * 7) | 0);
      else if (mode === 'mid') want = 6 + ((rng() * 5) | 0);
      else want = 2 + ((rng() * 3) | 0);
      let prev = -1;
      while (path.length < want) {
        const cur = path[path.length - 1];
        const opts = [];
        for (let d = 0; d < 4; d++) {
          if (prev >= 0 && d === (prev ^ 1)) continue;
          const nu = cur.u + DIRS[d].x;
          const nv = cur.v + DIRS[d].y;
          if (nu < 0 || nv < 0 || nu >= gw || nv >= gh) continue;
          const k = nu + ',' + nv;
          if (seen.has(k) || body[at(nu, nv)] !== -1) continue;
          opts.push({ d, u: nu, v: nv, w: d === prev ? 4 : 1 });
        }
        if (!opts.length) break;
        let roll = rng() * opts.reduce((s, o) => s + o.w, 0);
        let pick = opts[0];
        for (const o of opts) {
          roll -= o.w;
          if (roll <= 0) {
            pick = o;
            break;
          }
        }
        path.push({ u: pick.u, v: pick.v });
        seen.add(pick.u + ',' + pick.v);
        prev = pick.d;
      }
      if (path.length < 2) continue;
      const ends = [
        { head: path.length - 1, cells: path },
        { head: 0, cells: path.slice().reverse() },
      ];
      for (const end of ends) {
        const cells = end.cells;
        const head = cells[cells.length - 1];
        const prevC = cells[cells.length - 2];
        const dx = head.u - prevC.u;
        const dy = head.v - prevC.v;
        let dir = 3;
        if (dx === 1) dir = 0;
        else if (dx === -1) dir = 1;
        else if (dy === 1) dir = 2;
        const own = new Set(cells.map((c) => c.u + ',' + c.v));
        if (laneHits(head.u, head.v, dir, own)) continue;
        if (mode === 'long' && cells.length < 8) continue;
        if (mode === 'mid' && cells.length < 5) continue;
        const blocks = blocksExisting(cells);
        if (wantBlock && blocks === 0) continue;
        if (blocks > 2) continue;
        const score = cells.length * 3 + (wantBlock && blocks === 1 ? 10 : 0) + (blocks === 0 ? 2 : 0) + rng();
        found.push({ cells, dir, head, blocks, score });
      }
    }
    found.sort((a, b) => b.score - a.score);
    return found[0] || null;
  }

  function commit(best) {
    const id = arrows.length;
    for (const c of best.cells) body[at(c.u, c.v)] = id;
    const lane = laneCells(best.head.u, best.head.v, best.dir, gw, gh, null);
    arrows.push({ cells: best.cells, dir: best.dir, lane });
    lanes.push(new Set(lane.map((c) => c.u + ',' + c.v)));
  }

  function pass(mode, limit, maxAdd) {
    let misses = 0;
    let added = 0;
    while (misses < limit && added < maxAdd) {
      const wantBlock = arrows.length > 0 && rng() < blockChance;
      let best = candidates(wantBlock, mode);
      if (!best && wantBlock) best = candidates(false, mode);
      if (!best) {
        misses++;
        continue;
      }
      misses = 0;
      commit(best);
      added++;
    }
  }

  const area = gw * gh;
  pass('long', 10, Math.max(1, Math.round((area * 0.18) / 13)));
  pass('mid', 14, Math.max(1, Math.round((area * 0.22) / 8)));

  const border = [];
  for (let u = 0; u < gw; u++) {
    border.push({ u, v: 0, out: 3 });
    if (gh > 1) border.push({ u, v: gh - 1, out: 2 });
  }
  for (let v = 0; v < gh; v++) {
    border.push({ u: 0, v, out: 1 });
    if (gw > 1) border.push({ u: gw - 1, v, out: 0 });
  }
  for (let i = border.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const tmp = border[i];
    border[i] = border[j];
    border[j] = tmp;
  }
  for (const e of border) {
    if (body[at(e.u, e.v)] !== -1) continue;
    const inn = e.out ^ 1;
    const path = [{ u: e.u, v: e.v }];
    const seen = new Set([e.u + ',' + e.v]);
    let prev = inn;
    const want = 3 + ((rng() * 6) | 0);
    while (path.length < want) {
      const cur = path[path.length - 1];
      let nd = -1;
      let nu = 0;
      let nv = 0;
      let bestW = -1;
      for (let d = 0; d < 4; d++) {
        if (d === (prev ^ 1)) continue;
        const x = cur.u + DIRS[d].x;
        const y = cur.v + DIRS[d].y;
        if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
        const k = x + ',' + y;
        if (seen.has(k) || body[at(x, y)] !== -1) continue;
        const w = path.length === 1 ? (d === inn ? 6 : 1) : d === prev ? 3 : 1;
        if (w > bestW) {
          bestW = w;
          nd = d;
          nu = x;
          nv = y;
        }
      }
      if (nd < 0) break;
      path.push({ u: nu, v: nv });
      seen.add(nu + ',' + nv);
      prev = nd;
    }
    if (path.length < 2) continue;
    const cells = path.slice().reverse();
    const head = cells[cells.length - 1];
    if (head.u !== e.u || head.v !== e.v) continue;
    const own = new Set(cells.map((c) => c.u + ',' + c.v));
    if (laneHits(head.u, head.v, e.out, own)) continue;
    commit({ cells, dir: e.out, head, blocks: 0, score: cells.length });
  }

  function growAt(u0, v0) {
    if (body[at(u0, v0)] !== -1) return null;
    const path = [{ u: u0, v: v0 }];
    const seen = new Set([u0 + ',' + v0]);
    const want = 2 + ((rng() * 3) | 0);
    let prev = -1;
    while (path.length < want) {
      const cur = path[path.length - 1];
      let nd = -1;
      let nu = 0;
      let nv = 0;
      let bestW = -1;
      for (let d = 0; d < 4; d++) {
        if (prev >= 0 && d === (prev ^ 1)) continue;
        const x = cur.u + DIRS[d].x;
        const y = cur.v + DIRS[d].y;
        if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
        const k = x + ',' + y;
        if (seen.has(k) || body[at(x, y)] !== -1) continue;
        const w = d === prev ? 3 : 1;
        if (w > bestW) {
          bestW = w;
          nd = d;
          nu = x;
          nv = y;
        }
      }
      if (nd < 0) break;
      path.push({ u: nu, v: nv });
      seen.add(nu + ',' + nv);
      prev = nd;
    }
    if (path.length < 2) return null;
    const options = [path, path.slice().reverse()];
    for (const cells of options) {
      const head = cells[cells.length - 1];
      const prevC = cells[cells.length - 2];
      const dx = head.u - prevC.u;
      const dy = head.v - prevC.v;
      let dir = 3;
      if (dx === 1) dir = 0;
      else if (dx === -1) dir = 1;
      else if (dy === 1) dir = 2;
      const own = new Set(cells.map((c) => c.u + ',' + c.v));
      if (laneHits(head.u, head.v, dir, own)) continue;
      if (blocksExisting(cells) > 3) continue;
      return { cells, dir, head, blocks: 0, score: cells.length };
    }
    return null;
  }

  for (let sweep = 0; sweep < 4; sweep++) {
    let added = 0;
    for (let v = 0; v < gh; v++) {
      for (let u = 0; u < gw; u++) {
        if (body[at(u, v)] !== -1) continue;
        const snake = growAt(u, v);
        if (!snake) continue;
        commit(snake);
        added++;
      }
    }
    if (!added) break;
  }
  let covered = 0;
  for (let i = 0; i < body.length; i++) if (body[i] !== -1) covered++;
  return { arrows, covered, cells: gw * gh };
}

function buildFaces(shapeName, g, rng, blockChance) {
  const voxels = voxelsOf(shapeName);
  const geom = extractFaces(voxels);
  const faces = geom.map((f, i) => ({
    ...f,
    id: i,
    gw: Math.min(14, f.nu * g),
    gh: Math.min(14, f.nv * g),
  }));
  const arrows = [];
  let covered = 0;
  let cellCount = 0;
  for (const face of faces) {
    const packed = packFace(face.gw, face.gh, rng, blockChance);
    covered += packed.covered;
    cellCount += packed.cells;
    for (const a of packed.arrows) {
      arrows.push({
        id: arrows.length,
        face: face.id,
        cells: a.cells,
        dir: a.dir,
        lane: a.lane,
        removal: 0,
      });
    }
  }
  // First packed on a face leaves last. Walk each face from the end and
  // round-robin so every face contributes a free arrow before we dig deeper.
  const groups = faces.map(() => []);
  for (const a of arrows) groups[a.face].push(a);
  const idx = groups.map((g) => g.length - 1);
  let rank = 0;
  while (rank < arrows.length) {
    let progressed = false;
    for (let f = 0; f < groups.length; f++) {
      if (idx[f] < 0) continue;
      groups[f][idx[f]].removal = rank++;
      idx[f]--;
      progressed = true;
    }
    if (!progressed) break;
  }
  return { faces, arrows, covered, cellCount, voxels };
}

function faceSolvable(arrows) {
  const byFace = new Map();
  for (const a of arrows) {
    if (!byFace.has(a.face)) byFace.set(a.face, []);
    byFace.get(a.face).push(a);
  }
  for (const list of byFace.values()) {
    const order = list.slice().sort((a, b) => a.removal - b.removal);
    const alive = new Set(order.map((a) => a.id));
    const body = new Map();
    for (const a of order) {
      for (const c of a.cells) body.set(a.face + ':' + c.u + ',' + c.v, a.id);
    }
    for (const a of order) {
      for (const c of a.lane) {
        const id = body.get(a.face + ':' + c.u + ',' + c.v);
        if (id != null && alive.has(id)) return false;
      }
      alive.delete(a.id);
      for (const c of a.cells) body.delete(a.face + ':' + c.u + ',' + c.v);
    }
  }
  return true;
}

export function laneBlockedBy(arrow, aliveIds, bodyIndex) {
  for (const c of arrow.lane) {
    const id = bodyIndex.get(arrow.face + ':' + c.u + ',' + c.v);
    if (id != null && aliveIds.has(id) && id !== arrow.id) return true;
  }
  return false;
}

export function greedyClear(puzzle, seed) {
  const rng = mulberry32(seed >>> 0);
  const arrows = puzzle.arrows;
  const alive = new Set(arrows.map((a) => a.id));
  const body = new Map();
  for (const a of arrows) {
    for (const c of a.cells) body.set(a.face + ':' + c.u + ',' + c.v, a.id);
  }
  let left = arrows.length;
  let guard = left + 2;
  while (left > 0 && guard-- > 0) {
    const free = [];
    for (const a of arrows) {
      if (!alive.has(a.id)) continue;
      if (!laneBlockedBy(a, alive, body)) free.push(a);
    }
    if (!free.length) return { ok: false, left };
    const pick = free[(rng() * free.length) | 0];
    alive.delete(pick.id);
    for (const c of pick.cells) body.delete(pick.face + ':' + c.u + ',' + c.v);
    left--;
  }
  return { ok: left === 0, left };
}

export function analyze(puzzle) {
  const arrows = puzzle.arrows;
  const alive = new Set(arrows.map((a) => a.id));
  const body = new Map();
  for (const a of arrows) {
    for (const c of a.cells) body.set(a.face + ':' + c.u + ',' + c.v, a.id);
  }
  let free0 = 0;
  for (const a of arrows) if (!laneBlockedBy(a, alive, body)) free0++;
  const order = arrows.slice().sort((a, b) => a.removal - b.removal);
  let minFree = Infinity;
  let sum = 0;
  let steps = 0;
  for (const a of order) {
    let free = 0;
    for (const b of arrows) {
      if (!alive.has(b.id)) continue;
      if (!laneBlockedBy(b, alive, body)) free++;
    }
    if (alive.size >= 4) {
      if (free < minFree) minFree = free;
      sum += free;
      steps++;
    }
    alive.delete(a.id);
    for (const c of a.cells) body.delete(a.face + ':' + c.u + ',' + c.v);
  }
  const lengths = arrows.map((a) => a.cells.length);
  const avgLen = lengths.reduce((s, n) => s + n, 0) / lengths.length;
  const long = lengths.filter((n) => n >= 8).length / lengths.length;
  return {
    arrows: arrows.length,
    coverage: puzzle.covered / puzzle.cellCount,
    free0,
    freeAvg: steps ? sum / steps : free0,
    freeMin: minFree === Infinity ? free0 : minFree,
    avgLen,
    long,
    maxLen: Math.max(...lengths),
    phase: puzzle.phase,
    shape: puzzle.shape,
    grid: puzzle.grid,
  };
}

function generateOnce(rng, params) {
  let shape = shapeNameFor(params.level, params.phaseIndex, rng);
  let geom = extractFaces(voxelsOf(shape));
  let g = gridFor(geom, params.target);
  const exposed = geom.reduce((s, f) => s + f.nu * f.nv, 0);
  const est = (exposed * g * g * 0.88) / 6.6;
  if (est < params.target * 0.9) {
    shape = 'cube';
    geom = extractFaces(voxelsOf(shape));
    g = gridFor(geom, params.target);
  }
  if (params.difficulty === 'easy' && params.level <= 2) g = clamp(g, 8, 9);
  if (params.difficulty === 'medium') g = clamp(g + 1, 10, 14);
  if (params.difficulty === 'hard') g = clamp(g + 1, 13, 14);
  const built = buildFaces(shape, g, rng, params.blockChance);
  if (!built.arrows.length) return null;
  if (!faceSolvable(built.arrows)) return null;
  const puzzle = {
    difficulty: params.difficulty,
    level: params.level,
    phase: params.phase,
    phaseIndex: params.phaseIndex,
    seed: params.seed,
    lives: params.lives,
    shape,
    grid: g,
    faces: built.faces,
    arrows: built.arrows,
    covered: built.covered,
    cellCount: built.cellCount,
    target: params.target,
  };
  puzzle.stats = analyze(puzzle);
  const err = Math.abs(puzzle.stats.arrows - params.target);
  const cover = puzzle.stats.coverage;
  puzzle.score = cover * 80 - err * 0.35 + Math.min(puzzle.stats.avgLen, 12) + (puzzle.stats.free0 > 0 ? 4 : -20);
  if (cover < 0.85) puzzle.score -= 30;
  return puzzle;
}

export function generateLevel(difficulty, level) {
  const params = specFor(difficulty, level);
  const seed = hashSeed(difficulty + ':' + level + ':facet-snakes-1');
  params.seed = seed;
  let best = null;
  for (let a = 0; a < 6; a++) {
    const rng = mulberry32((seed ^ Math.imul(a + 1, 0x9e3779b1)) >>> 0);
    const puzzle = generateOnce(rng, params);
    if (!puzzle) continue;
    if (!best || puzzle.score > best.score) best = puzzle;
  }
  if (!best) throw new Error('Failed to build ' + difficulty + ' ' + level);
  return best;
}
