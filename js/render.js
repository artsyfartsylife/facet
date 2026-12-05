// Three.js drawing. All resting arrows live in ONE merged mesh, so a tap only
// rewrites that arrow's few vertices (never a whole face texture). Moving
// arrows are drawn by a small pool of dynamic strips rebuilt each frame.

import * as THREE from '../vendor/three.module.min.js';
import { quaternion } from './rotate.js';
import { AXES, FACE_DEFS, dirVec, stepDir } from './surface.js';

export const STROKE = 0.34; // stroke width as a fraction of a cell
const LIFT = 0.012; // how far strokes float above the white surface (cell units)
const HEAD_LEN = 0.5;
const HEAD_HALF = 0.4;

export const COLORS = {
  ink: hex('#151515'),
  red: hex('#e5383b'),
  blue: hex('#2f6bff'),
  amber: hex('#ff9f1c'),
  green: hex('#1fb96b'),
};

function hex(h) {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
}

function hsl(h, s, l) {
  const c = new THREE.Color().setHSL(h, s, l);
  return [c.r, c.g, c.b];
}

const _v = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _q = new THREE.Quaternion();

// ---- polyline helpers ------------------------------------------------------

// Path of an arrow body: points at cell centres, plus a point on the edge
// wherever the body wraps over a convex edge. norms[i] belongs to segment i.
export function bodyPolyline(S, arrow) {
  const s = S.s;
  const lift = LIFT * s * 4;
  const pts = [];
  const norms = [];
  const center = [];
  const cells = arrow.cells;
  const head = cells[cells.length - 1];
  const hn = AXES[S.nd[head]];
  const D = dirVec(S.nd[head], arrow.dir);
  const P = (c) => {
    const n = AXES[S.nd[c]];
    return [S.pos[c * 3] + n[0] * lift, S.pos[c * 3 + 1] + n[1] * lift, S.pos[c * 3 + 2] + n[2] * lift];
  };
  if (cells.length === 1) {
    const h = P(head);
    pts.push([h[0] - D[0] * s * 0.42, h[1] - D[1] * s * 0.42, h[2] - D[2] * s * 0.42], h);
    norms.push(hn);
    center.push(true, true);
    return { pts, norms, center, D, n: hn };
  }
  pts.push(P(cells[0]));
  center.push(true);
  for (let i = 1; i < cells.length; i++) {
    const a = cells[i - 1];
    const b = cells[i];
    const d = stepDir(S, a, b);
    const na = AXES[S.nd[a]];
    if (S.kind[a * 4 + d] === 1) {
      const nb = AXES[S.nd[b]];
      const dv = dirVec(S.nd[a], d);
      const e = [
        S.pos[a * 3] + dv[0] * s * 0.5 + (na[0] + nb[0]) * lift,
        S.pos[a * 3 + 1] + dv[1] * s * 0.5 + (na[1] + nb[1]) * lift,
        S.pos[a * 3 + 2] + dv[2] * s * 0.5 + (na[2] + nb[2]) * lift,
      ];
      pts.push(e);
      center.push(false);
      norms.push(na);
      norms.push(nb);
    } else {
      norms.push(na);
    }
    pts.push(P(b));
    center.push(true);
  }
  return { pts, norms, center, D, n: hn };
}

// Body + straight run along the lane + a flight off the shape.
export function motionPolyline(S, arrow, body) {
  const b = body || bodyPolyline(S, arrow);
  const s = S.s;
  const lift = LIFT * s * 4;
  const pts = b.pts.slice();
  const norms = b.norms.slice();
  const center = b.center.slice();
  const bodyEnd = pts.length - 1;
  const n = b.n;
  for (const c of arrow.lane) {
    pts.push([S.pos[c * 3] + n[0] * lift, S.pos[c * 3 + 1] + n[1] * lift, S.pos[c * 3 + 2] + n[2] * lift]);
    norms.push(n);
    center.push(false);
  }
  const last = pts[pts.length - 1];
  const D = b.D;
  const bodyLen = polyLength(b.pts);
  const K = Math.ceil(bodyLen / s) + 8;
  for (let k = 0; k <= K; k++) {
    const t = k + 0.5;
    const rise = k * k * 0.02 * s;
    pts.push([
      last[0] + D[0] * s * t + n[0] * rise,
      last[1] + D[1] * s * t + n[1] * rise,
      last[2] + D[2] * s * t + n[2] * rise,
    ]);
    norms.push(n);
    center.push(false);
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, norms, center, cum, bodyLen: cum[bodyEnd], total: cum[cum.length - 1], D, n };
}

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function polyLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}

