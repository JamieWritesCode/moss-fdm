import * as Engine from "@moss-fdm/engine";

/**
 * Engine tasks off the main thread (see `services/pool.ts`): each message names a task and its
 * arguments, and the result is sent back.
 */
const tasks = {
  support: (
    soup: Float32Array,
    rotation: Engine.Orient.Rotation,
    contacts: Engine.Support.Contacts,
    settings: Engine.Slice.Settings &
      Omit<Engine.Support.Settings, "spacing"> & { nozzle: number; elevation: number },
    visible?: Float32Array,
  ) => {
    const model = Engine.Orient.place(soup, rotation, settings.elevation).positions;
    const head = Engine.Support.sized(settings.nozzle, settings.tip);
    return Engine.Support.build(model, contacts, head, settings, settings, visible);
  },
  file: (
    format: "3mf" | "stl",
    name: string,
    printed: Float32Array,
    rotation: Engine.Orient.Rotation,
    lift: number,
    supports: Float32Array,
  ) => {
    // placed for printing here, off the page
    const model = Engine.Orient.place(printed, rotation, lift).positions;
    return format === "3mf"
      ? Engine.File.threemf(name, [
          { name: "Model", positions: model },
          { name: "Supports", positions: supports },
        ])
      : Engine.File.stl(Engine.Mesh.join([model, supports]));
  },
  judge: Engine.Orient.judge,
  inspect: Engine.Orient.inspect,
  fill: Engine.Fill.build,
  gaps: Engine.Gap.measure,
  close: Engine.Gap.fill,
};

/**
 * The tasks, for typing their arguments and results.
 */
export type Tasks = typeof tasks;

const scope = self as unknown as Worker;

scope.onmessage = ({ data }: MessageEvent<{ task: keyof Tasks; args: unknown[] }>) => {
  const run = tasks[data.task] as (...args: unknown[]) => unknown;
  scope.postMessage(run(...data.args));
};
