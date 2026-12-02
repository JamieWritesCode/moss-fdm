import * as Engine from "@moss-fdm/engine";
import { reactive, shallowRef, watch } from "vue";

import * as Edit from "./edit.ts";
import * as Fill from "./fill.ts";
import * as Orientation from "./orientation.ts";
import * as Pool from "./pool.ts";
import * as Print from "./print.ts";
import * as Runner from "./runner.ts";
import * as Setup from "./setup.ts";
import * as Slice from "./slice.ts";

/**
 * Supports (see the engine's `support.ts`): a head on each contact the layer check found (tip, cone
 * and pin, sized for the nozzle), ending where a branch can get down, and branches from each down
 * to the plate, merging as they go, but for short drops onto spots out of view, with rescue passes
 * for anything left floating. Built in a worker on the model as printed (with any fill), in the
 * frame it prints in: the runner's last job.
 */

/**
 * The tip-gap modes on offer: fused into the surface, selective (a layer short under shallow
 * interior undersides only), or a layer short everywhere.
 */
export const GAPS: { label: string; value: Engine.Support.Mode; hint: string }[] = [
  { label: "Fused", value: "fused", hint: "Tips embed 0.1 mm into the model everywhere." },
  {
    label: "Selective",
    value: "selective",
    hint: "A one-layer gap under shallow interior undersides; fused on islands, edges and steep faces.",
  },
  { label: "Gapped", value: "gapped", hint: "A one-layer gap under every tip for easy removal." },
];

/**
 * The tunable support settings, seeded from the printer's nozzle.
 */
export const settings = reactive<Omit<Engine.Support.Settings, "brim">>({
  spacing: Engine.Support.defaults(Print.nozzle.value).spacing,
  tip: Engine.Support.defaults(Print.nozzle.value).tip,
  gap: Engine.Support.defaults(Print.nozzle.value).gap,
  sway: Engine.Support.defaults(Print.nozzle.value).sway,
  trunk: Engine.Support.defaults(Print.nozzle.value).trunk,
  clearance: Engine.Support.defaults(Print.nozzle.value).clearance,
});

/**
 * The supports: their surface (a triangle soup, in the frame the model prints in), how many stand
 * on the plate (`feet`) and on the model (`landed`), how many floating islands rescue branches
 * caught (`rescued`), and how many the layer check still finds starting in mid-air (`floating`).
 */
export const built = shallowRef<{
  positions: Float32Array;
  feet: number;
  landed: number;
  rescued: number;
  floating: number;
}>();

// one worker
const pool = Pool.create("support", 1);

/**
 * Steps into the supports: the strategy (closing in on the orientation again), how the model sits
 * on the plate, the brim and the tuning sliders change them live; Cancel puts them back.
 */
export function edit() {
  const start = {
    protect: Orientation.protect.value,
    orientation: Orientation.state(),
    elevation: Print.elevation.value,
    brim: Print.brim.value,
    ...settings,
  };
  Edit.enter({
    name: "supports",
    label: "Supports",
    discard: () => {
      const { protect, orientation, elevation, brim, ...rest } = start;
      Orientation.load(orientation);
      Print.elevation.value = elevation;
      Orientation.protect.value = protect;
      Print.brim.value = brim;
      Object.assign(settings, rest);
    },
  });
}

Runner.define("supports", {
  stage: "supports",
  run: async (stopped) => {
    const contacts = Slice.result.value?.contacts;
    const soup = Fill.printed.value;
    if (!contacts || !soup) return;
    const done = await pool.run(
      soup,
      Orientation.rotation.value,
      contacts,
      {
        height: Print.height.value,
        width: Print.width.value,
        angle: Print.limit.value,
        nozzle: Print.nozzle.value,
        elevation: Print.lift.value,
        brim: Print.brim.value,
        tip: settings.tip,
        gap: settings.gap,
        sway: settings.sway,
        trunk: settings.trunk,
        clearance: settings.clearance,
      },
      Orientation.visible.value,
    );
    if (!stopped()) built.value = done;
  },
  stop: () => pool.stop(),
});

// to be built again, or with no model set up, the last ones no longer fit
watch(
  () => Runner.pending("supports"),
  (pending) => pending && (built.value = undefined),
);
watch(Setup.model, () => (built.value = undefined));
// a new nozzle updates the default tip width
watch(Print.nozzle, (nozzle) => (settings.tip = Engine.Support.tip(nozzle)));
// spacing changes where contacts land, and the tip, trunk and clearance which of them can be
// reached, so the layers are checked again; everything else only rebuilds the supports
watch(
  () => [settings.spacing, settings.tip, settings.trunk, settings.clearance],
  () => Runner.invalidate("check"),
);
watch(
  () => [Print.brim.value, settings.gap, settings.sway],
  () => Runner.invalidate("supports"),
);
