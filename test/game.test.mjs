// Game behaviour with the real scene graph, picking and rules (stub WebGL).
import assert from 'node:assert/strict';
import { makeGame, tap } from './harness.mjs';
import { firstBlocker, generateLevel } from '../js/generator.js';
import { AXES } from '../js/surface.js';

const results = {};

// 1. Picking: every arrow's head cell, turned to face the camera, picks back.
{
  const { game, stage } = makeGame({ difficulty: 'hard', level: 4 });
  let ok = 0;
  let n = 0;
  for (const a of game.puzzle.arrows) {
    for (const c of [a.cells[0], a.cells[a.cells.length - 1]]) {
      n++;
      const S = game.puzzle.surface;
      const AX = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
      stage.orientNormal(AX[S.nd[c]]);
      stage.updateCamera();
      const p = stage.projectCell(c);
      if (stage.pickCell(p.x, p.y) === c) ok++;
    }
  }
  results.pick = ok + '/' + n;
  assert.equal(ok, n, 'every cell centre picks its own cell');
}

// 2. Tap latency: a free tap starts moving on the very next frame, and the
// handler itself is fast.
{
  const { game } = makeGame({ difficulty: 'medium', level: 3 });
  const times = [];
  const frames = [];
  for (let i = 0; i < 20; i++) {
    const aim = game.aimAt('free');
    assert.ok(aim, 'found a free arrow to tap');
    const t0 = performance.now();
    tap(game, aim.x, aim.y, 1000 * i);
    times.push(performance.now() - t0);
    const fly = game.anims.find((a) => a.type === 'fly' && a.arrow.id === aim.id);
    assert.ok(fly, 'fly animation exists the moment the finger lifts');
    assert.ok(game.puzzle.arrows[aim.id].gone, 'arrow stops blocking at once');
    game.frame(1 / 60, 1000 * i + 16.7);
    assert.ok(fly.drawn, 'moved on the first frame');
    frames.push(game.latencies[game.latencies.length - 1]);
    for (let k = 0; k < 30; k++) game.frame(1 / 60);
  }
  times.sort((a, b) => a - b);
  results.tapHandlerMs = { median: +times[10].toFixed(2), max: +times[19].toFixed(2) };
  results.firstMovedFrameMs = Math.max(...frames);
  assert.ok(Math.max(...frames) < 50, 'first moved frame under 50ms after the event');
}

// 3. Rapid fire: 6 quick taps put 6 arrows in flight together.
{
  const { game } = makeGame({ difficulty: 'easy', level: 2 });
  let fired = 0;
  for (let i = 0; i < 6; i++) {
    const aim = game.aimAt('free');
    tap(game, aim.x, aim.y, i * 40);
    game.frame(0.04, i * 40 + 20);
    fired++;
  }
  results.inFlight = game.snapshot().inFlight;
  assert.ok(results.inFlight >= 5, '5+ arrows in flight');
}

// 4. Two thumbs at once both fire.
{
  const { game } = makeGame({ difficulty: 'easy', level: 3 });
  const a = game.aimAt('free');
  game.onDown({ pointerId: 901, clientX: a.x, clientY: a.y, timeStamp: 0 });
  const aimArrow = game.puzzle.arrows[a.id];
  // second thumb on another free arrow, same orientation
  let b = null;
  for (const x of game.puzzle.arrows) {
    if (x.gone || x.id === a.id || firstBlocker(x, game.occ).blocker !== -1) continue;
    const c = x.cells[x.cells.length - 1];
    const p = game.stage.projectCell(c);
    if (game.stage.pickCell(p.x, p.y) === c) { b = p; break; }
  }
  assert.ok(b, 'second free arrow visible');
  game.onDown({ pointerId: 902, clientX: b.x, clientY: b.y, timeStamp: 5 });
  game.onUp({ pointerId: 901, clientX: a.x, clientY: a.y, timeStamp: 30 });
  game.onUp({ pointerId: 902, clientX: b.x, clientY: b.y, timeStamp: 35 });
  results.twoThumbs = game.snapshot().inFlight;
  assert.equal(results.twoThumbs, 2);
  void aimArrow;
}

