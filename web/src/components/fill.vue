<script setup lang="ts">
  /**
   * Fill (see `services/fill.ts`): each kind on or off (hidden space, narrow gaps), how narrow a
   * gap counts and how visible a spot may be filled, the finer settings behind More, and the
   * volume it adds (how many of each it filled is in the stage's summary).
   */
  import { computed } from "vue";

  import * as Fill from "../services/fill.ts";
  import * as Runner from "../services/runner.ts";
  import Field from "./field.vue";
  import Readout from "./readout.vue";
  import Section from "./section.vue";
  import Slider from "./slider.vue";

  // the sliders, each with its setting, label, range, step and how its value reads
  const sliders = {
    narrower: {
      key: "narrower",
      label: "Narrower than",
      min: 0.05,
      max: 1,
      step: 0.01,
      show: (v: number) => `${v.toFixed(2)} mm`,
      hint: "Gaps narrower than this are filled; the printer's line width to start.",
    },
    visible: {
      key: "visible",
      label: "Visible up to",
      min: 0,
      max: 0.25,
      step: 0.01,
      show: (v: number) => (v ? `${Math.round(v * 100)}%` : "Hidden only"),
      hint: "How much a spot may be seen and still be filled; fill keeps clear of more, so a gap's mouth stays open.",
    },
    smoothing: {
      key: "smoothing",
      label: "Smoothing",
      min: 0,
      max: 1.5,
      step: 0.1,
      show: (v: number) => `${v.toFixed(1)} mm`,
      hint: "How much the fill is rounded off (in a gap, at most half its width).",
    },
    reach: {
      key: "reach",
      label: "Reach",
      min: 0,
      max: 1,
      step: 0.2,
      show: (v: number) => `${v.toFixed(1)} mm`,
      hint: "How far past the hidden space a blob may grow to close gaps beside it.",
    },
    thinnest: {
      key: "thinnest",
      label: "Thinnest",
      min: 0,
      max: 1.2,
      step: 0.4,
      show: (v: number) => (v ? `${v.toFixed(1)} mm` : "Any"),
      hint: "Hidden space thinner than this is left, so fill doesn't creep along ledges.",
    },
    smallest: {
      key: "smallest",
      label: "Smallest",
      min: 0,
      max: 2,
      step: 0.05,
      show: (v: number) => (v ? `${v.toFixed(2)} mm³` : "Any"),
      hint: "Blobs smaller than this are left.",
    },
  } as const;

  // the sliders shown for the kinds that are on: the main ones, then the finer ones behind More
  const main = computed(() => [
    ...(Fill.settings.gaps ? [sliders.narrower] : []),
    ...(Fill.settings.hidden || Fill.settings.gaps ? [sliders.visible] : []),
  ]);
  const finer = computed(() => [
    ...(Fill.settings.hidden || Fill.settings.gaps ? [sliders.smoothing] : []),
    ...(Fill.settings.hidden ? [sliders.reach, sliders.thinnest, sliders.smallest] : []),
  ]);
</script>

<template>
  <Section>
    <Field label="Hidden space" hint="Fill space no display view sees with smooth solid blobs.">
      <input
        v-model="Fill.settings.hidden"
        type="checkbox"
        class="toggle toggle-primary toggle-sm"
      />
    </Field>
    <Field
      label="Narrow gaps"
      hint="Fill gaps between parts too narrow to print open, up to where they're seen."
    >
      <input v-model="Fill.settings.gaps" type="checkbox" class="toggle toggle-primary toggle-sm" />
    </Field>

    <Slider
      v-for="setting in main"
      :key="setting.key"
      v-model="Fill.settings[setting.key]"
      :label="setting.label"
      :shown="setting.show(Fill.settings[setting.key])"
      :hint="setting.hint"
      :min="setting.min"
      :max="setting.max"
      :step="setting.step"
    />

    <template v-if="finer.length" #more>
      <Slider
        v-for="setting in finer"
        :key="setting.key"
        v-model="Fill.settings[setting.key]"
        :label="setting.label"
        :shown="setting.show(Fill.settings[setting.key])"
        :hint="setting.hint"
        :min="setting.min"
        :max="setting.max"
        :step="setting.step"
      />
    </template>

    <template v-if="Fill.settings.hidden || Fill.settings.gaps" #results>
      <Readout label="Added" :stale="Runner.pending('fill')">
        {{ Fill.result.value ? `${Fill.result.value.volume.toFixed(1)} mm³` : "…" }}
      </Readout>
    </template>
  </Section>
</template>
