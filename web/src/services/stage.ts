import * as Engine from "@moss-fdm/engine";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { ref } from "vue";

import * as Cube from "./cube.ts";
import * as Heatmap from "./heatmap.ts";

/**
 * The 3D scene: the plate, the lights and the model (turned and lifted into place, never rebuilt),
 * with what's drawn on and around it (maps, tips, supports, fill, hidden volume, ruler), and an
 * orbiting camera. Z is up, as in slicers. One stage, drawn on the canvas `mount` is given.
 */

type Rotation = Engine.Orient.Rotation;

// set before anything's created, as each object copies it
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

// the scene lives outside Vue, so a hot swap would lose the model: reload instead
import.meta.hot?.accept(() => location.reload());

/**
 * The plate's width in mm: the Bambu P1S's.
 */
const PLATE = 256;

/**
 * Where the camera looks from: in front of the model's middle, only slightly above (setting up,
 * so it can be sized against the ruler), or down from the front right.
 */
const FRONT = new THREE.Vector3(0, -1, 0.15);
const CORNER = new THREE.Vector3(0.6, -1, 0.6);

/**
 * The model's own colour, when no map is painted.
 */
const CALM = new THREE.Color(Heatmap.COLORS.calm);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
const material = new THREE.MeshStandardMaterial({ color: CALM, roughness: 0.6 });
let mesh: THREE.Mesh | undefined;
let framed = false;
let controls: OrbitControls | undefined;
let gizmo: TransformControls | undefined;
let attached = false;
let painted = false;

// whether setting up
let front = false;

/**
 * Support tips: small spheres, red in view, blue out of view, larger for islands.
 */
const marker = new THREE.SphereGeometry(1, 16, 8);
const tipMaterial = new THREE.MeshStandardMaterial({ roughness: 0.4 });
const IN_VIEW = new THREE.Color(Heatmap.COLORS.severe);
const OUT_OF_VIEW = new THREE.Color(Heatmap.COLORS.tip);
let marks: THREE.InstancedMesh | undefined;

/**
 * A turn under way: the model glides to a new orientation, for longer the further it turns.
 */
let glide:
  | {
      from: THREE.Quaternion;
      to: THREE.Quaternion;
      low: number;
      high: number;
      start: number;
      length: number;
    }
  | undefined;

/**
 * The hidden fill: light moss blobs, carried by the model.
 */
const fillMaterial = new THREE.MeshStandardMaterial({ color: Heatmap.COLORS.fill, roughness: 0.6 });
let blobs: THREE.Mesh | undefined;

/**
 * The supports, in the frame the model prints in, in their own colour.
 */
const supportMaterial = new THREE.MeshStandardMaterial({
  color: Heatmap.COLORS.support,
  roughness: 0.5,
});
let supported: THREE.Mesh | undefined;

/**
 * The hidden volume: moss blocks, carried by the model.
 */
const block = new THREE.BoxGeometry(1, 1, 1);
const blockMaterial = new THREE.MeshStandardMaterial({
  color: Heatmap.COLORS.hidden,
  roughness: 0.8,
});
let blocks: THREE.InstancedMesh | undefined;

// soft light all round, and a lamp on the camera so the side in view is lit
scene.add(new THREE.HemisphereLight("#ffffff", "#5f625b", 2));
const lamp = new THREE.DirectionalLight("#ffffff", 1.5);
lamp.position.set(0.5, 1, 0);
camera.add(lamp);
scene.add(camera);

/**
 * While setting up, the model's shadow falls straight down onto the plate, from a light that adds
 * none of its own. Redrawn only when the model moves, to keep orbiting quick.
 */
const sun = new THREE.DirectionalLight("#ffffff", 0);
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
scene.add(sun);
const catcher = new THREE.Mesh(
  new THREE.PlaneGeometry(PLATE, PLATE),
  new THREE.ShadowMaterial({ opacity: 0.18 }),
);
catcher.position.z = 0.01;
catcher.receiveShadow = true;
let shaded = false;

/**
 * While setting up, a flat marking under the model: a faint disc, and an arrow at the front (−Y).
 */
const marking = new THREE.Group();
const markingMaterial = new THREE.MeshBasicMaterial({
  color: "#27500a",
  transparent: true,
  opacity: 0.08,
  depthWrite: false,
});
const arrowMaterial = markingMaterial.clone();
arrowMaterial.opacity = 0.45;

