import * as Voxel from "./voxel.ts";

/**
 * Hidden fill: the space no display view sees, grouped into smooth blobs that join the model, as a
 * pewter casting fills the gap between a leg and a cape. Fewer walls and gaps make it easier to
 * print. Works on the hidden volume (a grid of cells, see `Voxel.Grid`) and the model's triangle
 * soup in the same frame, in millimetres.
 */

/**
 * - `thinnest`: hidden space thinner than this (mm) is left, so fill doesn't creep along ledges
 *   and into creases.
 * - `smallest`: blobs smaller than this (mm³) are left.
 * - `reach`: how far (mm) past the hidden space a blob may grow to close gaps beside it (up to
 *   about twice this across), so a gap the views see a little of still fills.
 * - `smoothing`: how much (mm) a blob is rounded off.
 * - `visible`: the most a cell may be seen (a share of display views) and still be filled; fill
 *   stays a cell clear of anything seen more, so it never shows through the model.
 */
export type Settings = {
  thinnest: number;
  smallest: number;
  reach: number;
  smoothing: number;
  visible: number;
};

/**
 * Where the sliders start.
 */
export const DEFAULTS: Settings = {
  thinnest: 0,
  smallest: 0,
  reach: 0.4,
  smoothing: 0.4,
  visible: 0.05,
};

/**
 * How many cells deep a blob reaches into the model, so it joins it without a seam.
 */
const TUCK = 2;

/**
 * The hidden volume: 1 for each hidden cell (`cells`), and how many display views see each cell
 * (`views`) out of how many there are (`total`).
 */
export type Hidden = Voxel.Grid & { cells: Uint8Array; views: Uint8Array; total: number };

/**
 * The fill for `hidden` beside the model (`positions`): its surface (a triangle soup), its volume
 * outside the model (mm³) and how many blobs.
 */
export function build(hidden: Hidden, positions: Float32Array, settings: Settings) {
  // the hidden volume's grid, with a border so blobs at its edge close
  const step = hidden.step;
  const border = Math.ceil((settings.reach + settings.smoothing * 2) / step) + TUCK + 2;
  const size = hidden.size.map((n) => n + border * 2) as Voxel.Grid["size"];
  const origin = hidden.origin.map((o) => o - border * step) as Voxel.Grid["origin"];
  const grid: Voxel.Grid = { origin, size, step };
  const { grow, shrink, keep, blur, surface, or, and, not } = Voxel.tools(grid);
  const [nx, ny, nz] = size;
  const total = nx * ny * nz;
  const solid = Voxel.solid(positions, grid);

  // the hidden space, and where fill may go: not within a cell of open space seen more than
  // allowed (the border counts as seen)
  let space = new Uint8Array(total);
  const seen = new Uint8Array(total).fill(1);
  const most = settings.visible * hidden.total;
  for (let z = 0; z < hidden.size[2]; z++)
    for (let y = 0; y < hidden.size[1]; y++)
      for (let x = 0; x < hidden.size[0]; x++) {
        const from = x + hidden.size[0] * (y + hidden.size[1] * z);
        const to = x + border + nx * (y + border + ny * (z + border));
        space[to] = hidden.cells[from]!;
        seen[to] = +(hidden.views[from]! > most);
      }
  const allowed = not(grow(and(seen, not(solid)), 1));

  // thin hidden space left: worn away and grown back, then the smallest pieces dropped
  const thin = Math.round(settings.thinnest / 2 / step);
  space = and(grow(shrink(space, thin), thin), space);
  space = keep(space, (cells) => cells.length * step ** 3 >= settings.smallest);

  // gaps beside each blob closed: blobs and model grown out and back, less the model, no further
  // than the reach from a blob (or it would run along a whole seam, in view)
  const reach = Math.round(settings.reach / step);
  const both = or(space, solid);
  let fill = and(and(shrink(grow(both, reach), reach), not(solid)), grow(space, reach));
  fill = and(fill, allowed);
  fill = or(fill, space);
  // each piece holding hidden space kept, and counted
  let blobs = 0;
  fill = keep(fill, (cells) => {
    const joins = cells.some((c) => space[c]);
    blobs += +joins;
    return joins;
  });
  let added = 0;
  for (let c = 0; c < total; c++) added += fill[c]!;

  // tucked into the model, smoothed, and its surface found, never into the space that's seen (a
  // smooth bound, so its edge there is smooth too)
  const tucked = and(or(fill, and(grow(fill, TUCK), solid)), allowed);
  const sigma = settings.smoothing / step;
  const bound = blur(Float32Array.from(allowed), sigma);
  const field = blur(Float32Array.from(tucked), sigma).map((value, c) =>
    Math.min(value, bound[c]!),
  );
  return { positions: surface(field, 0.5), volume: added * step ** 3, blobs };
}
