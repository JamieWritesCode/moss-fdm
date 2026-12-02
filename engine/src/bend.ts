import * as Mesh from "./mesh.ts";

/**
 * Bending: a part of the model bent to a new place, as rigidly as it allows, so a dagger can be
 * moved onto a cloak or a tail onto a leg. A deformation graph: control nodes scattered over the
 * part (within `reach` of the grabbed point, along the surface), pinned at its far edge, those
 * within `size` of the grabbed point following the drag; each solve finds node positions and
 * rotations that keep each node's links to its neighbours as unstretched and unbent as possible
 * (as-rigid-as-possible), and each point follows its nearest nodes. Works on a welded mesh, in
 * millimetres.
 */

/**
 * A bend under way: the mesh's points (`vertices`) and
 * those it moves (`region`, with how fully each, `fade`); the nodes (where they rest, `rest`, and
 * are, `nodes`; each one's turn, `turns`, nine numbers each), which are pinned (`pinned`: 0 free, 1
 * held where it is, 2 following the drag) and which neighbour which (`links`); and each moved
 * point's nearest nodes and how much each counts (`binds`, `weights`).
 */
export type Grip = {
  vertices: Float32Array;
  region: Uint32Array;
  fade: Float32Array;
  rest: Float32Array;
  nodes: Float32Array;
  turns: Float32Array;
  pinned: Uint8Array;
  links: number[][];
  binds: Uint32Array;
  weights: Float32Array;
};

/**
 * How many nodes each point follows, and each node links to.
 */
const BINDS = 4;
const LINKS = 8;

/**
 * Nodes are this share of the reach apart; those beyond `HELD` of it stay put, the move fading out
 * over the rest of the reach. What follows the drag is kept within `GRABBED` of the reach, so
 * there's always some to bend.
 */
const SPACING = 0.12;
const HELD = 0.75;
export const GRABBED = 0.6;

/**
 * Rounds of fitting rotations then positions per solve, and passes at positions in each.
 */
const ROUNDS = 8;
const PASSES = 30;

/**
 * The points within `reach` of point `start` along the surface (`region`, nearest first), and how
 * far each is (`distances`, in the same order).
 */
export function around(mesh: Mesh.Connected, start: number, reach: number) {
  const { vertices, offsets, list } = mesh;
  const best = scratch(mesh);
  const order: number[] = [];
  const queue = new Mesh.Queue();
  best[start] = 0;
  queue.add(0, start);
  while (queue.size) {
    const u = queue.take();
    const d = queue.key;
    // reached sooner since it was added
    if (d > best[u]!) continue;
    order.push(u);
    for (let k = offsets[u]!; k < offsets[u + 1]!; k++) {
      const v = list[k]!;
      const next = d + Mesh.distance(vertices, u, v);
      if (next > reach || next >= best[v]!) continue;
      best[v] = next;
      queue.add(next, v);
    }
  }
  const region = Uint32Array.from(order);
  const distances = Float32Array.from(region, (v) => best[v]!);
  // the scratch back to unreached, for next time
  for (const v of region) best[v] = Infinity;
  return { region, distances };
}

/**
 * Readies a bend of `mesh` grabbed at point `start`, moving what's within `reach` (mm, along the
 * surface), what's within `size` of it following the drag rigidly.
 */
