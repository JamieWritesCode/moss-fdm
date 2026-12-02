<script setup lang="ts">
  /**
   * Visibility (see `services/visibility.ts`), advanced settings in the Pose stage: how low the
   * model is looked at from on display, and how much of it is hidden.
   */
  import * as Edit from "../services/edit.ts";
  import * as Visibility from "../services/visibility.ts";
  import Readout from "./readout.vue";
  import Slider from "./slider.vue";
</script>

<template>
  <Slider
    v-model="Visibility.lowest.value"
    label="Lowest view"
    :shown="`${Visibility.lowest.value}°`"
    hint="The lowest angle it's looked at from on display; below 0° is from under the table. What's seen from there is kept clear of supports and fill."
    :min="-30"
    :max="60"
    :step="5"
    @change="Edit.record()"
  />
  <div class="flex flex-col gap-1">
    <Readout label="Hidden volume" :stale="Visibility.progress.value !== undefined">
      {{ Visibility.scores.value ? `${(Visibility.budget.value ?? 0).toFixed(0)} mm³` : "…" }}
    </Readout>
    <Readout label="Hidden surface" :stale="Visibility.progress.value !== undefined">
      {{ Visibility.scores.value ? `${((Visibility.hidden.value ?? 0) * 100).toFixed(1)}%` : "…" }}
    </Readout>
  </div>
</template>
