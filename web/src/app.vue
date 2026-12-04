<script setup lang="ts">
  /**
   * The app shell: a top bar (the mark, the model in brief, the printer and the account), the 3D
   * view with the View menu and the map's key, and the pipeline on the right (see `pipeline.vue`),
   * where a stage stepped into opens in place, with Cancel and Done (Esc and Enter), and at its
   * foot the export. A banner over the view names the stage, with undo and redo (Ctrl or ⌘ Z, and
   * with Shift, or Y), and in the stages that have them the rotate rings' toggle (R) and a reset.
   * An STL file can be dropped anywhere, or picked from the drop zone shown until one is open.
   */
  import { onMounted, onUnmounted, useTemplateRef } from "vue";

  import Key from "./components/key.vue";
  import Mark from "./components/mark.vue";
  import Pipeline from "./components/pipeline.vue";
  import Printer from "./components/printer.vue";
  import View from "./components/view.vue";
  import Viewer from "./components/viewer.vue";
  import * as Edit from "./services/edit.ts";
  import * as Export from "./services/export.ts";
  import * as Model from "./services/model.ts";
  import * as Print from "./services/print.ts";
  import * as Stage from "./services/stage.ts";

  const picker = useTemplateRef("picker");
  const formats = useTemplateRef("formats");
  const closing = useTemplateRef<HTMLDialogElement>("closing");

  /**
   * Closes the open menus (the `details` dropdowns), but the one holding `within` if any.
   */
  function shut(within?: Node) {
    for (const menu of document.querySelectorAll<HTMLDetailsElement>("details.dropdown[open]"))
      if (!within || !menu.contains(within)) menu.open = false;
  }
  const outside = (event: PointerEvent) => shut(event.target as Node);
  onMounted(() => document.addEventListener("pointerdown", outside));
  onUnmounted(() => document.removeEventListener("pointerdown", outside));

  /**
   * Esc closes an open menu. Otherwise, in a stage: Enter keeps its changes, Esc drops them, Ctrl
   * or ⌘ Z undoes and with Shift (or Y) redoes, and R shows or hides the rotate rings in those that
   * have them. Typing in a field keeps its own keys (but Esc), and Enter on a button presses it.
   */
  function key(event: KeyboardEvent) {
    if (event.key === "Escape" && document.querySelector("details.dropdown[open]")) {
      shut();
      event.preventDefault();
      return;
    }
    if (!Edit.open.value || event.isComposing || event.altKey) return;
    const target = event.target as HTMLElement;
    const typing =
      target.isContentEditable ||
      target.matches("textarea, select, input:not([type=range], [type=checkbox], [type=radio])");
    if (typing && event.key !== "Escape") return;
    if (event.key === "Enter" && target.matches("button, summary, a")) return;
    const command = event.ctrlKey || event.metaKey;
    const letter = event.key.toLowerCase();
    if (event.key === "Enter") Edit.done();
    else if (letter === "r" && !command && Edit.open.value.rings)
      Stage.rings.value = !Stage.rings.value;
    else if (event.key === "Escape") Edit.cancel();
    else if (command && (letter === "y" || (letter === "z" && event.shiftKey))) Edit.redo();
    else if (command && letter === "z") Edit.undo();
    else return;
    event.preventDefault();
  }
  onMounted(() => window.addEventListener("keydown", key));
  onUnmounted(() => window.removeEventListener("keydown", key));

  /**
   * Exports an STL from the export's other formats, closing them.
   */
  function stl() {
    formats.value!.open = false;
    Export.download("stl");
  }

  /**
   * Opens the file chosen in `input`, then clears it, so the same file can be chosen again later.
   */
  function pick(input: HTMLInputElement) {
    Model.open(input.files?.[0]);
    input.value = "";
  }
</script>

