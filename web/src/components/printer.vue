<script setup lang="ts">
  /**
   * The printer profile (see `services/print.ts`): nozzle, layer height and overhang limit.
   */
  import * as Print from "../services/print.ts";
  import Choice from "./choice.vue";
  import Field from "./field.vue";
  import Section from "./section.vue";
  import Slider from "./slider.vue";
</script>

<template>
  <Section title="Printer">
    <Choice v-model="Print.nozzle.value" label="Nozzle" :options="Print.NOZZLES" />
    <Field label="Layer height" hint="How thick each layer prints.">
      <span class="input w-28 input-sm">
        <input v-model.number="Print.height.value" type="number" min="0.04" max="0.4" step="0.02" />
        <span class="text-base-content/60">mm</span>
      </span>
    </Field>
    <Slider
      v-model="Print.limit.value"
      label="Overhang limit"
      :shown="`${Print.limit.value}°`"
      hint="The shallowest slope from the plate the printer manages without support."
      :min="20"
      :max="70"
    />
  </Section>
</template>
