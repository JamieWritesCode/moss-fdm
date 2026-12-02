<script setup lang="ts">
  /**
   * A labelled slider: its name (with a hint on hover) and its value as it reads, above the range.
   */
  defineProps<{
    label: string;
    shown: string;
    hint?: string;
    min: number;
    max: number;
    step?: number;
  }>();
  const value = defineModel<number>({ required: true });
</script>

<template>
  <label class="flex flex-col gap-1.5">
    <span class="flex justify-between text-base-content/60" :title="hint">
      {{ label }}
      <span class="text-base-content tabular-nums">{{ shown }}</span>
    </span>
    <input
      v-model.number="value"
      type="range"
      :min="min"
      :max="max"
      :step="step ?? 1"
      class="range range-xs"
    />
  </label>
</template>