// 5. Blocked tap: bumps, turns red, does not lock input, costs a life.
{
  const { game } = makeGame({ difficulty: 'medium', level: 2 });
  const aim = game.aimAt('blocked');
  tap(game, aim.x, aim.y, 0);
  const s1 = game.snapshot();
  assert.equal(s1.jabs, 1);
  assert.equal(s1.lives, 4);
  const jab = game.anims[0];
  assert.ok(jab.dur >= 0.13 && jab.dur <= 0.45, 'jab is quick: ' + jab.dur);
  const free = game.aimAt('free', [jab.blocker]);
  tap(game, free.x, free.y, 10);
  assert.equal(game.snapshot().inFlight, 1, 'free tap still fires during the jab');
  let flashed = false;
  for (let k = 0; k < 30; k++) {
    game.frame(1 / 60);
    if (game.flashes.has(jab.blocker)) flashed = true;
  }
  assert.ok(flashed, 'blocking arrow flashes red');
  assert.ok(game.puzzle.arrows[aim.id].tried, 'tapped arrow stays marked red');
  results.jabSeconds = +jab.dur.toFixed(3);
}

// 5b. Lightbulb: turns the shape so a free arrow faces you, then pulses it
// until it is tapped away.
{
  const { game, stage } = makeGame({ difficulty: 'medium', level: 3 });
  clearTimeout(game.nextTimer);
  const { createSpin } = await import('../js/rotate.js');
  game.spin = createSpin(2.4, 1.1); // looking at some odd corner
  stage.applySpin(game.spin);
  game.hint();
  const id = game.hintId;
  assert.ok(id >= 0, 'hint picks an arrow');
  const a = game.puzzle.arrows[id];
  assert.equal(firstBlocker(a, game.occ).blocker, -1, 'hinted arrow is free');
  assert.ok(game.turn, 'hint starts a smooth turn');
  const cols = new Set();
  const head = a.cells[a.cells.length - 1];
  const before = stage.facing(head);
  for (let k = 0; k < 60; k++) {
    game.frame(1 / 60);
    const arr = stage.arrowMesh.geometry.attributes.color.array;
    cols.add(arr[a.vStart * 3].toFixed(2));
  }
  assert.equal(game.turn, null, 'turn finishes within a second');
  const after = stage.facing(head);
  const { rotateVec } = await import('../js/rotate.js');
  const look = rotateVec(game.spin.q, ...game.viewDir(a)).z;
  assert.ok(look > 0.999, 'shape turned to look straight at the hinted nose: ' + look);
  assert.ok(after > 0.7, "hinted arrow's face points at the camera (" + before.toFixed(2) + ' -> ' + after.toFixed(2) + ')');
  assert.ok(cols.size > 3, 'hinted arrow pulses');
  for (let k = 0; k < 300; k++) game.frame(1 / 60);
  assert.equal(game.hintId, id, 'still pulsing after five more seconds');
  // Dragging takes over from a turn at once.
  game.hint();
  game.dragBy(30, 0);
  assert.equal(game.turn, null, 'drag cancels the hint turn');
  // Tapping it away ends the pulse.
  game.fire(a, 0);
  assert.equal(game.hintId, -1, 'pulse ends when the arrow leaves');
  // Even an arrow on the far side gets turned all the way round to face you.
  const back = game.puzzle.arrows.find((x) => !x.gone && rotateVec(game.spin.q, ...game.viewDir(x)).z < -0.6);
  assert.ok(back, 'found an arrow on the far side');
  game.turnTo(back);
  for (let k = 0; k < 60; k++) game.frame(1 / 60);
  assert.ok(rotateVec(game.spin.q, ...game.viewDir(back)).z > 0.999, 'far-side arrow turned to face you');
  results.hintTurn = before.toFixed(2) + ' -> ' + after.toFixed(2);
}

