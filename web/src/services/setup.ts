import type * as Engine from "@moss-fdm/engine";
import { Quaternion } from "three";
import { computed, nextTick, ref, shallowRef, watch } from "vue";

import * as Edit from "./edit.ts";
import * as Model from "./model.ts";

/**
 * Setting up: the user stands the model as it's displayed, best side to the viewer (who looks
 * along +Y, so the front faces −Y), and sizes it against a ruler, in the pose stage's edit mode
 * (see `edit.ts`). Done bakes the pose and scale in, so its own +Z is up and −Y its front;
 * everything else waits for that. Stepping in again and changing them sets it up afresh.
 */

type Rotation = Engine.Orient.Rotation;

/**
 * The pose being set, as a turn from the model as it is.
 */
export const pose = shallowRef<Rotation>([0, 0, 0, 1]);

/**
 * Every turn baked into the model so far, so a fresh copy of its mesh can be turned the same way.
 */
export const baked = shallowRef<Rotation>([0, 0, 0, 1]);

/**
 * The scale being set (%, of the model as imported), and the scale baked in so far.
 */
export const scale = ref(100);
export const scaled = ref(100);

/**
 * The open model once it's set up.
 */
export const model = shallowRef<Model.Model>();

/**
 * The set-up model's triangle soup, upright, as it's shaped.
 */
export const soup = computed(() => {
  void Model.shape.value;
  return model.value && Model.soup(model.value);
});

/**
 * How much the model's mesh is still to be scaled by, to the scale being set.
 */
export const factor = computed(() => scale.value / scaled.value);

/**
 * The lowest and highest the model's mesh reaches in its pose, before scaling.
 */
const extent = computed(() => {
  void Model.shape.value;
  const current = Model.current.value;
  if (!current) return { lowest: 0, highest: 0 };
  // heights only: the turn's matrix's third row
  const [x, y, z, w] = pose.value;
  const [r0, r1, r2] = [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  const positions = Model.soup(current);
  let [lowest, highest] = [Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const z = r0 * positions[i]! + r1 * positions[i + 1]! + r2 * positions[i + 2]!;
    lowest = Math.min(lowest, z);
    highest = Math.max(highest, z);
  }
  return { lowest, highest };
});

/**
 * How far the model in its pose and scale is raised to rest on the plate, and how tall it stands
 * (mm).
 */
export const lift = computed(() => -extent.value.lowest * factor.value);
export const height = computed(() => (extent.value.highest - extent.value.lowest) * factor.value);

/**
 * Steps into setting the pose and scale, with the rotate rings and the ruler out; Done bakes them
 * in (see `confirm`). Anything else set in the stage (`also`: how to take its state and go back to
 * it) is undone and put back with them.
 */
export function edit(also?: { save: () => unknown; load: (state: unknown) => void }) {
  const state = () => ({ pose: pose.value, scale: scale.value, also: also?.save() });
  const load = (saved: ReturnType<typeof state>) => {
    pose.value = saved.pose;
    scale.value = saved.scale;
    also?.load(saved.also);
  };
  const start = state();
  Edit.enter({
    name: "pose",
    label: "Pose",
    rings: true,
    reset: { title: "Reset to the model as it came, at the size it was sculpted", run: reset },
    apply: confirm,
    discard: () => load(start),
    save: state,
    load: (saved) => load(saved as typeof start),
  });
}

/**
 * Takes the pose turned to on the stage.
 */
export function turn(next: Rotation) {
  pose.value = next;
  Edit.record();
}

/**
 * Turns the pose back to the model as it is, at the size it was sculpted.
 */
export function reset() {
  pose.value = [0, 0, 0, 1];
  scale.value = 100;
  Edit.record();
}

/**
 * Makes `change` to the model's mesh, setting it up afresh round it if it was set up (what came
 * after is undone first, then worked out again on the new mesh), with the same pose and scale.
 */
export async function again(change: () => void) {
  const current = model.value;
  if (current) {
    model.value = undefined;
    await nextTick();
  }
  change();
  if (current) model.value = current;
}

/**
 * Bakes the pose and scale in, setting the model up. Set up already, it's set up afresh only if
 * they changed: what came after is undone first (shaping goes back as the pose is turned), then
 * worked out again.
 */
async function confirm() {
  const current = Model.current.value;
  if (!current) return;
  const [x, y, z] = pose.value;
  if (model.value && !x && !y && !z && factor.value === 1) return;
  if (model.value) {
    model.value = undefined;
    await nextTick();
  }
  Model.turn(pose.value, factor.value);
  const total = new Quaternion(...pose.value).multiply(new Quaternion(...baked.value));
  baked.value = total.toArray() as Rotation;
  scaled.value = scale.value;
  pose.value = [0, 0, 0, 1];
  model.value = current;
}

// a new model starts here
watch(Model.current, () => {
  model.value = undefined;
  baked.value = [0, 0, 0, 1];
  pose.value = [0, 0, 0, 1];
  scale.value = scaled.value = 100;
});
