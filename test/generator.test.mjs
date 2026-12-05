// Generator: 200 levels per difficulty must be solvable, densely packed and quick.
import assert from 'node:assert/strict';
import { generateLevel, analyze } from '../js/generator.js';

const out = {};
for (const diff of ['easy', 'medium', 'hard']) {
  const r = { levels: 0, covMin: 1, covSum: 0, gapMax: 0, arrowsMin: 1e9, arrowsMax: 0, longSum: 0, wrapSum: 0, freeAvgSum: 0, msMax: 0, msSum: 0, shapes: {} };
  for (let level = 1; level <= 200; level++) {
    const t0 = performance.now();
    const p = generateLevel(diff, level);
    const ms = performance.now() - t0;
    const a = analyze(p);
    assert.ok(a.solvable, `${diff} ${level} solvable`);
    assert.ok(a.coverage >= 0.85, `${diff} ${level} coverage ${a.coverage}`);
    assert.ok(a.gap <= 4, `${diff} ${level} gap ${a.gap}`);
    r.levels++;
    r.covMin = Math.min(r.covMin, a.coverage);
    r.covSum += a.coverage;
    r.gapMax = Math.max(r.gapMax, a.gap);
    r.arrowsMin = Math.min(r.arrowsMin, a.arrows);
    r.arrowsMax = Math.max(r.arrowsMax, a.arrows);
    r.longSum += a.long;
    r.wrapSum += a.cross;
    r.freeAvgSum += a.freeAvg;
    r.msMax = Math.max(r.msMax, ms);
    r.msSum += ms;
    r.shapes[p.shape] = (r.shapes[p.shape] || 0) + 1;
  }
  out[diff] = {
    coverageMin: +(r.covMin * 100).toFixed(1) + '%',
    coverageAvg: +((r.covSum / r.levels) * 100).toFixed(1) + '%',
    largestGapCells: r.gapMax,
    arrows: r.arrowsMin + '-' + r.arrowsMax,
    longShare: Math.round((r.longSum / r.levels) * 100) + '%',
    wrapShare: Math.round((r.wrapSum / r.levels) * 100) + '%',
    freeAtOnceAvg: +(r.freeAvgSum / r.levels).toFixed(1),
    genMsAvg: +(r.msSum / r.levels).toFixed(1),
    genMsMax: +r.msMax.toFixed(1),
    shapes: r.shapes,
  };
}
// Waves: share of arrows free at the start (higher = easier) swings each cycle.
const wave = [];
for (let level = 1; level <= 10; level++) {
  const p = generateLevel('medium', level);
  const a = analyze(p);
  wave.push(p.phase + ' ' + Math.round((100 * p.waves[0]) / p.arrows.length) + '%');
}
out.mediumWave = wave.join(' ');
console.log(JSON.stringify(out, null, 1));
console.log('generator ok');
