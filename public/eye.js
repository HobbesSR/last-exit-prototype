// The one eased position the camera, own sprite, fog and cover read ([25](../docs/25-pacing-and-rendering.md)).
// Free of Phaser and the engine, so `tools/physics/prediction-feel.mjs` can score what a player sees.
import { PREDICTION_LIMITS } from './physics-prediction-limits.js';

// Eye settling time constant, chosen to match the previous `delta / 40` at 60 Hz.
const EYE_TAU_MS = 31;
/** Farther than this is somewhere else, not motion to follow. */
const CUT_DISTANCE = 150;

/** The next eye: eased toward `focus`, or cut to it. `clear` says whether a straight path between two points is open. */
export function easeEye(eye, focus, { cut, local, delta, rawDelta, clear }) {
  if (!focus) return null;
  if (!eye || cut || Math.hypot(focus.x - eye.x, focus.y - eye.y) > CUT_DISTANCE ||
    local && ((rawDelta ?? delta) > PREDICTION_LIMITS.eyeSnapMs || !clear(eye, focus))) return { x: focus.x, y: focus.y };
  // Exponential, so the eye settles on the same time constant whatever the frame rate; a plain
  // fraction of the frame delta eases faster on a slow client than a fast one.
  const ease = 1 - Math.exp(-delta / EYE_TAU_MS);
  return { x: eye.x + (focus.x - eye.x) * ease, y: eye.y + (focus.y - eye.y) * ease };
}