/**
 * While setting up, a ruler standing on the plate beside the model, marked in millimetres, with
 * the eye heights of the common wargaming scales (foot to eye of a human figure) picked out. It
 * turns to face the camera.
 */
const ruler = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false }),
);
let ruled = 0;

/**
 * The scales picked out on the ruler: the eye height (mm) each names.
 */
const SCALES = [15, 28, 32, 54, 75];

/**
 * While the pointer's on the ruler, the height under it (mm, whole) picked out: a blue bar across
 * the ruler, with the height in a tag beside it (both turning with the ruler), and the model's
 * cross-section there, solid with a crisp edge, drawn over it, so the model can be scaled until
 * its eyes, say, meet it.
 */
// all in the theme's info blue, which stands clear of the grey model, so they read as one
const BLUE = "#2f5fb3";
const notch = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ color: BLUE, depthWrite: false, side: THREE.DoubleSide }),
);
notch.position.z = 0.01;
ruler.add(notch);
const tag = document.createElement("canvas");
tag.width = 160;
tag.height = 64;
const label = new THREE.Sprite(
  new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(tag), depthTest: false }),
);
(label.material.map as THREE.Texture).colorSpace = THREE.SRGBColorSpace;
label.renderOrder = 2;
ruler.add(label);
// the cross-section's edge 2.5 pixels wide whatever the zoom (plain lines are only ever 1)
const outline = new LineMaterial({ color: BLUE, linewidth: 2.5, depthTest: false });
const section = new LineSegments2(new LineSegmentsGeometry(), outline);
section.renderOrder = 1;
const cut = new THREE.Mesh(
  new THREE.BufferGeometry(),
  new THREE.MeshBasicMaterial({
    color: BLUE,
    transparent: true,
    opacity: 0.4,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  }),
);
cut.renderOrder = 1;
section.add(cut);

// the height of each corner of the model as it stands, kept until it's turned, scaled or reshaped
let heights:
  | { geometry: THREE.BufferGeometry; version: number; matrix: THREE.Matrix4; z: Float32Array }
  | undefined;

// the height under the pointer on the ruler
let aimed: number | undefined;

// the camera swinging round to a face of the view cube: from which way it looked at the target,
// the turn to make, how far off it stays, and when it began
let swing:
  { from: THREE.Vector3; turn: THREE.Quaternion; distance: number; start: number } | undefined;

// the plate: a grid of 16mm squares in quiet greys
const grid = new THREE.GridHelper(PLATE, PLATE / 16, "#c9c7c2", "#dedcd8");
grid.rotation.x = Math.PI / 2;
scene.add(grid);
camera.position.set(PLATE * 0.6, -PLATE * 0.9, PLATE * 0.7);

/**
 * What a drag on the model does, while a tool is on: `start` with the point pressed (in the model's
 * own frame) and the face it's on (true to take the drag), `move` with where it's dragged to (on
 * the plane facing the camera through that point), `end` on release; and `hover` with the point
 * and face under the pointer when not dragging (nothing off the model).
 */
export type Tool = {
  start: (point: THREE.Vector3, face: number) => boolean;
  move: (point: THREE.Vector3) => void;
  end: () => void;
  hover?: (point?: THREE.Vector3, face?: number) => void;
};
let tool: Tool | undefined;

// a tree of the model's triangles for the tool's rays, and the positions it fits
let tree:
  | {
      search: ReturnType<typeof Engine.Mesh.tree>;
      attribute: THREE.BufferAttribute;
      version: number;
    }
  | undefined;

/**
 * A shade over part of the model (as where a bend reaches), see-through, carried by the model.
 */
const tintMaterial = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1,
});
let tinted: { mesh: THREE.Mesh; faces: Uint32Array } | undefined;

/**
 * Tints `faces` (of the model's soup) with `colors` (red, green, blue and opacity for each corner,
 * in turn). Without any, it's cleared.
 */
export function tint(shown?: { faces: Uint32Array; colors: Float32Array }) {
  tinted?.mesh.removeFromParent();
  tinted?.mesh.geometry.dispose();
  tinted = undefined;
  if (!shown?.faces.length || !mesh) return;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(shown.faces.length * 9);
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(shown.colors, 4));
  tinted = { mesh: new THREE.Mesh(geometry, tintMaterial), faces: shown.faces };
  mesh.add(tinted.mesh);
  track();
}

/**
 * Moves the tint with the model's surface, after it's changed in place (as while bending).
 */
