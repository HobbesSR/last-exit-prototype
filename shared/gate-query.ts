import { lineClear } from './sight.ts';
import { gatesNear } from './gate-index.ts';
import { distance } from './vector.ts';
import type { CollisionMap, Gate, Vec2 } from './types.ts';

/**
 * Which gate a point can reach (22.7): strictly within `reach` (the content's gate reach as `contentReach` limits it for the
 * reaching body, 14), with a clear line that ignores
 * only that gate, and accepted by the caller's side-effect-free predicate. `nearest` picks the
 * closest, keeping map order among equal distances; `map` picks the first in map order. Pure: the
 * map and its gate array are left as they were, and the caller does anything to the gate it gets.
 * Only the gates bucketed near the point are tested, in map order, so neither order changes.
 */
export function nearbyGate(map: CollisionMap, point: Vec2, { accepts, order, reach }: { accepts: (gate: Gate) => boolean; order: 'nearest' | 'map'; reach: number }): Gate | undefined {
  const reachable = (gate: Gate) => distance(point, gate) < reach && accepts(gate) && lineClear(map, point, gate, gate.id);
  const near = gatesNear(map, point.x - reach, point.y - reach, point.x + reach, point.y + reach);
  if (order === 'map') return near.find(reachable);
  return near.filter(reachable).sort((a, b) => distance(point, a) - distance(point, b))[0];
}
