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

// Free rotation: keep dragging up and the shape turns all the way over and
// back round, with no stop and no lock.
{
  const s = createSpin(0, 0);
  const sens = 0.008;
  const step = 10;
  const n = Math.round(Math.PI / (step * sens));
  for (let i = 0; i < n; i++) applyDrag(s, 0, -step, sens);
  const back = frontPoint(s);
  assert.ok(back.z < -0.95, 'half a turn up shows the back: ' + back.z.toFixed(3));
  for (let i = 0; i < n; i++) applyDrag(s, 0, -step, sens);
  const round = frontPoint(s);
  assert.ok(round.z > 0.95, 'a full turn comes back round: ' + round.z.toFixed(3));
  // Sideways after tipping over still turns freely.
  for (let i = 0; i < n / 2; i++) applyDrag(s, 0, -step, sens);
  const before = { ...s.q };
  for (let i = 0; i < n; i++) applyDrag(s, step, 0, sens);
  const a = s.q;
  const dot = Math.abs(a.x * before.x + a.y * before.y + a.z * before.z + a.w * before.w);
  assert.ok(dot < 0.1, 'a sideways drag still turns it a half turn when tipped over: ' + dot.toFixed(3));
  // Diagonal drags never jam: 2000 random drags keep a unit quaternion.
  for (let i = 0; i < 2000; i++) applyDrag(s, Math.sin(i) * 30, Math.cos(i * 1.7) * 30, sens);
  const q = s.q;
  assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-9);
  console.log('free rotation ok');
}
