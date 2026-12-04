import { DoubleSide, Ray, Vector3 } from "three";

import * as Mesh from "./mesh.ts";
import * as Overhang from "./overhang.ts";
import * as Slice from "./slice.ts";
import * as Voxel from "./voxel.ts";

/**
 * Supports: modelled geometry printed with the model, as in a pre-supported file, not a slicer's.
 * Six steps, each building on the last:
 * 1. `contacts`: where support touches the model, from the layer check.
 * 2. `chart`: where a branch can get down to the plate from without touching the model.
 * 3. `heads`: a fine tip at each contact, ending where the chart says a branch can get down.
 * 4. `gather`: close heads sharing a crown just under them, their tips meeting in one blob.
 * 5. `route`: trunks grown from the heads down the chart, joining, then placed from the plate up
 *    (or, for a short drop onto a spot out of view, onto the model on a tip: see `landing`).
 * 6. `rescue`: layer-check the model with its supports; any islands still floating get fused
 *    rescue branches (or direct pillars where trapped).
 * `build` runs them all and gives the surface; `unreached` stops after the heads, which is all
 * judging an orientation needs. Works on a triangle soup as it prints (resting on the plate, Z
 * up), in millimetres.
 */

/**
 * Where support touches the model: each contact's point and outward normal (x, y, z in turn), the
 * face it's on, and its kind (`ISLAND`, `EDGE`, `FILL` or `STAND`).
 */
export type Contacts = {
  points: Float32Array;
  normals: Float32Array;
  faces: Uint32Array;
  kinds: Uint8Array;
};

/**
 * Contact kinds, in the order they're placed: where a part starts in mid-air, along the edge of an
 * area needing support (so it doesn't curl), and filling it.
 */
export const ISLAND = 0;
const EDGE = 1;
const FILL = 2;

/**
 * Contacts added so a model raised off the plate stands on them, not balanced on a point (see
 * `balance`).
 */
const STAND = 3;

/**
 * Areas needing support smaller than this (mm²) are texture a slicer wouldn't support.
 */
const SLIVER = 1;

/**
 * How finely visibility is told apart when choosing between contacts (otherwise lowest first).
 */
const SHADES = 10;

/**
 * Where support should touch `positions` (as it prints), given the faces the layer check found
 * holding up unsupported parts (`needed`, 1 each) and where islands start (`islands`, x, y, z in
 * turn): contacts at least `spacing` (mm) apart, islands first, then along each area's edge, then
 * filling it, the least seen (`visible`, 0 to 1 a face) first within each; then, if it's raised off
 * the plate, any more it needs to stand (see `balance`). `welded` and `tree` save working them out
 * again where they're at hand.
 */
export function contacts(
  positions: Float32Array,
  needed: Float32Array,
  islands: Float32Array,
  spacing: number,
  visible?: Float32Array,
  welded = Mesh.weld(positions),
  tree?: Model,
): Contacts {
  const { area } = Overhang.faces(positions);

  // the areas needing support: faces joined across shared edges, each area's size, and the edges
  // only one face of an area has (where the area ends)
  const edges = new Map<string, number[]>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let f = 0; f < needed.length; f++) {
    if (!needed[f]) continue;
    for (let k = 0; k < 3; k++) {
      const e = key(welded.index[f * 3 + k]!, welded.index[f * 3 + ((k + 1) % 3)]!);
      const shared = edges.get(e);
      if (shared) shared.push(f);
      else edges.set(e, [f]);
    }
  }
  const parent = new Map<number, number>();
  const root = (f: number): number => {
    let r = f;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(f, r);
    return r;
  };
  const rim = new Set<number>();
  for (let f = 0; f < needed.length; f++) if (needed[f]) parent.set(f, f);
  for (const shared of edges.values()) {
    if (shared.length === 1) rim.add(shared[0]!);
    for (const f of shared.slice(1)) parent.set(root(f), root(shared[0]!));
  }
  const sizes = new Map<number, number>();
  for (const f of parent.keys()) sizes.set(root(f), (sizes.get(root(f)) ?? 0) + area[f]!);

  // candidates: islands (snapped to the surface where they start), then the faces on an area's
  // edge, then the rest, areas too small to matter left out
  const candidates: { point: Vector3; face: number; kind: number }[] = [];
  if (islands.length) {
    tree ??= Mesh.tree(positions);
    for (let i = 0; i < islands.length; i += 3) {
      const hit = tree.closestPointToPoint(new Vector3(islands[i], islands[i + 1], islands[i + 2]));
      if (!hit) continue;
      const face = Mesh.face(tree, hit.faceIndex);
      candidates.push({ point: hit.point.clone(), face, kind: ISLAND });
    }
  }
  const faces = [...parent.keys()].filter((f) => sizes.get(root(f))! >= SLIVER);
  const middle = (f: number) =>
    new Vector3(
      (positions[f * 9]! + positions[f * 9 + 3]! + positions[f * 9 + 6]!) / 3,
      (positions[f * 9 + 1]! + positions[f * 9 + 4]! + positions[f * 9 + 7]!) / 3,
      (positions[f * 9 + 2]! + positions[f * 9 + 5]! + positions[f * 9 + 8]!) / 3,
    );
  const placed = faces.map((face) => ({
    point: middle(face),
    face,
    kind: rim.has(face) ? EDGE : FILL,
  }));
  // the least seen first within each kind, so where spacing leaves a choice, contacts go out of
  // view
  const seen = (face: number) => Math.round((visible?.[face] ?? 0) * SHADES);
  placed.sort((a, b) => a.kind - b.kind || seen(a.face) - seen(b.face) || a.point.z - b.point.z);
  candidates.push(...placed);

  // taken in turn, each kept unless one already kept is within the spacing (islands always kept)
  const grid = new Map<string, Vector3[]>();
  const cell = (p: Vector3) => [p.x, p.y, p.z].map((v) => Math.floor(v / spacing));
  const kept: typeof candidates = [];
  for (const candidate of candidates) {
    const [x, y, z] = cell(candidate.point) as [number, number, number];
    let near = false;
    for (let dx = -1; dx <= 1 && !near; dx++)
      for (let dy = -1; dy <= 1 && !near; dy++)
        for (let dz = -1; dz <= 1 && !near; dz++)
          near = !!grid
            .get(`${x + dx},${y + dy},${z + dz}`)
            ?.some((p) => p.distanceTo(candidate.point) < spacing);
    if (near && candidate.kind !== ISLAND) continue;
    kept.push(candidate);
    const k = `${x},${y},${z}`;
    grid.set(k, [...(grid.get(k) ?? []), candidate.point]);
  }

  balance(positions, kept, spacing, visible);

  // each contact's normal: its face's
  const normals = new Float32Array(kept.length * 3);
  kept.forEach(({ face }, i) => facing(positions, face).toArray(normals, i * 3));
  return {
    points: Float32Array.from(kept.flatMap(({ point }) => point.toArray())),
    normals,
    faces: Uint32Array.from(kept, ({ face }) => face),
    kinds: Uint8Array.from(kept, ({ kind }) => kind),
  };
}

/**
 * How far (mm) inside the outline of a raised model's contacts, seen from above, the middle of its
 * mass must be for it to stand (the nozzle pushes it about), checked every `LEVEL` (mm) up as it
 * prints, measured on cells `WEIGH` (mm) wide; how many contacts may be added to get it there, and
 * how far a face must face down (its normal's Z) to take one.
 */
const STEADY = 1;
const LEVEL = 1;
const WEIGH = 0.5;
const PROPS = 10;
const DOWN = 0.3;

/**
 * Contacts added to `kept` (on `positions`, raised off the plate) so the model stands on them as it
 * prints: from the bottom up, wherever the middle of the mass printed so far isn't `STEADY` inside
 * the outline of the contacts below, seen from above, one more on the downward face below reaching
 * furthest out that way (the least seen, by `visible`, where there's a choice), at least half
 * `spacing` (mm) from the rest (a small model has little room), up to `PROPS`. On the plate, it
 * stands on that already. The mass is of a closed solid (an open one leans towards its hole).
 */
