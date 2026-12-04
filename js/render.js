import * as THREE from '../vendor/three.module.min.js';
import { quaternion } from './rotate.js';

const DIRS = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _basis = new THREE.Matrix4();

function cellToWorld(face, u, v, lift, out) {
  const fu = (u + 0.5) / face.gw;
  const fv = (v + 0.5) / face.gh;
  out.set(
    face.ox + face.u[0] * fu * face.su + face.v[0] * fv * face.sv + face.n[0] * lift,
    face.oy + face.u[1] * fu * face.su + face.v[1] * fv * face.sv + face.n[1] * lift,
    face.oz + face.u[2] * fu * face.su + face.v[2] * fv * face.sv + face.n[2] * lift
  );
  return out;
}

function cellsOnFace(arrow, faceId) {
  const run = [];
  if (arrow.tail) {
    for (const c of arrow.tail) if (c.face === faceId) run.push(c);
  }
  for (const c of arrow.cells) {
    const f = c.face != null ? c.face : arrow.face;
    if (f === faceId) run.push(c);
  }
  return run;
}

function drawArrow(ctx, arrow, faceId, gw, gh, w, h) {
  const cells = cellsOnFace(arrow, faceId);
  if (cells.length === 0) return null;
  const sx = w / gw;
  const sy = h / gh;
  const pt = (c) => ({ x: (c.u + 0.5) * sx, y: h - (c.v + 0.5) * sy });
  const edge = (c) => {
    let x = c.u;
    let y = c.v;
    if (c.u === 0) x = -0.45;
    else if (c.u === gw - 1) x = gw - 0.55;
    if (c.v === 0) y = -0.45;
    else if (c.v === gh - 1) y = gh - 0.55;
    if (x === c.u && y === c.v) return null;
    return { x: (x + 0.5) * sx, y: h - (y + 0.5) * sy };
  };
  ctx.beginPath();
  const otherFace = (arrow.tail && arrow.tail.some((c) => c.face !== faceId))
    || arrow.cells.some((c) => (c.face != null ? c.face : arrow.face) !== faceId);
  const firstEdge = edge(cells[0]);
  if (firstEdge && otherFace) ctx.moveTo(firstEdge.x, firstEdge.y);
  else {
    const p0 = pt(cells[0]);
    ctx.moveTo(p0.x, p0.y);
  }
  for (const c of cells) {
    const p = pt(c);
    ctx.lineTo(p.x, p.y);
  }
  const last = cells[cells.length - 1];
  const headIsHere = arrow.face === faceId && last.u === arrow.cells[arrow.cells.length - 1].u && last.v === arrow.cells[arrow.cells.length - 1].v;
  if (!headIsHere) {
    const tip = edge(last);
    if (tip) ctx.lineTo(tip.x, tip.y);
  }
  const head = pt(arrow.cells[arrow.cells.length - 1]);
  return headIsHere ? { head, d: DIRS[arrow.dir], sx, sy } : { head: null, d: DIRS[arrow.dir], sx, sy };
}

