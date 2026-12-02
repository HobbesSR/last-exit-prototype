import { circle, rect } from '../../shared/shape.ts';
import { CONTAINER_BODIES } from '../../shared/simulation/containers.ts';

/** The ground a loot site occupies: its container's body when it places one, else a naked point's disc of `radius`. */
export const lootShape = (site, radius) => {
  const body = site.kind && CONTAINER_BODIES[site.kind];
  return body ? rect(site.x - body.hx, site.y - body.hy, 2 * body.hx, 2 * body.hy) : circle(site.x, site.y, radius);
};

/** The sites a contestant can stand on: naked spawn points. A container is a body, reached from beside it. */
export const nakedSites = loot => loot.filter(site => !site.kind);
