import * as Engine from "@moss-fdm/engine";
import type { BufferGeometry, Vector3 } from "three";
import { ref, shallowRef, watch } from "vue";

import * as Edit from "./edit.ts";
import * as Model from "./model.ts";
import * as Runner from "./runner.ts";
import * as Setup from "./setup.ts";
import type * as Stage from "./stage.ts";

/**
 * Sculpting: bending the mesh by hand, in an edit mode (see `edit.ts`): a drag on the model bends
 * the part within `reach` of where it's pressed, as rigidly as it allows (see the engine's
 * `bend.ts`), to nudge one part onto another (a dagger onto a cloak). Edits show on a draft of the
 * mesh while sculpting, each undoable there; Done keeps them as one change, Cancel drops them.
 * They're kept as changes on top of the model as otherwise shaped (`over`), so thickness still
 * applies beneath them, and can all be reset.
 */

/**
 * Whether the edit mode is open, so a drag on the model bends it.
 */
export const sculpting = ref(false);

/**
 * How far (mm, along the surface) from where it's pressed a bend reaches, and how much round it
 * follows the drag rigidly (kept within most of the reach, so some is left to bend).
 */
export const reach = ref(14);
export const size = ref(2);

/**
 * Whether the model has been sculpted.
 */
export const sculpted = ref(false);

/**
 * Where a bend from under the pointer would reach, to shade on the model: the faces (of the soup)
 * it touches, and each of their corners' colour (red, green, blue and opacity, in turn): darker
 * where it follows the drag (Grab), lighter where it bends (Reach), with hard edges between.
 */
export const tinted = shallowRef<{ faces: Uint32Array; colors: Float32Array }>();

/**
 * Counts moves of the surface while bending, so the shade can follow it.
 */
export const moves = ref(0);

/**
 * How far (as a share of the reach) the pointer moves before the shade is worked out again.
 */
const STEADY = 0.1;

/**
 * The shade's colours (the theme's moss, light, with its opacity last): where it follows the drag,
 * and where it bends.
 */
const FOLLOW = [0.15, 0.31, 0.04, 0.35];
const BEND = [0.59, 0.77, 0.35, 0.3];

// the model as otherwise shaped, and the bends on top of it (how far each corner moved)
let base: Float32Array | undefined;
let offsets: Float32Array | undefined;

// on entering the edit mode: the model, its mesh's positions and the bends
let entered:
  { model: Model.Model; positions: Float32Array; offsets: Float32Array | undefined } | undefined;

// the welded mesh (made again when the mesh changes other than by a bend) with each point's corners
// in the soup, the bend under way, where it was pressed and where it's put the points it moves
let mesh: Engine.Mesh.Connected | undefined;
let corners: { offsets: Uint32Array; list: Uint32Array } | undefined;

// scratch for working out the shade, kept with the mesh: how far (mm) each point is from the
// pointer along the surface (unreached: infinitely), and which faces are touched
let along: Float32Array | undefined;
let touched: Uint8Array | undefined;
let grip: Engine.Bend.Grip | undefined;
let pressed: Vector3 | undefined;
let moved: Float32Array | undefined;

// the point the shade was worked out from, and the faces within reach (those a bend reshades)
let shaded: number | undefined;
let faces: Uint32Array | undefined;

/**
 * The model shaped as `positions` (as thickened), with the bends on top.
 */
export function over(positions: Float32Array) {
  base = positions.slice();
  mesh = undefined;
  if (!offsets) return positions;
  return positions.map((value, i) => value + offsets![i]!);
}

/**
 * Steps into sculpting.
 */
export function edit() {
  const model = Model.current.value;
  if (!model) return;
  const positions = Model.soup(model);
  base ??= positions.slice();
  entered = { model, positions, offsets };
  // a copy to bend, so what's worked out from the model meanwhile is left as it was
  Model.draft(positions.slice());
  mesh = undefined;
  sculpting.value = true;
  Edit.enter({
    name: "sculpt",
    label: "Resculpt",
    reset: { title: "Take every bend off", run: reset },
    apply,
    discard,
    save: () => offsets,
    load: (state) => restore(state as Float32Array | undefined),
  });
}

