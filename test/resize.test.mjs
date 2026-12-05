// Turning the phone sideways and back must leave the cube its true shape,
// even when iOS reports the old size in the events it fires, and must not
// touch the puzzle, the cube's turn or the arrows left.
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.min.js';
import { readFileSync } from 'node:fs';
import { makeGame, W, H } from './harness.mjs';
import { Game } from '../js/game.js';

function expectFit(stage, w, h, msg) {
  assert.ok(Math.abs(stage.camera.aspect - w / h) < 1e-9, msg + ': aspect');
  const ref = new THREE.PerspectiveCamera(stage.camera.fov, w / h, stage.camera.near, stage.camera.far);
  const a = stage.camera.projectionMatrix.elements;
  const b = ref.projectionMatrix.elements;
  for (let i = 0; i < 16; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9, msg + ': projection');
}

// 1. Portrait -> landscape -> portrait, with the turn-back event reporting
//    the stale landscape size. The next frame fixes it.
{
  const { game, stage, renderer } = makeGame({ difficulty: 'medium', level: 7 });
  const sizes = [];
  renderer.setSize = (w, h) => sizes.push([w, h]);
  const before = {
    left: game.left,
    puzzle: game.puzzle,
    quat: stage.pivot.quaternion.clone(),
    heads: game.puzzle.arrows.map((a) => a.cells.join(',') + ':' + a.dir),
  };
  expectFit(stage, W, H, 'start');

  // Turn sideways.
  stage.canvas.clientWidth = H;
  stage.canvas.clientHeight = W;
  stage.resize();
  expectFit(stage, H, W, 'landscape');

  // Turn back: the event fires while the canvas still reads landscape...
  stage.resize();
  expectFit(stage, H, W, 'stale');
  // ...then the real size settles, and the frame loop picks it up.
  stage.canvas.clientWidth = W;
  stage.canvas.clientHeight = H;
  assert.equal(stage.syncSize(), true, 'frame notices the new size');
  expectFit(stage, W, H, 'back upright');
  assert.deepEqual(sizes[sizes.length - 1], [W, H], 'drawing buffer is portrait again');
  assert.equal(stage.syncSize(), false, 'no work when the size has not changed');
  game.frame(1 / 60, 100);

  assert.equal(game.left, before.left, 'arrows left kept');
  assert.equal(game.puzzle, before.puzzle, 'same puzzle');
  assert.ok(stage.pivot.quaternion.equals(before.quat), 'cube turn kept');
  assert.deepEqual(game.puzzle.arrows.map((a) => a.cells.join(',') + ':' + a.dir), before.heads, 'arrows kept');
  // Tapping still works on the right spot after the turn: picking reads the
  // fresh size, so a head cell facing the camera picks back.
  const S = game.puzzle.surface;
  const AX = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  let ok = 0;
  for (const a of game.puzzle.arrows.slice(0, 20)) {
    const c = a.cells[0];
    stage.orientNormal(AX[S.nd[c]]);
    stage.updateCamera();
    const p = stage.projectCell(c);
    if (stage.pickCell(p.x, p.y) === c) ok++;
  }
  assert.equal(ok, Math.min(20, game.puzzle.arrows.length), 'picking after turning back');
}

// 2. The game listens for every way iOS reports a turn, and measures again
//    after a turn because the first report can be stale.
{
  const listeners = {};
  const vvListeners = {};
  const timers = [];
  let observed = null;
  const win = {
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener: (t, f) => ((listeners[t] = listeners[t] || []).push(f)),
    setTimeout: (f, ms) => timers.push([f, ms]),
    requestAnimationFrame() {},
    visualViewport: { addEventListener: (t, f) => ((vvListeners[t] = vvListeners[t] || []).push(f)) },
    ResizeObserver: class {
      constructor(f) { this.f = f; }
      observe(el) { observed = { el, f: this.f }; }
    },
    navigator: {},
  };
  const { stage } = makeGame();
  let fits = 0;
  const realResize = stage.resize.bind(stage);
  stage.resize = () => { fits++; realResize(); };
  const doc = { getElementById: () => ({ textContent: '', classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, addEventListener() {}, querySelectorAll: () => [] }), querySelectorAll: () => [] };
  const sfx = { setMode() {}, unlock() {}, slide() {}, bump() {}, chime() {}, click() {} };
  const game = new Game(stage.canvas, { document: doc, window: win, stage, sfx, headless: true });
  game.bindResize();
  assert.ok(listeners.resize && listeners.orientationchange, 'resize and orientationchange');
  assert.ok(vvListeners.resize, 'visual viewport resize');
  assert.equal(observed && observed.el, stage.canvas, 'canvas observed');
  listeners.orientationchange[0]();
  assert.ok(timers.length >= 3 && Math.max(...timers.map((t) => t[1])) >= 600, 'measures again after a delay');
  for (const [f] of timers) f();
  listeners.resize[0]();
  vvListeners.resize[0]();
  observed.f();
  assert.ok(fits >= timers.length + 3, 'every report fits the view');
}

// 3. The page asks for the phone upright when it is sideways, and the new
//    files are served by the offline cache.
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(html, /id="turn"[^>]*>.*Turn your phone upright to play/);
  assert.match(css, /@media \(orientation: landscape\) and \(max-height: 500px\)[\s\S]*\.turn \{[\s\S]*display: flex/);
  const v = html.match(/main\.js\?v=(\d+)/)[1];
  assert.ok(sw.includes("'facet-v" + v + "'"), 'cache name matches page version');
}

console.log('resize ok');