export function track() {
  if (!tinted || !mesh) return;
  const from = mesh.geometry.getAttribute("position").array as Float32Array;
  const attribute = tinted.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const to = attribute.array as Float32Array;
  tinted.faces.forEach((face, i) => to.set(from.subarray(face * 9, face * 9 + 9), i * 9));
  attribute.needsUpdate = true;
  tinted.mesh.geometry.computeBoundingSphere();
}

/**
 * Sets what a drag on the model does (nothing: orbit as usual).
 */
export function use(next?: Tool) {
  tool = next;
}

/**
 * Whether the rotate rings show in the edit modes that turn the model with them (one choice for
 * them all, so hiding them, say to read the ruler, holds when turning it freely too).
 */
export const rings = ref(true);

/**
 * Whether the model is being turned with the rotate rings.
 */
export const turning = ref(false);

/**
 * Whether the model is gliding to a new orientation (what's drawn in the print frame, the supports
 * and tips, waits for it to land).
 */
export const gliding = ref(false);

/**
 * Draws the stage on `canvas`, telling `turned` the rotation after each turn of the rings. Returns
 * a function that stops it.
 */
export function mount(canvas: HTMLCanvasElement, turned: (rotation: Rotation) => void) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;

  // the rotate rings: while dragged, orbiting pauses and the map and marks hide (they describe how
  // it stood before); on release the turn is reported
  gizmo = new TransformControls(camera, canvas);
  gizmo.setMode("rotate");
  gizmo.setSpace("world");
  gizmo.addEventListener("dragging-changed", ({ value }) => {
    turning.value = !!value;
    controls!.enabled = !value;
    veil(!!value);
    if (!value && mesh) turned(mesh.quaternion.toArray() as Rotation);
  });
  scene.add(gizmo.getHelper());

  // a drag on the model goes to the tool, if one's on, instead of orbiting
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane();
  const aim = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 2 - 1;
    const y = -((event.clientY - box.top) / box.height) * 2 + 1;
    ray.setFromCamera(new THREE.Vector2(x, y), camera);
  };
  let dragging = false;
  let hovered: PointerEvent | undefined;
  const press = (event: PointerEvent) => {
    if (!tool || !mesh || event.button !== 0) return;
    aim(event);
    const found = hit();
    if (!found || !tool.start(found.point.clone(), found.face)) return;
    dragging = true;
    controls!.enabled = false;
    const world = mesh.localToWorld(found.point);
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), world);
    canvas.setPointerCapture(event.pointerId);
  };
  const drag = (event: PointerEvent) => {
    if (!tool || !mesh) return;
    // not dragging: what's under the pointer, once a frame
    if (!dragging) {
      if (tool.hover && !hovered)
        requestAnimationFrame(() => {
          if (!hovered || !tool?.hover) return (hovered = undefined);
          aim(hovered);
          hovered = undefined;
          const found = hit();
          tool.hover(found?.point, found?.face);
        });
      hovered = event;
      return;
    }
    aim(event);
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (point) tool.move(mesh.worldToLocal(point));
  };
  const leave = () => {
    hovered = undefined;
    if (!dragging) tool?.hover?.();
    Cube.hover(-1, -1, 0);
    measured();
  };

  // over the ruler: the height under the pointer, snapped to the millimetre, is picked out
  const measured = (event?: PointerEvent) => {
    if (!ruler.parent || gizmo?.dragging) return;
    if (event) aim(event);
    const found = event && ray.intersectObject(ruler, false)[0];
    const next = found ? Math.round(found.point.z) : undefined;
    if (next === aimed) return;
    aimed = next;
    levelled();
  };
  const point = (event: PointerEvent) => {
    if (dragging || event.buttons !== 0) return;
    // over the view cube, nothing else is
    const box = canvas.getBoundingClientRect();
    const over = Cube.hover(event.clientX - box.left, event.clientY - box.top, box.height);
    canvas.style.cursor = over ? "pointer" : "";
    measured(over ? undefined : event);
  };

  // a click on a face of the view cube swings the camera round to it, and nothing else takes it
  const face = (event: PointerEvent) => {
    if (event.button !== 0 || !controls) return;
    const box = canvas.getBoundingClientRect();
    const to = Cube.pick(event.clientX - box.left, event.clientY - box.top, box.height);
    if (!to) return;
    event.stopImmediatePropagation();
    const offset = camera.position.clone().sub(controls.target);
    const from = offset.clone().normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(from, to);
    swing = { from, turn, distance: offset.length(), start: performance.now() };
  };

  /**
   * Where the pointer's ray meets the model, in its own frame, and the face (of its soup) it meets,
   * through a tree of its triangles: refitted when they've moved, made again for a new mesh.
   */
  const hit = () => {
    if (!mesh) return;
    const attribute = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const fits = tree && tree.attribute.count === attribute.count;
    if (!tree || !fits)
      tree = {
        search: Engine.Mesh.tree(attribute.array as Float32Array),
        attribute,
        version: attribute.version,
      };
    else if (tree.attribute !== attribute || tree.version !== attribute.version) {
      // the same faces moved (a draft, or bent in place): the tree follows the new positions
      tree.search.geometry.setAttribute("position", new THREE.BufferAttribute(attribute.array, 3));
      tree.search.refit();
      tree.attribute = attribute;
      tree.version = attribute.version;
    }
    const local = ray.ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert());
    const found = tree.search.raycastFirst(local, THREE.DoubleSide);
    if (!found) return;
    // the tree orders the triangles through an index of its own
    const index = tree.search.geometry.index!;
    return { point: found.point, face: Math.floor(index.getX(found.faceIndex! * 3) / 3) };
  };
  const release = () => {
    if (!dragging) return;
    dragging = false;
    controls!.enabled = true;
    tool?.end();
  };
  canvas.addEventListener("pointerdown", face, { capture: true });
  canvas.addEventListener("pointerdown", press, { capture: true });
  canvas.addEventListener("pointermove", drag);
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("pointerleave", leave);
  canvas.addEventListener("pointermove", point);

  // the drawing follows the canvas's size
  const resize = new ResizeObserver(() => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    outline.resolution.set(canvas.clientWidth, canvas.clientHeight);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
  });
  resize.observe(canvas);

  renderer.setAnimationLoop((time) => {
    if (swing && controls) {
      const t = Math.min((time - swing.start) / 400, 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const turn = new THREE.Quaternion().slerp(swing.turn, eased);
      const direction = swing.from.clone().applyQuaternion(turn);
      camera.position.copy(controls.target).addScaledVector(direction, swing.distance);
      if (t === 1) swing = undefined;
    }
    controls?.update();
    if (glide && mesh) {
      const t = Math.min((time - glide.start) / glide.length, 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      mesh.quaternion.slerpQuaternions(glide.from, glide.to, eased);
      mesh.position.z = glide.low + (glide.high - glide.low) * eased;
      mesh.updateMatrixWorld();
      if (t === 1) {
        glide = undefined;
        gliding.value = false;
      }
    }
    // the ruler turns to face the camera, upright
    if (ruler.parent)
      ruler.rotation.z = Math.atan2(
        camera.position.x - ruler.position.x,
        ruler.position.y - camera.position.y,
      );
    // the shadow is redrawn when the model moves
    if (!shaded || gizmo?.dragging) renderer.shadowMap.needsUpdate = true;
    shaded = true;
    renderer.render(scene, camera);
    if (controls) Cube.render(renderer, camera, controls.target);
  });

  return () => {
    canvas.removeEventListener("pointerdown", face, { capture: true });
    canvas.removeEventListener("pointerdown", press, { capture: true });
    canvas.removeEventListener("pointermove", drag);
    canvas.removeEventListener("pointerup", release);
    canvas.removeEventListener("pointercancel", release);
    canvas.removeEventListener("pointerleave", leave);
    canvas.removeEventListener("pointermove", point);
    renderer.setAnimationLoop(null);
    resize.disconnect();
    gizmo?.dispose();
    controls?.dispose();
    renderer.dispose();
  };
}

/**
 * Shows `geometry` in place of the last model.
 */
function show(geometry: THREE.BufferGeometry) {
  if (mesh) {
    scene.remove(mesh);
    mesh.geometry.dispose();
  }
  mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  scene.add(mesh);
  framed = false;
  if (attached) gizmo?.attach(mesh);
  fit(geometry);
}

/**
 * Shows nothing: the model and all that's drawn with it go (a project closed).
 */
export function clear() {
  // no map left switched on for the next model, which has no colours yet
  painted = false;
  veil(false);
  supports();
  volume();
  fill();
  measure();
  setup(false);
  if (marks) {
    scene.remove(marks);
    marks.dispose();
    marks = undefined;
  }
  if (!mesh) return;
  scene.remove(mesh);
  gizmo?.detach();
  mesh.geometry.dispose();
  mesh = undefined;
}

/**
 * Sizes the marking and the shadow to `geometry`, scaled by `factor`.
 */
function fit(geometry: THREE.BufferGeometry, factor = 1) {
  for (const part of marking.children) (part as THREE.Mesh).geometry.dispose();
  marking.clear();
  geometry.computeBoundingSphere();
  const radius = geometry.boundingSphere!.radius * factor * 0.8;

  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 96), markingMaterial);
  const size = radius * 0.18;
  const arrow = new THREE.Mesh(
    new THREE.ShapeGeometry(
      new THREE.Shape([
        new THREE.Vector2(-size, 0),
        new THREE.Vector2(size, 0),
        new THREE.Vector2(0, -size),
      ]),
    ),
    arrowMaterial,
  );
  arrow.position.y = -radius * 1.06;
  marking.add(disc, arrow);
  marking.position.z = 0.02;

  sun.position.set(0, 0, radius * 4);
  const reach = radius * 1.5;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach });
  sun.shadow.camera.near = radius;
  sun.shadow.camera.far = radius * 8;
  sun.shadow.camera.updateProjectionMatrix();
}