function balance(
  positions: Float32Array,
  kept: { point: Vector3; face: number; kind: number }[],
  spacing: number,
  visible?: Float32Array,
) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis]!, positions[i + axis]!);
      high[axis] = Math.max(high[axis]!, positions[i + axis]!);
    }
  if (low[2]! < 0.01) return;

  // the model in cells, and the middle of its mass up to each level of them (x, y), bottom up
  const origin: Voxel.Grid["origin"] = [low[0]! - WEIGH, low[1]! - WEIGH, 0];
  const size = [0, 1, 2].map(
    (axis) => Math.ceil((high[axis]! - origin[axis]!) / WEIGH) + 1,
  ) as Voxel.Grid["size"];
  const [nx, ny, nz] = size;
  const cells = Voxel.solid(positions, { origin, size, step: WEIGH });
  const sums: [number, number, number][] = [];
  let [x, y, n] = [0, 0, 0];
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        if (cells[i + nx * (j + ny * k)]) [x, y, n] = [x + i, y + j, n + 1];
    sums.push([x, y, n]);
  }

  // where it could be held: each face facing down, by its middle
  const faces: { face: number; point: Vector3 }[] = [];
  for (let face = 0; face < positions.length / 9; face++) {
    if (facing(positions, face).z > -DOWN) continue;
    const p = face * 9;
    const point = new Vector3();
    for (let k = 0; k < 3; k++) point.add(new Vector3().fromArray(positions, p + k * 3));
    faces.push({ face, point: point.divideScalar(3) });
  }
  const seen = (face: number) => Math.round((visible?.[face] ?? 0) * SHADES);

  let added = 0;
  for (let top = low[2]! + LEVEL; top < high[2]! + LEVEL && added < PROPS; top += LEVEL) {
    const [sx, sy, count] = sums[Math.min(nz - 1, Math.floor(top / WEIGH))]!;
    if (!count) continue;
    const middle: [number, number] = [
      origin[0] + (sx / count + 0.5) * WEIGH,
      origin[1] + (sy / count + 0.5) * WEIGH,
    ];
    while (added < PROPS) {
      const below = kept.filter(({ point }) => point.z <= top);
      const { depth, way } = inside(
        below.map(({ point }) => [point.x, point.y]),
        middle,
      );
      if (depth >= STEADY) break;
      // the face below reaching out furthest past the middle that way, the least seen first (with
      // nothing below yet, the one nearest under the middle)
      const along = ({ point }: { point: Vector3 }) =>
        below.length
          ? (point.x - middle[0]) * way[0] + (point.y - middle[1]) * way[1]
          : -Math.hypot(point.x - middle[0], point.y - middle[1]);
      const best = faces
        .filter(
          (face) =>
            face.point.z <= top &&
            (!below.length || along(face) > STEADY) &&
            kept.every(({ point }) => point.distanceTo(face.point) >= spacing / 2),
        )
        .sort((a, b) => seen(a.face) - seen(b.face) || along(b) - along(a))[0];
      if (!best) break;
      kept.push({ point: best.point, face: best.face, kind: STAND });
      added++;
    }
  }
}

/**
 * How far (mm) `point` is inside the outline round `points` (their convex hull; negative outside),
 * and which way (a unit direction) the outline falls shortest of holding it: from the point to the
 * nearest edge when inside, away from it when outside.
 */
function inside(points: [number, number][], point: [number, number]) {
  // the hull, anticlockwise (Andrew's monotone chain)
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: number[], a: number[], b: number[]) =>
    (a[0]! - o[0]!) * (b[1]! - o[1]!) - (a[1]! - o[1]!) * (b[0]! - o[0]!);
  const chain = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length >= 2 && turn(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  const hull = sorted.length < 3 ? sorted : [...chain(sorted), ...chain([...sorted].reverse())];

  // the nearest point on its edges, and whether it's inside them all
  let [nearest, least, within] = [point, Infinity, hull.length >= 3];
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length]!;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.min(
      Math.max(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0),
      1,
    );
    const on: [number, number] = [a[0] + dx * t, a[1] + dy * t];
    const d = Math.hypot(point[0] - on[0], point[1] - on[1]);
    if (d < least) [nearest, least] = [on, d];
    if (turn(a, b, point) < 0) within = false;
  });
  const sign = within ? 1 : -1;
  const [wx, wy] = [(nearest[0] - point[0]) * sign, (nearest[1] - point[1]) * sign];
  const length = Math.hypot(wx, wy);
  return {
    depth: hull.length ? least * sign : -Infinity,
    way: (length > 1e-9 ? [wx / length, wy / length] : [1, 0]) as [number, number],
  };
}

/**
 * Which way `positions`' face `face` faces (out of the model).
 */
function facing(positions: Float32Array, face: number) {
  const p = face * 9;
  const corner = (k: number) =>
    new Vector3(positions[p + k * 3]!, positions[p + k * 3 + 1]!, positions[p + k * 3 + 2]!);
  const a = corner(1).sub(corner(0));
  return a.cross(corner(2).sub(corner(0))).normalize();
}

/**
 * Whether tips embed into the model (`fused`), stop a layer short under shallow interior
 * undersides (`selective`), or stop a layer short everywhere (`gapped`).
 */
export type Mode = "fused" | "selective" | "gapped";

/**
 * Tunable support settings, in mm and degrees:
 * - `spacing`: minimum distance between support contacts;
 * - `tip`: contact tip diameter;
 * - `gap`: tip contact style (see `Mode`);
 * - `sway`: how far (degrees) branches lean to merge with neighbours;
 * - `trunk`: maximum trunk diameter;
 * - `clearance`: gap branches keep from the model;
 * - `brim`: how much wider than each foot on the plate its brim is (0 for none).
 */
export type Settings = {
  spacing: number;
  tip: number;
  gap: Mode;
  sway: number;
  trunk: number;
  clearance: number;
  brim: number;
};

/**
 * Default support settings for a nozzle `nozzle` (mm) wide.
 */
export function defaults(nozzle: number): Settings {
  return {
    spacing: 3,
    tip: tip(nozzle),
    gap: "fused",
    sway: 35,
    trunk: 4,
    clearance: 0.6,
    brim: 3,
  };
}

/**
 * Default contact tip width (mm) for a nozzle `nozzle` (mm) wide: a quarter wider than the nozzle
 * (at least 0.3mm), rounded to 0.05mm.
 */
export function tip(nozzle: number) {
  return Math.max(0.3, Math.round(nozzle * 1.25 * 20) / 20);
}

/**
 * How a head is shaped, in mm: `tip` (the contact's width), `pin` (the shaft's), `cone` (from tip
 * to pin) and `length` (of the pin, before a branch takes over), `embed` (how far the tip sinks
 * into the model, so it sticks) and `square` (how far it comes straight off the surface before
 * turning to its axis, so its end sits flat on a slope).
 */
type Head = {
  tip: number;
  pin: number;
  cone: number;
  length: number;
  embed: number;
  square: number;
};

/**
 * A head sized for a nozzle `nozzle` (mm) wide and optional `width` (mm) tip: the tip defaults to
 * a quarter wider than the nozzle (at least 0.3mm), the pin to four times the nozzle (or 1.6× the
 * tip so the cone always widens). The cone is long enough that the pin starts clear of the surface
 * it leaves, or no head with a wide pin would ever fit.
 */
export function sized(nozzle: number, width = tip(nozzle)): Head {
  const pin = Math.max(nozzle * 4, width * 1.6);
  return {
    tip: width,
    pin,
    cone: Math.max(0.8, pin / 2),
    length: 2,
    embed: 0.1,
    square: 0.15,
  };
}

/**
 * How far (degrees) a head may lean from straight down, so it prints without support of its own,
 * and the steepest slope from horizontal that takes a selective tip gap.
 */
const LEAN = 50;
const SHALLOW = Math.cos((25 * Math.PI) / 180);

/**
 * How finely (mm) a head is checked along its length against the model, how far (mm) from its
 * contact it's left unchecked (as it leaves the surface there), how many slanting ways round it
 * tries, and how far (mm) it may run on one to reach somewhere a branch can get down from.
 */
const SAMPLE = 0.1;
const LEAVE = 0.5;
const FAN = 16;
const REACH = 6;

/**
 * A head: from inside the model (or a layer below it when gapped: `inside`), square off the
 * surface (`out`), widening to its pin (`cone`), down the pin to where its branch takes over
 * (`end`).
 */
type Shape = { inside: Vector3; out: Vector3; cone: Vector3; end: Vector3 };

/**
 * The heads for `found` contacts, shaped as `head`, each ending where a branch can get down to the
 * plate (asked of `map`) and clear of the model (`gap`: how far a point is from it); with which
 * contacts couldn't be reached (`missed`) and which were intentionally gapped (`gapped`).
 *
 * Of the ways a head could point (the surface's normal, straight down, or slanting out a fan, each
 * within `LEAN` of straight down), the normal is taken if it gets there within a head's usual
 * length, else the one that gets there soonest, up to `REACH`; its pin then runs on to the usual
 * length where it can, so there's enough of it to cut.
 */
