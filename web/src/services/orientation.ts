import * as Engine from "@moss-fdm/engine";
import { computed, ref, shallowRef, watch } from "vue";

import * as Edit from "./edit.ts";
import * as Fill from "./fill.ts";
import * as Pool from "./pool.ts";
import * as Print from "./print.ts";
import * as Runner from "./runner.ts";
import * as Setup from "./setup.ts";
import * as Supports from "./supports.ts";
import * as Visibility from "./visibility.ts";

/**
 * Which way up the set-up model prints (see the engine's `orient.ts`). The search judges an even
 * spread of tilts and leans, then closes in on the best, several at once in workers, and the model
 * turns to the best unless it's been turned by hand (then it keeps that). It's the runner's
 * `orient` job: a new printer, placing or viewing angle makes it `stale`, so it searches again; a
 * new shape or fill only judges the suggestions shown again (keeping the orientation); a new
 * `protect` closes in again from what's judged. Every later check works on the model as placed
 * here.
 */

type Rotation = Engine.Orient.Rotation;
type Option = Engine.Orient.Option;

/**
 * The turn from upright to the current orientation.
 */
export const rotation = shallowRef<Rotation>([0, 0, 0, 1]);

/**
 * How much more a support tip in view costs (see the engine's `Orient.score`).
 */
export const protect = ref(4);

/**
 * The supports' strategies, as `protect`: as few as possible, balanced, or hidden even if it takes
 * more.
 */
export const STRATEGIES = [
  { label: "Fewest", value: 0, hint: "As few supports as possible." },
  { label: "Balanced", value: 4, hint: "Fewer supports, mostly out of view." },
  { label: "Hidden", value: 10, hint: "Supports kept out of view, even if it takes more." },
];

/**
 * Every orientation judged so far.
 */
export const judged = shallowRef<Option[]>([]);

/**
 * Whether the search is running, and how far through it is (0 to 1).
 */
export const searching = ref(false);
export const progress = ref(0);

/**
 * Whether the search is out of date (a new model, printer, placing or viewing angle since), so the
 * next `orient` job searches afresh.
 */
export const stale = ref(true);

// the workers, whether the model's been turned by hand, whether it stays as it is while the
// suggestions are judged again (see `rejudge`), and whether the next job closes in again for a new
// `protect`
const pool = Pool.create("judge");
let touched = false;
let holding = false;
let refining = false;

// what the suggestions were last judged on, so judging them again with nothing new does nothing
let from: Float32Array | undefined;

/**
 * About how many orientations a search judges, for its progress.
 */
const EXPECTED = Engine.Orient.candidates().length + 12;

/**
 * How far (mm) the model turned to the current orientation is raised to rest on the plate, or the
 * lift above it: only its lowest point is needed, from the turn's third row, so nothing is copied.
 */
