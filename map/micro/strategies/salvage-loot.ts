import { createFillMask } from '../geometry.ts';
import { placeExplicitLoot } from '../loot.ts';
import { draw } from '../random.ts';
import type { LootSite, RegionBrief, RegionElement } from '../types.ts';

/** Sparse finds in the retained fill. Each child spends only its own ground. */
export function placeSalvageLoot(brief: RegionBrief, elements: readonly RegionElement[]): LootSite[] {
  if (!elements.length) return [];
  const fill = createFillMask(brief), size = brief.cellSize;
  const count = Math.floor(fill.cells.length / 240 + draw(brief.seed, 0, 0, 713));
  if (!count) return [];
  return placeExplicitLoot(brief, elements, [{
    id: 'salvage', table: 'starter', labels: ['common'], spots: ['alcove', 'hallway-end', 'cover'],
    count, minSeparation: 6 * size, minPortalDistance: 2,
    accepts: p => fill.has(Math.floor(p.x / size), Math.floor(p.y / size)),
  }], { liveAccess: true });
}
