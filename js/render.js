import * as THREE from '../vendor/three.module.min.js';
import { CELL, CUBE, DIR_VEC, VIEW } from './constants.js';

const _view = new THREE.Vector3(VIEW[0], VIEW[1], VIEW[2]).normalize();
const _up = new THREE.Vector3(0, 1, 0);
const _right = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _look = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _mat = new THREE.Matrix4();
const _basis = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _eulerDummy = new THREE.Object3D();
const _color = new THREE.Color();
const _red = new THREE.Color('#ff4d4d');
const _local = new THREE.Vector3();

function gridToWorld(x, y, z, S, out) {
  const o = (S - 1) / 2;
  out.set((x - o) * CELL, (y - o) * CELL, (z - o) * CELL);
  return out;
}

function makeArrowTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 256);
  function path() {
    g.beginPath();
    g.moveTo(46, 128 - 20);
    g.lineTo(132, 128 - 20);
    g.lineTo(132, 128 - 54);
    g.lineTo(214, 128);
    g.lineTo(132, 128 + 54);
    g.lineTo(132, 128 + 20);
    g.lineTo(46, 128 + 20);
    g.closePath();
  }
  path();
  g.strokeStyle = 'rgba(255,255,255,0.96)';
  g.lineWidth = 26;
  g.lineJoin = 'round';
  g.stroke();
  path();
  g.fillStyle = '#1c1917';
  g.fill();
  path();
  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.lineWidth = 7;
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function bevelMaterial() {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (shader) => {
    if (!shader.fragmentShader.includes('#include <color_fragment>')) return;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLp = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLp;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 ap = abs(vLp);
          float halfE = ${CUBE / 2};
          float dx = halfE - ap.x;
          float dy = halfE - ap.y;
          float dz = halfE - ap.z;
          float edge = ap.x >= ap.y && ap.x >= ap.z ? min(dy, dz)
            : ap.y >= ap.z ? min(dx, dz)
            : min(dx, dy);
          float bevel = smoothstep(0.0, 0.075, edge);
          diffuseColor.rgb *= mix(0.74, 1.0, bevel);
          diffuseColor.rgb *= mix(0.94, 1.05, clamp(vLp.y / halfE, -1.0, 1.0) * 0.5 + 0.5);
        }`
      );
  };
  return mat;
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Mesh = { threshold: 0 };

    this.cluster = new THREE.Group();
    this.scene.add(this.cluster);
    this.spin = new THREE.Quaternion();

    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.distance = 8;
    this.targetDist = 8;
    this.insets = { top: 120, bottom: 100 };
    this.intro = 1;
    this.introDur = 0.5;
    this.time = 0;

    const hemi = new THREE.HemisphereLight(0xfff8f2, 0xc5d4e0, 0.95);
    this.scene.add(hemi);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.28));
    this.dir = new THREE.DirectionalLight(0xfffaf4, 1.25);
    this.dir.position.set(5, 9, 4);
    this.dir.castShadow = true;
    this.dir.shadow.mapSize.set(1024, 1024);
    this.dir.shadow.bias = -0.0004;
    this.dir.shadow.normalBias = 0.03;
    const cam = this.dir.shadow.camera;
    cam.near = 1;
    cam.far = 40;
    cam.left = -10;
    cam.right = 10;
    cam.top = 10;
    cam.bottom = -10;
    this.scene.add(this.dir);

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.ShadowMaterial({ opacity: 0.22 })
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.arrowTex = makeArrowTexture();
    this.drifters = [];
    const gem = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 5; i++) {
      const mesh = new THREE.Mesh(
        gem,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false })
      );
      mesh.raycast = () => {};
      mesh.userData.phase = i * 1.7;
      mesh.userData.radius = 6.5 + (i % 3) * 1.4;
      mesh.scale.setScalar(0.7 + (i % 3) * 0.45);
      this.scene.add(mesh);
      this.drifters.push(mesh);
    }

    this.highlight = new THREE.Mesh(
      new THREE.PlaneGeometry(CUBE * 0.98, CUBE * 0.98),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    this.highlight.visible = false;
    this.highlight.raycast = () => {};
    this.cluster.add(this.highlight);

    this.trail = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })
    );
    this.trail.visible = false;
    this.trail.raycast = () => {};
    this.cluster.add(this.trail);

    const sparkCount = 16;
    this.sparkPos = new Float32Array(sparkCount * 3);
    this.sparkVel = new Float32Array(sparkCount * 3);
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparks = new THREE.Points(
      sparkGeo,
      new THREE.PointsMaterial({
        color: 0xfff8ef,
        size: 0.14,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        sizeAttenuation: true,
      })
    );
    this.sparks.frustumCulled = false;
    this.sparks.raycast = () => {};
    this.cluster.add(this.sparks);
    this.sparkLife = 0;

    this.puzzle = null;
    this.baseColors = null;
    this.cubes = null;
    this.arrows = null;
    this.arrowMeta = [];
    this.hidden = null;
    this.offset = null;
    this.flash = null;
    this.pop = null;

    this.resize();
  }

  setInsets(top, bottom) {
    this.insets.top = top;
    this.insets.bottom = bottom;
  }

  setPalette(pal) {
    this.palette = pal;
    const root = document.documentElement;
    root.style.setProperty('--sky-top', pal.skyTop);
    root.style.setProperty('--sky-bottom', pal.skyBottom);
    root.style.setProperty('--blob', pal.blob);
    root.style.setProperty('--accent', pal.accent);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', pal.skyTop);
    for (const d of this.drifters) d.material.color.set(pal.drift);
    if (this.highlight) this.highlight.material.color.set(pal.accent);
  }

  clearLevel() {
    if (this.cubes) {
      this.cluster.remove(this.cubes);
      this.cubes.geometry.dispose();
      this.cubes.material.dispose();
      this.cubes = null;
    }
    if (this.arrows) {
      this.cluster.remove(this.arrows);
      this.arrows.geometry.dispose();
      this.arrows.material.dispose();
      this.arrows = null;
    }
    this.arrowMeta = [];
    this.highlight.visible = false;
    this.trail.visible = false;
    this.sparkLife = 0;
  }

  load(puzzle) {
    this.clearLevel();
    this.puzzle = puzzle;
    const n = puzzle.blocks.length;
    const S = puzzle.size;
    this.hidden = new Uint8Array(n);
    this.offset = new Float32Array(n * 3);
    this.flash = new Float32Array(n);
    this.pop = new Float32Array(n);
    this.baseColors = new Array(n);

    const geo = new THREE.BoxGeometry(CUBE, CUBE, CUBE);
    const mat = bevelMaterial();
    const cubes = new THREE.InstancedMesh(geo, mat, n);
    cubes.castShadow = true;
    cubes.receiveShadow = true;
    cubes.frustumCulled = false;
    cubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const colA = new THREE.Color(this.palette.a);
    const colB = new THREE.Color(this.palette.b);
    const occ = puzzleOcc(puzzle);
    for (let i = 0; i < n; i++) {
      const b = puzzle.blocks[i];
      const color = ((b.x + b.y + b.z) & 1 ? colA : colB).clone();
      let neigh = 0;
      for (let d = 0; d < 6; d++) {
        const v = DIR_VEC[d];
        const x = b.x + v[0];
        const y = b.y + v[1];
        const z = b.z + v[2];
        if (x < 0 || y < 0 || z < 0 || x >= S || y >= S || z >= S) continue;
        if (occ[x + S * (y + S * z)]) neigh++;
      }
      color.multiplyScalar(1 - neigh * 0.04);
      color.lerp(new THREE.Color('#ffffff'), (b.y / Math.max(1, S - 1)) * 0.07);
      this.baseColors[i] = color;
      cubes.setColorAt(i, color);
    }
    this.cubes = cubes;
    this.cluster.add(cubes);

    let arrowCount = 0;
    for (const b of puzzle.blocks) arrowCount += b.arrows.length;
    const plane = new THREE.PlaneGeometry(1, 1);
    const aOpen = new Float32Array(Math.max(1, arrowCount));
    plane.setAttribute('aOpen', new THREE.InstancedBufferAttribute(aOpen, 1));
    const arrowMat = new THREE.MeshBasicMaterial({
      map: this.arrowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    arrowMat.onBeforeCompile = (shader) => {
      if (!shader.fragmentShader.includes('#include <color_fragment>')) return;
      shader.uniforms.uTime = { value: 0 };
      this.arrowTime = shader.uniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aOpen;\nvarying float vOpen;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOpen = aOpen;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vOpen;\nuniform float uTime;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          diffuseColor.rgb += vec3(vOpen * (0.12 + 0.1 * sin(uTime * 2.8)));`
        );
    };
    const arrows = new THREE.InstancedMesh(plane, arrowMat, Math.max(1, arrowCount));
    arrows.frustumCulled = false;
    arrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    arrows.raycast = () => {};
    this.arrows = arrows;
    this.arrowOpen = aOpen;
    this.cluster.add(arrows);

    let ai = 0;
    for (let ci = 0; ci < n; ci++) {
      for (const a of puzzle.blocks[ci].arrows) {
        this.arrowMeta.push({ ci, faceId: a.faceId, dirId: a.dirId, index: ai });
        ai++;
      }
    }

    this.intro = 1;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.sync(true);
    this.distance = this.desiredDistance();
    this.targetDist = this.distance;
    this.updateCamera();
  }

  hide(ci) {
    this.hidden[ci] = 1;
    this.offset[ci * 3] = 0;
    this.offset[ci * 3 + 1] = 0;
    this.offset[ci * 3 + 2] = 0;
    this.flash[ci] = 0;
  }

  setOffset(ci, x, y, z) {
    this.offset[ci * 3] = x;
    this.offset[ci * 3 + 1] = y;
    this.offset[ci * 3 + 2] = z;
  }

  setFlash(ci, v) {
    this.flash[ci] = v;
  }

  setPop(ci, v) {
    this.pop[ci] = v;
  }

  setHot(hotSet) {
    if (!this.arrowOpen) return;
    for (const a of this.arrowMeta) {
      const on = !this.hidden[a.ci] && hotSet.has(a.ci + ':' + a.dirId);
      this.arrowOpen[a.index] = on ? 1 : 0;
    }
    const attr = this.arrows.geometry.getAttribute('aOpen');
    attr.needsUpdate = true;
  }

  sync() {
    if (!this.cubes || !this.puzzle) return;
    const blocks = this.puzzle.blocks;
    const S = this.puzzle.size;
    const n = blocks.length;
    for (let i = 0; i < n; i++) {
      const b = blocks[i];
      gridToWorld(b.x, b.y, b.z, S, _pos);
      _pos.x += this.offset[i * 3];
      _pos.y += this.offset[i * 3 + 1];
      _pos.z += this.offset[i * 3 + 2];
      const pop = this.pop[i];
      const sc = this.hidden[i] ? 0 : 1 + (pop > 0 ? Math.sin(pop * Math.PI) * 0.07 : 0);
      _eulerDummy.position.copy(_pos);
      _eulerDummy.rotation.set(0, 0, 0);
      _eulerDummy.scale.setScalar(sc);
      _eulerDummy.updateMatrix();
      this.cubes.setMatrixAt(i, _eulerDummy.matrix);
      if (this.flash[i] > 0) {
        _color.copy(this.baseColors[i]).lerp(_red, Math.min(1, this.flash[i]));
      } else {
        _color.copy(this.baseColors[i]);
      }
      this.cubes.setColorAt(i, _color);
    }
    this.cubes.instanceMatrix.needsUpdate = true;
    if (this.cubes.instanceColor) this.cubes.instanceColor.needsUpdate = true;

    for (const a of this.arrowMeta) {
      const b = blocks[a.ci];
      gridToWorld(b.x, b.y, b.z, S, _pos);
      _pos.x += this.offset[a.ci * 3];
      _pos.y += this.offset[a.ci * 3 + 1];
      _pos.z += this.offset[a.ci * 3 + 2];
      _z.set(DIR_VEC[a.faceId][0], DIR_VEC[a.faceId][1], DIR_VEC[a.faceId][2]);
      _x.set(DIR_VEC[a.dirId][0], DIR_VEC[a.dirId][1], DIR_VEC[a.dirId][2]);
      _y.crossVectors(_z, _x);
      if (_y.lengthSq() < 1e-8) _y.set(0, 1, 0);
      else _y.normalize();
      _basis.makeBasis(_x, _y, _z);
      const lift = CUBE / 2 + 0.018;
      _pos.addScaledVector(_z, lift);
      _eulerDummy.position.copy(_pos);
      _eulerDummy.quaternion.setFromRotationMatrix(_basis);
      const s = this.hidden[a.ci] ? 0.0001 : 0.74;
      _eulerDummy.scale.set(s, s, 1);
      _eulerDummy.updateMatrix();
      this.arrows.setMatrixAt(a.index, _eulerDummy.matrix);
    }
    this.arrows.instanceMatrix.needsUpdate = true;

    const k = this.intro < 1 ? smooth(1 - this.intro) : 1;
    this.cluster.scale.setScalar(0.86 + 0.14 * k);
  }

  highlightFace(ci, faceId) {
    if (!this.puzzle || this.hidden[ci]) {
      this.highlight.visible = false;
      return;
    }
    const b = this.puzzle.blocks[ci];
    gridToWorld(b.x, b.y, b.z, this.puzzle.size, _pos);
    _pos.x += this.offset[ci * 3];
    _pos.y += this.offset[ci * 3 + 1];
    _pos.z += this.offset[ci * 3 + 2];
    _z.set(DIR_VEC[faceId][0], DIR_VEC[faceId][1], DIR_VEC[faceId][2]);
    _pos.addScaledVector(_z, CUBE / 2 + 0.03);
    this.highlight.position.copy(_pos);
    _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _z);
    this.highlight.quaternion.copy(_q);
    this.highlight.visible = true;
  }

  clearHighlight() {
    this.highlight.visible = false;
  }

  setTrail(ax, ay, az, bx, by, bz, color, opacity) {
    if (opacity <= 0.01) {
      this.trail.visible = false;
      return;
    }
    _pos.set(bx - ax, by - ay, bz - az);
    const len = Math.max(0.05, _pos.length());
    this.trail.visible = true;
    this.trail.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    this.trail.scale.set(0.28, 0.28, len);
    _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _pos.normalize());
    this.trail.quaternion.copy(_q);
    this.trail.material.color.set(color);
    this.trail.material.opacity = opacity;
  }

  burst(x, y, z) {
    for (let i = 0; i < 16; i++) {
      this.sparkPos[i * 3] = x;
      this.sparkPos[i * 3 + 1] = y;
      this.sparkPos[i * 3 + 2] = z;
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * Math.PI - Math.PI / 2;
      const sp = 0.8 + Math.random() * 1.6;
      this.sparkVel[i * 3] = Math.cos(a) * Math.cos(e) * sp;
      this.sparkVel[i * 3 + 1] = Math.sin(e) * sp * 0.8 + 0.4;
      this.sparkVel[i * 3 + 2] = Math.sin(a) * Math.cos(e) * sp;
    }
    this.sparks.geometry.attributes.position.needsUpdate = true;
    this.sparkLife = 1;
    this.sparks.material.opacity = 1;
  }

  rotate(dx, dy) {
    _q.setFromAxisAngle(_up, -dx * 0.008);
    this.spin.premultiply(_q);
    _right.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    _q.setFromAxisAngle(_right, -dy * 0.008);
    this.spin.premultiply(_q);
    this.cluster.quaternion.copy(this.spin);
  }

  orientFace(faceId) {
    _z.set(DIR_VEC[faceId][0], DIR_VEC[faceId][1], DIR_VEC[faceId][2]);
    _q.setFromUnitVectors(_z, _view);
    this.spin.copy(_q);
    this.cluster.quaternion.copy(this.spin);
    this.cluster.updateMatrixWorld(true);
  }

  addZoom(factor) {
    this.zoom = Math.max(0.55, Math.min(2.4, this.zoom * factor));
  }

  pan(dx, dy) {
    const h = this.canvas.clientHeight || 1;
    const visible = 2 * this.distance * Math.tan((this.camera.fov * Math.PI) / 360);
    const scale = visible / h;
    this.panX -= dx * scale;
    this.panY += dy * scale;
  }

  desiredDistance() {
    const h = this.canvas.clientHeight || 844;
    const w = this.canvas.clientWidth || 390;
    const fov = (this.camera.fov * Math.PI) / 180;
    const usableH = Math.max(180, h - this.insets.top - this.insets.bottom);
    const usableFrac = Math.min(1, usableH / h);
    let radius = CELL * 1.4;
    if (this.puzzle) {
      const S = this.puzzle.size;
      const blocks = this.puzzle.blocks;
      for (let i = 0; i < blocks.length; i++) {
        if (this.hidden && this.hidden[i]) continue;
        gridToWorld(blocks[i].x, blocks[i].y, blocks[i].z, S, _pos);
        radius = Math.max(radius, _pos.length() + CELL * 0.75);
      }
    }
    const distV = radius / (Math.tan(fov / 2) * usableFrac * 0.9);
    const hFov = 2 * Math.atan(Math.tan(fov / 2) * (w / h));
    const distH = radius / Math.tan(hFov / 2);
    const fit = Math.max(distV, distH);
    // Face-on size. A 3/4 view foreshortens faces, so the floor sits above 44
    // and the faces you can actually tap stay around that thumb target.
    const distFace = (CUBE * h) / (60 * 2 * Math.tan(fov / 2));
    return Math.min(fit, distFace);
  }

  updateCamera() {
    const h = this.canvas.clientHeight || 1;
    const fov = (this.camera.fov * Math.PI) / 180;
    const base = this.desiredDistance();
    let dist = base / this.zoom;
    const dClose = (CUBE * h) / (160 * 2 * Math.tan(fov / 2));
    const dFar = (CUBE * h) / (46 * 2 * Math.tan(fov / 2));
    dist = Math.max(dClose, Math.min(dFar, dist));
    this.targetDist = dist;
    this.distance += (this.targetDist - this.distance) * 0.12;
    if (Math.abs(this.targetDist - this.distance) < 0.01) this.distance = this.targetDist;

    _right.crossVectors(_view, _up).normalize();
    _camUp.crossVectors(_right, _view).normalize();
    const usableH = Math.max(180, h - this.insets.top - this.insets.bottom);
    const usableCenter = this.insets.top + usableH / 2;
    const visibleH = 2 * this.distance * Math.tan(fov / 2);
    const targetY = ((usableCenter - h / 2) / h) * visibleH;
    _look.copy(_right).multiplyScalar(this.panX).addScaledVector(_camUp, this.panY + targetY);
    this.camera.position.copy(_view).multiplyScalar(this.distance).add(_look);
    this.camera.lookAt(_look);
    this.camera.updateMatrixWorld(true);

    const groundY = -((this.puzzle ? this.puzzle.size : 4) * CELL) / 2 - 0.35;
    this.ground.position.y = groundY;
  }

  measureCube() {
    this.snapCamera();
    this.cluster.updateMatrixWorld(true);
    const right = new THREE.Vector3().crossVectors(_view, _up).normalize();
    const a = new THREE.Vector3(0, 0, 0).applyMatrix4(this.cluster.matrixWorld);
    const b = right.multiplyScalar(CUBE).applyMatrix4(this.cluster.matrixWorld);
    a.project(this.camera);
    b.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    const dx = (a.x - b.x) * 0.5 * rect.width;
    const dy = (a.y - b.y) * 0.5 * rect.height;
    return Math.hypot(dx, dy);
  }

  snapCamera() {
    this.distance = this.desiredDistance() / this.zoom;
    this.targetDist = this.distance;
    this.updateCamera();
  }

  project(ci, faceId) {
    const b = this.puzzle.blocks[ci];
    gridToWorld(b.x, b.y, b.z, this.puzzle.size, _pos);
    _z.set(DIR_VEC[faceId][0], DIR_VEC[faceId][1], DIR_VEC[faceId][2]);
    _pos.addScaledVector(_z, CUBE / 2);
    this.cluster.updateMatrixWorld(true);
    _pos.applyMatrix4(this.cluster.matrixWorld);
    this.camera.updateMatrixWorld(true);
    _pos.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (_pos.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-_pos.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  }

  raycast(clientX, clientY) {
    if (!this.cubes) return null;
    const rect = this.canvas.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(_ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.cubes, false);
    let hit = null;
    for (let i = 0; i < hits.length; i++) {
      if (hits[i].instanceId == null) continue;
      if (this.hidden[hits[i].instanceId]) continue;
      hit = hits[i];
      break;
    }
    if (!hit) return null;
    const n = hit.face.normal;
    let faceId = 0;
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    if (ax >= ay && ax >= az) faceId = n.x >= 0 ? 0 : 1;
    else if (ay >= ax && ay >= az) faceId = n.y >= 0 ? 2 : 3;
    else faceId = n.z >= 0 ? 4 : 5;

    this.cubes.getMatrixAt(hit.instanceId, _mat);
    const invWorld = this.cubes.matrixWorld.clone().invert();
    _local.copy(hit.point).applyMatrix4(invWorld).applyMatrix4(_mat.clone().invert());
    let u;
    let v;
    if (faceId <= 1) {
      u = _local.y;
      v = _local.z;
    } else if (faceId <= 3) {
      u = _local.x;
      v = _local.z;
    } else {
      u = _local.x;
      v = _local.y;
    }
    const edge = CUBE / 2 - Math.max(Math.abs(u), Math.abs(v));
    return { ci: hit.instanceId, faceId, nearEdge: edge < 0.14 };
  }

  faceDotCamera(faceId) {
    _z.set(DIR_VEC[faceId][0], DIR_VEC[faceId][1], DIR_VEC[faceId][2]);
    _z.applyQuaternion(this.cluster.quaternion);
    return _z.dot(_view);
  }

  worldOf(ci) {
    const b = this.puzzle.blocks[ci];
    gridToWorld(b.x, b.y, b.z, this.puzzle.size, _pos);
    _pos.x += this.offset[ci * 3];
    _pos.y += this.offset[ci * 3 + 1];
    _pos.z += this.offset[ci * 3 + 2];
    return _pos.clone();
  }

  tick(dt) {
    this.time += dt;
    if (this.arrowTime) this.arrowTime.value = this.time;
    if (this.intro > 0) {
      this.intro = Math.max(0, this.intro - dt / (this.introDur || 0.5));
    }
    if (this.sparkLife > 0) {
      this.sparkLife = Math.max(0, this.sparkLife - dt / 0.45);
      for (let i = 0; i < 16; i++) {
        this.sparkPos[i * 3] += this.sparkVel[i * 3] * dt;
        this.sparkPos[i * 3 + 1] += this.sparkVel[i * 3 + 1] * dt;
        this.sparkPos[i * 3 + 2] += this.sparkVel[i * 3 + 2] * dt;
        this.sparkVel[i * 3 + 1] -= dt * 1.4;
      }
      this.sparks.geometry.attributes.position.needsUpdate = true;
      this.sparks.material.opacity = this.sparkLife;
    }
    for (let i = 0; i < this.drifters.length; i++) {
      const d = this.drifters[i];
      const a = this.time * 0.12 + d.userData.phase;
      const r = d.userData.radius;
      d.position.set(Math.cos(a) * r, Math.sin(a * 0.7) * 1.4 + 0.4, Math.sin(a) * r - 2);
      d.rotation.y += dt * 0.15;
      d.rotation.x += dt * 0.05;
    }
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

function puzzleOcc(puzzle) {
  const S = puzzle.size;
  const occ = new Uint8Array(S * S * S);
  for (const b of puzzle.blocks) occ[b.x + S * (b.y + S * b.z)] = 1;
  return occ;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}
