<script setup lang="ts">
  /**
   * The 3D view (see `services/stage.ts`), kept in step with the model: the pose and scale being
   * set while the pose stage is open (or it's not set up yet), standing as displayed while a stage
   * before orienting is open, and otherwise as it prints, with the map and the overlays. Turns of
   * the rings go back to whichever is shown.
   */
  import { onMounted, onUnmounted, useTemplateRef, watch } from "vue";

  import * as Edit from "../services/edit.ts";
  import * as Fill from "../services/fill.ts";
  import * as Heatmap from "../services/heatmap.ts";
  import * as Model from "../services/model.ts";
  import * as Orientation from "../services/orientation.ts";
  import * as Pipeline from "../services/pipeline.ts";
  import * as Sculpt from "../services/sculpt.ts";
  import * as Setup from "../services/setup.ts";
  import * as Slice from "../services/slice.ts";
  import * as Stage from "../services/stage.ts";
  import * as Supports from "../services/supports.ts";
  import * as Visibility from "../services/visibility.ts";

  const canvas = useTemplateRef("canvas");

  let stop: (() => void) | undefined;

  onMounted(() => {
    // the pose while it's being set (or until it's set up), otherwise the print orientation
    stop = Stage.mount(canvas.value!, (rotation) =>
      Pipeline.open.value === "pose" || !Setup.model.value
        ? Setup.turn(rotation)
        : Orientation.turn(rotation),
    );
  });
  onUnmounted(() => stop?.());

  // while setting them (or until it's set up): the pose and scale being set, with the ruler out
  watch(
    [Model.current, Setup.pose, Setup.model, Setup.lift, Setup.factor, Pipeline.open],
    ([model, pose, ready, lift, factor, open]) => {
      if (!model || (ready && open !== "pose")) return;
      Stage.setup(true);
      Stage.place(model.geometry, pose, lift, factor);
    },
    { immediate: true },
  );
  watch([Edit.open, Setup.height], ([open, height]) =>
    Stage.measure(open?.name === "pose" ? height : undefined),
  );
  // the rotate rings, unless hidden: setting the pose, or orienting
  watch(
    [Pipeline.open, Stage.rings],
    ([open, on]) => Stage.rotate(on && (open === "pose" || open === "orient")),
    { immediate: true },
  );

  // once it is: standing as displayed, or as it prints
  watch(
    [Orientation.rotation, Orientation.lift, Pipeline.printing, Setup.lift, Pipeline.open],
    ([rotation, raised, printing, lift, open]) => {
      const model = Model.current.value;
      if (!model || raised === undefined || !Setup.model.value || open === "pose") return;
      Stage.setup(false);
      if (printing) Stage.place(model.geometry, rotation, raised);
      else Stage.place(model.geometry, [0, 0, 0, 1], lift);
    },
  );
  watch(Heatmap.colors, (colors) => {
    const model = Model.current.value;
    if (model) Stage.paint(model.geometry, colors);
  });
  // the supports and support tips (islands last), as it prints, once it's landed there
  watch(
    [Supports.built, Heatmap.supports, Pipeline.printing, Stage.gliding],
    ([built, on, printing, gliding]) =>
      Stage.supports(on && printing && !gliding ? built?.positions : undefined),
  );
  watch(
    [Slice.result, Heatmap.tips, Pipeline.printing, Stage.gliding],
    ([slice, on, printing, gliding]) => {
      const model = Model.current.value;
      const islands = (slice?.islands.length ?? 0) / 3;
      const shown = on && printing && !gliding ? slice?.tips : undefined;
      if (model) Stage.tips(model.geometry, shown, slice?.views, islands);
    },
  );
  // a project closed shows nothing
  watch(Model.current, (model) => model || Stage.clear());
  // a drag on the model sculpts it while sculpting
  watch(Sculpt.sculpting, (on) => Stage.use(on ? Sculpt.tool : undefined));
  // where a bend would reach, shaded, following the surface as it bends
  watch(Sculpt.tinted, (shown) => Stage.tint(shown));
  watch(Sculpt.moves, () => Stage.track());
  // the fill and the hidden volume, hidden while posing or sculpting (they'd be out of step with
  // the model), the hidden volume only standing as displayed (where the View menu offers it)
  const moving = () => Pipeline.open.value === "pose" || Pipeline.open.value === "sculpt";
  watch([Fill.result, Heatmap.fill, Pipeline.open], ([fill, shown]) =>
    Stage.fill(shown && !moving() ? fill?.positions : undefined),
  );
  watch(
    [Visibility.outline, Heatmap.volume, Pipeline.open, Pipeline.printing],
    ([outline, shown, , printing]) =>
      Stage.volume(
        shown && !moving() && !printing ? outline : undefined,
        Visibility.volume.value?.step,
      ),
  );
</script>

<template>
  <canvas ref="canvas" class="block size-full" />
</template>