function paintFace(canvas, face, arrows, skipId, hintId) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const list = [];
  for (const a of arrows) {
    if (a.id === skipId || a.gone || a.visual) continue;
    if (!cellsOnFace(a, face.id).length) continue;
    list.push(a);
  }
  for (const a of list) {
    drawArrow(ctx, a, face.id, face.gw, face.gh, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = (w / face.gw) * 0.22;
    ctx.stroke();
  }
  for (const a of list) {
    const info = drawArrow(ctx, a, face.id, face.gw, face.gh, w, h);
    ctx.strokeStyle = a.id === hintId ? '#2f6bff' : '#161616';
    ctx.lineWidth = (w / face.gw) * 0.13;
    ctx.stroke();
    if (!info || !info.head) continue;
    const len = info.sx * 0.28;
    const wid = info.sx * 0.16;
    const hx = info.d.x;
    const hy = -info.d.y;
    const px = -hy;
    const py = hx;
    ctx.beginPath();
    ctx.moveTo(info.head.x + hx * len, info.head.y + hy * len);
    ctx.lineTo(info.head.x - hx * len * 0.15 + px * wid, info.head.y - hy * len * 0.15 + py * wid);
    ctx.lineTo(info.head.x - hx * len * 0.15 - px * wid, info.head.y - hy * len * 0.15 - py * wid);
    ctx.closePath();
    ctx.fillStyle = a.id === hintId ? '#2f6bff' : '#161616';
    ctx.fill();
  }
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.08, 80);
    this.raycaster = new THREE.Raycaster();
    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xeef3f7, 1.25));
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const dir = new THREE.DirectionalLight(0xffffff, 0.55);
    dir.position.set(2.2, 5.4, 3.4);
    this.scene.add(dir);
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.dist = 8;
    this.intro = 1;
    this.faceMeshes = [];
    this.textures = [];
    this.override = null;
    this.spin = null;

    this.ribbons = [];
    this.skip = new Set();
    this.resize();
  }

  clear() {
    for (const m of this.faceMeshes) {
      this.pivot.remove(m);
      m.geometry.dispose();
      if (m.material.map) m.material.map.dispose();
      m.material.dispose();
    }
    for (const t of this.textures) t.dispose();
    this.faceMeshes = [];
    this.textures = [];
    this.white = [];
    for (const m of this.whiteMeshes || []) {
      this.pivot.remove(m);
      m.geometry.dispose();
    }
    this.whiteMeshes = [];
  }

  load(puzzle) {
    this.clear();
    this.puzzle = puzzle;
    this.intro = 1;
    this.override = null;
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0 });
    this.whiteMat = whiteMat;
    for (const face of puzzle.faces) {
      const plane = new THREE.PlaneGeometry(face.su, face.sv);
      plane.translate(face.su / 2, face.sv / 2, 0);
      const mesh = new THREE.Mesh(plane, whiteMat);
      _basis.makeBasis(
        new THREE.Vector3(face.u[0], face.u[1], face.u[2]),
        new THREE.Vector3(face.v[0], face.v[1], face.v[2]),
        new THREE.Vector3(face.n[0], face.n[1], face.n[2])
      );
      _basis.setPosition(face.ox, face.oy, face.oz);
      mesh.matrix.copy(_basis);
      mesh.matrixAutoUpdate = false;
      mesh.userData.face = face.id;
      this.pivot.add(mesh);
      this.whiteMeshes.push(mesh);

      const px = Math.max(48, Math.min(64, Math.floor(960 / Math.max(face.gw, face.gh))));
      const canvas = document.createElement('canvas');
      canvas.width = face.gw * px;
      canvas.height = face.gh * px;
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      map.generateMipmaps = false;
      map.minFilter = THREE.LinearFilter;
      map.magFilter = THREE.LinearFilter;
      const decalGeo = new THREE.PlaneGeometry(face.su - 0.03, face.sv - 0.03);
      decalGeo.translate(face.su / 2, face.sv / 2, 0);
      const decal = new THREE.Mesh(
        decalGeo,
        new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
      );
      const lift = _basis.clone();
      lift.elements[12] += face.n[0] * 0.012;
      lift.elements[13] += face.n[1] * 0.012;
      lift.elements[14] += face.n[2] * 0.012;
      decal.matrix.copy(lift);
      decal.matrixAutoUpdate = false;
      decal.userData.face = face.id;
      decal.userData.canvas = canvas;
      decal.renderOrder = 1;
      this.pivot.add(decal);
      this.faceMeshes.push(decal);
      this.textures.push(map);
    }
    this.redraw();
    this.dist = this.desiredDist();
  }

  redraw(skipId = -1, hintId = -1) {
    if (!this.puzzle) return;
    for (const mesh of this.faceMeshes) {
      const face = this.puzzle.faces[mesh.userData.face];
      paintFace(mesh.userData.canvas, face, this.puzzle.arrows, skipId, hintId);
      mesh.material.map.needsUpdate = true;
    }
  }

  minCell() {
    let m = 1;
    for (const f of this.puzzle.faces) m = Math.min(m, f.su / f.gw, f.sv / f.gh);
    return m;
  }

  radius() {
    let r = 0.6;
    if (!this.puzzle) return r;
    for (const f of this.puzzle.faces) {
      for (const u of [0, f.su]) {
        for (const v of [0, f.sv]) {
          const x = f.ox + f.u[0] * u + f.v[0] * v;
          const y = f.oy + f.u[1] * u + f.v[1] * v;
          const z = f.oz + f.u[2] * u + f.v[2] * v;
          r = Math.max(r, Math.hypot(x, y, z));
        }
      }
    }
    return r;
  }

  desiredDist() {
    const h = this.canvas.clientHeight || 844;
    const w = this.canvas.clientWidth || 390;
    const fov = (this.camera.fov * Math.PI) / 180;
    const tanV = Math.tan(fov / 2);
    const tanH = tanV * (w / h);
    const cell = this.minCell();
    const dist30 = (cell * h) / (30 * 2 * tanV);
    const radius = this.radius() * 1.08;
    const distFit = Math.max(radius / tanV, radius / tanH);
    return Math.min(distFit, dist30) * 0.9;
  }

  applySpin(spin) {
    this.spin = spin;
    if (this.override) {
      this.pivot.quaternion.copy(this.override);
      return;
    }
    const q = quaternion(spin);
    this.pivot.quaternion.set(q.x, q.y, q.z, q.w);
  }

  orientFace(face) {
    const n = new THREE.Vector3(face.n[0], face.n[1], face.n[2]);
    this.override = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 0, 1));
    this.pivot.quaternion.copy(this.override);
    this.pivot.updateMatrixWorld(true);
  }

  clearOrient() {
    this.override = null;
  }

  lookToward(x, y, z) {
    const n = new THREE.Vector3(x, y, z);
    if (n.lengthSq() < 1e-6) return;
    n.normalize();
    this.override = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 0, 1));
    this.pivot.quaternion.copy(this.override);
    this.pivot.updateMatrixWorld(true);
  }

  updateCamera() {
    const h = this.canvas.clientHeight || 844;
    const fov = (this.camera.fov * Math.PI) / 180;
    let dist = this.desiredDist() / this.zoom;
    const cell = this.puzzle ? this.minCell() : 0.2;
    const dClose = (cell * h) / (72 * 2 * Math.tan(fov / 2));
    const dFar = (cell * h) / (26 * 2 * Math.tan(fov / 2));
    dist = Math.max(dClose, Math.min(dFar, dist));
    this.dist = dist;
    this.camera.position.set(this.panX, this.panY + 0.35, dist);
    this.camera.lookAt(this.panX, this.panY - 0.05, 0);
    this.camera.updateMatrixWorld(true);
  }

  addZoom(f) {
    this.zoom = Math.max(0.65, Math.min(2.3, this.zoom * f));
  }

  pan(dx, dy) {
    const h = this.canvas.clientHeight || 1;
    const fov = (this.camera.fov * Math.PI) / 180;
    const visible = 2 * this.dist * Math.tan(fov / 2);
    const scale = visible / h;
    this.panX -= dx * scale;
    this.panY += dy * scale;
  }

  projectCell(face, u, v) {
    cellToWorld(face, u, v, 0.02, _v);
    this.pivot.updateMatrixWorld(true);
    _v.applyMatrix4(this.pivot.matrixWorld);
    this.camera.updateMatrixWorld(true);
    _v.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (_v.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-_v.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  }

  projectObjectPoint(x, y, z) {
    _v.set(x, y, z);
    this.pivot.updateMatrixWorld(true);
    _v.applyMatrix4(this.pivot.matrixWorld);
    _v.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (_v.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-_v.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  }

  pick(clientX, clientY, arrows) {
    if (!this.faceMeshes.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(_ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.faceMeshes, false);
    if (!hits.length) return null;
    const hit = hits[0];
    const faceId = hit.object.userData.face;
    const face = this.puzzle.faces[faceId];
    const cu = hit.uv.x * face.gw - 0.5;
    const cv = hit.uv.y * face.gh - 0.5;
    let best = null;
    let bestD = 0.32;
    for (const a of arrows) {
      if (a.gone) continue;
      const cells = [];
      if (a.tail) for (const c of a.tail) if (c.face === faceId) cells.push(c);
      for (const c of a.cells) {
        if ((c.face != null ? c.face : a.face) === faceId) cells.push(c);
      }
      if (cells.length < 1) continue;
      for (let i = 0; i < cells.length - 1; i++) {
        const d = segDist(cu, cv, cells[i].u, cells[i].v, cells[i + 1].u, cells[i + 1].v);
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      const h = cells[cells.length - 1];
      const dd = Math.hypot(cu - h.u, cv - h.v);
      if (dd < bestD) {
        bestD = dd;
        best = a;
      }
    }
    return best;
  }

  cellPixels() {
    const cell = this.minCell();
    const p = this.projectObjectPoint(0, 0, 0);
    const q = this.projectObjectPoint(cell, 0, 0);
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  makeRibbon() {
    const maxV = 96 * 2;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(maxV * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: 0x2f6bff, side: THREE.DoubleSide, depthWrite: false })
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.visible = false;
    mesh.userData.pos = pos;
    this.pivot.add(mesh);
    this.ribbons.push(mesh);
    return mesh;
  }

  showRibbon(slot, points, color) {
    while (this.ribbons.length <= slot) this.makeRibbon();
    const mesh = this.ribbons[slot];
    if (!points || points.length < 2) {
      mesh.visible = false;
      return;
    }
    const nrm = new THREE.Vector3(points.normal[0], points.normal[1], points.normal[2]);
    const hw = points.half * 0.13;
    const count = Math.min(points.length, 96);
    const pos = mesh.userData.pos;
    // Colored ribbon uses the first half of the buffer? We only have one geo shared.
    // Draw the colored strip; halo is skipped to avoid fighting the same buffer.
    for (let i = 0; i < count; i++) {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(count - 1, i + 1)];
      _a.set(next.x - prev.x, next.y - prev.y, next.z - prev.z);
      if (_a.lengthSq() < 1e-8) _a.set(1, 0, 0);
      _b.crossVectors(_a, nrm);
      if (_b.lengthSq() < 1e-8) _b.set(0, 1, 0);
      _b.normalize();
      const p = points[i];
      pos[i * 6] = p.x - _b.x * hw;
      pos[i * 6 + 1] = p.y - _b.y * hw;
      pos[i * 6 + 2] = p.z - _b.z * hw;
      pos[i * 6 + 3] = p.x + _b.x * hw;
      pos[i * 6 + 4] = p.y + _b.y * hw;
      pos[i * 6 + 5] = p.z + _b.z * hw;
    }
    mesh.geometry.attributes.position.needsUpdate = true;
    mesh.geometry.setDrawRange(0, count * 2);
    const index = mesh.userData.index || (mesh.userData.index = []);
    index.length = 0;
    for (let i = 0; i < count - 1; i++) {
      const o = i * 2;
      index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    mesh.geometry.setIndex(index);
    mesh.geometry.computeBoundingSphere();
    mesh.material.color.set(color);
    mesh.visible = true;
  }

  hideRibbon(slot) {
    if (this.ribbons[slot]) this.ribbons[slot].visible = false;
  }

  hideRibbons() {
    for (const mesh of this.ribbons) mesh.visible = false;
  }

  tick(dt) {
    if (this.intro > 0) this.intro = Math.max(0, this.intro - dt / 0.5);
    const k = this.intro > 0 ? 1 - this.intro : 1;
    const s = 0.9 + 0.1 * (k * k * (3 - 2 * k));
    this.pivot.scale.setScalar(s);
    this.updateCamera();
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }
}

function segDist(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const l2 = abx * abx + aby * aby;
  let t = l2 ? ((px - ax) * abx + (py - ay) * aby) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = ax + abx * t - px;
  const dy = ay + aby * t - py;
  return Math.hypot(dx, dy);
}

function pathCells(arrow) {
  const out = [];
  if (arrow.tail) for (const c of arrow.tail) out.push(c);
  for (const c of arrow.cells) out.push({ face: c.face != null ? c.face : arrow.face, u: c.u, v: c.v });
  return out;
}

export function buildSnakePoints(faces, arrow, shift, samples) {
  const face = faces[arrow.face];
  const pts = [];
  const seq = pathCells(arrow);
  for (const c of seq) {
    cellToWorld(faces[c.face], c.u, c.v, 0.03, _c);
    pts.push({ x: _c.x, y: _c.y, z: _c.z });
  }
  const d = DIRS[arrow.dir];
  const head = arrow.cells[arrow.cells.length - 1];
  const extra = arrow.lane.length + seq.length + 4;
  const bodyCount = seq.length;
  for (let i = 1; i <= extra; i++) {
    const u = head.u + d.x * i;
    const v = head.v + d.y * i;
    const lift = 0.03 + Math.max(0, i - arrow.lane.length) * (face.su / face.gw) * 0.12;
    cellToWorld(face, u, v, lift, _c);
    pts.push({ x: _c.x, y: _c.y, z: _c.z });
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z));
  }
  const bodyLen = cum[bodyCount - 1] || face.su / face.gw;
  const start = Math.max(0, Math.min(cum[cum.length - 1] - bodyLen, shift));
  const out = [];
  const n = Math.max(2, samples);
  for (let i = 0; i <= n; i++) {
    const dist = start + (bodyLen * i) / n;
    out.push(pointAlong(pts, cum, dist));
  }
  out.normal = face.n;
  out.half = Math.min(face.su / face.gw, face.sv / face.gh);
  out.bodyLen = bodyLen;
  out.total = cum[cum.length - 1];
  return out;
}

function pointAlong(pts, cum, dist) {
  if (dist <= 0) return { x: pts[0].x, y: pts[0].y, z: pts[0].z };
  const last = cum.length - 1;
  if (dist >= cum[last]) return { x: pts[last].x, y: pts[last].y, z: pts[last].z };
  let i = 1;
  while (cum[i] < dist) i++;
  const span = cum[i] - cum[i - 1] || 1;
  const f = (dist - cum[i - 1]) / span;
  return {
    x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f,
    y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f,
    z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * f,
  };
}

export function bodyLength(faces, arrow) {
  const seq = [];
  if (arrow.tail) for (const c of arrow.tail) seq.push(c);
  for (const c of arrow.cells) seq.push({ face: c.face != null ? c.face : arrow.face, u: c.u, v: c.v });
  let n = 0;
  for (let i = 1; i < seq.length; i++) {
    cellToWorld(faces[seq[i - 1].face], seq[i - 1].u, seq[i - 1].v, 0, _a);
    cellToWorld(faces[seq[i].face], seq[i].u, seq[i].v, 0, _b);
    n += _a.distanceTo(_b);
  }
  const face = faces[arrow.face];
  return Math.max(n, face.su / face.gw);
}
