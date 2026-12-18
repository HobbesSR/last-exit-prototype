/**
 * Siting the starter tools (#1659, 20.3): the playtest tools a contestant can walk to from the
 * map's first spawn. The chain asks the region holding that spawn for them by the brief's
 * `starterTools` parameter; any type that holds a spawn sites them here, before its loot (20.9).
 * A site says only where a tool lies. Which tool lies there is the game's, at match time.
 */
import { hypot } from '../../shared/math.ts';
import { circle, type Shape } from '../../shared/shape.ts';
import type { Vec2 } from '../../shared/types.ts';
import { STARTER_TOOLS_PARAMETER, type CoreElementSite } from '../kernel/contract.ts';
import { capsule, createRegionMask, elementShapes, shapesOverlap, travelClear } from './geometry.ts';
import { microMetrics } from './metrics.ts';
import type { RegionBrief, RegionElement } from './types.ts';

/** The arc's radii in world units, nearest first: the live assembler's search before #1659. */
const RADII = [72, 108, 144, 180, 216, 252] as const;
/** Eight directions, east first and clockwise in screen space, as the live assembler walked them. */
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0], [Math.SQRT1_2, Math.SQRT1_2], [0, 1], [-Math.SQRT1_2, Math.SQRT1_2],
  [-1, 0], [-Math.SQRT1_2, -Math.SQRT1_2], [0, -1], [Math.SQRT1_2, -Math.SQRT1_2],
];
/** Past the arc, the search widens in 22.5° steps (exact unit vectors, no trig) and 36-unit rings. */
const S = Math.SQRT1_2, C = 0.9238795325112867, N = 0.3826834323650898;
const WIDE_DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0], [C, N], [S, S], [N, C], [0, 1], [-N, C], [-S, S], [-C, N],
  [-1, 0], [-C, -N], [-S, -S], [-N, -C], [0, -1], [N, -C], [S, -S], [C, -N],
];
const RING_STEP = 36;
/** A ground pickup's clearance, as the game places one (`createGenerationContext`'s `place`). */
const PICKUP_CLEARANCE = 24;
/** Distance kept from every other guarantee site and from each other, as the game spaces pickups. */
const SPACING = 55;

/** How many starter tools the brief asks for: its `starterTools` parameter, range-checked; 0 when absent. */
export function starterToolCount(brief: RegionBrief): number {
  const value = brief.parameters?.[STARTER_TOOLS_PARAMETER];
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`Region ${brief.id}: ${STARTER_TOOLS_PARAMETER} must be a whole number of tools.`);
  return value;
}

export interface StarterToolOptions {
  /** Geometry placed so far; doors count as blocking. */
  elements?: readonly RegionElement[];
  /** Guarantee sites placed so far, the spawns included: tools keep their distance from each. */
  coreElements?: readonly CoreElementSite[];
}

/**
 * `count` starter tool sites in an arc around `spawn`, nearest radius first, each on clear ground
 * inside the region's own cells and reached from the spawn by an unobstructed straight walk.
 * Throws when it can't site them all: a tool that can't be placed fails the builder contract.
 */
export function siteStarterTools(brief: RegionBrief, spawn: Vec2 | undefined, count: number, options: StarterToolOptions = {}): CoreElementSite[] {
  if (count <= 0) return [];
  if (!spawn) throw new Error(`Region ${brief.id} was asked for ${count} starter tools but sites no spawn to put them near.`);
  const mask = createRegionMask(brief);
  const blockers = (options.elements ?? []).flatMap(element => elementShapes(element, true));
  const reserved: Vec2[] = [...(options.coreElements ?? [])];
  const sites: CoreElementSite[] = [];
  // The walk from the spawn is swept at the match's contestant combat radius (#1982).
  const walker = microMetrics({ cellSize: brief.cellSize, bodies: brief.bodies }).body.contestant;
  // The live assembler's arc first, so a spawn with room around it keeps the tools where they were;
  // then wider rings in finer steps, for a spawn the arc mostly leaves outside the region, as at a corner.
  const reach = hypot(mask.bounds.w, mask.bounds.h);
  const wide: number[] = [];
  for (let radius = RADII[0]; radius <= reach; radius += RING_STEP) wide.push(radius);
  const candidates = function* () {
    for (const radius of RADII) for (const direction of DIRECTIONS) yield [radius, direction] as const;
    for (const radius of wide) for (const direction of WIDE_DIRECTIONS) yield [radius, direction] as const;
  };
  for (const [radius, [dx, dy]] of candidates()) {
    // Whole world units, so engines that differ in the last bit of a product agree (round-trig-in-builders).
    const point = { x: Math.round(spawn.x + dx * radius), y: Math.round(spawn.y + dy * radius) };
    if (reserved.some(site => hypot(site.x - point.x, site.y - point.y) < SPACING)) continue;
    const body = circle(point.x, point.y, PICKUP_CLEARANCE);
    if (!mask.contains(body) || blockers.some(blocker => shapesOverlap(body, blocker))) continue;
    if (!travelClear(mask, blockers, spawn, point, walker)) continue;
    sites.push({ kind: 'starter-tool', ...point });
    reserved.push(point);
    if (sites.length === count) return sites;
  }
  throw new Error(`Region ${brief.id} can site only ${sites.length} of ${count} starter tools within an unobstructed walk of its spawn.`);
}

/**
 * The ground sited starter tools need kept: each pickup's clearance and the straight walk to it from the spawn. A
 * builder that sites the tools before its geometry keeps these clear, so later pieces can't strand a tool (#2004).
 */
export function starterToolRoom(brief: RegionBrief, spawn: Vec2 | undefined, tools: readonly Vec2[]): Shape[] {
  if (!spawn) return [];
  const walker = microMetrics({ cellSize: brief.cellSize, bodies: brief.bodies }).body.contestant;
  return tools.flatMap(tool => [circle(tool.x, tool.y, PICKUP_CLEARANCE), ...capsule(spawn, tool, walker)]);
}
