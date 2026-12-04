// Voxel silhouettes. Each recipe fills a size³ grid, then we grow or
// shave it toward the level's block target while staying face-connected.

import { idx } from './constants.js';

const HEARTS = {
  5: ['01010', '11111', '11111', '01110', '00100'],
  6: ['011011', '111111', '111111', '011110', '001100', '000100'],
  7: ['0110110', '1111111', '1111111', '0111110', '0011100', '0001000', '0000000'],
};

const FONT5 = {
  A: ['01110', '10001', '11111', '10001', '10001'],
  B: ['11110', '10001', '11110', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '01111'],
  E: ['11111', '10000', '11110', '10000', '11111'],
  F: ['11111', '10000', '11110', '10000', '10000'],
  H: ['10001', '10001', '11111', '10001', '10001'],
  L: ['10000', '10000', '10000', '10000', '11111'],
  P: ['11110', '10001', '11110', '10000', '10000'],
  T: ['11111', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '11110', '10010', '10001'],
  K: ['10001', '10010', '11100', '10010', '10001'],
};

const FONT7 = {
  A: ['011110', '100001', '100001', '111111', '100001', '100001', '100001'],
  B: ['111110', '100001', '100001', '111110', '100001', '100001', '111110'],
  C: ['011111', '100000', '100000', '100000', '100000', '100000', '011111'],
  E: ['111111', '100000', '100000', '111110', '100000', '100000', '111111'],
  F: ['111111', '100000', '100000', '111110', '100000', '100000', '100000'],
  H: ['100001', '100001', '100001', '111111', '100001', '100001', '100001'],
  L: ['100000', '100000', '100000', '100000', '100000', '100000', '111111'],
  P: ['111110', '100001', '100001', '111110', '100000', '100000', '100000'],
  T: ['111111', '001000', '001000', '001000', '001000', '001000', '001000'],
  U: ['100001', '100001', '100001', '100001', '100001', '100001', '011110'],
  R: ['111110', '100001', '100001', '111110', '100100', '100010', '100001'],
  K: ['100001', '100010', '100100', '111000', '100100', '100010', '100001'],
};

function empty(S) {
  return new Uint8Array(S * S * S);
}

function count(occ) {
  let n = 0;
  for (let i = 0; i < occ.length; i++) n += occ[i];
  return n;
}

function set(occ, S, x, y, z, v = 1) {
  if (x < 0 || y < 0 || z < 0 || x >= S || y >= S || z >= S) return;
  occ[idx(x, y, z, S)] = v;
}

function get(occ, S, x, y, z) {
  if (x < 0 || y < 0 || z < 0 || x >= S || y >= S || z >= S) return 0;
  return occ[idx(x, y, z, S)];
}

function fillBox(occ, S, x0, y0, z0, x1, y1, z1, v = 1) {
  for (let z = z0; z <= z1; z++) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) set(occ, S, x, y, z, v);
    }
  }
}

function neighbors(occ, S, x, y, z) {
  let n = 0;
  if (get(occ, S, x + 1, y, z)) n++;
  if (get(occ, S, x - 1, y, z)) n++;
  if (get(occ, S, x, y + 1, z)) n++;
  if (get(occ, S, x, y - 1, z)) n++;
  if (get(occ, S, x, y, z + 1)) n++;
  if (get(occ, S, x, y, z - 1)) n++;
  return n;
}

function rotY(occ, S) {
  const n = empty(S);
  for (let z = 0; z < S; z++) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (!occ[idx(x, y, z, S)]) continue;
        const nx = z;
        const nz = S - 1 - x;
        n[idx(nx, y, nz, S)] = 1;
      }
    }
  }
  return n;
}

function mirrorX(occ, S) {
  const n = empty(S);
  for (let z = 0; z < S; z++) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (!occ[idx(x, y, z, S)]) continue;
        n[idx(S - 1 - x, y, z, S)] = 1;
      }
    }
  }
  return n;
}

function isConnected(occ, S) {
  let start = -1;
  let total = 0;
  for (let i = 0; i < occ.length; i++) {
    if (occ[i]) {
      total++;
      if (start < 0) start = i;
    }
  }
  if (total === 0) return true;
  const seen = new Uint8Array(occ.length);
  const stack = [start];
  seen[start] = 1;
  let got = 0;
  while (stack.length) {
    const i = stack.pop();
    got++;
    const z = Math.floor(i / (S * S));
    const y = Math.floor((i - z * S * S) / S);
    const x = i - z * S * S - y * S;
    const nxt = [
      [x + 1, y, z],
      [x - 1, y, z],
      [x, y + 1, z],
      [x, y - 1, z],
      [x, y, z + 1],
      [x, y, z - 1],
    ];
    for (const [nx, ny, nz] of nxt) {
      if (nx < 0 || ny < 0 || nz < 0 || nx >= S || ny >= S || nz >= S) continue;
      const ni = idx(nx, ny, nz, S);
      if (!occ[ni] || seen[ni]) continue;
      seen[ni] = 1;
      stack.push(ni);
    }
  }
  return got === total;
}

