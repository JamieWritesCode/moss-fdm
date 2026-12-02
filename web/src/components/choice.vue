<script setup lang="ts" generic="T">
  /**
   * A choice of two to four named options, as a segmented control on its own row under its name
   * (with a hint on hover): a white track, the chosen option filled moss. Each option can carry a
   * hint of its own.
   */
  defineProps<{
    label: string;
    hint?: string;
    options: readonly { label: string; value: T; hint?: string }[];
    disabled?: boolean;
  }>();
  const value = defineModel<T>({ required: true });
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <span class="text-base-content/60" :title="hint">{{ label }}</span>
    <!-- a white track with a hairline, so it reads on white and on grey alike -->
    <div class="flex w-full gap-0.5 rounded-full border border-base-300 bg-base-100 p-0.5">
      <button
        v-for="option in options"
        :key="option.label"
        class="btn h-7 min-h-7 flex-1 rounded-full border-0 px-1 font-medium shadow-none btn-sm"
        :class="value === option.value ? 'btn-primary' : 'btn-ghost text-base-content/70'"
        :disabled="disabled"
        :title="option.hint"
        @click="value = option.value"
      >
        {{ option.label }}
      </button>
    </div>
  </div>
</template>
