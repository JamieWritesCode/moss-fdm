<script setup lang="ts">
  /**
   * The orientation (see `services/orientation.ts`), the panel of its stage: what the orientation
   * it's in costs, as the layer check finds it (see `services/slice.ts`): how many support tips and
   * how many land in view, the islands and the area needing support, against the best. Then the
   * best few clearly different suggestions (upright among them), ranked by the supports' strategy
   * (see `supports.vue`), with the orientation it's been turned to by hand (with the rotate rings)
   * first when that beats them all. Last, a way to search again (a new shape keeps the orientation
   * it's in).
   */
  import type * as Engine from "@moss-fdm/engine";
  import { computed, ref, watch } from "vue";

  import * as Orientation from "../services/orientation.ts";
  import * as Setup from "../services/setup.ts";
  import * as Slice from "../services/slice.ts";
  import * as Stage from "../services/stage.ts";
  import Readout from "./readout.vue";
  import Section from "./section.vue";

  // the orientation it's in, as judged, and how much worse than the best it is (%)
  const now = computed(() => Slice.result.value?.option);
  const behind = computed(() => {
    const best = Orientation.best.value;
    // turned to it, it's the best (its own judging and the layer check's can differ: it may have
    // been judged before the latest change to the model)
    if (!now.value || !best || Orientation.chosen(best.rotation)) return 0;
    const ideal = Orientation.cost(best);
    return ideal > 0 ? Math.round((Orientation.cost(now.value) / ideal - 1) * 100) : 0;
  });

  // what's shown for it: the latest numbers in, kept (faded) while it's turned or checked again, so
  // the panel doesn't jump
  const shown = ref<Engine.Orient.Option>();
  watch(now, (option) => option && (shown.value = option), { immediate: true });
  watch(Setup.model, () => (shown.value = undefined));
  const stale = computed(() => Stage.turning.value || !now.value);

  // working it out (a spinner), though not while it's being turned
  const busy = computed(() => !Stage.turning.value && (stale.value || Orientation.searching.value));

  // the orientation it's been turned to by hand, when that beats every suggestion: offered first,
  // as best
  const mine = computed(() => {
    const best = Orientation.best.value;
    if (!now.value || !best || Stage.turning.value) return;
    if (Orientation.offered.value.some((option) => Orientation.chosen(option.rotation))) return;
    return Orientation.cost(now.value) < Orientation.cost(best) ? now.value : undefined;
  });
  const cards = computed(() =>
    mine.value ? [mine.value, ...Orientation.offered.value] : Orientation.offered.value,
  );

  /**
   * What an orientation costs, a line each (shown on hovering its row): the support tips it needs
   * and how many land in view, the islands, the overhanging area needing support, and any spots no
   * support can reach.
   */
  function costs(option: Engine.Orient.Option) {
    return [
      `${option.tips} support tips, ${option.seen} in view`,
      `${option.islands} ${option.islands === 1 ? "island" : "islands"}`,
      `${option.area.toFixed(0)} mm² overhangs`,
      ...(option.unreached ? [`${option.unreached} can't be supported`] : []),
    ].join("\n");
  }
</script>

<template>
  <Section action="Search again" :busy="busy" @act="Orientation.search()">
    <!-- how far it's off the best, when it is -->
    <template v-if="!busy && !Stage.turning.value && behind > 0" #status>
      <span class="badge badge-soft badge-sm badge-warning">{{ behind }}% worse than best</span>
    </template>
    <p class="text-xs text-base-content/60">
      Pick a suggestion, or turn it yourself with the rings.
    </p>

    <!-- the suggestions, ranked by the supports' strategy (see `supports.vue`): a row each, its
    name, its support tips, any spots no support can reach, and the best; the rest on hover -->
    <div
      v-if="Orientation.judged.value.length"
      class="flex flex-col divide-y divide-base-300 overflow-hidden rounded-box border border-base-300 bg-base-100"
    >
      <button
        v-for="option in cards"
        :key="option === mine ? 'mine' : `${option.tilt},${option.lean}`"
        class="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-base-200"
        :title="costs(option)"
        @click="Orientation.turn(option.rotation)"
      >
        <input
          type="radio"
          class="pointer-events-none radio radio-xs radio-primary"
          :checked="Orientation.chosen(option.rotation)"
          tabindex="-1"
        />
        <span class="min-w-0 flex-1 truncate font-medium">
          {{ option === mine ? `Yours: ${Orientation.title(option)}` : Orientation.title(option) }}
        </span>
        <span
          v-if="option.unreached"
          class="text-warning tabular-nums"
          :title="`${option.unreached} can't be supported`"
        >
          ⚠ {{ option.unreached }}
        </span>
        <span class="text-base-content/60 tabular-nums">{{ option.tips }} tips</span>
        <span
          v-if="option === (mine ?? Orientation.best.value)"
          class="badge badge-soft badge-xs badge-primary"
        >
          Best
        </span>
      </button>
    </div>

    <!-- the orientation it's in, and what it costs; faded while turned or checked, so nothing
    moves -->
    <template #results>
      <Readout label="Support tips" :stale="stale">
        {{ shown ? `${shown.tips}, ${shown.seen} in view` : "…" }}
      </Readout>
      <Readout label="Islands" :stale="stale">{{ shown?.islands ?? "…" }}</Readout>
      <Readout label="Overhangs" hint="The overhanging area needing support." :stale="stale">
        {{ shown ? `${shown.area.toFixed(0)} mm²` : "…" }}
      </Readout>
    </template>
  </Section>
</template>
