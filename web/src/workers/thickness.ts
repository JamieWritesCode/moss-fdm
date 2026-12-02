import * as Engine from "@moss-fdm/engine";

/**
 * Thickness off the main thread (see the engine's `thickness.ts`), kept for one model: first its
 * `source`, measured once (sending `progress`, then `ready`); then `settings`, answered with the
 * thickened soup, how far each corner moved, the volume added and the original's.
 */
const scope = self as unknown as Worker;
let source: Float32Array | undefined;
let prepared: Engine.Thickness.Prepared | undefined;

scope.onmessage = ({
  data,
}: MessageEvent<
  { source: Float32Array } | { settings: Engine.Thickness.Settings; id: number }
>) => {
  if ("source" in data) {
    source = data.source;
    prepared = Engine.Thickness.prepare(source, (share) => scope.postMessage({ progress: share }));
    scope.postMessage({ ready: true });
    return;
  }
  const { positions, corners } = Engine.Thickness.apply(prepared!, data.settings);
  const { added, volume } = Engine.Voxel.added(positions, source!);
  scope.postMessage({ id: data.id, positions, corners, added, volume }, [
    positions.buffer,
    corners.buffer,
  ]);
};
