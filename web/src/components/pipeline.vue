<script setup lang="ts">
  /**
   * The pipeline (see `services/stages.ts`) as an accordion: each stage, in order, with where it's
   * got and what it came to. Clicking one steps into it: it opens in place on its settings, with
   * Cancel and Done beneath them, and the rest fade (they can't be stepped into meanwhile, and
   * those after it wait). Until the model's set up, only the model and its pose and scale can be.
   */
  import { ref, watch, type Component } from "vue";

  import * as Edit from "../services/edit.ts";
  import * as Pipeline from "../services/pipeline.ts";
  import * as Stages from "../services/stages.ts";
  import Fill from "./fill.vue";
  import Model from "./model.vue";
  import Orientation from "./orientation.vue";
  import Sculpt from "./sculpt.vue";
  import Pose from "./setup.vue";
  import Supports from "./supports.vue";
  import Thickness from "./thickness.vue";

  // each stage's settings
  const PANELS: Record<Pipeline.Name, Component> = {
    model: Model,
    pose: Pose,
    sculpt: Sculpt,
    thicken: Thickness,
    fill: Fill,
    orient: Orientation,
    supports: Supports,
  };

  // the stage whose settings are drawn: the one open, kept a moment after it closes so it folds
  // away rather than vanishing
  const drawn = ref<Pipeline.Name>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    Pipeline.open,
    (open) => {
      clearTimeout(timer);
      if (open) drawn.value = open;
      else timer = setTimeout(() => (drawn.value = undefined), 200);
    },
    { immediate: true },
  );
</script>

<template>
  <ol class="flex flex-col gap-1 p-2">
    <li
      v-for="row in Stages.rows.value"
      :key="row.name"
      class="rounded-box transition-[opacity,background-color] duration-200"
      :class="[
        Pipeline.open.value === row.name ? 'bg-base-200' : '',
        Pipeline.open.value && Pipeline.open.value !== row.name ? 'opacity-40' : '',
      ]"
    >
      <button
        class="group flex w-full items-center gap-3 rounded-box px-3 py-2.5 text-left transition-colors enabled:cursor-pointer enabled:hover:bg-base-200 disabled:cursor-default"
        :class="{ 'opacity-50': !Pipeline.open.value && row.locked }"
        :disabled="!!Pipeline.open.value || row.locked"
        @click="Stages.enter(row.name)"
      >
        <!-- where it's got -->
        <span class="grid size-5 shrink-0 place-items-center">
          <span
            v-if="row.state === 'busy'"
            class="loading loading-xs loading-spinner text-primary"
          />
          <!-- a tick: moss done, grey fine as it is -->
          <svg
            v-else-if="row.state === 'done' || row.state === 'skipped'"
            viewBox="0 0 24 24"
            class="size-5"
            :class="row.state === 'done' ? 'text-primary' : 'text-base-content/30'"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="m8.5 12 2.5 2.5 4.5-5" />
          </svg>
          <span v-else-if="row.state === 'you'" class="size-2.5 rounded-full bg-warning" />
          <span v-else class="size-3 rounded-full border-2 border-base-300" />
        </span>
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="font-semibold">{{ row.label }}</span>
          <span class="truncate text-xs text-base-content/60 tabular-nums">{{ row.summary }}</span>
        </span>
        <!-- opens it: turns down while it's open -->
        <svg
          viewBox="0 0 24 24"
          class="size-4 shrink-0 text-base-content/40 transition-transform duration-200 group-enabled:group-hover:text-base-content"
          :class="{ 'rotate-90': Pipeline.open.value === row.name }"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>

      <!-- its settings, opening and folding away -->
      <div
        class="grid transition-[grid-template-rows] duration-200 ease-out"
        :class="Pipeline.open.value === row.name ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
      >
        <div class="overflow-hidden">
          <div v-if="drawn === row.name" class="flex flex-col gap-5 px-4 pt-2 pb-4 text-xs">
            <component :is="PANELS[row.name]" />
            <footer class="flex justify-end gap-2 border-t border-base-300 pt-4">
              <button class="btn btn-ghost btn-sm" @click="Edit.cancel()">Cancel</button>
              <button class="btn btn-primary btn-sm" @click="Edit.done()">Done</button>
            </footer>
          </div>
        </div>
      </div>
    </li>
  </ol>
</template>
