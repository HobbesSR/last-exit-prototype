import { microMetrics } from './metrics.ts';
import { freePaths, triangulateFreeSpace, type FreeSpace } from '../../shared/free-space.ts';
import { bounds, rect, transform } from '../../shared/shape.ts';
import { CLIP_SCALE } from '../../shared/shape-construction.ts';
import { checkedPortals } from './limits.ts';
import { createAccessMask, createRegionMask, createRegionRouteSearch, travelClear, validShape } from './geometry.ts';
import type { Shape } from '../../shared/shape.ts';
import type { Vec2 } from '../../shared/types.ts';
import type { Cell, Portal, RegionBrief, RegionRoute } from './types.ts';
import type { Run } from '../kernel/run.ts';

/** A brief's region: its cells at `cellSize` world units, with the kernel's body scale. */
export interface PortalRegion { cells: Cell[]; cellSize: number; portals: Portal[]; fillCells?: Cell[]; clearCells?: Cell[]; internalGuaranteed?: Run[] }
export interface PortalReachInput extends PortalRegion { blockers: Shape[] }
export interface PortalReachOptions { search?: 'grid' | 'thorough' }
export interface PortalJoin {
  from: Vec2;
  to: Vec2;
  /** A miss is no witness found, never proof of impossibility. */
  search: 'direct' | 'grid' | 'mesh' | 'none';
  points: Vec2[] | null;
}
/**
 * One portal's failure, for tools that point at it: the portal and the hunter stands that failed.
 * `obstructed` lists the blocked stands; `divided` the stands from the break onward; `unreachable`
 * all of the portal's stands. There is no `short` reason: the shortest portal admits a hunter's
 * clearance (`MIN_PORTAL_LENGTH`'s guard in `map/kernel/scale.ts`, #2004).
 */
export interface PortalReachFailure {
  portal: string;
  reason: 'obstructed' | 'divided' | 'unreachable';
  points: Vec2[];
}
export interface PortalReachResult {
  valid: boolean;
  errors: string[];
  /** The portal-specific entries of `errors`, in the same order. Input errors have none. */
  failures: PortalReachFailure[];
  routes: Array<RegionRoute & { from: string; to: string }>;
  /** Includes adjacent stands along long portals as well as inter-portal joins. */
  joins: PortalJoin[];
  meshBuilds: number;
}
/** Where a hunter stands at each part of one portal, in order along it. Empty when no hunter fits. */
export interface PortalStands { portal: Portal; inward: Vec2; points: Vec2[] }

/** A brief's bodies are the kernel's body scale, which is the SDK's `cell` profile. */
export const hunterClearance = (cellSize: number): number => microMetrics({ cellSize, bodyProfile: 'cell' }).clearance.hunter;

/**
 * Resolve each portal's inward side and the hunter stands that cover it. A stand is centred
 * on the portal's line, its body straddling the seam into the clear margin on both sides
 * (20.6), and stands sit at most half a cell apart from one end of the portal to the other,
 * so together their bodies cover every part of it. Throws when a portal isn't a straight
 * run on the region's perimeter, with the region on one side. Sides are read from original
 * ownership, never from a fill or access mask.
 */
export function portalStands(region: PortalRegion): PortalStands[] {
  const mask = createRegionMask(region);
  const size = region.cellSize, radius = hunterClearance(size);
  return checkedPortals(region.portals).map(portal => {
    const { axis, x, y, length } = portal;
    // The cells on each side of segment i: `before` is above or left of the line, `after` below or right.
    const sides = Array.from({ length }, (_, i) => axis === 'h'
      ? [mask.has(x + i, y - 1), mask.has(x + i, y)] : [mask.has(x - 1, y + i), mask.has(x, y + i)]);
    const after = sides.every(([b, a]) => !b && a), before = sides.every(([b, a]) => b && !a);
    if (!after && !before) throw new Error(`Portal ${portal.id} must lie on the region's perimeter, with the region on one side.`);
    const sign = after ? 1 : -1, inward = axis === 'h' ? { x: 0, y: sign } : { x: sign, y: 0 };
    const span = length * size, free = span - 2 * radius;
    if (free < 0) return { portal, inward, points: [] };
    const count = Math.ceil(free / (size / 2)) + 1, line = (axis === 'h' ? y : x) * size, start = (axis === 'h' ? x : y) * size;
    const points = Array.from({ length: count }, (_, i) => {
      const along = start + radius + (count > 1 ? free * i / (count - 1) : free / 2);
      return axis === 'h' ? { x: along, y: line } : { x: line, y: along };
    });
    return { portal, inward, points };
  });
}