/**
 * Places the model (`geometry`, shown first if new): turned by `rotation`, scaled by `factor` and
 * raised by `lift`.
 */
export function place(
  geometry: THREE.BufferGeometry,
  rotation: Rotation,
  lift: number,
  factor = 1,
) {
  if (mesh?.geometry !== geometry) show(geometry);
  if (!mesh) return;
  // a new size: the marking and shadow follow
  if (mesh.scale.x !== factor) {
    mesh.scale.setScalar(factor);
    fit(geometry, factor);
  }
  const target = new THREE.Quaternion().fromArray(rotation);
  const angle = THREE.MathUtils.radToDeg(mesh.quaternion.angleTo(target));
  glide = undefined;
  // a big turn glides; a small one (the rings, which turn it themselves) is at once
  if (framed && angle > 5) {
    glide = {
      from: mesh.quaternion.clone(),
      to: target,
      low: mesh.position.z,
      high: lift,
      start: performance.now(),
      length: Math.min(300 + angle * 15, 1200),
    };
    gliding.value = true;
  } else {
    gliding.value = false;
    mesh.quaternion.copy(target);
    mesh.position.set(0, 0, lift);
    mesh.updateMatrixWorld();
  }
  shaded = false;
  if (!framed) frame(mesh);
  framed = true;
}

