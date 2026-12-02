import { Color } from "three";
import { computed, ref, watch } from "vue";

import * as Fill from "./fill.ts";
import * as Gaps from "./gaps.ts";
import * as Orientation from "./orientation.ts";
import * as Pipeline from "./pipeline.ts";
import * as Print from "./print.ts";
import * as Setup from "./setup.ts";
import * as Slice from "./slice.ts";
import * as Thickness from "./thickness.ts";
import * as Visibility from "./visibility.ts";

/**
 * What's shown on the model: one of these maps, and the overlays. The overhang map, support tips
 * and supports are for the model as it prints (they're measured at the print orientation). Each
 * stage stepped into shows its own map; stepping out shows the model plain.
 * - `overhang`: from the layer check: grey fine, amber close to the limit, red needing support;
 * - `visibility`: grey seen (from all round, or from the front), moss never seen;
 * - `thickness`: how far the surface moved, grey to violet;
 * - `gaps`: gaps between parts narrower than fill's `narrower`: teal, darker the narrower;
 * - `off`: plain grey.
 */
type Kind = "overhang" | "visibility" | "thickness" | "gaps" | "off";

/**
 * The maps' and overlays' colours; grey (`calm`) is the model's own.
 */
export const COLORS = {
  calm: "#c4c2bd",
  mild: "#f0b429",
  severe: "#d22d2d",
  hidden: "#4f8a1c",
  added: "#8b6fd6",
  fill: "#8fb85a",
  tip: "#2f6fd6",
  support: "#a7b6c9",
  gap: "#0f8b8d",
};

// the colours as three.js uses them
const CALM = new Color(COLORS.calm);
const MILD = new Color(COLORS.mild);
const SEVERE = new Color(COLORS.severe);
const HIDDEN = new Color(COLORS.hidden);
const ADDED = new Color(COLORS.added);
const GAP = new Color(COLORS.gap);
const scratch = new Color();

/**
 * The share of views at which a face is fully grey on the visibility map.
 */
const SEEN = 0.5;

/**
 * How far (mm) the surface moves for full colour on the thickness map: the furthest anything moves
 * at a 1mm minimum (about 0.4× the minimum on any model).
 */
const MOVED = 0.4;

/**
 * The maps, as offered: each with its key (the colours along it and what its two ends mean), what
 * it waits for (`ready`, saying `hint` until then), and whether it's only for the model standing as
 * displayed (`shape`) or as it prints (`print`).
 */
export const MAPS: {
  kind: Kind;
  label: string;
  scale?: string;
  key?: [string, string];
  ready?: () => boolean;
  hint?: string;
  only?: "shape" | "print";
}[] = [
  { kind: "off", label: "Off" },
  {
    kind: "overhang",
    label: "Overhangs",
    scale: `${COLORS.calm}, ${COLORS.mild} 25%, ${COLORS.severe}`,
    key: ["Printable", "Needs support"],
    only: "print",
  },
  {
    kind: "visibility",
    label: "Visibility",
    scale: `${COLORS.hidden}, ${COLORS.calm}`,
    key: ["Less visible", "More visible"],
    ready: () => !!Visibility.scores.value,
    hint: "measuring…",
  },
  {
    kind: "thickness",
    label: "Thickness",
    scale: `${COLORS.calm}, ${COLORS.added}`,
    key: ["Unchanged", "Thicker"],
    only: "shape",
  },
  {
    kind: "gaps",
    label: "Narrow gaps",
    scale: `${COLORS.calm}, ${COLORS.gap}`,
    key: ["None", "Narrowest"],
    ready: () => !!Gaps.result.value,
    hint: "with narrow gaps on",
    only: "shape",
  },
];

/**
 * The map shown.
 */
export const kind = ref<Kind>("off");

/**
 * The map shown, as offered (see `MAPS`).
 */
export const shown = computed(() => MAPS.find((map) => map.kind === kind.value));

/**
 * Whether the support tips are marked, and the supports drawn.
 */
export const tips = ref(true);
export const supports = ref(true);

/**
 * Whether the hidden fill is drawn in its own colour (it's printed either way).
 */
export const fill = ref(true);

/**
 * Whether the hidden volume is drawn, with the model see-through around it.
 */
export const volume = ref(false);

/**
 * The overlays, as the View menu offers them: each with its swatch, what it waits for (saying
 * `hint` until then), whether it's only for the model standing as displayed (`shape`) or as it
 * prints (`print`), and whether its feature is on.
 */
