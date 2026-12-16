import type { LootSite, RegionBrief, RegionElement } from './types.ts';
import { placeExplicitLoot } from './loot.ts';
import { draw } from './random.ts';
import { createFillMask, elementShapes, shapesOverlap } from './geometry.ts';
import { circle } from '../../shared/shape.ts';

/** The first common pool is loose ammunition. A small patch gets a chance, never a guaranteed drop. */
export function commonGroundLoot(brief: RegionBrief, elements: readonly RegionElement[], pockets: readonly RegionElement[]): LootSite[] {
  const fill = createFillMask(brief);
  const cover = brief.type === 'cover';
  const shapes = pockets.flatMap(element => elementShapes(element));
  if (!fill.cells.length || (cover && !shapes.length)) return [];
  const expected = fill.cells.length / (cover ? 170 : 340);
  const count = Math.floor(expected + draw(brief.seed, 0, 0, 719));
  if (!count) return [];
  const size = brief.cellSize;
  return placeExplicitLoot(brief, elements, [{
    id: 'common', table: 'starter', labels: ['ammo'], spots: ['cover'], count,
    minSeparation: 6 * size, minPortalDistance: 2,
    accepts: p => fill.has(Math.floor(p.x / size), Math.floor(p.y / size))
      && (!cover || shapes.some(shape => shapesOverlap(circle(p.x, p.y, 2 * size), shape))),
  }]);
}
