/**
 * Each face's slope and area. (What needs support is judged layer by layer, in `slice.ts`.) Works
 * on a triangle soup (nine numbers per triangle), Z up, in millimetres.
 */

/**
 * How close to the plate (mm) a face must be to rest on it.
 */
const FLOOR = 0.01;

/**
 * `slope`: degrees from the plate for faces looking down (0 is a flat ceiling); 90 for walls,
 * faces looking up and faces on the plate. `area`: mm².
 */
type Faces = {
  slope: Float32Array;
  area: Float32Array;
};

/**
 * Each triangle's slope and area.
 */
export function faces(positions: Float32Array): Faces {
  const count = positions.length / 9;
  const slope = new Float32Array(count).fill(90);
  const area = new Float32Array(count);
  const at = (index: number) => positions[index]!;

  for (let face = 0; face < count; face++) {
    const p = face * 9;
    // the cross product of two edges: the outward normal, twice the area long
    const ax = at(p + 3) - at(p);
    const ay = at(p + 4) - at(p + 1);
    const az = at(p + 5) - at(p + 2);
    const bx = at(p + 6) - at(p);
    const by = at(p + 7) - at(p + 1);
    const bz = at(p + 8) - at(p + 2);
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const length = Math.hypot(nx, ny, nz);
    area[face] = length / 2;

    // only faces looking down overhang, and not those on the plate
    if (length === 0 || nz >= 0) continue;
    if (Math.max(at(p + 2), at(p + 5), at(p + 8)) < FLOOR) continue;

    // the face's tilt from the plate is the normal's tilt from straight down
    slope[face] = (Math.acos(-nz / length) * 180) / Math.PI;
  }
  return { slope, area };
}
