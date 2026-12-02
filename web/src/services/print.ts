import { computed, ref, watch } from "vue";

/**
 * The printer profile (set from the chip in the top bar and saved in localStorage; the line width
 * follows from the nozzle), and how the model sits on the plate (set in the Supports stage).
 */

/**
 * Where the printer profile is kept in localStorage.
 */
const STORAGE = "moss-fdm:printer";

/**
 * The nozzle sizes on offer, in mm.
 */
const SIZES = [0.2, 0.4, 0.6, 0.8];
export const NOZZLES = SIZES.map((size) => ({ label: `${size} mm`, value: size }));

/**
 * Loads any saved printer settings, falling back to defaults for missing or out-of-range values.
 */
function load() {
  const fallback = { nozzle: 0.2, height: 0.08, limit: 45 };
  try {
    const raw = localStorage.getItem(STORAGE);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<typeof fallback>;
    return {
      nozzle:
        typeof saved.nozzle === "number" && SIZES.includes(saved.nozzle)
          ? saved.nozzle
          : fallback.nozzle,
      height:
        typeof saved.height === "number" && saved.height >= 0.04 && saved.height <= 0.4
          ? saved.height
          : fallback.height,
      limit:
        typeof saved.limit === "number" && saved.limit >= 20 && saved.limit <= 70
          ? saved.limit
          : fallback.limit,
    };
  } catch {
    return fallback;
  }
}

const initial = load();

/**
 * The nozzle's diameter, in mm.
 */
export const nozzle = ref(initial.nozzle);

/**
 * The layer height, in mm.
 */
export const height = ref(initial.height);

/**
 * The overhang limit: the shallowest slope from the plate (degrees) printable without support.
 */
export const limit = ref(initial.limit);

// persist valid printer settings across reloads
watch([nozzle, height, limit], ([n, h, l]) => {
  if (!Number.isFinite(n) || !Number.isFinite(h) || !Number.isFinite(l)) return;
  try {
    localStorage.setItem(STORAGE, JSON.stringify({ nozzle: n, height: h, limit: l }));
  } catch {
    // ignore storage quota or private-mode errors
  }
});

/**
 * Whether the model prints standing on its flat base, on the plate as it stands (no lift, no
 * search for an orientation): set as it's set up, if it has one (see the engine's `Orient.flat`).
 */
export const flat = ref(false);

/**
 * How high (mm) the model is raised off the plate when it's not on its flat base, so supports hold
 * all of it and none of it prints on the plate; and how high it is, either way.
 */
export const elevation = ref(3);
export const lift = computed(() => (flat.value ? 0 : elevation.value));

/**
 * How much wider (mm) than each support's foot on the plate its brim is; 0 for none.
 */
export const brim = ref(3);

/**
 * The line width, in mm: a little over the nozzle, as slicers set it (0.42 for 0.4).
 */
export const width = computed(() => Math.round((nozzle.value + 0.02) * 100) / 100);
