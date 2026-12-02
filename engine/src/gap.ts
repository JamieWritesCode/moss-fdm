import { FrontSide, Ray, Vector3 } from "three";

import type * as Fill from "./fill.ts";
import * as Mesh from "./mesh.ts";
import * as Voxel from "./voxel.ts";

/**
 * Narrow gaps: where the model's surface faces another part of it across less than a printed line
 * is wide, so the gap can't print open (the slicer fuses the walls or leaves a ragged hairline).
 * Only gaps between parts count: a crease, where the way round along the surface is short, is
 * sculpted detail, and is left. `measure` finds them once (slow), up to `MOST` across; `fill`
 * fills those narrower than a setting (quicker). Works on a triangle soup, in millimetres.
 */

/**
 * How wide (mm) a gap is measured up to: past any width worth filling.
 */
export const MOST = 1;

/**
 * - `narrower`: gaps narrower than this (mm) are filled; a printed line's width to start.
 * - `visible`: the most a cell may be seen (a share of display views) and still be filled, so a
 *   gap's mouth, which is seen, stays open as a groove while its depths fill.
 * - `smoothing`: how much (mm) the fill is rounded off, at most half the gap's width.
 */
type Settings = { narrower: number; visible: number; smoothing: number };

/**
 * How finely (cells across the widest gap filled) each gap's grid is cut, and the most cells one
 * may have (a coarser grid past that).
 */
const FINENESS = 3;
const CELLS = 4e6;

/**
 * How far apart (mm) marked points may be and still be one gap.
 */
const APART = 1;

/**
 * How many cells deep the fill reaches into the model beyond its rounding, so it joins without a
 * seam.
 */
const TUCK = 2;

/**
 * How many times the gap the way round along the surface must be for it to count as between parts
 * rather than a crease.
 */
const ROUND = 5;

/**
 * Gaps narrower than this (mm) are surfaces touching or overlapping, not gaps.
 */
const TOUCHING = 1e-3;

/**
 * How wide (mm) the gap in front of each corner of `positions` is, where it's narrower than
 * `widest` and between parts; elsewhere, infinite.
 *
 * From each point a ray goes straight out; where it meets the outside of another surface within
 * `widest`, a walk along the surface towards the face it met (shortest first) decides: reached
 * within `ROUND` times the gap, it's a crease.
 */
export function measure(positions: Float32Array, widest = MOST) {
  const mesh = Mesh.connect(positions);
  const { vertices, index, offsets, list } = mesh;
  const count = vertices.length / 3;
  const normals = Mesh.normals(vertices, mesh, 2);
  const tree = Mesh.tree(positions);
  const widths = new Float32Array(count).fill(Infinity);

  // scratch for the walks: how far each point is along the surface (unreached: infinitely)
  const best = new Float64Array(count).fill(Infinity);
  const touched: number[] = [];
  const queue = new Mesh.Queue();
  const ray = new Ray();
  const hit = new Vector3();
  const corner = new Vector3();

  for (let v = 0; v < count; v++) {
    ray.direction.fromArray(normals, v * 3);
    if (ray.direction.lengthSq() === 0) continue;
    ray.direction.normalize();
    ray.origin.fromArray(vertices, v * 3).addScaledVector(ray.direction, 1e-4);
    const found = tree.raycastFirst(ray, FrontSide, 0, widest);
    if (!found || found.distance < TOUCHING) continue;
    hit.copy(found.point);

    // the face met, as points of the welded mesh, and how far each is from where it was met
    const face = Mesh.face(tree, found.faceIndex!);
    const targets = [index[face * 3]!, index[face * 3 + 1]!, index[face * 3 + 2]!];
    if (targets.includes(v)) continue;
    const off = targets.map((t) => corner.fromArray(vertices, t * 3).distanceTo(hit));
    const limit = found.distance * ROUND;
    // past this, no corner of it can be reached the short way round
    const far = limit + Math.max(...off);

    // walk out from the point until a corner of that face is reached the short way round
    let crease = false;
    best[v] = 0;
    touched.push(v);
    queue.add(0, v);
    while (queue.size) {
      const u = queue.take();
      const d = queue.key;
      if (d > best[u]!) continue;
      const k = targets.indexOf(u);
      if (k >= 0 && d + off[k]! < limit) {
        crease = true;
        break;
      }
      for (let n = offsets[u]!; n < offsets[u + 1]!; n++) {
        const w = list[n]!;
        const next = d + Mesh.distance(vertices, u, w);
        if (next > far || next >= best[w]!) continue;
        if (best[w] === Infinity) touched.push(w);
        best[w] = next;
        queue.add(next, w);
      }
    }
    // the scratch back as it was, for the next point
    while (queue.size) queue.take();
    for (const u of touched) best[u] = Infinity;
    touched.length = 0;

    if (!crease) widths[v] = found.distance;
  }
  return Mesh.corners(widths, mesh);
}

