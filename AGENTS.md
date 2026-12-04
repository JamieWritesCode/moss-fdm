# AGENTS.md — MossFDM

## What Is MossFDM

A browser app that makes miniatures designed for resin printing print well on FDM printers. The
reference setup is a Bambu P1S with an AMS, sliced in OrcaSlicer.

> **Proof of concept.** The goal right now is something that runs in the browser so we can
> experiment. Favour the quickest working path; nothing here is final.

The approaches being explored, roughly in priority order:

1. **Dual-material interface and swap-aware orientation**: PETG interface on PLA at zero Z gap,
   oriented so interface layers fall at as few heights as possible (fewer AMS swaps).
2. **Additive fixes weighted by visibility**: only ever add material, where it won't be seen
   (thickening thin parts, filling hidden space), with a heatmap of every change. Overhang fills
   and gap-closing joins were tried and dropped (see `docs/findings.md`).
3. **ML on top of 2**: shape optimisation and LLM orchestration of the deterministic operations.
4. **Supports**, kept out of view, for whatever is left.

**Key decision:** deterministic features run in the browser. Models never leave the user's
machine unless they choose a GPU feature.

## Layout

Experiment results and calibration numbers live in `docs/findings.md`; read it before changing a
rule or a default.

npm workspaces, one folder per part. `engine/` and `web/` exist so far; the rest are planned.

```
engine/        ← geometry engine: TypeScript, no DOM, runs in Web Workers and Node
web/           ← the browser app: Vue 3 + Vite + Tailwind CSS 4 + daisyUI 5, three.js viewer
api/           ← (planned) Node on Cloud Run, same engine: batch jobs and the slicer plugin API
gpu/           ← (planned) Python on Cloud Run with a GPU, background jobs only
orca-plugin/   ← (planned) thin OrcaSlicer client that calls the API
```

## Tech Stack

- **Engine** (`@moss-fdm/engine`): a barrel re-exports each module as a namespace
  (`Engine.Slice.check`). It works on triangle soups (`Float32Array`, nine numbers per triangle),
  Z up, in millimetres, and passes no three.js types, so it runs in workers and Node alike.
  `three` and `three-mesh-bvh` are pinned once at the root.