/**
 * Shows or hides the rotate rings.
 */
export function rotate(on: boolean) {
  attached = on;
  if (on && mesh) gizmo?.attach(mesh);
  else gizmo?.detach();
}

/**
 * Starts or ends setting up: the marking and shadow. The camera stays where it is (a new model is
 * framed from the front, as it comes in setting up).
 */
export function setup(on: boolean) {
  if (on === front) return;
  front = on;
  if (on) scene.add(marking, catcher);
  else {
    marking.removeFromParent();
    catcher.removeFromParent();
  }
  sun.castShadow = on;
}

/**
 * Shows a ruler beside the model, as tall as `height` (mm) rounded up to the next 10, or hides it
 * without.
 */
export function measure(height?: number) {
  if (!height || !mesh) {
    ruler.removeFromParent();
    aimed = undefined;
    levelled();
    return;
  }
  const length = Math.max(Math.ceil((height + 1) / 10) * 10, 20);
  const width = length * 0.2;
  // beside the model, to its left and a little behind, clear of it
  mesh.geometry.computeBoundingSphere();
  const radius = mesh.geometry.boundingSphere!.radius * mesh.scale.x;
  ruler.position.set(-radius - width, radius * 0.3, length / 2);
  scene.add(ruler);
  // drawn again only at a new length
  if (length !== ruled) {
    ruled = length;
    ruler.scale.set(width, length, 1);
    ruler.rotation.x = Math.PI / 2;
    ruler.rotation.order = "ZXY";
    const material = ruler.material as THREE.MeshBasicMaterial;
    material.map?.dispose();
    material.map = new THREE.CanvasTexture(draw(length, width));
    material.map.colorSpace = THREE.SRGBColorSpace;
    material.map.anisotropy = 8;
    material.needsUpdate = true;
  }
  levelled();
}

/**
 * Picks out the height under the pointer on the ruler, or nothing when it's off it.
 */