function lerp3(a, b, f) {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

// Writes one stroke (quads per segment + arrowhead) as plain triangles.
// Returns the number of vertices written. colorAt(f) gives rgb for 0..1 along
// the stroke (0 = tail, 1 = head).
function emitStroke(pos, col, at, pts, norms, center, hw, headLen, headHalf, colorAt) {
  let o = at;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  let run = 0;
  const put = (p, c) => {
    pos[o * 3] = p[0];
    pos[o * 3 + 1] = p[1];
    pos[o * 3 + 2] = p[2];
    col[o * 3] = c[0];
    col[o * 3 + 1] = c[1];
    col[o * 3 + 2] = c[2];
    o++;
  };
  let dx = 0;
  let dy = 0;
  let dz = 1;
  for (let i = 0; i < pts.length - 1; i++) {
    const A = pts[i];
    const B = pts[i + 1];
    const n = norms[i];
    let ex = B[0] - A[0];
    let ey = B[1] - A[1];
    let ez = B[2] - A[2];
    const L = Math.hypot(ex, ey, ez) || 1e-6;
    ex /= L;
    ey /= L;
    ez /= L;
    dx = ex;
    dy = ey;
    dz = ez;
    // side = n x dir
    const sx = (n[1] * ez - n[2] * ey) * hw;
    const sy = (n[2] * ex - n[0] * ez) * hw;
    const sz = (n[0] * ey - n[1] * ex) * hw;
    const ea = center[i] ? hw : 0;
    const eb = center[i + 1] ? hw : 0;
    const a = [A[0] - ex * ea, A[1] - ey * ea, A[2] - ez * ea];
    const b = [B[0] + ex * eb, B[1] + ey * eb, B[2] + ez * eb];
    const ca = colorAt(total ? run / total : 1);
    run += L;
    const cb = colorAt(total ? run / total : 1);
    put([a[0] - sx, a[1] - sy, a[2] - sz], ca);
    put([a[0] + sx, a[1] + sy, a[2] + sz], ca);
    put([b[0] + sx, b[1] + sy, b[2] + sz], cb);
    put([a[0] - sx, a[1] - sy, a[2] - sz], ca);
    put([b[0] + sx, b[1] + sy, b[2] + sz], cb);
    put([b[0] - sx, b[1] - sy, b[2] - sz], cb);
  }
  // arrowhead
  const H = pts[pts.length - 1];
  const n = norms[norms.length - 1];
  const sx = (n[1] * dz - n[2] * dy) * headHalf;
  const sy = (n[2] * dx - n[0] * dz) * headHalf;
  const sz = (n[0] * dy - n[1] * dx) * headHalf;
  const back = headLen * 0.2;
  const tip = [H[0] + dx * headLen * 0.8, H[1] + dy * headLen * 0.8, H[2] + dz * headLen * 0.8];
  const base = [H[0] - dx * back, H[1] - dy * back, H[2] - dz * back];
  const ch = colorAt(1);
  put(tip, ch);
  put([base[0] + sx, base[1] + sy, base[2] + sz], ch);
  put([base[0] - sx, base[1] - sy, base[2] - sz], ch);
  return o - at;
}

function strokeVertexCount(pts) {
  return (pts.length - 1) * 6 + 3;
}

// Cut [s0, s1] out of a polyline (arc length).
function windowOf(m, s0, s1) {
  const { pts, norms, center, cum } = m;
  const outP = [];
  const outN = [];
  const outC = [];
  const at = (sv) => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < sv) i++;
    const span = cum[i] - cum[i - 1] || 1;
    const f = Math.max(0, Math.min(1, (sv - cum[i - 1]) / span));
    return { p: lerp3(pts[i - 1], pts[i], f), seg: i - 1 };
  };
  const a = at(s0);
  const b = at(s1);
  outP.push(a.p);
  outC.push(true);
  for (let i = a.seg + 1; i <= b.seg; i++) {
    outN.push(norms[i - 1]);
    outP.push(pts[i]);
    outC.push(center[i]);
  }
  outN.push(norms[b.seg]);
  outP.push(b.p);
  outC.push(false);
  return { pts: outP, norms: outN, center: outC };
}