function heads(
  found: Contacts,
  head: Head,
  gap: Probe,
  map: Chart,
  layer = 0,
  mode: Mode = "fused",
) {
  const down = new Vector3(0, 0, -1);
  const limit = (LEAN * Math.PI) / 180;
  const [tip, pin] = [head.tip / 2, head.pin / 2];
  const usual = head.cone + head.length;
  const shapes: Shape[] = [];
  const missed: number[] = [];
  const gapped: Vector3[] = [];

  // the ways to try after the normal: straight down, then the fan, steeper and gentler
  const ways = [down];
  for (const tilt of [limit, limit * 0.6])
    for (let k = 0; k < FAN; k++) {
      const angle = (k / FAN) * Math.PI * 2;
      ways.push(
        new Vector3(
          Math.sin(tilt) * Math.cos(angle),
          Math.sin(tilt) * Math.sin(angle),
          -Math.cos(tilt),
        ),
      );
    }

  /**
   * How far along `axis` from `out` (off the contact at `point`) a head first ends where a branch
   * can get down, clear of the model all the way (but for where it leaves the surface: within
   * `LEAVE` of the contact, or of its own width, where the contact itself is always that close),
   * within `most`; or nothing.
   */
  const run = (point: Vector3, out: Vector3, axis: Vector3, most: number) => {
    for (let s = 0; s <= most; s += SAMPLE) {
      const at = out.clone().addScaledVector(axis, s);
      if (at.z < 0) return;
      const r = s < head.cone ? tip + ((pin - tip) * s) / head.cone : pin;
      if (at.distanceTo(point) >= Math.max(LEAVE, r) && gap(at) < r) return;
      if (s >= head.cone && map.open(at, pin)) return s;
    }
  };

  for (let i = 0; i < found.kinds.length; i++) {
    const point = new Vector3().fromArray(found.points, i * 3);
    const normal = new Vector3().fromArray(found.normals, i * 3);
    const kind = found.kinds[i]!;
    const spaced =
      layer > 0 &&
      (mode === "gapped" ||
        (mode === "selective" && kind !== ISLAND && kind !== EDGE && -normal.z >= SHALLOW));
    const start = spaced ? point.clone().setZ(Math.max(0, point.z - layer)) : point;
    const out = start.clone().addScaledVector(normal, head.square);
    // the normal, leaned towards straight down if it's further off than a head may lean
    let axis = normal.clone();
    if (axis.angleTo(down) > limit) {
      const across = new Vector3().crossVectors(down, axis).normalize();
      axis = down.clone().applyAxisAngle(across.lengthSq() ? across : new Vector3(1, 0, 0), limit);
    }
    let reached = run(point, out, axis, usual);
    if (reached === undefined)
      for (const way of ways) {
        const s = run(point, out, way, reached ?? REACH);
        if (s !== undefined && (reached === undefined || s < reached)) [axis, reached] = [way, s];
      }
    if (reached === undefined) {
      missed.push(i);
      continue;
    }
    // the pin on to the usual length, while it's clear and a branch can still get down
    let length = reached;
    for (let t = reached + SAMPLE; t <= usual; t += SAMPLE) {
      const at = out.clone().addScaledVector(axis, t);
      if (at.z < 0 || gap(at) < pin || !map.open(at, pin)) break;
      length = t;
    }
    if (spaced) gapped.push(point);
    shapes.push({
      inside: spaced ? start : point.clone().addScaledVector(normal, -head.embed),
      out,
      cone: out.clone().addScaledVector(axis, head.cone),
      end: out.clone().addScaledVector(axis, length),
    });
  }
  return { shapes, missed, unreached: missed.length, gapped };
}

/**
 * Heads gathered into groups, each with a crown its heads run to, from where one trunk goes down
 * (see `route`): close heads share a crown, so their tips meet in one blob just under the model
 * and a single stiff trunk carries them. Highest first, a head takes in the nearest others within
 * `GROUP` (across) while the crown (under their middle, as high as each can reach it leaning no
 * more than `LEAN`) is somewhere a branch can get down from, no more than `LINK` from any of them,
 * and each one's way to it stays clear of the model (`gap`). A head with no one to share with is
 * its own crown.
 */
function gather(shapes: Shape[], head: Head, gap: Probe, map: Chart) {
  const pin = head.pin / 2;
  const slope = Math.tan((LEAN * Math.PI) / 180);
  const taken = new Uint8Array(shapes.length);
  const groups: Group[] = [];
  const ends = shapes.map(({ end }) => end);
  const across = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.y - b.y);

  /**
   * The crown for `members`, if they can share one: under their middle, as high as each reaches it
   * within the lean, where a branch can get down, each one's way there clear of the model.
   */
  const crown = (members: number[]) => {
    const middle = members
      .reduce((sum, k) => sum.add(ends[k]!), new Vector3())
      .divideScalar(members.length);
    middle.z = Math.min(...members.map((k) => ends[k]!.z - across(ends[k]!, middle) / slope));
    if (middle.z < 0 || !map.open(middle, pin)) return;
    for (const k of members) {
      const way = middle.clone().sub(ends[k]!);
      if (way.length() > LINK) return;
      for (let s = SAMPLE; s < way.length(); s += SAMPLE)
        if (gap(ends[k]!.clone().addScaledVector(way, s / way.length())) < pin) return;
    }
    return middle;
  };

  const order = [...ends.keys()];
  for (const i of [...order].sort((a, b) => ends[b]!.z - ends[a]!.z)) {
    if (taken[i]) continue;
    const members = [i];
    let top = ends[i]!.clone();
    const near = order
      .filter((j) => !taken[j] && j !== i && across(ends[j]!, ends[i]!) < GROUP)
      .sort((a, b) => across(ends[a]!, ends[i]!) - across(ends[b]!, ends[i]!));
    for (const j of near) {
      const shared = crown([...members, j]);
      if (!shared) continue;
      members.push(j);
      top = shared;
    }
    for (const k of members) taken[k] = 1;
    groups.push({ crown: top, members });
  }
  return groups;
}

/**
 * Heads sharing a trunk: the crown they run to, and which they are (see `gather`).
 */
type Group = { crown: Vector3; members: number[] };

/**
 * How far apart (mm, across) heads may be and still share a crown, and how far (mm) any may run
 * to it (so the fine part stays a tip, never a tendril).
 */
const GROUP = 5;
const LINK = 3;

/**
 * How many of the `found` contacts on `positions` (`tree` if it's at hand) no head shaped as
 * `head` could bring down to the plate: all judging an orientation needs, without routing or
 * building anything, so the chart is only worked out for the pin, all heads ask it about.
 */
export function unreached(
  positions: Float32Array,
  found: Contacts,
  head: Head,
  clearance = TREE.clearance,
  trunk = TREE.trunk,
  tree = Mesh.tree(positions),
) {
  const map = chart(positions, head, clearance, trunk, [head.pin / 2]);
  return heads(found, head, probe(tree), map).unreached;
}

/**
 * How branches run by default: `clearance` (mm) the gap kept from the model, `trunk` (mm) the
 * widest a branch grows, and `growth` (degrees) how fast it widens going down (0.05mm a mm).
 */
const TREE = { clearance: 0.6, trunk: 4, growth: 3 };

/**
 * How branches are routed: clearance from the model (mm), max trunk diameter (mm), and lean
 * towards neighbours (degrees).
 */
type Routing = { clearance: number; trunk: number; sway: number };

/**
 * The branch widths (mm, radius) the chart is worked out for: from a pin's to a trunk's, every
 * `BAND` (a branch is checked at the next up, so it's never held to much more room than it needs).
 */
function widths(head: Head, trunk: number) {
  const list = [head.pin / 2];
  const max = Math.max(head.pin / 2, trunk / 2);
  while (list.at(-1)! < max) list.push(Math.min(list.at(-1)! + BAND, max));
  return list;
}

/**
 * How far apart (mm, radius) the chart's widths are.
 */
const BAND = 0.25;

/**
 * How many rescue passes are tried for islands left floating after the first build, and how far
 * (mm) a direct rescue pillar may drop onto the model or plate when trapped.
 */
const RESCUES = 2;
const PILLAR = 15;

/**
 * The supports for the model `positions` (as it prints) at its `found` contacts: heads shaped as
 * `head`, branches routed from them down to the plate (or, where `visible` says a spot's out of
 * view, a short drop onto the model; see `landing`), a brim round their feet, and up to `RESCUES`
 * rescue passes for any islands the layer check (`slice`) still finds floating. Returns their
 * surface (a triangle soup: tips and cones as tubes, trunks and pins fused), and counts of plate
 * feet (`feet`), model landings (`landed`), rescued islands (`rescued`), and any still `floating`.
 */
