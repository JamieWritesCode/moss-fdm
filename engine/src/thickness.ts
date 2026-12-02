import { BackSide, DoubleSide, Ray, Vector3 } from "three";

import * as Mesh from "./mesh.ts";

/**
 * Thickness: thin parts brought up to a minimum, keeping the sculpt's proportions. Points only
 * move outwards, within limits that stop small parts swelling. `prepare` measures once (slow: rays
 * from every point); `apply` thickens for any settings (quick). Works on a triangle soup, in
 * millimetres.
 */

/**
 * - `minimum`: the thickness (mm) thin parts are brought up to; 0 is off.
 * - `smoothness`: 0 to 1, how far along the surface growth carries (in proportion to the minimum),
 *   so a part grows in proportion (a blade keeps its taper) rather than flattening at the minimum.
 * - `growth`: the most a part may grow, as a multiple of its thickness, so a toe can't swell.
 * - `blend`: how far into thicker parts growth reaches, as a multiple of the minimum.
 */
export type Settings = {
  minimum: number;
  smoothness: number;
  growth: number;
  blend: number;
};

/**
 * Starting values, from testing by eye.
 */
export const DEFAULTS: Settings = { minimum: 0.4, smoothness: 0.5, growth: 0.5, blend: 6 };

/**
 * How far (mm along the surface) growth carries at full smoothness, per millimetre of minimum.
 */
const SPREAD = 15;

/**
 * Rounds of averaging with neighbours, so sculpted texture doesn't make the result noisy.
 */
const SMOOTHING = 4;

/**
 * How many small steps the push is made in.
 */
const STEPS = 6;

/**
 * How far (mm) free space in front of each point is measured: more than any push needs.
 */
const ROOM = 2;

/**
 * The radius (mm) the push is averaged over, so it blends the same whatever the triangles' sizes.
 */
const BLUR = 0.3;

/**
 * How far (degrees) the leaning thickness rays tilt, and how far (mm) any ray looks.
 */
const LEAN = 20;
const FAR = 20;

/**
 * What `prepare` measures: the mesh joined up, each point's thickness (smoothed) and free space in
 * front (up to `ROOM`), and a grid to find nearby points.
 */
export type Prepared = {
  mesh: Mesh.Connected;
  thickness: Float32Array;
  room: Float32Array;
  grid: Mesh.Grid;
};

/**
 * Measures `positions`, telling `progress` how far through it is (0 to 1) now and then.
 *
 * Thickness is a shape diameter: the median distance of five rays in (straight, and four leaning)
 * to where they come out; only surfaces left by count, so overlapping parts don't read as thin.
 * A sheet's rim would measure along the sheet, so each point takes its thinnest neighbour's.
 */
export function prepare(positions: Float32Array, progress?: (share: number) => void): Prepared {
  const mesh = Mesh.connect(positions);
  const { vertices } = mesh;
  const count = vertices.length / 3;
  const normals = Mesh.normals(vertices, mesh, SMOOTHING);
  const tree = Mesh.tree(positions);
  const point = new Vector3();
  const inward = new Vector3();
  const side = new Vector3();
  const other = new Vector3();
  const ray = new Ray();
  const lean = (LEAN * Math.PI) / 180;
  const distances: number[] = [];

  let thickness: Float32Array = new Float32Array(count);
  const room = new Float32Array(count).fill(ROOM);
  for (let v = 0; v < count; v++) {
    inward.fromArray(normals, v * 3).negate();
    if (inward.lengthSq() === 0) continue;
    inward.normalize();
    point.fromArray(vertices, v * 3);

    // straight in, then leaning each way along two directions square to it
    side.set(1, 0, 0);
    if (Math.abs(inward.x) > 0.9) side.set(0, 1, 0);
    side.cross(inward).normalize();
    other.copy(inward).cross(side);
    distances.length = 0;
    for (const [sign, axis] of [
      [0, side],
      [1, side],
      [-1, side],
      [1, other],
      [-1, other],
    ] as const) {
      ray.direction
        .copy(inward)
        .multiplyScalar(Math.cos(lean * Math.abs(sign)))
        .addScaledVector(axis, Math.sin(lean) * sign)
        .normalize();
      // start a hair inside, so the surface itself isn't hit
      ray.origin.copy(point).addScaledVector(inward, 1e-4);
      const hit = tree.raycastFirst(ray, BackSide, 0, FAR);
      distances.push(hit ? hit.distance : FAR);
    }
    thickness[v] = distances.sort((x, y) => x - y)[2]!;

    // the free space in front of it, straight out
    ray.direction.copy(inward).negate();
    ray.origin.copy(point).addScaledVector(ray.direction, 1e-4);
    const hit = tree.raycastFirst(ray, DoubleSide, 0, ROOM);
    if (hit) room[v] = hit.distance;

    if (progress && v % 4096 === 0) progress(v / count);
  }
  thickness = Mesh.smooth(Mesh.thinnest(thickness, mesh), mesh, SMOOTHING);
  return { mesh, thickness, room, grid: new Mesh.Grid(vertices, BLUR) };
}