function levelled() {
  const height = aimed;
  notch.visible = label.visible = false;
  if (height === undefined || !ruler.parent || !mesh) return section.removeFromParent();
  // the bar, in the ruler's own units (its length is 1), about 0.4mm thick on a short one
  const y = height / ruled - 0.5;
  notch.position.y = y;
  notch.scale.y = Math.max(0.4, ruled * 0.006) / ruled;
  // the tag to its left, sized in millimetres against the ruler's stretch
  const width = ruler.scale.x;
  const [w, h] = [ruled * 0.09, ruled * 0.036];
  label.scale.set(w / width, h / ruled, 1);
  label.position.set(-0.5 - (w / 2 + ruled * 0.01) / width, y, 0.02);
  const pen = tag.getContext("2d")!;
  pen.clearRect(0, 0, tag.width, tag.height);
  pen.fillStyle = BLUE;
  pen.beginPath();
  pen.roundRect(0, 0, tag.width, tag.height, tag.height / 2);
  pen.fill();
  pen.fillStyle = "#ffffff";
  pen.font = `600 34px "Inter Variable", sans-serif`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(`${height} mm`, tag.width / 2, tag.height / 2 + 1);
  label.material.map!.needsUpdate = true;
  notch.visible = label.visible = true;
  // the model's cross-section: its edge, and filled
  const edge = slice(mesh, height);
  section.geometry.dispose();
  section.geometry = new LineSegmentsGeometry();
  // nothing to draw above or below the model
  section.visible = edge.length > 0;
  if (section.visible) section.geometry.setPositions(edge);
  cut.geometry.dispose();
  cut.geometry = new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.BufferAttribute(solid(edge, height), 3),
  );
  scene.add(section);
}

/**
 * Fills a cross-section's `edge` (segments, in pairs of points, at `height`): the segments joined
 * into closed loops, each loop inside an odd number of others a hole in the one just around it,
 * and each outline with its holes cut into triangles. Loops that don't close (a mesh with gaps)
 * are left as edge only.
 */
function solid(edge: Float32Array, height: number) {
  // the segments meeting at each point (as drawn, to a ten-thousandth of a millimetre)
  const key = (i: number) => `${Math.round(edge[i]! * 1e4)},${Math.round(edge[i + 1]! * 1e4)}`;
  const count = edge.length / 6;
  const ends = new Map<string, number[]>();
  for (let i = 0; i < count * 2; i++) {
    const k = key(i * 3);
    ends.set(k, [...(ends.get(k) ?? []), Math.floor(i / 2)]);
  }
  // walked into loops, from end to end
  const used = new Uint8Array(count);
  const loops: THREE.Vector2[][] = [];
  for (let first = 0; first < count; first++) {
    if (used[first]) continue;
    used[first] = 1;
    const start = key(first * 6);
    const loop = [new THREE.Vector2(edge[first * 6], edge[first * 6 + 1])];
    let at = first * 6 + 3;
    let closed = false;
    for (;;) {
      const k = key(at);
      if (k === start) {
        closed = true;
        break;
      }
      loop.push(new THREE.Vector2(edge[at], edge[at + 1]));
      const next = ends.get(k)?.find((j) => !used[j]);
      if (next === undefined) break;
      used[next] = 1;
      at = key(next * 6) === k ? next * 6 + 3 : next * 6;
    }
    if (closed && loop.length >= 3) loops.push(loop);
  }
  // largest first, so each loop's nearest container comes before it
  loops.sort((a, b) => Math.abs(THREE.ShapeUtils.area(b)) - Math.abs(THREE.ShapeUtils.area(a)));
  const depth: number[] = [];
  const shapes = new Map<number, { outline: THREE.Vector2[]; holes: THREE.Vector2[][] }>();
  loops.forEach((loop, i) => {
    let parent = -1;
    for (let j = i - 1; j >= 0; j--)
      if (inside(loop[0]!, loops[j]!)) {
        parent = j;
        break;
      }
    depth[i] = parent < 0 ? 0 : depth[parent]! + 1;
    if (depth[i]! % 2 === 0) shapes.set(i, { outline: loop, holes: [] });
    else shapes.get(parent)?.holes.push(loop);
  });
  // each outline and its holes in triangles
  const points: number[] = [];
  for (const { outline, holes } of shapes.values()) {
    const all = [outline, ...holes].flat();
    for (const face of THREE.ShapeUtils.triangulateShape(outline, holes))
      for (const v of face) points.push(all[v]!.x, all[v]!.y, height);
  }
  return new Float32Array(points);
}

/**
 * Whether `point` is inside `loop`: a ray from it crosses the loop an odd number of times.
 */
function inside(point: THREE.Vector2, loop: THREE.Vector2[]) {
  let odd = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = [loop[i]!, loop[j]!];
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      odd = !odd;
  }
  return odd;
}