export function grab(mesh: Mesh.Connected, start: number, reach: number, size: number): Grip {
  const { vertices } = mesh;
  const { region, distances } = around(mesh, start, reach);

  // nodes: the first point reached in each patch `spacing` across, nearest the grabbed point first
  const spacing = Math.max(reach * SPACING, 0.2);
  const low: [number, number, number] = [Infinity, Infinity, Infinity];
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const v of region)
    for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a]!, vertices[v * 3 + a]!);
      high[a] = Math.max(high[a]!, vertices[v * 3 + a]!);
    }
  const cells = new Cells(low, high, spacing);
  const chosen: number[] = [];
  const shares: number[] = [];
  // each point's node: itself if chosen, otherwise the one near enough to stop it
  const owners = new Uint32Array(region.length);
  region.forEach((v, i) => {
    const [x, y, z] = [vertices[v * 3]!, vertices[v * 3 + 1]!, vertices[v * 3 + 2]!];
    const stopped = cells.visit(x, y, z, 1, (n) => {
      if (Mesh.distance(vertices, chosen[n]!, v) >= spacing) return false;
      owners[i] = n;
      return true;
    });
    if (stopped) return;
    owners[i] = chosen.length;
    cells.add(x, y, z, chosen.length);
    chosen.push(v);
    shares.push(distances[i]! / reach);
  });
  const count = chosen.length;
  const rest = new Float32Array(count * 3);
  chosen.forEach((v, n) => rest.set(vertices.subarray(v * 3, v * 3 + 3), n * 3));
  const follows = Math.min(size / reach, GRABBED);
  const pinned = Uint8Array.from(shares, (share) => (share <= follows ? 2 : share >= HELD ? 1 : 0));

  // each node linked to its nearest, both ways
  const links: number[][] = Array.from({ length: count }, () => []);
  for (let n = 0; n < count; n++)
    for (const [m] of nearest(rest, cells, rest.subarray(n * 3, n * 3 + 3), LINKS + 1)) {
      if (m === n) continue;
      if (!links[n]!.includes(m)) links[n]!.push(m);
      if (!links[m]!.includes(n)) links[m]!.push(n);
    }

  // each moved point's nearest nodes (among its own node and that one's links: the rest are further
  // than a node apart), nearer counting more, faded out past `HELD`
  const binds = new Uint32Array(region.length * BINDS);
  const weights = new Float32Array(region.length * BINDS);
  const fade = new Float32Array(region.length);
  region.forEach((v, i) => {
    const owner = owners[i]!;
    const found = closest(
      rest,
      [owner, ...links[owner]!],
      vertices.subarray(v * 3, v * 3 + 3),
      BINDS,
    );
    let total = 0;
    found.forEach(([n, d], k) => {
      binds[i * BINDS + k] = n;
      weights[i * BINDS + k] = 1 / (d * d + spacing * spacing * 0.01);
      total += weights[i * BINDS + k]!;
    });
    for (let k = 0; k < BINDS; k++) weights[i * BINDS + k]! /= total;
    fade[i] = Math.min(Math.max((1 - distances[i]! / reach) / (1 - HELD), 0), 1);
  });

  const turns = new Float32Array(count * 9);
  for (let n = 0; n < count; n++) turns.set([1, 0, 0, 0, 1, 0, 0, 0, 1], n * 9);
  return {
    vertices,
    region,
    fade,
    rest,
    nodes: rest.slice(),
    turns,
    pinned,
    links,
    binds,
    weights,
  };
}

/**
 * The moved points' new places (x, y, z in turn, in `grip.region`'s order) with the grabbed point
 * dragged by `shift`. Carries on from the last solve, so a drag stays quick.
 */
