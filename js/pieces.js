// Fifteen well-known piano pieces, all public domain, written as steps: each
// cleared arrow plays the next step, so the music goes as fast as you tap.
// A step is one or more notes joined by '+'; the first is the melody, the
// rest are bass or chord notes played softer underneath. Every piece is
// placed so its notes sit close to the recorded piano samples.

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function midi(name) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error('bad note ' + name);
  return 12 * (Number(m[3]) + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

function steps(text) {
  return text
    .trim()
    .split(/\s+/)
    .filter((s) => s !== '|')
    .map((s) => s.split('+').map(midi));
}

// Repeat a pattern over a list of chords (for arpeggio pieces).
function pattern(bars, shape) {
  const out = [];
  for (const bar of bars) {
    const n = bar.split(' ');
    for (const i of shape) out.push(n[i]);
  }
  return out.join(' ');
}

// Pachelbel: ground bass under the opening melody (eighth-note pairs split
// into two steps).
const CANON_BASS = ['D2', 'A2', 'B2', 'F#2', 'G2', 'D2', 'G2', 'A2'];
const CANON_TOP = [
  'F#5', 'E5', 'D5', 'C#5', 'B4', 'A4', 'B4', 'C#5',
  'D5', 'C#5', 'B4', 'A4', 'G4', 'F#4', 'G4', 'E4',
  'D4 F#4', 'A4 G4', 'F#4 D4', 'F#4 E4', 'D4 B3', 'D4 A4', 'G4 B4', 'A4 G4',
  'F#4', 'E4', 'D4', 'C#4', 'B3', 'A3', 'B3', 'C#4',
];
function canon() {
  const out = [];
  CANON_TOP.forEach((t, i) => {
    const notes = t.split(' ');
    const bass = CANON_BASS[i % 8];
    out.push(notes[0] + '+' + bass + '+' + bass.replace(/\d/, (d) => String(Number(d) + 1)));
    for (const n of notes.slice(1)) out.push(n);
  });
  return out.join(' ');
}

// Bach, Prelude in C: each bar is two held bass notes and a three-note
// figure played twice.
const PRELUDE = [
  'C4 E4 G4 C5 E5', 'C4 D4 A4 D5 F5', 'B3 D4 G4 D5 F5', 'C4 E4 G4 C5 E5',
  'C4 E4 A4 E5 A5', 'C4 D4 F#4 A4 D5', 'B3 D4 G4 D5 G5', 'B3 C4 E4 G4 C5',
  'A3 C4 E4 G4 C5', 'D3 A3 D4 F#4 C5', 'G3 B3 D4 G4 B4',
];

// Beethoven, Moonlight Sonata: triplets over a low bass, one note per arrow.
function moonlight() {
  const bars = [
    ['C#3+C#2', 'G#3 C#4 E4', 4],
    ['B2', 'G#3 C#4 E4', 4],
    ['A2', 'A3 C#4 E4', 2],
    ['F#2', 'A3 D4 F#4', 2],
    ['G#2', 'G#3 C4 F#4', 1],
    [null, 'G#3 C#4 E4', 1],
    [null, 'G#3 C4 D#4', 1],
    [null, 'F#3 C4 D#4', 1],
  ];
  const out = [];
  for (const [bass, trip, times] of bars) {
    const t = trip.split(' ');
    for (let k = 0; k < times; k++) {
      t.forEach((n, i) => out.push(i === 0 && k === 0 && bass ? n + '+' + bass : n));
    }
  }
  return out.join(' ');
}

export const PIECES = [
  {
    name: 'Für Elise',
    by: 'Beethoven',
    steps: steps(`
      E5 D#5
      E5 D#5 E5 B4 D5 C5  A4+A2 E3 A3 C4 E4 A4  B4+E2 E3 G#3 E4 G#4 B4
      C5+A2 E3 A3 E4 E5 D#5  E5 D#5 E5 B4 D5 C5  A4+A2 E3 A3 C4 E4 A4
      B4+E2 E3 G#3 E4 C5 B4  A4+A2 E3 A3`),
  },
  { name: 'Canon in D', by: 'Pachelbel', steps: steps(canon()) },
  {
    name: 'Gymnopédie No. 1',
    by: 'Satie',
    steps: steps(`
      G2 F#4+B3+D4  D2 F#4+A3+C#4  G2 F#4+B3+D4  D2 F#4+A3+C#4
      G2 F#5+B3+D4 A5  G5+D2 F#5+A3+C#4 C#5  B4+G2 C#5+B3+D4 D5
      A4+D2 F#4+A3+C#4  F#4+G2 B3+D4  D2 A3+C#4`),
  },
  {
    name: 'Prelude in C',
    by: 'Bach',
    steps: steps(pattern(PRELUDE, [0, 1, 2, 3, 4, 2, 3, 4])),
  },
  {
    name: 'Minuet in G',
    by: 'Petzold',
    steps: steps(`
      D5+G2 G4 A4 B4 C5  D5+B2 G4 G4  E5+C3 C5 D5 E5 F#5  G5+B2 G4 G4
      C5+A2 D5 C5 B4 A4  B4+G2 C5 B4 A4 G4  F#4+D3 G4 A4 B4 G4  A4+D2
      D5+G2 G4 A4 B4 C5  D5+B2 G4 G4  E5+C3 C5 D5 E5 F#5  G5+B2 G4 G4
      C5+A2 D5 C5 B4 A4  B4+G2 C5 B4 A4 G4  A4+D3 B4 A4 G4 F#4  G4+G2`),
  },
  { name: 'Moonlight Sonata', by: 'Beethoven', steps: steps(moonlight()) },
  {
    name: 'Greensleeves',
    by: 'Traditional',
    steps: steps(`
      A4  C5+A2 D5  E5+C3 F5 E5  D5+G2 B4  G4+E2 A4 B4  C5+A2 A4  A4+F2 G#4 A4
      B4+E2 G#4  E4  C5+A2 D5  E5+C3 F5 E5  D5+G2 B4  G4+E2 A4 B4  C5+A2 B4 A4
      G#4+E2 F#4 G#4  A4+A2 A4
      G5+C3 G5 F#5 E5  D5+G2 B4  G4+E2 A4 B4  C5+A2 A4  A4+F2 G#4 A4  B4+E2 G#4
      E4  G5+C3 G5 F#5 E5  D5+G2 B4  G4+E2 A4 B4  C5+A2 B4 A4  G#4+E2 F#4 G#4  A4+A2`),
  },
  {
    name: "Brahms' Lullaby",
    by: 'Brahms',
    steps: steps(`
      E4+C3 E4 G4  E4+C3 E4 G4  E4+C3 G4 C5 B4+G2 A4 A4 G4
      D4+G2 E4 F4 D4 D4+G2 E4 F4  D4+G2 F4 B4 A4 G4 B4 C5+C3
      C4+C3 C4 C5 A4+F2 F4 G4 E4+C3 C4 F4+F2 G4 A4 G4+C3
      C4+C3 C4 C5 A4+F2 F4 G4 E4+C3 C4 F4+G2 E4 D4 C4+C3`),
  },
  {
    name: "Jesu, Joy of Man's Desiring",
    by: 'Bach',
    steps: steps(`
      G4+G2 A4 B4  D5+G2 C5 C5  E5+C3 D5 D5  G5+B2 F#5 G5  D5+G2 B4 G4
      A4+D3 B4 C5  D5+B2 E5 D5  C5+A2 B4 A4  B4+G2 G4 F#4  G4+E2 A4 B4
      E4+C3 F#4 G4  A4+D3 D4 F#4  A4+D2 C5 B4 A4  B4+G2 G4`),
  },
  {
    name: 'Ode to Joy',
    by: 'Beethoven',
    steps: steps(`
      E5+C3 E5 F5 G5+C3 G5 F5 E5+G2 D5 C5+C3 C5 D5 E5+C3 E5 D5+G2 D5
      E5+C3 E5 F5 G5+C3 G5 F5 E5+G2 D5 C5+C3 C5 D5 E5+G2 D5 C5+C3 C5
      D5+G2 D5 E5 C5+C3 D5+G2 E5 F5 E5 C5+C3 D5+G2 E5 F5 E5 D5 C5+C3 D5+G2 G4
      E5+C3 E5 F5 G5+C3 G5 F5 E5+G2 D5 C5+C3 C5 D5 E5+G2 D5 C5+C3 C5`),
  },
  {
    name: 'The Entertainer',
    by: 'Joplin',
    steps: steps(`
      D4 D#4  E4+C3 C5 E4 C5 E4 C5+E3+G3
      C5+F2 D5 D#5 E5+C3 C5 D5 E5+G2 B4 D5 C5+C3
      D4 D#4  E4+C3 C5 E4 C5 E4 C5+E3+G3
      A4+F2 G4 F#4 A4 C5+C3 E5 D5+G2 C5 A4 D5+D3`),
  },
  {
    name: 'Turkish March',
    by: 'Mozart',
    steps: steps(`
      B3 A3 G#3 A3 C4+A2  D4 C4 B3 C4 E4+A2
      F4 E4 D#4 E4 B4 A4 G#4 A4 B4 A4 G#4 A4 C5+A2
      A4 B4 C5+A2 B4 A4 G#4 A4+E2 E4 F4+D3 D4 C4+E2 B3 A3+A2`),
  },
  {
    name: 'Morning Mood',
    by: 'Grieg',
    steps: steps(`
      G4+C3 E4 D4 C4 D4 E4  G4+C3 E4 D4 C4 D4 E4 D4 E4
      G4+C3 E4 G4 A4+F2 E4 A4 G4+C3 E4 D4 C4+C3
      G4+C3 E4 D4 C4 D4 E4  G4+C3 E4 D4 C4 D4 E4 D4 E4
      G4+E2 E4 G4 A4+F2 E4 A4 G4+G2 E4 D4 C4+C3`),
  },
  {
    name: 'Largo, New World',
    by: 'Dvořák',
    steps: steps(`
      E4+C3 G4 G4  E4+A2 D4 C4  D4+G2 E4 G4  E4+C3 D4
      E4+C3 G4 G4  E4+A2 D4 C4  D4+G2 E4 D4  C4+C3 C4`),
  },
  {
    name: 'Eine kleine Nachtmusik',
    by: 'Mozart',
    steps: steps(`
      G4+G2 D4 G4 D4 G4 D4 G4 B4 D5
      C5+D3 A4 C5 A4 C5 A4 F#4 A4 D4
      G4+G2 G4 B4 A4 G4 G4 F#4+D3 F#4 A4 C5 F#4 A4 G4+G2`),
  },
];

export const PIECE_COUNT = PIECES.length;

// Which piece a level plays: a new one each level, all fifteen in turn.
export function pieceFor(level) {
  const n = Math.max(1, Math.floor(level) || 1);
  return (n - 1) % PIECES.length;
}