export function build(
  positions: Float32Array,
  found: Contacts,
  head: Head,
  settings: Pick<Settings, "gap" | "sway" | "trunk" | "clearance" | "brim">,
  slice: Slice.Settings,
  visible?: Float32Array,
) {
  const model = Mesh.tree(positions);
  const gap = probe(model);
  const routing: Routing = {
    clearance: settings.clearance,
    trunk: settings.trunk,
    sway: settings.sway,
  };
  const map = chart(positions, head, routing.clearance, routing.trunk);
  const rest = visible && landing(positions, model, gap, head, visible);

  /**
   * Builds a brim disc round `foot` (radius `radius` mm) on the plate, kept `MARGIN` off the model.
   */
  const disc = (foot: Vector3, radius: number) => {
    if (settings.brim <= 0 || foot.z > 0) return;
    const wide = Math.max(radius + settings.brim, PAD / 2);
    const r = Math.min(wide, gap(foot.clone().setZ(BRIMMED / 2)) - MARGIN);
    if (r > radius) return tube([foot, foot.clone().setZ(BRIMMED)], [r, r]);
  };

  /**
   * Routes `shapes` through the chart, fuses trunks and pins, and appends tips, trunks and brims.
   */
  const attach = (shapes: Shape[], out: Float32Array[]) => {
    if (!shapes.length) return { feet: 0, landed: 0 };
    const groups = gather(shapes, head, gap, map);
    const routed = route(gap, map, groups, head, routing, rest);
    const pins = groups.flatMap(({ crown, members }) =>
      members.map((k) => {
        const { cone, end } = shapes[k]!;
        const path = end.distanceTo(crown) > 1e-6 ? [cone, end, crown] : [cone, end];
        return { path, radii: path.map(() => head.pin / 2) };
      }),
    );
    for (const { inside, out: off, cone } of [...shapes, ...routed.landed])
      out.push(tube([inside, off, cone], [head.tip / 2, head.tip / 2, head.pin / 2]));
    out.push(fuse([...routed.branches, ...pins], head.pin / FINENESS));
    for (const { path, radii } of routed.branches) {
      const brim = disc(path.at(-1)!, radii.at(-1)!);
      if (brim) out.push(brim);
    }
    return { feet: routed.feet, landed: routed.landed.length };
  };

  const pieces: Float32Array[] = [];
  const made = heads(found, head, gap, map, slice.height, settings.gap);
  let { feet, landed } = attach(made.shapes, pieces);
  let rescued = 0;

  /**
   * Islands still starting in mid-air on `positions` plus `pieces`, ignoring spots sitting right
   * over an intentionally gapped tip.
   */
  const drift = Math.max(head.tip, slice.width) * 2;
  const check = () => {
    const combined = pieces.length ? Mesh.join([positions, ...pieces]) : positions;
    const raw = Slice.measure(combined, slice).islands;
    const left: Vector3[] = [];
    for (let i = 0; i < raw.length; i += 3) {
      const p = new Vector3(raw[i]!, raw[i + 1]!, raw[i + 2]!);
      const intentional = made.gapped.some(
        (g) =>
          Math.hypot(p.x - g.x, p.y - g.y) <= drift &&
          p.z >= g.z - slice.height &&
          p.z <= g.z + slice.height * 3,
      );
      if (!intentional) left.push(p);
    }
    return left;
  };

  // rescue passes: snap each floating island to the model and add a fused branch (or a direct
  // pillar onto the model/plate below if no branch can reach the chart)
  const tried: Vector3[] = [];
  let floating = check();
  for (let pass = 0; pass < RESCUES && floating.length; pass++) {
    const points: number[] = [];
    const normals: number[] = [];
    const faces: number[] = [];
    const kinds: number[] = [];
    for (const island of floating) {
      if (tried.some((seen) => seen.distanceTo(island) < head.tip)) continue;
      tried.push(island);
      const hit = model.closestPointToPoint(island);
      if (!hit || hit.distance > 1.5) continue;
      const face = Mesh.face(model, hit.faceIndex);
      const normal = facing(positions, face);
      if (normal.z > -0.1) normal.set(0, 0, -1);
      points.push(hit.point.x, hit.point.y, hit.point.z);
      normals.push(normal.x, normal.y, normal.z);
      faces.push(face);
      kinds.push(ISLAND);
    }
    if (!kinds.length) break;

    const batch: Contacts = {
      points: new Float32Array(points),
      normals: new Float32Array(normals),
      faces: new Uint32Array(faces),
      kinds: new Uint8Array(kinds),
    };
    const extra = heads(batch, head, gap, map, slice.height, "fused");
    let added = 0;
    if (extra.shapes.length) {
      const joined = attach(extra.shapes, pieces);
      feet += joined.feet;
      landed += joined.landed;
      added += extra.shapes.length;
    }
    // anything still unreached by the chart gets a direct rescue pillar straight down (or slanted
    // within LEAN) onto the plate or an upward model surface below
    for (const index of extra.missed) {
      const point = new Vector3().fromArray(batch.points, index * 3);
      const normal = new Vector3().fromArray(batch.normals, index * 3);
      const built = pillar(point, normal, positions, model, gap, head);
      if (!built) continue;
      pieces.push(built.surface);
      if (built.foot) {
        feet++;
        const brim = disc(built.foot, built.radius);
        if (brim) pieces.push(brim);
      } else landed++;
      added++;
    }
    if (!added) break;
    rescued += added;
    floating = check();
  }

  return { positions: Mesh.join(pieces), feet, landed, rescued, floating: floating.length };
}

/**
 * A direct rescue pillar for a trapped island at `point` (outward `normal`): casts downward rays
 * (straight down, then a fan within `LEAN`) to find the shortest clear drop onto the plate or an
 * upward surface of `positions`, returning a fused tube (with a tip at each model end).
 */
function pillar(
  point: Vector3,
  normal: Vector3,
  positions: Float32Array,
  model: Model,
  gap: Probe,
  head: Head,
) {
  const limit = (LEAN * Math.PI) / 180;
  const up = Math.cos(limit);
  const [tip, pin] = [head.tip / 2, head.pin / 2];
  const ways = [new Vector3(0, 0, -1)];
  for (const tilt of [limit * 0.5, limit])
    for (let k = 0; k < FAN; k++) {
      const angle = (k / FAN) * Math.PI * 2;
      ways.push(
        new Vector3(
          Math.sin(tilt) * Math.cos(angle),
          Math.sin(tilt) * Math.sin(angle),
          -Math.cos(tilt),
        ),
      );
    }

  const ray = new Ray();
  type Drop = { length: number; end: Vector3; land: Vector3 | undefined; way: Vector3 };
  // the shortest drop clear of the model at the width it's built, or failing that, one clear only
  // at the tip's width (it clips the model, but holds the island)
  let best: Drop | undefined;
  let narrow: Drop | undefined;
  for (const way of ways) {
    ray.origin.copy(point).addScaledVector(way, 0.05);
    ray.direction.copy(way);
    const hit = model.raycastFirst(ray, DoubleSide, 0, PILLAR);
    let end: Vector3;
    let land: Vector3 | undefined;
    let length: number;
    if (hit) {
      if (hit.faceIndex == null) continue;
      const face = Mesh.face(model, hit.faceIndex);
      land = facing(positions, face);
      if (land.z < up * 0.5) continue;
      end = hit.point.clone();
      length = hit.distance + 0.05;
    } else {
      length = -point.z / way.z;
      if (length <= 0 || length > PILLAR) continue;
      end = point.clone().addScaledVector(way, length).setZ(0);
    }
    if (best && length >= best.length) continue;
    // its width along it: a peg widening from its tip; a longer drop a pin, coning down to a tip
    // at each model end
    const peg = length <= (head.square + head.cone) * 2;
    const coned = (d: number) =>
      tip + (pin - tip) * Math.min(1, Math.max(0, d - head.square) / head.cone);
    const width = (s: number) =>
      peg
        ? tip + ((land ? tip : pin) - tip) * (s / length)
        : Math.min(coned(s), land ? coned(length - s) : pin);
    // whether it's clear of the model at `radius` (mm) along it, but for where it leaves either end
    const clear = (radius: (s: number) => number) => {
      for (let s = LEAVE; s < length - LEAVE; s += SAMPLE) {
        const r = radius(s);
        if (s < r || (land && length - s < r)) continue;
        if (gap(point.clone().addScaledVector(way, s)) < r) return false;
      }
      return true;
    };
    const drop = { length, end, land, way };
    if (clear(width)) best = drop;
    else if ((!narrow || length < narrow.length) && clear(() => tip)) narrow = drop;
  }
  best ??= narrow;
  if (!best) return;

  const inside = point.clone().addScaledVector(normal, -head.embed);
  // short gap: a straight solid peg
  if (best.length <= (head.square + head.cone) * 2) {
    const end = best.land ? best.end.clone().addScaledVector(best.land, -head.embed) : best.end;
    const radius = best.land ? tip : pin;
    return {
      surface: tube([inside, end], [tip, radius]),
      foot: best.land ? undefined : best.end,
      radius,
    };
  }
  // longer drop: tip -> cone -> pin -> (inverted cone + tip on model, or foot on plate)
  const out = point.clone().addScaledVector(normal, head.square);
  const cone = out.clone().addScaledVector(best.way, head.cone);
  if (best.land) {
    const landInside = best.end.clone().addScaledVector(best.land, -head.embed);
    const landOut = best.end.clone().addScaledVector(best.land, head.square);
    const landCone = landOut.clone().addScaledVector(best.way, -head.cone);
    return {
      surface: tube(
        [inside, out, cone, landCone, landOut, landInside],
        [tip, tip, pin, pin, tip, tip],
      ),
      radius: pin,
    };
  }
  return {
    surface: tube([inside, out, cone, best.end], [tip, tip, pin, pin]),
    foot: best.end,
    radius: pin,
  };
}

