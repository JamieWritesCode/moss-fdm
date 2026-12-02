import { shallowRef, watch } from "vue";

import * as Pool from "./pool.ts";
import * as Setup from "./setup.ts";

/**
 * Narrow gaps (see the engine's `gap.ts`): where the model faces another part of itself across a
 * gap too narrow to print open. Measured up to `Engine.Gap.MOST` across, as the runner's job when
 * they're to be filled (see `fill.ts`); which count as narrow (`Fill.settings.narrower`) is chosen
 * afterwards.
 */

/**
 * How wide the gap in front of each corner of the model is (mm; infinite where there's none).
 */
export const result = shallowRef<Float32Array>();

// one worker
const pool = Pool.create("gaps", 1);

/**
 * Measures the gaps in the model as it's shaped now, keeping them unless `stopped` meanwhile.
 */
export async function measure(stopped: () => boolean) {
  const soup = Setup.soup.value;
  if (!soup) return;
  const corners = await pool.run(soup);
  if (!stopped() && corners) result.value = corners;
}

/**
 * Stops measuring.
 */
export function stop() {
  pool.stop();
}

// a new shape: the last measure no longer fits it
watch(Setup.soup, () => (result.value = undefined));
