import type { Tasks } from "../workers/engine.ts";

/**
 * Engine work off the main thread (see `workers/engine.ts`), each run going to the next free one of
 * a few workers. `stop` stops every run (each resolving with nothing); later runs start afresh.
 */

/**
 * How many workers by default: enough for most machines' cores, leaving the page room.
 */
const SIZE = 4;

/**
 * A pool of `size` workers for `task`: `run` resolves with a run's result, or nothing if it was
 * stopped or failed.
 */
export function create<K extends keyof Tasks>(task: K, size = SIZE) {
  type Result = ReturnType<Tasks[K]>;
  type Run = { args: Parameters<Tasks[K]>; settle: (result: Result | undefined) => void };
  let workers: Worker[] = [];
  let idle: Worker[] = [];
  const waiting: Run[] = [];
  const busy = new Map<Worker, Run>();

  /**
   * Gives waiting runs to free workers, starting the workers if need be.
   */
  function next() {
    if (!workers.length) {
      workers = Array.from({ length: size }, () => {
        const worker = new Worker(new URL("../workers/engine.ts", import.meta.url), {
          type: "module",
        });
        worker.onmessage = ({ data }: MessageEvent<Result>) => finish(worker, data);
        worker.onerror = (event) => {
          console.error(event);
          finish(worker, undefined);
        };
        return worker;
      });
      idle = [...workers];
    }
    while (idle.length && waiting.length) {
      const worker = idle.pop()!;
      const run = waiting.shift()!;
      busy.set(worker, run);
      worker.postMessage({ task, args: run.args });
    }
  }

  /**
   * A worker's run is done: it's settled, and the worker takes the next.
   */
  function finish(worker: Worker, result: Result | undefined) {
    const run = busy.get(worker);
    busy.delete(worker);
    idle.push(worker);
    run?.settle(result);
    next();
  }

  /**
   * Runs the task with `args`, once a worker is free.
   */
  function run(...args: Parameters<Tasks[K]>) {
    return new Promise<Result | undefined>((settle) => {
      waiting.push({ args, settle });
      next();
    });
  }

  /**
   * Stops every run, waiting or going.
   */
  function stop() {
    for (const worker of workers) worker.terminate();
    for (const run of [...waiting, ...busy.values()]) run.settle(undefined);
    workers = [];
    idle = [];
    waiting.length = 0;
    busy.clear();
  }

  return { run, stop };
}
