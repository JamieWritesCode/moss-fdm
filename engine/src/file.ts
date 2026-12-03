import * as Mesh from "./mesh.ts";

/**
 * Files slicers read: STL (one triangle soup) and 3MF (named parts, kept apart).
 */

/**
 * `positions` (a triangle soup) as a binary STL file. Normals are left zero: slicers work them out
 * from the winding.
 */
export function stl(positions: Float32Array): ArrayBuffer {
  const count = positions.length / 9;
  // an 80-byte header, the triangle count, then 50 bytes per triangle
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const offset = 84 + t * 50 + 12;
    for (let i = 0; i < 9; i++) view.setFloat32(offset + i * 4, positions[t * 9 + i]!, true);
  }
  return buffer;
}

/**
 * `parts` (each named, a triangle soup) as a 3MF file: one object `name` made of them all, so a
 * slicer keeps them in place together and each can have its own settings (the supports their own
 * filament). Parts with nothing in them are left out. Stored uncompressed, which every slicer
 * reads.
 */
export function threemf(name: string, parts: { name: string; positions: Float32Array }[]) {
  const kept = parts.filter(({ positions }) => positions.length);
  if (!kept.length) throw new Error("A 3MF needs a part with something in it");
  const id = kept.length + 1;
  const model = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<model unit="millimeter" xml:lang="en-US" xmlns="${CORE}">`,
    `<resources>`,
    ...kept.map((part, i) => mesh(i + 1, part.name, part.positions)),
    `<object id="${id}" name="${escape(name)}" type="model"><components>`,
    ...kept.map((_, i) => `<component objectid="${i + 1}"/>`),
    `</components></object>`,
    `</resources>`,
    `<build><item objectid="${id}"/></build>`,
    `</model>`,
  ].join("\n");
  return zip({ "[Content_Types].xml": TYPES, "_rels/.rels": RELS, "3D/3dmodel.model": model });
}

/**
 * The 3MF core namespace, and the package's two fixed files: what each kind of file in it is, and
 * where its model is.
 */
const CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const TYPES = [
  `<?xml version="1.0" encoding="UTF-8"?>`,
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`,
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
  `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>`,
  `</Types>`,
].join("\n");
const RELS = [
  `<?xml version="1.0" encoding="UTF-8"?>`,
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`,
  `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`,
  `</Relationships>`,
].join("\n");

/**
 * A 3MF mesh object `id` named `name`: `positions`' corners merged into shared points, then the
 * triangles as three of them each (to a tenth of a micron).
 */
function mesh(id: number, name: string, positions: Float32Array) {
  const { vertices, index } = Mesh.weld(positions);
  const at = (value: number) => +value.toFixed(4);
  const lines = [`<object id="${id}" name="${escape(name)}" type="model"><mesh><vertices>`];
  for (let v = 0; v < vertices.length; v += 3)
    lines.push(
      `<vertex x="${at(vertices[v]!)}" y="${at(vertices[v + 1]!)}" z="${at(vertices[v + 2]!)}"/>`,
    );
  lines.push(`</vertices><triangles>`);
  for (let t = 0; t < index.length; t += 3)
    lines.push(`<triangle v1="${index[t]}" v2="${index[t + 1]}" v3="${index[t + 2]}"/>`);
  lines.push(`</triangles></mesh></object>`);
  return lines.join("\n");
}

/**
 * `text` safe in an XML attribute, and plain ASCII (anything else as a character reference).
 */
function escape(text: string) {
  return text.replace(/[^\x20-\x7e]|[<>&"]/gu, (c) => `&#${c.codePointAt(0)};`);
}

/**
 * `files` (each a path and its ASCII text) as a zip, stored, not compressed: each file's header
 * and bytes, then a directory of them all, then where that directory is.
 */
function zip(files: Record<string, string>) {
  // a plain loop: `Uint8Array.from` with a callback takes seconds on a large model
  const ascii = (text: string) => {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes;
  };
  const entries = Object.entries(files).map(([path, text]) => ({
    path: ascii(path),
    bytes: ascii(text),
  }));
  const size = entries.reduce(
    (n, { path, bytes }) => n + 30 + 46 + path.length * 2 + bytes.length,
    22,
  );
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;

  /**
   * Writes `values`, each a number of bytes long (2 or 4), little-endian.
   */
  const write = (...values: [number, 2 | 4][]) => {
    for (const [value, bytes] of values) {
      if (bytes === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
      at += bytes;
    }
  };

  // each file: its header (stored, dated 1980-01-01), its path, its bytes
  const starts = entries.map(({ path, bytes }) => {
    const start = at;
    const sum = crc(bytes);
    write([0x04034b50, 4], [20, 2], [0, 2], [0, 2], [0, 2], [33, 2], [sum, 4]);
    write([bytes.length, 4], [bytes.length, 4], [path.length, 2], [0, 2]);
    out.set(path, at);
    at += path.length;
    out.set(bytes, at);
    at += bytes.length;
    return { start, sum };
  });

  // the directory: each file again, with where its header starts
  const directory = at;
  entries.forEach(({ path, bytes }, i) => {
    const { start, sum } = starts[i]!;
    write([0x02014b50, 4], [20, 2], [20, 2], [0, 2], [0, 2], [0, 2], [33, 2], [sum, 4]);
    write([bytes.length, 4], [bytes.length, 4], [path.length, 2], [0, 2], [0, 2], [0, 2]);
    write([0, 2], [0, 4], [start, 4]);
    out.set(path, at);
    at += path.length;
  });

  // and where the directory is
  const count = entries.length;
  write([0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [at - directory, 4]);
  write([directory, 4], [0, 2]);
  return out;
}

/**
 * The zip checksum (CRC-32) of `bytes`.
 */
function crc(bytes: Uint8Array) {
  let sum = ~0;
  for (const byte of bytes) sum = (sum >>> 8) ^ TABLE[(sum ^ byte) & 0xff]!;
  return ~sum >>> 0;
}

/**
 * The CRC-32 of each byte, for `crc`.
 */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
