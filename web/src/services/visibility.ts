import type * as Engine from "@moss-fdm/engine";
import { computed, ref, shallowRef, watch } from "vue";

import * as Model from "./model.ts";
import * as Runner from "./runner.ts";
import * as Setup from "./setup.ts";

/**
 * What of the model, and the space around it, can be seen on display (as set up): the faces seen,
 * and the hidden volume no line of sight reaches. Measured on the GPU in a worker (see
 * `workers/visibility.ts`), as the runner's first job: once it's set up, again for a new viewing
 * angle, and after a sculpt (not after thickening, which moves the surface too little to matter).
 */

/**
 * The lowest angle (degrees above the tabletop) the model is looked at from on display; the display
 * views spread from here to straight down.
 */
export const lowest = ref(0);

/**
 * Each face's share of display views it's seen in, 0 to 1.
 */
export const scores = shallowRef<Float32Array>();

/**
 * Each face's share of front views it's seen in, 0 to 1.
 */
export const front = shallowRef<Float32Array>();

/**
 * The share of the surface (by area) that's hidden.
 */
export const hidden = ref<number>();

/**
 * The hidden volume: a grid over the model's bounds, 1 for each hidden cell outside the model,
 * with how many display views see each cell (`views`, counted up to a limit) out of how many
 * there are (`total`).
 */
export const volume = shallowRef<Engine.Fill.Hidden>();

/**
 * How far through measuring it is (0 to 1), while it runs.
 */
export const progress = ref<number>();

/**
 * The hidden volume in mm³.
 */
export const budget = computed(() => {
  const grid = volume.value;
  if (!grid) return;
  let count = 0;
  for (const cell of grid.cells) count += cell;
  return count * grid.step ** 3;
});

/**
 * The centres (x, y, z in turn) of the hidden cells on the volume's outside: all that shows when
 * it's drawn.
 */
export const outline = computed(() => {
  const grid = volume.value;
  if (!grid) return;
  const { cells, origin, size, step } = grid;
  const [nx, ny, nz] = size;
  const [ox, oy, oz] = origin;
  const at = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && cells[x + nx * (y + ny * z)] === 1;
  const points: number[] = [];
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        if (!at(x, y, z)) continue;
        const inner =
          at(x - 1, y, z) &&
          at(x + 1, y, z) &&
          at(x, y - 1, z) &&
          at(x, y + 1, z) &&
          at(x, y, z - 1) &&
          at(x, y, z + 1);
        if (inner) continue;
        points.push(ox + (x + 0.5) * step, oy + (y + 0.5) * step, oz + (z + 0.5) * step);
      }
  return new Float32Array(points);
});

// the worker measuring, and how to settle its job early
let worker: Worker | undefined;
let settle: (() => void) | undefined;

/**
 * Stops measuring.
 */
function finish() {
  worker?.terminate();
  worker = undefined;
  progress.value = undefined;
  settle?.();
  settle = undefined;
}

Runner.define("visibility", {
  stage: "pose",
  run: (stopped) =>
    new Promise<void>((resolve) => {
      if (!Setup.model.value) return resolve();
      settle = resolve;
      progress.value = 0;
      worker = new Worker(new URL("../workers/visibility.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => {
        if (stopped()) return;
        if ("progress" in data) {
          progress.value = data.progress;
          return;
        }
        scores.value = data.scores;
        front.value = data.front;
        hidden.value = data.hidden;
        volume.value = data.volume;
        finish();
      };
      worker.onerror = (event) => {
        console.error(event);
        finish();
      };
      worker.postMessage({
        positions: Model.soup(Setup.model.value!).slice(),
        lowest: lowest.value,
      });
    }),
  stop: finish,
});

// a model set up afresh has nothing measured yet
watch(Setup.model, () => {
  scores.value = undefined;
  front.value = undefined;
  hidden.value = undefined;
  volume.value = undefined;
});

// measured again for a new viewing angle
watch(lowest, () => Runner.invalidate("visibility"));
