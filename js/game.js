import { generateLevel, occupancy, firstBlocker } from './generator.js';
import { applyDrag, createSpin, rotateVec, mul } from './rotate.js';
import { Stage, COLORS, motionPolyline, rainbow } from './render.js';
import { AXES } from './surface.js';
import { Sfx, MODES, MODE_NAMES } from './audio.js';
import { PIECES, pieceFor } from './pieces.js';

const SOUND_LABELS = { piece: 'Sound: Piano pieces', chords: 'Sound: Chords', off: 'Sound: Off' };

const SAVE = 'facet.save.v2';
const TAP_SLOP = 10; // px a finger may wander and still count as a tap
const PINCH_SLOP = 12;
const LONG_MS = 380; // hold this long without moving to show an arrow's guide line
const FREE_NOTE_SECONDS = 12; // this long with nothing cleared shows how many can move

const HEART =
  '<svg viewBox="0 0 24 24" class="heart" aria-hidden="true"><path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2 4 4 0 0 1 7 2c0 4.6-7 9-7 9z"/></svg>';

function slerp(a, b, t) {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let d = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (d < 0) {
    d = -d;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  let k0 = 1 - t;
  let k1 = t;
  if (d < 0.9995) {
    const th = Math.acos(d);
    const sn = Math.sin(th);
    k0 = Math.sin((1 - t) * th) / sn;
    k1 = Math.sin(t * th) / sn;
  }
  const q = { x: a.x * k0 + bx * k1, y: a.y * k0 + by * k1, z: a.z * k0 + bz * k1, w: a.w * k0 + bw * k1 };
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  q.x /= l;
  q.y /= l;
  q.z /= l;
  q.w /= l;
  return q;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class Game {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.doc = opts.document || document;
    this.win = opts.window || window;
    this.stage = opts.stage || new Stage(canvas);
    this.sfx = opts.sfx || new Sfx();
    this.spin = createSpin();
    this.yawVel = 0;
    this.pitchVel = 0;
    this.difficulty = 'easy';
    this.levels = { easy: 1, medium: 1, hard: 1 };
    this.soundMode = 'piece';
    this.phase = 'play';
    this.anims = [];
    this.puzzle = null;
    this.occ = null;
    this.left = 0;
    this.lives = null;
    this.maxLives = null;
    this.bumps = 0;
    this.fires = 0;
    this.hintId = -1;
    this.hintT = 0;
    this.turn = null; // smooth turn toward a hinted arrow
    this.idle = 0; // seconds since an arrow was last cleared
    this.freeShown = false;
    this.flashes = new Map();
    this.guides = new Set(); // arrow ids with a guide line showing
    this.guideBlockers = new Set();
    this.pointers = new Map();
    this.pinch = null;
    this.settingsOpen = false;
    this.last = 0;
    this.next = null;
    this.latencies = [];
    const $ = (id) => this.doc.getElementById(id);
    this.hud = {
      count: $('count'),
      level: $('level-label'),
      diff: $('diff-label'),
      hearts: $('hearts'),
      tray: $('tray'),
      gear: $('btn-settings'),
      sound: $('btn-sound'),
      toast: $('toast'),
      free: $('free-note'),
      levelPick: $('level-pick'),
      prev: $('btn-prev'),
      nextBtn: $('btn-next'),
      playing: $('now-playing'),
    };
    this.loadSave();
    if (!opts.headless) {
      this.bindHud();
      this.bindInput();
      this.bindResize();
    }
  }

  loadSave() {
    try {
      const raw = this.win.localStorage.getItem(SAVE);
      if (raw) {
        const data = JSON.parse(raw);
        for (const k of ['easy', 'medium', 'hard']) {
          const n = data[k] | 0;
          if (n >= 1) this.levels[k] = n;
        }
        if (['easy', 'medium', 'hard'].includes(data.difficulty)) this.difficulty = data.difficulty;
        if (MODES.includes(data.soundMode)) this.soundMode = data.soundMode;
        else if (data.sound === false) this.soundMode = 'off';
      }
    } catch (e) {
      /* ignore */
    }
    this.sound('setMode', this.soundMode);
  }

  save() {
    try {
      this.win.localStorage.setItem(
        SAVE,
        JSON.stringify({ ...this.levels, difficulty: this.difficulty, soundMode: this.soundMode })
      );
    } catch (e) {
      /* ignore */
    }
  }

  // Fit the view whenever the screen changes size, including after the phone
  // is turned sideways and back. iOS can report the old size first, so measure
  // again a few times after a turn, and the frame loop checks every frame too.
  bindResize() {
    const w = this.win;
    const fit = () => this.stage.resize();
    w.addEventListener('resize', fit);
    w.addEventListener('orientationchange', () => {
      for (const ms of [0, 120, 350, 700, 1200]) w.setTimeout(fit, ms);
    });
    if (w.visualViewport) w.visualViewport.addEventListener('resize', fit);
    if (w.ResizeObserver) {
      try {
        new w.ResizeObserver(fit).observe(this.canvas);
      } catch (e) {
        /* ignore */
      }
    }
  }

  start() {
    this.stage.resize();
    this.loadLevel();
    const loop = (t) => {
      const dt = Math.min(0.05, Math.max(0, (t - (this.last || t)) / 1000));
      this.last = t;
      this.stage.syncSize();
      this.frame(dt, t);
      this.win.requestAnimationFrame(loop);
    };
    this.win.requestAnimationFrame(loop);
    this.exposeTestHooks();
  }

  // ---- levels ---------------------------------------------------------

  makePuzzle(difficulty, level) {
    const n = this.next;
    if (n && n.difficulty === difficulty && n.level === level) {
      this.next = null;
      return n.puzzle;
    }
    return generateLevel(difficulty, level);
  }

  // Build the next level while the player works on this one, so moving on
  // is instant.
  prepareNext() {
    clearTimeout(this.nextTimer);
    const difficulty = this.difficulty;
    const level = this.levels[difficulty] + 1;
    this.nextTimer = setTimeout(() => {
      if (this.next && this.next.difficulty === difficulty && this.next.level === level) return;
      this.next = { difficulty, level, puzzle: generateLevel(difficulty, level) };
    }, 300);
  }

  loadLevel() {
    this.yawVel = 0;
    this.pitchVel = 0;
    const level = this.levels[this.difficulty];
    const puzzle = this.makePuzzle(this.difficulty, level);
    for (const a of puzzle.arrows) {
      a.gone = false;
      a.tried = false;
    }
    this.puzzle = puzzle;
    this.occ = occupancy(puzzle);
    this.left = puzzle.arrows.length;
    this.lives = puzzle.lives;
    this.maxLives = puzzle.lives;
    this.phase = 'play';
    this.anims = [];
    this.flashes.clear();
    this.guides.clear();
    this.guideBlockers.clear();
    this.hintId = -1;
    this.turn = null;
    this.idle = 0;
    this.hideFree();
    this.stage.clearOrient();
    this.stage.load(puzzle);
    this.stage.applySpin(this.spin);
    this.sound('setPiece', pieceFor(level));
    this.updateHud();
    this.prepareNext();
  }

  // Jump to any level of the current difficulty (the level picker and the
  // skip buttons). Progress elsewhere is kept; this level becomes the saved one.
  goToLevel(n) {
    const level = Math.floor(Number(n));
    if (!(level >= 1) || level === this.levels[this.difficulty]) {
      this.updateHud();
      return false;
    }
    this.levels[this.difficulty] = level;
    this.next = null;
    this.save();
    this.hideToast();
    this.loadLevel();
    this.toast('Level ' + level, 700);
    return true;
  }

  skipLevel(d) {
    return this.goToLevel(this.levels[this.difficulty] + d);
  }

  restart() {
    this.next = null;
    this.loadLevel();
  }

  win_() {
    const done = this.levels[this.difficulty];
    this.levels[this.difficulty] = done + 1;
    this.save();
    this.sound('chime');
    this.toast('Level ' + done + ' ✓', 700);
    this.loadLevel();
  }

  // ---- sound ----------------------------------------------------------
  // Sound can never hold up or break a move: every call is fenced off.
  sound(name, arg) {
    try {
      const f = this.sfx && this.sfx[name];
      if (typeof f === 'function') f.call(this.sfx, arg);
    } catch (e) {
      /* no sound this time */
    }
  }

  // Sound button: piano pieces, then chords, then off. Plays a note of the new
  // sound so the two can be compared right away.
  cycleSound() {
    this.soundMode = MODES[(MODES.indexOf(this.soundMode) + 1) % MODES.length];
    this.sound('setMode', this.soundMode);
    this.sound('unlock');
    this.sound('slide');
    this.save();
    this.updateHud();
    this.toast(MODE_NAMES[this.soundMode], 900);
  }

  // ---- HUD ------------------------------------------------------------

  updateHud() {
    const h = this.hud;
    if (!h.count) return;
    const diff = this.difficulty;
    h.count.textContent = String(this.left);
    h.level.textContent = 'Level ' + this.levels[diff];
    h.diff.textContent = diff.charAt(0).toUpperCase() + diff.slice(1);
    h.diff.className = diff;
    if (this.maxLives == null) {
      h.hearts.innerHTML = '<span class="inf" title="Easy does not end">∞</span>';
    } else {
      let html = '';
      for (let i = 0; i < this.maxLives; i++) {
        html += '<span class="heart-wrap' + (i < this.lives ? ' on' : '') + '">' + HEART + '</span>';
      }
      h.hearts.innerHTML = html;
    }
    for (const btn of this.doc.querySelectorAll('#tray [data-diff]')) {
      const on = btn.dataset.diff === diff;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const level = this.levels[diff];
    if (h.levelPick) {
      const top = Math.max(200, level + 50);
      const key = diff + ':' + top;
      if (this.pickKey !== key) {
        this.pickKey = key;
        let html = '';
        for (let i = 1; i <= top; i++) html += '<option value="' + i + '">Level ' + i + '</option>';
        h.levelPick.innerHTML = html;
      }
      h.levelPick.value = String(level);
    }
    if (h.prev) h.prev.disabled = level <= 1;
    if (h.playing) {
      const p = PIECES[pieceFor(level)];
      h.playing.textContent = this.soundMode === 'piece' ? '♪ ' + p.name + ' · ' + p.by : '';
    }
    if (h.sound) {
      h.sound.textContent = SOUND_LABELS[this.soundMode];
      h.sound.classList.toggle('off', this.soundMode === 'off');
      h.sound.setAttribute('aria-pressed', this.soundMode === 'off' ? 'false' : 'true');
    }
  }

  setCount() {
    if (this.hud.count) this.hud.count.textContent = String(this.left);
  }

  toast(text, ms = 1200) {
    const el = this.hud.toast;
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    if (ms > 0) this.toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  hideToast() {
    clearTimeout(this.toastTimer);
    if (this.hud.toast) this.hud.toast.classList.remove('show');
  }

  bindHud() {
    this.hud.gear.addEventListener('click', () => {
      this.settingsOpen = !this.settingsOpen;
      this.hud.tray.classList.toggle('open', this.settingsOpen);
      this.hud.gear.setAttribute('aria-expanded', this.settingsOpen ? 'true' : 'false');
      this.sound('unlock');
    });
    this.hud.tray.addEventListener('click', (e) => {
      const diff = e.target.closest('[data-diff]');
      if (diff && diff.dataset.diff !== this.difficulty) {
        this.difficulty = diff.dataset.diff;
        this.next = null;
        this.save();
        this.hideToast();
        this.loadLevel();
      }
    });
    this.doc.getElementById('btn-restart').addEventListener('click', () => {
      this.sound('unlock');
      this.hideToast();
      this.restart();
    });
    this.hud.sound.addEventListener('click', () => this.cycleSound());
    if (this.hud.levelPick) {
      this.hud.levelPick.addEventListener('change', () => {
        this.sound('unlock');
        this.goToLevel(this.hud.levelPick.value);
      });
    }
    if (this.hud.prev) this.hud.prev.addEventListener('click', () => this.skipLevel(-1));
    if (this.hud.nextBtn) this.hud.nextBtn.addEventListener('click', () => this.skipLevel(1));
    this.doc.getElementById('btn-hint').addEventListener('click', () => {
      this.sound('unlock');
      this.hint();
    });
  }

  // ---- input ----------------------------------------------------------
  // A tap is decided on pointerup (moved less than TAP_SLOP, never part of a
  // pinch) and fires in that same event. No timers, no queue: every finger
  // fires on its own, so two thumbs can drum.

  bindInput() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', (e) => this.onCancel(e));
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.stage.addZoom(e.deltaY > 0 ? 0.92 : 1.08);
      },
      { passive: false }
    );
  }

  onDown(e) {
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* synthesized or already gone */
    }
    this.pointers.set(e.pointerId, {
      x0: e.clientX,
      y0: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      t0: now(),
      moved: 0,
      drag: false,
      pinch: false,
      long: false,
    });
    this.yawVel = 0;
    this.pitchVel = 0;
    this.sound('unlock');
    if (this.settingsOpen) {
      this.settingsOpen = false;
      this.hud.tray.classList.remove('open');
    }
    if (this.pointers.size === 2) this.pinch = { ...this.pinchInfo(), travel: 0 };
  }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.lx;
    const dy = e.clientY - p.ly;
    p.lx = e.clientX;
    p.ly = e.clientY;
    p.moved = Math.max(p.moved, Math.hypot(e.clientX - p.x0, e.clientY - p.y0));
    if (this.pointers.size >= 2) {
      if (!this.pinch) return;
      const info = this.pinchInfo();
      const change = Math.abs(info.dist - this.pinch.dist) + Math.hypot(info.mx - this.pinch.mx, info.my - this.pinch.my);
      this.pinch.travel += change;
      if (this.pinch.travel > PINCH_SLOP) {
        for (const q of this.pointers.values()) q.pinch = true;
        if (this.pinch.dist > 10) {
          const f = info.dist / this.pinch.dist;
          if (f > 0.2 && f < 5) this.stage.addZoom(f);
        }
        this.stage.pan(info.mx - this.pinch.mx, info.my - this.pinch.my);
      }
      this.pinch.dist = info.dist;
      this.pinch.mx = info.mx;
      this.pinch.my = info.my;
      return;
    }
    if (p.pinch) return;
    if (p.drag || p.moved > TAP_SLOP) {
      p.drag = true;
      this.dragBy(dx, dy);
      this.yawVel = dx;
      this.pitchVel = dy;
    }
  }

  onUp(e) {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (!p || p.drag || p.pinch || p.long || p.moved > TAP_SLOP) return;
    if (this.phase === 'dead') {
      if (this.pointers.size === 0) {
        this.hideToast();
        this.restart();
      }
      return;
    }
    this.tapAt(e.clientX, e.clientY, e.timeStamp);
  }

  onCancel(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
  }

  pinchInfo() {
    const pts = [...this.pointers.values()];
    return {
      dist: Math.hypot(pts[0].lx - pts[1].lx, pts[0].ly - pts[1].ly),
      mx: (pts[0].lx + pts[1].lx) / 2,
      my: (pts[0].ly + pts[1].ly) / 2,
    };
  }

  // A finger held still on an arrow shows (or hides) its guide line.
  checkLongPress() {
    if (this.pointers.size !== 1 || this.phase !== 'play') return;
    const p = this.pointers.values().next().value;
    if (p.long || p.drag || p.pinch || p.moved > TAP_SLOP) return;
    if (now() - p.t0 < LONG_MS) return;
    p.long = true;
    this.toggleGuideAt(p.lx, p.ly);
  }

  toggleGuideAt(x, y) {
    if (!this.puzzle) return null;
    this.stage.updateCamera();
    const cell = this.stage.pickCell(x, y);
    if (cell < 0) return null;
    const id = this.occ[cell];
    if (id < 0) return null;
    if (this.guides.has(id)) this.guides.delete(id);
    else this.guides.add(id);
    this.refreshGuides();
    this.sound('click');
    try {
      if (this.win.navigator && this.win.navigator.vibrate) this.win.navigator.vibrate(8);
    } catch (e) {
      /* not supported */
    }
    return id;
  }

  // Rebuild guide lines after anything moves: a line runs until the arrow it
  // would hit now, and that arrow is tinted amber.
  refreshGuides() {
    const list = [];
    const blockers = new Set();
    for (const id of [...this.guides]) {
      const a = this.puzzle.arrows[id];
      if (!a || a.gone) {
        this.guides.delete(id);
        continue;
      }
      const { blocker, steps } = firstBlocker(a, this.occ);
      list.push({ arrow: a, steps, blocked: blocker !== -1 });
      if (blocker !== -1) blockers.add(blocker);
    }
    const old = this.guideBlockers;
    this.guideBlockers = blockers;
    for (const id of new Set([...old, ...blockers])) {
      const a = this.puzzle.arrows[id];
      if (a && !a.gone && !this.flashes.has(id)) this.stage.setColor(a, this.baseColor(a));
    }
    this.stage.setGuides(list);
  }

  dragBy(dx, dy) {
    this.turn = null; // a finger on the shape takes over from a hint turn
    this.stage.clearOrient();
    applyDrag(this.spin, dx, dy, 0.0075);
    this.stage.applySpin(this.spin);
  }

  tapAt(x, y, stamp) {
    if (!this.puzzle) return null;
    this.stage.updateCamera();
    const cell = this.stage.pickCell(x, y);
    if (cell < 0) return null;
    const id = this.occ[cell];
    if (id < 0) return null;
    const arrow = this.puzzle.arrows[id];
    this.fire(arrow, stamp);
    return arrow;
  }

  // ---- rules ----------------------------------------------------------

  baseColor(a) {
    if (a.id === this.hintId) return COLORS.blue;
    if (this.guideBlockers.has(a.id)) return COLORS.amber;
    if (a.tried) return COLORS.red;
    return COLORS.ink;
  }

  fire(arrow, stamp) {
    if (!arrow || arrow.gone || this.phase !== 'play') return false;
    const S = this.puzzle.surface;
    const { blocker, steps } = firstBlocker(arrow, this.occ);
    // Drop any running jab of this arrow; a new tap starts fresh.
    this.anims = this.anims.filter((a) => a.arrow !== arrow);
    const motion = arrow.motion || (arrow.motion = motionPolyline(S, arrow, arrow.body));
    if (blocker === -1) {
      this.fires++;
      arrow.gone = true;
      for (const c of arrow.cells) if (this.occ[c] === arrow.id) this.occ[c] = -1;
      this.left--;
      this.setCount();
      if (this.hintId === arrow.id) this.hintId = -1;
      this.idle = 0;
      this.hideFree();
      this.flashes.delete(arrow.id);
      this.stage.setVisible(arrow, false);
      this.sound('slide');
      if (this.guides.size) this.refreshGuides();
      if (this.left === 0) {
        this.win_();
        return true;
      }
      const travel = motion.total - motion.bodyLen;
      const cells = arrow.cells.length + arrow.lane.length;
      this.anims.push({
        type: 'fly',
        arrow,
        motion,
        t: 0,
        dur: Math.min(0.3, 0.2 + cells * 0.004),
        travel,
        stamp,
        drawn: false,
      });
      return true;
    }
    // Blocked: slither up to the blocker, hit it, snap back.
    this.bumps++;
    this.sound('bump');
    arrow.tried = true;
    const reach = steps * S.s + 0.28 * S.s;
    const fwd = 0.05 + steps * 0.018;
    const back = 0.09 + steps * 0.01;
    this.stage.setVisible(arrow, false);
    this.anims.push({ type: 'jab', arrow, motion, t: 0, fwd, back, dur: fwd + back, travel: reach, blocker, hit: false, stamp, drawn: false });
    if (this.maxLives != null) {
      this.lives = Math.max(0, this.lives - 1);
      this.updateHud();
      const wraps = this.hud.hearts ? this.hud.hearts.querySelectorAll('.heart-wrap') : [];
      if (wraps[this.lives]) wraps[this.lives].classList.add('pop');
      if (this.lives === 0) {
        this.phase = 'dead';
        this.toast('Tap to retry', 0);
      }
    }
    return false;
  }

  impact(anim) {
    const b = this.puzzle.arrows[anim.blocker];
    if (!b || b.gone) return;
    this.flashes.set(b.id, 0.42);
    this.stage.setColor(b, COLORS.red);
    try {
      if (this.win.navigator && this.win.navigator.vibrate) this.win.navigator.vibrate(12);
    } catch (e) {
      /* not supported */
    }
  }

  stepAnim(dt, t) {
    const keep = [];
    let slot = 0;
    for (const a of this.anims) {
      a.t += dt;
      let shift;
      let colorAt;
      let done = false;
      if (a.type === 'fly') {
        const k = Math.min(1, a.t / a.dur);
        // Moving from the first frame, then accelerating away.
        shift = a.travel * (0.3 * k + 0.7 * k * k);
        colorAt = rainbow;
        done = k >= 1;
      } else {
        if (a.t < a.fwd) {
          const k = a.t / a.fwd;
          shift = a.travel * (1 - (1 - k) * (1 - k) * 0.6 - (1 - k) * 0.4);
        } else {
          if (!a.hit) {
            a.hit = true;
            this.impact(a);
          }
          const k = Math.min(1, (a.t - a.fwd) / a.back);
          shift = a.travel * (1 - k) * (1 - k);
          done = k >= 1;
        }
        const red = COLORS.red;
        colorAt = () => red;
      }
      if (done) {
        if (a.type === 'jab' && !a.arrow.gone) {
          this.stage.setVisible(a.arrow, true);
          this.stage.setColor(a.arrow, this.baseColor(a.arrow));
        }
        continue;
      }
      this.stage.drawMoving(slot++, a.motion, Math.max(0, shift), colorAt);
      if (!a.drawn && shift > 0) {
        a.drawn = true;
        if (a.stamp != null && t != null) this.latencies.push(t - a.stamp);
        if (this.latencies.length > 50) this.latencies.shift();
      }
      keep.push(a);
    }
    for (let i = slot; i < this.stage.pool.length; i++) this.stage.hideMoving(i);
    this.anims = keep;
  }

  stepFlashes(dt) {
    for (const [id, left] of this.flashes) {
      const l = left - dt;
      if (l <= 0) {
        this.flashes.delete(id);
        const a = this.puzzle.arrows[id];
        if (a && !a.gone) this.stage.setColor(a, this.baseColor(a));
      } else this.flashes.set(id, l);
    }
  }

  // Lightbulb: turn the shape so a free arrow faces you, then pulse that
  // arrow until it is tapped away. Pressing again re-aims at it.
  hint() {
    if (!this.puzzle || this.phase !== 'play') return;
    let best = this.hintId >= 0 ? this.puzzle.arrows[this.hintId] : null;
    if (best && (best.gone || firstBlocker(best, this.occ).blocker !== -1)) best = null;
    if (!best) {
      let bestF = -2;
      for (const a of this.puzzle.arrows) {
        if (a.gone || firstBlocker(a, this.occ).blocker !== -1) continue;
        const f = rotateVec(this.spin.q, ...this.viewDir(a)).z;
        if (f > bestF) {
          bestF = f;
          best = a;
        }
      }
    }
    if (!best) return;
    if (this.hintId >= 0 && this.hintId !== best.id) {
      const old = this.puzzle.arrows[this.hintId];
      if (old && !old.gone) this.stage.setColor(old, this.baseColor(old));
    }
    this.hintId = best.id;
    this.hintT = 0;
    this.stage.setColor(best, COLORS.blue);
    this.yawVel = 0;
    this.pitchVel = 0;
    this.turnTo(best);
    this.sound('click');
  }

  // The direction (in shape space) to look at an arrow's nose from: its face,
  // leaning a little toward where on the shape the nose sits.
  viewDir(a) {
    const S = this.puzzle.surface;
    const c = a.cells[a.cells.length - 1];
    const n = AXES[S.nd[c]];
    const px = S.pos[c * 3];
    const py = S.pos[c * 3 + 1];
    const pz = S.pos[c * 3 + 2];
    const pl = Math.hypot(px, py, pz) || 1;
    const v = [2 * n[0] + px / pl, 2 * n[1] + py / pl, 2 * n[2] + pz / pl];
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  turnTo(a) {
    const from = { ...this.spin.q };
    const w = rotateVec(from, ...this.viewDir(a));
    // Shortest turn that brings w round to face the camera (+z).
    const dot = Math.max(-1, Math.min(1, w.z));
    let ax = w.y;
    let ay = -w.x;
    let az = 0;
    let al = Math.hypot(ax, ay, az);
    if (al < 1e-6) {
      if (dot > 0) return;
      ax = 0;
      ay = 1;
      al = 1;
    }
    const ang = Math.acos(dot);
    const h = ang / 2;
    const sn = Math.sin(h) / al;
    const delta = { x: ax * sn, y: ay * sn, z: az * sn, w: Math.cos(h) };
    const to = mul(delta, from);
    this.stage.clearOrient();
    this.turn = { from, to, t: 0, dur: Math.min(0.6, 0.25 + ang * 0.2) };
  }

  stepTurn(dt) {
    const tr = this.turn;
    tr.t += dt;
    const k = Math.min(1, tr.t / tr.dur);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    this.spin.q = slerp(tr.from, tr.to, e);
    this.stage.applySpin(this.spin);
    if (k >= 1) this.turn = null;
  }

  pulseHint(dt) {
    const a = this.puzzle.arrows[this.hintId];
    if (!a || a.gone) {
      this.hintId = -1;
      return;
    }
    if (this.flashes.has(a.id)) return;
    this.hintT += dt;
    const k = 0.5 + 0.5 * Math.sin(this.hintT * Math.PI * 2 * 1.6);
    const b = COLORS.blue;
    const hi = [0.62, 0.82, 1];
    this.stage.setColor(a, [b[0] + (hi[0] - b[0]) * k, b[1] + (hi[1] - b[1]) * k, b[2] + (hi[2] - b[2]) * k]);
  }

  // After a while with nothing cleared, say how many arrows can move now.
  freeCount() {
    let n = 0;
    for (const a of this.puzzle.arrows) if (!a.gone && firstBlocker(a, this.occ).blocker === -1) n++;
    return n;
  }

  showFree() {
    const n = this.freeCount();
    this.freeShown = true;
    const el = this.hud.free;
    if (!el) return;
    el.textContent = n + (n === 1 ? ' arrow can move' : ' arrows can move');
    el.classList.add('show');
  }

  hideFree() {
    this.freeShown = false;
    if (this.hud && this.hud.free) this.hud.free.classList.remove('show');
  }

  frame(dt, t) {
    if (this.pointers.size === 1) this.checkLongPress();
    if (this.pointers.size === 0 && (Math.abs(this.yawVel) > 0.15 || Math.abs(this.pitchVel) > 0.15)) {
      this.dragBy(this.yawVel, this.pitchVel);
      this.yawVel *= 0.9;
      this.pitchVel *= 0.9;
    }
    if (this.anims.length) this.stepAnim(dt, t);
    else this.stage.hideAllMoving();
    if (this.flashes.size) this.stepFlashes(dt);
    if (this.turn) this.stepTurn(dt);
    if (this.hintId >= 0) this.pulseHint(dt);
    if (this.puzzle && this.phase === 'play') {
      this.idle += dt;
      if (!this.freeShown && this.idle >= FREE_NOTE_SECONDS) this.showFree();
    }
    this.stage.render();
  }

  // ---- test hooks -----------------------------------------------------

  snapshot() {
    return {
      level: this.levels[this.difficulty],
      difficulty: this.difficulty,
      lives: this.lives,
      maxLives: this.maxLives,
      remaining: this.left,
      arrows: this.puzzle ? this.puzzle.arrows.length : 0,
      shape: this.puzzle ? this.puzzle.shape : null,
      phase: this.puzzle ? this.puzzle.phase : null,
      dead: this.phase === 'dead',
      inFlight: this.anims.filter((a) => a.type === 'fly').length,
      jabs: this.anims.filter((a) => a.type === 'jab').length,
      bumps: this.bumps,
      fires: this.fires,
      latencies: this.latencies.slice(),
    };
  }

  // Screen point on a visible cell of an arrow (turns the shape to face it).
  aimAt(kind, skip = []) {
    const wantFree = kind !== 'blocked';
    for (const a of this.puzzle.arrows) {
      if (a.gone || skip.includes(a.id)) continue;
      if ((firstBlocker(a, this.occ).blocker === -1) !== wantFree) continue;
      const c = a.cells[a.cells.length - 1];
      const S = this.puzzle.surface;
      this.stage.orientNormal(AXES[S.nd[c]]);
      this.stage.updateCamera();
      const pt = this.stage.projectCell(c);
      if (this.stage.pickCell(pt.x, pt.y) === c) return { x: pt.x, y: pt.y, id: a.id };
    }
    return null;
  }

  exposeTestHooks() {
    const game = this;
    this.win.__facet = {
      get ready() {
        return !!game.puzzle;
      },
      getState: () => game.snapshot(),
      aimAt: (kind) => game.aimAt(kind),
      dragBy: (dx, dy) => game.dragBy(dx, dy),
      resetSpin: () => {
        game.spin = createSpin(0, 0);
        game.stage.clearOrient();
        game.stage.applySpin(game.spin);
        game.stage.updateCamera();
      },
      cellPixels: () => {
        game.stage.updateCamera();
        return game.stage.cellPixels();
      },
    };
  }
}