<template>
  <div
    class="flex h-dvh flex-col bg-base-200"
    @dragover.prevent
    @drop.prevent="Model.open($event.dataTransfer?.files[0])"
  >
    <!-- the top bar: the mark and the model in brief on the left; the printer (its profile, whether
    or not a model's open) and the account on the right -->
    <header class="flex h-14 items-stretch border-b border-base-300 bg-base-100">
      <div class="flex min-w-0 flex-1 items-center gap-5 px-5">
        <div class="flex shrink-0 items-center gap-2.5">
          <Mark class="size-7 text-primary" />
          <span class="font-semibold tracking-tight">MossFDM</span>
        </div>
        <!-- the model in brief, and closing it (after a confirm: its work goes with it) -->
        <div
          v-if="Model.current.value"
          class="flex min-w-0 items-center gap-3 border-l border-base-300 pl-5"
        >
          <div class="flex min-w-0 flex-col leading-tight">
            <span class="truncate text-sm font-medium" :title="Model.current.value.name">
              {{ Model.current.value.name }}
            </span>
            <span class="truncate text-xs text-base-content/60 tabular-nums">
              {{ Model.brief.value }}
            </span>
          </div>
          <button
            class="btn btn-square btn-ghost btn-xs"
            title="Close this model"
            :disabled="!!Edit.open.value"
            @click="closing?.showModal()"
          >
            <!-- a cross -->
            <svg
              viewBox="0 0 24 24"
              class="size-4"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2 px-5">
        <!-- the printer, in brief, opening its settings -->
        <details class="dropdown dropdown-end">
          <summary
            class="btn gap-1.5 border-base-300 bg-base-100 px-2.5 font-normal btn-sm"
            :title="`Printer: ${Print.nozzle.value} mm nozzle, ${Print.height.value} mm layers, ${Print.limit.value}° overhangs`"
          >
            <!-- a printer: its frame, gantry and head over the plate -->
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
              <path d="M4 21V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16" />
              <path d="M3 21h18" />
              <path d="M4 8h16" />
              <path d="M10 8v3l2 2 2-2V8" />
              <path d="M8 18h8" />
            </svg>
            <span class="tabular-nums">
              {{ Print.nozzle.value }} mm · {{ Print.height.value }} mm · {{ Print.limit.value }}°
            </span>
          </summary>
          <div
            class="dropdown-content z-10 mt-2 w-72 rounded-box border border-base-300 bg-base-100 p-4 text-sm"
          >
            <Printer />
          </div>
        </details>

        <!-- the account: a placeholder until sign-in comes -->
        <div
          class="grid size-8 shrink-0 place-items-center rounded-full border border-base-300 bg-base-200 text-base-content/40"
          title="Your account (coming soon)"
        >
          <svg
            viewBox="0 0 24 24"
            class="size-4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 8 0 0 1 16 0" />
          </svg>
        </div>
      </div>
    </header>
    <input
      ref="picker"
      type="file"
      accept=".stl"
      hidden
      @change="pick($event.target as HTMLInputElement)"
    />

    <main class="relative flex flex-1 overflow-hidden">
      <div class="relative flex-1">
        <Viewer />
        <View v-if="!Edit.open.value" class="absolute top-5 right-5" />
        <Key class="absolute right-5 bottom-5" />
        <dialog ref="closing" class="modal">
          <div class="modal-box max-w-sm text-sm">
            <h3 class="font-semibold">Close this model?</h3>
            <p class="pt-2 text-base-content/60">Its pose and everything worked out from it go.</p>
            <form method="dialog" class="modal-action">
              <button class="btn btn-sm">Cancel</button>
              <button class="btn btn-primary btn-sm" @click="Model.close()">Close</button>
            </form>
          </div>
          <form method="dialog" class="modal-backdrop"><button>Close</button></form>
        </dialog>
        <!-- the stage stepped into -->
        <div
          v-if="Edit.open.value"
          class="absolute top-5 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full border border-base-300 bg-base-100 px-4 py-1.5 text-sm"
        >
          <span class="font-semibold">{{ Edit.open.value.label }}</span>
          <div class="flex">
            <button
              class="btn btn-square btn-ghost btn-xs"
              title="Undo (Ctrl Z)"
              :disabled="!Edit.undoable.value"
              @click="Edit.undo()"
            >
              <svg
                viewBox="0 0 24 24"
                class="size-4"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M9 14 4 9l5-5" />
                <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
              </svg>
            </button>
            <button
              class="btn btn-square btn-ghost btn-xs"
              title="Redo (Ctrl Shift Z)"
              :disabled="!Edit.redoable.value"
              @click="Edit.redo()"
            >
              <svg
                viewBox="0 0 24 24"
                class="size-4"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m15 14 5-5-5-5" />
                <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
              </svg>
            </button>
          </div>
          <!-- in stages that have them: the rotate rings, shown or hidden (R), and a way back to
          the model as it came -->
          <template v-if="Edit.open.value.rings || Edit.open.value.reset">
            <span class="h-4 w-px bg-base-300" />
            <div class="flex">
              <button
                v-if="Edit.open.value.rings"
                class="btn btn-square btn-ghost btn-xs"
                :class="{ 'text-primary': Stage.rings.value }"
                :title="
                  Stage.rings.value ? 'Hide the rotate rings (R)' : 'Show the rotate rings (R)'
                "
                @click="Stage.rings.value = !Stage.rings.value"
              >
                <!-- two rings round a centre -->
                <svg
                  viewBox="0 0 24 24"
                  class="size-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <ellipse cx="12" cy="12" rx="9" ry="3.5" />
                  <ellipse cx="12" cy="12" rx="3.5" ry="9" />
                  <circle cx="12" cy="12" r="1" />
                </svg>
              </button>
              <button
                v-if="Edit.open.value.reset"
                class="btn btn-square btn-ghost btn-xs"
                :title="Edit.open.value.reset.title"
                @click="Edit.open.value.reset.run()"
              >
                <!-- an arrow turning back -->
                <svg
                  viewBox="0 0 24 24"
                  class="size-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                </svg>
              </button>
            </div>
          </template>
          <!-- the dividers sit evenly: the icon buttons carry a little padding of their own, so the
          words are nudged to match -->
          <span class="h-4 w-px bg-base-300" />
          <span class="ml-1 text-base-content/60">Enter to apply · Esc to cancel</span>
        </div>

        <!-- nothing open yet -->
        <div
          v-if="!Model.current.value"
          class="pointer-events-none absolute inset-0 grid place-items-center p-5"
        >
          <div
            class="pointer-events-auto flex max-w-sm flex-col items-center gap-3 rounded-box border border-dashed border-base-300 bg-base-100 px-10 py-9 text-center"
          >
            <div class="grid size-11 place-items-center rounded-full bg-primary/10 text-primary">
              <svg
                viewBox="0 0 24 24"
                class="size-5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path
                  d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"
                />
              </svg>
            </div>
            <div>
              <h1 class="font-semibold">Drop an STL file to start</h1>
              <p class="mt-1 text-sm text-base-content/60">
                Your model stays on this computer. Nothing is uploaded.
              </p>
            </div>
            <button class="btn mt-1 btn-primary btn-sm" @click="picker?.click()">
              Choose file
            </button>
          </div>
        </div>

        <div
          v-if="Model.error.value"
          role="alert"
          class="absolute top-5 left-1/2 alert -translate-x-1/2 alert-soft alert-error"
        >
          {{ Model.error.value }}
        </div>
      </div>

      <!-- the pipeline, the stage stepped into open in it, and at its foot the export -->
      <aside
        v-if="Model.current.value"
        class="flex w-80 shrink-0 flex-col border-l border-base-300 bg-base-100 text-sm"
      >
        <Pipeline class="flex-1 overflow-y-auto" />
        <footer class="border-t border-base-300 p-4">
          <!-- the export: 3MF, STL behind the arrow, once everything's worked out -->
          <div class="flex w-full">
            <button
              class="btn flex-1 rounded-r-none btn-primary"
              :disabled="!Export.ready.value"
              @click="Export.download('3mf')"
            >
              <span v-if="Export.working.value" class="loading loading-xs loading-spinner" />
              Export 3MF
            </button>
            <details ref="formats" class="dropdown dropdown-end dropdown-top">
              <!-- not ready, it can't be opened by keyboard either -->
              <summary
                class="btn rounded-l-none border-l-primary-content/25 px-3 btn-primary"
                :class="{ 'btn-disabled': !Export.ready.value }"
                :tabindex="Export.ready.value ? undefined : -1"
                :aria-disabled="!Export.ready.value"
                title="Other formats"
                @click="(event) => Export.ready.value || event.preventDefault()"
              >
                <svg
                  viewBox="0 0 24 24"
                  class="size-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </summary>
              <ul
                class="menu dropdown-content z-10 mb-2 w-44 rounded-box border border-base-300 bg-base-100 p-1"
              >
                <li>
                  <button @click="stl()">Export STL</button>
                </li>
              </ul>
            </details>
          </div>
        </footer>
      </aside>
    </main>
  </div>
</template>