// 5c. After 12 seconds with nothing cleared, the top says how many arrows can
// move; clearing one hides it again.
{
  const { game } = makeGame({ difficulty: 'hard', level: 4 });
  clearTimeout(game.nextTimer);
  const note = game.hud.free;
  for (let k = 0; k < 60 * 11; k++) game.frame(1 / 60);
  assert.ok(!note.classList.has('show'), 'no note before 12 seconds');
  const b = game.aimAt('blocked');
  tap(game, b.x, b.y, 0);
  for (let k = 0; k < 60 * 2; k++) game.frame(1 / 60);
  assert.ok(note.classList.has('show'), 'note shows after 12 seconds, blocked taps do not reset it');
  const free = game.puzzle.arrows.filter((x) => !x.gone && firstBlocker(x, game.occ).blocker === -1).length;
  assert.equal(note.textContent, free + (free === 1 ? ' arrow can move' : ' arrows can move'));
  const f = game.aimAt('free');
  tap(game, f.x, f.y, 100);
  assert.ok(!note.classList.has('show'), 'clearing an arrow hides the note');
  results.freeNote = note.textContent;
}

// 6. Drag and pinch never tap.
{
  const { game } = makeGame({ difficulty: 'easy', level: 1 });
  const aim = game.aimAt('free');
  const left0 = game.left;
  game.onDown({ pointerId: 50, clientX: aim.x, clientY: aim.y });
  game.onMove({ pointerId: 50, clientX: aim.x + 30, clientY: aim.y });
  game.onUp({ pointerId: 50, clientX: aim.x + 30, clientY: aim.y });
  assert.equal(game.left, left0, 'drag does not fire');
  const yaw0 = game.spin.yaw;
  game.onDown({ pointerId: 60, clientX: 100, clientY: 400 });
  game.onDown({ pointerId: 61, clientX: 300, clientY: 400 });
  game.onMove({ pointerId: 60, clientX: 80, clientY: 400 });
  game.onMove({ pointerId: 61, clientX: 320, clientY: 400 });
  game.onUp({ pointerId: 60, clientX: 80, clientY: 400 });
  game.onUp({ pointerId: 61, clientX: 320, clientY: 400 });
  assert.equal(game.left, left0, 'pinch does not fire');
  assert.equal(game.spin.yaw, yaw0, 'pinch does not rotate');
}

// 7. Easy never fails; Hard dies after 3 and one tap retries.
{
  const { game } = makeGame({ difficulty: 'easy', level: 1 });
  for (let i = 0; i < 6; i++) {
    const b = game.aimAt('blocked');
    tap(game, b.x, b.y);
  }
  assert.equal(game.phase, 'play');
  const h = makeGame({ difficulty: 'hard', level: 1 }).game;
  for (let i = 0; i < 3; i++) {
    const b = h.aimAt('blocked');
    tap(h, b.x, b.y);
  }
  assert.equal(h.phase, 'dead');
  tap(h, 200, 400);
  assert.equal(h.phase, 'play');
  assert.equal(h.lives, 3);
}

// 8. Clearing a level moves on instantly (same tap), with no end screen.
{
  const { game } = makeGame({ difficulty: 'easy', level: 1 });
  const lvl = game.levels.easy;
  let taps = 0;
  while (game.levels.easy === lvl && taps < 2000) {
    const aim = game.aimAt('free');
    tap(game, aim.x, aim.y);
    taps++;
  }
  assert.equal(game.levels.easy, lvl + 1);
  assert.equal(game.left, game.puzzle.arrows.length);
  results.level1Taps = taps;
}