export const lift = computed(() => {
  const positions = Setup.soup.value;
  if (!positions) return;
  const [x, y, z, w] = rotation.value;
  const [r0, r1, r2] = [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  let lowest = Infinity;
  for (let i = 0; i < positions.length; i += 3)
    lowest = Math.min(lowest, r0 * positions[i]! + r1 * positions[i + 1]! + r2 * positions[i + 2]!);
  return Print.lift.value - lowest;
});

/**
 * How visible each face is (0 to 1): the more of display (the top of a cape) and front views
 * (undersides at the front).
 */
export const visible = computed(() => {
  const shown = Visibility.scores.value;
  const front = Visibility.front.value;
  if (!shown || !front) return;
  return shown.map((value, face) => Math.max(value, front[face]!));
});

/**
 * The current tilt and lean, in degrees.
 */
export const tilt = computed(() => Engine.Orient.angles(rotation.value).tilt);
export const lean = computed(() => Engine.Orient.angles(rotation.value).lean);

/**
 * Turns the model to `next`, by hand.
 */
export function turn(next: Rotation) {
  touched = true;
  rotation.value = next;
  Edit.record();
}

/**
 * Steps into orienting: picking a suggestion, or turning it freely with the rotate rings (each turn
 * undoable); Cancel puts it back.
 */
export function edit() {
  const start = state();
  Edit.enter({
    name: "orient",
    label: "Orientation",
    rings: true,
    discard: () => load(start),
    save: state,
    load: (saved) => load(saved as typeof start),
  });
}

/**
 * The orientation and whether it prints on its flat base (which a turn can tip it off, and turning
 * it on stands it upright), to go back to.
 */
export function state() {
  return { rotation: rotation.value, touched, flat: Print.flat.value };
}

/**
 * Goes back to `saved` (see `state`).
 */
export function load(saved: ReturnType<typeof state>) {
  Print.flat.value = saved.flat;
  rotation.value = saved.rotation;
  touched = saved.touched;
}

/**
 * An orientation's name: upright, or its tilt and lean.
 */
export function title(at: { tilt: number; lean: number }) {
  const [tilt, lean] = [Math.round(at.tilt), Math.round(at.lean)];
  if (!tilt && !lean) return "Upright";
  const side = lean ? `, lean ${lean > 0 ? "right" : "left"} ${Math.abs(lean)}°` : "";
  return `Tilt ${tilt}°${side}`;
}

/**
 * Whether the model is turned to `option`, give or take rounding.
 */
export function chosen(option: Rotation) {
  return option.every((value, i) => Math.abs(value - rotation.value[i]!) < 1e-6);
}

/**
 * What `option` costs at the current `protect`.
 */
export function cost(option: Option) {
  return Engine.Orient.score(option, protect.value);
}

/**
 * Everything judged, best first.
 */
const ranked = computed(() => [...judged.value].sort((a, b) => cost(a) - cost(b)));

/**
 * The best the search found, once it's done.
 */
export const best = computed(() => (searching.value ? undefined : ranked.value[0]));

/**
 * How many suggestions are offered, and how far apart (degrees) they must be.
 */
const OFFERED = 3;
const APART = 10;

/**
 * The best few clearly different suggestions (`APART` degrees from each better one), and upright
 * last if it isn't among them.
 */
export const offered = computed(() => {
  const kept: Option[] = [];
  for (const option of ranked.value) {
    if (kept.length === OFFERED) break;
    const near = (other: Option) =>
      Math.abs(other.tilt - option.tilt) < APART && Math.abs(other.lean - option.lean) < APART;
    if (!kept.some(near)) kept.push(option);
  }
  const upright = judged.value.find((option) => !option.tilt && !option.lean);
  if (upright && !kept.includes(upright)) kept.push(upright);
  return kept;
});

/**
 * Judges those in `list` not judged yet (or, `again`, all of them, in place of everything judged),
 * several at once; false if `stopped` meanwhile, keeping what was judged.
 */
async function evaluate(
  list: { tilt: number; lean: number }[],
  stopped: () => boolean,
  again = false,
) {
  const key = (at: { tilt: number; lean: number }) => `${at.tilt},${at.lean}`;
  const known = new Set(again ? [] : judged.value.map(key));
  const fresh = list.filter((at) => !known.has(key(at)));
  const settings = {
    height: Print.height.value,
    width: Print.width.value,
    nozzle: Print.nozzle.value,
    angle: Print.limit.value,
    visible: visible.value,
    elevation: Print.lift.value,
    // the supports as tuned, so what's reached matches the layer check
    spacing: Supports.settings.spacing,
    tip: Supports.settings.tip,
    clearance: Supports.settings.clearance,
    trunk: Supports.settings.trunk,
  };
  // each counts towards progress as it's in
  let finished = again ? 0 : judged.value.length;
  const found = await Promise.all(
    fresh.map((at) =>
      pool.run(Fill.printed.value!, Engine.Orient.at(at.tilt, at.lean), settings).then((option) => {
        if (option && !stopped()) progress.value = Math.min(++finished / EXPECTED, 0.95);
        return option;
      }),
    ),
  );
  if (stopped() || found.some((option) => !option)) return false;
  // named by the turn asked for, not as read back
  judged.value = [
    ...(again ? [] : judged.value),
    ...fresh.map((at, i) => ({ ...found[i]!, tilt: at.tilt, lean: at.lean })),
  ];
  return true;
}

/**
 * Closes in on the best: tries a step either side, moving to anything better, then smaller steps.
 */
async function refine(stopped: () => boolean) {
  let best = ranked.value[0];
  for (const step of Engine.Orient.STEPS) {
    while (best) {
      const around = Engine.Orient.neighbours(best.tilt, best.lean, step);
      if (!(await evaluate(around, stopped))) return false;
      const top = ranked.value[0]!;
      if (cost(top) >= cost(best)) break;
      best = top;
    }
  }
  return true;
}

/**
 * Searches from scratch: an even spread, then closing in, judging the model as it prints (shaped,
 * with its fill). It's up to date only once it's done (stopped, the next job starts it again).
 */
async function look(stopped: () => boolean) {
  judged.value = [];
  holding = false;
  progress.value = 0;
  // on its flat base, only upright
  const done = Print.flat.value
    ? await evaluate([{ tilt: 0, lean: 0 }], stopped)
    : (await evaluate(Engine.Orient.candidates(), stopped)) && (await refine(stopped));
  if (!done) return;
  progress.value = 1;
  stale.value = false;
}

/**
 * Judges the suggestions shown again, for a new shape or fill, keeping the orientation it's in:
 * their numbers then match what the layer check finds. Stopped, they're kept to judge next time.
 */
async function rejudge(stopped: () => boolean) {
  const shown = offered.value.map(({ tilt, lean }) => ({ tilt, lean }));
  holding = true;
  progress.value = 0;
  await evaluate(shown, stopped, true);
}

/**
 * Searches afresh, as the runner's next job.
 */
export function search() {
  stale.value = true;
  Runner.invalidate("orient");
}

// the runner's job: a fresh search when it's out of date, closing in again for a new `protect`, or
// otherwise judging the suggestions shown again
Runner.define("orient", {
  stage: "orient",
  run: async (stopped) => {
    const printed = Fill.printed.value;
    const fresh = stale.value || !judged.value.length;
    if (!fresh && !refining && printed === from) return;
    // searching until done (stopped, the best of what's judged so far isn't turned to)
    searching.value = true;
    if (fresh) await look(stopped);
    else if (refining && !Print.flat.value) {
      holding = false;
      await refine(stopped);
    } else await rejudge(stopped);
    if (stopped()) return;
    from = printed;
    refining = false;
    searching.value = false;
  },
  stop: () => pool.stop(),
});

// a newly set-up model starts upright, on its flat base if it has one, to be searched for
watch(Setup.model, () => {
  judged.value = [];
  stale.value = true;
  searching.value = false;
  refining = false;
  rotation.value = [0, 0, 0, 1];
  touched = false;
  Print.flat.value = !!Setup.soup.value && Engine.Orient.flat(Setup.soup.value);
});
// standing on its flat base, it's upright again
watch(Print.flat, (flat) => {
  if (!flat) return;
  rotation.value = [0, 0, 0, 1];
  touched = false;
});
// tipped off its flat base (by hand), it's raised and supported as any other; any turn checks the
// layers again
watch(rotation, (turned) => {
  if (Print.flat.value && Engine.Orient.angles(turned).tilt > 1) Print.flat.value = false;
  Runner.invalidate("check");
});
// a new printer, placing or viewing angle searches again; a new `protect` closes in again
watch([Print.limit, Print.height, Print.width, Print.lift, Print.flat, Visibility.lowest], search);
watch(protect, () => {
  refining = true;
  Runner.invalidate("orient");
});

// the model turns to the best a search finds, unless it's been turned by hand
watch(best, (option) => {
  if (!touched && !holding && option) rotation.value = option.rotation;
});
