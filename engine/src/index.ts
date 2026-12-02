/**
 * The geometry engine: pure TypeScript with no DOM, so the same code runs in the browser (and its
 * Web Workers) and in Node. Each module is re-exported under its own namespace.
 */
export * as Bend from "./bend.ts";
export * as File from "./file.ts";
export * as Fill from "./fill.ts";
export * as Gap from "./gap.ts";
export * as Mesh from "./mesh.ts";
export * as Orient from "./orient.ts";
export * as Overhang from "./overhang.ts";
export * as Repair from "./repair.ts";
export * as Slice from "./slice.ts";
export * as Support from "./support.ts";
export * as Thickness from "./thickness.ts";
export * as Voxel from "./voxel.ts";
