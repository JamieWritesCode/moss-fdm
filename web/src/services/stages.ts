import { computed, watch } from "vue";

import * as Edit from "./edit.ts";
import * as Fill from "./fill.ts";
import * as Model from "./model.ts";
import * as Orientation from "./orientation.ts";
import * as Pipeline from "./pipeline.ts";
import * as Print from "./print.ts";
import * as Repair from "./repair.ts";
import * as Runner from "./runner.ts";
import * as Sculpt from "./sculpt.ts";
import * as Setup from "./setup.ts";
import * as Supports from "./supports.ts";
import * as Thickness from "./thickness.ts";
import * as Visibility from "./visibility.ts";

/**
 * The pipeline's stages as the list reads them (see `pipeline.ts`): each one's name, where it's
 * got (`state`) and what it came to, in brief (`summary`); and stepping into each.
 */

/**
 * Where a stage has got: `done`; `skipped` (off, or nothing to change: fine as it is, nothing
 * needed); `busy` working it out (with how far, where that's known); `waiting` for one before it;
 * or needing the user (`you`).
 */
type State = "done" | "skipped" | "busy" | "waiting" | "you";

/**
 * A stage as the list shows it, and whether it can't be stepped into yet (until the model's set
 * up, only the model and its pose can be).
 */
type Row = { name: Pipeline.Name; label: string; state: State; summary: string; locked: boolean };

/**
 * The stages' names as shown.
 */
const LABELS: Record<Pipeline.Name, string> = {
  model: "Model",
  pose: "Pose",
  sculpt: "Resculpt",
  thicken: "Thicken",
  fill: "Fill",
  orient: "Orientation",
  supports: "Supports",
};

/**
 * A share (0 to 1) as a percentage.
 */
const percent = (share: number) => `${Math.round(share * 100)}%`;

/**
 * Where each stage has got, in order.
 */
export const rows = computed<Row[]>(() =>
  Pipeline.STAGES.map((name) => {
    const [state, summary] = report(name);
    const locked = !Setup.model.value && name !== "model" && name !== "pose";
    return { name, label: LABELS[name], state, summary, locked };
  }),
);

/**
 * Where `stage` has got, and what it came to.
 */
function report(stage: Pipeline.Name): [State, string] {
  const doing = Runner.running.value;
  const queued = (...jobs: Runner.Job[]) => jobs.some((job) => Runner.queued.has(job));
  if (stage === "model") {
    if (Repair.working.value) return ["busy", "Repairing…"];
    if (Repair.report.value?.repaired === false) return ["done", "Left as it came"];
    return ["done", `${Repair.triangles.value.toLocaleString()} triangles`];
  }
  if (stage === "pose") {
    if (!Setup.model.value) return ["you", "Set its front and size"];
    if (doing === "visibility")
      return ["busy", `Measuring visibility ${percent(Visibility.progress.value ?? 0)}`];
    return ["done", `${Setup.height.value.toFixed(1)} mm tall`];
  }
  // the rest wait for the pose, and for a stage before them stepped into
  if (!Setup.model.value) return ["waiting", "After posing"];
  if (Pipeline.waiting(stage)) return ["waiting", "Waiting"];
  if (stage === "sculpt")
    return Sculpt.sculpted.value ? ["done", "Bent by hand"] : ["skipped", "Off"];
  if (stage === "thicken") {
    if (!Thickness.enabled.value) return ["skipped", "Off"];
    if (doing === "measure") return ["busy", `Measuring ${percent(Thickness.progress.value)}`];
    if (doing === "thicken") return ["busy", "Thickening…"];
    if (queued("measure", "thicken") || !Thickness.result.value) return ["waiting", "Queued"];
    const { added, volume } = Thickness.result.value;
    return ["done", `${added.toFixed(0)} mm³ added (${((added / volume) * 100).toFixed(1)}%)`];
  }
  if (stage === "fill") {
    const { hidden, gaps } = Fill.settings;
    if (!hidden && !gaps) return ["skipped", "Off"];
    if (doing === "gaps") return ["busy", "Measuring gaps…"];
    if (doing === "fill") return ["busy", "Filling…"];
    if (queued("gaps", "fill") || !Fill.result.value) return ["waiting", "Queued"];
    const { blobs, gaps: closed } = Fill.result.value;
    const parts = [hidden && `${blobs} hidden`, gaps && `${closed} gaps`].filter(Boolean);
    return ["done", `${parts.join(", ")} filled`];
  }
  if (stage === "orient") {
    if (doing === "orient")
      return [
        "busy",
        Orientation.stale.value || !Orientation.judged.value.length
          ? `Searching ${percent(Orientation.progress.value)}`
          : "Checking suggestions…",
      ];
    if (queued("orient")) return ["waiting", "Queued"];
    if (Print.flat.value) return ["done", "Upright on its flat base"];
    return [
      "done",
      Orientation.title({ tilt: Orientation.tilt.value, lean: Orientation.lean.value }),
    ];
  }
  // the supports
  if (doing === "check") return ["busy", "Checking layers…"];
  if (doing === "supports") return ["busy", "Building…"];
  const built = Supports.built.value;
  if (queued("check", "supports") || !built) return ["waiting", "Queued"];
  const floating = built.floating ? `, ${built.floating} floating` : "";
  return [built.floating ? "you" : "done", `${built.feet + built.landed} feet${floating}`];
}

/**
 * Steps into `stage` (its edit mode), unless one's already open.
 */
export function enter(stage: Pipeline.Name) {
  if (Edit.open.value) return;
  ({
    model,
    pose,
    sculpt: Sculpt.edit,
    thicken: Thickness.edit,
    fill: Fill.edit,
    orient: Orientation.edit,
    supports: Supports.edit,
  })[stage]();
}

/**
 * Steps into the model: how it's repaired and simplified; Cancel puts them back.
 */
function model() {
  const state = () => ({ repair: Repair.enabled.value, tolerance: Repair.tolerance.value });
  const start = state();
  Edit.enter({
    name: "model",
    label: "Model",
    discard: () => {
      Repair.enabled.value = start.repair;
      Repair.tolerance.value = start.tolerance;
    },
  });
}

/**
 * Steps into posing, how low it's looked at from (set there too) undone and put back with it.
 */
function pose() {
  Setup.edit({
    save: () => Visibility.lowest.value,
    load: (lowest) => (Visibility.lowest.value = lowest as number),
  });
}

// a new model, once repaired, opens on setting its pose and scale (once per model)
let opened: Model.Model | undefined;
watch([Model.current, Repair.working, Edit.open], ([current, working]) => {
  if (!current || working || current === opened || Setup.model.value || Edit.open.value) return;
  opened = current;
  pose();
});