/** Whole-cell 2x2 entrance blocks straddling a portal seam, in along-run order (20.6).
 * Callers use portalStands first to validate the portal's perimeter placement. */
export function portalEntranceBlocks({ axis, x, y, length }: Portal): Cell[] {
  return Array.from({ length: Math.max(0, length - 1) }, (_, i) =>
    axis === 'h' ? { x: x + i, y: y - 1 } : { x: x - 1, y: y + i });
}

/**
 * A strip over every portal's stands and its threshold crossing: the fixed access anchors
 * (20.10) that stay clear while cords move. One portal carries no route obligation, so it
 * protects nothing unless the caller also reserves dead-end entrances for safety. `type`
 * names the calling region type; no portal can be too short to hold a
 * hunter's stand (#2004), so nothing here throws on it.
 */
export function portalApproaches(brief: PortalRegion | RegionBrief, _type: string, { includeSingle = false } = {}): Shape[] {
  const radius = hunterClearance(brief.cellSize), stands = portalStands(brief);
  const kept: Shape[] = [];
  if (!includeSingle && stands.length < 2) return kept;
  for (const { portal } of stands) {
    // One strip covers every stand and its threshold crossing, without a
    // protection shape per half-cell sample on a long portal.
    const line = (portal.axis === 'h' ? portal.y : portal.x) * brief.cellSize;
    const start = (portal.axis === 'h' ? portal.x : portal.y) * brief.cellSize;
    kept.push(portal.axis === 'h'
      ? rect(start, line - radius, portal.length * brief.cellSize, 2 * radius)
      : rect(line - radius, start, 2 * radius, portal.length * brief.cellSize));
  }
  return kept;
}

/**
 * Elective (51 principle 9): check a region's promise from its final collision geometry.
 * Every part of every portal must be reachable by a hunter from every other portal, from
 * within original ownership and its explicit known-clear context. Fewer than two portals
 * carry no reachability requirement: no stand clearance or joins are checked (20.1).
 * Input checks still apply, including collision shapes, bounded runs and portal placement.
 * Their automatic margin is `validateFillConstraints`'s.
 * Default search is sampled. Optional thorough search retries misses on a shared
 * free-space mesh, with every endpoint lead and segment swept against final geometry.
 * A miss in either mode doesn't prove impossibility (20.2). It reports; it never repairs.
 */
