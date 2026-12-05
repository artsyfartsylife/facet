// Runs the real Stage (three.js scene, picking, geometry) and Game logic in
// Node with a stub WebGL renderer and a tiny fake DOM.
import { Stage } from '../js/render.js';
import { Game } from '../js/game.js';

export const W = 390;
export const H = 844;

export function fakeCanvas() {
  return {
    clientWidth: W,
    clientHeight: H,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }),
    setPointerCapture() {},
    addEventListener() {},
  };
}

export function stubRenderer() {
  return {
    renders: 0,
    setClearColor() {},
    setPixelRatio() {},
    setSize() {},
    render() {
      this.renders++;
    },
    outputColorSpace: '',
  };
}

function el() {
  const cls = new Set();
  return {
    textContent: '',
    innerHTML: '',
    className: '',
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), has: (c) => cls.has(c) },
    setAttribute() {},
    addEventListener() {},
    querySelectorAll: () => [],
  };
}

export function makeGame(opts = {}) {
  const ids = ['count', 'level-label', 'diff-label', 'hearts', 'tray', 'btn-settings', 'btn-sound', 'toast'];
  const els = Object.fromEntries(ids.map((i) => [i, el()]));
  const doc = { getElementById: (id) => els[id] || el(), querySelectorAll: () => [] };
  const store = new Map();
  const win = {
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    addEventListener() {},
    requestAnimationFrame() {},
    navigator: {},
  };
  const canvas = fakeCanvas();
  const renderer = stubRenderer();
  const stage = new Stage(canvas, { renderer });
  const sfx = { calls: [], setMode(m) { this.calls.push('mode:' + m); }, setPiece(i) { this.calls.push('piece:' + i); }, unlock() {}, slide() { this.calls.push('slide'); }, bump() { this.calls.push('bump'); }, chime() { this.calls.push('chime'); }, click() {} };
  const game = new Game(canvas, { document: doc, window: win, stage, sfx, headless: true });
  if (opts.difficulty) game.difficulty = opts.difficulty;
  if (opts.level) game.levels[game.difficulty] = opts.level;
  game.loadLevel();
  clearTimeout(game.nextTimer);
  return { game, stage, renderer, els, sfx };
}

let pid = 1;
export function tap(game, x, y, t = 0) {
  const id = pid++;
  game.onDown({ pointerId: id, clientX: x, clientY: y, timeStamp: t });
  game.onUp({ pointerId: id, clientX: x, clientY: y, timeStamp: t });
}
