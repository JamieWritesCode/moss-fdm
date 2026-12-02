<script setup lang="ts">
  /**
   * Supports (see `services/supports.ts`), the panel of their stage: the strategy (which the
   * orientation is searched for by too), how the model sits on the plate, the brim, the tuning
   * sliders behind More, and how they stand.
   */
  import * as Orientation from "../services/orientation.ts";
  import * as Print from "../services/print.ts";
  import * as Supports from "../services/supports.ts";
  import Choice from "./choice.vue";
  import Field from "./field.vue";
  import Readout from "./readout.vue";
  import Section from "./section.vue";
  import Slider from "./slider.vue";

  // tuning sliders behind More, for print testing
  const tuning = [
    {
      key: "tip",
      label: "Tip size",
      min: 0.25,
      max: 1,
      step: 0.05,
      show: (v: number) => `${v.toFixed(2)} mm`,
      hint: "Contact tip width; defaults to 1.25× the nozzle (at least 0.30 mm).",
    },
    {
      key: "spacing",
      label: "Spacing",
      min: 1.5,
      max: 6,
      step: 0.5,
      show: (v: number) => `${v.toFixed(1)} mm`,
      hint: "Minimum distance between support contacts.",
    },
    {
      key: "sway",
      label: "Branch angle",
      min: 20,
      max: 55,
      step: 5,
      show: (v: number) => `${v}°`,
      hint: "How far branches lean from vertical to merge with neighbours.",
    },
    {
      key: "trunk",
      label: "Trunk max",
      min: 2,
      max: 6,
      step: 0.5,
      show: (v: number) => `${v.toFixed(1)} mm`,
      hint: "Widest a merged trunk grows towards the plate.",
    },
    {
      key: "clearance",
      label: "Clearance",
      min: 0.3,
      max: 1.2,
      step: 0.1,
      show: (v: number) => `${v.toFixed(1)} mm`,
      hint: "Gap kept between support branches and the model.",
    },
  ] as const;
</script>

<template>
  <Section>
    <Choice
      v-model="Orientation.protect.value"
      label="Strategy"
      hint="Fewest supports, or kept out of view even if it takes more. The orientation is searched for the same way."
      :options="Orientation.STRATEGIES"
    />
    <!-- how it sits on the plate -->
    <Field
      label="Flat base"
      hint="Print it upright on its flat base, on the plate, with no lift. On when the model has one."
    >
      <input v-model="Print.flat.value" type="checkbox" class="toggle toggle-primary toggle-sm" />
    </Field>
    <Field
      v-if="!Print.flat.value"
      label="Lift"
      hint="How high the model is raised off the plate, so supports hold all of it."
    >
      <span class="input w-28 input-sm">
        <input v-model.number="Print.elevation.value" type="number" min="0" max="10" step="0.5" />
        <span class="text-base-content/60">mm</span>
      </span>
    </Field>
    <Field
      label="Brim"
      hint="How much wider than each support's foot its brim is, to hold it down; 0 for none."
    >
      <span class="input w-28 input-sm">
        <input v-model.number="Print.brim.value" type="number" min="0" max="10" step="0.5" />
        <span class="text-base-content/60">mm</span>
      </span>
    </Field>

    <template #more>
      <Choice
        v-model="Supports.settings.gap"
        label="Tip contact"
        hint="Whether tips embed into the model or stop a layer short for easier removal."
        :options="Supports.GAPS"
      />
      <Slider
        v-for="setting in tuning"
        :key="setting.key"
        v-model="Supports.settings[setting.key]"
        :label="setting.label"
        :shown="setting.show(Supports.settings[setting.key])"
        :hint="setting.hint"
        :min="setting.min"
        :max="setting.max"
        :step="setting.step"
      />
    </template>

    <template #results>
      <Readout label="On the plate" hint="Branches that reach the plate.">
        {{ Supports.built.value?.feet ?? "…" }}
      </Readout>
      <Readout
        label="On the model"
        hint="Branches that come down onto a spot on the model out of view, on a tip that snaps off."
      >
        {{ Supports.built.value?.landed ?? "…" }}
      </Readout>
      <Readout
        v-if="Supports.built.value?.rescued"
        label="Rescued"
        hint="Floating islands caught by an extra fused branch or pillar after the layer check."
      >
        {{ Supports.built.value.rescued }}
      </Readout>
    </template>
  </Section>
</template>
