import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";

/**
 * Mesh basics the other modules share. A triangle soup repeats every shared corner; walks across
 * the surface need to know which corners are one point, and which points share an edge.
 */

/**
 * A welded mesh: each distinct point once in `vertices` (x, y, z in turn), and in `index`, the
 * point each corner of the soup is at.
 */
export type Welded = {
  vertices: Float32Array;
  index: Uint32Array;
};

/**
 * Each point's neighbours: those of point `v` are `list[offsets[v]]` up to `list[offsets[v + 1]]`
 * (some twice, which is harmless).
 */
type Neighbours = {
  offsets: Uint32Array;
  list: Uint32Array;
};

/**
 * Merges corners at exactly the same point. STL files repeat a shared corner's numbers exactly, so
 * matching their bits in a hash table is enough, and fast.
 */
export function weld(positions: Float32Array): Welded {
  const corners = positions.length / 3;
  const bits = new Uint32Array(positions.buffer, positions.byteOffset, positions.length);
  const at = (index: number) => bits[index]!;

  // an open-addressing table, at least twice the corners, of the corner first seen at each point
  const size = 2 ** Math.ceil(Math.log2(Math.max(corners, 1) * 2));
  const mask = size - 1;
  const first = new Int32Array(size).fill(-1);
  const ids = new Uint32Array(size);
  const vertices = new Float32Array(positions.length);
  const index = new Uint32Array(corners);
  let count = 0;

  for (let corner = 0; corner < corners; corner++) {
    const c = corner * 3;
    let slot =
      (Math.imul(at(c), 73856093) ^
        Math.imul(at(c + 1), 19349663) ^
        Math.imul(at(c + 2), 83492791)) &
      mask;
    // step along until this point, or an empty slot to add it
    for (;;) {
      const seen = first[slot]!;
      if (seen === -1) {
        first[slot] = corner;
        ids[slot] = count;
        vertices.set(positions.subarray(c, c + 3), count * 3);
        index[corner] = count++;
        break;
      }
      const s = seen * 3;
      if (at(s) === at(c) && at(s + 1) === at(c + 1) && at(s + 2) === at(c + 2)) {
        index[corner] = ids[slot]!;
        break;
      }
      slot = (slot + 1) & mask;
    }
  }
  return { vertices: vertices.slice(0, count * 3), index };
}

/**
 * Each point's neighbours: every corner of a triangle neighbours the other two.
 */
function neighbours(welded: Welded): Neighbours {
  const { index } = welded;
  const count = welded.vertices.length / 3;

  // count each point's neighbours, then turn the counts into where its run starts
  const offsets = new Uint32Array(count + 1);
  for (const v of index) offsets[v + 1]! += 2;
  for (let v = 0; v < count; v++) offsets[v + 1]! += offsets[v]!;

  // fill each point's run with the other two corners of every triangle it's in
  const list = new Uint32Array(offsets[count]!);
  const cursor = offsets.slice(0, count);
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const v = index[t + k]!;
      list[cursor[v]!++] = index[t + ((k + 1) % 3)]!;
      list[cursor[v]!++] = index[t + ((k + 2) % 3)]!;
    }
  }
  return { offsets, list };
}

/**
 * A welded mesh with its neighbours: what a walk across the surface needs.
 */
export type Connected = Welded & Neighbours;

/**
 * Welds `positions` and lists each point's neighbours.
 */
export function connect(positions: Float32Array): Connected {
  const welded = weld(positions);
  return { ...welded, ...neighbours(welded) };
}

/**
 * A tree over `positions`' triangles, for ray and nearest-point queries. It orders the triangles
 * through an index of its own (`geometry.index`), so a hit's `faceIndex` must go through it.
 */
export function tree(positions: Float32Array) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  return new MeshBVH(geometry);
}

/**
 * Which of the model's triangles `tree` (see `tree`) met, from a hit's `faceIndex`.
 */
export function face(tree: MeshBVH, index: number) {
  return Math.floor(tree.geometry.index!.getX(index * 3) / 3);
}

/**
 * The distance between points `a` and `b` of `vertices` (x, y, z in turn).
 */
export function distance(vertices: Float32Array, a: number, b: number) {
  const [i, j] = [a * 3, b * 3];
  return Math.hypot(
    vertices[i]! - vertices[j]!,
    vertices[i + 1]! - vertices[j + 1]!,
    vertices[i + 2]! - vertices[j + 2]!,
  );
}

/**
 * `parts` (triangle soups) as one.
 */