/**
 * Where `model`, as it stands, crosses the level `height` (mm): a segment per face that does, in
 * pairs of points.
 */
function slice(model: THREE.Mesh, height: number) {
  const attribute = model.geometry.getAttribute("position") as THREE.BufferAttribute;
  const index = model.geometry.index;
  const corners = index ? index.count : attribute.count;
  const at = (corner: number) => (index ? index.getX(corner) : corner);
  // each point's height, worked out again only once it's moved
  model.updateMatrixWorld();
  const matrix = model.matrixWorld;
  if (
    !heights ||
    heights.geometry !== model.geometry ||
    heights.version !== attribute.version ||
    !heights.matrix.equals(matrix)
  ) {
    const e = matrix.elements;
    const z = new Float32Array(attribute.count);
    for (let v = 0; v < attribute.count; v++)
      z[v] =
        e[2]! * attribute.getX(v) + e[6]! * attribute.getY(v) + e[10]! * attribute.getZ(v) + e[14]!;
    heights = { geometry: model.geometry, version: attribute.version, matrix: matrix.clone(), z };
  }
  const { z } = heights;
  const points: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let corner = 0; corner < corners; corner += 3) {
    const face = [at(corner), at(corner + 1), at(corner + 2)];
    // the two edges the level cuts, each where along it the level falls
    for (let k = 0; k < 3; k++) {
      const [u, v] = [face[k]!, face[(k + 1) % 3]!];
      const [zu, zv] = [z[u]!, z[v]!];
      if (zu < height === zv < height) continue;
      const t = (height - zu) / (zv - zu);
      a.fromBufferAttribute(attribute, u).applyMatrix4(matrix);
      b.fromBufferAttribute(attribute, v).applyMatrix4(matrix);
      a.lerp(b, t);
      points.push(a.x, a.y, height);
    }
  }
  return new Float32Array(points);
}

/**
 * Draws a ruler `length` by `width` (mm): a pale face, ticks every millimetre (every 5 on a long
 * one) from the left edge, numbered every 10, and the scales' eye heights in moss on the right.
 */
function draw(length: number, width: number) {
  const scale = Math.min(32, 4096 / length);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(length * scale);
  const pen = canvas.getContext("2d")!;
  const [w, h] = [canvas.width, canvas.height];
  // the face
  pen.fillStyle = "rgba(255, 255, 255, 0.88)";
  pen.strokeStyle = "rgba(31, 31, 31, 0.25)";
  pen.lineWidth = scale * 0.15;
  pen.beginPath();
  pen.roundRect(0, 0, w, h, width * scale * 0.08);
  pen.fill();
  pen.stroke();
  // the ticks and numbers, up from the bottom
  const fine = length > 150 ? 5 : 1;
  const text = width * scale * 0.2;
  pen.fillStyle = pen.strokeStyle = "#1f1f1f";
  pen.font = `500 ${text}px "Inter Variable", sans-serif`;
  pen.textBaseline = "middle";
  for (let mm = fine; mm < length; mm += fine) {
    const y = h - mm * scale;
    const tick = mm % 10 === 0 ? 0.32 : mm % 5 === 0 ? 0.22 : 0.12;
    pen.lineWidth = scale * (mm % 10 === 0 ? 0.25 : 0.15);
    pen.beginPath();
    pen.moveTo(0, y);
    pen.lineTo(w * tick, y);
    pen.stroke();
    if (mm % (length > 300 ? 50 : 10) === 0) pen.fillText(`${mm}`, w * 0.36, y);
  }
  // the scales, from the right edge
  pen.fillStyle = pen.strokeStyle = "#27500a";
  pen.textAlign = "right";
  pen.font = `600 ${text * 0.8}px "Inter Variable", sans-serif`;
  for (const mm of SCALES.filter((mm) => mm < length)) {
    const y = h - mm * scale;
    pen.lineWidth = scale * 0.3;
    pen.beginPath();
    pen.moveTo(w, y);
    pen.lineTo(w * 0.86, y);
    pen.stroke();
    pen.fillText(`${mm}mm`, w * 0.82, y);
  }
  return canvas;
}

/**
 * Paints `colors` on `geometry` (per face, or per corner to blend), or plain grey without.
 */
