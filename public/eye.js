// The one eased position the camera, own sprite, fog and cover read ([25](../docs/25-pacing-and-rendering.md)).
// Free of Phaser and the engine, so `tools/physics/prediction-feel.mjs` can score what a player sees.
import { PREDICTION_LIMITS } from './physics-prediction-limits.js';

/** Follows the player's motion, which arrives a tick at a time: 31 ms matches the original `delta / 40` at 60 Hz. */
const FOLLOW_MS = 31;
/** Hides a prediction's own mistake. Slower than walking covers the same ground, so a small one never reads as a step back. */
const CONCEAL_MS = 100;
/** Farther than this is somewhere else, not motion to follow or an error to hide. */
const CUT_DISTANCE = 150;
/** Taken off the player's radius when asking what is `clear`: a body pressed on a wall sinks slightly into it, and its way there is still open. */
export const EYE_SLACK = 1;

const cutTo = ({ x, y }) => ({ x, y, lag: { x: 0, y: 0 } });

/** The camera and minimap follow the same underground route, independent of wall collision. */
export function journeyPosition({ x, y, toX, toY, started, until }, tick) {
  const progress = Math.min(1, Math.max(0, tick - started) / Math.max(1, until - started));
  return { x: x + (toX - x) * progress, y: y + (toY - y) * progress };
}

/**
 * The next eye, eased toward `focus` or cut to it. `lag` is how much of past corrections is still hidden: the eye follows as
 * if the player had always been where they are now, and is drawn that far off, less each frame.
 * `correction` is the predictor's `takeCorrection()`; `clear` says whether the straight way between two points is open.
 */
export function easeEye(eye, focus, { cut, local, correction, delta, rawDelta, clear }) {
  if (!focus) return null;
  if (!eye || cut || local && (correction?.placed || (rawDelta ?? delta) > PREDICTION_LIMITS.eyeSnapMs)) return cutTo(focus);
  const { x: byX = 0, y: byY = 0 } = correction ?? {};
  const lag = { x: eye.lag.x - byX, y: eye.lag.y - byY };
  const from = { x: eye.x - lag.x, y: eye.y - lag.y };
  if (Math.hypot(focus.x - from.x, focus.y - from.y) > CUT_DISTANCE || Math.hypot(lag.x, lag.y) > CUT_DISTANCE) return cutTo(focus);
  // Exponential, so each settles on its time constant whatever the frame rate; a plain fraction of the
  // frame delta eases faster on a slow client than a fast one.
  const follow = 1 - Math.exp(-delta / FOLLOW_MS), left = Math.exp(-delta / CONCEAL_MS);
  const eased = { x: from.x + (focus.x - from.x) * follow, y: from.y + (focus.y - from.y) * follow };
  const next = { x: eased.x + lag.x * left, y: eased.y + lag.y * left, lag: { x: lag.x * left, y: lag.y * left } };
  if (!local) return next;
  // Never drawn through a wall. What is hidden can bend the drawn way off the line to the player, so both parts of it are
  // checked: the step, and from there to the player. If either is blocked, give up what is hidden, then the easing.
  if (clear(eye, next) && clear(next, focus)) return next;
  return clear(from, focus) ? { ...eased, lag: { x: 0, y: 0 } } : cutTo(focus);
}
