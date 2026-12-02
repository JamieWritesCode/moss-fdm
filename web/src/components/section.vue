<script setup lang="ts">
  /**
   * A settings section, laid out the same way everywhere (see "Settings" in AGENTS.md): a header
   * with the title, if any (a quiet heading under the stage's own name: a stage of one section
   * needs none), and, on the right, a spinner while `busy`, the `status` slot (a badge, a
   * progress), and a toggle when bound with `v-model` (named "On" without a title, the hint on
   * it). Off folds it to its header. Beneath: the settings, then the `more` slot
   * behind a quiet "More" row, then the `results` slot (readouts), then one full-width `action`
   * button. The header shows only when there's something in it.
   */
  import { ref } from "vue";

  defineProps<{
    title?: string;
    hint?: string;
    busy?: boolean;
    action?: string;
  }>();
  defineEmits<{ act: [] }>();

  // whether the section's on, when it can be turned off; left unbound, there's no toggle
  const on = defineModel<boolean | undefined>({ default: undefined });

  // whether the advanced settings are out
  const more = ref(false);
</script>

<template>
  <section class="flex flex-col gap-3">
    <header
      v-if="title || busy || on !== undefined || $slots.status"
      class="flex min-h-6 items-center justify-between gap-2"
    >
      <span
        v-if="title"
        class="text-[0.6875rem] font-semibold tracking-wide text-base-content/50 uppercase"
        :title="hint"
      >
        {{ title }}
      </span>
      <span v-else class="text-base-content/60" :title="hint">
        {{ on !== undefined ? "On" : "" }}
      </span>
      <span class="flex items-center gap-2">
        <span v-if="busy" class="loading loading-xs loading-spinner text-base-content/60" />
        <slot name="status" />
        <input
          v-if="on !== undefined"
          v-model="on"
          type="checkbox"
          class="toggle toggle-primary toggle-sm"
          :aria-label="title ?? hint"
        />
      </span>
    </header>

    <template v-if="on !== false">
      <slot />

      <!-- the advanced settings, out of the way -->
      <template v-if="$slots.more">
        <button
          class="flex items-center gap-1 self-start text-xs text-base-content/60 outline-none hover:text-base-content focus-visible:text-base-content"
          :aria-expanded="more"
          @click="more = !more"
        >
          More
          <svg
            viewBox="0 0 24 24"
            class="size-3 transition-transform"
            :class="{ 'rotate-90': more }"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m9 6 6 6-6 6" />
          </svg>
        </button>
        <slot v-if="more" name="more" />
      </template>

      <div v-if="$slots.results" class="flex flex-col gap-1">
        <slot name="results" />
      </div>

      <button v-if="action" class="btn w-full btn-soft btn-primary btn-sm" @click="$emit('act')">
        {{ action }}
      </button>
    </template>
  </section>
</template>
