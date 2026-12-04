import ClipperLib from "clipper-lib";

import * as Mesh from "./mesh.ts";
import * as Overhang from "./overhang.ts";

/**
 * The layer check: the model sliced into outlines, as a slicer does, each checked against the one
 * below. A layer can reach a little past the one below; what sticks out further needs support, and
 * a region with nothing near below is an island, where a part starts in mid-air. Works on a
 * triangle soup resting on the plate, Z up, in millimetres.
 */

/**
 * `height`: layer height and `width`: line width (mm); `angle`: the shallowest slope from the plate
 * (degrees) printable unsupported, so each layer reaches `height / tan(angle)` past the one below.
 * A region is an island if it's not within half a line width of the layer below.
 */
export type Settings = {
  height: number;
  width: number;
  angle: number;
};

/**
 * `area`: the unsupported area (mm²) over every layer. `islands`: where each starts (x, y, z in
 * turn). `faces`: 1 for each face holding up an unsupported part (where support would touch).
 * `corners`: per triangle corner, for painting: 1 needing support, up to a half sloping close to
 * the limit (within `MARGIN`), blended so it reads as one heatmap.
 */
type Result = {
  area: number;
  islands: Float32Array;
  corners: Float32Array;
  faces: Float32Array;
};

/**
 * How far above the limit (degrees) a slope still shows as close to it, and how far (mm) the
 * picture is blended.
 */
const MARGIN = 15;
const SOFTEN = 0.4;

/**
 * How close to the plate (mm) a face must be to rest on it.
 */
const FLOOR = 0.01;

/**
 * The clipping library works in whole numbers: millimetres times this.
 */
const SCALE = 10000;

/**
 * Detail finer than this (mm) is slicing noise: closer outline points are merged, and narrower
 * unsupported slivers (twice it) dropped.
 */
const NOISE = 0.005;

type Path = ClipperLib.Path;
type Paths = ClipperLib.Paths;

/**
 * The layer check of `positions` (`welded` if it already is), with the picture to paint (see
 * `Result`).
 */
export function check(
  positions: Float32Array,
  settings: Settings,
  welded = Mesh.weld(positions),
): Result {
  const { area, islands, loose } = walk(welded, settings);
  const faces = mark(positions, settings.height, loose);
  return { area, islands, faces, corners: shade(positions, welded, faces, settings.angle) };
}

/**
 * The layer check of `positions` (`welded` if it already is) without the picture: quicker.
 */
export function measure(
  positions: Float32Array,
  settings: Settings,
  welded = Mesh.weld(positions),
) {
  const { area, islands, loose } = walk(welded, settings);
  return { area, islands, faces: mark(positions, settings.height, loose) };
}

/**
 * Slices `welded` and checks each layer against the one below: the area and islands (see `Result`)
 * and each layer's unsupported parts (`loose`).
 */
function walk(welded: Mesh.Welded, settings: Settings) {
  const { height, width, angle } = settings;
  const reach = (height / Math.tan((angle * Math.PI) / 180)) * SCALE;
  const tolerance = (width / 2) * SCALE;
  const noise = NOISE * SCALE;
  const layers = outline(welded, height);

  let area = 0;
  const islands: number[] = [];
  const loose: Paths[] = [];
  let below: Paths = [];
  for (const [i, layer] of layers.entries()) {
    const z = (i + 0.5) * height;
    // the first layer rests on the plate
    if (i > 0 && layer.length) {
      // unsupported: past where the layer below reaches, less slicing's slivers
      const held = grow(below, reach);
      loose[i] = grow(grow(clip(layer, held, ClipperLib.ClipType.ctDifference), -noise), noise);
      for (const path of loose[i]) area += ClipperLib.Clipper.Area(path) / SCALE ** 2;
      // islands: regions nowhere near the layer below. Quick test: does a piece touching the layer
      // below start inside the region? Rounding can put it a hair outside, so a "no" is checked
      // exactly, by clipping the region
      const near = grow(below, tolerance);
      const touching = clip(layer, near, ClipperLib.ClipType.ctIntersection);
      for (const region of regions(layer)) {
        if (touching.some((path) => within(path[0]!, region))) continue;
        const shape = [region.outer, ...region.holes];
        if (clip(shape, near, ClipperLib.ClipType.ctIntersection).length) continue;
        // marked at its middle, or on its edge if that's not on it (a ring, a crescent)
        const [x, y] = region.outer.reduce((sum, p) => [sum[0]! + p.X, sum[1]! + p.Y], [0, 0]);
        const middle = { X: x! / region.outer.length, Y: y! / region.outer.length };
        const mark = within(middle, region) ? middle : region.outer[0]!;
        islands.push(mark.X / SCALE, mark.Y / SCALE, z);
      }
    }
    below = layer;
  }
  return { area, islands: new Float32Array(islands), loose };
}

