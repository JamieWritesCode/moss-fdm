import * as Engine from "@moss-fdm/engine";
import { BufferAttribute, BufferGeometry, Quaternion, Vector3 } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { computed, ref, shallowRef } from "vue";

/**
 * The open model, read in the browser; it never leaves the user's computer.
 */

/**
 * An opened model: its mesh, centred on its own middle (as saved, until set up turns it to stand
 * as displayed; see `setup.ts`), with its size and triangle count.
 */
export type Model = {
  name: string;
  geometry: BufferGeometry;
  size: Vector3;
  triangles: number;
};

/**
 * The open model. Shallow, so Vue doesn't proxy the mesh's buffers.
 */
export const current = shallowRef<Model>();

/**
 * Counts changes to the open model's mesh, for what's worked out from it to follow.
 */
export const shape = ref(0);

/**
 * The open model in brief, as the top bar shows it: its size and triangle count, following its
 * mesh as it's turned, reshaped or replaced (all in place, so only `shape` says so).
 */
export const brief = computed(() => {
  void shape.value;
  const model = current.value;
  if (!model) return;
  const { x, y, z } = model.size;
  const triangles = model.triangles.toLocaleString();
  return `${x.toFixed(1)} × ${y.toFixed(1)} × ${z.toFixed(1)} mm · ${triangles} triangles`;
});

/**
 * Why the last file couldn't be opened.
 */
export const error = ref<string>();

/**
 * Opens an STL file, or says why it can't.
 */
export async function open(file: File | undefined) {
  if (!file) return;
  error.value = undefined;
  try {
    current.value = await read(file);
  } catch (cause) {
    console.error(cause);
    error.value = cause instanceof Error ? cause.message : `Couldn't read ${file.name}.`;
  }
}

/**
 * Closes the open model, so everything worked out from it goes too.
 */
export function close() {
  error.value = undefined;
  current.value = undefined;
}

/**
 * An STL file as a model, or an error to show.
 */
async function read(file: File): Promise<Model> {
  if (!file.name.toLowerCase().endsWith(".stl"))
    throw new Error(`${file.name} isn't an STL file. Only STL is supported for now.`);
  let geometry: BufferGeometry;
  try {
    geometry = new STLLoader().parse(await file.arrayBuffer());
  } catch {
    throw new Error(`Couldn't read ${file.name}.`);
  }
  // centred, so it turns about its middle
  geometry.center();
  return {
    name: file.name,
    geometry,
    size: geometry.boundingBox!.getSize(new Vector3()),
    triangles: geometry.getAttribute("position").count / 3,
  };
}

/**
 * Reshapes the open model to `positions` (the same faces in the same order, as thickened or
 * bent), so what's worked out per face carries on.
 */
export function reshape(positions: Float32Array) {
  const model = current.value;
  if (!model) return;
  update(model.geometry, positions);
  model.geometry.boundingBox!.getSize(model.size);
  shape.value++;
}

/**
 * Shows the open model as `positions` (the same faces, as while sculpting) without telling what's
 * worked out from it: for an edit under way, told once it's kept (`reshape`).
 */
export function draft(positions: Float32Array) {
  const model = current.value;
  if (!model) return;
  update(model.geometry, positions);
}

/**
 * Turns the open model by `rotation` and scales it by `factor` for good, centred again (setting up
 * makes its pose and size its own).
 */
export function turn(rotation: Engine.Orient.Rotation, factor = 1) {
  const model = current.value;
  if (!model) return;
  const { geometry } = model;
  geometry.applyQuaternion(new Quaternion(...rotation));
  if (factor !== 1) geometry.scale(factor, factor, factor);
  geometry.center();
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.boundingBox!.getSize(model.size);
  shape.value++;
}

/**
 * Swaps the open model's mesh for `positions` (any triangle soup, as repaired), centred. Before
 * it's set up only, as nothing per face carries over.
 */
export function replace(positions: Float32Array) {
  const model = current.value;
  if (!model) return;
  update(model.geometry, positions);
  model.geometry.center();
  model.geometry.boundingBox!.getSize(model.size);
  model.triangles = positions.length / 9;
  shape.value++;
}

/**
 * Gives `geometry` new triangles, with shading and bounds to match.
 */
function update(geometry: BufferGeometry, positions: Float32Array) {
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/**
 * A model's triangle soup, as its geometry holds it.
 */
export function soup(model: Model) {
  return (model.geometry.getAttribute("position") as BufferAttribute).array as Float32Array;
}