export function solve(grip: Grip, shift: [number, number, number]) {
  const { rest, nodes, turns, pinned, links } = grip;
  const count = pinned.length;
  for (let n = 0; n < count; n++)
    for (let axis = 0; axis < 3; axis++)
      if (pinned[n])
        nodes[n * 3 + axis] = rest[n * 3 + axis]! + (pinned[n] === 2 ? shift[axis]! : 0);

  // each link's length at rest, turned by the average of its ends' turns (worked out once a round)
  const reaching = links.map((linked) => new Float64Array(linked.length * 3));
  const covariance = new Float64Array(9);
  for (let round = 0; round < ROUNDS; round++) {
    // each node's turn: the rotation that best carries its links at rest onto its links now
    for (let n = 0; n < count; n++) {
      covariance.fill(0);
      for (const m of links[n]!)
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++)
            covariance[i * 3 + j]! +=
              (nodes[n * 3 + i]! - nodes[m * 3 + i]!) * (rest[n * 3 + j]! - rest[m * 3 + j]!);
      polar(covariance, turns, n * 9);
    }
    for (let n = 0; n < count; n++)
      links[n]!.forEach((m, l) => {
        const ex = rest[n * 3]! - rest[m * 3]!;
        const ey = rest[n * 3 + 1]! - rest[m * 3 + 1]!;
        const ez = rest[n * 3 + 2]! - rest[m * 3 + 2]!;
        for (let i = 0; i < 3; i++) {
          const t = (j: number) => (turns[n * 9 + i * 3 + j]! + turns[m * 9 + i * 3 + j]!) / 2;
          reaching[n]![l * 3 + i] = t(0) * ex + t(1) * ey + t(2) * ez;
        }
      });
    // each free node where its links, turned, put it (passes of averaging, neighbours as they are)
    for (let pass = 0; pass < PASSES; pass++)
      for (let n = 0; n < count; n++) {
        if (pinned[n]) continue;
        const linked = links[n]!;
        const reach = reaching[n]!;
        let [x, y, z] = [0, 0, 0];
        for (let l = 0; l < linked.length; l++) {
          const m = linked[l]!;
          x += nodes[m * 3]! + reach[l * 3]!;
          y += nodes[m * 3 + 1]! + reach[l * 3 + 1]!;
          z += nodes[m * 3 + 2]! + reach[l * 3 + 2]!;
        }
        nodes[n * 3] = x / linked.length;
        nodes[n * 3 + 1] = y / linked.length;
        nodes[n * 3 + 2] = z / linked.length;
      }
  }

  // each point carried by its nodes, turned with them, faded out towards the edge
  const { vertices, region, fade, binds, weights } = grip;
  const result = new Float32Array(region.length * 3);
  for (let i = 0; i < region.length; i++) {
    const v = region[i]!;
    const [px, py, pz] = [vertices[v * 3]!, vertices[v * 3 + 1]!, vertices[v * 3 + 2]!];
    let [x, y, z] = [0, 0, 0];
    for (let k = 0; k < BINDS; k++) {
      const n = binds[i * BINDS + k]!;
      const w = weights[i * BINDS + k]!;
      const [dx, dy, dz] = [px - rest[n * 3]!, py - rest[n * 3 + 1]!, pz - rest[n * 3 + 2]!];
      const r = n * 9;
      x += w * (turns[r]! * dx + turns[r + 1]! * dy + turns[r + 2]! * dz + nodes[n * 3]!);
      y += w * (turns[r + 3]! * dx + turns[r + 4]! * dy + turns[r + 5]! * dz + nodes[n * 3 + 1]!);
      z += w * (turns[r + 6]! * dx + turns[r + 7]! * dy + turns[r + 8]! * dz + nodes[n * 3 + 2]!);
    }
    const f = fade[i]!;
    result[i * 3] = px + (x - px) * f;
    result[i * 3 + 1] = py + (y - py) * f;
    result[i * 3 + 2] = pz + (z - pz) * f;
  }
  return result;
}

// each mesh's scratch distances (see `scratch`), kept as walks are many and the mesh is large
const kept = new WeakMap<Mesh.Connected, Float64Array>();

/**
 * A distance per point of `mesh`, all unreached; a walk puts back the ones it reached.
 */
function scratch(mesh: Mesh.Connected) {
  let best = kept.get(mesh);
  if (!best) kept.set(mesh, (best = new Float64Array(mesh.vertices.length / 3).fill(Infinity)));
  return best;
}

/**
 * Items (by number) in cubic cells `size` mm across, over a box (`low` to `high`), to find those
 * near a point quickly.
 */
class Cells {
  #size: number;
  #low: [number, number, number];
  #dims: [number, number, number];
  #cells: number[][];

