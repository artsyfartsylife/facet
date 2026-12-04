import { arrowCells, generateLevel, laneBlockedBy } from './generator.js';
import { applyDrag, createSpin } from './rotate.js';
import { Stage, buildSnakePoints, bodyLength } from './render.js';
import { Sfx } from './audio.js';

const SAVE = 'facet.save.v2';

const HEART =
  '<svg viewBox="0 0 24 24" class="heart" aria-hidden="true"><path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2 4 4 0 0 1 7 2c0 4.6-7 9-7 9z"/></svg>';

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.fast = new URLSearchParams(location.search).has('fast');
    this.stage = new Stage(canvas);
    this.sfx = new Sfx();
    this.spin = createSpin();
    this.yawVel = 0;
    this.pitchVel = 0;
    this.difficulty = 'easy';
    this.levels = { easy: 1, medium: 1, hard: 1 };
    this.soundOn = true;
    this.phase = 'play';
    this.anims = [];
    this.puzzle = null;
    this.alive = null;
    this.body = null;
    this.left = 0;
    this.lives = null;
    this.maxLives = null;
    this.bumps = 0;
    this.fires = 0;
    this.hintId = -1;
    this.pointers = new Map();
    this.pinch = null;
    this.pending = null;
    this.settingsOpen = false;
    this.last = 0;
    this.hud = {
      count: document.getElementById('count'),
      level: document.getElementById('level-label'),
      diff: document.getElementById('diff-label'),
      hearts: document.getElementById('hearts'),
      tray: document.getElementById('tray'),
      gear: document.getElementById('btn-settings'),
      sound: document.getElementById('btn-sound'),
      toast: document.getElementById('toast'),
    };
    this.loadSave();
    this.bindHud();
    this.bindInput();
    window.addEventListener('resize', () => this.stage.resize());
  }

  loadSave() {
    try {
      const raw = localStorage.getItem(SAVE);
      if (!raw) return;
      const data = JSON.parse(raw);
      for (const k of ['easy', 'medium', 'hard']) {
        const n = data[k] | 0;
        if (n >= 1) this.levels[k] = n;
      }
      if (data.difficulty === 'easy' || data.difficulty === 'medium' || data.difficulty === 'hard') {
        this.difficulty = data.difficulty;
      }
      if (typeof data.sound === 'boolean') this.soundOn = data.sound;
    } catch (e) {
      /* ignore */
    }
    this.sfx.setMuted(!this.soundOn);
  }

  save() {
    try {
      localStorage.setItem(
        SAVE,
        JSON.stringify({
          easy: this.levels.easy,
          medium: this.levels.medium,
          hard: this.levels.hard,
          difficulty: this.difficulty,
          sound: this.soundOn,
        })
      );
    } catch (e) {
      /* ignore */
    }
  }

  start() {
    this.stage.resize();
    this.loadLevel();
    const loop = (t) => {
      const dt = Math.min(0.05, (t - (this.last || t)) / 1000);
      this.last = t;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    const game = this;
    window.__facet = {
      get ready() {
        return !!(game.puzzle && game.stage.faceMeshes.length);
      },
      getState: () => game.snapshot(),
      dragBy: (dx, dy) => game.dragBy(dx, dy),
      resetSpin: () => {
        game.spin = createSpin(0, 0);
        game.stage.clearOrient();
        game.stage.applySpin(game.spin);
        game.stage.updateCamera();
      },
      markerScreen: () => {
        game.stage.applySpin(game.spin);
        game.stage.updateCamera();
        return game.stage.projectObjectPoint(0, 0, 1);
      },
      prepareTap: (kind) => game.prepareTap(kind),
      scriptedStep: () => game.scriptedStep(),
      cellPixels: () => {
        game.stage.updateCamera();
        return game.stage.cellPixels();
      },
      zoom: () => game.stage.zoom,
      setZoom: (z) => {
        game.stage.zoom = z;
        game.stage.updateCamera();
      },
      yaw: () => game.spin.yaw,
      crossCount: () => (game.puzzle ? game.puzzle.arrows.filter((a) => a.cross).length : 0),
      focusCross: () => game.focusCross(),
      pairPoints: () => game.pairPoints(),
    };
  }

  snapshot() {
    return {
      level: this.levels[this.difficulty],
      difficulty: this.difficulty,
      lives: this.lives,
      maxLives: this.maxLives,
      unlimited: this.maxLives == null,
      remaining: this.left,
      arrows: this.puzzle ? this.puzzle.arrows.length : 0,
      phase: this.puzzle ? this.puzzle.phase : null,
      shape: this.puzzle ? this.puzzle.shape : null,
      dead: this.phase === 'dead',
      busy: this.anims.length > 0,
      bumps: this.bumps,
      fires: this.fires,
      grid: this.puzzle ? this.puzzle.grid : 0,
    };
  }

  rebuildIndex() {
    this.body = new Map();
    for (const a of this.puzzle.arrows) {
      if (a.gone) continue;
      for (const c of arrowCells(a)) this.body.set(c.face + ':' + c.u + ',' + c.v, a.id);
    }
  }

  isFree(arrow) {
    return !laneBlockedBy(arrow, this.alive, this.body);
  }

  loadLevel() {
    this.yawVel = 0;
    this.pitchVel = 0;
    const level = this.levels[this.difficulty];
    const puzzle = generateLevel(this.difficulty, level);
    for (const a of puzzle.arrows) a.gone = false;
    this.puzzle = puzzle;
    this.alive = new Set(puzzle.arrows.map((a) => a.id));
    this.rebuildIndex();
    this.left = puzzle.arrows.length;
    this.lives = puzzle.lives;
    this.maxLives = puzzle.lives;
    this.phase = 'play';
    this.anims = [];
    this.hintId = -1;
    this.stage.clearOrient();
    this.stage.load(puzzle);
    this.stage.applySpin(this.spin);
    this.updateHud();
  }

  updateHud() {
    const diff = this.difficulty;
    const label = diff.charAt(0).toUpperCase() + diff.slice(1);
    this.hud.count.textContent = String(this.left);
    this.hud.level.textContent = 'Level ' + this.levels[diff];
    this.hud.diff.textContent = label;
    this.hud.diff.className = diff;
    if (this.maxLives == null) {
      this.hud.hearts.innerHTML = '<span class="inf" title="Easy does not end">∞</span>';
    } else {
      let html = '';
      for (let i = 0; i < this.maxLives; i++) {
        html += '<span class="heart-wrap' + (i < this.lives ? ' on' : '') + '">' + HEART + '</span>';
      }
      this.hud.hearts.innerHTML = html;
    }
    for (const btn of document.querySelectorAll('#tray [data-diff]')) {
      const on = btn.dataset.diff === diff;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    this.hud.sound.classList.toggle('off', !this.soundOn);
    this.hud.sound.setAttribute('aria-pressed', this.soundOn ? 'true' : 'false');
  }

  toast(text) {
    const el = this.hud.toast;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 1200);
  }

  bindHud() {
    this.hud.gear.addEventListener('click', () => {
      this.settingsOpen = !this.settingsOpen;
      this.hud.tray.classList.toggle('open', this.settingsOpen);
      this.sfx.unlock();
    });
    document.getElementById('tray').addEventListener('click', (e) => {
      const diff = e.target.closest('[data-diff]');
      if (diff) {
        if (diff.dataset.diff !== this.difficulty) {
          this.difficulty = diff.dataset.diff;
          this.save();
          this.loadLevel();
        }
        return;
      }
    });
    document.getElementById('btn-restart').addEventListener('click', () => {
      this.sfx.unlock();
      this.restart();
    });
    this.hud.sound.addEventListener('click', () => {
      this.soundOn = !this.soundOn;
      this.sfx.setMuted(!this.soundOn);
      if (this.soundOn) {
        this.sfx.unlock();
        this.sfx.click();
      }
      this.save();
      this.updateHud();
    });
    document.getElementById('btn-hint').addEventListener('click', () => {
      this.sfx.unlock();
      this.hint();
    });
  }

  bindInput() {
    const canvas = this.canvas;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointercancel', (e) => this.onUp(e));
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.stage.addZoom(e.deltaY > 0 ? 0.92 : 1.08);
      },
      { passive: false }
    );
  }

  onDown(e) {
    if (e.target.closest && e.target.closest('button, #tray')) return;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* Pointer is already gone, or this event was synthesized. */
    }
    this.pointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      cx: e.clientX,
      cy: e.clientY,
      down: performance.now(),
      moved: 0,
    });
    this.yawVel = 0;
    this.pitchVel = 0;
    this.sfx.unlock();
    if (this.settingsOpen && !e.target.closest('#tray') && !e.target.closest('#btn-settings')) {
      this.settingsOpen = false;
      this.hud.tray.classList.remove('open');
    }
    if (this.pointers.size >= 2) {
      this.pending = null;
      this.pinch = this.pinchInfo();
      const first = [...this.pointers.values()][0];
      const fresh = this.lastTap && this.lastTap.t >= first.down - 40 && performance.now() - this.lastTap.t < 140;
      if (fresh && first.moved < 8) this.undoTap(this.lastTap);
      return;
    }
    if (this.phase === 'dead') {
      this.retryPointer = e.pointerId;
      return;
    }
    const arrow = this.stage.pick(e.clientX, e.clientY, this.puzzle.arrows);
    if (arrow) {
      const wasFree = this.isFree(arrow);
      this.fire(arrow);
      this.lastTap = { arrow, t: performance.now(), wasFree, lives: this.lives };
    }
  }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.lx;
    const dy = e.clientY - p.ly;
    p.moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    p.lx = e.clientX;
    p.ly = e.clientY;
    p.cx = e.clientX;
    p.cy = e.clientY;
    if (this.pointers.size >= 2 && this.pinch) {
      const info = this.pinchInfo();
      if (info && this.pinch.dist > 10) {
        const factor = info.dist / this.pinch.dist;
        if (factor > 0.2 && factor < 5) this.stage.addZoom(factor);
        this.stage.pan(info.mx - this.pinch.mx, info.my - this.pinch.my);
        this.pinch = info;
      }
      this.pending = null;
      return;
    }
    if (p.moved > 8) {
      this.pending = null;
      this.dragBy(dx, dy);
      this.yawVel = dx;
      this.pitchVel = dy;
    }
  }

  onUp(e) {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (!p) return;
    if (this.phase === 'dead') {
      if (this.retryPointer === e.pointerId && p.moved < 8 && this.pointers.size === 0) {
        this.retryPointer = null;
        this.toast('Try again');
        this.restart();
      }
      return;
    }
    this.pending = null;
  }

  pinchInfo() {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return null;
    return {
      dist: Math.hypot(pts[0].cx - pts[1].cx, pts[0].cy - pts[1].cy),
      mx: (pts[0].cx + pts[1].cx) / 2,
      my: (pts[0].cy + pts[1].cy) / 2,
    };
  }

  dragBy(dx, dy) {
    this.stage.clearOrient();
    applyDrag(this.spin, dx, dy, 0.0075);
    this.stage.applySpin(this.spin);
  }

  fire(arrow) {
    if (!arrow || arrow.gone || arrow.visual || this.phase !== 'play') return false;
    const faces = this.puzzle.faces;
    const face = faces[arrow.face];
    const cell = face.su / face.gw;
    const free = this.isFree(arrow);
    if (free) {
      this.fires++;
      this.sfx.slide();
      const travel = bodyLength(faces, arrow) + (arrow.lane.length + 2.2) * cell;
      this.removeArrow(arrow);
      arrow.visual = 'fly';
      this.anims.push({
        type: 'fly',
        arrow,
        t: 0,
        dur: this.fast ? 0.04 : Math.min(0.18, 0.12 + arrow.cells.length * 0.004),
        travel,
        slot: this.anims.length,
      });
      this.stage.redraw(-1, this.hintId);
      if (this.left === 0) this.pendingWin = true;
      return true;
    }
    this.bumps++;
    this.sfx.bump();
    let steps = arrow.lane.length;
    for (let i = 0; i < arrow.lane.length; i++) {
      const c = arrow.lane[i];
      const id = this.body.get(arrow.face + ':' + c.u + ',' + c.v);
      if (id != null && this.alive.has(id)) {
        steps = i;
        break;
      }
    }
    const travel = (steps === 0 ? 0.28 : Math.min(steps, 2) + 0.15) * cell;
    let lost = false;
    if (this.maxLives != null) {
      this.lives = Math.max(0, this.lives - 1);
      lost = this.lives === 0;
      this.updateHud();
      const wraps = this.hud.hearts.querySelectorAll('.heart-wrap');
      if (wraps[this.lives]) wraps[this.lives].classList.add('pop');
    }
    arrow.visual = 'bump';
    this.anims.push({
      type: 'bump',
      arrow,
      t: 0,
      dur: this.fast ? 0.04 : 0.14,
      travel,
      lost,
      slot: this.anims.length,
    });
    this.stage.redraw(-1, -1);
    if (lost) {
      this.phase = 'dead';
      this.toast('Tap to retry');
    }
    return false;
  }

  undoTap(rec) {
    if (!rec || rec.undone) return;
    rec.undone = true;
    const arrow = rec.arrow;
    this.anims = this.anims.filter((a) => a.arrow !== arrow);
    arrow.visual = null;
    if (rec.wasFree) {
      arrow.gone = false;
      this.alive.add(arrow.id);
      for (const c of arrowCells(arrow)) this.body.set(c.face + ':' + c.u + ',' + c.v, arrow.id);
      this.left++;
      this.fires = Math.max(0, this.fires - 1);
      this.pendingWin = false;
    } else if (this.maxLives != null && this.lives < this.maxLives) {
      this.lives++;
      this.bumps = Math.max(0, this.bumps - 1);
      if (this.phase === 'dead') this.phase = 'play';
    }
    this.updateHud();
    this.stage.redraw(-1, this.hintId);
    this.lastTap = null;
  }

  stepAnim(dt) {
    if (!this.anims.length) {
      this.stage.hideRibbons();
      return;
    }
    const faces = this.puzzle.faces;
    let still = false;
    this.anims.forEach((a, i) => {
      a.t += dt;
      const k = Math.min(1, a.t / a.dur);
      const samples = Math.max(4, (a.arrow.tail ? a.arrow.tail.length : 0) + a.arrow.cells.length);
      if (a.type === 'fly') {
        const pts = buildSnakePoints(faces, a.arrow, k * a.travel, samples);
        this.stage.showRibbon(i, pts, '#2f6bff');
      } else {
        let shift;
        if (k < 0.42) shift = (k / 0.42) * a.travel;
        else if (k < 0.58) shift = a.travel;
        else shift = a.travel * (1 - (k - 0.58) / 0.42);
        const pts = buildSnakePoints(faces, a.arrow, shift, samples);
        this.stage.showRibbon(i, pts, '#e23d3d');
      }
      if (k >= 1) {
        a.done = true;
        a.arrow.visual = null;
        this.stage.hideRibbon(i);
      } else still = true;
    });
    for (let i = this.anims.length; i < this.stage.ribbons.length; i++) this.stage.hideRibbon(i);
    if (!still) {
      const finished = this.anims;
      this.anims = [];
      this.stage.hideRibbons();
      this.stage.redraw(-1, this.hintId);
      if (this.pendingWin && this.left === 0 && this.phase === 'play') {
        this.pendingWin = false;
        this.win();
      }
      void finished;
    } else {
      this.anims = this.anims.filter((a) => !a.done);
    }
  }

  removeArrow(arrow) {
    arrow.gone = true;
    this.alive.delete(arrow.id);
    for (const c of arrowCells(arrow)) this.body.delete(c.face + ':' + c.u + ',' + c.v);
    this.left--;
    this.updateHud();
    if (this.hintId === arrow.id) this.hintId = -1;
  }

  win() {
    const done = this.levels[this.difficulty];
    this.toast('Level ' + done + ' ✓');
    this.sfx.chime();
    this.levels[this.difficulty] = done + 1;
    this.save();
    this.loadLevel();
  }

  restart() {
    this.anims = [];
    this.pendingWin = false;
    this.phase = 'play';
    this.stage.hideRibbons();
    this.loadLevel();
  }

  hint() {
    if (!this.puzzle || this.phase !== 'play') return;
    const order = this.puzzle.arrows.slice().sort((a, b) => a.removal - b.removal);
    for (const a of order) {
      if (a.gone) continue;
      if (this.isFree(a)) {
        this.hintId = a.id;
        this.stage.redraw(-1, a.id);
        this.sfx.click();
        clearTimeout(this.hintTimer);
        this.hintTimer = setTimeout(() => {
          this.hintId = -1;
          this.stage.redraw(-1, -1);
        }, 1200);
        return;
      }
    }
  }

  frame(dt) {
    if (this.pointers.size === 0 && (Math.abs(this.yawVel) > 0.15 || Math.abs(this.pitchVel) > 0.15)) {
      this.dragBy(this.yawVel, this.pitchVel);
      this.yawVel *= 0.9;
      this.pitchVel *= 0.9;
    }
    this.stepAnim(dt);
    this.stage.applySpin(this.spin);
    this.stage.tick(dt);
  }

  scriptedStep() {
    if (!this.puzzle || this.phase !== 'play') return false;
    const order = this.puzzle.arrows.slice().sort((a, b) => a.removal - b.removal);
    for (const a of order) {
      if (a.gone) continue;
      if (!this.isFree(a)) continue;
      this.fire(a);
      return true;
    }
    return false;
  }

  focusCross() {
    const arrow = this.puzzle.arrows.find((a) => a.cross && ((a.tail && a.tail.length) || a.crossFrom != null));
    if (!arrow) return false;
    const other = arrow.tail && arrow.tail.length ? arrow.tail[0].face : arrow.crossFrom;
    const n1 = this.puzzle.faces[arrow.face].n;
    const n2 = this.puzzle.faces[other].n;
    this.stage.lookToward(n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]);
    this.stage.updateCamera();
    return true;
  }

  pairPoints() {
    const groups = new Map();
    for (const a of this.puzzle.arrows) {
      if (a.gone || a.visual || !this.isFree(a)) continue;
      if (!groups.has(a.face)) groups.set(a.face, []);
      groups.get(a.face).push(a);
    }
    for (const [faceId, list] of groups) {
      if (list.length < 2) continue;
      this.stage.orientFace(this.puzzle.faces[faceId]);
      this.stage.updateCamera();
      const pts = [];
      for (const a of list) {
        const mid = a.cells[(a.cells.length / 2) | 0];
        const midFace = mid.face != null ? mid.face : a.face;
        if (midFace !== faceId) continue;
        const pt = this.stage.projectCell(this.puzzle.faces[faceId], mid.u, mid.v);
        const hit = this.stage.pick(pt.x, pt.y, this.puzzle.arrows);
        if (hit && hit.id === a.id) pts.push({ x: pt.x, y: pt.y, id: a.id });
        if (pts.length === 2) return pts;
      }
    }
    return null;
  }

  prepareTap(kind) {
    if (!this.puzzle || this.phase !== 'play') return null;
    this.yawVel = 0;
    this.pitchVel = 0;
    const wantFree = kind !== 'blocked';
    const list = this.puzzle.arrows.filter((a) => !a.gone && this.isFree(a) === wantFree);
    for (const a of list) {
      const cells = [];
      if (a.tail) for (const c of a.tail) cells.push(c);
      for (const c of a.cells) cells.push({ face: c.face != null ? c.face : a.face, u: c.u, v: c.v });
      const probes = [cells[(cells.length / 2) | 0], cells[0], cells[cells.length - 1]].filter(Boolean);
      for (const mid of probes) {
        const face = this.puzzle.faces[mid.face];
        this.stage.orientFace(face);
        this.stage.updateCamera();
        const pt = this.stage.projectCell(face, mid.u, mid.v);
        const hit = this.stage.pick(pt.x, pt.y, this.puzzle.arrows);
        if (hit && hit.id === a.id) return { x: pt.x, y: pt.y, id: a.id };
      }
    }
    return null;
  }
}
