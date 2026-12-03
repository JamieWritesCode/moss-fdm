<script setup lang="ts">
  /**
   * A number the user knows, typed with its unit (the layer height, the lift): taken only once
   * it's entered and kept within `min` and `max`, so a half-typed or empty value never reaches what
   * depends on it.
   */
  const props = defineProps<{ min: number; max: number; step: number; unit: string }>();
  const value = defineModel<number>({ required: true });

  /**
   * Takes what's entered, within range; anything that isn't a number puts the value back.
   */
  function take(event: Event) {
    const input = event.target as HTMLInputElement;
    if (Number.isFinite(input.valueAsNumber))
      value.value = Math.min(props.max, Math.max(props.min, input.valueAsNumber));
    input.value = String(value.value);
  }
</script>

<template>
  <span class="input w-28 input-sm">
    <input :value="value" type="number" :min="min" :max="max" :step="step" @change="take" />
    <span class="text-base-content/60">{{ unit }}</span>
  </span>
</template>
