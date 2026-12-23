import { FOG_CONCEALED } from '../sight-core.ts';
import { sightOf } from './sight-runtime.ts';
import { lineClear, VISION } from '../sight.ts';
import { distance } from './geometry.ts';
import type { Game, ItemKey, Player, Vec2 } from '../types.ts';

// What an actor sees, for tools and tests that judge a match from outside. What a viewer is sent is the core's rule
// (`rust/core/src/tick/admission.rs`), and generous on purpose: the client decides what of it is seen (24 "Potential visibility").
/** Authoritative actor sight. The geometric path uses the roof adapter attached by createGame. */
export function visibleTo(s: Game, viewer: Player<ItemKey> | null | undefined, target: Player<ItemKey>): boolean {
  if (!viewer || viewer.id === target.id || target.status !== 'active') return true;
  if (viewer.role === 'gladiator' && target.revealed > 0) return true;
  return !target.cloak && visiblePoint(s, viewer, target);
}
/** Geometric point sight through the roof adapter attached by createGame, independent of actor policy. */
export function visiblePoint(s: Game, viewer: Vec2, target: Vec2): boolean {
  if (!(distance(viewer, target) < VISION) || !lineClear(s.map, viewer, target)) return false;
  return !(sightOf(s).fogPoints(s.map, viewer, [target]).flags[0]! & FOG_CONCEALED);
}