/**
 * A brim round the feet on the plate: how thick (mm, two layers), and how far (mm) it keeps off
 * the model, so it peels off with the supports.
 */
const BRIMMED = 0.2;
const MARGIN = 0.6;

/**
 * How far a point is from the model (mm).
 */
type Probe = ReturnType<typeof probe>;

/**
 * How far a point is from the model, through a tree of its triangles (`model`).
 */
function probe(model: Model) {
  return (point: Vector3) => model.closestPointToPoint(point)?.distance ?? Infinity;
}

/**
 * The model's triangles in a tree, for finding the nearest.
 */
type Model = ReturnType<typeof Mesh.tree>;

/**
 * Where a branch may come down onto the model rather than the plate, only out of view: within
 * `LAND` (mm) under the tips it carries, from no more than `DROP` (mm) above the model, onto a
 * spot seen less than `HIDDEN` (0 to 1) facing up within `LEAN`. It comes down on a tip upside
 * down, so as everywhere only a tip touches the model.
 */
const LAND = 8;
const DROP = 3;
const HIDDEN = 0.25;

/**
 * The tip (a head's shape, upside down) a branch at `from` would come down onto the model
 * (`positions`, in a tree as `model`, how far a point is from it `gap`) on, if it may (see `LAND`):
 * onto the nearest spot, if it's out of view (by `visible`, 0 to 1 a face), facing up, below, and
 * the way down to it is clear.
 */
function landing(
  positions: Float32Array,
  model: Model,
  gap: Probe,
  head: Head,
  visible: Float32Array,
) {
  const up = Math.cos((LEAN * Math.PI) / 180);
  return (from: Vector3): Shape | undefined => {
    const hit = model.closestPointToPoint(from);
    if (!hit) return;
    const face = Mesh.face(model, hit.faceIndex);
    const normal = facing(positions, face);
    if ((visible[face] ?? 1) >= HIDDEN || normal.z < up) return;
    const out = hit.point.clone().addScaledVector(normal, head.square);
    const cone = out.clone().addScaledVector(normal, head.cone);
    const way = from.clone().sub(cone);
    const length = way.length();
    if (way.z < length * up) return;
    for (let s = 0; s < length; s += SAMPLE)
      if (gap(cone.clone().addScaledVector(way, s / length)) < head.pin / 2) return;
    return { inside: hit.point.clone().addScaledVector(normal, -head.embed), out, cone, end: cone };
  };
}

/**
 * Where branches can get down to the plate from (see `chart`).
 */
type Chart = ReturnType<typeof chart>;

/**
 * The chart's cells (mm, each way): branches step down one a level, and over at most one, so they
 * lean 45° along a side and 55° across a corner. And how far round the model (mm) it reaches.
 */
const CELL = 0.4;
const SPREAD = 12;

/**
 * Where a branch of each of `widths` (mm, radius) can get down to the plate from, past the model
 * (`positions`, as it prints), as Cura's tree support works it out (its avoidance): a grid of
 * `CELL` cells round the model, each cell's distance from the model (inside it, or its surface
 * passing through, is none), then from the plate up, a cell is reachable for a width if it's
 * `clearance` (mm) clear of the model and one cell either way of a reachable cell on the level
 * below. A branch kept on reachable cells can always get down, and never touches the model.
 * `open` asks whether a point is reachable for a branch `r` wide. Worked out for `bands` (by
 * default every width from a pin's to a trunk's, see `widths`).
 */
function chart(
  positions: Float32Array,
  head: Head,
  clearance: number,
  trunk: number,
  bands = widths(head, trunk),
) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis]!, positions[i + axis]!);
      high[axis] = Math.max(high[axis]!, positions[i + axis]!);
    }
  const origin: Voxel.Grid["origin"] = [low[0]! - SPREAD, low[1]! - SPREAD, 0];
  const size: Voxel.Grid["size"] = [
    Math.ceil((high[0]! - low[0]! + SPREAD * 2) / CELL),
    Math.ceil((high[1]! - low[1]! + SPREAD * 2) / CELL),
    Math.ceil(high[2]! / CELL) + 2,
  ];
  const [nx, ny, nz] = size;
  const index = (x: number, y: number, z: number) => x + nx * (y + ny * z);
  const cell = (value: number, axis: number) => Math.floor((value - origin[axis]!) / CELL);

  // the model: inside it, and every cell its surface passes through (so thin parts, a cloak's
  // edge, block too), by its corners and the middles of its edges
  const solid = Voxel.solid(positions, { origin, size, step: CELL });
  const mark = (x: number, y: number, z: number) => {
    const [i, j, k] = [cell(x, 0), cell(y, 1), cell(z, 2)];
    if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) solid[index(i, j, k)] = 1;
  };
  for (let p = 0; p < positions.length; p += 9)
    for (let a = 0; a < 3; a++) {
      const [u, v] = [p + a * 3, p + ((a + 1) % 3) * 3];
      mark(positions[u]!, positions[u + 1]!, positions[u + 2]!);
      mark(
        (positions[u]! + positions[v]!) / 2,
        (positions[u + 1]! + positions[v + 1]!) / 2,
        (positions[u + 2]! + positions[v + 2]!) / 2,
      );
    }
  const far = distance(solid, size);

  // how many cells each is above the model (up to 255; 255 too if it's not), worked out only
  // when first asked (routing asks; judging doesn't)
  let drop: Uint8Array | undefined;
  const drops = () => {
    if (drop) return drop;
    drop = new Uint8Array(nx * ny * nz).fill(255);
    for (let z = 1; z < nz; z++)
      for (let c = nx * ny * z; c < nx * ny * (z + 1); c++)
        drop[c] = solid[c - nx * ny] ? 1 : Math.min(255, drop[c - nx * ny]! + 1);
    return drop;
  };

  // per width, from the plate up: reachable if clear enough, over a reachable cell below
  const maps = bands.map((width) => {
    const room = (width + clearance) / CELL;
    const reach = new Uint8Array(nx * ny * nz);
    for (let z = 0; z < nz; z++)
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) {
          const c = index(x, y, z);
          if (far[c]! < room) continue;
          if (z === 0) {
            reach[c] = 1;
            continue;
          }
          search: for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const [i, j] = [x + dx, y + dy];
              if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
              if (reach[index(i, j, z - 1)]) {
                reach[c] = 1;
                break search;
              }
            }
        }
    return reach;
  });

  /**
   * The widest of the chart's widths a branch `r` wide is checked at (the next up).
   */
  const band = (r: number) => {
    const b = bands.findIndex((width) => width >= r - 1e-6);
    return b < 0 ? maps.length - 1 : b;
  };

  /**
   * Whether a branch `r` wide at `point` (on the chart's `level`, its height's unless given) can
   * get down to the plate from there: on it or below, yes; beyond the chart round the model,
   * nothing's in the way.
   */
  const open = (point: Vector3, r: number, level = Math.floor(point.z / CELL)) => {
    const [x, y] = [cell(point.x, 0), cell(point.y, 1)];
    if (level < 0 || x < 0 || y < 0 || x >= nx || y >= ny) return true;
    return !!maps[band(r)]![index(x, y, Math.min(level, nz - 1))];
  };

  /**
   * One level of the chart for a branch `r` wide: which of its cells (x + y across) it can get
   * down from.
   */
  const layer = (r: number, level: number) =>
    maps[band(r)]!.subarray(
      nx * ny * Math.min(level, nz - 1),
      nx * ny * (Math.min(level, nz - 1) + 1),
    );

  /**
   * Where a cell's middle is (mm), along `axis`.
   */
  const middle = (n: number, axis: number) => origin[axis]! + (n + 0.5) * CELL;

  /**
   * How far (mm) cell `i`, `j` on `level` is above the model (far if it's not).
   */
  const above = (i: number, j: number, level: number) =>
    drops()[index(i, j, Math.min(level, nz - 1))]! * CELL;

  return { open, layer, cell, middle, above, across: [nx, ny] as const };
}

