// Piano sound: real samples, three modes, and it can never slow down or break
// a move, however fast arrows are cleared.
import assert from 'node:assert/strict';
import { PIECES } from '../js/pieces.js';
import { Sfx, MODES, PIECE, SAMPLES, MAX_VOICES, chordStep, CHORD_STEPS } from '../js/audio.js';
import { makeGame } from './harness.mjs';
import { firstBlocker } from '../js/generator.js';

// A tiny fake Web Audio API that records what is played.
function fakeAudio() {
  const log = { started: [], ctx: null, suspended: 0 };
  class Param {
    constructor(v = 0) { this.value = v; }
    setValueAtTime() {} exponentialRampToValueAtTime() {} cancelScheduledValues() {} setTargetAtTime() {}
  }
  class Node { connect(n) { return n; } disconnect() {} }
  class AC {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = new Node(); log.ctx = this; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; log.suspended++; return Promise.resolve(); }
    createDynamicsCompressor() { const n = new Node(); n.threshold = new Param(); n.ratio = new Param(); return n; }
    createGain() { const n = new Node(); n.gain = new Param(1); return n; }
    createBufferSource() {
      const n = new Node();
      n.playbackRate = new Param(1);
      n.start = (t) => log.started.push({ midi: n.buffer.midi + 12 * Math.log2(n.playbackRate.value), t });
      n.stop = () => {};
      return n;
    }
    decodeAudioData(data, ok) { const b = { midi: data.midi }; ok(b); return Promise.resolve(b); }
  }
  const win = { AudioContext: AC, navigator: { audioSession: { type: 'auto' } } };
  const fetch = async (url) => {
    const midi = Number(url.match(/p(\d+)\.mp3$/)[1]);
    return { ok: true, arrayBuffer: async () => ({ midi }) };
  };
  return { win, fetch, log };
}

const near = (m) => Math.min(...SAMPLES.map((s) => Math.abs(s - m)));

// Every note we ask for is close to a recorded one.
for (const step of PIECE) for (const m of step) assert.ok(near(m) <= 1.5, 'piece note ' + m + ' near a sample');
for (const p of PIECES) for (const step of p.steps) for (const m of step) assert.ok(near(m) <= 3, p.name + ' note ' + m + ' near a sample');
for (let k = 0; k < CHORD_STEPS; k++) for (const m of chordStep(k)) assert.ok(near(m) <= 1.5, 'chord note ' + m + ' near a sample');

// Every sample file the code asks for is in the repo and in the offline cache.
import { existsSync, readFileSync } from 'node:fs';
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
for (const m of SAMPLES) {
  assert.ok(existsSync(new URL('../sounds/p' + m + '.mp3', import.meta.url)), 'sounds/p' + m + '.mp3 exists');
  assert.ok(sw.includes("'./sounds/p" + m + ".mp3'"), 'p' + m + ' is cached for offline');
}