/**
 * Keeps the bends made while editing as one change.
 */
function apply() {
  sculpting.value = false;
  const model = Model.current.value;
  if (!model || !entered) return;
  // no change in the end: the positions as they were, so nothing's redone
  if (offsets === entered.offsets) Model.draft(entered.positions);
  else {
    Model.reshape(Model.soup(model));
    Runner.invalidate("visibility");
  }
  entered = undefined;
}

/**
 * Drops the bends made while editing.
 */
function discard() {
  sculpting.value = false;
  if (!entered) return;
  offsets = entered.offsets;
  sculpted.value = !!offsets;
  if (Model.current.value === entered.model) Model.draft(entered.positions);
  mesh = undefined;
  entered = undefined;
}

/**
 * Takes every edit off, an undoable change.
 */
export function reset() {
  if (!offsets) return;
  restore(undefined);
  Edit.record();
}

/**
 * Puts the bends back to `previous`: on the draft while editing, otherwise for good.
 */
function restore(previous?: Float32Array) {
  if (!base) return;
  offsets = previous;
  sculpted.value = !!offsets;
  const positions = offsets ? base.map((value, i) => value + offsets![i]!) : base.slice();
  if (sculpting.value) Model.draft(positions);
  else {
    Model.reshape(positions);
    Runner.invalidate("visibility");
  }
  mesh = undefined;
}

/**
 * The bend tool, for the stage (the viewer hands it over while `sculpting`).
 */
export const tool: Stage.Tool = {
  start(point, face) {
    if (!Model.current.value || !base) return false;
    const v = nearest(point, face);
    if (v !== shaded) show(v);
    grip = Engine.Bend.grab(mesh!, v, reach.value, size.value);
    pressed = point.clone();
    return true;
  },
  hover(point, face) {
    if (!point || face === undefined) return clear();
    const v = nearest(point, face);
    // worked out again only once the pointer's moved a meaningful way
    if (shaded !== undefined && gap(v, shaded) < reach.value * STEADY) return;
    show(v);
  },
  move(point) {
    if (!grip || !pressed) return;
    place(Engine.Bend.solve(grip, [point.x - pressed.x, point.y - pressed.y, point.z - pressed.z]));
  },
  end: settle,
};

/**
 * Puts the bend's moved points (`next`) on the model's mesh, and shades the faces within reach
 * again.
 */
function place(next: Float32Array) {
  const model = Model.current.value;
  if (!model || !grip || !corners) return;
  moved = next;
  const attribute = model.geometry.getAttribute("position");
  const array = attribute.array as Float32Array;
  grip.region.forEach((v, i) => {
    for (let k = corners!.offsets[v]!; k < corners!.offsets[v + 1]!; k++)
      array.set(next.subarray(i * 3, i * 3 + 3), corners!.list[k]! * 3);
  });
  attribute.needsUpdate = true;
  shade(model.geometry, array);
  moves.value++;
}

/**
 * Keeps the bend made: the welded mesh follows it (so the next starts from here), and it's noted
 * as how far each corner sits from the model as otherwise shaped, an undoable change.
 */
function settle() {
  const model = Model.current.value;
  if (!model || !base || !grip) return;
  const bent = moved;
  if (bent && mesh)
    grip.region.forEach((v, i) => mesh!.vertices.set(bent.subarray(i * 3, i * 3 + 3), v * 3));
  grip = undefined;
  moved = undefined;
  clear();
  // a press without a drag bends nothing
  if (!bent) return;
  offsets = Model.soup(model).map((value, i) => value - base![i]!);
  sculpted.value = true;
  Edit.record();
}

/**
 * The point of the open model's `face` nearest `point`, welding the mesh first if need be.
 */
function nearest(point: Vector3, face: number) {
  if (!mesh) {
    mesh = Engine.Mesh.connect(Model.soup(Model.current.value!));
    corners = gather(mesh);
    along = new Float32Array(mesh.vertices.length / 3).fill(Infinity);
    touched = new Uint8Array(mesh.index.length / 3);
  }
  let best = mesh.index[face * 3]!;
  for (let k = 1; k < 3; k++) {
    const v = mesh.index[face * 3 + k]!;
    const at = (u: number, axis: number) => mesh!.vertices[u * 3 + axis]!;
    const d = (u: number) =>
      (at(u, 0) - point.x) ** 2 + (at(u, 1) - point.y) ** 2 + (at(u, 2) - point.z) ** 2;
    if (d(v) < d(best)) best = v;
  }
  return best;
}

