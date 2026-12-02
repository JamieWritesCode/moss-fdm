/**
 * Voxels: the model and the space around it as a grid of small cubic cells. Works on a triangle
 * soup, Z up, in millimetres.
 */

/**
 * A grid: `origin` is its lowest corner, `size` its cell counts along x, y and z, `step` a cell's
 * width. Cells run x fastest, then y, then z.
 */
export type Grid = {
  origin: [number, number, number];
  size: [number, number, number];
  step: number;
};

/**
 * 1 for each cell whose centre is inside the model. Going up a column, a surface facing down is a
 * way in and one facing up a way out; counting depth rather than flipping keeps overlapping parts
 * (a sword through a hand) solid.
 */
export function solid(positions: Float32Array, grid: Grid): Uint8Array {
  const { origin, size, step } = grid;
  const [nx, ny, nz] = size;
  const cells = new Uint8Array(nx * ny * nz);
  const at = (index: number) => positions[index]!;

  // each column's surface crossings: the height, and +1 in or -1 out
  const crossings = new Map<number, number[]>();
  for (let p = 0; p < positions.length; p += 9) {
    const [ax, ay, az] = [at(p), at(p + 1), at(p + 2)];
    const [bx, by, bz] = [at(p + 3), at(p + 4), at(p + 5)];
    const [cx, cy, cz] = [at(p + 6), at(p + 7), at(p + 8)];
    // twice its area seen from above: negative when it faces down
    const facing = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (facing === 0) continue;

    // the columns whose centres it covers, seen from above
    const x0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - origin[0]) / step - 0.5));
    const x1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - origin[0]) / step - 0.5));
    const y0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - origin[1]) / step - 0.5));
    const y1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - origin[1]) / step - 0.5));
    for (let y = y0; y <= y1; y++) {
      const py = origin[1] + (y + 0.5) * step;
      for (let x = x0; x <= x1; x++) {
        const px = origin[0] + (x + 0.5) * step;
        // the point's weights on the corners: all positive inside
        const u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / facing;
        const v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / facing;
        const w = 1 - u - v;
        if (u < 0 || v < 0 || w < 0) continue;
        const height = u * az + v * bz + w * cz;
        const column = x + nx * y;
        let list = crossings.get(column);
        if (!list) crossings.set(column, (list = []));
        list.push(height, facing < 0 ? 1 : -1);
      }
    }
  }

  // up each column, counting how deep inside each cell's centre is
  for (const [column, list] of crossings) {
    const order = Array.from({ length: list.length / 2 }, (_, i) => i).sort(
      (a, b) => list[a * 2]! - list[b * 2]!,
    );
    let depth = 0;
    let next = 0;
    for (let z = 0; z < nz; z++) {
      const pz = origin[2] + (z + 0.5) * step;
      while (next < order.length && list[order[next]! * 2]! <= pz)
        depth += list[order[next++]! * 2 + 1]!;
      if (depth > 0) cells[column + nx * ny * z] = 1;
    }
  }
  return cells;
}

/**
 * The volume (mm³) `grown` has beyond `source`, and `source`'s own, by filling both in on one grid
 * of `step` mm cells.
 */
export function added(grown: Float32Array, source: Float32Array, step = 0.2) {
  const low: [number, number, number] = [Infinity, Infinity, Infinity];
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const positions of [grown, source])
    for (let i = 0; i < positions.length; i++) {
      low[i % 3] = Math.min(low[i % 3]!, positions[i]!);
      high[i % 3] = Math.max(high[i % 3]!, positions[i]!);
    }
  const size = high.map((h, axis) => Math.ceil((h - low[axis]!) / step)) as Grid["size"];
  const grid: Grid = { origin: low, size, step };
  const after = solid(grown, grid);
  const before = solid(source, grid);
  let extra = 0;
  let whole = 0;
  for (let k = 0; k < after.length; k++) {
    whole += before[k]!;
    if (after[k] && !before[k]) extra++;
  }
  return { added: extra * step ** 3, volume: whole * step ** 3 };
}

/**
 * Work on the cells of `grid` (each a 1 or 0, or a value for `blur` and `surface`): growing,
 * wearing away, picking out pieces, blurring and finding the surface, with `or`, `and` and `not`.
 */
