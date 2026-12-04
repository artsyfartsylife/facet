import { generateLevel, laneBlockedBy } from './generator.js';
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
    this.anim = null;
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
      busy: !!this.anim,
      bumps: this.bumps,
      fires: this.fires,
      grid: this.puzzle ? this.puzzle.grid : 0,
    };
  }

  rebuildIndex() {
    this.body = new Map();
    for (const a of this.puzzle.arrows) {
      if (a.gone) continue;
      for (const c of a.cells) this.body.set(a.face + ':' + c.u + ',' + c.v, a.id);
    }
  }

  isFree(arrow) {
    return !laneBlockedBy(arrow, this.alive, this.body);
  }

  loadLevel() {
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
    this.anim = null;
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
    this.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: 0 });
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
      return;
    }
    if (this.phase === 'dead' || this.anim) return;
    this.pending = { x: e.clientX, y: e.clientY };
  }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.lx;
    const dy = e.clientY - p.ly;
    p.moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    p.lx = e.clientX;
    p.ly = e.clientY;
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
      if (p.moved < 8 && this.pointers.size === 0) {
        this.toast('Try again');
        this.restart();
      }
      return;
    }
    if (p.moved < 8 && this.pending && !this.anim && this.pointers.size === 0) {
      const arrow = this.stage.pick(p.x, p.y, this.puzzle.arrows);
      if (arrow) this.fire(arrow);
    }
    this.pending = null;
  }

  pinchInfo() {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return null;
    return {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      mx: (pts[0].x + pts[1].x) / 2,
      my: (pts[0].y + pts[1].y) / 2,
    };
  }

  dragBy(dx, dy) {
    this.stage.clearOrient();
    applyDrag(this.spin, dx, dy, 0.0075);
    this.stage.applySpin(this.spin);
  }

  fire(arrow) {
    if (!arrow || arrow.gone || this.anim || this.phase !== 'play') return;
    const face = this.puzzle.faces[arrow.face];
    const cell = face.su / face.gw;
    if (this.isFree(arrow)) {
      this.fires++;
      this.sfx.slide();
      const travel = bodyLength(face, arrow) + (arrow.lane.length + 2.2) * cell;
      this.anim = {
        type: 'fly',
        arrow,
        face,
        t: 0,
        dur: this.fast ? 0.05 : Math.min(1.25, 0.38 + arrow.cells.length * 0.045),
        travel,
      };
      this.stage.redraw(arrow.id, this.hintId);
    } else {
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
      const travel = (steps === 0 ? 0.42 : steps + 0.25) * cell;
      let lost = false;
      if (this.maxLives != null) {
        this.lives = Math.max(0, this.lives - 1);
        lost = this.lives === 0;
        this.updateHud();
        const wraps = this.hud.hearts.querySelectorAll('.heart-wrap');
        if (wraps[this.lives]) wraps[this.lives].classList.add('pop');
      }
      this.anim = {
        type: 'bump',
        arrow,
        face,
        t: 0,
        dur: this.fast ? 0.06 : 0.42,
        travel,
        lost,
      };
      this.stage.redraw(arrow.id, -1);
    }
  }

  stepAnim(dt) {
    const a = this.anim;
    if (!a) return;
    a.t += dt;
    const k = Math.min(1, a.t / a.dur);
    if (a.type === 'fly') {
      const e = k * k * (3 - 2 * k);
      const pts = buildSnakePoints(a.face, a.arrow, e * a.travel, a.arrow.cells.length * 2);
      this.stage.showRibbon(pts, '#2f6bff');
      if (k >= 1) {
        this.removeArrow(a.arrow);
        this.stage.hideRibbon();
        this.anim = null;
        if (this.left === 0) this.win();
        else this.stage.redraw(-1, this.hintId);
      }
    } else {
      let shift;
      if (k < 0.45) shift = (k / 0.45) * a.travel;
      else if (k < 0.62) shift = a.travel;
      else shift = a.travel * (1 - (k - 0.62) / 0.38);
      const pts = buildSnakePoints(a.face, a.arrow, shift, Math.max(4, a.arrow.cells.length));
      if (k > 0.45 && k < 0.7) {
        const mag = Math.sin(k * 80) * a.face.su * 0.012;
        const n = a.face.u;
        for (const p of pts) {
          p.x += n[0] * mag;
          p.y += n[1] * mag;
          p.z += n[2] * mag;
        }
      }
      this.stage.showRibbon(pts, '#e23d3d');
      if (k >= 1) {
        this.stage.hideRibbon();
        this.anim = null;
        this.stage.redraw(-1, this.hintId);
        if (a.lost) {
          this.phase = 'dead';
          this.toast('Tap to retry');
        }
      }
    }
  }

  removeArrow(arrow) {
    arrow.gone = true;
    this.alive.delete(arrow.id);
    for (const c of arrow.cells) this.body.delete(arrow.face + ':' + c.u + ',' + c.v);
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
    this.anim = null;
    this.phase = 'play';
    this.stage.hideRibbon();
    this.loadLevel();
  }

  hint() {
    if (!this.puzzle || this.phase !== 'play') return;
    const order = this.puzzle.arrows.slice().sort((a, b) => a.removal - b.removal);
    for (const a of order) {
      if (a.gone) continue;
      if (this.isFree(a)) {
        this.hintId = a.id;
        this.stage.redraw(this.anim ? this.anim.arrow.id : -1, a.id);
        this.sfx.click();
        clearTimeout(this.hintTimer);
        this.hintTimer = setTimeout(() => {
          this.hintId = -1;
          if (!this.anim) this.stage.redraw(-1, -1);
        }, 1600);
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
    if (!this.anim) this.stage.hideRibbon();
    this.stage.applySpin(this.spin);
    this.stage.tick(dt);
  }

  scriptedStep() {
    if (!this.puzzle || this.anim || this.phase !== 'play') return false;
    const order = this.puzzle.arrows.slice().sort((a, b) => a.removal - b.removal);
    for (const a of order) {
      if (a.gone) continue;
      if (!this.isFree(a)) continue;
      this.fire(a);
      return true;
    }
    return false;
  }

  prepareTap(kind) {
    if (!this.puzzle || this.anim || this.phase !== 'play') return null;
    const wantFree = kind !== 'blocked';
    const list = this.puzzle.arrows.filter((a) => !a.gone && this.isFree(a) === wantFree);
    for (const a of list) {
      const face = this.puzzle.faces[a.face];
      this.stage.orientFace(face);
      this.stage.updateCamera();
      const mid = a.cells[(a.cells.length / 2) | 0];
      const pt = this.stage.projectCell(face, mid.u, mid.v);
      const hit = this.stage.pick(pt.x, pt.y, this.puzzle.arrows);
      if (hit && hit.id === a.id) return { x: pt.x, y: pt.y, id: a.id };
    }
    return null;
  }
}
