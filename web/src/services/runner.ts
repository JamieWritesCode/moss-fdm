import { computed, reactive, ref, watch } from "vue";

import * as Pipeline from "./pipeline.ts";
import * as Setup from "./setup.ts";

/**
 * The runner: the pipeline's work as jobs done one at a time, in order (see `pipeline.ts`). A
 * change marks its job, and every job after it, to do again (stopping the one running if it's among
 * them); once things settle, the earliest job marked is done, then the next, until none are. A job
 * reads what it needs as it starts and keeps nothing if it's stopped meanwhile, so no two ever
 * race, and nothing starts because something else noticed it finish. While a stage is stepped into,
 * the jobs after it wait.
 */

/**
 * The jobs, in order:
 * - `visibility`: what's seen of the model (see `visibility.ts`);
 * - `measure`: its thickness, measured once (see `thickness.ts`);
 * - `thicken`: thin parts brought up to the minimum;
 * - `gaps`: the narrow gaps, measured (when they're to be filled, see `fill.ts`);
 * - `fill`: hidden space and narrow gaps filled;
 * - `orient`: the orientation searched for, or the suggestions judged again (`orientation.ts`);
 * - `check`: the layer check at the orientation (`slice.ts`);
 * - `supports`: built (`supports.ts`).
 */
const JOBS = [
  "visibility",
  "measure",
  "thicken",
  "gaps",
  "fill",
  "orient",
  "check",
  "supports",
] as const;
export type Job = (typeof JOBS)[number];

/**
 * A job's work: the stage it's part of (it waits while one before is stepped into), how to do it
 * (`run`, resolving once it's done, doing nothing without what it needs; it keeps its results only
 * while `stopped()` is false), and how to cut it short (`stop`, after which `run` should resolve
 * soon).
 */
type Work = {
  stage: Pipeline.Name;
  run: (stopped: () => boolean) => Promise<void>;
  stop?: () => void;
};

/**
 * How long (ms) changes settle before work starts, so a slider being dragged doesn't start it on
 * every step.
 */
const SETTLE = 200;

/**
 * The jobs to do, and the one being done.
 */
export const queued = reactive(new Set<Job>());
export const running = ref<Job>();

/**
 * Whether there's nothing to do.
 */
export const idle = computed(() => !running.value && !queued.size);

/**
 * Whether `job` is still to be done, or being done.
 */
export function pending(job: Job) {
  return running.value === job || queued.has(job);
}

// each job's work, the running job's turn (stopping it moves on, so its results are dropped), and
// the wait before working
const works = new Map<Job, Work>();
let turn = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Gives `job` its work (each service defines its own).
 */
export function define(job: Job, work: Work) {
  works.set(job, work);
}

/**
 * Marks `job` and every job after it to do again, stopping the one running if it's among them.
 */
export function invalidate(job: Job) {
  if (!Setup.model.value) return;
  const from = JOBS.indexOf(job);
  for (const later of JOBS.slice(from)) queued.add(later);
  if (running.value && JOBS.indexOf(running.value) >= from) stop();
  settle();
}

/**
 * Stops the running job, marking it to do again.
 */
function stop() {
  const job = running.value;
  if (!job) return;
  turn++;
  running.value = undefined;
  queued.add(job);
  works.get(job)?.stop?.();
}

/**
 * Works on once changes have settled for `wait` (ms).
 */
function settle(wait = SETTLE) {
  clearTimeout(timer);
  timer = setTimeout(next, wait);
}

/**
 * Does the earliest job marked, unless it waits for a stage stepped into, then the next.
 */
async function next() {
  if (running.value) return;
  const job = JOBS.find((name) => queued.has(name));
  const work = job && works.get(job);
  if (!job || !work || Pipeline.waiting(work.stage)) return;
  queued.delete(job);
  running.value = job;
  const mine = ++turn;
  try {
    await work.run(() => mine !== turn);
  } catch (error) {
    console.error(error);
  }
  // stopped: whatever stopped it has moved things on
  if (mine !== turn) return;
  running.value = undefined;
  settle(0);
}

// stepping into a stage stops a job after it (to do once it's stepped out of); stepping out goes on
watch(Pipeline.open, () => {
  const job = running.value;
  if (job && Pipeline.waiting(works.get(job)!.stage)) stop();
  settle(0);
});

// a model set up afresh is worked out from the start; until it's set up, there's nothing to do
watch(Setup.model, (model) => {
  if (model) return invalidate(JOBS[0]);
  stop();
  queued.clear();
});
