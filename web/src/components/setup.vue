<script setup lang="ts">
  /**
   * The pose (see `services/setup.ts`), the panel of its stage: the rotate rings and the ruler are
   * out (the rings' toggle and a reset are in the banner), with the scale; behind More, how low
   * it's looked at from (see `visibility.vue`).
   */
  import * as Edit from "../services/edit.ts";
  import * as Setup from "../services/setup.ts";
  import Section from "./section.vue";
  import Slider from "./slider.vue";
  import Visibility from "./visibility.vue";
</script>

<template>
  <Section>
    <p class="text-xs text-base-content/60">
      Stand it as it's displayed, best side to you. Drag the rings to turn it; orbit round to check
      it stands straight. Hover the ruler to see the model at that height.
    </p>
    <!-- each drag of the slider is one undoable change -->
    <Slider
      v-model="Setup.scale.value"
      label="Scale"
      :shown="`${Setup.scale.value}%`"
      hint="Its size against the size it was sculpted. The ruler marks the eye height of each wargaming scale."
      :min="50"
      :max="500"
      @change="Edit.record()"
    />
    <!-- rarely needed: how low it's looked at from -->
    <template #more>
      <Visibility />
    </template>
  </Section>
</template>
