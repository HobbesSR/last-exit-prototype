import { hypot } from '../../shared/math.ts';
import type { Portal } from './types.ts';

/** Placing portals on a new region's exterior runs (#1732): the New Region dialog's geometry. */

export interface Point { x: number; y: number }

/** Whether two portal runs share a boundary segment. */
export function portalsOverlap(a: Portal, b: Portal): boolean {
  if (a.axis !== b.axis) return false;
  return a.axis === 'h' ? a.y === b.y && a.x < b.x + b.length && b.x < a.x + a.length
    : a.x === b.x && a.y < b.y + b.length && b.y < a.y + a.length;
}

export const portalMidpoint = (portal: Portal): Point => ({
  x: portal.x + (portal.axis === 'h' ? portal.length / 2 : 0),
  y: portal.y + (portal.axis === 'v' ? portal.length / 2 : 0),
});

/** Distance from a point to a run, with a small pull toward its midpoint so overlapping runs rank by centre. */
function score(point: Point, portal: Portal): { distance: number; score: number } {
  const along = portal.axis === 'h' ? point.x - portal.x : point.y - portal.y;
  const clamped = Math.min(portal.length, Math.max(0, along));
  const x = portal.x + (portal.axis === 'h' ? clamped : 0), y = portal.y + (portal.axis === 'v' ? clamped : 0);
  const distance = hypot(point.x - x, point.y - y), centre = portalMidpoint(portal);
  return { distance, score: distance + 0.01 * hypot(point.x - centre.x, point.y - centre.y) };
}

/** Whether a run is clear of every placed portal except the one at `except`. */
export const runIsFree = (run: Portal, placed: readonly Portal[], except?: number): boolean =>
  !placed.some((portal, index) => index !== except && portalsOverlap(portal, run));

/** The free run nearest a point, within `reach` cells. */
export function nearestFreeRun(point: Point, runs: readonly Portal[], placed: readonly Portal[],
  except?: number, reach = Infinity): Portal | undefined {
  let best: Portal | undefined, bestScore = Infinity;
  for (const run of runs) {
    const { distance, score: value } = score(point, run);
    if (distance <= reach && value < bestScore && runIsFree(run, placed, except)) [best, bestScore] = [run, value];
  }
  return best;
}

/**
 * What a press at `point` picks: a placed portal or a free run, whichever lies closer, so the
 * centre of a free run beside a portal stays clickable. A tie goes to the placed portal.
 */
export function pickAt(point: Point, runs: readonly Portal[], placed: readonly Portal[], reach: number):
  { portal: number } | { run: Portal } | undefined {
  let portal = -1, portalScore = Infinity;
  placed.forEach((candidate, index) => {
    const { distance, score: value } = score(point, candidate);
    if (distance <= reach && value < portalScore) [portal, portalScore] = [index, value];
  });
  const run = nearestFreeRun(point, runs, placed, undefined, reach);
  if (portal >= 0 && (!run || portalScore <= score(point, run).score)) return { portal };
  return run ? { run } : undefined;
}

/**
 * Place the author's intended portals on a footprint's runs, in order: each keeps its own run when
 * that is free, else takes the free run nearest its midpoint. Portals with no free run are returned
 * as `unplaced`, unchanged, so a later, larger footprint can place them again.
 */
export function placePortals(runs: readonly Portal[], intended: readonly Portal[]):
  { placed: Portal[]; unplaced: Portal[] } {
  const placed: Portal[] = [], unplaced: Portal[] = [];
  for (const portal of intended) {
    const same = runs.find(run => run.id === portal.id);
    const run = same && runIsFree(same, placed) ? same : nearestFreeRun(portalMidpoint(portal), runs, placed);
    if (run) placed.push({ ...run });
    else unplaced.push(portal);
  }
  return { placed, unplaced };
}