{
  const { win, fetch, log } = fakeAudio();
  const sfx = new Sfx({ window: win, fetch });
  // Before any touch: nothing plays, nothing throws.
  sfx.slide();
  assert.equal(log.started.length, 0);
  sfx.restartTune();
  sfx.unlock();
  assert.equal(win.navigator.audioSession.type, 'ambient', 'follows the silent switch and mixes with videos');
  // Still loading: a cleared arrow plays nothing and does not wait.
  sfx.slide();
  assert.equal(log.started.length, 0);
  await sfx.load();
  assert.equal(sfx.buffers.size, SAMPLES.length);

  // Für Elise, one step per arrow.
  sfx.restartTune();
  for (let k = 0; k < 12; k++) sfx.slide();
  const got = log.started.map((s) => Math.round(s.midi));
  const want = PIECE.slice(0, 12).flat();
  assert.deepEqual(got, want, 'plays the opening of Für Elise in order');

  // Rapid fire: 300 arrows in the same instant. Fast, and voices are capped.
  log.started.length = 0;
  const t0 = performance.now();
  for (let k = 0; k < 300; k++) {
    sfx.slide();
    assert.ok(sfx.voices.length <= MAX_VOICES, 'voices capped');
  }
  const ms = performance.now() - t0;
  assert.ok(ms / 300 < 0.5, 'a note costs well under a millisecond (' + (ms / 300).toFixed(3) + ' ms)');
  assert.ok(log.started.every((s) => s.t <= 0.01), 'notes start right away, never queued for later');
  assert.ok(log.started.length >= 300, 'every arrow got its note');

  // Chords mode.
  sfx.setMode('chords');
  sfx.restartTune();
  log.started.length = 0;
  for (let k = 0; k < 7; k++) sfx.slide();
  assert.deepEqual(log.started.map((s) => Math.round(s.midi)), [...chordStep(0), ...[1, 2, 3, 4, 5].map((k) => chordStep(k)[0]), ...chordStep(6)]);

  // Off: silent, and the audio is suspended.
  sfx.setMode('off');
  log.started.length = 0;
  sfx.slide();
  sfx.bump();
  sfx.chime();
  sfx.click();
  assert.equal(log.started.length, 0, 'off is silent');
  assert.ok(log.suspended >= 1);
  sfx.setMode('piece');

  // A broken audio system never throws into the game.
  log.ctx.createBufferSource = () => {
    throw new Error('boom');
  };
  sfx.slide();
  sfx.bump();
  sfx.chime();
  sfx.click();
}

// No Web Audio at all: nothing throws.
{
  const sfx = new Sfx({ window: {} });
  sfx.unlock();
  sfx.slide();
  sfx.setMode('chords');
  sfx.setMode('off');
}

// The game: the Sound button cycles piano pieces, chords, off and remembers it.
{
  const { game, els, sfx } = makeGame({ difficulty: 'easy', level: 1 });
  assert.equal(game.soundMode, 'piece');
  assert.equal(els['btn-sound'].textContent, 'Sound: Piano pieces');
  const seen = [];
  for (let i = 0; i < 3; i++) {
    game.cycleSound();
    seen.push(game.soundMode);
  }
  assert.deepEqual(seen, ['chords', 'off', 'piece']);
  game.cycleSound();
  assert.equal(els['btn-sound'].textContent, 'Sound: Chords');
  assert.equal(JSON.parse(game.win.localStorage.getItem('facet.save.v2')).soundMode, 'chords');
  assert.ok(sfx.calls.includes('mode:chords'));
  // Reloading keeps the choice; an old save with sound turned off stays off.
  game.loadSave();
  assert.equal(game.soundMode, 'chords');
  game.win.localStorage.setItem('facet.save.v2', JSON.stringify({ easy: 3, sound: false }));
  game.soundMode = 'piece';
  game.loadSave();
  assert.equal(game.soundMode, 'off');
  for (const m of MODES) assert.ok(typeof m === 'string');
}

// Sound that throws on every call never stops a move or a level.
{
  const { game } = makeGame({ difficulty: 'easy', level: 2 });
  clearTimeout(game.nextTimer);
  const boom = () => {
    throw new Error('sound broke');
  };
  game.sfx = { setMode: boom, unlock: boom, slide: boom, bump: boom, chime: boom, click: boom };
  const before = game.levels.easy;
  let guard = 0;
  while (game.levels.easy === before && guard++ < 1000) {
    const free = game.puzzle.arrows.filter((a) => !a.gone && firstBlocker(a, game.occ).blocker === -1);
    assert.ok(free.length, 'a free arrow exists');
    // A blocked tap first, if there is one, to run the bump sound.
    const stuck = game.puzzle.arrows.find((a) => !a.gone && firstBlocker(a, game.occ).blocker !== -1);
    if (stuck) game.fire(stuck, 0);
    assert.ok(game.fire(free[0], 0), 'the free arrow flew even though sound failed');
  }
  clearTimeout(game.nextTimer);
  assert.equal(game.levels.easy, before + 1, 'level cleared with broken sound');
  game.cycleSound();
}

console.log('audio ok');
