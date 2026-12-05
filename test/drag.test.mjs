// Drag direction: the surface must follow the finger.
import assert from 'node:assert/strict';
import { createSpin, applyDrag, frontPoint } from '../js/rotate.js';

const s = createSpin(0, 0);
const p0 = frontPoint(s);
applyDrag(s, 40, 0);
const p1 = frontPoint(s);
assert.ok(p1.x > p0.x, 'drag right moves the front of the shape right');
const s2 = createSpin(0, 0);
applyDrag(s2, 0, -40);
const p2 = frontPoint(s2);
assert.ok(p2.y > 0, 'drag up moves the front of the shape up');
console.log('drag ok');
