import { computed, ref, shallowRef, watch } from "vue";

import * as Model from "./model.ts";

/**
 * Edit modes: each stage of the pipeline is stepped into and out of as one (see `pipeline.ts`).
 * While one's open, its panel is open in the pipeline and the stages after it wait; `done` keeps
 * what it changed as one change, `cancel` puts it back as it was on entering. Within it, each
 * change the stage records can be undone and redone.
 */

/**
 * A stage's edit mode: its `name` (which panel shows), what the banner calls it (`label`), what
 * keeping (`apply`, if anything beyond what's already changed) and throwing away (`discard`) its
 * changes does, and, for undoing, how to take (`save`) and go back to (`load`) its state. In the
 * banner too: the rotate rings' toggle, if it turns the model (`rings`), and a way back to the
 * model as it came (`reset`, what it does and how it reads).
 */
type Mode = {
  name: string;
  label: string;
  rings?: boolean;
  reset?: { title: string; run: () => void };
  apply?: () => void;
  discard: () => void;
  save?: () => unknown;
  load?: (state: unknown) => void;
};

/**
 * The edit mode open, if any.
 */
export const open = shallowRef<Mode>();

// the edit mode's states since it was opened, and which one it's at
const states = shallowRef<unknown[]>([]);
const at = ref(0);

/**
 * Whether there's a change to undo, or an undone one to redo.
 */
export const undoable = computed(() => at.value > 0);
export const redoable = computed(() => at.value < states.value.length - 1);

/**
 * Steps into `mode`, unless one's already open.
 */
export function enter(mode: Mode) {
  if (open.value) return;
  open.value = mode;
  states.value = [mode.save?.()];
  at.value = 0;
}

/**
 * Notes a change made in the edit mode open, so it can be undone (anything undone before it is
 * gone).
 */
export function record() {
  if (!open.value?.save) return;
  states.value = [...states.value.slice(0, at.value + 1), open.value.save()];
  at.value = states.value.length - 1;
}

/**
 * Undoes the last change made in the edit mode open.
 */
export function undo() {
  if (!undoable.value) return;
  open.value!.load?.(states.value[--at.value]);
}

/**
 * Redoes the change last undone.
 */
export function redo() {
  if (!redoable.value) return;
  open.value!.load?.(states.value[++at.value]);
}

/**
 * Keeps the changes made in the edit mode open and steps out.
 */
export function done() {
  close()?.apply?.();
}

/**
 * Throws away the changes made in the edit mode open and steps out.
 */
export function cancel() {
  close()?.discard();
}

/**
 * Steps out of the edit mode open, forgetting its states; the edit mode it was.
 */
function close() {
  const mode = open.value;
  open.value = undefined;
  states.value = [];
  at.value = 0;
  return mode;
}

// another model drops whatever was being edited
watch(Model.current, cancel);