/**
 * The fill for the gaps narrower than `settings.narrower` in the model (`positions`), given how
 * wide each corner's gap is (`widths`, from `measure`) and how much each spot is seen (`hidden`,
 * the visibility volume): its surface (a triangle soup), its volume outside the model (mm³) and
 * how many gaps it fills.
 *
 * The marked points are grouped into gaps, each filled on a grid of its own fine enough to see it:
 * the model grown out by half the width and worn back closes any gap narrower than that, kept to
 * near the marked points (so creases elsewhere stay open) and out of the space seen more than
 * `visible`; then tucked into the model, rounded and surfaced, as hidden fill is.
 */
export function fill(
  positions: Float32Array,
  widths: Float32Array,
  hidden: Fill.Hidden,
  settings: Settings,
) {
  const points = gather(positions, widths, settings.narrower);
  const triangles: Float32Array[] = [];
  let volume = 0;
  let gaps = 0;
  for (const site of sites(points)) {
    const done = close(positions, site, hidden, settings);
    if (!done) continue;
    triangles.push(done.positions);
    volume += done.volume;
    gaps++;
  }
  return { positions: Mesh.join(triangles), volume, gaps };
}

/**
 * The points (x, y, z in turn) of the corners whose gap is narrower than `narrower`.
 */
function gather(positions: Float32Array, widths: Float32Array, narrower: number) {
  const points: number[] = [];
  widths.forEach((width, c) => {
    if (width < narrower)
      points.push(positions[c * 3]!, positions[c * 3 + 1]!, positions[c * 3 + 2]!);
  });
  return points;
}

/**
 * `points` grouped into gaps: those within about `APART` of each other (by blocks that size,
 * joined to every block around them) are one.
 */
function sites(points: number[]) {
  const block = (i: number) =>
    [0, 1, 2].map((axis) => Math.floor(points[i + axis]! / APART)) as [number, number, number];
  const key = ([x, y, z]: [number, number, number]) => `${x},${y},${z}`;
  const blocks = new Map<string, number[]>();
  for (let i = 0; i < points.length; i += 3) {
    const k = key(block(i));
    const members = blocks.get(k);
    if (members) members.push(i);
    else blocks.set(k, [i]);
  }
  const done = new Set<string>();
  const found: number[][] = [];
  for (const start of blocks.keys()) {
    if (done.has(start)) continue;
    done.add(start);
    const site: number[] = [];
    const stack = [start];
    while (stack.length) {
      const k = stack.pop()!;
      const members = blocks.get(k)!;
      for (const i of members) site.push(points[i]!, points[i + 1]!, points[i + 2]!);
      const [x, y, z] = k.split(",").map(Number) as [number, number, number];
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const next = key([x + dx, y + dy, z + dz]);
            if (blocks.has(next) && !done.has(next)) {
              done.add(next);
              stack.push(next);
            }
          }
    }
    found.push(site);
  }
  return found;
}