export function paint(geometry: THREE.BufferGeometry, colors?: Float32Array) {
  painted = !!colors;
  veil(false);
  if (!colors) return;

  // the colour buffer's reused, as maps repaint often, unless the mesh has changed size since
  const corners = geometry.getAttribute("position").count;
  let attribute = geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
  if (attribute?.count !== corners) {
    attribute = new THREE.BufferAttribute(new Float32Array(corners * 3), 3);
    geometry.setAttribute("color", attribute);
  }
  const array = attribute.array as Float32Array;
  if (colors.length === corners * 3) array.set(colors);
  else
    for (let face = 0; face < colors.length / 3; face++)
      for (let corner = 0; corner < 3; corner++)
        array.set(colors.subarray(face * 3, face * 3 + 3), face * 9 + corner * 3);
  attribute.needsUpdate = true;
}

/**
 * Marks support tips at `points` (x, y, z in turn), coloured by `views`, the last `islands` larger,
 * sized to `geometry`. Without any, they're cleared.
 */
export function tips(
  geometry: THREE.BufferGeometry,
  points?: Float32Array,
  views?: Float32Array,
  islands = 0,
) {
  if (marks) {
    scene.remove(marks);
    marks.dispose();
    marks = undefined;
  }
  if (!points?.length) return;
  geometry.computeBoundingSphere();
  const size = geometry.boundingSphere!.radius * 0.009;
  const count = points.length / 3;
  marks = new THREE.InstancedMesh(marker, tipMaterial, count);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    const scale = i >= count - islands ? size * 1.6 : size;
    matrix.makeScale(scale, scale, scale);
    matrix.setPosition(points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!);
    marks.setMatrixAt(i, matrix);
    marks.setColorAt(i, (views?.[i] ?? 0) >= 0.5 ? IN_VIEW : OUT_OF_VIEW);
  }
  scene.add(marks);
}

/**
 * Draws `positions` (a triangle soup in the frame the model prints in) as the supports. Without
 * any, they're cleared.
 */
export function supports(positions?: Float32Array) {
  if (supported) {
    scene.remove(supported);
    supported.geometry.dispose();
    supported = undefined;
  }
  if (!positions?.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  supported = new THREE.Mesh(geometry, supportMaterial);
  scene.add(supported);
}

/**
 * Draws `positions` (a triangle soup in the model's frame) as the hidden fill. Without any, it's
 * cleared.
 */
export function fill(positions?: Float32Array) {
  if (blobs) {
    blobs.removeFromParent();
    blobs.geometry.dispose();
    blobs = undefined;
  }
  if (!positions?.length || !mesh) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  blobs = new THREE.Mesh(geometry, fillMaterial);
  mesh.add(blobs);
}

/**
 * Draws blocks `step` mm wide at `points` (in the model's frame), the model see-through around
 * them. Without any, they're cleared.
 */
export function volume(points?: Float32Array, step = 1) {
  if (blocks) {
    blocks.removeFromParent();
    blocks.dispose();
    blocks = undefined;
  }
  material.transparent = !!points;
  material.opacity = points ? 0.35 : 1;
  material.depthWrite = !points;
  material.needsUpdate = true;
  if (!points?.length || !mesh) return;

  // a block a cell wide at each point, as one mesh
  const count = points.length / 3;
  blocks = new THREE.InstancedMesh(block, blockMaterial, count);
  const matrix = new THREE.Matrix4().makeScale(step, step, step);
  for (let i = 0; i < count; i++) {
    matrix.setPosition(points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!);
    blocks.setMatrixAt(i, matrix);
  }
  mesh.add(blocks);
}

/**
 * Hides the map and marks (`on`), or shows them again.
 */
function veil(on: boolean) {
  // vertex colours multiply the material's, so it's white while a map shows
  const map = painted && !on;
  material.vertexColors = map;
  material.color.copy(map ? new THREE.Color("#ffffff") : CALM);
  material.needsUpdate = true;
  if (marks) marks.visible = !on;
}

/**
 * Moves the camera so `object` fills the view.
 */
function frame(object: THREE.Mesh) {
  object.geometry.computeBoundingSphere();
  const radius = object.geometry.boundingSphere!.radius * object.scale.x;
  const center = object.localToWorld(object.geometry.boundingSphere!.center.clone());
  // where its sphere just fits the view, plus a margin (more while setting up, for the ruler)
  const margin = front ? 2 : 1.45;
  const distance = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * margin;
  const direction = (front ? FRONT : CORNER).clone().normalize();
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.near = distance / 100;
  camera.far = distance * 100;
  camera.updateProjectionMatrix();
  controls?.target.copy(center);
}
