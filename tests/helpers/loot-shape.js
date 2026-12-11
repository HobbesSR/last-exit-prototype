import { circle, fieldsOf, rect } from '../../shared/shape.ts';
import { containerFootprint } from '../../map/kernel/contract.ts';
import { lineClear } from '../../shared/sight.ts';
import { createGenerationContext } from '../../shared/map/context.ts';
import { placeElement } from '../../shared/map/element.ts';
import { roofAtPoint } from './fog.mjs';
import { createRegionRouteSearch, findRegionRoute, travelClear } from '../../map/micro/geometry.ts';

/** The ground a loot site reserves: its container kind's footprint when it places one, else a naked point's disc of `radius`. */
export const lootShape = (site, radius) => {
  const body = site.kind && containerFootprint(site.kind, site.turn);
  return body ? rect(site.x - body.hx, site.y - body.hy, 2 * body.hx, 2 * body.hy) : circle(site.x, site.y, radius);
};

/** Stamp the region's elements through the normal map path for roof classification. */
export function lootRoofMap(elements) {
  const context = createGenerationContext(1);
  for (const element of elements)
    placeElement(context, element.template, element.x, element.y, { nodeId: 'test-region', locked: false });
  return context.map;
}

/** Route to a loot point, or beside a container within interaction range and unobstructed sight.
 * Containers and interaction range use fixed world units, so callers use live clearance for cases.
 * Naked probes retain the fixture's historical cell-scaled clearance. */
export function lootReachable(mask, shapes, loot, from, site, radius, roofMap) {
  if (!site.kind) return !!findRegionRoute(mask, shapes, from, site, radius);
  const blockers = [...shapes, ...loot.filter(item => item.kind).map(item => lootShape(item, 0))];
  const route = createRegionRouteSearch(mask, blockers, from, radius);

  const sight = { obstacles: shapes.map(shape => ({ ...fieldsOf(shape), kind: 'wall' })), gates: [] };
  const siteRoof = roofMap && roofAtPoint(roofMap, site);
  // Match the bot's 0.9, 0.7 and 0.5 scales of CONTAINER_REACH (60) and 16 headings
  // in tick/bots/containers.rs and tick/interaction.rs. Keep these in sync with Rust.
  const reach = 60;
  for (const scale of [0.9, 0.7, 0.5]) for (let step = 0; step < 16; step++) {
    const distance = reach * scale;
    const angle = step * (2 * Math.PI / 16);
    const point = { x: site.x + distance * Math.cos(angle), y: site.y + distance * Math.sin(angle) };
    if ((!siteRoof || roofAtPoint(roofMap, point)?.id === siteRoof.id) &&
        travelClear(mask, blockers, point, point, radius) && lineClear(sight, point, site) && route(point)) return true;
  }
  return false;
}
