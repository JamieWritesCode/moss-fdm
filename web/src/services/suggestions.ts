import type * as Engine from "@moss-fdm/engine";
import { computed, shallowRef, watch } from "vue";

import * as Orientation from "./orientation.ts";
import * as Setup from "./setup.ts";
import * as Slice from "./slice.ts";
import * as Stage from "./stage.ts";

/**
 * What the orientation panel shows (see `components/orientation.vue`): the orientation the model's
 * in, as the layer check judges it, against the suggestions. Kept apart from `orientation.ts`,
 * which the stage depends on through the heatmap, so reading the stage here makes no import cycle.
 */

/**
 * The orientation it's in, as the layer check judged it.
 */
const now = computed(() => Slice.result.value?.option);

/**
 * How much worse than the best (%) the orientation it's in is: none when it's turned to the best
 * (its own judging and the layer check's can differ: it may have been judged before the latest
 * change to the model).
 */
export const behind = computed(() => {
  const best = Orientation.best.value;
  if (!now.value || !best || Orientation.chosen(best.rotation)) return 0;
  const ideal = Orientation.cost(best);
  return ideal > 0 ? Math.round((Orientation.cost(now.value) / ideal - 1) * 100) : 0;
});

/**
 * The orientation it's in, as shown: the latest numbers in, kept (faded, see `stale`) while it's
 * turned or checked again, so the panel doesn't jump.
 */
export const shown = shallowRef<Engine.Orient.Option>();
export const stale = computed(() => Stage.turning.value || !now.value);

/**
 * Whether it's being worked out (a spinner), though not while it's being turned.
 */
export const busy = computed(
  () => !Stage.turning.value && (stale.value || Orientation.searching.value),
);

/**
 * The orientation it's been turned to by hand, when that beats every suggestion: offered first, as
 * best.
 */
export const mine = computed(() => {
  const best = Orientation.best.value;
  if (!now.value || !best || Stage.turning.value) return;
  if (Orientation.offered.value.some((option) => Orientation.chosen(option.rotation))) return;
  return Orientation.cost(now.value) < Orientation.cost(best) ? now.value : undefined;
});

/**
 * The rows: the hand-turned orientation when it's best, then the suggestions.
 */
export const cards = computed(() =>
  mine.value ? [mine.value, ...Orientation.offered.value] : Orientation.offered.value,
);

/**
 * What an orientation costs, a line each (shown on hovering its row): the support tips it needs
 * and how many land in view, the islands, the overhanging area needing support, and any spots no
 * support can reach.
 */
export function costs(option: Engine.Orient.Option) {
  return [
    `${option.tips} support tips, ${option.seen} in view`,
    `${option.islands} ${option.islands === 1 ? "island" : "islands"}`,
    `${option.area.toFixed(0)} mm² overhangs`,
    ...(option.unreached ? [`${option.unreached} can't be supported`] : []),
  ].join("\n");
}

// the latest numbers in are kept; a newly set-up model starts with none
watch(now, (option) => option && (shown.value = option), { immediate: true });
watch(Setup.model, () => (shown.value = undefined));
