<script setup lang="ts">
  /**
   * The model stage: how it's repaired and simplified, and what that did (see
   * `services/repair.ts`).
   */
  import * as Repair from "../services/repair.ts";
  import Choice from "./choice.vue";
  import Field from "./field.vue";
  import Readout from "./readout.vue";
  import Section from "./section.vue";
</script>

<template>
  <Section>
    <Field label="Repair" hint="Merge overlapping parts into one clean solid.">
      <input
        v-model="Repair.enabled.value"
        type="checkbox"
        class="toggle toggle-primary toggle-sm"
      />
    </Field>
    <Choice
      v-model="Repair.tolerance.value"
      label="Simplify"
      hint="Drop detail finer than the printer can resolve, so every later step is quicker."
      :options="Repair.LEVELS"
      :disabled="!Repair.enabled.value || Repair.report.value?.repaired === false"
    />
    <template #results>
      <template v-if="Repair.report.value?.repaired !== false">
        <Readout label="Shells" hint="Separate parts, merged into one by the repair.">
          {{ Repair.report.value?.shells ?? "…" }}
        </Readout>
        <Readout label="Before simplifying" hint="Triangles as it came.">
          {{ Repair.report.value?.before.toLocaleString() ?? "…" }}
        </Readout>
      </template>
    </template>
  </Section>
</template>
