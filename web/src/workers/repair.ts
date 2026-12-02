import * as Engine from "@moss-fdm/engine";
import Module from "manifold-3d";
import wasm from "manifold-3d/manifold.wasm?url";

/**
 * Repair off the main thread (see the engine's `repair.ts`), kept for one model: first its
 * `source`, made one solid once (sending a `report`); then a `tolerance` (mm), answered with the
 * solid simplified to it, or the model as it came if it couldn't be repaired.
 */
const scope = self as unknown as Worker;
let source: Float32Array | undefined;
let whole: ReturnType<typeof Engine.Repair.prepare>["whole"];

scope.onmessage = async ({
  data,
}: MessageEvent<{ source: Float32Array } | { tolerance: number; id: number }>) => {
  if ("source" in data) {
    source = data.source;
    const manifold = await Module({ locateFile: () => wasm });
    manifold.setup();
    const prepared = Engine.Repair.prepare(manifold, source);
    whole = prepared.whole;
    scope.postMessage({ report: prepared.report });
    return;
  }
  const positions = whole ? Engine.Repair.simplify(whole, data.tolerance) : source!.slice();
  scope.postMessage({ id: data.id, positions }, [positions.buffer]);
};