export function join(parts: Float32Array[]) {
  const all = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/**
 * Each point's outward direction (not of unit length): its faces' summed by area, then averaged
 * with its neighbours' `rounds` times. `vertices` may be a moved copy of the mesh's points.
 */
export function normals(vertices: Float32Array, mesh: Connected, rounds: number) {
  const { index, offsets, list } = mesh;
  const count = vertices.length / 3;
  let result = new Float32Array(count * 3);
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let f = 0; f < index.length; f += 3) {
    a.fromArray(vertices, index[f]! * 3);
    b.fromArray(vertices, index[f + 1]! * 3);
    c.fromArray(vertices, index[f + 2]! * 3);
    const n = b.sub(a).cross(c.sub(a));
    for (let k = 0; k < 3; k++) {
      const v = index[f + k]! * 3;
      result[v]! += n.x;
      result[v + 1]! += n.y;
      result[v + 2]! += n.z;
    }
  }
  // average each direction (as a unit vector) with its neighbours'
  for (let round = 0; round < rounds; round++) {
    const next = new Float32Array(result.length);
    for (let v = 0; v < count; v++) {
      // the point itself, then each neighbour
      for (let k = offsets[v]! - 1; k < offsets[v + 1]!; k++) {
        const n = k < offsets[v]! ? v : list[k]!;
        const x = result[n * 3]!;
        const y = result[n * 3 + 1]!;
        const z = result[n * 3 + 2]!;
        const length = Math.sqrt(x * x + y * y + z * z);
        if (length === 0) continue;
        next[v * 3]! += x / length;
        next[v * 3 + 1]! += y / length;
        next[v * 3 + 2]! += z / length;
      }
    }
    result = next;
  }
  return result;
}

/**
 * `values` (one per point) averaged with their neighbours' `rounds` times.
 */
export function smooth(values: Float32Array, mesh: Connected, rounds: number) {
  const { offsets, list } = mesh;
  let current = values;
  for (let round = 0; round < rounds; round++) {
    const next = new Float32Array(current.length);
    for (let v = 0; v < current.length; v++) {
      let sum = current[v]!;
      for (let k = offsets[v]!; k < offsets[v + 1]!; k++) sum += current[list[k]!]!;
      next[v] = sum / (offsets[v + 1]! - offsets[v]! + 1);
    }
    current = next;
  }
  return current;
}

/**
 * Each point's value, or its smallest neighbour's if that's smaller.
 */
export function thinnest(values: Float32Array, mesh: Connected) {
  const { offsets, list } = mesh;
  return values.map((value, v) => {
    let least = value;
    for (let k = offsets[v]!; k < offsets[v + 1]!; k++) least = Math.min(least, values[list[k]!]!);
    return least;
  });
}

/**
 * `values` (per point) given to every corner of the soup at that point, for painting.
 */
export function corners(values: ArrayLike<number>, welded: Welded) {
  return Float32Array.from(welded.index, (v) => values[v]!);
}

/**
 * Points waiting in a walk across the surface, smallest key first (a binary heap), as finding
 * shortest paths needs.
 */
export class Queue {
  #keys: number[] = [];
  #points: number[] = [];

  /**
   * The key of the point last taken.
   */
  key = 0;

  /**
   * How many are waiting.
   */
  get size() {
    return this.#points.length;
  }

  /**
   * Adds `point` under `key`.
   */
  add(key: number, point: number) {
    const keys = this.#keys;
    const points = this.#points;
    // rise above larger parents
    let i = keys.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent]! <= key) break;
      keys[i] = keys[parent]!;
      points[i] = points[parent]!;
      i = parent;
    }
    keys[i] = key;
    points[i] = point;
  }

  /**
   * The point with the smallest key, taken out (its key in `key`); only while `size` isn't 0.
   */
  take() {
    const keys = this.#keys;
    const points = this.#points;
    const point = points[0]!;
    this.key = keys[0]!;
    const tail = keys.pop()!;
    const end = points.pop()!;
    const size = keys.length;
    if (size) {
      // the last entry from the top, sinking below smaller children
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= size) break;
        if (child + 1 < size && keys[child + 1]! < keys[child]!) child++;
        if (keys[child]! >= tail) break;
        keys[i] = keys[child]!;
        points[i] = points[child]!;
        i = child;
      }
      keys[i] = tail;
      points[i] = end;
    }
    return point;
  }
}

/**
 * Points sorted into cubic cells `size` mm across, to find those near a point quickly: cell `c`'s
 * are `order[start[c]]` up to `order[start[c + 1]]`.
 */
