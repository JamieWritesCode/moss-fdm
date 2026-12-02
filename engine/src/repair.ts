import type { Manifold, ManifoldToplevel } from "manifold-3d";

import * as Mesh from "./mesh.ts";

/**
 * Repair: a model made one closed solid (sculpts often arrive as overlapping shells, sometimes with
 * hairline gaps), then simplified to the detail wanted. `prepare` makes the solid once (seconds);
 * `simplify` gives it at any detail (about a second). manifold-3d loads differently in the browser
 * and Node, so it's passed in. Works on a triangle soup, in millimetres.
 */

/**
 * What repairing found: the triangles before, the shells merged, and whether it could be repaired
 * (if not, it's left as it came, and can't be simplified).
 */
export type Report = {
  before: number;
  shells: number;
  repaired: boolean;
};

/**
 * `positions` as one solid (free it with `delete`), or none if it can't be, with what was found.
 */
export function prepare(manifold: ManifoldToplevel, positions: Float32Array) {
  const before = positions.length / 9;
  const { vertices, index } = Mesh.weld(positions);
  const mesh = new manifold.Mesh({ numProp: 3, vertProperties: vertices, triVerts: index });
  // close hairline gaps, joining open edges' points that nearly meet
  mesh.merge();
  let solid: Manifold;
  try {
    solid = new manifold.Manifold(mesh);
  } catch {
    return { report: { before, shells: 0, repaired: false } satisfies Report };
  }
  // the overlapping shells merged into one
  const shells = solid.decompose();
  const whole = manifold.Manifold.union(shells);
  for (const part of [solid, ...shells]) part.delete();
  return { whole, report: { before, shells: shells.length, repaired: true } satisfies Report };
}

/**
 * `whole` as a triangle soup, simplified so no point moves more than `tolerance` (mm; 0 keeps it
 * all).
 */
export function simplify(whole: Manifold, tolerance: number) {
  const simple = tolerance > 0 ? whole.simplify(tolerance) : whole;
  const mesh = simple.getMesh();
  if (simple !== whole) simple.delete();
  const soup = new Float32Array(mesh.triVerts.length * 3);
  mesh.triVerts.forEach((v, i) =>
    soup.set(mesh.vertProperties.subarray(v * mesh.numProp, v * mesh.numProp + 3), i * 3),
  );
  return soup;
}
