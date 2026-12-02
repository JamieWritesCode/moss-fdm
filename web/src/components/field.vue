<script setup lang="ts">
  /**
   * A setting on one row: its name (with a hint on hover) on the left, and its control (a select, a
   * number field, a small toggle) on the right, in the slot.
   */
  defineProps<{ label: string; hint?: string }>();
</script>

<template>
  <label class="flex min-h-8 items-center justify-between gap-2">
    <span class="text-base-content/60" :title="hint">{{ label }}</span>
    <slot />
  </label>
</template>
