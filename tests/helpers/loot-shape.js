import { circle, fieldsOf, rect } from '../../shared/shape.ts';
import { CONTAINER_BODIES } from '../../shared/simulation/containers.ts';
import { lineClear } from '../../shared/sight.ts';
import { createRegionRouteSearch, findRegionRoute, travelClear } from '../../map/micro/geometry.ts';

/** The ground a loot site occupies: its container's body when it places one, else a naked point's disc of `radius`. */
export const lootShape = (site, radius) => {
  const body = site.kind && CONTAINER_BODIES[site.kind];
  return body ? rect(site.x - body.hx, site.y - body.hy, 2 * body.hx, 2 * body.hy) : circle(site.x, site.y, radius);
};

/** Route to a loot point, or beside a container within interaction range and unobstructed sight.
 * Containers and interaction range use fixed world units, so callers use live clearance for cases.
 * Naked probes retain the fixture's historical cell-scaled clearance. */
export function lootReachable(mask, shapes, loot, from, site, radius) {
  if (!site.kind) return !!findRegionRoute(mask, shapes, from, site, radius);
  const blockers = [...shapes, ...loot.filter(item => item.kind).map(item => lootShape(item, 0))];
  const route = createRegionRouteSearch(mask, blockers, from, radius);

  const sight = { obstacles: shapes.map(shape => ({ ...fieldsOf(shape), kind: 'wall' })), gates: [] };
  // Match the bot's rings and headings around the case (tick/bots/containers.rs).
  for (const distance of [54, 42, 30]) for (let step = 0; step < 16; step++) {
    const angle = step * (2 * Math.PI / 16);
    const point = { x: site.x + distance * Math.cos(angle), y: site.y + distance * Math.sin(angle) };
    if (travelClear(mask, blockers, point, point, radius) && lineClear(sight, point, site) && route(point)) return true;
  }
  return false;
}
