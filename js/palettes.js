// Two-tone ceramic palettes. Both tones stay light enough that a dark arrow
// with a white halo stays readable.
export const PALETTES = [
  {
    name: 'coral',
    a: '#f0b2a4',
    b: '#fff4ec',
    skyTop: '#f8d2c2',
    skyBottom: '#7eafd4',
    accent: '#e15b45',
    blob: 'rgba(255,255,255,0.55)',
    drift: '#fff7f1',
  },
  {
    name: 'lagoon',
    a: '#8fd0c4',
    b: '#f6f3e6',
    skyTop: '#d7f3ea',
    skyBottom: '#6aa3c6',
    accent: '#1f7d72',
    blob: 'rgba(255,255,255,0.5)',
    drift: '#f3fffb',
  },
  {
    name: 'apricot',
    a: '#f2c48a',
    b: '#fff6ea',
    skyTop: '#fbe0bc',
    skyBottom: '#e29a78',
    accent: '#d4652f',
    blob: 'rgba(255,248,236,0.55)',
    drift: '#fff8ee',
  },
  {
    name: 'lilac',
    a: '#d7c6f3',
    b: '#fff5fb',
    skyTop: '#f0e2fb',
    skyBottom: '#8e9ed4',
    accent: '#7a4ea3',
    blob: 'rgba(255,255,255,0.55)',
    drift: '#fbf7ff',
  },
  {
    name: 'sage',
    a: '#b7d3a4',
    b: '#f5f7ea',
    skyTop: '#e5f0cc',
    skyBottom: '#7eaf90',
    accent: '#3e6b45',
    blob: 'rgba(255,255,255,0.5)',
    drift: '#f7fff4',
  },
  {
    name: 'rose',
    a: '#f0b4c4',
    b: '#fff3f5',
    skyTop: '#fad5df',
    skyBottom: '#e2979a',
    accent: '#c2456a',
    blob: 'rgba(255,255,255,0.5)',
    drift: '#fff6f8',
  },
  {
    name: 'sky',
    a: '#b9d4f5',
    b: '#f7f5ef',
    skyTop: '#dce8fb',
    skyBottom: '#7ea4d4',
    accent: '#3a5ea8',
    blob: 'rgba(255,255,255,0.55)',
    drift: '#f5f9ff',
  },
  {
    name: 'sand',
    a: '#e7c39a',
    b: '#fff8ee',
    skyTop: '#f6e2c4',
    skyBottom: '#d2a07a',
    accent: '#a85a32',
    blob: 'rgba(255,250,240,0.55)',
    drift: '#fffaf3',
  },
];

export function paletteFor(difficulty, level) {
  const offset = difficulty === 'medium' ? 3 : difficulty === 'hard' ? 5 : 0;
  return PALETTES[(level - 1 + offset) % PALETTES.length];
}
