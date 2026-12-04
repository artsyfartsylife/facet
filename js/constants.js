// Axis directions. Even/odd pairs are opposites; `id >> 1` is the axis.
export const DIR_NAMES = ['+x', '-x', '+y', '-y', '+z', '-z'];
export const DIR_VEC = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

// Default 3/4 view. Face picking prefers normals that face this way.
export const VIEW = [0.78, 0.56, 0.94];

export const CELL = 1.05;
export const CUBE = 0.9;

export function idx(x, y, z, S) {
  return x + S * (y + S * z);
}

export function perpDirs(face) {
  const axis = face >> 1;
  const out = [];
  for (let d = 0; d < 6; d++) if ((d >> 1) !== axis) out.push(d);
  return out;
}

export function opposite(d) {
  return d ^ 1;
}