function pick(rng, arr) {
  return arr[(rng() * arr.length) | 0];
}

function present(S) {
  const occ = empty(S);
  const top = Math.max(1, S - 2);
  fillBox(occ, S, 0, 0, 0, S - 1, top, S - 1);
  const m = S >> 1;
  for (let i = 0; i < S; i++) {
    set(occ, S, i, S - 1, m);
    set(occ, S, m, S - 1, i);
    set(occ, S, i, m, 0);
    set(occ, S, i, m, S - 1);
    set(occ, S, 0, m, i);
    set(occ, S, S - 1, m, i);
  }
  set(occ, S, m, S - 1, m);
  if (S >= 5) {
    set(occ, S, m - 1, S - 1, m);
    set(occ, S, m + 1, S - 1, m);
    set(occ, S, m, S - 1, m - 1);
    set(occ, S, m, S - 1, m + 1);
  }
  return occ;
}

function tower(S) {
  const occ = empty(S);
  const shaft0 = Math.max(0, (S >> 1) - 1);
  const shaft1 = Math.min(S - 1, shaft0 + (S >= 6 ? 2 : 1));
  fillBox(occ, S, 0, 0, 0, S - 1, 0, S - 1);
  if (S >= 5) fillBox(occ, S, 0, 1, 0, S - 1, 1, S - 1);
  for (let y = 0; y < S - 1; y++) fillBox(occ, S, shaft0, y, shaft0, shaft1, y, shaft1);
  for (let x = 0; x < S; x++) {
    for (let z = 0; z < S; z++) {
      if (x === 0 || z === 0 || x === S - 1 || z === S - 1) {
        if ((x + z) % 2 === 0) set(occ, S, x, S - 1, z);
      }
    }
  }
  return occ;
}

function pyramid(S) {
  const occ = empty(S);
  for (let y = 0; y < S; y++) {
    const inset = y;
    if (inset * 2 >= S) break;
    fillBox(occ, S, inset, y, inset, S - 1 - inset, y, S - 1 - inset);
  }
  return occ;
}

function heart(S) {
  const occ = empty(S);
  const mask = HEARTS[Math.min(7, Math.max(5, S))] || HEARTS[5];
  const gh = mask.length;
  const gw = mask[0].length;
  const per = mask.join('').split('').filter((c) => c === '1').length || 1;
  let layers = Math.round(Math.min(S, Math.max(2, (S * S * S * 0.45) / per)));
  layers = Math.max(2, Math.min(S, layers));
  const z0 = Math.floor((S - layers) / 2);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      if (mask[gy][gx] !== '1') continue;
      const x = Math.min(S - 1, Math.max(0, Math.round(((gx + 0.5) * S) / gw - 0.5)));
      const y = Math.min(S - 1, Math.max(0, Math.round((((gh - 1 - gy) + 0.5) * S) / gh - 0.5)));
      for (let z = z0; z < z0 + layers; z++) set(occ, S, x, y, z);
    }
  }
  return occ;
}

function arch(S) {
  const occ = empty(S);
  fillBox(occ, S, 0, 0, 0, S - 1, S - 1, S - 1);
  const cx = (S - 1) / 2;
  const r = Math.max(1, S / 2 - 0.7);
  for (let z = 1; z < S - 1; z++) {
    for (let y = 0; y < S - 1; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - cx;
        const dy = y - (r - 0.2);
        if (dy <= r && dx * dx + dy * dy <= r * r) set(occ, S, x, y, z, 0);
      }
    }
  }
  return occ;
}