const OVERLAYS: {
  label: string;
  value: typeof tips;
  color: string;
  swatch: string;
  ready: () => boolean;
  hint: string;
  only?: "shape" | "print";
  on?: () => boolean;
}[] = [
  {
    label: "Supports",
    value: supports,
    color: COLORS.support,
    swatch: "size-2 rounded-xs",
    ready: () => !!Slice.result.value,
    hint: "checking…",
    only: "print",
  },
  {
    label: "Support tips",
    value: tips,
    color: `linear-gradient(to right, ${COLORS.severe} 50%, ${COLORS.tip} 50%)`,
    swatch: "size-2 rounded-full",
    ready: () => !!Slice.result.value,
    hint: "checking…",
    only: "print",
  },
  {
    label: "Fill",
    value: fill,
    color: COLORS.fill,
    swatch: "size-2 rounded-full",
    ready: () => !!Fill.result.value,
    hint: "filling…",
    on: () => Fill.settings.hidden || Fill.settings.gaps,
  },
  {
    label: "Hidden volume",
    value: volume,
    color: COLORS.hidden,
    swatch: "size-2 rounded-xs",
    ready: () => !!Visibility.volume.value,
    hint: "measuring…",
    only: "shape",
  },
];

/**
 * The maps and overlays offered where the model is: those for it standing as displayed, or as it
 * prints (overlays only while their feature is on).
 */
export const offered = computed(() => {
  const here = (item: { only?: "shape" | "print" }) =>
    !item.only || item.only === (Pipeline.printing.value ? "print" : "shape");
  return {
    maps: MAPS.filter(here),
    overlays: OVERLAYS.filter((overlay) => here(overlay) && (!overlay.on || overlay.on())),
  };
});

/**
 * Each face's colour, or each corner's for a map that blends (red, green and blue in turn), or
 * nothing for plain grey (also while a map's results aren't in).
 */
export const colors = computed(() => {
  switch (kind.value) {
    case "overhang": {
      // the check covers the fill too, after the model's own corners: only the model's are painted
      const corners = Slice.result.value?.corners;
      const own = (Setup.soup.value?.length ?? 0) / 3;
      return corners && paint(Math.min(corners.length, own), (corner) => heat(corners[corner]!));
    }
    case "visibility": {
      // as the supports and orientation weigh it: seen from all round, or from the front
      const scores = Orientation.visible.value;
      return (
        scores &&
        paint(scores.length, (face) => tint(CALM, HIDDEN, 1 - Math.min(scores[face]! / SEEN, 1)))
      );
    }
    case "thickness": {
      const corners = Thickness.result.value?.corners;
      return (
        corners &&
        paint(corners.length, (corner) => tint(CALM, ADDED, Math.min(corners[corner]! / MOVED, 1)))
      );
    }
    case "gaps": {
      // any gap at least light, so even one nearly as wide as counts shows
      const corners = Gaps.result.value;
      const widest = Fill.settings.narrower;
      return (
        corners &&
        paint(corners.length, (corner) => {
          const width = corners[corner]!;
          return width >= widest ? CALM : tint(CALM, GAP, 1 - 0.7 * (width / widest));
        })
      );
    }
    default:
      return undefined;
  }
});

/**
 * A colour for each of `count` faces (or corners), from `pick`.
 */
function paint(count: number, pick: (face: number) => Color) {
  const colors = new Float32Array(count * 3);
  for (let face = 0; face < count; face++) pick(face).toArray(colors, face * 3);
  return colors;
}

/**
 * An overhang's colour: grey, amber at a quarter, red at worst.
 */
function heat(severity: number) {
  return severity < 0.25
    ? tint(CALM, MILD, severity / 0.25)
    : tint(MILD, SEVERE, (severity - 0.25) / 0.75);
}

/**
 * The colour `amount` (0 to 1) of the way from `from` to `to`.
 */
function tint(from: Color, to: Color, amount: number) {
  return scratch.lerpColors(from, to, amount);
}

// each stage stepped into shows its own map, and stepping out the model plain
// (fill shows the narrow gaps once they're measured)
const STAGED: Partial<Record<Pipeline.Name, Kind>> = {
  thicken: "thickness",
  orient: "overhang",
  supports: "overhang",
};
watch(Pipeline.open, (stage) => (kind.value = (stage && STAGED[stage]) ?? "off"));
watch([Pipeline.open, Gaps.result], ([stage, gaps]) => {
  if (stage === "fill") kind.value = gaps ? "gaps" : "off";
});
// touching a setting shows the map it affects
watch(Visibility.lowest, () => (kind.value = "visibility"));
watch(Print.limit, () => (kind.value = "overhang"));

// without visibility, no visibility map or hidden volume
watch(Visibility.scores, (scores) => {
  if (scores) return;
  if (kind.value === "visibility") kind.value = "off";
  volume.value = false;
});
