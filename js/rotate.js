// Free trackball rotation. The orientation is a quaternion, and every drag
// turns the shape about the screen's own axes, so it follows the finger and
// can be turned any number of times in any direction (no stops, no lock).
// Drag right moves the front face right, drag up moves it up.

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function axisAngle(ax, ay, az, angle) {
  const h = angle * 0.5;
  const s = Math.sin(h);
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(h) };
}

export function mul(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function rotateVec(q, x, y, z) {
  const tx = 2 * (q.y * z - q.z * y);
  const ty = 2 * (q.z * x - q.x * z);
  const tz = 2 * (q.x * y - q.y * x);
  return {
    x: x + q.w * tx + (q.y * tz - q.z * ty),
    y: y + q.w * ty + (q.z * tx - q.x * tz),
    z: z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

function normalize(q) {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  q.x /= l;
  q.y /= l;
  q.z /= l;
  q.w /= l;
  return q;
}

// yaw and pitch only set the starting view; after that they just add up.
export function createSpin(yaw = 0.62, pitch = -0.42) {
  const q = mul(axisAngle(1, 0, 0, pitch), axisAngle(0, 1, 0, yaw));
  return { yaw, pitch, q };
}

// dx > 0 is a finger moving right. dy > 0 is a finger moving down the screen.
export function applyDrag(spin, dx, dy, sens = 0.008) {
  const len = Math.hypot(dx, dy);
  if (len === 0) return spin;
  spin.yaw += dx * sens;
  spin.pitch += dy * sens;
  // Turn about the screen axis at right angles to the finger's motion.
  const turn = axisAngle(dy / len, dx / len, 0, len * sens);
  spin.q = normalize(mul(turn, spin.q));
  return spin;
}

export function quaternion(spin) {
  return spin.q;
}

export function frontPoint(spin) {
  return rotateVec(quaternion(spin), 0, 0, 1);
}
