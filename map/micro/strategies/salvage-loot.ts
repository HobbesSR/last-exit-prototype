import {
  microMetrics, portalStands, createAccessMask, createFillMask, createRegionRouteSearch,
  elementShapes, placeExplicitLoot, draw, type LootSite, type RegionBrief, type RegionElement,
} from '../sdk.ts';

/** Sparse finds in the retained fill. Each child spends only its own ground. */
export function placeSalvageLoot(brief: RegionBrief, elements: readonly RegionElement[]): LootSite[] {
  if (!elements.length) return [];
  const fill = createFillMask(brief), size = brief.cellSize;
  const count = Math.floor(fill.cells.length / 240 + draw(brief.seed, 0, 0, 713));
  if (!count) return [];
  const sites = placeExplicitLoot(brief, elements, [{
    id: 'salvage', table: 'starter', labels: ['common'], spots: ['alcove', 'hallway-end', 'cover'],
    count, minSeparation: 6 * size, minPortalDistance: 2,
    accepts: p => fill.has(Math.floor(p.x / size), Math.floor(p.y / size)),
  }], { liveAccess: true });
  if (!sites.length) return [];
  // The field walks from every portal and samples step midpoints. Require
  // a swept approach as well, especially around oblique scrap corners.
  const from = portalStands(brief).flatMap(s => s.points)[0];
  if (!from) return sites;
  const radius = microMetrics({ cellSize: size, bodyProfile: 'live', bodies: brief.bodies }).clearance.contestant;
  const route = createRegionRouteSearch(createAccessMask(brief), elements.flatMap(e => elementShapes(e)), from, radius);
  return sites.filter(site => route(site));
}