  constructor(low: [number, number, number], high: [number, number, number], size: number) {
    this.#size = size;
    this.#low = low;
    this.#dims = [0, 1, 2].map((a) => Math.floor((high[a]! - low[a]!) / size) + 1) as [
      number,
      number,
      number,
    ];
    this.#cells = Array.from({ length: this.#dims[0] * this.#dims[1] * this.#dims[2] }, () => []);
  }

  /**
   * How wide (mm) a cell is.
   */
  get size() {
    return this.#size;
  }

  /**
   * Files `item` at a point.
   */
  add(x: number, y: number, z: number, item: number) {
    const [i, j, k] = this.#at(x, y, z);
    const [nx, ny] = this.#dims;
    this.#cells[i + nx * (j + ny * k)]!.push(item);
  }

  /**
   * Calls `see` with each item within `ring` cells of a point's cell (each way), until it returns
   * true; whether it did.
   */
  visit(x: number, y: number, z: number, ring: number, see: (item: number) => boolean | void) {
    const [i, j, k] = this.#at(x, y, z);
    const [nx, ny, nz] = this.#dims;
    for (let c = Math.max(k - ring, 0); c <= Math.min(k + ring, nz - 1); c++)
      for (let b = Math.max(j - ring, 0); b <= Math.min(j + ring, ny - 1); b++)
        for (let a = Math.max(i - ring, 0); a <= Math.min(i + ring, nx - 1); a++)
          for (const item of this.#cells[a + nx * (b + ny * c)]!) if (see(item)) return true;
    return false;
  }

  /**
   * A point's cell, kept within the box.
   */
  #at(x: number, y: number, z: number): [number, number, number] {
    const size = this.#size;
    return [x, y, z].map((value, a) =>
      Math.min(Math.max(Math.floor((value - this.#low[a]!) / size), 0), this.#dims[a]! - 1),
    ) as [number, number, number];
  }
}

/**
 * How many rings of cells out to look for nodes before looking at them all.
 */
const RINGS = 8;

/**
 * The `count` nodes (`nodes`, filed in `cells`) nearest `point`, with their distances, nearest
 * first: a ring of cells further out each time, until there are enough and none nearer could lie
 * beyond (a ring covers everything within its width of the point).
 */
function nearest(nodes: Float32Array, cells: Cells, point: ArrayLike<number>, count: number) {
  const total = nodes.length / 3;
  const wanted = Math.min(count, total);
  for (let ring = 1; ring <= RINGS; ring++) {
    const candidates: number[] = [];
    cells.visit(point[0]!, point[1]!, point[2]!, ring, (n) => void candidates.push(n));
    const found = closest(nodes, candidates, point, count);
    if (found.length >= wanted && found[wanted - 1]![1] <= ring * cells.size) return found;
  }
  // far from every node: look at them all
  return closest(
    nodes,
    Array.from({ length: total }, (_, n) => n),
    point,
    count,
  );
}

/**
 * The `count` of `candidates` (nodes) nearest `point`, with their distances, nearest first.
 */
function closest(
  nodes: Float32Array,
  candidates: number[],
  point: ArrayLike<number>,
  count: number,
) {
  const [px, py, pz] = [point[0]!, point[1]!, point[2]!];
  const found: [number, number][] = [];
  for (const n of candidates) {
    const d = Math.hypot(nodes[n * 3]! - px, nodes[n * 3 + 1]! - py, nodes[n * 3 + 2]! - pz);
    if (found.length === count && d >= found[count - 1]![1]) continue;
    // into place, keeping the list in order
    let i = Math.min(found.length, count - 1);
    if (found.length < count) found.push([n, d]);
    while (i > 0 && found[i - 1]![1] > d) {
      found[i] = found[i - 1]!;
      i--;
    }
    found[i] = [n, d];
  }
  return found;
}

/**
 * Writes the rotation nearest `matrix` (row by row) into `into` at `at`, by averaging it with its
 * inverse transpose until it settles; leaves it if it's too flat to tell, or would mirror.
 */
function polar(matrix: Float64Array, into: Float32Array, at: number) {
  const scale = Math.hypot(...matrix) || 1;
  let [a, b, c, d, e, f, g, h, i] = Array.from(matrix, (value) => value / scale) as Matrix;
  for (let step = 0; step < 20; step++) {
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-9) return;
    // the inverse transpose is the cofactor matrix over the determinant
    [a, b, c, d, e, f, g, h, i] = [
      (a + (e * i - f * h) / det) / 2,
      (b + (f * g - d * i) / det) / 2,
      (c + (d * h - e * g) / det) / 2,
      (d + (c * h - b * i) / det) / 2,
      (e + (a * i - c * g) / det) / 2,
      (f + (b * g - a * h) / det) / 2,
      (g + (b * f - c * e) / det) / 2,
      (h + (c * d - a * f) / det) / 2,
      (i + (a * e - b * d) / det) / 2,
    ];
  }
  if (a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) > 0)
    into.set([a, b, c, d, e, f, g, h, i], at);
}

/**
 * A 3×3 matrix, row by row.
 */
type Matrix = [number, number, number, number, number, number, number, number, number];