/**
 * One gap's fill, around its marked `points`, or nothing if none of it is out of view.
 */
function close(positions: Float32Array, points: number[], hidden: Fill.Hidden, settings: Settings) {
  // the grid: fine enough for the gap, and no bigger than it needs
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 3)
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis]!, points[i + axis]!);
      high[axis] = Math.max(high[axis]!, points[i + axis]!);
    }
  let step = settings.narrower / FINENESS;
  const smoothing = Math.min(settings.smoothing, settings.narrower / 2);
  const reach = () => {
    const r = Math.max(1, Math.round(settings.narrower / 2 / step));
    const sigma = smoothing / step;
    const tuck = Math.ceil(sigma) + TUCK;
    return { r, sigma, tuck, border: r * 2 + tuck + Math.ceil(sigma * 2) + 2 };
  };
  const span = (axis: number) => high[axis]! - low[axis]! + reach().border * 2 * step;
  while ((span(0) * span(1) * span(2)) / step ** 3 > CELLS) step *= 1.25;
  const { r, sigma, tuck, border } = reach();
  const origin = low.map((value) => value - border * step) as Voxel.Grid["origin"];
  const size = [0, 1, 2].map((axis) => Math.ceil(span(axis) / step)) as Voxel.Grid["size"];
  const grid: Voxel.Grid = { origin, size, step };
  const [nx, ny, nz] = size;
  const total = nx * ny * nz;
  const { grow, shrink, blur, surface, or, and, not } = Voxel.tools(grid);
  const cell = (x: number, y: number, z: number) => {
    const at = [x, y, z].map((v, axis) => Math.floor((v - origin[axis]!) / step));
    return at[0]! + nx * (at[1]! + ny * at[2]!);
  };

  // the model, and the space narrower than the width between its sides
  const solid = Voxel.solid(positions, grid);
  let fill = and(shrink(grow(solid, r), r), not(solid));

  // only near the marked points, so creases nearby stay open
  const marked = new Uint8Array(total);
  for (let i = 0; i < points.length; i += 3)
    marked[cell(points[i]!, points[i + 1]!, points[i + 2]!)] = 1;
  fill = and(fill, grow(marked, r * 2 + 1));

  // and out of view: not within a cell of open space seen more than allowed (as the visibility
  // volume, on its coarser grid, has it; past its edge counts as seen)
  const seen = new Uint8Array(total);
  const most = settings.visible * hidden.total;
  const [hx, hy, hz] = hidden.size;
  // the visibility volume's cell along an axis for a cell of ours, or -1 past its edge
  const coarse = (n: number, axis: number, limit: number) => {
    const i = Math.floor((origin[axis]! + (n + 0.5) * step - hidden.origin[axis]!) / hidden.step);
    return i >= 0 && i < limit ? i : -1;
  };
  for (let z = 0; z < nz; z++) {
    const k = coarse(z, 2, hz);
    for (let y = 0; y < ny; y++) {
      const j = coarse(y, 1, hy);
      for (let x = 0; x < nx; x++) {
        const i = coarse(x, 0, hx);
        const inside = i >= 0 && j >= 0 && k >= 0;
        seen[x + nx * (y + ny * z)] = inside ? +(hidden.views[i + hx * (j + hy * k)]! > most) : 1;
      }
    }
  }
  const allowed = not(grow(and(seen, not(solid)), 1));
  fill = and(fill, allowed);
  let count = 0;
  for (let c = 0; c < total; c++) count += fill[c]!;
  if (!count) return;

  // tucked into the model, rounded, and its surface found, never into the space that's seen
  const tucked = and(or(fill, and(grow(fill, tuck), solid)), allowed);
  const bound = blur(Float32Array.from(allowed), sigma);
  const field = blur(Float32Array.from(tucked), sigma).map((value, c) =>
    Math.min(value, bound[c]!),
  );
  return { positions: surface(field, 0.5), volume: count * step ** 3 };
}