// ---- stage ----------------------------------------------------------------

export class Stage {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.renderer =
      opts.renderer ||
      new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.08, 80);
    this.raycaster = new THREE.Raycaster();
    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xe8eef4, 1.3));
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const dir = new THREE.DirectionalLight(0xffffff, 0.55);
    dir.position.set(2.2, 5.4, 3.4);
    this.scene.add(dir);
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.dist = 8;
    this.override = null;
    this.dirty = true;
    this.surfaceMesh = null;
    this.arrowMesh = null;
    this.whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
    this.inkMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    this.fxMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.guideMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6,
    });
    this.guideMesh = null;
    this.pool = [];
    this.resize();
  }

  clear() {
    if (this.surfaceMesh) {
      this.pivot.remove(this.surfaceMesh);
      this.surfaceMesh.geometry.dispose();
    }
    if (this.arrowMesh) {
      this.pivot.remove(this.arrowMesh);
      this.arrowMesh.geometry.dispose();
    }
    this.surfaceMesh = null;
    this.arrowMesh = null;
    this.setGuides([]);
    for (const p of this.pool) p.visible = false;
  }

  // Dashed guide lines from arrow heads along their lanes. Each guide is
  // { arrow, steps, blocked }: blocked lines stop at the blocking cell, clear
  // ones run off the edge with a small arrowhead.
  setGuides(guides) {
    if (this.guideMesh) {
      this.pivot.remove(this.guideMesh);
      this.guideMesh.geometry.dispose();
      this.guideMesh = null;
      this.dirty = true;
    }
    if (!guides.length || !this.S) return;
    const S = this.S;
    const s = S.s;
    const lift = LIFT * s * 7;
    const hw = 0.1 * s;
    const DASH = 0.42 * s;
    const GAP = 0.26 * s;
    const lines = [];
    let total = 0;
    for (const g of guides) {
      const a = g.arrow;
      const head = a.cells[a.cells.length - 1];
      const n = AXES[S.nd[head]];
      const D = dirVec(S.nd[head], a.dir);
      const P = (c, k) => [
        S.pos[c * 3] + n[0] * lift + D[0] * s * k,
        S.pos[c * 3 + 1] + n[1] * lift + D[1] * s * k,
        S.pos[c * 3 + 2] + n[2] * lift + D[2] * s * k,
      ];
      const start = P(head, 0.62);
      let end;
      if (g.blocked) end = P(a.lane[g.steps], -0.5);
      else end = a.lane.length ? P(a.lane[a.lane.length - 1], 1.6) : P(head, 2.1);
      const L = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
      const color = g.blocked ? COLORS.amber : COLORS.green;
      const dashes = [];
      for (let t = 0; t < L - 1e-6; t += DASH + GAP) {
        const t1 = Math.min(L, t + DASH);
        dashes.push([t / L, t1 / L]);
      }
      lines.push({ start, end, n, color, dashes, blocked: g.blocked });
      total += dashes.length * 9 + 3;
    }
    const pos = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    let at = 0;
    for (const ln of lines) {
      const pt = (f) => lerp3(ln.start, ln.end, f);
      ln.dashes.forEach(([f0, f1], i) => {
        const last = i === ln.dashes.length - 1 && !ln.blocked;
        at += emitStroke(pos, col, at, [pt(f0), pt(f1)], [ln.n], [false, false], hw, last ? 0.45 * s : 0, last ? 0.26 * s : 0, () => ln.color);
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, at * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, at * 3), 3));
    this.guideMesh = new THREE.Mesh(geo, this.guideMat);
    this.guideMesh.frustumCulled = false;
    this.guideMesh.renderOrder = 2;
    this.pivot.add(this.guideMesh);
    this.dirty = true;
  }

  load(puzzle) {
    this.clear();
    this.puzzle = puzzle;
    this.override = null;
    const S = puzzle.surface;
    this.S = S;
    // White surface: one quad per exposed voxel face.
    const s = S.s;
    const wp = [];
    const wn = [];
    for (const q of S.quads) {
      const def = FACE_DEFS[q.nd];
      const n = AXES[q.nd];
      const corner = (i, j) => [
        (q.base[0] + def.u[0] * i * q.g + def.v[0] * j * q.g - S.center[0]) * s,
        (q.base[1] + def.u[1] * i * q.g + def.v[1] * j * q.g - S.center[1]) * s,
        (q.base[2] + def.u[2] * i * q.g + def.v[2] * j * q.g - S.center[2]) * s,
      ];
      const a = corner(0, 0);
      const b = corner(1, 0);
      const c = corner(1, 1);
      const d = corner(0, 1);
      for (const p of [a, b, c, a, c, d]) {
        wp.push(p[0], p[1], p[2]);
        wn.push(n[0], n[1], n[2]);
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
    wg.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3));
    this.surfaceMesh = new THREE.Mesh(wg, this.whiteMat);
    this.surfaceMesh.material.side = THREE.DoubleSide;
    this.pivot.add(this.surfaceMesh);

    // All arrows in one mesh.
    const hw = (STROKE * s) / 2;
    let total = 0;
    const polys = puzzle.arrows.map((a) => {
      const b = bodyPolyline(S, a);
      a.body = b;
      total += strokeVertexCount(b.pts);
      return b;
    });
    const pos = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    let at = 0;
    const ink = COLORS.ink;
    puzzle.arrows.forEach((a, i) => {
      const b = polys[i];
      a.vStart = at;
      a.vCount = emitStroke(pos, col, at, b.pts, b.norms, b.center, hw, HEAD_LEN * s, HEAD_HALF * s, () => ink);
      at += a.vCount;
    });
    this.basePos = pos.slice();
    const g = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3);
    pa.setUsage(THREE.DynamicDrawUsage);
    const ca = new THREE.BufferAttribute(col, 3);
    ca.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', pa);
    g.setAttribute('color', ca);
    g.computeBoundingSphere();
    this.arrowMesh = new THREE.Mesh(g, this.inkMat);
    this.arrowMesh.frustumCulled = false;
    this.arrowMesh.renderOrder = 1;
    this.pivot.add(this.arrowMesh);
    this.dirty = true;
  }

  _range(attr, a) {
    attr.addUpdateRange(a.vStart * 3, a.vCount * 3);
    attr.needsUpdate = true;
  }

  setColor(a, rgb) {
    const attr = this.arrowMesh.geometry.attributes.color;
    const arr = attr.array;
    for (let i = a.vStart * 3, e = (a.vStart + a.vCount) * 3; i < e; i += 3) {
      arr[i] = rgb[0];
      arr[i + 1] = rgb[1];
      arr[i + 2] = rgb[2];
    }
    this._range(attr, a);
    this.dirty = true;
  }

  setVisible(a, on) {
    const attr = this.arrowMesh.geometry.attributes.position;
    const arr = attr.array;
    const s = a.vStart * 3;
    const e = (a.vStart + a.vCount) * 3;
    if (on) arr.set(this.basePos.subarray(s, e), s);
    else arr.fill(0, s, e);
    this._range(attr, a);
    this.dirty = true;
  }

  // Dynamic strip for a moving arrow. Returns a handle with .update(s0, s1, colorAt).
  strip(slot) {
    while (this.pool.length <= slot) {
      const cap = 1400;
      const g = new THREE.BufferGeometry();
      const pa = new THREE.BufferAttribute(new Float32Array(cap * 3), 3);
      pa.setUsage(THREE.DynamicDrawUsage);
      const ca = new THREE.BufferAttribute(new Float32Array(cap * 3), 3);
      ca.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', pa);
      g.setAttribute('color', ca);
      g.setDrawRange(0, 0);
      const m = new THREE.Mesh(g, this.fxMat);
      m.frustumCulled = false;
      m.renderOrder = 3;
      m.visible = false;
      m.userData.cap = cap;
      this.pivot.add(m);
      this.pool.push(m);
    }
    return this.pool[slot];
  }

  drawMoving(slot, motion, s0, colorAt) {
    const m = this.strip(slot);
    const S = this.S;
    const win = windowOf(motion, s0, s0 + motion.bodyLen);
    const need = strokeVertexCount(win.pts);
    if (need > m.userData.cap) return;
    const g = m.geometry;
    const hw = (STROKE * S.s) / 2;
    const n = emitStroke(
      g.attributes.position.array,
      g.attributes.color.array,
      0,
      win.pts,
      win.norms,
      win.center,
      hw,
      HEAD_LEN * S.s,
      HEAD_HALF * S.s,
      colorAt
    );
    g.attributes.position.clearUpdateRanges();
    g.attributes.color.clearUpdateRanges();
    g.attributes.position.addUpdateRange(0, n * 3);
    g.attributes.color.addUpdateRange(0, n * 3);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.setDrawRange(0, n);
    m.visible = true;
    this.dirty = true;
  }

  hideMoving(slot) {
    if (this.pool[slot] && this.pool[slot].visible) {
      this.pool[slot].visible = false;
      this.dirty = true;
    }
  }

  hideAllMoving() {
    for (let i = 0; i < this.pool.length; i++) this.hideMoving(i);
  }

  // ---- camera ----

  radius() {
    if (!this.S) return 1.5;
    let r = 0.6;
    const p = this.S.pos;
    for (let i = 0; i < p.length; i += 3) r = Math.max(r, Math.hypot(p[i], p[i + 1], p[i + 2]));
    return r + this.S.s * 0.7;
  }

  desiredDist() {
    const h = this.canvas.clientHeight || 844;
    const w = this.canvas.clientWidth || 390;
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * (w / h);
    const radius = this.radius() * 1.04;
    const distFit = Math.max(radius / tanV, radius / tanH);
    const cell = this.S ? this.S.s : 0.17;
    const dist24 = (cell * h) / (24 * 2 * tanV);
    // Cells about 24px, unless that would push the shape well off screen.
    return Math.min(distFit * 0.95, Math.max(dist24, distFit * 0.8));
  }

  applySpin(spin) {
    if (this.override) {
      this.pivot.quaternion.copy(this.override);
    } else {
      const q = quaternion(spin);
      this.pivot.quaternion.set(q.x, q.y, q.z, q.w);
    }
    this.dirty = true;
  }

  orientNormal(n) {
    _v.set(n[0], n[1], n[2]).normalize();
    this.override = new THREE.Quaternion().setFromUnitVectors(_v, new THREE.Vector3(0, 0, 1));
    this.pivot.quaternion.copy(this.override);
    this.pivot.updateMatrixWorld(true);
    this.dirty = true;
  }

  clearOrient() {
    this.override = null;
  }

  updateCamera() {
    const h = this.canvas.clientHeight || 844;
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    let d = this.desiredDist() / this.zoom;
    const cell = this.S ? this.S.s : 0.17;
    const dClose = (cell * h) / (80 * 2 * tan);
    const dFar = (cell * h) / (12 * 2 * tan);
    d = Math.max(dClose, Math.min(dFar, d));
    this.dist = d;
    this.camera.position.set(this.panX, this.panY + 0.3, d);
    this.camera.lookAt(this.panX, this.panY - 0.05, 0);
    this.camera.updateMatrixWorld(true);
  }

  addZoom(f) {
    this.zoom = Math.max(0.6, Math.min(3, this.zoom * f));
    this.dirty = true;
  }

  pan(dx, dy) {
    const h = this.canvas.clientHeight || 1;
    const visible = 2 * this.dist * Math.tan((this.camera.fov * Math.PI) / 360);
    const k = visible / h;
    this.panX -= dx * k;
    this.panY += dy * k;
    this.dirty = true;
  }

  // ---- picking / projection ----

  // Surface cell under a screen point, or -1.
  pickCell(clientX, clientY) {
    if (!this.surfaceMesh) return -1;
    const rect = this.canvas.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.pivot.updateMatrixWorld(true);
    this.raycaster.setFromCamera(_ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.surfaceMesh, false);
    if (!hits.length) return -1;
    const hit = hits[0];
    const local = this.pivot.worldToLocal(hit.point.clone());
    // The hit side always faces the camera, so the outward normal is the
    // face's axis signed against the ray (winding can't be trusted).
    const fn = hit.face.normal;
    const ax = Math.abs(fn.x) > 0.5 ? 0 : Math.abs(fn.y) > 0.5 ? 1 : 2;
    const dir = this.raycaster.ray.direction.clone().transformDirection(this.pivot.matrixWorld.clone().invert());
    const comp = ax === 0 ? dir.x : ax === 1 ? dir.y : dir.z;
    const nd = ax * 2 + (comp > 0 ? 1 : 0);
    const S = this.S;
    const n = AXES[nd];
    const P = [local.x / S.s + S.center[0], local.y / S.s + S.center[1], local.z / S.s + S.center[2]];
    const key2 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      if (n[k] !== 0) key2[k] = Math.round(P[k]) * 2;
      else key2[k] = Math.floor(P[k]) * 2 + 1;
    }
    const id = S.index.get(nd + ':' + key2[0] + ',' + key2[1] + ',' + key2[2]);
    return id == null ? -1 : id;
  }

  projectCell(c) {
    const S = this.S;
    _v.set(S.pos[c * 3], S.pos[c * 3 + 1], S.pos[c * 3 + 2]);
    this.pivot.updateMatrixWorld(true);
    _v.applyMatrix4(this.pivot.matrixWorld);
    _v.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return { x: (_v.x * 0.5 + 0.5) * rect.width + rect.left, y: (-_v.y * 0.5 + 0.5) * rect.height + rect.top };
  }

  // How much a cell's plane faces the viewer right now (1 = straight on).
  facing(c) {
    const n = AXES[this.S.nd[c]];
    _v.set(n[0], n[1], n[2]).applyQuaternion(this.pivot.getWorldQuaternion(_q));
    return _v.z;
  }

  cellPixels() {
    const a = this.projectCell(0);
    const S = this.S;
    const nb = S.nbr[0];
    const b = this.projectCell(nb);
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  render() {
    if (!this.dirty) return false;
    this.dirty = false;
    this.updateCamera();
    this.renderer.render(this.scene, this.camera);
    return true;
  }

  // Measure the canvas and fit the drawing and the camera to it. Only the
  // view changes here; the puzzle and the cube's turn are left alone.
  resize() {
    const win = typeof window !== 'undefined' ? window : {};
    const w = this.canvas.clientWidth || win.innerWidth || 390;
    const h = this.canvas.clientHeight || win.innerHeight || 844;
    this.viewW = w;
    this.viewH = h;
    this.renderer.setPixelRatio(Math.min(2, win.devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  // Called every frame: if the canvas is now a different size from the one
  // we drew for, fit to it. iOS often reports the old size in the events it
  // fires when the phone turns, so this catches the real size once it settles.
  syncSize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w > 0 && h > 0 && (w !== this.viewW || h !== this.viewH)) {
      this.resize();
      return true;
    }
    return false;
  }
}

// Bright trail on a moving arrow: red at the tail through to blue at the head.
export function rainbow(f) {
  return hsl(0.62 * f, 0.92, 0.55);
}