function letter(S, rng) {
  const font = S >= 7 ? FONT7 : FONT5;
  const keys = Object.keys(font);
  const g = font[pick(rng, keys)];
  const occ = empty(S);
  const gh = g.length;
  const gw = g[0].length;
  const depth = Math.max(2, Math.min(S, Math.round(S * 0.45)));
  const z0 = Math.floor((S - depth) / 2);
  const x0 = Math.floor((S - gw) / 2);
  const y0 = Math.floor((S - gh) / 2);
  if (S === gw || S === gh || (S <= gw + 1 && S <= gh + 1)) {
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        if (g[gy][gx] !== '1') continue;
        const x = x0 + gx;
        const y = y0 + (gh - 1 - gy);
        for (let z = z0; z < z0 + depth; z++) set(occ, S, x, y, z);
      }
    }
  } else {
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        if (g[gy][gx] !== '1') continue;
        const x = Math.min(S - 1, Math.max(0, Math.round(((gx + 0.5) * S) / gw - 0.5)));
        const y = Math.min(S - 1, Math.max(0, Math.round((((gh - 1 - gy) + 0.5) * S) / gh - 0.5)));
        for (let z = z0; z < z0 + depth; z++) set(occ, S, x, y, z);
      }
    }
  }
  return occ;
}

function hollow(S, openTop) {
  const occ = empty(S);
  for (let z = 0; z < S; z++) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const wall = x === 0 || z === 0 || x === S - 1 || z === S - 1;
        const floor = y === 0;
        const lid = y === S - 1;
        if (floor || wall || (!openTop && lid)) set(occ, S, x, y, z);
        if (openTop && lid && wall) set(occ, S, x, y, z);
      }
    }
  }
  return occ;
}

function stairs(S) {
  const occ = empty(S);
  for (let z = 0; z < S; z++) {
    for (let y = 0; y <= z && y < S; y++) {
      for (let x = 0; x < S; x++) set(occ, S, x, y, z);
    }
  }
  return occ;
}

function diamond(S) {
  const occ = empty(S);
  const c = (S - 1) / 2;
  const r = (S - 1) / 2;
  for (let z = 0; z < S; z++) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (Math.abs(x - c) + Math.abs(y - c) + Math.abs(z - c) <= r + 0.01) set(occ, S, x, y, z);
      }
    }
  }
  return occ;
}

function cross(S) {
  const occ = empty(S);
  const t = S >= 6 ? 2 : 1;
  const a = Math.floor((S - t) / 2);
  const b = a + t - 1;
  for (let i = 0; i < S; i++) {
    fillBox(occ, S, a, a, i, b, b, i);
    fillBox(occ, S, a, i, a, b, i, b);
    fillBox(occ, S, i, a, a, i, b, b);
  }
  return occ;
}

function house(S) {
  const occ = empty(S);
  const wallTop = Math.max(1, Math.floor(S * 0.55));
  for (let y = 0; y <= wallTop; y++) {
    for (let x = 0; x < S; x++) {
      for (let z = 0; z < S; z++) {
        const edge = x === 0 || z === 0 || x === S - 1 || z === S - 1 || y === 0;
        if (edge) set(occ, S, x, y, z);
      }
    }
  }
  // door
  const m = S >> 1;
  set(occ, S, m, 1, 0, 0);
  if (S >= 5) set(occ, S, m, 2, 0, 0);
  for (let y = wallTop + 1; y < S; y++) {
    const inset = y - wallTop;
    fillBox(occ, S, inset, y, 0, S - 1 - inset, y, S - 1);
  }
  return occ;
}

function tree(S, rng) {
  const occ = empty(S);
  const m = S >> 1;
  const trunkTop = Math.max(1, Math.floor(S * 0.4));
  for (let y = 0; y <= trunkTop; y++) {
    set(occ, S, m, y, m);
    if (S >= 6) {
      set(occ, S, m - 1, y, m);
      set(occ, S, m, y, m - 1);
    }
  }
  const blobs = 2 + ((rng() * 2) | 0);
  for (let b = 0; b < blobs; b++) {
    const cx = m + ((rng() * 3) | 0) - 1;
    const cz = m + ((rng() * 3) | 0) - 1;
    const cy = trunkTop + 1 + ((rng() * Math.max(1, S - trunkTop - 1)) | 0);
    const r = 1.2 + rng() * (S >= 6 ? 1.4 : 0.6);
    for (let z = 0; z < S; z++) {
      for (let y = trunkTop; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const dz = z - cz;
          if (dx * dx + dy * dy + dz * dz <= r * r) set(occ, S, x, y, z);
        }
      }
    }
  }
  return occ;
}

function ring(S) {
  const occ = empty(S);
  const c = (S - 1) / 2;
  const R = S * 0.34;
  const tube = S >= 6 ? 1.35 : 1.05;
  const yMid = (S - 1) / 2;
  for (let z = 0; z < S; z++) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - c;
        const dz = z - c;
        const radial = Math.abs(Math.hypot(dx, dz) - R);
        const dy = (y - yMid) * 0.85;
        if (radial * radial + dy * dy <= tube * tube) set(occ, S, x, y, z);
      }
    }
  }
  return occ;
}

