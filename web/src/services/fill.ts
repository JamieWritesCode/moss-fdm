import * as Engine from "@moss-fdm/engine";
import { computed, reactive, shallowRef, watch } from "vue";

import * as Edit from "./edit.ts";
import * as Gaps from "./gaps.ts";
import * as Runner from "./runner.ts";
import * as Pool from "./pool.ts";
import * as Print from "./print.ts";
import * as Setup from "./setup.ts";
import * as Visibility from "./visibility.ts";

/**
 * Fill: solid added where it helps the model print and no one sees it, of two kinds, each on or
 * off: the hidden space grouped into smooth blobs that join the model (see the engine's `fill.ts`),
 * so gaps no one sees (between a leg and a cape) print solid; and gaps too narrow to print open
 * (between a strap and a body, see `gap.ts`), filled up to where they're seen. Both are off by
 * default for now. It's added to what's printed (`printed`) and drawn on the
 * model. Worked out as the runner's jobs (measuring the gaps first, if they're to be filled).
 */

/**
 * - `hidden`, `gaps`: whether to fill each kind.
 * - `narrower`: gaps narrower than this (mm) are filled (and mapped); the printer's line width to
 *   start.
 * - the rest: see `Engine.Fill.Settings`; `visible` and `smoothing` go for gaps too.
 */
export const settings = reactive({
  hidden: false,
  gaps: false,
  narrower: Print.width.value,
  ...Engine.Fill.DEFAULTS,
});

/**
 * The fill, both kinds together: its surface (a triangle soup in the model's own frame), its
 * volume outside the model (mm³), how many blobs and how many gaps filled.
 */
export const result = shallowRef<{
  positions: Float32Array;
  volume: number;
  blobs: number;
  gaps: number;
}>();

/**
 * What's printed: the model as shaped, with the fill.
 */
export const printed = computed(() => {
  const model = Setup.soup.value;
  if (!model) return;
  const fill = result.value?.positions;
  if (!fill?.length) return model;
  return Engine.Mesh.join([model, fill]);
});

// a worker for each kind
const blobbing = Pool.create("fill", 1);
const closing = Pool.create("close", 1);

/**
 * Steps into filling: the settings change it as they slide; Cancel puts them back.
 */
export function edit() {
  const start = { ...settings };
  Edit.enter({
    name: "fill",
    label: "Fill",
    discard: () => Object.assign(settings, start),
  });
}

// the narrow gaps, measured only when they're to be filled
Runner.define("gaps", {
  stage: "fill",
  run: (stopped) =>
    settings.gaps && !Gaps.result.value ? Gaps.measure(stopped) : Promise.resolve(),
  stop: Gaps.stop,
});

// what the fill was last worked out from, so a job with nothing new does nothing
let from: unknown[] = [];

// the fill, with the current settings, kept unless stopped meanwhile
Runner.define("fill", {
  stage: "fill",
  run: async (stopped) => {
    const volume = Visibility.volume.value;
    const soup = Setup.soup.value;
    const widths = Gaps.result.value;
    const inputs = [JSON.stringify(settings), volume, soup, widths];
    if (result.value && inputs.every((input, i) => input === from[i])) return;
    const { hidden, gaps, narrower, ...chosen } = settings;
    if (!(hidden || gaps) || !volume || !soup || (gaps && !widths)) {
      result.value = undefined;
      return;
    }
    const { visible, smoothing } = chosen;
    const [blobs, closed] = await Promise.all([
      hidden ? blobbing.run({ ...volume }, soup, chosen) : undefined,
      gaps
        ? closing.run(soup, widths!, { ...volume }, { narrower, visible, smoothing })
        : undefined,
    ]);
    // stopped, or a worker failed: nothing kept, so it's tried again next time
    if (stopped() || (hidden && !blobs) || (gaps && !closed)) return;
    from = inputs;
    result.value = {
      positions: Engine.Mesh.join([
        blobs?.positions ?? new Float32Array(),
        closed?.positions ?? new Float32Array(),
      ]),
      volume: (blobs?.volume ?? 0) + (closed?.volume ?? 0),
      blobs: blobs?.blobs ?? 0,
      gaps: closed?.gaps ?? 0,
    };
  },
  stop: () => {
    blobbing.stop();
    closing.stop();
  },
});

// a new shape: the fill no longer fits it, so it goes at once
watch(Setup.soup, () => (result.value = undefined));

// a change to the settings fills again (turning narrow gaps on measures them first)
watch(
  () => settings.gaps,
  () => Runner.invalidate("gaps"),
);
watch(settings, () => Runner.invalidate("fill"));

// a newly set-up model starts with no fill (both kinds off for now), gaps counted at the printer's
// line width
watch(Setup.model, () => {
  settings.hidden = false;
  settings.gaps = false;
  settings.narrower = Print.width.value;
});