export function tools(grid: Grid) {
  const { origin, step } = grid;
  const [nx, ny, nz] = grid.size;
  const total = nx * ny * nz;
  return { grow, shrink, keep, blur, surface, or, and, not };

  /**
   * `cells` grown by `n` cells (a cube's reach).
   */
  function grow(cells: Uint8Array, n: number) {
    return sweep(cells, n, 1);
  }

  /**
   * `cells` worn away by `n` cells (a cube's reach).
   */
  function shrink(cells: Uint8Array, n: number) {
    return sweep(cells, n, 0);
  }

  /**
   * The largest (`keep` 1) or smallest (`keep` 0) within `n` cells along each axis in turn.
   */
  function sweep(cells: Uint8Array, n: number, keep: number) {
    let current = cells;
    if (n <= 0) return current;
    for (const stride of [1, nx, nx * ny]) {
      const next = new Uint8Array(total);
      const length = stride === 1 ? nx : stride === nx ? ny : nz;
      for (let c = 0; c < total; c++) {
        const at = Math.floor(c / stride) % length;
        let value = current[c]!;
        for (let d = -n; d <= n && value !== keep; d++) {
          const along = at + d;
          if (along < 0 || along >= length) continue;
          if (current[c + d * stride] === keep) value = keep;
        }
        next[c] = value;
      }
      current = next;
    }
    return current;
  }

  /**
   * Each piece of `cells` (joined face to face) that `wanted` keeps, given its cells.
   */
  function keep(cells: Uint8Array, wanted: (piece: number[]) => boolean) {
    const result = new Uint8Array(total);
    const seen = new Uint8Array(total);
    for (let start = 0; start < total; start++) {
      if (!cells[start] || seen[start]) continue;
      const piece = gather(cells, seen, start);
      if (wanted(piece)) for (const c of piece) result[c] = 1;
    }
    return result;
  }

  /**
   * The piece of `cells` around `start`, marked in `seen`.
   */
  function gather(cells: Uint8Array, seen: Uint8Array, start: number) {
    const piece: number[] = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      piece.push(c);
      const x = c % nx;
      const y = Math.floor(c / nx) % ny;
      const z = Math.floor(c / (nx * ny));
      for (const [d, inside] of [
        [-1, x > 0],
        [1, x < nx - 1],
        [-nx, y > 0],
        [nx, y < ny - 1],
        [-nx * ny, z > 0],
        [nx * ny, z < nz - 1],
      ] as const) {
        const n = c + d;
        if (inside && cells[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    return piece;
  }

  /**
   * `values` blurred (a Gaussian `sigma` cells wide), along each axis in turn.
   */
  function blur(values: Float32Array, sigma: number) {
    if (sigma <= 0) return values;
    const radius = Math.ceil(sigma * 2);
    const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) =>
      Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
    );
    const sum = kernel.reduce((a, b) => a + b, 0);
    let current = values;
    for (const stride of [1, nx, nx * ny]) {
      const next = new Float32Array(total);
      const length = stride === 1 ? nx : stride === nx ? ny : nz;
      for (let c = 0; c < total; c++) {
        const at = Math.floor(c / stride) % length;
        let value = 0;
        for (let d = -radius; d <= radius; d++) {
          const along = at + d;
          if (along >= 0 && along < length) value += current[c + d * stride]! * kernel[d + radius]!;
        }
        next[c] = value / sum;
      }
      current = next;
    }
    return current;
  }

  /**
   * The surface where `field` crosses `level` (a triangle soup facing out of the higher side),
   * by surface nets: a point in each block of eight cells the surface passes through, at the
   * average of where it crosses the block's edges, joined across each edge it crosses.
   */
  function surface(values: Float32Array, level: number) {
    const inside = (c: number) => values[c]! > level;
    const centre = (c: number, axis: number) => {
      const at =
        axis === 0 ? c % nx : axis === 1 ? Math.floor(c / nx) % ny : Math.floor(c / (nx * ny));
      return origin[axis]! + (at + 0.5) * step;
    };
    // each block's point, by its lowest cell
    const points = new Map<number, [number, number, number]>();
    const corners = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
    const edges = [
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
      [0, 2],
      [1, 3],
      [4, 6],
      [5, 7],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ] as const;
    for (let z = 0; z < nz - 1; z++)
      for (let y = 0; y < ny - 1; y++)
        for (let x = 0; x < nx - 1; x++) {
          const c = x + nx * (y + ny * z);
          let ins = 0;
          for (const o of corners) ins += +inside(c + o);
          if (ins === 0 || ins === 8) continue;
          const point: [number, number, number] = [0, 0, 0];
          let crossings = 0;
          for (const [i, j] of edges) {
            const [a, b] = [c + corners[i]!, c + corners[j]!];
            if (inside(a) === inside(b)) continue;
            const t = (level - values[a]!) / (values[b]! - values[a]!);
            for (let axis = 0; axis < 3; axis++)
              point[axis]! += centre(a, axis) + (centre(b, axis) - centre(a, axis)) * t;
            crossings++;
          }
          points.set(c, point.map((v) => v / crossings) as [number, number, number]);
        }
    // a square across each crossed edge, from the four blocks around it, facing out
    const triangles: number[] = [];
    const strides = [1, nx, nx * ny];
    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [strides[(axis + 1) % 3]!, strides[(axis + 2) % 3]!];
      const along = strides[axis]!;
      for (let c = 0; c < total; c++) {
        const x = c % nx;
        const y = Math.floor(c / nx) % ny;
        const z = Math.floor(c / (nx * ny));
        const at = [x, y, z];
        const limits = [nx, ny, nz];
        if (at[axis]! >= limits[axis]! - 1) continue;
        if (!at[(axis + 1) % 3] || !at[(axis + 2) % 3]) continue;
        const [a, b] = [inside(c), inside(c + along)];
        if (a === b) continue;
        const quad = [c - u - v, c - v, c, c - u].map((block) => points.get(block));
        if (quad.some((point) => !point)) continue;
        const [p, q, r, s] = (a ? quad : quad.reverse()) as [number, number, number][];
        triangles.push(...p!, ...q!, ...r!, ...p!, ...r!, ...s!);
      }
    }
    return new Float32Array(triangles);
  }
}

/**
 * Cells in either.
 */
function or(a: Uint8Array, b: Uint8Array) {
  return a.map((value, c) => value | b[c]!);
}

/**
 * Cells in both.
 */
function and(a: Uint8Array, b: Uint8Array) {
  return a.map((value, c) => value & b[c]!);
}

/**
 * Cells not in `a`.
 */
function not(a: Uint8Array) {
  return a.map((value) => 1 - value);
}