export function validatePortalReach(input: PortalReachInput, options: PortalReachOptions = {}): PortalReachResult {
  const errors: string[] = [], failures: PortalReachFailure[] = [], routes: PortalReachResult['routes'] = [], joins: PortalJoin[] = [];
  const fail = (portal: string, reason: PortalReachFailure['reason'], points: Vec2[], message: string) => {
    errors.push(message); failures.push({ portal, reason, points });
  };
  let mesh: FreeSpace | undefined, meshBuilds = 0;
  try {
    if (options.search !== undefined && options.search !== 'grid' && options.search !== 'thorough') throw new Error('Unknown portal search mode.');
    if (!Array.isArray(input.blockers) || input.blockers.some(shape => !validShape(shape))) throw new Error('Blockers must be valid convex collision shapes.');
    const mask = createAccessMask(input), stands = portalStands(input), radius = hunterClearance(input.cellSize);
    if (stands.length < 2) return { valid: true, errors, failures, routes, joins, meshBuilds };
    const route = (from: Vec2, to: Vec2, grid = createRegionRouteSearch(mask, input.blockers, from, radius)): Vec2[] | null => {
      let points = grid(to);
      // The planner already sweeps direct visibility first. A two-point result
      // is that straight witness; avoid repeating its sweep for provenance.
      let search: PortalJoin['search'] = points ? (points.length === 2 ? 'direct' : 'grid') : 'none';
      if (!points && options.search === 'thorough') {
        if (!mesh) {
          // Overlap cell edges by construction-grid slivers, as shared openGround does.
          // Erosion keeps its shared defaults; final sweeps enforce the exact access mask.
          const pad = 2 / CLIP_SCALE, size = mask.cellSize;
          // Normalize before clipping: translating a bounded region must not
          // consume Clipper's integer coordinate range (20.2, #330).
          const domain = mask.cells.map(c => rect(c.x * size - mask.bounds.x - pad, c.y * size - mask.bounds.y - pad, size + 2 * pad, size + 2 * pad));
          const box = mask.bounds;
          const nearby = input.blockers.filter(s => {
            const b = bounds(s);
            return b.x <= box.x + box.w + pad && b.x + b.w >= box.x - pad && b.y <= box.y + box.h + pad && b.y + b.h >= box.y - pad;
          });
          mesh = triangulateFreeSpace(domain, domain, nearby.map(s => transform(s, -box.x, -box.y)), radius);
          meshBuilds++;
        }
        // One cell is a bounded attachment search, including corner displacement from
        // conservative erosion. It grants no clearance: every lead is swept below.
        const local = (p: Vec2): Vec2 => ({ x: p.x - mask.bounds.x, y: p.y - mask.bounds.y });
        const candidate = freePaths(mesh, local(from), [local(to)], input.cellSize)[0];
        const world = candidate?.points.map((p, i, all) => i === 0 ? from : i === all.length - 1 ? to : { x: p.x + mask.bounds.x, y: p.y + mask.bounds.y });
        if (world && world.every((p, i, all) => travelClear(mask, input.blockers, i ? all[i - 1]! : p, p, radius))) {
          points = world; search = 'mesh';
        }
      }
      joins.push({ from, to, search, points });
      return points;
    };
    const reached: Array<{ id: string; at: Vec2; points: Vec2[] }> = [];
    for (const { portal, points } of stands) {
      // A stand straddles the seam, so a clear body there is the crossing: a wall on the
      // boundary overlaps it, and the access mask holds no space outside the margins.
      const blocked = points.filter(p => !travelClear(mask, input.blockers, p, p, radius));
      if (blocked.length) { fail(portal.id, 'obstructed', blocked, `Portal ${portal.id} is obstructed at ${blocked.length} of ${points.length} hunter stands.`); continue; }
      // Along one portal a straight sweep usually suffices; a route covers a portal bent by an obstacle.
      let split = -1;
      for (let i = 1; i < points.length && split < 0; i++) if (!route(points[i - 1]!, points[i]!)) split = i;
      if (split >= 0) { fail(portal.id, 'divided', points.slice(split), `Portal ${portal.id} is divided: part of it is unreachable from the rest.`); continue; }
      reached.push({ id: portal.id, at: points[0]!, points });
    }
    const [first, ...rest] = reached;
    if (first && rest.length) {
      // Only inter-portal joins share an origin. Each adjacent stand above starts its own search.
      const grid = createRegionRouteSearch(mask, input.blockers, first.at, radius);
      for (const other of rest) {
        const points = route(first.at, other.at, grid);
        if (points) routes.push({ role: 'hunter', radius, points, from: first.id, to: other.id });
        else fail(other.id, 'unreachable', other.points, `Portal ${other.id} is unreachable from portal ${first.id}.`);
      }
    }
  } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
  return { valid: errors.length === 0, errors, failures, routes, joins, meshBuilds };
}
