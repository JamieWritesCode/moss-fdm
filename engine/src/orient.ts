import * as Mesh from "./mesh.ts";
import * as Slice from "./slice.ts";
import * as Support from "./support.ts";

/**
 * Orientation: which way up the model prints, as a turn from how it's displayed (+Z up, front −Y):
 * a `tilt` back and a `lean` to the side (degrees). Spinning about the vertical changes nothing for
 * support, and tipping forward would put supports on the front.
 *
 * An orientation costs its support marks: the layer check (see `slice.ts`) gives where support
 * would touch (see `support.ts`), and each contact costs 1 plus `protect` times how visible its
 * spot is, and far more if no support can bring it down to the plate. Islands are contacts too. So
 * the best puts support where it won't be seen (under a cape, not on top) and where it can reach.
 *
 * The search runs in the app, judging many at once: this gives where to start (`candidates`), what
 * to try next (`neighbours`), and judges each (`judge`).
 */

/**
 * A point or direction (x, y, z).
 */
export type Vector = [number, number, number];

/**
 * A turn, as a quaternion (x, y, z, w). [0, 0, 0, 1] leaves the model as it is.
 */
export type Rotation = [number, number, number, number];

/**
 * What a contact no support can bring down to the plate costs, against a tip's 1: a part left
 * starting in mid-air, which a print rarely survives.
 */
const UNREACHED = 5;

/**
 * The search: tilts and leans (degrees) within `BOUNDS`, from an even `SPREAD`, then closing in on
 * the best in `STEPS`.
 */
const BOUNDS = { tilt: [0, 80], lean: [-60, 60] } as const;
const SPREAD = { tilts: [0, 20, 40, 60], leans: [-40, -20, 0, 20, 40] };
export const STEPS = [10, 5, 2.5];

/**
 * An orientation (its tilt and lean to a tenth of a degree) and what it costs. `tips`: support
 * tips needed; `seen`: those in view (on a spot at least half visible); `weight`: the sum of how
 * visible each tip's spot is; `islands`: how many tips are islands; `area`: the surface needing
 * support (mm²); `unreached`: contacts no support can bring down to the plate.
 */
export type Option = {
  rotation: Rotation;
  tilt: number;
  lean: number;
  tips: number;
  seen: number;
  weight: number;
  islands: number;
  area: number;
  unreached: number;
};

/**
 * The layer check's settings, the nozzle (mm, its heads sized for it), how visible each face is (0
 * to 1) if known, how high (mm) the model is raised off the plate, and optional support sizing
 * overrides (`spacing`, `tip`, `clearance`, `trunk`).
 */
type Settings = Slice.Settings & {
  nozzle: number;
  visible?: Float32Array | undefined;
  elevation?: number;
  spacing?: number;
  tip?: number;
  clearance?: number;
  trunk?: number;
};

/**
 * What `option` costs: 1 per tip, plus `protect` times how visible its spot is, and `UNREACHED`
 * per contact no support can bring down to the plate.
 */
export function score(option: Option, protect: number) {
  return option.tips + protect * option.weight + option.unreached * UNREACHED;
}

/**
 * Where a search starts: an even spread of tilts and leans.
 */
export function candidates() {
  return SPREAD.tilts.flatMap((tilt) => SPREAD.leans.map((lean) => ({ tilt, lean })));
}

/**
 * The orientations `step` degrees either side of `tilt` and `lean`, within bounds.
 */
export function neighbours(tilt: number, lean: number, step: number) {
  return [
    { tilt: tilt - step, lean },
    { tilt: tilt + step, lean },
    { tilt, lean: lean - step },
    { tilt, lean: lean + step },
  ].filter(
    (at) =>
      at.tilt >= BOUNDS.tilt[0] &&
      at.tilt <= BOUNDS.tilt[1] &&
      at.lean >= BOUNDS.lean[0] &&
      at.lean <= BOUNDS.lean[1],
  );
}

/**
 * The turn tilting back by `tilt` degrees (front up), then leaning by `lean` (top to the viewer's
 * right when positive).
 */
export function at(tilt: number, lean: number): Rotation {
  const t = (-tilt * Math.PI) / 360;
  const l = (lean * Math.PI) / 360;
  // a turn about Y by the lean, after one about X by minus the tilt
  const [ax, aw] = [Math.sin(t), Math.cos(t)];
  const [by, bw] = [Math.sin(l), Math.cos(l)];
  return [bw * ax, by * aw, -by * ax, bw * aw];
}

/**
 * `rotation`'s tilt and lean (degrees), from where its up ends up.
 */
export function angles(rotation: Rotation) {
  const [x, y, z] = turn(rotation, 0, 0, 1);
  return {
    tilt: (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI,
    lean: (Math.atan2(x, z) * 180) / Math.PI,
  };
}

/**
 * `positions` turned by `rotation` and lifted to rest on the plate, or `elevation` (mm) above it,
 * with how far (`lift`).
 */
export function place(positions: Float32Array, rotation: Rotation, elevation = 0) {
  const placed = new Float32Array(positions.length);
  let lowest = Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const point = turn(rotation, positions[i]!, positions[i + 1]!, positions[i + 2]!);
    placed.set(point, i);
    lowest = Math.min(lowest, point[2]);
  }
  const lift = elevation - lowest;
  for (let i = 2; i < placed.length; i += 3) placed[i]! += lift;
  return { positions: placed, lift };
}