// 9. Frame cost with 250+ arrows and 8 in flight (geometry work per frame).
{
  const { game, stage } = makeGame({ difficulty: 'hard', level: 9 });
  const big = generateLevel('hard', 9, { g: 16 });
  game.next = { difficulty: 'hard', level: 9, puzzle: big };
  const tl = performance.now();
  game.loadLevel();
  clearTimeout(game.nextTimer);
  results.loadMsBig = +(performance.now() - tl).toFixed(1);
  assert.ok(big.arrows.length >= 250, 'stress level has 250+ arrows: ' + big.arrows.length);
  void stage;
  for (let i = 0; i < 8; i++) {
    const aim = game.aimAt('free');
    tap(game, aim.x, aim.y);
  }
  const t0 = performance.now();
  for (let k = 0; k < 10; k++) game.frame(0.01);
  results.frameMs8Flying = +((performance.now() - t0) / 10).toFixed(2);
  results.hardArrows = game.puzzle.arrows.length;
}

// 10. Long-press shows a guide line that stays; it never fires or costs a life.
{
  const { game } = makeGame({ difficulty: 'medium', level: 2 });
  const b = game.aimAt('blocked');
  const arrow = game.puzzle.arrows[b.id];
  const lives = game.lives;
  const left = game.left;
  game.onDown({ pointerId: 700, clientX: b.x, clientY: b.y, timeStamp: 0 });
  game.frame(1 / 60, 16);
  assert.equal(game.guides.size, 0, 'no guide before the hold time');
  game.pointers.get(700).t0 -= 500;
  game.frame(1 / 60, 520);
  assert.ok(game.guides.has(arrow.id), 'guide shown after holding');
  game.onUp({ pointerId: 700, clientX: b.x, clientY: b.y, timeStamp: 520 });
  assert.equal(game.left, left, 'long-press does not fire');
  assert.equal(game.lives, lives, 'long-press costs no life');
  assert.equal(game.anims.length, 0, 'no jab on long-press');
  const blocker = [...game.guideBlockers][0];
  assert.ok(blocker != null, 'the arrow it would hit is marked');
  assert.ok(game.stage.guideMesh && game.stage.guideMesh.geometry.attributes.position.count > 0, 'guide line drawn');
  // Normal taps elsewhere still fire at once and the guide stays.
  const f = game.aimAt('free', [blocker]);
  tap(game, f.x, f.y, 600);
  assert.equal(game.left, left - 1, 'tap still fires instantly');
  assert.ok(game.guides.has(arrow.id), 'guide stays as a reference');
  // Clearing the way updates the line: keep firing free arrows until the
  // guided arrow is free, and the line turns into a clear exit.
  let guard = 0;
  while (game.guideBlockers.size && guard++ < 500) {
    const g = game.aimAt('free');
    if (!g || g.id === arrow.id) break;
    tap(game, g.x, g.y);
  }
  results.guideUpdatesAfter = guard + ' taps';
  // Hold the same arrow again to remove its line.
  game.stage.orientNormal([0, 0, 1]);
  const S = game.puzzle.surface;
  const head = arrow.cells[arrow.cells.length - 1];
  game.stage.orientNormal(AXES[S.nd[head]]);
  game.stage.updateCamera();
  const p = game.stage.projectCell(head);
  game.onDown({ pointerId: 701, clientX: p.x, clientY: p.y, timeStamp: 900 });
  game.pointers.get(701).t0 -= 500;
  game.frame(1 / 60, 1400);
  game.onUp({ pointerId: 701, clientX: p.x, clientY: p.y, timeStamp: 1400 });
  assert.equal(game.guides.size, 0, 'holding again removes the line');
  assert.equal(game.stage.guideMesh, null);
  // A drag that starts on an arrow is never a long-press.
  game.onDown({ pointerId: 702, clientX: p.x, clientY: p.y });
  game.onMove({ pointerId: 702, clientX: p.x + 40, clientY: p.y });
  game.pointers.get(702).t0 -= 500;
  game.frame(1 / 60);
  game.onUp({ pointerId: 702, clientX: p.x + 40, clientY: p.y });
  assert.equal(game.guides.size, 0, 'drag does not add a guide');
}

console.log(JSON.stringify(results, null, 1));
console.log('game ok');