/**
 * How far (cells) each cell of a grid `size` is from the nearest `solid` one, nearly: a chamfer
 * distance, a pass forwards and one back over the grid, each cell taking the least of its
 * neighbours' (all 26) plus the step to them. Worked on a copy padded a cell all round, so no
 * neighbour falls off the edge.
 */
function distance(solid: Uint8Array, [nx, ny, nz]: Voxel.Grid["size"]) {
  const [px, py, pz] = [nx + 2, ny + 2, nz + 2];
  const far = new Float32Array(px * py * pz).fill(Infinity);
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        if (solid[x + nx * (y + ny * z)]) far[x + 1 + px * (y + 1 + py * (z + 1))] = 0;
  // the neighbours earlier in the grid's order (later ones are their mirror), as steps through
  // the padded grid, and how far each is
  const offsets: number[] = [];
  const steps: number[] = [];
  for (let dz = -1; dz <= 1; dz++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (dz < 0 || (dz === 0 && dy < 0) || (dz === 0 && dy === 0 && dx < 0)) {
          offsets.push(dx + px * (dy + py * dz));
          steps.push(Math.hypot(dx, dy, dz));
        }
  const sweep = (sign: number) => {
    for (let k = 0; k < nz; k++) {
      const z = sign > 0 ? k + 1 : nz - k;
      for (let j = 0; j < ny; j++) {
        const y = sign > 0 ? j + 1 : ny - j;
        for (let i = 0; i < nx; i++) {
          const c = (sign > 0 ? i + 1 : nx - i) + px * (y + py * z);
          let least = far[c]!;
          if (!least) continue;
          for (let n = 0; n < offsets.length; n++) {
            const through = far[c + offsets[n]! * sign]! + steps[n]!;
            if (through < least) least = through;
          }
          far[c] = least;
        }
      }
    }
  };
  sweep(1);
  sweep(-1);
  // back to the grid's own size
  const result = new Float32Array(nx * ny * nz);
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        result[x + nx * (y + ny * z)] = far[x + 1 + px * (y + 1 + py * (z + 1))]!;
  return result;
}

/**
 * How branches grow (see `route`): how wide (mm, radius) one starts under its crown, and how far
 * (mm, across) it may stray from where it starts.
 */
const STEM = 0.8;
const STRAY = 14;

/**
 * A foot on the plate: a collar `COLLAR` times wider over its last `NECK` (mm), where a trunk
 * would otherwise snap, and a pad at least `PAD` (mm) across.
 */
const COLLAR = 1.6;
const NECK = 2;
const PAD = 8;

/**
 * Where a branch could be on one level of the chart: a box of cells (`x`, `y` its corner, `w` by
 * `h`), each 1 if it could be there.
 */
type Area = { x: number; y: number; w: number; h: number; cells: Uint8Array };

/**
 * An area of just cell `i`, `j`.
 */
const dot = (i: number, j: number): Area => ({ x: i, y: j, w: 1, h: 1, cells: Uint8Array.of(1) });

/**
 * A stretch of branch between joins: from its `start` level down, where it could be on each level
 * (`areas`), how wide it is there (`radii`) and should have started (`stem`, where there was no
 * room), what it keeps near (`anchor`, in cells), the stretches that joined to start it (`from`),
 * its crown if it starts at one, how high its highest tip is (`top`), the tip it comes down on
 * the model with if it does (`landed`), and how far (cells) it's come
 * towards spreading again (`slack`).
 */
type Stretch = {
  start: number;
  areas: Area[];
  radii: number[];
  stem: number;
  anchor: [number, number];
  from: Stretch[];
  crown?: Vector3;
  top: number;
  landed?: Shape;
  slack: number;
};

/**
 * A trunk from each of `groups`' crowns down to the plate, never touching the model (`gap`: how
 * far a point is from it), grown as reachable areas then placed bottom-up.
 *
 * Going down a level of the chart (`map`) at a time, each carries the area it could be in, not a
 * point: spreading a cell as often as leaning `routing.sway` allows (every level only when it
 * must, to get round the model), kept to where it can get down from and within `STRAY` of where
 * it started.
 * Where two areas meet they join, one area (where both could be) from there on, as wide as both
 * together (by cross-section). Each widens by `TREE.growth` going down, where there's room. Only
 * then is each placed, from the plate up: each level straight over the one below where its area
 * allows, so trunks stand straight and branches lean only near their tips. Each way is then
 * smoothed (see `relax`), each foot first given a collar. Where it may (`rest`, see `landing`), a
 * branch a short drop above a hidden spot on the model comes down there instead.
 */
function route(
  gap: Probe,
  map: Chart,
  groups: Group[],
  head: Head,
  routing: Routing,
  rest?: (from: Vector3) => Shape | undefined,
) {
  const [nx, ny] = map.across;
  const sway = Math.tan((routing.sway * Math.PI) / 180);
  const widen = Math.tan((TREE.growth * Math.PI) / 180) * CELL;
  const max = Math.max(head.pin / 2, routing.trunk / 2);
  const stem = Math.min(max, STEM);
  const stray = (STRAY / CELL) ** 2;

  /**
   * The cells of a box (`x`, `y`, `w` by `h`, kept to the grid) passing `test`, as an area just big
   * enough, or nothing if none do.
   */
  const select = (
    x: number,
    y: number,
    w: number,
    h: number,
    test: (i: number, j: number) => boolean,
  ): Area | undefined => {
    const hits: number[] = [];
    let [lx, ly, hx, hy] = [nx, ny, -1, -1];
    for (let j = Math.max(0, y); j < Math.min(ny, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(nx, x + w); i++) {
        if (!test(i, j)) continue;
        hits.push(i, j);
        [lx, ly, hx, hy] = [Math.min(lx, i), Math.min(ly, j), Math.max(hx, i), Math.max(hy, j)];
      }
    if (!hits.length) return;
    const area = { x: lx, y: ly, w: hx - lx + 1, h: hy - ly + 1, cells: new Uint8Array(0) };
    area.cells = new Uint8Array(area.w * area.h);
    for (let k = 0; k < hits.length; k += 2)
      area.cells[hits[k]! - lx + area.w * (hits[k + 1]! - ly)] = 1;
    return area;
  };

  /**
   * Whether cell `i`, `j` is in `area`.
   */
  const has = (area: Area, i: number, j: number) => {
    const [u, v] = [i - area.x, j - area.y];
    return u >= 0 && v >= 0 && u < area.w && v < area.h && area.cells[u + area.w * v] === 1;
  };

  /**
   * `area` spread a cell each way (across a corner too).
   */
  const spread = (area: Area) =>
    select(area.x - 1, area.y - 1, area.w + 2, area.h + 2, (i, j) => {
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) if (has(area, i + di, j + dj)) return true;
      return false;
    })!;

  /**
   * The middle of `area` (cells).
   */
  const centre = (area: Area): [number, number] => {
    let [x, y, n] = [0, 0, 0];
    for (let v = 0; v < area.h; v++)
      for (let u = 0; u < area.w; u++)
        if (area.cells[u + area.w * v]) [x, y, n] = [x + area.x + u, y + area.y + v, n + 1];
    return [x / n, y / n];
  };

  /**
   * `stretch` down to `level`: spread if it's leant far enough, wider if there's room (as wide as
   * it would be had there always been, so one started narrow catches up), kept near
   * its anchor; failing that, spreading or staying as wide; and if it must, straying (it's then
   * kept near where it's gone). The chart promises it can always do the last.
   */
  const step = (stretch: Stretch, level: number) => {
    const last = stretch.areas.at(-1)!;
    const radius = stretch.radii.at(-1)!;
    const due = stretch.stem + widen * stretch.areas.length;
    const wider = Math.min(max, Math.max(radius + widen, due));
    stretch.slack += sway;
    const leaning = stretch.slack >= 1;
    if (leaning) stretch.slack--;
    const out = spread(last);
    const [ax, ay] = stretch.anchor;
    const tries: [number, boolean, boolean][] = [
      [wider, leaning, true],
      [wider, true, true],
      [radius, leaning, true],
      [radius, true, true],
      [radius, true, false],
    ];
    for (const [r, wide, near] of tries) {
      const floor = map.layer(r, level);
      const from = wide ? out : last;
      const next = select(
        from.x,
        from.y,
        from.w,
        from.h,
        (i, j) =>
          has(from, i, j) &&
          floor[i + nx * j] === 1 &&
          (!near || (i - ax) ** 2 + (j - ay) ** 2 <= stray),
      );
      if (!next) continue;
      if (!near) stretch.anchor = centre(next);
      stretch.areas.push(next);
      stretch.radii.push(r);
      return;
    }
  };

  /**
   * `a` and `b` joined on `level`, if their areas meet: where both could be, as wide as both
   * together (or, where there's no room for that, the wider).
   */
  const join = (a: Stretch, b: Stretch, level: number): Stretch | undefined => {
    const [p, q] = [a.areas.at(-1)!, b.areas.at(-1)!];
    const [x, y] = [Math.max(p.x, q.x), Math.max(p.y, q.y)];
    const [w, h] = [Math.min(p.x + p.w, q.x + q.w) - x, Math.min(p.y + p.h, q.y + q.h) - y];
    if (w <= 0 || h <= 0) return;
    const [ra, rb] = [a.radii.at(-1)!, b.radii.at(-1)!];
    for (const r of [Math.min(max, Math.hypot(ra, rb)), Math.max(ra, rb)]) {
      const floor = map.layer(r, level);
      const area = select(
        x,
        y,
        w,
        h,
        (i, j) => has(p, i, j) && has(q, i, j) && floor[i + nx * j] === 1,
      );
      if (area)
        return {
          start: level,
          areas: [area],
          radii: [r],
          stem: Math.min(max, Math.hypot(ra, rb)),
          anchor: centre(area),
          from: [a, b],
          top: Math.max(a.top, b.top),
          slack: 0,
        };
    }
  };

  // a stretch from each crown, as wide as a stem where there's room, highest first
  const level = (z: number) => Math.floor(z / CELL);
  const waiting: Stretch[] = groups
    .map(({ crown }) => {
      const i = Math.min(nx - 1, Math.max(0, map.cell(crown.x, 0)));
      const j = Math.min(ny - 1, Math.max(0, map.cell(crown.y, 1)));
      return {
        start: level(crown.z),
        areas: [dot(i, j)],
        radii: [map.open(crown, stem) ? stem : head.pin / 2],
        stem,
        anchor: [i, j] as [number, number],
        from: [],
        crown,
        top: crown.z,
        slack: 0,
      };
    })
    .sort((a, b) => b.start - a.start);
  // where a branch may come down, as each cell's tried (see `settle`)
  const tried = new Map<number, Shape | undefined>();

  /**
   * Whether `stretch` comes down onto the model on `level` (see `landing`): from the cell of its
   * area nearest its anchor that's a short drop above a spot it may, its area then just that cell.
   */
  const settle = (stretch: Stretch, level: number) => {
    const area = stretch.areas.at(-1)!;
    const [ax, ay] = stretch.anchor;
    const cells: [number, number][] = [];
    for (let v = 0; v < area.h; v++)
      for (let u = 0; u < area.w; u++) {
        const [i, j] = [area.x + u, area.y + v];
        if (area.cells[u + area.w * v] && map.above(i, j, level) <= DROP) cells.push([i, j]);
      }
    const far = ([i, j]: [number, number]) => (i - ax) ** 2 + (j - ay) ** 2;
    for (const [i, j] of cells.sort((a, b) => far(a) - far(b))) {
      const key = i + nx * (j + ny * level);
      if (!tried.has(key))
        tried.set(
          key,
          rest!(new Vector3(map.middle(i, 0), map.middle(j, 1), (level + 0.5) * CELL)),
        );
      const landed = tried.get(key);
      if (!landed) continue;
      stretch.areas[stretch.areas.length - 1] = dot(i, j);
      stretch.landed = landed;
      return true;
    }
    return false;
  };

  const active: Stretch[] = [];
  const landed: Stretch[] = [];
  for (let at = (waiting[0]?.start ?? 0) - 1; at >= 0; at--) {
    while (waiting.length && waiting[0]!.start > at) active.push(waiting.shift()!);
    for (const stretch of active) step(stretch, at);
    // a short drop under its tips onto the model, where it may, comes down there
    if (rest)
      for (let k = active.length - 1; k >= 0; k--)
        if (active[k]!.top - at * CELL <= LAND && settle(active[k]!, at))
          landed.push(...active.splice(k, 1));
    // any two whose areas meet join, the joined one then meeting others in turn
    for (let a = 0; a < active.length; a++)
      for (let b = a + 1; b < active.length; b++) {
        const joined = join(active[a]!, active[b]!, at);
        if (!joined) continue;
        active.splice(b, 1);
        active[a] = joined;
        b = a;
      }
  }
  // what's left stands on the plate (crowns on the bottom level straight onto it)
  const feet = [...active, ...waiting];

  /**
   * The cell of `area` nearest `[x, y]` (cells), and the next nearest `anchor`.
   */
  const nearest = (area: Area, [x, y]: [number, number], [ax, ay]: [number, number]) => {
    let best: [number, number] = [area.x, area.y];
    let least = Infinity;
    for (let v = 0; v < area.h; v++)
      for (let u = 0; u < area.w; u++) {
        if (!area.cells[u + area.w * v]) continue;
        const [i, j] = [area.x + u, area.y + v];
        const score = ((i - x) ** 2 + (j - y) ** 2) * 1e6 + (i - ax) ** 2 + (j - ay) ** 2;
        if (score < least) [best, least] = [[i, j], score];
      }
    return best;
  };

  // each placed from the plate up: its foot under where it started, each level over the last
  // (its area always has a cell beside it), the stretches that joined it on from where it starts
  const branches: { path: Vector3[]; radii: number[] }[] = [];
  const place = (stretch: Stretch, end?: [number, number]) => {
    const { areas, anchor, start } = stretch;
    const spots: [number, number][] = [];
    spots[areas.length - 1] = end ?? nearest(areas.at(-1)!, anchor, anchor);
    for (let k = areas.length - 2; k >= 0; k--)
      spots[k] = nearest(areas[k]!, spots[k + 1]!, anchor);
    const path = spots.map(
      ([i, j], k) => new Vector3(map.middle(i, 0), map.middle(j, 1), (start - k + 0.5) * CELL),
    );
    if (stretch.crown) path[0] = stretch.crown.clone();
    const radii = [...stretch.radii];
    if (stretch.landed) {
      // onto its tip on the model
      path.push(stretch.landed.cone);
      radii.push(head.pin / 2);
    } else if (!end) {
      // onto the plate, the collar widening its last stretch where there's room
      path.push(path.at(-1)!.clone().setZ(0));
      radii.push(radii.at(-1)!);
      path.forEach((p, k) => {
        if (p.z >= NECK) return;
        const collar = radii[k]! * (1 + (COLLAR - 1) * (1 - p.z / NECK));
        radii[k] = Math.max(radii[k]!, Math.min(collar, gap(p) - routing.clearance));
      });
    }
    branches.push(relax(gap, path, radii));
    for (const from of stretch.from) place(from, spots[0]);
  };
  [...feet, ...landed].forEach((root) => place(root));
  return { branches, feet: feet.length, landed: landed.map((stretch) => stretch.landed!) };
}

/**
 * How a branch's way is smoothed: how many rounds of averaging with its neighbours, how many
 * rounds of taking points that came too close back towards where they were routed (and how many
 * neighbours either side go partly back with each), and how much wider (mm) than routed a point
 * may become.
 */
const SMOOTHING = 8;
const RELAX = 6;
const BACK = 2;
const WIDEN = 0.05;

/**
 * `path` (`radii` wide) smoothed: its points and widths averaged with their neighbours'
 * `SMOOTHING` times, its ends (and its foot's drop to the plate) kept; then any point that's come
 * closer to the model than its width (`gap`) taken back to where it was routed, its neighbours
 * partly (less the further along), until none are.
 */
function relax(gap: Probe, path: Vector3[], radii: number[]) {
  const fixed = (i: number) => i === 0 || i >= path.length - 2;
  const points = path.map((p) => p.clone());
  let widths = [...radii];
  for (let pass = 0; pass < SMOOTHING; pass++) {
    const [before, wide] = [points.map((p) => p.clone()), [...widths]];
    for (let i = 1; i < points.length - 2; i++) {
      points[i]!.copy(before[i - 1]!)
        .add(before[i + 1]!)
        .multiplyScalar(0.25)
        .addScaledVector(before[i]!, 0.5);
      widths[i] = (wide[i - 1]! + wide[i]! * 2 + wide[i + 1]!) / 4;
    }
  }
  // never wider than routed where that's what kept it clear
  widths = widths.map((w, i) => Math.min(w, radii[i]! + WIDEN));
  for (let round = 0; round < RELAX; round++) {
    let moved = false;
    points.forEach((p, i) => {
      if (fixed(i) || p.z < 0.05 || gap(p) >= widths[i]!) return;
      moved = true;
      for (let d = -BACK; d <= BACK; d++) {
        const j = i + d;
        if (j >= 0 && j < points.length && !fixed(j))
          points[j]!.lerp(path[j]!, 1 / (1 + Math.abs(d)));
      }
    });
    if (!moved) break;
  }
  return { path: points, radii: widths };
}

/**
 * How many of a fused shape's cells fit across a pin, the most cells its grid may have (a coarser
 * grid past that, so a large model's supports can't run the worker out of memory), and how wide
 * (mm) its fillets are.
 */
const FINENESS = 5;
const CELLS = 16e6;
const BLEND = 0.6;

/**
 * "Far" for the fused shape's distances: finite, so its surface can be found between them.
 */
const FAR = 1e3;

/**
 * `pieces` (each a way, so wide along it) as one smooth shape (a triangle soup): each a chain of
 * tapered capsules, how far each cell of a grid `cell` (mm) wide (or coarser, past `CELLS`) is
 * from its surface, each piece
 * whole first, then all joined by a smooth union `BLEND` wide, so where they meet they're filleted;
 * its surface found by surface nets, closed flat at the plate.
 */
function fuse(pieces: { path: Vector3[]; radii: number[] }[], cell: number) {
  // nothing to fuse (no supports needed): nothing
  if (!pieces.length) return new Float32Array();
  // the grid: round them all, from the plate (so the bottom closes), with two cells to spare
  const low = [Infinity, Infinity, 0];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const { path, radii } of pieces)
    path.forEach((p, i) => {
      const reach = radii[i]! + BLEND;
      low[0] = Math.min(low[0]!, p.x - reach);
      low[1] = Math.min(low[1]!, p.y - reach);
      high[0] = Math.max(high[0]!, p.x + reach);
      high[1] = Math.max(high[1]!, p.y + reach);
      high[2] = Math.max(high[2]!, p.z + reach);
    });
  const count = (axis: number) => Math.ceil((high[axis]! - low[axis]!) / cell) + 5;
  while (count(0) * count(1) * count(2) > CELLS) cell *= 1.25;
  for (let axis = 0; axis < 3; axis++) {
    low[axis]! -= cell * 2;
    high[axis]! += cell * 2;
  }
  const origin = low as Voxel.Grid["origin"];
  const size = [0, 1, 2].map(
    (axis) => Math.ceil((high[axis]! - low[axis]!) / cell) + 1,
  ) as Voxel.Grid["size"];
  const [nx, ny, nz] = size;
  const field = new Float32Array(nx * ny * nz).fill(FAR);
  const centre = (n: number, axis: number) => origin[axis]! + (n + 0.5) * cell;

  // each piece's own distance (its capsules joined plainly), then smoothly into the rest
  const own = new Map<number, number>();
  const point = new Vector3();
  const along = new Vector3();
  for (const { path, radii } of pieces) {
    own.clear();
    for (let i = 0; i < path.length - 1; i++) {
      const [a, b] = [path[i]!, path[i + 1]!];
      const [ra, rb] = [radii[i]!, radii[i + 1]!];
      const reach = Math.max(ra, rb) + BLEND;
      const span = [0, 1, 2].map((axis) => {
        const [u, v] = [a.getComponent(axis), b.getComponent(axis)];
        return [
          Math.max(0, Math.floor((Math.min(u, v) - reach - origin[axis]!) / cell)),
          Math.min(size[axis]! - 1, Math.ceil((Math.max(u, v) + reach - origin[axis]!) / cell)),
        ];
      });
      along.copy(b).sub(a);
      const length = along.lengthSq() || 1;
      for (let z = span[2]![0]!; z <= span[2]![1]!; z++)
        for (let y = span[1]![0]!; y <= span[1]![1]!; y++)
          for (let x = span[0]![0]!; x <= span[0]![1]!; x++) {
            point.set(centre(x, 0), centre(y, 1), centre(z, 2));
            // how far from the segment, less its width there
            const t = Math.min(Math.max(point.clone().sub(a).dot(along) / length, 0), 1);
            const d = point.distanceTo(a.clone().addScaledVector(along, t)) - (ra + (rb - ra) * t);
            const c = x + nx * (y + ny * z);
            if (d < (own.get(c) ?? FAR)) own.set(c, d);
          }
    }
    for (const [c, d] of own) field[c] = blend(field[c]!, d);
  }
  // nothing below the plate, so the bottom closes flat on it
  for (let z = 0; z < nz && centre(z, 2) < 0; z++) field.fill(FAR, nx * ny * z, nx * ny * (z + 1));
  // inside positive, as surface nets wants it (in place, as the grid can be large)
  for (let c = 0; c < field.length; c++) field[c] = -field[c]!;
  const { surface } = Voxel.tools({ origin, size, step: cell });
  return surface(field, 0);
}

