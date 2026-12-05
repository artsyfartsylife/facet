// Fifteen piano pieces, a new one each level, and the level picker with
// skip back and forward.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PIECES, pieceFor, midi } from '../js/pieces.js';
import { Sfx } from '../js/audio.js';
import { makeGame } from './harness.mjs';
import { generateLevel } from '../js/generator.js';

// 1. Fifteen pieces, each with a name, a composer and real notes.
assert.equal(PIECES.length, 15);
assert.equal(new Set(PIECES.map((p) => p.name)).size, 15, 'all different');
for (const p of PIECES) {
  assert.ok(p.name && p.by, 'named');
  assert.ok(p.steps.length >= 20, p.name + ' is long enough to hear');
  for (const st of p.steps) {
    assert.ok(st.length >= 1 && st.length <= 4, p.name + ' step size');
    for (const m of st) assert.ok(Number.isInteger(m) && m >= 36 && m <= 84, p.name + ' note in range ' + m);
  }
}
assert.equal(midi('A4'), 69);
assert.equal(midi('C#5'), 73);
assert.equal(midi('Eb3'), 51);

// 2. Each level plays the next piece; after fifteen it starts over.
assert.deepEqual([1, 2, 15, 16, 17, 30, 31].map(pieceFor), [0, 1, 14, 0, 1, 14, 0]);

// 3. The player follows the chosen piece, from its first note.
{
  const played = [];
  const sfx = new Sfx({ window: {} });
  sfx.ready = () => true;
  sfx.safe = (fn) => fn(0);
  sfx.note = (m) => played.push(m);
  for (let i = 0; i < PIECES.length; i++) {
    sfx.setPiece(i);
    sfx.restartTune();
    played.length = 0;
    sfx.slide();
    assert.deepEqual(played, PIECES[i].steps[0], PIECES[i].name + ' starts on its first step');
  }
  // Mid-piece, picking a new piece starts it from the top.
  sfx.setPiece(3);
  sfx.restartTune();
  sfx.slide();
  sfx.slide();
  sfx.setPiece(4);
  played.length = 0;
  sfx.slide();
  assert.deepEqual(played, PIECES[4].steps[0]);
  // A piece loops when the level has more arrows than notes.
  sfx.setPiece(13);
  sfx.restartTune();
  for (let i = 0; i < PIECES[13].steps.length; i++) sfx.slide();
  played.length = 0;
  sfx.slide();
  assert.deepEqual(played, PIECES[13].steps[0], 'loops back to the start');
}

// 4. Loading a level picks its piece; winning moves to the next piece.
{
  const { game, sfx } = makeGame({ difficulty: 'easy', level: 4 });
  assert.equal(sfx.calls.filter((c) => c.startsWith('piece:')).pop(), 'piece:3');
  game.win_();
  assert.equal(sfx.calls.filter((c) => c.startsWith('piece:')).pop(), 'piece:4');
}

// 5. Level picker and skip buttons.
{
  const { game, sfx } = makeGame({ difficulty: 'medium', level: 6 });
  const lvl = () => game.levels.medium;
  const save = () => JSON.parse(game.win.localStorage.getItem('facet.save.v2'));
  const first = game.puzzle;
  assert.equal(game.skipLevel(1), true);
  assert.equal(lvl(), 7);
  assert.notEqual(game.puzzle, first, 'a new level is loaded');
  assert.equal(game.left, game.puzzle.arrows.length);
  game.skipLevel(-1);
  game.skipLevel(-1);
  assert.equal(lvl(), 5, 'skip back');
  assert.equal(save().medium, 5, 'remembered');
  assert.equal(game.goToLevel(42), true);
  assert.equal(lvl(), 42);
  assert.equal(sfx.calls.filter((c) => c.startsWith('piece:')).pop(), 'piece:' + pieceFor(42));
  assert.equal(game.goToLevel('12'), true, 'the dropdown gives text');
  assert.equal(lvl(), 12);
  // Never below level 1, and choosing the level already open changes nothing.
  game.goToLevel(1);
  const p1 = game.puzzle;
  assert.equal(game.skipLevel(-1), false);
  assert.equal(game.goToLevel(1), false);
  assert.equal(game.goToLevel(0), false);
  assert.equal(game.goToLevel('x'), false);
  assert.equal(game.puzzle, p1);
  assert.equal(lvl(), 1);
  // Other difficulties keep their own level.
  game.levels.easy = 9;
  game.levels.hard = 3;
  game.goToLevel(20);
  assert.equal(game.levels.easy, 9);
  assert.equal(game.levels.hard, 3);
  // Restart stays on the chosen level; winning moves on from it.
  game.restart();
  assert.equal(lvl(), 20);
  game.win_();
  assert.equal(lvl(), 21);
  // The page has the picker in the settings tray, and the offline cache has
  // the new file.
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const id of ['level-pick', 'btn-prev', 'btn-next', 'now-playing']) assert.ok(html.includes('id="' + id + '"'), id);
  assert.ok(html.indexOf('id="level-pick"') > html.indexOf('id="tray"'), 'in the settings tray');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./js/pieces.js'"));
}

// 6. The dropdown lists levels and shows the current one; it grows as you go.
{
  const { game } = makeGame({ difficulty: 'easy', level: 3 });
  const opts = [];
  const pick = { innerHTML: '', value: '', addEventListener() {} };
  game.hud.levelPick = pick;
  game.pickKey = null;
  game.hud.prev = { disabled: false };
  game.hud.playing = { textContent: '' };
  game.updateHud();
  assert.equal(pick.value, '3');
  assert.equal((pick.innerHTML.match(/<option/g) || []).length, 200);
  assert.ok(game.hud.playing.textContent.includes(PIECES[2].name));
  game.goToLevel(1);
  assert.equal(game.hud.prev.disabled, true, 'no going below level 1');
  game.goToLevel(190);
  assert.equal(pick.value, '190');
  assert.ok((pick.innerHTML.match(/<option/g) || []).length >= 240, 'room to skip ahead');
  game.soundMode = 'off';
  game.updateHud();
  assert.equal(game.hud.playing.textContent, '', 'no piece shown when sound is off');
  void opts;
}

// 7. Far-off levels still build quickly and every arrow is there.
for (const diff of ['easy', 'medium', 'hard']) {
  for (const n of [99, 200, 250]) {
    const t = performance.now();
    const p = generateLevel(diff, n);
    const ms = performance.now() - t;
    assert.ok(p.arrows.length > 0, diff + ' ' + n);
    assert.ok(ms < 400, diff + ' level ' + n + ' took ' + ms.toFixed(0) + 'ms');
  }
}

console.log('levels ok');
