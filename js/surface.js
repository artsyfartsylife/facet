// The surface of a polycube, cut into a grid of square cells.
//
// Every exposed voxel face is split into g x g cells. Each cell knows its
// world position, its plane (one of six axis normals) and its four in-plane
// neighbours. A neighbour is either on the same plane (kind 0), around a
// convex edge (kind 1, the surface wraps away) or up a concave wall (kind 2).
// Snakes may bend over convex edges. A lane runs straight on its plane and
// leaves the shape when it reaches a convex edge; a wall stops it for good.

export const VOXEL = 1.72;

export const AXES = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

// Index matches AXES: plane nd has normal AXES[nd] and in-plane axes u, v.
export const FACE_DEFS = [
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, -1, 0], u: [0, 0, 1], v: [1, 0, 0] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], u: [0, 1, 0], v: [1, 0, 0] },
];

// Direction d on plane nd: 0 = +u, 1 = -u, 2 = +v, 3 = -v. d ^ 1 is the reverse.
export function dirVec(nd, d) {
  const def = FACE_DEFS[nd];
  const a = d < 2 ? def.u : def.v;
  const s = d & 1 ? -1 : 1;
  return [a[0] * s, a[1] * s, a[2] * s];
}

function axisIndex(x, y, z) {
  if (x === 1) return 0;
  if (x === -1) return 1;
  if (y === 1) return 2;
  if (y === -1) return 3;
  if (z === 1) return 4;
  return 5;
}

function dirOnPlane(nd, t) {
  for (let d = 0; d < 4; d++) {
    const v = dirVec(nd, d);
    if (v[0] === t[0] && v[1] === t[1] && v[2] === t[2]) return d;
  }
  return -1;
}

export function buildSurface(voxels, g) {
  const vset = new Set(voxels.map((v) => v.x + ',' + v.y + ',' + v.z));
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const v of voxels) {
    cx += (v.x + 0.5) * g;
    cy += (v.y + 0.5) * g;
    cz += (v.z + 0.5) * g;
  }
  cx /= voxels.length;
  cy /= voxels.length;
  cz /= voxels.length;
  const s = VOXEL / g;

  const P2 = [];
  const ndList = [];
  const quads = [];
  const keyOf = (nd, x, y, z) => nd + ':' + x + ',' + y + ',' + z;
  const index = new Map();
  for (const vx of voxels) {
    for (let nd = 0; nd < 6; nd++) {
      const n = AXES[nd];
      if (vset.has(vx.x + n[0] + ',' + (vx.y + n[1]) + ',' + (vx.z + n[2]))) continue;
      const def = FACE_DEFS[nd];
      const pos = n[0] + n[1] + n[2] > 0;
      const base = [vx.x * g, vx.y * g, vx.z * g];
      if (pos) {
        base[0] += n[0] * g;
        base[1] += n[1] * g;
        base[2] += n[2] * g;
      }
      quads.push({ nd, base: base.slice(), g });
      for (let j = 0; j < g; j++) {
        for (let i = 0; i < g; i++) {
          const x = 2 * base[0] + def.u[0] * (2 * i + 1) + def.v[0] * (2 * j + 1);
          const y = 2 * base[1] + def.u[1] * (2 * i + 1) + def.v[1] * (2 * j + 1);
          const z = 2 * base[2] + def.u[2] * (2 * i + 1) + def.v[2] * (2 * j + 1);
          index.set(keyOf(nd, x, y, z), ndList.length);
          P2.push(x, y, z);
          ndList.push(nd);
        }
      }
    }
  }
  const N = ndList.length;
  const nd = Uint8Array.from(ndList);
  const p2 = Int32Array.from(P2);
  const pos = new Float32Array(N * 3);
  for (let c = 0; c < N; c++) {
    pos[c * 3] = (p2[c * 3] / 2 - cx) * s;
    pos[c * 3 + 1] = (p2[c * 3 + 1] / 2 - cy) * s;
    pos[c * 3 + 2] = (p2[c * 3 + 2] / 2 - cz) * s;
  }
  const nbr = new Int32Array(N * 4).fill(-1);
  const kind = new Int8Array(N * 4).fill(-1);
  const arrive = new Int8Array(N * 4).fill(-1);
  for (let c = 0; c < N; c++) {
    const n = AXES[nd[c]];
    const x = p2[c * 3];
    const y = p2[c * 3 + 1];
    const z = p2[c * 3 + 2];
    for (let d = 0; d < 4; d++) {
      const dv = dirVec(nd[c], d);
      let id = index.get(keyOf(nd[c], x + 2 * dv[0], y + 2 * dv[1], z + 2 * dv[2]));
      if (id != null) {
        nbr[c * 4 + d] = id;
        kind[c * 4 + d] = 0;
        arrive[c * 4 + d] = d;
        continue;
      }
      const ndConvex = axisIndex(dv[0], dv[1], dv[2]);
      id = index.get(keyOf(ndConvex, x + dv[0] - n[0], y + dv[1] - n[1], z + dv[2] - n[2]));
      if (id != null) {
        nbr[c * 4 + d] = id;
        kind[c * 4 + d] = 1;
        arrive[c * 4 + d] = dirOnPlane(ndConvex, [-n[0], -n[1], -n[2]]);
        continue;
      }
      const ndConcave = axisIndex(-dv[0], -dv[1], -dv[2]);
      id = index.get(keyOf(ndConcave, x + dv[0] + n[0], y + dv[1] + n[1], z + dv[2] + n[2]));
      if (id != null) {
        nbr[c * 4 + d] = id;
        kind[c * 4 + d] = 2;
        arrive[c * 4 + d] = dirOnPlane(ndConcave, n);
      }
    }
  }
  return { N, g, s, nd, p2, pos, nbr, kind, arrive, quads, center: [cx, cy, cz], voxels, index };
}

// The straight lane ahead of cell c in direction d. exit is false when a wall
// stands at the end, so an arrow pointing that way can never leave.
export function laneOf(S, c, d) {
  const cells = [];
  let cur = c;
  for (let guard = 0; guard < 4096; guard++) {
    const k = S.kind[cur * 4 + d];
    if (k === 0) {
      cur = S.nbr[cur * 4 + d];
      cells.push(cur);
      continue;
    }
    return { cells, exit: k !== 2, last: cur };
  }
  return { cells, exit: false, last: cur };
}

// Direction of travel arriving at cells[last] from cells[last-1].
export function headDir(S, cells) {
  const h = cells[cells.length - 1];
  const p = cells[cells.length - 2];
  for (let d = 0; d < 4; d++) {
    if (S.nbr[p * 4 + d] === h && S.kind[p * 4 + d] !== 2) return S.arrive[p * 4 + d];
  }
  return -1;
}

// Which direction steps from a to its neighbour b (or -1).
export function stepDir(S, a, b) {
  for (let d = 0; d < 4; d++) if (S.nbr[a * 4 + d] === b) return d;
  return -1;
}