/**
 * `a` and `b` (distances) joined smoothly: the nearer, less a little where both are near, so a
 * fillet `BLEND` wide grows where two shapes meet.
 */
function blend(a: number, b: number) {
  const h = Math.max(BLEND - Math.abs(a - b), 0) / BLEND;
  return Math.min(a, b) - h * h * BLEND * 0.25;
}

/**
 * How far (mm) a tube's rings may stray from a true circle: more sides on a wider tube.
 */
const ROUND = 0.015;

/**
 * A closed tube (a triangle soup) through `points`, `radii` wide at each: a ring at each point,
 * square to the way the tube runs there (halfway between the ways in and out), joined in strips,
 * each end closed flat. The rings are turned along the tube without twisting.
 */
function tube(points: Vector3[], radii: number[]) {
  const widest = Math.max(...radii);
  const sides = Math.min(32, Math.max(8, Math.ceil(Math.PI / Math.acos(1 - ROUND / widest))));
  // each point's direction: halfway between the segments either side
  const ways = points.map((p, i) => {
    const into =
      i > 0
        ? p
            .clone()
            .sub(points[i - 1]!)
            .normalize()
        : undefined;
    const onto = i < points.length - 1 ? points[i + 1]!.clone().sub(p).normalize() : undefined;
    return (into && onto ? into.add(onto) : (into ?? onto)!).normalize();
  });
  // a direction square to the first, carried along so the rings don't twist
  let side = new Vector3(1, 0, 0);
  if (Math.abs(ways[0]!.x) > 0.9) side.set(0, 1, 0);
  side = side.sub(ways[0]!.clone().multiplyScalar(side.dot(ways[0]!))).normalize();
  const rings = points.map((p, i) => {
    const way = ways[i]!;
    side.sub(way.clone().multiplyScalar(side.dot(way))).normalize();
    const other = new Vector3().crossVectors(way, side);
    return Array.from({ length: sides }, (_, k) => {
      const angle = (k / sides) * Math.PI * 2;
      return p
        .clone()
        .addScaledVector(side, Math.cos(angle) * radii[i]!)
        .addScaledVector(other, Math.sin(angle) * radii[i]!);
    });
  });
  const triangles: number[] = [];
  const push = (...corners: Vector3[]) => corners.forEach((c) => triangles.push(c.x, c.y, c.z));
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < sides; k++) {
      const [a, b] = [rings[i]![k]!, rings[i]![(k + 1) % sides]!];
      const [c, d] = [rings[i + 1]![k]!, rings[i + 1]![(k + 1) % sides]!];
      push(a, b, c, b, d, c);
    }
  // the ends: fans to their middles, facing out
  const [first, last] = [rings[0]!, rings[rings.length - 1]!];
  for (let k = 0; k < sides; k++) {
    push(points[0]!, first[(k + 1) % sides]!, first[k]!);
    push(points[points.length - 1]!, last[k]!, last[(k + 1) % sides]!);
  }
  return new Float32Array(triangles);
}
