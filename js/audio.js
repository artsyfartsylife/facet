// Sound. Each cleared arrow plays real recordings of a grand piano
// (Salamander Grand Piano by Alexander Holm, CC BY 3.0), not synthesized
// tones. Modes, switched with the Sound button in settings:
//   'piece'  - every arrow plays the next notes of Beethoven's Für Elise, so
//              the music goes as fast as you tap,
//   'chords' - every arrow plays the next note of a rolling arpeggio over
//              four warm chords (D, A, B minor, G),
//   'off'    - silent.
//
// Sound must never get in the way of a move: nothing here waits, queues or
// throws. A note that can't play yet (samples still loading) is just skipped,
// and old notes are faded out so fast tapping never piles up voices.

export const MODES = ['piece', 'chords', 'off'];
export const MODE_NAMES = { piece: 'Piano: Für Elise', chords: 'Piano: chords', off: 'Sound off' };

// Recorded notes we ship, by MIDI number (sounds/pNN.mp3). Any other note is
// played from the nearest one.
export const SAMPLES = [39, 42, 45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78];

// Für Elise, opening section, as a stream of sixteenth notes: one step per
// cleared arrow. A step can hold a melody note and a left-hand note together.
// It loops at the repeat sign, just like the piece.
export const PIECE = [
  [76], [75],
  [76], [75], [76], [71], [74], [72],
  [69, 45], [52], [57], [60], [64], [69],
  [71, 40], [52], [56], [64], [68], [71],
  [72, 45], [52], [57], [64], [76], [75],
  [76], [75], [76], [71], [74], [72],
  [69, 45], [52], [57], [60], [64], [69],
  [71, 40], [52], [56], [64], [72], [71],
  [69, 45], [52], [57],
];

// Chords: D, A, B minor, G. Each chord gets six arrows: its bass note on the
// first, then up and back down through the chord.
const CHORDS = [
  { bass: 38, arp: [62, 66, 69, 74, 69, 66] },
  { bass: 45, arp: [61, 64, 69, 73, 69, 64] },
  { bass: 47, arp: [59, 62, 66, 71, 66, 62] },
  { bass: 43, arp: [59, 62, 67, 71, 67, 62] },
];
export const CHORD_STEPS = CHORDS.length * 6;
export function chordStep(k) {
  const i = ((k % CHORD_STEPS) + CHORD_STEPS) % CHORD_STEPS;
  const ch = CHORDS[Math.floor(i / 6)];
  const j = i % 6;
  return j === 0 ? [ch.arp[0], ch.bass, ch.bass + 12] : [ch.arp[j]];
}

export const MAX_VOICES = 18;

export class Sfx {
  constructor(opts = {}) {
    this.mode = 'piece';
    this.ctx = null;
    this.out = null;
    this.buffers = new Map();
    this.loading = null;
    this.step = 0;
    this.voices = [];
    this.win = opts.window || (typeof window !== 'undefined' ? window : null);
    this.fetchFn = opts.fetch || (typeof fetch !== 'undefined' ? (u) => fetch(u) : null);
    this.base = opts.base || 'sounds/';
  }

  get muted() {
    return this.mode === 'off';
  }

  // Older saves stored sound as on/off.
  setMuted(m) {
    this.setMode(m ? 'off' : this.mode === 'off' ? 'piece' : this.mode);
  }

  setMode(mode) {
    if (!MODES.includes(mode)) mode = 'piece';
    this.mode = mode;
    try {
      if (mode === 'off') {
        this.silence();
        if (this.ctx && this.ctx.state === 'running') {
          const p = this.ctx.suspend();
          if (p && p.catch) p.catch(() => {});
        }
      } else this.unlock();
    } catch (e) {
      /* ignore */
    }
  }

  // The next arrow starts the tune from the top.
  restartTune() {
    this.step = 0;
  }

  audio() {
    if (this.ctx) return this.ctx;
    const w = this.win;
    const AC = w && (w.AudioContext || w.webkitAudioContext);
    if (!AC) return null;
    // 'ambient' follows the silent switch and plays along with a video
    // instead of stopping it.
    try {
      if (w.navigator && w.navigator.audioSession) w.navigator.audioSession.type = 'ambient';
    } catch (e) {
      /* ignore */
    }
    const ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    const out = ctx.createGain();
    out.gain.value = 0.85;
    out.connect(comp);
    comp.connect(ctx.destination);
    this.ctx = ctx;
    this.out = out;
    return ctx;
  }