export class Grid {
  #vertices: Float32Array;
  #size: number;
  #low: [number, number, number];
  #dims: [number, number, number];
  #start: Uint32Array;
  #order: Uint32Array;

  constructor(vertices: Float32Array, size: number) {
    this.#vertices = vertices;
    this.#size = size;
    const count = vertices.length / 3;
    const low: [number, number, number] = [Infinity, Infinity, Infinity];
    const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertices.length; i++) {
      low[i % 3] = Math.min(low[i % 3]!, vertices[i]!);
      high[i % 3] = Math.max(high[i % 3]!, vertices[i]!);
    }
    this.#low = low;
    this.#dims = [0, 1, 2].map((a) => Math.floor((high[a]! - low[a]!) / size) + 1) as [
      number,
      number,
      number,
    ];
    // count the points in each cell, then lay them out cell by cell
    const cells = new Uint32Array(count);
    const start = new Uint32Array(this.#dims[0] * this.#dims[1] * this.#dims[2] + 1);
    for (let v = 0; v < count; v++) {
      cells[v] = this.#cell(v);
      start[cells[v]! + 1]!++;
    }
    for (let c = 1; c < start.length; c++) start[c]! += start[c - 1]!;
    const cursor = start.slice(0, -1);
    const order = new Uint32Array(count);
    for (let v = 0; v < count; v++) order[cursor[cells[v]!]!++] = v;
    this.#start = start;
    this.#order = order;
  }

  /**
   * `values` (per point) averaged over the points within the cell size, fading to nothing there.
   * Points with only zeros in reach are skipped, so a sparse blur is quick.
   */
  blur(values: Float32Array) {
    const vertices = this.#vertices;
    const radius = this.#size;
    const [nx, ny, nz] = this.#dims;
    const result = new Float32Array(values.length);
    // the cells holding something to blur
    const busy = new Uint8Array(nx * ny * nz);
    for (let v = 0; v < values.length; v++) if (values[v]) busy[this.#cell(v)] = 1;
    for (let v = 0; v < values.length; v++) {
      const [x, y, z] = [vertices[v * 3]!, vertices[v * 3 + 1]!, vertices[v * 3 + 2]!];
      const [cx, cy, cz] = this.#coordinates(x, y, z);
      let near = false;
      for (let k = Math.max(cz - 1, 0); k <= Math.min(cz + 1, nz - 1) && !near; k++)
        for (let j = Math.max(cy - 1, 0); j <= Math.min(cy + 1, ny - 1) && !near; j++)
          for (let i = Math.max(cx - 1, 0); i <= Math.min(cx + 1, nx - 1) && !near; i++)
            near = !!busy[i + nx * (j + ny * k)];
      if (!near) continue;
      let sum = 0;
      let weight = 0;
      // the cells around it hold everything in reach
      for (let k = Math.max(cz - 1, 0); k <= Math.min(cz + 1, nz - 1); k++)
        for (let j = Math.max(cy - 1, 0); j <= Math.min(cy + 1, ny - 1); j++)
          for (let i = Math.max(cx - 1, 0); i <= Math.min(cx + 1, nx - 1); i++) {
            const c = i + nx * (j + ny * k);
            for (let n = this.#start[c]!; n < this.#start[c + 1]!; n++) {
              const u = this.#order[n]!;
              const dx = vertices[u * 3]! - x;
              const dy = vertices[u * 3 + 1]! - y;
              const dz = vertices[u * 3 + 2]! - z;
              const d2 = (dx * dx + dy * dy + dz * dz) / (radius * radius);
              if (d2 >= 1) continue;
              const w = (1 - d2) ** 2;
              sum += values[u]! * w;
              weight += w;
            }
          }
      result[v] = weight ? sum / weight : values[v]!;
    }
    return result;
  }

  /**
   * The cell coordinates of a position.
   */
  #coordinates(x: number, y: number, z: number): [number, number, number] {
    const [lx, ly, lz] = this.#low;
    const size = this.#size;
    return [Math.floor((x - lx) / size), Math.floor((y - ly) / size), Math.floor((z - lz) / size)];
  }

  /**
   * The cell point `v` is in, as a single number.
   */
  #cell(v: number) {
    const [cx, cy, cz] = this.#coordinates(
      this.#vertices[v * 3]!,
      this.#vertices[v * 3 + 1]!,
      this.#vertices[v * 3 + 2]!,
    );
    const [nx, ny] = this.#dims;
    return cx + nx * (cy + ny * cz);
  }
}
