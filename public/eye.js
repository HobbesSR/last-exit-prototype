// The one eased position the camera, own sprite, fog and cover read ([25](../docs/25-pacing-and-rendering.md)).
// Free of Phaser and the engine, so `tools/physics/prediction-feel.mjs` can score what a player sees.

/** Follows the player's motion, which arrives a tick at a time: 31 ms matches the original `delta / 40` at 60 Hz. */
const FOLLOW_MS = 31;
/** Hides a prediction's own mistake. Slower than walking covers the same ground, so a small one never reads as a step back. */
const CONCEAL_MS = 100;
/** Farther than this is somewhere else, not motion to follow or an error to hide. */
const CUT_DISTANCE = 150;
/** A frame this late has nothing continuous to show. */
const CUT_MS = 200;

const cutTo = ({ x, y }) => ({ x, y, lag: { x: 0, y: 0 } });

/**
 * The next eye, eased toward `focus` or cut to it. `lag` is how much of past corrections is still hidden: the eye follows as
 * if the player had always been where they are now, and is drawn that far off, less each frame.
 * `correction` is the predictor's `takeCorrection()`; `clear` says whether the straight way between two points is open.
 */
export function easeEye(eye, focus, { cut, local, correction, delta, rawDelta, clear }) {
  if (!focus) return null;
  if (!eye || cut || local && (correction?.placed || (rawDelta ?? delta) > CUT_MS)) return cutTo(focus);
  const { x: byX = 0, y: byY = 0 } = correction ?? {};
  let lag = { x: eye.lag.x - byX, y: eye.lag.y - byY };
  let from = { x: eye.x - lag.x, y: eye.y - lag.y };
  if (Math.hypot(focus.x - from.x, focus.y - from.y) > CUT_DISTANCE || Math.hypot(lag.x, lag.y) > CUT_DISTANCE) return cutTo(focus);
  // Never drawn through a wall: give up what is hidden first, then the easing.
  if (local && !clear(eye, focus)) {
    if (!clear(from, focus)) return cutTo(focus);
    lag = { x: 0, y: 0 };
  }
  // Exponential, so each settles on its time constant whatever the frame rate; a plain fraction of the
  // frame delta eases faster on a slow client than a fast one.
  const follow = 1 - Math.exp(-delta / FOLLOW_MS), left = Math.exp(-delta / CONCEAL_MS);
  from = { x: from.x + (focus.x - from.x) * follow, y: from.y + (focus.y - from.y) * follow };
  lag = { x: lag.x * left, y: lag.y * left };
  return { x: from.x + lag.x, y: from.y + lag.y, lag };
}
