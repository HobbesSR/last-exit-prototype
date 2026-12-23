import { playerById } from './relations.ts';
import { canOccupy } from '../movement.ts';
import { clearRoute } from './geometry.ts';
import { actorRadius } from './actor-physics.ts';
import type { Game, PlayerId, Vec2 } from '../types.ts';
import { hypot } from '../math.ts';

/**
 * Development commands (24): what the dev view may do to a match that play cannot. None runs unless a
 * dev session asks, so ordinary matches and the frozen fixture never meet them.
 */

/**
 * Put an active player at a point before the start. Refuses a point its body could not stand on, by the
 * map's occupancy rule, or one overlapping another active player, and returns where it landed. Solid props
 * are the start's to resolve: the match places each opening body clear of them (`place_opening`). A bot's
 * route is dropped so it plans again from there; nothing else about the player changes. A started match's
 * teleport is the room crate's (`rust/room/src/intake.rs`).
 */
export function teleport(s: Game, id: PlayerId, x: number, y: number): Vec2 | null {
  const p = playerById(s, id);
  if (!p || p.status !== 'active' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const at = { x: Math.round(x), y: Math.round(y) };
  const radius = actorRadius(s, p);
  if (!canOccupy(s.map, at.x, at.y, radius)
    || s.players.some(q => q !== p && q.status === 'active' && hypot(at.x - q.x, at.y - q.y) < radius + actorRadius(s, q))) return null;
  p.x = at.x; p.y = at.y; clearRoute(p);
  return at;
}
