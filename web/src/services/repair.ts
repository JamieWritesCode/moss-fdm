import type * as Engine from "@moss-fdm/engine";
import { ref, shallowRef, watch } from "vue";

import * as Model from "./model.ts";
import * as Setup from "./setup.ts";

/**
 * Repairing the open model as it's imported (see the engine's `repair.ts`). It shows as it came
 * while a worker makes the solid (seconds) and keeps it, so each level of detail takes about a
 * second. Off means as it came. Changed once it's set up, it's set up afresh on the new mesh (see
 * `Setup.again`).
 */

/**
 * The levels of detail: how far (mm) simplifying may move the surface, each with its hint.
 */
export const LEVELS = [
  { label: "Off", value: 0, hint: "Keeps every detail" },
  { label: "Fine", value: 0.005, hint: "Moves the surface no more than 0.005 mm" },
  { label: "Medium", value: 0.01, hint: "Moves the surface no more than 0.01 mm" },
  { label: "Coarse", value: 0.02, hint: "Moves the surface no more than 0.02 mm" },
];

/**
 * Whether the model is repaired.
 */
export const enabled = ref(true);

/**
 * How far (mm) simplifying may move the surface; 0 keeps every detail.
 */
export const tolerance = ref(0.005);

/**
 * What repairing found.
 */
export const report = shallowRef<Engine.Repair.Report>();

/**
 * How many triangles the model has now.
 */
export const triangles = ref(0);

/**
 * Whether the model is being repaired or simplified.
 */
export const working = ref(false);

// the worker, the model as it came, and the latest request (older answers are ignored)
let worker: Worker | undefined;
let source: Float32Array | undefined;
let latest = 0;

/**
 * Gives the model the mesh for the current settings.
 */
function run() {
  latest++;
  if (!source) return;
  if (!enabled.value) {
    working.value = false;
    use(source.slice());
    return;
  }
  if (!worker || !report.value) return;
  working.value = true;
  worker.postMessage({ tolerance: tolerance.value, id: latest });
}

/**
 * Swaps the model's mesh for `positions`, turned and scaled as set up before, if it was.
 */
function use(positions: Float32Array) {
  Setup.again(() => {
    Model.replace(positions);
    const [x, y, z, w] = Setup.baked.value;
    const factor = Setup.scaled.value / 100;
    if (x || y || z || w !== 1 || factor !== 1) Model.turn(Setup.baked.value, factor);
  });
  triangles.value = positions.length / 9;
}

/**
 * A message from the worker: what it found (then the mesh is asked for), or a mesh.
 */
function receive({
  data,
}: MessageEvent<{ report: Engine.Repair.Report } | { id: number; positions: Float32Array }>) {
  if ("report" in data) {
    report.value = data.report;
    run();
    return;
  }
  if (data.id !== latest) return;
  working.value = false;
  if (enabled.value) use(data.positions);
}

// changing a setting asks again
watch([enabled, tolerance], run);

// a new model is repaired straight away
watch(Model.current, (model) => {
  worker?.terminate();
  worker = undefined;
  report.value = undefined;
  latest++;
  if (!model) return;
  source = Model.soup(model).slice();
  triangles.value = source.length / 9;
  worker = new Worker(new URL("../workers/repair.ts", import.meta.url), { type: "module" });
  worker.onmessage = receive;
  worker.onerror = (event) => {
    console.error(event);
    working.value = false;
  };
  working.value = true;
  worker.postMessage({ source });
});