/**
 * How much flat underside (mm²) a model needs at its lowest point to stand on it, and how close
 * (mm) to that point a face must lie to count.
 */
const FLAT = 20;
const LEVEL = 0.05;

/**
 * Whether `positions`, as it stands, has a flat base: faces at its lowest point covering `FLAT` or
 * more seen from below, so it can print on the plate as it is, needing no lift.
 */
export function flat(positions: Float32Array) {
  let lowest = Infinity;
  for (let i = 2; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i]!);
  let total = 0;
  for (let p = 0; p < positions.length; p += 9) {
    const top = Math.max(positions[p + 2]!, positions[p + 5]!, positions[p + 8]!);
    if (top - lowest >= LEVEL) continue;
    // looking down: half its normal's Z (as the cross of two edges) is its area seen from below
    const [ax, ay, bx, by] = [
      positions[p + 3]! - positions[p]!,
      positions[p + 4]! - positions[p + 1]!,
      positions[p + 6]! - positions[p]!,
      positions[p + 7]! - positions[p + 1]!,
    ];
    total -= Math.min(0, ax * by - ay * bx) / 2;
  }
  return total >= FLAT;
}

/**
 * What `positions` turned by `rotation` costs (see `Option`).
 */
export function judge(positions: Float32Array, rotation: Rotation, settings: Settings): Option {
  const placed = place(positions, rotation, settings.elevation).positions;
  const welded = Mesh.weld(placed);
  const checked = Slice.measure(placed, settings, welded);
  return assess(rotation, placed, welded, checked, settings).option;
}

/**
 * `judge` with the full layer check (see `slice.ts`) and where the tips would land: what the app
 * shows for the orientation it's in.
 */
export function inspect(positions: Float32Array, rotation: Rotation, settings: Settings) {
  const placed = place(positions, rotation, settings.elevation).positions;
  const welded = Mesh.weld(placed);
  const checked = Slice.check(placed, settings, welded);
  return { ...checked, ...assess(rotation, placed, welded, checked, settings) };
}

/**
 * What the model `placed` by `rotation` (and `welded`, as the layer check had it) costs, from the
 * layer check's findings and how many contacts no head can bring down (`Support.unreached`), with
 * where support would touch (`contacts`; and as `tips`, x, y, z in turn, islands last) and how
 * visible each spot is (`views`).
 */
function assess(
  rotation: Rotation,
  placed: Float32Array,
  welded: Mesh.Welded,
  checked: { area: number; islands: Float32Array; faces: Float32Array },
  settings: Settings,
) {
  const { visible } = settings;
  const shown = (face: number) => visible?.[face] ?? 0;
  // one tree over the triangles, for both finding contacts and bringing them down
  const tree = Mesh.tree(placed);

  // where support would touch, each as visible as the face it's on; drawn with islands last
  const found = Support.contacts(
    placed,
    checked.faces,
    checked.islands,
    settings.spacing ?? Support.defaults(settings.nozzle).spacing,
    visible,
    welded,
    tree,
  );
  const order = [...found.kinds.keys()].sort(
    (a, b) => +(found.kinds[a] === Support.ISLAND) - +(found.kinds[b] === Support.ISLAND),
  );
  const tips = Float32Array.from(
    order.flatMap((i) => [...found.points.subarray(i * 3, i * 3 + 3)]),
  );
  const views = Float32Array.from(order, (i) => shown(found.faces[i]!));

  // how many contacts no support can bring down to the plate
  const unreached = Support.unreached(
    placed,
    found,
    Support.sized(settings.nozzle, settings.tip),
    settings.clearance,
    settings.trunk,
    tree,
  );

  const { tilt, lean } = angles(rotation);
  const option: Option = {
    rotation,
    tilt: Math.round(tilt * 10) / 10,
    lean: Math.round(lean * 10) / 10,
    tips: views.length,
    seen: views.filter((view) => view >= 0.5).length,
    weight: views.reduce((sum, view) => sum + view, 0),
    islands: checked.islands.length / 3,
    area: checked.area,
    unreached,
  };
  return { option, tips, views, contacts: found };
}

/**
 * Spreads `count` directions evenly over the cap within `tilt` degrees of straight up (a
 * Fibonacci spiral), always including straight up itself. Over 90° the cap reaches below the
 * horizon.
 */
export function directions(count: number, tilt: number): Vector[] {
  const floor = Math.cos((tilt * Math.PI) / 180);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const list: Vector[] = [[0, 0, 1]];
  for (let i = 1; i < count; i++) {
    const z = 1 - (i / (count - 1)) * (1 - floor);
    const radius = Math.sqrt(1 - z * z);
    list.push([Math.cos(golden * i) * radius, Math.sin(golden * i) * radius, z]);
  }
  return list;
}

/**
 * Turns the point (x, y, z) by the quaternion `q`.
 */
function turn(q: Rotation, x: number, y: number, z: number): Vector {
  const [qx, qy, qz, qw] = q;
  // t = 2 (q × p), then p' = p + w t + q × t
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return [
    x + qw * tx + (qy * tz - qz * ty),
    y + qw * ty + (qz * tx - qx * tz),
    z + qw * tz + (qx * ty - qy * tx),
  ];
}
