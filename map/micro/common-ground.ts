import type { LootSite, RegionBrief, RegionElement } from './types.ts';
import type { Vec2 } from '../../shared/types.ts';
import { placeExplicitLoot } from './loot.ts';
import { draw } from './random.ts';
import { createFillMask } from './geometry.ts';

/** How a builder's common ground loot is spread: one expected site per `cellsPerSite` fill cells. */
export interface CommonGroundOptions {
  readonly cellsPerSite: number;
  /** Narrows the fill to the builder's own anchors, such as cover's pockets. */
  readonly accepts?: (point: Vec2) => boolean;
  /** Prove the walk around projecting corners of piles or cover. */
  readonly requireApproach?: boolean;
}

/** Fill cells per expected site for a region that leaves its fill open (`unfilledRegion`). */
export const OPEN_GROUND_CELLS_PER_SITE = 340;

/**
 * Common supplies (`common` schedule and label, 17.8) on a region's fill: a small patch gets a
 * chance, never a guaranteed drop. The builder owns its spread and any anchoring filter.
 */
export function commonGroundLoot(brief: RegionBrief, elements: readonly RegionElement[],
  { cellsPerSite, accepts, requireApproach = false }: CommonGroundOptions): LootSite[] {
  const fill = createFillMask(brief);
  if (!fill.cells.length) return [];
  const count = Math.floor(fill.cells.length / cellsPerSite + draw(brief.seed, 0, 0, 719));
  if (!count) return [];
  const size = brief.cellSize;
  return placeExplicitLoot(brief, elements, [{
    id: 'common', table: 'common', labels: ['common'], spots: ['cover'], count,
    minSeparation: 6 * size, minPortalDistance: 2,
    accepts: p => fill.has(Math.floor(p.x / size), Math.floor(p.y / size)) && (!accepts || accepts(p)),
  }], { requireLooseApproach: requireApproach });
}
