<script setup lang="ts">
  /**
   * Resculpting (see `services/sculpt.ts`), the panel of its stage: how far a bend reaches and how
   * much follows the drag (taking every bend off is in the banner).
   */
  import * as Sculpt from "../services/sculpt.ts";
  import Section from "./section.vue";
  import Slider from "./slider.vue";
</script>

<template>
  <Section>
    <p class="text-xs text-base-content/60">
      Drag on the model to bend it; drag off it to orbit. Hovering shades what a press there moves:
      darker follows the drag, lighter bends.
    </p>
    <Slider
      v-model="Sculpt.reach.value"
      label="Reach"
      :shown="`${Sculpt.reach.value} mm`"
      hint="How far from where you press, along the surface, the bend spreads."
      :min="1"
      :max="20"
      :step="0.5"
    />
    <Slider
      v-model="Sculpt.size.value"
      label="Grab"
      :shown="`${Sculpt.size.value.toFixed(1)} mm`"
      hint="How much round where you press follows the drag without bending."
      :min="0.2"
      :max="10"
      :step="0.1"
    />
  </Section>
</template>
