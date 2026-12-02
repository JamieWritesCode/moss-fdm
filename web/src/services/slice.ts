import type * as Engine from "@moss-fdm/engine";
import { shallowRef, watch } from "vue";

import * as Fill from "./fill.ts";
import * as Orientation from "./orientation.ts";
import * as Pool from "./pool.ts";
import * as Print from "./print.ts";
import * as Runner from "./runner.ts";
import * as Setup from "./setup.ts";
import * as Supports from "./supports.ts";

/**
 * The layer check of the model as placed, with any fill (see the engine's `Orient.inspect`): what
 * needs support, the picture to paint, what the orientation costs and where its support tips land.
 * The runner's `check` job, after the orientation; while it's to be done again, there's no result.
 */

// one worker
const pool = Pool.create("inspect", 1);

/**
 * The latest check, while it's up to date.
 */
export const result = shallowRef<ReturnType<typeof Engine.Orient.inspect>>();

Runner.define("check", {
  stage: "orient",
  run: async (stopped) => {
    const soup = Fill.printed.value;
    if (!soup) return;
    const found = await pool.run(soup, Orientation.rotation.value, {
      height: Print.height.value,
      width: Print.width.value,
      nozzle: Print.nozzle.value,
      angle: Print.limit.value,
      visible: Orientation.visible.value,
      elevation: Print.lift.value,
      spacing: Supports.settings.spacing,
      tip: Supports.settings.tip,
      clearance: Supports.settings.clearance,
      trunk: Supports.settings.trunk,
    });
    if (!stopped()) result.value = found;
  },
  stop: () => pool.stop(),
});

// to be done again, or with no model set up, the last check no longer holds
watch(
  () => Runner.pending("check"),
  (pending) => pending && (result.value = undefined),
);
watch(Setup.model, () => (result.value = undefined));
