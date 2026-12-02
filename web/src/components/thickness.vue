<script setup lang="ts">
  /**
   * Thickness (see `services/thickness.ts`), the panel of its stage: on or off, the minimum, and
   * the finer settings behind More (what it added is in the stage's summary).
   */
  import * as Thickness from "../services/thickness.ts";
  import Section from "./section.vue";
  import Slider from "./slider.vue";

  // the advanced sliders: each with its setting, label, range, step and how its value reads
  const finer = [
    {
      key: "smoothness",
      label: "Smoothness",
      min: 0,
      max: 1,
      step: 0.05,
      show: (v: number) => `${Math.round(v * 100)}%`,
      hint: "How gradually the change blends into the parts around it.",
    },
    {
      key: "growth",
      label: "Max growth",
      min: 0.1,
      max: 1.5,
      step: 0.05,
      show: (v: number) => `${v.toFixed(2)}×`,
      hint: "The most a part may grow, as a multiple of its own thickness.",
    },
    {
      key: "blend",
      label: "Blend",
      min: 1,
      max: 10,
      step: 0.5,
      show: (v: number) => `${v}×`,
      hint: "How far into thicker parts growth reaches, as a multiple of the minimum.",
    },
  ] as const;
</script>

<template>
  <Section v-model="Thickness.enabled.value" hint="Bring thin parts up to a minimum thickness.">
    <Slider
      v-model="Thickness.settings.minimum"
      label="Minimum"
      :shown="`${Thickness.settings.minimum.toFixed(2)} mm`"
      hint="The thinnest any part is left."
      :min="0.05"
      :max="1.5"
      :step="0.05"
    />

    <template #more>
      <Slider
        v-for="setting in finer"
        :key="setting.key"
        v-model="Thickness.settings[setting.key]"
        :label="setting.label"
        :shown="setting.show(Thickness.settings[setting.key])"
        :hint="setting.hint"
        :min="setting.min"
        :max="setting.max"
        :step="setting.step"
      />
    </template>
  </Section>
</template>
