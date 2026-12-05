// Every level can be cleared by the game's own rules, and none shows a layout
// that only looks stuck.
//
// For many levels of every difficulty (all shapes, arrows that wrap over
// edges included) this loads the level into the real Game and keeps tapping a
// random free arrow, where "free" is decided by the game itself
// (firstBlocker on the game's live board, the same check a tap uses). Every
// level must end in a win. It also checks, independently of the generator:
//   - each arrow's lane is the straight run to an edge it can fly off (no wall,
//     so no arrow can ever be a dead end),
//   - the flight off the edge never passes through the shape,
//   - no two arrows sit nose to nose across an edge, pointing at each other,
//   - no arrow points back into itself: its way out never runs over its own
//     body, and its nose never sits inside its own coil (walled in by its own
//     body on both sides),
//   - the game's own rule treats an arrow's body as in the way, so a
//     self-crossing arrow could never be counted free or picked as a hint.
import assert from 'node:assert/strict';
import { makeGame } from './harness.mjs';
import { firstBlocker, generateLevel, facingPairs } from '../js/generator.js';
import { laneOf } from '../js/surface.js';
import { motionPolyline } from '../js/render.js';
import { mulberry32 } from '../js/rng.js';

const LEVELS = Number(process.env.FACET_LEVELS || 120);
const { game } = makeGame({ difficulty: 'easy', level: 1 });
clearTimeout(game.nextTimer);
const rng = mulberry32(12345);
const stats = { levels: 0, arrows: 0, wrapped: 0, shapes: {}, taps: 0, coilChecks: 0 };

function insideShape(S, p) {
  const g = S.g;
  const [cx, cy, cz] = S.center;
  const inset = 0.08;
  for (const v of S.voxels) {
    const x = p[0] / S.s + cx;
    const y = p[1] / S.s + cy;
    const z = p[2] / S.s + cz;
    if (
      x > v.x * g + inset && x < (v.x + 1) * g - inset &&
      y > v.y * g + inset && y < (v.y + 1) * g - inset &&
      z > v.z * g + inset && z < (v.z + 1) * g - inset
    )
      return true;
  }
  return false;
}

function check(puzzle, label) {
  const S = puzzle.surface;
  const lane = (c, d) => laneOf(S, c, d);
  assert.equal(facingPairs(S, puzzle.arrows, lane).length, 0, label + ': arrows nose to nose across an edge');
  for (const a of puzzle.arrows) {
    const L = laneOf(S, a.cells[a.cells.length - 1], a.dir);
    assert.ok(L.exit, label + ': arrow ' + a.id + ' points into a wall');
    assert.deepEqual(a.lane, L.cells, label + ': arrow ' + a.id + ' lane differs from the board');
    const body = new Set(a.cells);
    assert.ok(!a.lane.some((c) => body.has(c)), label + ': arrow ' + a.id + ' would hit itself');
    // Walk sideways from the nose, both ways, on its own face.
    const head = a.cells[a.cells.length - 1];
    const side = (d) => {
      let c = head;
      for (let k = 0; k < 64 && S.kind[c * 4 + d] === 0; k++) {
        c = S.nbr[c * 4 + d];
        if (body.has(c)) return true;
      }
      return false;
    };
    if (a.cells.length >= 4) {
      stats.coilChecks++;
      assert.ok(!(side(a.dir ^ 2) && side(a.dir ^ 3)), label + ': arrow ' + a.id + ' points out from inside its own coil');
    }
    const m = motionPolyline(S, a);
    const start = a.cells.length + a.lane.length;
    for (let i = start; i < m.pts.length; i++)
      assert.ok(!insideShape(S, m.pts[i]), label + ': arrow ' + a.id + ' would fly through the shape');
    if (a.cross) stats.wrapped++;
  }
}

function play(difficulty, level, puzzle) {
  const label = difficulty + ' ' + level;
  check(puzzle, label);
  game.difficulty = difficulty;
  game.levels[difficulty] = level;
  game.next = { difficulty, level, puzzle };
  game.loadLevel();
  clearTimeout(game.nextTimer);
  assert.equal(game.puzzle, puzzle);
  const total = puzzle.arrows.length;
  for (let n = 0; n < total; n++) {
    const free = puzzle.arrows.filter((a) => !a.gone && firstBlocker(a, game.occ).blocker === -1);
    assert.ok(free.length > 0, label + ': stuck with ' + game.left + ' arrows left');
    const pick = free[(rng() * free.length) | 0];
    assert.ok(game.fire(pick, 0), label + ': a free arrow did not fly');
    stats.taps++;
  }
  clearTimeout(game.nextTimer);
  assert.equal(game.levels[difficulty], level + 1, label + ': clearing every arrow did not win');
  stats.levels++;
  stats.arrows += total;
  stats.shapes[puzzle.shape] = (stats.shapes[puzzle.shape] || 0) + 1;
}

// The rule itself: an arrow whose way out runs over its own body is blocked
// by itself, never free. Build one from a real board: take an arrow, and
// pretend one of its lane cells is part of it.
{
  const p = generateLevel('hard', 2);
  const a = p.arrows.find((x) => x.lane.length >= 2);
  const occ = new Int32Array(p.surface.N).fill(-1);
  const fake = { ...a, cells: [...a.cells, a.lane[1]] };
  for (const c of fake.cells) occ[c] = a.id;
  assert.equal(firstBlocker(fake, occ).blocker, a.id, 'an arrow is blocked by its own body');
}

for (const difficulty of ['easy', 'medium', 'hard']) {
  for (let level = 1; level <= LEVELS; level++) play(difficulty, level, generateLevel(difficulty, level));
}
// The densest boards the generator can make.
for (let level = 1; level <= 10; level++) play('hard', 1000 + level, generateLevel('hard', level, { g: 16 }));

for (const s of ['cube', 'slab', 'corner', 'L', 'stair', 'notch']) assert.ok(stats.shapes[s] > 0, 'covered shape ' + s);
assert.ok(stats.wrapped > 1000, 'plenty of arrows that wrap over an edge');
console.log(JSON.stringify(stats));
console.log('solvable ok');