  load() {
    if (this.loading) return this.loading;
    const ctx = this.ctx;
    if (!ctx || !this.fetchFn) return Promise.resolve();
    const decode = (data) =>
      new Promise((resolve, reject) => {
        const p = ctx.decodeAudioData(data, resolve, reject);
        if (p && p.then) p.then(resolve, reject);
      });
    this.loading = Promise.allSettled(
      SAMPLES.map(async (m) => {
        const res = await this.fetchFn(this.base + 'p' + m + '.mp3');
        if (!res.ok) throw new Error('missing sound');
        this.buffers.set(m, await decode(await res.arrayBuffer()));
      })
    );
    return this.loading;
  }

  // Call from any touch so iOS lets sound play. Also starts loading the notes.
  unlock() {
    if (this.mode === 'off') return;
    try {
      const ctx = this.audio();
      if (!ctx) return;
      if (ctx.state !== 'running') {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
      this.load();
    } catch (e) {
      /* no sound on this device */
    }
  }

  ready() {
    return this.mode !== 'off' && !!this.ctx && this.buffers.size > 0;
  }

  // One piano note. len: seconds at full volume; then it fades away.
  note(midi, at, vol, len) {
    let best = -1;
    let gap = 99;
    for (const m of this.buffers.keys()) {
      const d = Math.abs(m - midi);
      if (d < gap) {
        gap = d;
        best = m;
      }
    }
    if (best < 0) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers.get(best);
    src.playbackRate.value = Math.pow(2, (midi - best) / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, at);
    g.gain.setValueAtTime(vol, at + len);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len + 0.8);
    src.connect(g);
    g.connect(this.out);
    src.start(at);
    src.stop(at + len + 0.85);
    this.voices.push({ src, g, end: at + len + 0.85 });
    // Too many notes ringing: fade the oldest out quickly.
    const now = ctx.currentTime;
    this.voices = this.voices.filter((x) => x.end > now);
    while (this.voices.length > MAX_VOICES) this.fade(this.voices.shift(), now);
  }

  fade(v, now) {
    try {
      v.g.gain.cancelScheduledValues(now);
      v.g.gain.setTargetAtTime(0.0001, now, 0.03);
      v.src.stop(now + 0.15);
    } catch (e) {
      /* already stopped */
    }
  }

  silence() {
    const now = this.ctx ? this.ctx.currentTime : 0;
    for (const v of this.voices) this.fade(v, now);
    this.voices = [];
  }

  // Run a sound safely: never throws, never waits.
  safe(fn) {
    if (!this.ready()) return false;
    try {
      const ctx = this.ctx;
      if (ctx.state !== 'running') {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
      fn(ctx.currentTime + 0.005);
      return true;
    } catch (e) {
      return false;
    }
  }

  // An arrow flew off: the next step of the tune.
  slide() {
    if (this.mode === 'off') return;
    const k = this.step++;
    this.safe((t) => {
      if (this.mode === 'piece') {
        const notes = PIECE[k % PIECE.length];
        this.note(notes[0], t, 0.5, 0.9);
        for (let i = 1; i < notes.length; i++) this.note(notes[i], t, 0.32, 1.2);
      } else {
        const notes = chordStep(k);
        this.note(notes[0], t, 0.42, 0.9);
        for (let i = 1; i < notes.length; i++) this.note(notes[i], t, i === 1 ? 0.36 : 0.2, 1.4);
      }
    });
  }

  // An arrow hit another: a soft, short low note.
  bump() {
    this.safe((t) => this.note(40, t, 0.22, 0.08));
  }

  // Level cleared: a D major chord rolled from the bottom up. The tune starts
  // again on the next level.
  chime() {
    this.safe((t) => {
      [38, 50, 57, 62, 66, 69, 74].forEach((m, i) => this.note(m, t + i * 0.05, i < 2 ? 0.34 : 0.3, 1.6));
    });
    this.step = 0;
  }

  // Small taps (hint, guide line): one quiet high note.
  click() {
    this.safe((t) => this.note(81, t, 0.12, 0.05));
  }
}
