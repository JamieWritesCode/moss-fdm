import { computed } from "vue";

import * as Edit from "./edit.ts";

/**
 * The pipeline: everything done to a model on its way to a file, as stages run in order by
 * themselves (see `stages.ts` for how each reads). Any can be stepped into (its edit mode, see
 * `edit.ts`) to change it; while one is, the stages after it wait, and stepping out runs them again
 * with what changed. Only the pose needs the user, as a model comes in.
 */

/**
 * The stages, in order:
 * - `model`: repaired and simplified as it comes in;
 * - `pose`: stood as displayed and sized, by the user (and how low it's looked at from);
 * - `sculpt` (Resculpt): bends by hand, if any;
 * - `thicken`: thin parts brought up to a minimum;
 * - `fill`: hidden space and narrow gaps filled;
 * - `orient`: the print orientation, searched for or turned by hand;
 * - `supports`: what holds it up, and how it's chosen (the strategy the orientation is searched
 *   for by too, and how the model sits on the plate).
 */
export const STAGES = ["model", "pose", "sculpt", "thicken", "fill", "orient", "supports"] as const;
export type Name = (typeof STAGES)[number];

/**
 * The stage stepped into, if any.
 */
export const open = computed(() => Edit.open.value?.name as Name | undefined);

/**
 * Whether `stage` waits, as one before it is stepped into.
 */
export function waiting(stage: Name) {
  return !!open.value && STAGES.indexOf(open.value) < STAGES.indexOf(stage);
}

/**
 * Whether the model is shown as it prints (turned and raised), or, while a stage before orienting
 * is stepped into, standing as displayed.
 */
export const printing = computed(() => !waiting("orient"));
