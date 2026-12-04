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
  import * as Orientation from "../services/orientation.ts";
  import * as Stage from "../services/stage.ts";
  import * as Suggestions from "../services/suggestions.ts";
  import Readout from "./readout.vue";
  import Section from "./section.vue";
</script>

<template>
  <Section action="Search again" :busy="Suggestions.busy.value" @act="Orientation.search()">
    <!-- how far it's off the best, when it is -->
    <template
      v-if="!Suggestions.busy.value && !Stage.turning.value && Suggestions.behind.value > 0"
      #status
    >
      <span class="badge badge-soft badge-sm badge-warning">
        {{ Suggestions.behind.value }}% worse than best
      </span>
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
      <label
        v-for="option in Suggestions.cards.value"
        :key="option === Suggestions.mine.value ? 'mine' : `${option.tilt},${option.lean}`"
        class="flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-base-200"
        :title="Suggestions.costs(option)"
      >
        <input
          type="radio"
          name="orientation"
          class="radio radio-xs radio-primary"
          :checked="Orientation.chosen(option.rotation)"
          @change="Orientation.turn(option.rotation)"
        />
        <span class="min-w-0 flex-1 truncate font-medium">
          {{
            option === Suggestions.mine.value
              ? `Yours: ${Orientation.title(option)}`
              : Orientation.title(option)
          }}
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
          v-if="option === (Suggestions.mine.value ?? Orientation.best.value)"
          class="badge badge-soft badge-xs badge-primary"
        >
          Best
        </span>
      </label>
    </div>

    <!-- the orientation it's in, and what it costs; faded while turned or checked, so nothing
    moves -->
    <template #results>
      <Readout label="Support tips" :stale="Suggestions.stale.value">
        {{
          Suggestions.shown.value
            ? `${Suggestions.shown.value.tips}, ${Suggestions.shown.value.seen} in view`
            : "…"
        }}
      </Readout>
      <Readout label="Islands" :stale="Suggestions.stale.value">{{
        Suggestions.shown.value?.islands ?? "…"
      }}</Readout>
      <Readout
        label="Overhangs"
        hint="The overhanging area needing support."
        :stale="Suggestions.stale.value"
      >
        {{ Suggestions.shown.value ? `${Suggestions.shown.value.area.toFixed(0)} mm²` : "…" }}
      </Readout>
    </template>
  </Section>
</template>
