import * as THREE from "three";

/**
 * The view cube, as in slicers and CAD: a small labelled cube in the view's bottom-left corner that
 * turns with the camera, so it shows which way the model's seen from; a click on a face swings the
 * camera round to look straight at that side. Drawn by the stage's renderer after the scene, in a
 * corner of its own (see `stage.ts`).
 */

/**
 * The cube's size on screen and its gap from the corner (CSS pixels).
 */
const SIZE = 96;
const GAP = 20;

/**
 * Each face: its label and where the camera looks from to face it, in the order a box's faces come
 * once it's stood Z-up (see below).
 */
const FACES = [
  { label: "Right", from: new THREE.Vector3(1, 0, 0) },
  { label: "Left", from: new THREE.Vector3(-1, 0, 0) },
  // straight down or up is nudged off the pole, so the orbit keeps its bearings
  { label: "Top", from: new THREE.Vector3(0, -0.001, 1) },
  { label: "Bottom", from: new THREE.Vector3(0, -0.001, -1) },
  { label: "Front", from: new THREE.Vector3(0, -1, 0) },
  { label: "Back", from: new THREE.Vector3(0, 1, 0) },
];

/**
 * The faces' colours: at rest, and under the pointer.
 */
const REST = new THREE.Color("#f4f3f0");
const HOVER = new THREE.Color("#c8deae");

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
camera.up.set(0, 0, 1);

// a box's faces are labelled upright for Y-up; turned a quarter about X, Z is up and the labels
// stand upright on the sides
const box = new THREE.BoxGeometry(1.2, 1.2, 1.2).rotateX(Math.PI / 2);
const cube = new THREE.Mesh(
  box,
  FACES.map(({ label }) => new THREE.MeshBasicMaterial({ color: REST, map: draw(label) })),
);
cube.add(
  new THREE.LineSegments(
    new THREE.EdgesGeometry(box),
    new THREE.LineBasicMaterial({ color: "#8a8780" }),
  ),
);
scene.add(cube);

const ray = new THREE.Raycaster();
let hovered: number | undefined;

/**
 * A face's label, dark on light, as a texture.
 */
function draw(label: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#ffffff";
  pen.fillRect(0, 0, 128, 128);
  pen.fillStyle = "#1f1f1f";
  pen.font = `600 26px "Inter Variable", sans-serif`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(label, 64, 66);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Draws the cube with `renderer`, over what it's drawn, in the bottom-left corner, seen from where
 * `view` (the scene's camera) looks at `target` from.
 */
export function render(renderer: THREE.WebGLRenderer, view: THREE.Camera, target: THREE.Vector3) {
  camera.position.copy(view.position).sub(target).setLength(4);
  camera.lookAt(0, 0, 0);
  // only its corner, keeping the scene beneath
  const size = renderer.getSize(new THREE.Vector2());
  renderer.autoClear = false;
  renderer.setScissorTest(true);
  renderer.setScissor(GAP, GAP, SIZE, SIZE);
  renderer.setViewport(GAP, GAP, SIZE, SIZE);
  renderer.clearDepth();
  renderer.render(scene, camera);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, size.x, size.y);
  renderer.autoClear = true;
}

/**
 * The face (its index) at (`x`, `y`) on a `height`-tall canvas (CSS pixels from its top left), if
 * the cube's there.
 */
function at(x: number, y: number, height: number) {
  const top = height - GAP - SIZE;
  if (x < GAP || x > GAP + SIZE || y < top || y > top + SIZE) return;
  const point = new THREE.Vector2(((x - GAP) / SIZE) * 2 - 1, -((y - top) / SIZE) * 2 + 1);
  ray.setFromCamera(point, camera);
  const found = ray.intersectObject(cube, false)[0];
  return found?.face?.materialIndex;
}

/**
 * Lights the face under the pointer; true when it's over the cube at all.
 */
export function hover(x: number, y: number, height: number) {
  const face = at(x, y, height);
  if (face !== hovered) {
    if (hovered !== undefined) material(hovered).color.copy(REST);
    if (face !== undefined) material(face).color.copy(HOVER);
    hovered = face;
  }
  return face !== undefined;
}

/**
 * Where the camera should look from (a unit direction from the target) for a click at (`x`, `y`),
 * if it's on a face.
 */
export function pick(x: number, y: number, height: number) {
  const face = at(x, y, height);
  return face === undefined ? undefined : FACES[face]!.from.clone().normalize();
}

/**
 * Face `index`'s material.
 */
function material(index: number) {
  return (cube.material as THREE.MeshBasicMaterial[])[index]!;
}