function blobs(S, rng) {
  const occ = empty(S);
  const k = 3 + ((rng() * 2) | 0);
  const centers = [];
  for (let i = 0; i < k; i++) {
    centers.push({
      x: 0.8 + rng() * (S - 1.6),
      y: 0.8 + rng() * (S - 1.6),
      z: 0.8 + rng() * (S - 1.6),
      r: 1.3 + rng() * 1.5,
    });
  }
  for (let z = 0; z < S; z++) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        for (const c of centers) {
          const dx = x - c.x;
          const dy = y - c.y;
          const dz = z - c.z;
          if (dx * dx + dy * dy + dz * dz <= c.r * c.r) {
            set(occ, S, x, y, z);
            break;
          }
        }
      }
    }
  }
  return occ;
}

const RECIPES = [
  ['present', (S) => present(S)],
  ['tower', (S) => tower(S)],
  ['pyramid', (S) => pyramid(S)],
  ['heart', (S) => heart(S)],
  ['arch', (S) => arch(S)],
  ['letter', (S, rng) => letter(S, rng)],
  ['hollow', (S) => hollow(S, false)],
  ['shell', (S) => hollow(S, true)],
  ['stairs', (S) => stairs(S)],
  ['diamond', (S) => diamond(S)],
  ['cross', (S) => cross(S)],
  ['house', (S) => house(S)],
  ['tree', (S, rng) => tree(S, rng)],
  ['ring', (S) => ring(S)],
  ['blobs', (S, rng) => blobs(S, rng)],
];

function fitCount(occ, S, target, rng) {
  let guard = S * S * S * 4;
  while (count(occ) > target && guard-- > 0) {
    const opts = [];
    for (let z = 0; z < S; z++) {
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          if (!get(occ, S, x, y, z)) continue;
          const n = neighbors(occ, S, x, y, z);
          if (n === 6) continue;
          opts.push({ x, y, z, n, j: rng() });
        }
      }
    }
    if (!opts.length) break;
    opts.sort((a, b) => a.n - b.n || a.j - b.j);
    let removed = false;
    const tries = Math.min(opts.length, 8);
    for (let t = 0; t < tries; t++) {
      const o = opts[t];
      set(occ, S, o.x, o.y, o.z, 0);
      if (isConnected(occ, S) || count(occ) <= target) {
        removed = true;
        break;
      }
      set(occ, S, o.x, o.y, o.z, 1);
    }
    if (!removed) break;
  }
  while (count(occ) < target && guard-- > 0) {
    const opts = [];
    for (let z = 0; z < S; z++) {
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          if (get(occ, S, x, y, z)) continue;
          const n = neighbors(occ, S, x, y, z);
          if (!n) continue;
          opts.push({ x, y, z, n, j: rng() });
        }
      }
    }
    if (!opts.length) break;
    opts.sort((a, b) => b.n - a.n || a.j - b.j);
    const o = opts[0];
    set(occ, S, o.x, o.y, o.z, 1);
  }
  return occ;
}

export function makeShape(rng, size, target) {
  // Try several silhouettes and keep the one closest to the target so the
  // final grow/shave pass only nudges the outline.
  const order = RECIPES.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  const tries = Math.min(order.length, 8);
  const viable = [];
  for (let t = 0; t < tries; t++) {
    const [name, fn] = order[t];
    let occ = fn(size, rng);
    if (count(occ) < 8) continue;
    const turns = (rng() * 4) | 0;
    for (let k = 0; k < turns; k++) occ = rotY(occ, size);
    if (rng() < 0.5) occ = mirrorX(occ, size);
    viable.push({ occ, name, diff: Math.abs(count(occ) - target) });
  }
  if (!viable.length) viable.push({ occ: present(size), name: 'present', diff: 999 });
  viable.sort((a, b) => a.diff - b.diff);
  const limit = Math.max(10, target * 0.22);
  const close = viable.filter((v) => v.diff <= limit);
  const choice = (close.length ? close : viable.slice(0, 1))[(rng() * (close.length || 1)) | 0];
  let best = choice.occ;
  const bestName = choice.name;
  fitCount(best, size, target, rng);
  const cells = [];
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (best[idx(x, y, z, size)]) cells.push({ x, y, z });
      }
    }
  }
  return { cells, name: bestName, size };
}
