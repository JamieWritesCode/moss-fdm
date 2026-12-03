import * as Engine from "@moss-fdm/engine";
import { reactive, ref, shallowRef, watch } from "vue";

import * as Edit from "./edit.ts";
import * as Model from "./model.ts";
import * as Runner from "./runner.ts";
import * as Sculpt from "./sculpt.ts";
import * as Setup from "./setup.ts";

/**
 * Thickness (see the engine's `thickness.ts`): thin parts brought up to a minimum the user slides,
 * reshaping the model in place so everything follows. On by default. Two of the runner's jobs: a
 * worker measures each model as it's set up (seconds, once; turned on later, it's measured then),
 * so each change then takes about a second.
 */

/**
 * Whether to thicken, and the settings.
 */
export const enabled = ref(false);
export const settings = reactive<Engine.Thickness.Settings>({ ...Engine.Thickness.DEFAULTS });

/**
 * The latest result: how far each corner moved (mm), the volume added and the original's (mm³).
 */
export const result = shallowRef<{ corners: Float32Array; added: number; volume: number }>();

/**
 * How far through measuring it is (0 to 1).
 */
export const progress = ref(0);

// the worker, the model's shape as set up, whether the worker's measured it, the latest request
// (older answers are ignored), and how to settle the job waiting on the worker
let worker: Worker | undefined;
let source: Float32Array | undefined;
let measured = false;
let latest = 0;
let settle: (() => void) | undefined;

// the settings the model was last thickened with, so a job with nothing new does nothing
let applied: string | undefined;

/**
 * Steps into thickening: the settings change it as they slide; Cancel puts them back.
 */
export function edit() {
  const state = () => ({ on: enabled.value, ...settings });
  const start = state();
  Edit.enter({
    name: "thicken",
    label: "Thicken",
    discard: () => {
      const { on, ...rest } = start;
      enabled.value = on;
      Object.assign(settings, rest);
    },
  });
}

/**
 * Waits for the worker's next answer to the job running (see `receive`).
 */
function answer() {
  return new Promise<void>((resolve) => (settle = resolve));
}

/**
 * Settles the job waiting on the worker.
 */
function done() {
  settle?.();
  settle = undefined;
}

/**
 * Drops the worker (and what it measured).
 */
function drop() {
  worker?.terminate();
  worker = undefined;
  measured = false;
  done();
}

/**
 * A message from the worker: how far measuring has got, that it's done, or a result (kept only if
 * it's the latest asked for).
 */
function receive({
  data,
}: MessageEvent<
  | { progress: number }
  | { ready: true }
  | { id: number; positions: Float32Array; corners: Float32Array; added: number; volume: number }
>) {
  if ("progress" in data) {
    progress.value = data.progress;
    return;
  }
  if ("ready" in data) {
    measured = true;
    return done();
  }
  if (data.id !== latest) return;
  Model.reshape(Sculpt.over(data.positions));
  result.value = { corners: data.corners, added: data.added, volume: data.volume };
  done();
}

// measuring: once per model as set up, in a worker kept for it
Runner.define("measure", {
  stage: "thicken",
  run: async () => {
    if (measured || !enabled.value || !source) return;
    worker ??= new Worker(new URL("../workers/thickness.ts", import.meta.url), { type: "module" });
    worker.onmessage = receive;
    worker.onerror = (event) => {
      console.error(event);
      drop();
    };
    progress.value = 0;
    const waiting = answer();
    worker.postMessage({ source });
    await waiting;
  },
  stop: drop,
});

// thickening with the settings, or back to the model as set up (with any bends) when off
Runner.define("thicken", {
  stage: "thicken",
  run: async (stopped) => {
    const key = JSON.stringify({ on: enabled.value, ...settings });
    if (key === applied) return;
    if (!enabled.value || !measured) {
      if (source && result.value) Model.reshape(Sculpt.over(source.slice()));
      result.value = undefined;
      applied = key;
      return;
    }
    const waiting = answer();
    worker!.postMessage({ settings: { ...settings }, id: ++latest });
    await waiting;
    // the worker failing drops what it measured: not done, so it's tried again
    if (!stopped() && measured) applied = key;
  },
  stop: () => {
    latest++;
    done();
  },
});

// a change to the settings thickens again (turned on, it's measured first, if it isn't yet)
watch(settings, () => Runner.invalidate("thicken"));
watch(enabled, (on) => Runner.invalidate(on ? "measure" : "thicken"));

// a model set up again goes back to its shape as set up; a newly set-up one starts with the
// defaults, to be measured
watch(Setup.model, (model, previous) => {
  if (previous === Model.current.value && source && result.value) Model.reshape(source.slice());
  drop();
  latest++;
  applied = undefined;
  result.value = undefined;
  enabled.value = true;
  settings.minimum = Engine.Thickness.DEFAULTS.minimum;
  source = model && Model.soup(model).slice();
});
