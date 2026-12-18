import { TILE } from '../movement.ts';
import { lineClear } from '../sight.ts';
import { distance } from './geometry.ts';
import type { Game, Player, Station } from '../types.ts';

// Gladiator transit between stations (12 "Transit route selection", 14, #692).

/** The rail cooldown, started on landing; the core's arrival (`rust/core/src/tick/interaction.rs`) receives it. */
export const RAIL_COOLDOWN = 180;

/**
 * Where `p` may transit to now: from a visible station strictly within `reach` (the content's transit reach as
 * `contentReach` limits it for the gladiator, 14), to every other station ahead of the wall.
 * `next` is where plain interact goes, the first of them past `p`. Null when `p` can't transit. The client
 * offers the same list, so both read this one rule.
 */
export function transitOptions(s: Pick<Game, 'map' | 'hazardX'>, p: Player, reach: number): { from: Station; ahead: Station[]; next: Station } | null {
  if (p.role !== 'gladiator' || p.status !== 'active' || p.railCd !== 0) return null;
  const from = s.map.stations.find(st => distance(p, st) < reach && lineClear(s.map, p, st));
  if (!from) return null;
  const ahead = s.map.stations.filter(st => st.x > s.hazardX + TILE && st.id !== from.id);
  const next = ahead.find(st => st.x > p.x + TILE) ?? ahead[0];
  return next ? { from, ahead, next } : null;
}
