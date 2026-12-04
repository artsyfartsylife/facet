import { generateLevel, raycast } from './generator.js';
import { CELL, DIR_VEC, idx } from './constants.js';
import { paletteFor } from './palettes.js';
import { Stage } from './render.js';
import { Sfx } from './audio.js';

const SAVE_KEY = 'facet.save.v1';

const HEART = '<svg viewBox="0 0 24 24" class="heart" aria-hidden="true"><path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2 4 4 0 0 1 7 2c0 4.6-7 9-7 9z"/></svg>';

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.fast = new URLSearchParams(location.search).has('fast');
    this.stage = new Stage(canvas);
    this.sfx = new Sfx();
    this.difficulty = 'easy';
    this.levels = { easy: 1, medium: 1, hard: 1 };
    this.soundOn = true;
    this.phase = 'play';
    this.anim = null;
    this.puzzle = null;
    this.occ = null;
    this.gone = null;
    this.lives = null;
    this.maxLives = null;
    this.remaining = 0;
    this.slides = 0;
    this.bumps = 0;
    this.inertia = { x: 0, y: 0 };
    this.pointers = new Map();
    this.pinch = null;
    this.pending = null;
    this.hint = null;
    this.hintTimer = 0;
    this.toastTimer = 0;
    this.last = 0;
    this.hud = {
      level: document.getElementById('level-label'),
      hearts: document.getElementById('hearts'),
      remain: document.getElementById('remain'),
      diff: document.getElementById('diff'),
      sound: document.getElementById('btn-sound'),
      toast: document.getElementById('toast'),
      top: document.getElementById('hud-top'),
      bot: document.getElementById('hud-bot'),
    };
    this.loadSave();
    this.bindHud();
    this.bindInput();
    window.addEventListener('resize', () => {
      this.measureInsets();
      this.stage.resize();
    });
  }

  loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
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
      /* private mode */
    }
    this.sfx.setMuted(!this.soundOn);
  }

  save() {
    try {
      localStorage.setItem(
        SAVE_KEY,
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
    this.measureInsets();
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
        return !!(game.puzzle && game.stage.cubes);
      },
      getState: () => game.snapshot(),
      prepareTap: (kind) => game.prepareTap(kind),
      visibleTap: (kind) => game.visibleTap(kind),
      scriptedStep: () => game.scriptedStep(),
      cubePixels: () => game.stage.measureCube(),
    };
  }

  snapshot() {
    return {
      level: this.levels[this.difficulty],
      difficulty: this.difficulty,
      lives: this.lives,
      maxLives: this.maxLives,
      unlimited: this.maxLives == null,
      remaining: this.remaining,
      blocks: this.puzzle ? this.puzzle.blocks.length : 0,
      phase: this.puzzle ? this.puzzle.phase : null,
      wave: this.puzzle ? this.puzzle.phase : null,
      dead: this.phase === 'dead',
      busy: !!this.anim,
      shape: this.puzzle ? this.puzzle.shape : null,
      slides: this.slides,
      bumps: this.bumps,
    };
  }

  measureInsets() {
    const top = this.hud.top ? this.hud.top.offsetHeight : 120;
    const bot = this.hud.bot ? this.hud.bot.offsetHeight : 90;
    this.stage.setInsets(top + 6, bot + 8);
  }

  loadLevel() {
    const level = this.levels[this.difficulty];
    const puzzle = generateLevel(this.difficulty, level);
    this.puzzle = puzzle;
    const n = puzzle.blocks.length;
    const S = puzzle.size;
    this.gone = new Uint8Array(n);
    this.occ = new Uint8Array(S * S * S);
    for (const b of puzzle.blocks) this.occ[idx(b.x, b.y, b.z, S)] = 1;
    this.lives = puzzle.lives;
    this.maxLives = puzzle.lives;
    this.remaining = n;
    this.phase = 'play';
    this.anim = null;
    this.pending = null;
    this.hint = null;
    this.stage.introDur = this.fast ? 0.08 : 0.5;
    this.stage.setPalette(paletteFor(this.difficulty, level));
    this.measureInsets();
    this.stage.load(puzzle);
    this.rebuildHot();
    this.updateHud();
  }

  rebuildHot() {
    const hot = new Set();
    if (!this.puzzle) return;
    const S = this.puzzle.size;
    const blocks = this.puzzle.blocks;
    for (let i = 0; i < blocks.length; i++) {
      if (this.gone[i]) continue;
      const b = blocks[i];
      for (const a of b.arrows) {
        if (raycast(this.occ, S, b.x, b.y, b.z, a.dirId).clear) hot.add(i + ':' + a.dirId);
      }
    }
    this.hot = hot;
    this.stage.setHot(hot);
  }

  arrowOn(ci, faceId) {
    const b = this.puzzle.blocks[ci];
    for (const a of b.arrows) if (a.faceId === faceId) return a;
    return null;
  }

  isClear(ci, arrow) {
    if (!arrow || this.gone[ci]) return false;
    const b = this.puzzle.blocks[ci];
    return raycast(this.occ, this.puzzle.size, b.x, b.y, b.z, arrow.dirId).clear;
  }

  updateHud() {
    const level = this.levels[this.difficulty];
    this.hud.level.textContent = 'Level ' + level;
    this.hud.remain.textContent = this.remaining + ' left';
    const buttons = this.hud.diff.querySelectorAll('button');
    buttons.forEach((btn) => {
      const on = btn.dataset.diff === this.difficulty;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (this.maxLives == null) {
      this.hud.hearts.innerHTML = '<span class="inf" title="Easy does not end">∞</span>';
    } else {
      let html = '';
      for (let i = 0; i < this.maxLives; i++) {
        html += '<span class="heart-wrap' + (i < this.lives ? ' on' : '') + '">' + HEART + '</span>';
      }
      this.hud.hearts.innerHTML = html;
    }
    this.hud.sound.classList.toggle('off', !this.soundOn);
    this.hud.sound.setAttribute('aria-pressed', this.soundOn ? 'true' : 'false');
    this.hud.sound.setAttribute('aria-label', this.soundOn ? 'Sound on' : 'Sound off');
  }

  toast(text) {
    const el = this.hud.toast;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 1200);
  }

  bindHud() {
    this.hud.diff.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn || !btn.dataset.diff) return;
      if (btn.dataset.diff === this.difficulty) return;
      this.sfx.unlock();
      this.sfx.click();
      this.difficulty = btn.dataset.diff;
      this.save();
      this.loadLevel();
    });
    document.getElementById('btn-restart').addEventListener('click', () => {
      this.sfx.unlock();
      this.sfx.click();
      this.restart();
    });
    document.getElementById('btn-hint').addEventListener('click', () => {
      this.sfx.unlock();
      this.hintMove();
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
    this.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      moved: 0,
    });
    this.inertia.x = 0;
    this.inertia.y = 0;
    this.sfx.unlock();
    if (this.pointers.size >= 2) {
      this.pending = null;
      this.stage.clearHighlight();
      this.pinch = this.pinchInfo();
      return;
    }
    if (this.phase === 'dead') return;
    const hit = this.pick(e.clientX, e.clientY);
    this.pending = hit;
    if (hit) this.stage.highlightFace(hit.ci, hit.faceId);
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
      if (info && this.pinch.dist > 8) {
        const factor = info.dist / this.pinch.dist;
        if (factor > 0.2 && factor < 5) this.stage.addZoom(factor);
        this.stage.pan(info.mx - this.pinch.mx, info.my - this.pinch.my);
        this.pinch = info;
      }
      this.pending = null;
      this.stage.clearHighlight();
      return;
    }
    if (p.moved > 8) {
      this.pending = null;
      this.stage.clearHighlight();
      this.stage.rotate(dx, dy);
      this.inertia.x = dx;
      this.inertia.y = dy;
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
    if (p.moved < 8 && this.pending && this.pointers.size === 0) {
      this.commit(this.pending.ci, this.pending.faceId);
    }
    this.pending = null;
    if (!this.hint) this.stage.clearHighlight();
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

  pick(x, y) {
    if (!this.puzzle || this.anim) return null;
    const offsets = [
      [0, 0],
      [8, 0],
      [-8, 0],
      [0, 8],
      [0, -8],
      [6, 6],
      [-6, 6],
      [6, -6],
      [-6, -6],
    ];
    const hits = [];
    for (const [ox, oy] of offsets) {
      const h = this.stage.raycast(x + ox, y + oy);
      if (h) hits.push(h);
    }
    const primary = this.stage.raycast(x, y);
    const validOf = (h) => {
      const arrow = this.arrowOn(h.ci, h.faceId);
      return arrow && this.isClear(h.ci, arrow);
    };
    const validHits = [];
    const seen = new Set();
    for (const h of hits) {
      const key = h.ci + ':' + h.faceId;
      if (seen.has(key)) continue;
      seen.add(key);
      if (validOf(h)) validHits.push(h);
    }
    if (primary) {
      const arrow = this.arrowOn(primary.ci, primary.faceId);
      if (arrow && validOf(primary)) return primary;
      if (arrow && !validOf(primary)) {
        // A solid hit on a decoy bumps. Only an edge graze prefers a valid face.
        if (primary.nearEdge && validHits.length) {
          const sameCube = validHits.find((h) => h.ci === primary.ci);
          return sameCube || validHits[0];
        }
        return primary;
      }
      // Blank face: a nearby valid face wins, then a front-facing valid arrow on this cube.
      if (validHits.length) return validHits[0];
      const alt = this.frontValidFace(primary.ci);
      if (alt != null) return { ci: primary.ci, faceId: alt, nearEdge: true };
      return null;
    }
    if (validHits.length) return validHits[0];
    return null;
  }

  frontValidFace(ci) {
    if (this.gone[ci]) return null;
    const b = this.puzzle.blocks[ci];
    let best = null;
    let bestDot = 0.42;
    for (const a of b.arrows) {
      if (!this.isClear(ci, a)) continue;
      const dot = this.stage.faceDotCamera(a.faceId);
      if (dot > bestDot) {
        bestDot = dot;
        best = a.faceId;
      }
    }
    return best;
  }

  commit(ci, faceId) {
    if (this.anim || this.phase !== 'play' || this.gone[ci]) return;
    const arrow = this.arrowOn(ci, faceId);
    if (!arrow) return;
    if (this.isClear(ci, arrow)) this.beginSlide(ci, arrow);
    else this.beginBump(ci, arrow);
  }

  beginSlide(ci, arrow) {
    const b = this.puzzle.blocks[ci];
    const S = this.puzzle.size;
    const v = DIR_VEC[arrow.dirId];
    let steps = 1;
    if (v[0] > 0) steps = S - b.x;
    else if (v[0] < 0) steps = b.x + 1;
    else if (v[1] > 0) steps = S - b.y;
    else if (v[1] < 0) steps = b.y + 1;
    else if (v[2] > 0) steps = S - b.z;
    else steps = b.z + 1;
    this.gone[ci] = 1;
    this.occ[idx(b.x, b.y, b.z, S)] = 0;
    this.remaining--;
    this.slides++;
    this.updateHud();
    this.rebuildHot();
    this.sfx.slide();
    const win = this.remaining === 0;
    this.anim = {
      type: 'slide',
      ci,
      dir: v,
      travel: steps * CELL + CELL * 0.85,
      t: 0,
      dur: this.fast ? 0.05 : 0.34,
      win,
      color: this.stage.baseColors[ci].getStyle(),
    };
    this.stage.setPop(ci, 1);
  }

  beginBump(ci, arrow) {
    const b = this.puzzle.blocks[ci];
    const hit = raycast(this.occ, this.puzzle.size, b.x, b.y, b.z, arrow.dirId);
    const amp = !hit.clear && hit.gap === 0 ? 0.2 : Math.min(0.4, 0.16 + hit.gap * 0.07);
    let lost = false;
    if (this.maxLives != null) {
      this.lives = Math.max(0, this.lives - 1);
      lost = this.lives === 0;
      this.updateHud();
      const wraps = this.hud.hearts.querySelectorAll('.heart-wrap');
      if (wraps[this.lives]) wraps[this.lives].classList.add('pop');
    }
    this.bumps++;
    this.sfx.bump();
    this.anim = {
      type: 'bump',
      ci,
      dir: DIR_VEC[arrow.dirId],
      amp,
      t: 0,
      dur: this.fast ? 0.05 : 0.3,
      lost,
    };
  }

  stepAnim(dt) {
    const a = this.anim;
    if (!a) return;
    a.t += dt;
    const k = Math.min(1, a.t / a.dur);
    if (a.type === 'slide') {
      const e = k * k * k;
      this.stage.setOffset(a.ci, a.dir[0] * a.travel * e, a.dir[1] * a.travel * e, a.dir[2] * a.travel * e);
      this.stage.setPop(a.ci, 1 - k);
      const start = this.stage.worldOf(a.ci);
      // worldOf includes the offset, so recover the origin.
      const ox = a.dir[0] * a.travel * e;
      const oy = a.dir[1] * a.travel * e;
      const oz = a.dir[2] * a.travel * e;
      this.stage.setTrail(start.x - ox, start.y - oy, start.z - oz, start.x, start.y, start.z, a.color, 0.35 * (1 - k));
      if (k >= 1) {
        this.stage.burst(start.x, start.y, start.z);
        this.stage.hide(a.ci);
        this.stage.setTrail(0, 0, 0, 0, 0, 0, '#fff', 0);
        this.anim = null;
        if (a.win) this.win();
      }
    } else {
      let env;
      if (k < 0.32) env = k / 0.32;
      else if (k < 0.58) env = 1;
      else env = 1 - (k - 0.58) / 0.42;
      const shake = Math.sin(k * 36) * (1 - k) * 0.07;
      const sx = a.dir[0] ? 0 : shake;
      const sy = a.dir[0] ? shake : 0;
      this.stage.setOffset(
        a.ci,
        a.dir[0] * a.amp * env + sx,
        a.dir[1] * a.amp * env + (a.dir[0] ? 0 : 0),
        a.dir[2] * a.amp * env + (a.dir[0] || a.dir[1] ? 0 : shake)
      );
      // The y shake above double-counts when dir is X. Keep a single perpendicular axis.
      if (a.dir[0]) {
        this.stage.setOffset(a.ci, a.dir[0] * a.amp * env, shake, 0);
      } else if (a.dir[1]) {
        this.stage.setOffset(a.ci, shake, a.dir[1] * a.amp * env, 0);
      } else {
        this.stage.setOffset(a.ci, shake, 0, a.dir[2] * a.amp * env);
      }
      this.stage.setFlash(a.ci, Math.sin(Math.min(1, k) * Math.PI));
      if (k >= 1) {
        this.stage.setOffset(a.ci, 0, 0, 0);
        this.stage.setFlash(a.ci, 0);
        this.anim = null;
        if (a.lost) {
          this.phase = 'dead';
          this.toast('Tap to retry');
        }
      }
    }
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
    this.hint = null;
    clearTimeout(this.hintTimer);
    this.loadLevel();
  }

  hintMove() {
    if (!this.puzzle || this.phase !== 'play') return;
    let best = null;
    for (const ci of this.puzzle.solution) {
      if (this.gone[ci]) continue;
      const b = this.puzzle.blocks[ci];
      const arrow = b.arrows.find((a) => a.role === 'true' && this.isClear(ci, a));
      if (arrow) {
        best = { ci, faceId: arrow.faceId };
        break;
      }
    }
    if (!best) return;
    this.hint = best;
    this.stage.orientFace(best.faceId);
    this.stage.highlightFace(best.ci, best.faceId);
    this.sfx.click();
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => {
      this.hint = null;
      this.stage.clearHighlight();
    }, 1500);
  }

  frame(dt) {
    if (this.pointers.size === 0 && Math.hypot(this.inertia.x, this.inertia.y) > 0.2) {
      this.stage.rotate(this.inertia.x, this.inertia.y);
      this.inertia.x *= 0.9;
      this.inertia.y *= 0.9;
    }
    this.stepAnim(dt);
    this.stage.sync();
    if (this.pending && this.phase === 'play') this.stage.highlightFace(this.pending.ci, this.pending.faceId);
    else if (this.hint) this.stage.highlightFace(this.hint.ci, this.hint.faceId);
    this.stage.tick(dt);
  }

  scriptedStep() {
    if (!this.puzzle || this.anim || this.phase !== 'play') return false;
    for (const ci of this.puzzle.solution) {
      if (this.gone[ci]) continue;
      const arrow = this.puzzle.blocks[ci].arrows.find((a) => a.role === 'true' && this.isClear(ci, a));
      if (!arrow) continue;
      this.commit(ci, arrow.faceId);
      return true;
    }
    return false;
  }

  visibleTap(kind) {
    if (!this.puzzle || this.anim || this.phase !== 'play') return null;
    this.stage.intro = 0;
    this.stage.snapCamera();
    this.stage.sync();
    const blocks = this.puzzle.blocks;
    for (let ci = 0; ci < blocks.length; ci++) {
      if (this.gone[ci]) continue;
      for (const a of blocks[ci].arrows) {
        const clear = this.isClear(ci, a);
        if (kind === 'valid' && !clear) continue;
        if (kind === 'invalid' && clear) continue;
        if (this.stage.faceDotCamera(a.faceId) < 0.5) continue;
        const pt = this.stage.project(ci, a.faceId);
        const hit = this.stage.raycast(pt.x, pt.y);
        if (hit && hit.ci === ci && hit.faceId === a.faceId) {
          return { x: pt.x, y: pt.y, ci, faceId: a.faceId };
        }
      }
    }
    return null;
  }

  prepareTap(kind) {
    if (!this.puzzle || this.anim || this.phase !== 'play') return null;
    const moves = [];
    const blocks = this.puzzle.blocks;
    for (let ci = 0; ci < blocks.length; ci++) {
      if (this.gone[ci]) continue;
      for (const a of blocks[ci].arrows) {
        const clear = this.isClear(ci, a);
        if (kind === 'valid' && clear) moves.push({ ci, faceId: a.faceId, role: a.role, clear });
        if (kind === 'invalid' && !clear) moves.push({ ci, faceId: a.faceId, role: a.role, clear });
      }
    }
    moves.sort((a, b) => {
      if (kind === 'valid' && a.role !== b.role) return a.role === 'true' ? -1 : 1;
      if (kind === 'invalid' && a.role !== b.role) return a.role === 'decoy' ? -1 : 1;
      return a.ci - b.ci;
    });
    this.stage.intro = 0;
    for (const m of moves) {
      this.stage.orientFace(m.faceId);
      this.stage.snapCamera();
      this.stage.sync();
      const pt = this.stage.project(m.ci, m.faceId);
      const hit = this.stage.raycast(pt.x, pt.y);
      if (hit && hit.ci === m.ci && hit.faceId === m.faceId) {
        return { x: pt.x, y: pt.y, ci: m.ci, faceId: m.faceId };
      }
    }
    return null;
  }
}
