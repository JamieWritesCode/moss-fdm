/**
 * ncu config, in JS for per-package rules. Packages in PIN_TO_MAJOR get minor and patch updates
 * only: crossing a major is done by hand, with a review of what it breaks.
 */

/**
 * Packages whose major is upgraded by hand: peer deps to align, a runtime to match, a breaking API.
 */
const PIN_TO_MAJOR = new Set([
  "typescript", // 7 is the native port, which vue-tsc cannot run on yet
]);

module.exports = {
  // only releases at least 14 days old, so a compromised one pulled within days never lands
  cooldown: "14d",
  workspaces: true,
  format: ["cooldown"],
  target: (name) => (PIN_TO_MAJOR.has(name) ? "minor" : "latest"),
};
