import * as Engine from "@moss-fdm/engine";
import * as THREE from "three";

/**
 * Visibility off the main thread (see `services/visibility.ts`), drawn on the GPU into a canvas of
 * its own: given the set-up model (`positions`) and how low it's looked at from (`lowest`), it
 * sends how far it's got (`progress`, 0 to 1) after each view, then each face's share of display
 * views (`scores`) and of front views (`front`), the hidden share of the surface (`hidden`), and
 * the hidden volume (`volume`).
 * - each view draws every face in its own colour, and each face counts the views it shows in;
 * - each view draws a depth image, against which a grid of cells checks what's seen. A cell is
 *   hidden if no display view sees it, and outside the model if several views from all round do.
 */

/**
 * How many display views; as many again all round tell inside from outside.
 */
const VIEWS = 64;

/**
 * The face views' size in pixels (every face of a detailed mini covering a few), and the depth
 * views' (fine enough for the cells).
 */
const SIZE = 2048;
const DEPTH = 512;

/**
 * A hidden-volume cell's size, in mm.
 */
const STEP = 0.2;

/**
 * Depth images can be a pixel off, so both tests lean towards leaving a cell out: a cell less than
 * `NEAR` (mm) behind the surface counts as seen, and a cell is outside only if `AGREE` views see it
 * a full `CLEAR` (mm) in front.
 */
const NEAR = STEP / 2;
const CLEAR = STEP;
const AGREE = 3;

/**
 * Views from all round within this many degrees of the front (−Y) are front views: below too, so
 * undersides at the front count as seen.
 */
const FRONT = 60;

/**
 * Faces seen in fewer than this share of display views count as hidden.
 */
const HIDDEN = 0.05;

/**
 * The most display views counted for a cell: enough to tell barely seen space from hidden, without
 * checking every cell in every view.
 */
const COUNTED = 16;

const scope = self as unknown as Worker;