/**
 * The picture to paint (see `Result`): each face's value averaged at each point, then blended.
 */
function shade(positions: Float32Array, welded: Mesh.Welded, faces: Float32Array, angle: number) {
  const slopes = Overhang.faces(positions).slope;
  const { vertices, index } = welded;
  const count = vertices.length / 3;
  const sum = new Float32Array(count);
  const shared = new Uint16Array(count);
  index.forEach((v, corner) => {
    const face = Math.floor(corner / 3);
    const close = Math.min(Math.max((angle + MARGIN - slopes[face]!) / MARGIN, 0), 1) / 2;
    sum[v]! += faces[face] ? 1 : close;
    shared[v]!++;
  });
  const blended = new Mesh.Grid(vertices, SOFTEN).blur(sum.map((total, v) => total / shared[v]!));
  const corners = Mesh.corners(blended, welded);
  // faces resting on the plate are plain: never overhanging, and a base's long fan of them would
  // otherwise smear its rim's colour across in streaks
  for (let f = 0; f < positions.length / 9; f++) {
    const top = Math.max(positions[f * 9 + 2]!, positions[f * 9 + 5]!, positions[f * 9 + 8]!);
    if (top < FLOOR) corners.fill(0, f * 3, f * 3 + 3);
  }
  return corners;
}

/**
 * Marks each face looking down whose middle is in the unsupported parts of the layer it's the
 * underside of.
 */
function mark(positions: Float32Array, height: number, loose: Paths[]) {
  const faces = new Float32Array(positions.length / 9);
  const at = (index: number) => positions[index]!;
  const unsupported = loose.map(prepare);
  for (let f = 0; f < faces.length; f++) {
    const p = f * 9;
    // twice its area seen from above: negative when it looks down
    const facing =
      (at(p + 3) - at(p)) * (at(p + 7) - at(p + 1)) - (at(p + 4) - at(p + 1)) * (at(p + 6) - at(p));
    if (facing >= 0) continue;
    const z = (at(p + 2) + at(p + 5) + at(p + 8)) / 3;
    const loops = unsupported[Math.ceil(z / height - 0.5)];
    if (!loops?.length) continue;
    const point = {
      X: Math.round(((at(p) + at(p + 3) + at(p + 6)) / 3) * SCALE),
      Y: Math.round(((at(p + 1) + at(p + 4) + at(p + 7)) / 3) * SCALE),
    };
    if (inside(loops, point)) faces[f] = 1;
  }
  return faces;
}

/**
 * A loop to test points against: its path, +1 for an outline or -1 for a hole, and its bounds.
 */
type Loop = { path: Path; sign: number; low: [number, number]; high: [number, number] };

/**
 * A layer's loops, to test points against.
 */
function prepare(paths: Paths): Loop[] {
  return paths.map((path) => {
    const low: [number, number] = [Infinity, Infinity];
    const high: [number, number] = [-Infinity, -Infinity];
    for (const { X, Y } of path) {
      low[0] = Math.min(low[0], X);
      low[1] = Math.min(low[1], Y);
      high[0] = Math.max(high[0], X);
      high[1] = Math.max(high[1], Y);
    }
    return { path, sign: ClipperLib.Clipper.Orientation(path) ? 1 : -1, low, high };
  });
}

/**
 * Whether `point` is inside more of `loops`' outlines than holes.
 */
function inside(loops: Loop[], point: ClipperLib.IntPoint) {
  let winding = 0;
  for (const { path, sign, low, high } of loops) {
    if (point.X < low[0] || point.Y < low[1] || point.X > high[0] || point.Y > high[1]) continue;
    if (ClipperLib.Clipper.PointInPolygon(point, path) !== 0) winding += sign;
  }
  return winding > 0;
}

/**
 * Each layer's outlines (cut at its middle, `height` apart): outer edges anticlockwise from above,
 * holes clockwise, overlaps merged.
 */