/**
 * The distance between points `a` and `b` of the welded mesh.
 */
function gap(a: number, b: number) {
  const at = (u: number, axis: number) => mesh!.vertices[u * 3 + axis]!;
  return Math.hypot(at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2));
}

/**
 * Works out the shade for a bend from point `v` (see `tinted`): each corner of the faces within
 * reach coloured by which part its point is in.
 */
function show(v: number) {
  const { region, distances } = Engine.Bend.around(mesh!, v, reach.value);
  // how far each point is, and the faces they touch
  const list: number[] = [];
  region.forEach((u, i) => {
    along![u] = distances[i]!;
    for (let k = corners!.offsets[u]!; k < corners!.offsets[u + 1]!; k++) {
      const f = Math.floor(corners!.list[k]! / 3);
      if (touched![f]) continue;
      touched![f] = 1;
      list.push(f);
    }
  });
  faces = Uint32Array.from(list);
  const follows = Math.min(size.value, reach.value * Engine.Bend.GRABBED);
  const colors = new Float32Array(faces.length * 12);
  faces.forEach((f, i) => {
    for (let k = 0; k < 3; k++) {
      const d = along![mesh!.index[f * 3 + k]!]!;
      // past the reach: clear
      if (d === Infinity) continue;
      colors.set(d <= follows ? FOLLOW : BEND, (i * 3 + k) * 4);
    }
  });
  // the scratch back as it was, for next time
  for (const u of region) along![u] = Infinity;
  for (const f of faces) touched![f] = 0;
  shaded = v;
  tinted.value = { faces, colors };
}

/**
 * No shade.
 */
function clear() {
  shaded = undefined;
  faces = undefined;
  tinted.value = undefined;
}

/**
 * Shades the faces within reach again (each corner facing as its face does) after they've moved to
 * `positions`: quicker than shading the whole model.
 */
function shade(geometry: BufferGeometry, positions: Float32Array) {
  const normal = geometry.getAttribute("normal");
  if (!faces || !normal) return geometry.computeVertexNormals();
  const array = normal.array as Float32Array;
  const p = positions;
  for (const f of faces) {
    const o = f * 9;
    const [ux, uy, uz] = [p[o + 3]! - p[o]!, p[o + 4]! - p[o + 1]!, p[o + 5]! - p[o + 2]!];
    const [wx, wy, wz] = [p[o + 6]! - p[o]!, p[o + 7]! - p[o + 1]!, p[o + 8]! - p[o + 2]!];
    let [x, y, z] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    const length = Math.hypot(x, y, z) || 1;
    [x, y, z] = [x / length, y / length, z / length];
    for (let k = 0; k < 3; k++) array.set([x, y, z], o + k * 3);
  }
  normal.needsUpdate = true;
}

/**
 * Each point's corners in the soup: those of point `v` are `list[offsets[v]]` up to
 * `list[offsets[v + 1]]`.
 */
function gather(welded: Engine.Mesh.Connected) {
  const total = welded.vertices.length / 3;
  const offsets = new Uint32Array(total + 1);
  for (const v of welded.index) offsets[v + 1]!++;
  for (let v = 0; v < total; v++) offsets[v + 1]! += offsets[v]!;
  const list = new Uint32Array(welded.index.length);
  const cursor = offsets.slice(0, total);
  welded.index.forEach((v, corner) => (list[cursor[v]!++] = corner));
  return { offsets, list };
}

// the shade goes with the edit mode, and is worked out again for a new reach or size
watch(sculpting, (on) => on || clear());
watch([reach, size], () => (shaded = undefined));

// a model set up again goes back to its shape unbent; a newly set-up one starts unbent
watch(Setup.model, (_, previous) => {
  if (previous === Model.current.value && base && offsets) Model.reshape(base);
  sculpting.value = false;
  base = undefined;
  offsets = undefined;
  sculpted.value = false;
  mesh = undefined;
});
