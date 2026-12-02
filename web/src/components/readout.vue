<script setup lang="ts">
  /**
   * A result on one row: what it is (with a hint on hover) on the left, its value in the slot on
   * the right, faded while `stale` (being worked out again, the last one standing meanwhile).
   */
  defineProps<{ label: string; hint?: string; stale?: boolean }>();
</script>

<template>
  <div class="flex justify-between gap-2">
    <span class="text-base-content/60" :title="hint">{{ label }}</span>
    <span class="text-right tabular-nums transition-opacity" :class="{ 'opacity-40': stale }">
      <slot />
    </span>
  </div>
</template>