- **Pipeline** (`services/pipeline.ts`, rows in `services/stages.ts`): everything done to a model on
  its way to a file, as stages that run in order by themselves: Model (repaired and simplified as it
  comes in, its settings changeable after: the model is then set up afresh on the new mesh), Pose
  (the one stage that waits for the user: it opens as a model comes in, with no guess; how low it's
  looked at from is behind its More), Resculpt (bends by hand), Thicken (on by default) and Fill
  (both kinds off by default for now), Orientation (searched for once visibility is in; its
  suggestions and Search again) and Supports (the strategy the orientation is ranked by too, Flat
  base, Lift and Brim). The pipeline lists each with where it's got (done, a moss tick; skipped, off
  or nothing to change, a grey tick that reads as fine as it is; working with its progress; waiting;
  or needing the user, an amber dot) and what it came to in a line. It's an accordion: clicking one
  steps into it (its edit mode, see Edit modes), opening it in place on its settings with Cancel and
  Done beneath them while the rest fade; the view shows its map (with the key in the view's corner),
  and the stages after it wait; stepping out folds it away and runs them again with what changed.
  The work runs one job at a time (see Runner); nothing covers the window while it does, and the
  model can be orbited throughout. The search judges the model as it prints (with its fill, so once
  that's in). A new shape keeps the orientation (the layer check and supports follow it, and the
  suggestions shown are judged again so their numbers match; Search again looks afresh); a new
  printer, placing or viewing angle searches again. Stepping back into Pose and changing it sets the
  model up afresh. The model shows standing as displayed while a stage before Orientation is open,
  and as it prints otherwise.

- **Layout**: the top bar holds the mark and the model in brief (name, size, triangles, and a way to
  close it after a confirm) on the left, and the printer (an icon with its nozzle, layer height and
  overhang limit, opening their settings: a profile, shown whether or not a model is open) and the
  account avatar (a placeholder until sign-in) on the right. The 3D view fills the rest, with the
  pipeline in the sidebar on the right and, at its foot, the export (3MF by default, the model and
  supports as parts of one object; STL behind the arrow, all in one soup; only once everything's
  worked out, with nothing stepped into). The view has a View menu in its top right (hidden while a
  stage is stepped into; the maps and the overlays whose features are on, `MAPS` and `offered` in
  `services/heatmap.ts`), the key to the map shown in its bottom right (`key.vue`), the view cube in
  its bottom left, and a banner naming the stage stepped into, with undo and redo. The supports and
  tips (drawn in the print frame) hide while the model glides between orientations. The camera never
  jumps: a new model is framed from the front as it comes in posing, and stays put stepping in and
  out. The banner carries, in Pose and Orientation, a toggle for the rotate rings (R; on by default)
  and, in Pose and Resculpt, a reset. An open stage's row is filled grey; controls in it keep a
  white ground (`Choice` is a white track with a hairline, the selected option moss).

- **Repair** (`Engine.Repair`, `services/repair.ts`): a worker makes the model one closed solid with
  manifold-3d (WebAssembly, passed in as browser and Node load it differently) and keeps it, so
  each simplify level (Off, Fine ±0.005mm by default, Medium, Coarse ±0.02mm) takes about a second.
  Unrepairable models are left as they came. meshoptimizer's simplify folded triangles and broke
  the layer check; manifold's keeps the solid valid.
- **Setting up** (`services/setup.ts`): the user stands the model as displayed with the rotate
  rings, best side to the camera (−Y), over a flat marking with a front arrow and a shadow, and
  sizes it with a scale slider against a ruler marked with the wargaming scales' eye heights, in the
  Pose stage (each change undoable), which opens once a new model is repaired. Done bakes both in
  (`Model.turn`): +Z is display up, −Y display front. Everything else watches `Setup.model`, so it
  waits for that. A replaced mesh is turned and scaled the same way (`Setup.baked`, `Setup.scaled`).
- **Visibility** (`services/visibility.ts`, drawn in `workers/visibility.ts` on an
  `OffscreenCanvas`, so the page stays smooth), the one analysis outside the engine, needs WebGL:
  the model is drawn from 64 display views with each face in its own colour, counting the views each
  face shows in, plus front views (within 60° of −Y, from below too, so undersides at the front
  count). The same views' depth images find the **hidden volume**, the space no display view sees;
  both tests lean towards leaving a cell out. Measured once set up, for a new viewing angle and
  after a resculpt; not after thickening (the same faces, moved fractions of a millimetre).
- **Layer check** (`Engine.Slice`): the one measure of what needs support. Each layer's outlines
  are checked against the one below grown by `height / tan(angle)`; what's outside needs support,
  and a region not within half a line width of the layer below is an island. Faces holding up an
  unsupported part are marked, and blended into a per-corner heatmap. Polygon work uses
  `clipper-lib` (`clipper2-js` pulls in Angular). Calibrate against known-good supportless prints:
  they should come out nearly clean.
- **Orientation** (`Engine.Orient`, `services/orientation.ts`): a tilt back and a lean to the side
  from upright (never forward: the front is what's shown). One objective: support marks weighted by
  visibility. Each support contact (see Supports) costs 1 + `protect` × how visible its spot is (the
  higher of display and front visibility), so support lands under a cape, not on top; and a contact
  no support can bring down to the plate costs 5 (`Support.unreached`, the chart for the pin and
  heads only, no routing), so it prefers orientations where everything is held. One search with the real layer
  check only: an even spread (tilts 0–60°, leans ±40°), then stepping in on the best (10°, 5°,
  2.5°), over 4 workers (`services/pool.ts`): a second on a small part, 15–25s on a detailed mini.
  The supports' strategy (Fewest, Balanced, Hidden: `protect` 0, 4, 10) steps in again from what's
  judged. The orientation the model's in is judged the same way (`Orient.inspect`), with its tips
  drawn (red in view, blue hidden, islands larger); turned by hand to something better than every
  suggestion, it's best (the panel's rows, `services/suggestions.ts`).
- **Supports** (`Engine.Support`, `services/supports.ts`; see `docs/supports.md`): modelled, fine
  resin-style tips on trees, exported with the model, down to the plate but for short drops onto
  the model out of view. Five steps: contacts on the surface where the layer check needs support
  (islands, then area edges, then filling, 3mm apart, least visible first; and on a raised model,
  more wherever the mass printed so far, checked every 1mm up, isn't 1mm inside the outline of the
  contacts below it, so it stands rather than balances on a point); a chart of where a
  branch can get down from (Cura's avoidance: a 0.4mm grid, each cell's distance from the model,
  reachable from the plate up within a lean); heads (tip 1.25× the nozzle, cone, pin 4× it) ending
  in the chart, along the surface's normal or slanting up to 6mm; heads gathered into groups,
  each running at most 3mm to a shared crown under them (the tips meet in a blob); then trunks
  grown as reachable areas. Each goes down the chart a level at a time as an area of where it
  could be (spreading at 35°, more only to get round the model, within 14mm of where it started);
  where two areas meet they join, as wide as both by cross-section. Only then are they placed,
  from the plate up, each level straight over the last where its area allows, so trunks stand
  straight and lean only near their tips. Each starts 1.6mm across and widens about 3° going
  down (catching up where there was no room), up to 4mm, with a collar 1.6× wide over its last
  2mm and a pad at least 8mm across. A branch within 8mm under its tips and 3mm above an
  upward-facing spot on the model seen by under a quarter of display views comes down there
  instead, on a tip upside down (only tips ever touch the model). Trunks and pins are fused into
  one smooth shape (capsules on a fine grid, smooth union, surface nets); tips stay tubes. A brim
  rings each foot, and the model is lifted (`Print.elevation`) so supports hold all of it, unless
  it prints on its flat base (`Print.flat`: on when set up with 20mm² or more flat at its lowest
  point, `Orient.flat`), upright on the plate with no lift or search; tipped off it by hand, it's
  lifted again. After building, the layer check runs on the model and supports together; up to two
  rescue passes add fused branches (or direct rescue pillars onto the model or plate where trapped)
  for any islands still floating. Tuning controls (tip contact mode: Fused / Selective / Gapped,
  tip size, spacing, branch angle, trunk max and clearance) sit behind More for print testing.
  The printer profile (`Print.nozzle`, `height`, `limit`) persists in `localStorage`.
- **Edit modes** (`services/edit.ts`): how each stage is stepped into and out of. While one's
  open, its panel is open in the pipeline with Cancel and Done (Esc and Enter), a banner names it
  with undo and redo (the stage hands the shell a way to save and load its state, and records each
  change), the other stages can't be entered, and the stages after it wait
  (`Pipeline.waiting`). A stage that changes the mesh (Sculpt) works on a draft of it
  (`Model.draft`: new positions, same faces, nothing told), so nothing worked out from the model
  is redone until Done hands it over once (`Model.reshape`); Cancel puts the original positions
  back. Stages of settings only (Thicken, Fill, Supports, Model) change things live as they slide
  and put the settings back on Cancel.
- **Sculpt** (`services/sculpt.ts`, with `Engine.Bend`; proof of concept): bending the mesh by hand,
  in an edit mode: a drag on the model (`Stage.use` hands drags to a tool) bends what's within
  `reach` of the press, along the surface, as rigidly as it allows: a deformation graph of nodes
  over that part, pinned at its far edge, those within `size` of the press (Grab, kept within most
  of the reach) following the drag, solved as-rigid-as-possible (fit each node's rotation, then its
  position, in rounds), each point following its four nearest nodes and fading out to the edge. Runs
  on the main thread so drags are live. Edits are kept as offsets on top of the model as otherwise
  shaped (`Sculpt.over`, which thickness goes through). A Join tool (bringing one point to another
  with the same bend) and a strut tool came and went: without joints the bend curves a whole limb
  like rubber; posing by joints was tried after (tracing a limb's axis from rings of distance along
  the surface, then a hand-placed cutting disc turning the part beyond) and parked: it was turning
  into a 3D modelling tool (see `docs/findings.md`). Hovering shades where a press there would act,
  light moss with hard edges: darker where what follows the drag, lighter where it bends, clear past
  the reach (rings and soft fades were tried and read worse). It's worked out from the distances
  along the surface again only once the pointer's moved a tenth of the reach; while dragging it
  follows the surface, and only the faces within reach are reshaded. The stage raycasts through a
  tree of the triangles (`Engine.Mesh.tree`), refitted when they move.
- **Thickness** (`Engine.Thickness`): thickness is a shape diameter (median of five rays in, exit
  surfaces only; sheet rims take their thinnest neighbour). Thin parts grow to a minimum, capped at
  a multiple of their own thickness, the scale-up spreading along the surface so a part grows in
  proportion, fading out in thicker parts. Pushes are averaged over 0.3mm, made in small steps so
  creases don't fold, and kept to half the gap to a facing surface. `Model.reshape` changes the
  mesh in place (same faces), so everything follows `Model.shape`; a result landing while an edit
  mode is open waits until it closes, so it doesn't overwrite the edit's draft.
- **Hidden fill** (`Engine.Fill`, `services/fill.ts`, experimental; Fill's "Hidden space"): the
  hidden volume grouped into smooth blobs that join the model, as a casting fills the gap between a
  leg and a cape, on the hidden volume's own 0.2mm grid (so it doesn't depend on the print
  orientation). Hidden space thinner than `thinnest` is worn away (so it doesn't creep along
  ledges), blobs under `smallest` dropped; the blobs and model are grown out and back by `reach` to
  close gaps beside a blob (no further than that from it, or it would run along a whole seam in
  view). Nothing goes within a cell of space seen by more than `visible` of display views
  (visibility counts views per cell, up to 16), so blobs never show through a thin part. Then tucked
  a couple of cells into the model, blurred (`smoothing`) and surfaced by surface nets. Appended to
  what's printed (`Fill.printed`, used by the layer check and export) and drawn on the model.
  Shaping it to print at the orientation was tried and dropped for now (see `docs/findings.md`).
- **Narrow gaps** (`Engine.Gap`, `services/gaps.ts`, experimental): where the surface faces
  another part across a gap too narrow to print open. A ray straight out from each point finds the
  gap (measured once up to 1mm, in a worker, with the other measures); a walk along the surface
  towards the face it met tells a gap between parts from a crease (reached within 5× the gap: a
  crease, left out). Filling them (`Gap.fill`): the marked points grouped into gaps, each closed on
  a fine grid of its own (a third of the width), kept near the marked points and out of space seen
  more than `visible` (so a mouth stays a groove), then tucked, rounded and surfaced as hidden
  fill is (the grid work shared through `Voxel.tools`). Both kinds are the Fill section's
  toggles, run in parallel and appended together (`Fill.printed`); `narrower` (the line width to
  start) sets both the fill and the Narrow gaps map.
- **Runner** (`services/runner.ts`): the pipeline's work as jobs done one at a time, in order:
  visibility, measuring thickness, thickening, measuring narrow gaps (only when they're to be
  filled), filling, orienting, the layer check, supports. A change marks its job and every job
  after it to do again (`Runner.invalidate`), stopping the one running if it's among them; after
  200ms of quiet the earliest marked is done, then the next. Each service defines its jobs' work
  (`Runner.define`: reading its inputs as it starts, keeping nothing if stopped) and marks them at
  the source of a change; no service starts because it noticed another finish, so nothing races.
  The pipeline's rows and the export read the runner.
  Repair, as a model comes in, is outside it.
- **Measure once, adjust cheaply**: slow work a slider depends on is split into a measuring step
  (once, in a worker kept per model: thickness, repair) and a quick step per change. One-shot
  engine tasks (judging, inspecting, filling) run in `services/pool.ts` (add them to
  `workers/engine.ts`). Defaults come from testing by eye; measurements are in `docs/findings.md`,
  not in code.
- **TypeScript**, ES2022, strict. Pinned to 6.x: 7 is the native port and has no compiler API, so
  `vue-tsc` can't run on it yet (capped in `.ncurc.js`).
- **Vue 3** with `<script setup lang="ts">`, no router yet (one screen).
- **Tailwind CSS 4 + daisyUI 5**, configured CSS-first in `web/src/styles/style.css` (no
  `tailwind.config.js`). One light theme, `moss`; daisyUI's built-in themes are off, and there's
  no dark mode for now. Inter is bundled from `@fontsource-variable/inter`.
- **The look** is clean, modern, flat and neutral, like a good SaaS app. The page is a warm
  off-white (`base-200`); surfaces such as the bar, panels and cards are white (`base-100`), edged
  by a hairline (`border-base-300`) rather than a shadow. Moss (`primary`) is kept for what the user
  acts on and for the mark; light moss (`accent`) and soft tints (`badge-soft`, `bg-primary/10`) are
  used sparingly for highlights. Controls are pills; surfaces use `rounded-box`. Secondary text is
  `text-base-content/60`. Use daisyUI components and theme colours, never raw hex in templates.
  Tailwind generates CSS for any class name it finds in the source, comments included, so a stray
  word like "join" pulls in daisyUI's `.join` styles.
- **three.js** for the 3D view (`web/src/services/stage.ts`). The scene is **Z-up**, as slicers
  and STL files are; `Object3D.DEFAULT_UP` is set before anything is created. Units are
  millimetres; the plate is the P1S's 256mm square. A view cube in the bottom-left corner
  (`services/cube.ts`, drawn in a corner of the same canvas) swings the camera to a face on click.
- **Firebase** (`firebase.json`, `.firebaserc`, `web/src/services/firebase.ts`): Hosting serves
  `web/dist` (SPA rewrites and hashed-asset cache headers), deployed via `npm run deploy` or
  GitHub Actions (`firebase init hosting:github`; WIF can replace the service account key later).
  Auth, Firestore, Cloud Storage and Stripe remain planned.

## Settings

Every sidebar panel is built from the same few pieces in `web/src/components/`, so a new setting
is a matter of picking the right one, not designing a layout.

- **`Section`** is a stage's panel (or the printer's menu). Its header shows only when there's
  something in it: a title, if any (a stage's panel has none: its row names it), and on the right
  at most one of a toggle (bind `v-model`; off folds it; untitled it's named "On", its hint on
  that), a spinner (`busy`) or a status (the `status` slot: a badge, a progress). Beneath, in
  order: the settings, the advanced ones behind "More" (the `more` slot), the results (the
  `results` slot) and at most one full-width soft button (`action`).
- **Pick the control by the setting:**

  | Setting                              | Control                             |
  | ------------------------------------ | ----------------------------------- |
  | A number tuned by feel               | `Slider`: name and value on one row |
  | A number the user knows (layer)      | `Field` with an `Amount` (and unit) |
  | Two to four named options            | `Choice`: segmented, on its own row |
  | Five or more options                 | `Field` with a select               |
  | A sub-option on or off               | `Field` with a small toggle         |
  | Options to compare on several counts | A row list, as in `orientation.vue` |

  A slider never doubles as off: a feature that can be off gets the header toggle. A section of
  several kinds that each turn on (Fill: hidden space, narrow gaps) has a toggle row per kind
  instead, with the settings they share shown once.

- **Results** are `Readout` rows: a muted name on the left, the value on the right, `…` until
  it's known and faded while it's worked out again.
- **Words:** no paragraphs in a section; explain with hints (tooltips) on names. A stage that's
  used by hand (Pose, Resculpt, Orientation) keeps one line saying how. A warning belongs in a
  confirm before the action.
- **Buttons:** filled primary buttons are only Export (the pipeline's foot), a stage's Done, a
  confirm's action, and the empty view's one action (and a `Choice`'s chosen option). No text links.
- **Hierarchy in a stage:** the stage's name (in its row) is the strongest text and its summary
  says what it came to, so its panel repeats neither: a stage's panel is one untitled `Section`,
  and its readouts add only what the summary doesn't. Settings and readouts are a size smaller
  than the rows.

## Brand

The wordmark is **MossFDM**, used only where the brand name is displayed. Everywhere else
(package names, folders, URLs, identifiers) it's lowercase and hyphenated: `moss-fdm`,
`@moss-fdm/web`.

The mark is a three-circle cloud (moss) over a stone slab, with the stone in the same colour at
35%. Moss is `#27500A` on light (`#EAF3DE`) and `#97C459` on dark (`#173404`). In the app it's
`web/src/components/mark.vue` (which takes the text colour) and `web/public/favicon.svg`.

## Dev

```sh
npm install        # from the repo root
npm run dev        # the web app at http://localhost:5173 (also on the LAN)
npm run build      # typechecks and builds every workspace
npm run format     # Prettier
npm run deps:check # available upgrades, at least 14 days old
```

## Coding Standards

- **Aggressive minimalism.** Every line earns its place. Before adding code, look for the line
  that can be deleted instead.
- **Namespace imports for our own modules**: `import * as Model from "./services/model.ts"`, then
  `Model.open(file)`. The namespace is the PascalCase file name. Imports use relative paths with
  the `.ts` extension; there's no `@` alias. Third-party packages follow their own idiom
  (`import { ref } from "vue"`), and Vue components are default imports
  (`import Viewer from "./components/viewer.vue"`).
- **Single-word names wherever possible**, for exports, locals, parameters and properties alike.
  Nouns for values, verbs for functions. Let the namespace carry the context: `Model.open`, not
  `openModelFile`; `Stage.show`, not `showGeometry`. SCREAMING_CASE constants are fine (`PLATE`).
- **kebab-case file names**, without a role suffix: the folder carries the role
  (`services/model.ts`, not `model.service.ts`).
- **Components are templates.** Logic and state live in services (`web/src/services/`), as
  module-level refs that components read directly (`Model.current.value`). Components wire DOM
  events to service calls.
- **PascalCase component tags** in Vue templates. Self-close any tag with no content.
- **`use` prefix is reserved for Vue composables** whose result is destructured.
- **Comments are an onramp.** Write them for someone who has never seen the code, in plain
  language and as few words as possible. Reread them when the code changes; they grow stale.
  - **Docblocks on every block** (functions, types, exported constants, components), saying what
    it is and why it exists. Always multi-line, never `/** ... */` on one line. No `@param` tags.
  - **Inline comments narrate the flow**: a short `//` before each meaningful step. Obvious code
    needs none.
  - **Wrap comments at 100 columns**, Prettier's `printWidth`. Prettier doesn't rewrap comments,
    so fill each line by hand.
- **All versions pinned exactly**, with no `^` or `~`, and only releases at least 14 days old (the
  `ncu` cooldown guards against compromised releases that are pulled within days). Deps shared
  across workspaces are pinned once in the root `package.json`, and workspaces reference them as
  `"*"`.
- **TypeScript config**: strict options live once in `tsconfig.base.json`; each workspace extends
  it and adds only what differs.
- **Prettier only**, with no ESLint and no test suite yet. Run `npm run format` before committing.

## Workflow

All changes go through GitHub issues and pull requests — never commit directly to `main`. The
detailed procedures live in `.agents/skills/` (`issue`, `final-pass`, `pr`):

- **Start with an issue and linked branch** (`.agents/skills/issue/SKILL.md`): before making edits,
  open a GitHub issue titled as a user story (`ACTOR can ACTION because REASON`) and create a
  linked branch with `gh issue develop <N> --name <N> --base main --checkout`. Never use
  `git checkout -b` or `git switch -c` for an issue branch.
- **No agent attribution (hard rule)**: never mention or imply that any code, comment, commit,
  issue, PR, or other public artifact was written or assisted by an agent or AI. Never add
  `Co-Authored-By` trailers (from Claude, Gemini, or any agent). All work is attributed solely to
  the supervising human at all times.
- **Branch commits**: every commit on a feature branch uses `wip(#N): description`. The real
  conventional commit type (`feat`, `fix`, `refactor`, `chore`, `docs`, `test`, `perf`) is applied
  at squash-merge via the PR title.
- **Final pass before every PR** (`.agents/skills/final-pass/SKILL.md`): review every file touched
  against `main`, enforce these standards, update `AGENTS.md` if architecture or conventions
  changed, and verify with `npm run format && npm run build`.
- **Pull request** (`.agents/skills/pr/SKILL.md`): title as `type(#N): past-tense description`
  (3–6 words, lowercase, no period) and write 1–3 short paragraphs of plain prose connecting what
  changed, why, and how it closes the issue.