scope.onmessage = ({ data }: MessageEvent<{ positions: Float32Array; lowest: number }>) => {
  const { positions, lowest } = data;

  // a renderer of its own, drawing into images read back
  const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(1, 1), antialias: false });
  const targets = {
    face: new THREE.WebGLRenderTarget(SIZE, SIZE),
    depth: new THREE.WebGLRenderTarget(DEPTH, DEPTH, { type: THREE.FloatType }),
  };
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const depths = new Float32Array(DEPTH * DEPTH * 4);

  // the model with every face coloured by its number (plus one, as black means nothing)
  const faces = positions.length / 9;
  const ids = new Uint8Array(faces * 9);
  for (let face = 0; face < faces; face++) {
    const id = face + 1;
    for (let corner = 0; corner < 3; corner++)
      ids.set([id & 255, (id >> 8) & 255, (id >> 16) & 255], face * 9 + corner * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("id", new THREE.BufferAttribute(ids, 3, true));

  // bare shaders, so values reach the images exactly: each face's number, and depth (both sides,
  // as either blocks the view)
  const materials = {
    face: new THREE.ShaderMaterial({
      vertexShader: `
      attribute vec3 id;
      varying vec3 face;
      void main() {
        face = id;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
      fragmentShader: `
      varying vec3 face;
      void main() { gl_FragColor = vec4(face, 1.0); }`,
    }),
    depth: new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: `
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
      void main() { gl_FragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0); }`,
    }),
  };
  const mesh = new THREE.Mesh(geometry, materials.face);
  const scene = new THREE.Scene().add(mesh);

  // an orthographic camera framing the model from any direction, depth 0 to 1 at `far`
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  const { center, radius } = geometry.boundingSphere!;
  const far = radius * 4;
  const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0, far);

  // the cells: how many display views see each, and how many views see it outside the model
  const box = geometry.boundingBox!;
  const origin = box.min.clone();
  const extent = box.getSize(new THREE.Vector3());
  const size: Engine.Voxel.Grid["size"] = [
    Math.ceil(extent.x / STEP),
    Math.ceil(extent.y / STEP),
    Math.ceil(extent.z / STEP),
  ];
  const seen = new Uint8Array(size[0] * size[1] * size[2]);
  const outside = new Uint8Array(seen.length);

  /**
   * Points the camera at the model from `direction`.
   */
  const aim = (direction: Engine.Orient.Vector) => {
    camera.position
      .set(...direction)
      .multiplyScalar(radius * 2)
      .add(center);
    // looking straight up or down needs another "up"
    camera.up.set(0, 0, 1);
    if (Math.abs(direction[2]) > 0.99) camera.up.set(0, 1, 0);
    camera.lookAt(center);
    camera.updateMatrixWorld();
  };

  // each face's display and front view counts, and the last view that counted it
  const counts = new Uint16Array(faces);
  const fronts = new Uint16Array(faces);
  const last = new Int32Array(faces).fill(-1);

  /**
   * Draws the faces from the current direction, counting each that shows once, for display
   * (`shown`) and front (`forward`) views.
   */
  const count = (view: number, shown: boolean, forward: boolean) => {
    mesh.material = materials.face;
    renderer.setRenderTarget(targets.face);
    renderer.setClearColor(0x000000, 1);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(targets.face, 0, 0, SIZE, SIZE, pixels);
    for (let p = 0; p < pixels.length; p += 4) {
      const id = pixels[p]! | (pixels[p + 1]! << 8) | (pixels[p + 2]! << 16);
      const face = id - 1;
      if (id === 0 || last[face] === view) continue;
      last[face] = view;
      if (shown) counts[face]!++;
      if (forward) fronts[face]!++;
    }
  };

  /**
   * Draws the depth from the current direction and checks each cell against it: seen by a
   * `display` view, and clearly outside the model.
   */
  const sweep = (display: boolean) => {
    mesh.material = materials.depth;
    renderer.setRenderTarget(targets.depth);
    renderer.setClearColor(0xffffff, 1);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(targets.depth, 0, 0, DEPTH, DEPTH, depths);

    const m = camera.matrixWorldInverse.elements;
    const scale = DEPTH / (2 * radius);
    const [nx, ny, nz] = size;
    for (let z = 0, k = 0; z < nz; z++) {
      const pz = origin.z + (z + 0.5) * STEP;
      for (let y = 0; y < ny; y++) {
        const py = origin.y + (y + 0.5) * STEP;
        for (let x = 0; x < nx; x++, k++) {
          const settled = (!display || seen[k]! >= COUNTED) && outside[k]! >= AGREE;
          if (settled) continue;
          const px = origin.x + (x + 0.5) * STEP;
          const vx = m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!;
          const vy = m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!;
          const vz = m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!;
          const u = Math.floor((vx + radius) * scale);
          const v = Math.floor((vy + radius) * scale);
          // outside the view, nothing blocks it
          if (u < 0 || v < 0 || u >= DEPTH || v >= DEPTH) {
            if (display) seen[k]!++;
            outside[k]!++;
            continue;
          }
          const distance = -vz;
          const surface = depths[(v * DEPTH + u) * 4]! * far;
          if (display && distance < surface + NEAR) seen[k]!++;
          if (distance < surface - CLEAR) outside[k]!++;
        }
      }
    }
  };

  // display views count faces and mark the cells seen; views all round mark the cells outside, and
  // those in front count faces as front views
  const display = Engine.Orient.directions(VIEWS, 90 - lowest);
  const around = Engine.Orient.directions(VIEWS, 180);
  const cone = Math.cos((FRONT * Math.PI) / 180);
  const forward = around.map((direction) => -direction[1] >= cone);
  const forwards = forward.filter(Boolean).length;
  for (const [view, direction] of [...display, ...around].entries()) {
    aim(direction);
    if (view < VIEWS) {
      count(view, true, false);
      sweep(true);
    } else {
      if (forward[view - VIEWS]) count(view, false, true);
      sweep(false);
    }
    scope.postMessage({ progress: (view + 1) / (VIEWS * 2) });
  }

  // each face's share, the hidden share of the surface, and the hidden volume: outside the model,
  // but seen by no display view
  const scores = Float32Array.from(counts, (views) => views / VIEWS);
  const front = Float32Array.from(fronts, (views) => views / forwards);
  const areas = Engine.Overhang.faces(positions).area;
  let total = 0;
  let tucked = 0;
  areas.forEach((area, face) => {
    total += area;
    if (scores[face]! < HIDDEN) tucked += area;
  });
  const cells = seen.map((shown, k) => (!shown && outside[k]! >= AGREE ? 1 : 0));
  const volume = { cells, views: seen, total: VIEWS, origin: origin.toArray(), size, step: STEP };
  scope.postMessage({ scores, front, hidden: tucked / total, volume }, [
    scores.buffer,
    front.buffer,
    cells.buffer,
    seen.buffer,
  ]);

  // free the GPU
  geometry.dispose();
  materials.face.dispose();
  materials.depth.dispose();
  targets.face.dispose();
  targets.depth.dispose();
  renderer.dispose();
};
