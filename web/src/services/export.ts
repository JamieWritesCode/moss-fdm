import { computed, ref } from "vue";

import * as Fill from "./fill.ts";
import * as Model from "./model.ts";
import * as Edit from "./edit.ts";
import * as Orientation from "./orientation.ts";
import * as Pool from "./pool.ts";
import * as Print from "./print.ts";
import * as Runner from "./runner.ts";
import * as Supports from "./supports.ts";
import * as Thickness from "./thickness.ts";

/**
 * The finished model as a file: as shaped (filled too, if set), placed for printing, with its
 * supports. 3MF by default, the model and supports as parts of one object (so a slicer keeps them
 * together and the supports can have their own settings); STL with everything in one soup. Only
 * once everything's worked out, with nothing stepped into.
 */

/**
 * The formats offered.
 */
export type Format = "3mf" | "stl";

/**
 * Whether a file is being written, and whether one can be: nothing stepped into, nothing still
 * being worked out, and the supports in.
 */
export const working = ref(false);
export const ready = computed(
  () => !Edit.open.value && Runner.idle.value && !!Supports.built.value && !working.value,
);

// written in a worker, as a large 3MF takes a few seconds
const pool = Pool.create("file", 1);

/**
 * Downloads the open model as `format`, its name saying what was done to it.
 */
export async function download(format: Format) {
  const model = Model.current.value;
  const printed = Fill.printed.value;
  if (!model || !printed || !ready.value) return;
  const changes = [
    Thickness.result.value && `thickness ${Thickness.settings.minimum}mm`,
    Fill.result.value && "filled",
  ].filter(Boolean);
  const name = model.name.replace(/\.stl$/i, "");
  const note = changes.length ? ` (${changes.join(", ")})` : "";

  const supports = Supports.built.value!.positions;

  // written off the page, then saved through a link
  working.value = true;
  const data = await pool.run(
    format,
    name,
    printed,
    Orientation.rotation.value,
    Print.lift.value,
    supports,
  );
  working.value = false;
  if (!data) return;
  const url = URL.createObjectURL(new Blob([data], { type: `model/${format}` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}${note}.${format}`;
  link.click();
  URL.revokeObjectURL(url);
}