/**
 * The model thickened with `settings`: the new triangle soup (faces in the same order) and how far
 * each corner moved (mm).
 *
 * Each thin point's scale-up to the minimum (within `growth`) spreads over the surface, fading with
 * distance; each point grows by its thickness times that, half on each side. The push is averaged
 * over `BLUR`, and kept to half the free space in front, so facing surfaces meet, not cross.
 */
export function apply(prepared: Prepared, settings: Settings) {
  const { mesh, thickness, room, grid } = prepared;
  const { vertices } = mesh;
  const count = vertices.length / 3;
  const { minimum, smoothness, growth, blend } = settings;

  // each point's scale-up to the minimum (the excess over 1), within the growth allowed
  const own = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const t = thickness[v]!;
    if (t < minimum && t > 0) own[v] = Math.min(minimum / t - 1, growth);
  }

  // spread over the part; each point grows by its thickness times that, fading out between the
  // minimum and `blend` times it, never by more than the minimum
  const scale = carry(own, mesh, smoothness * SPREAD * minimum);
  const fade = Math.max(blend - 1, 1e-3) * minimum;
  let push = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const t = thickness[v]!;
    const thin = Math.min(Math.max((blend * minimum - t) / fade, 0), 1);
    push[v] = Math.min((scale[v]! * t * thin) / 2, minimum / 2);
  }

  // averaged, then kept to half the room in front
  push = grid.blur(push);
  push.forEach((value, v) => (push[v] = Math.min(value, room[v]! / 2)));

  // outwards in small steps, the directions worked out again each time: all at once, a crease's
  // converging pushes would cross and turn faces inside out
  const moved = vertices.slice();
  const point = new Vector3();
  const out = new Vector3();
  const active = push.some((value) => value > 0);
  for (let step = 0; step < STEPS && active; step++) {
    const directions = Mesh.normals(moved, mesh, SMOOTHING);
    for (let v = 0; v < count; v++) {
      if (!push[v]) continue;
      out.fromArray(directions, v * 3);
      if (out.lengthSq() === 0) continue;
      point.fromArray(moved, v * 3).addScaledVector(out.normalize(), push[v]! / STEPS);
      point.toArray(moved, v * 3);
    }
  }

  // back to a soup, with how far each corner moved
  const positions = new Float32Array(mesh.index.length * 3);
  mesh.index.forEach((v, corner) => positions.set(moved.subarray(v * 3, v * 3 + 3), corner * 3));
  return { positions, corners: Mesh.corners(push, mesh) };
}

/**
 * Each point's scale-up (`values`) pulling its surroundings along the surface (not across the air),
 * a doubling fading to nothing over `spread` mm; each point keeps the largest pull. One pass,
 * largest first, like finding shortest paths.
 */
function carry(values: Float32Array, mesh: Mesh.Connected, spread: number) {
  if (spread <= 0) return values.slice();
  // full precision, or rounding can let a value creep up round a loop of tiny edges
  const result = Float64Array.from(values);
  const { vertices, offsets, list } = mesh;
  const slope = 1 / spread;
  // largest first, so keyed by minus the value
  const queue = new Mesh.Queue();
  values.forEach((value, v) => value > 0 && queue.add(-value, v));

  while (queue.size) {
    const u = queue.take();
    const value = result[u]!;
    // outbid since it was added
    if (-queue.key < value) continue;
    for (let k = offsets[u]!; k < offsets[u + 1]!; k++) {
      const v = list[k]!;
      const dx = vertices[v * 3]! - vertices[u * 3]!;
      const dy = vertices[v * 3 + 1]! - vertices[u * 3 + 1]!;
      const dz = vertices[v * 3 + 2]! - vertices[u * 3 + 2]!;
      const pull = value - Math.sqrt(dx * dx + dy * dy + dz * dz) * slope;
      if (pull <= result[v]! + 1e-9) continue;
      result[v] = pull;
      queue.add(-pull, v);
    }
  }
  // round off the straight fall-off where it meets the untouched surface
  return Mesh.smooth(Float32Array.from(result), mesh, SMOOTHING);
}
