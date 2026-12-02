<script setup lang="ts">
  /**
   * The key to the map shown (see `services/heatmap.ts`), in a corner of the view: its name, and
   * what its colours mean, from one end of its scale to the other.
   */
  import * as Heatmap from "../services/heatmap.ts";
</script>

<template>
  <div
    v-if="Heatmap.shown.value?.key && Heatmap.colors.value"
    class="flex w-56 flex-col gap-1.5 rounded-box border border-base-300 bg-base-100 px-3 py-2.5 text-xs"
  >
    <span class="font-medium">{{ Heatmap.shown.value.label }}</span>
    <div
      class="h-1.5 rounded-full"
      :style="{ background: `linear-gradient(to right, ${Heatmap.shown.value.scale})` }"
    />
    <div class="flex justify-between text-base-content/60">
      <span>{{ Heatmap.shown.value.key[0] }}</span>
      <span>{{ Heatmap.shown.value.key[1] }}</span>
    </div>
  </div>
</template>
