<script setup lang="ts">
  /**
   * The View menu, once set up: a button in the corner of the 3D view naming the map shown, opening
   * the maps (the key to the one shown is in the view's corner, see `key.vue`) and the overlays
   * offered where the model is (`Heatmap.offered`). Hidden while a stage is stepped into. What
   * isn't ready yet is muted and says what it's waiting for. It's a `details` element, closed by
   * Esc or a click outside (see `app.vue`).
   */
  import * as Heatmap from "../services/heatmap.ts";
  import * as Setup from "../services/setup.ts";
</script>

<template>
  <details v-if="Setup.model.value" class="dropdown dropdown-end">
    <summary
      class="btn gap-2 border-base-300 bg-base-100 font-normal btn-sm"
      title="What's shown on the model"
    >
      <!-- an eye -->
      <svg
        viewBox="0 0 24 24"
        class="size-4 text-base-content/60"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      {{ Heatmap.shown.value?.label ?? "Off" }}
    </summary>
    <div
      class="dropdown-content z-10 mt-2 flex w-64 flex-col gap-4 rounded-box border border-base-300 bg-base-100 p-4 text-sm"
    >
      <!-- the map: one at a time, its key in the view's corner; one not ready can't be picked -->
      <section class="flex flex-col gap-0.5">
        <span class="mb-1 font-semibold">Map</span>
        <label
          v-for="map in Heatmap.offered.value.maps"
          :key="map.kind"
          class="flex cursor-pointer items-center gap-2.5 rounded-field px-2 py-1 hover:bg-base-200"
          :class="{ 'text-base-content/40': map.ready && !map.ready() }"
        >
          <input
            type="radio"
            name="map"
            class="radio radio-xs radio-primary"
            :checked="Heatmap.kind.value === map.kind"
            :disabled="map.ready && !map.ready()"
            @change="Heatmap.kind.value = map.kind"
          />
          <span class="flex-1">{{ map.label }}</span>
          <span v-if="map.ready && !map.ready()" class="text-xs">{{ map.hint }}</span>
        </label>
      </section>

      <template v-if="Heatmap.offered.value.overlays.length">
        <div class="border-t border-base-300" />

        <!-- the overlays, any number at once -->
        <section class="flex flex-col gap-0.5">
          <span class="mb-1 font-semibold">Show</span>
          <label
            v-for="overlay in Heatmap.offered.value.overlays"
            :key="overlay.label"
            class="flex cursor-pointer items-center gap-2.5 rounded-field px-2 py-1 hover:bg-base-200"
            :class="{ 'text-base-content/40': !overlay.ready() }"
          >
            <input
              type="checkbox"
              class="checkbox checkbox-xs checkbox-primary [--radius-selector:0.25rem]"
              :checked="overlay.value.value && overlay.ready()"
              :disabled="!overlay.ready()"
              @change="overlay.value.value = !overlay.value.value"
            />
            <span class="shrink-0" :class="overlay.swatch" :style="{ background: overlay.color }" />
            <span class="flex-1">{{ overlay.label }}</span>
            <span v-if="!overlay.ready()" class="text-xs">{{ overlay.hint }}</span>
          </label>
        </section>
      </template>
    </div>
  </details>
</template>