function outline(welded: Mesh.Welded, height: number): Paths[] {
  const { vertices, index } = welded;
  const count = vertices.length / 3;
  let top = 0;
  for (let v = 0; v < count; v++) top = Math.max(top, vertices[v * 3 + 2]!);
  const total = Math.ceil(top / height);

  // each layer's cut segments: the edges they start and end on, and where they start
  const segments: { from: number; to: number; at: [number, number] }[][] = Array.from(
    { length: total },
    () => [],
  );
  const z = (v: number) => vertices[v * 3 + 2]!;

  /**
   * Where the plane at `level` crosses the edge `u`–`v`, and a key naming the edge.
   */
  const cross = (u: number, v: number, level: number) => {
    const t = (level - z(u)) / (z(v) - z(u));
    const point: [number, number] = [
      vertices[u * 3]! + t * (vertices[v * 3]! - vertices[u * 3]!),
      vertices[u * 3 + 1]! + t * (vertices[v * 3 + 1]! - vertices[u * 3 + 1]!),
    ];
    return { key: Math.min(u, v) * count + Math.max(u, v), point };
  };

  for (let f = 0; f < index.length; f += 3) {
    const corners = [index[f]!, index[f + 1]!, index[f + 2]!];
    const heights = corners.map(z);
    const low = Math.min(...heights);
    const high = Math.max(...heights);
    // from the layer below its lowest corner, as a corner a hair above a layer's middle can still
    // be cut by its nudged plane
    for (let layer = Math.max(0, Math.floor(low / height - 0.5)); layer < total; layer++) {
      // nudged off the middle, so no corner sits exactly on it
      const level = (layer + 0.5) * height + 1e-7;
      if (level > high) break;
      if (level < low) continue;
      // the segment runs from where an edge crosses going down to where one crosses going up (in
      // winding order), keeping the solid on its left however flat the face
      let start: ReturnType<typeof cross> | undefined;
      let end: ReturnType<typeof cross> | undefined;
      for (let k = 0; k < 3; k++) {
        const [u, v] = [corners[k]!, corners[(k + 1) % 3]!];
        if (z(u) >= level && z(v) < level) start = cross(u, v, level);
        if (z(u) < level && z(v) >= level) end = cross(u, v, level);
      }
      if (!start || !end) continue;
      segments[layer]!.push({ from: start.key, to: end.key, at: start.point });
    }
  }

  // segments joined end to end into loops, then merged. Where the surface touches itself (as a
  // repaired mesh can), several start at one edge: each is followed once, and the merge sorts it
  // out
  return segments.map((list) => {
    const starting = new Map<number, (typeof list)[0][]>();
    for (const segment of list) {
      const others = starting.get(segment.from);
      if (others) others.push(segment);
      else starting.set(segment.from, [segment]);
    }
    const used = new Set<(typeof list)[0]>();
    const loops: Paths = [];
    for (const first of list) {
      if (used.has(first)) continue;
      const loop: Path = [];
      let segment: (typeof list)[0] | undefined = first;
      while (segment && !used.has(segment)) {
        used.add(segment);
        loop.push({ X: Math.round(segment.at[0] * SCALE), Y: Math.round(segment.at[1] * SCALE) });
        segment = starting.get(segment.to)?.find((other) => !used.has(other));
      }
      if (loop.length > 2) loops.push(loop);
    }
    const clean = ClipperLib.Clipper.CleanPolygons(loops, NOISE * SCALE);
    return ClipperLib.Clipper.SimplifyPolygons(clean, ClipperLib.PolyFillType.pftNonZero);
  });
}

/**
 * `paths` grown by `distance` (clipping units; negative shrinks).
 */
function grow(paths: Paths, distance: number): Paths {
  if (!paths.length || distance === 0) return paths;
  // rounded corners, to within 20 µm
  const offset = new ClipperLib.ClipperOffset(2, 0.02 * SCALE);
  offset.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const result: Paths = [];
  offset.Execute(result, distance);
  return result;
}

/**
 * `subject` clipped against `against`, as `type` says.
 */
function clip(subject: Paths, against: Paths, type: ClipperLib.ClipType): Paths {
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  clipper.AddPaths(against, ClipperLib.PolyType.ptClip, true);
  const result: Paths = [];
  clipper.Execute(
    type,
    result,
    ClipperLib.PolyFillType.pftNonZero,
    ClipperLib.PolyFillType.pftNonZero,
  );
  return result;
}

/**
 * Whether `point` is on `region`: inside its outer edge (or on it) and not inside a hole.
 */
function within(point: ClipperLib.IntPoint, region: ClipperLib.ExPolygon) {
  return (
    ClipperLib.Clipper.PointInPolygon(point, region.outer) !== 0 &&
    !region.holes.some((hole) => ClipperLib.Clipper.PointInPolygon(point, hole) === 1)
  );
}

/**
 * A layer's separate regions: each outer edge with its holes.
 */
function regions(layer: Paths): ClipperLib.ExPolygons {
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(layer, ClipperLib.PolyType.ptSubject, true);
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(
    ClipperLib.ClipType.ctUnion,
    tree,
    ClipperLib.PolyFillType.pftNonZero,
    ClipperLib.PolyFillType.pftNonZero,
  );
  return ClipperLib.JS.PolyTreeToExPolygons(tree);
}
