import { createGameRecord } from './state.ts';
import { prepareMovementGeometry } from '../movement.ts';
import { prepareSightIndex } from '../sight.ts';
import { initCoreSight } from '../sight-core.ts';
import { initItemAllocation } from '../item-allocation-core.ts';
import { attachSight } from './sight-runtime.ts';
import { ownDoors } from './doors.ts';
import { validateActorPhysics } from './actor-physics.ts';
import { validateBodyTemplates } from './body-templates.ts';
import { PHYSICS_VERSION } from './rules.ts';
import { buildPhysicsGeometry } from './physics-geometry.ts';
import { prepareBotGates } from './bot-routes.ts';
import { prepareSweptGeometry, prepareSweptGates } from './swept.ts';
import type { Game, GameMap, MatchContent, Player } from '../types.ts';
import { profiling, observe } from '../profiler.ts';

export const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const actorId = (p: Player) => `actor:${p.id}`;
export const ordered = (s: Game) => [...s.players].sort((a, b) => compare(a.id, b.id));

/** Build a match ready to start: `createGameRecord` builds its record, and this validates and pins its content and map
 * and prepares the map caches the core's match reads: sight (`sight-runtime.ts`), collision, the swept geometry and the
 * bots' gates. No physics world is built: the core's match admits every opening body itself, actors included
 * (`rust/core/src/tick/placement.rs` `place_opening`, #1428). Until the start, the game is the arrangement a scenario
 * edits (27.2 "Test API").
 * `yieldControl` is for private preparation of a caller-owned map; the caller must
 * not publish or mutate that map while construction is pending. It never runs in a tick. */
export async function createGame(seed: number, map: GameMap, content?: MatchContent, yieldControl?: () => Promise<void>): Promise<Game> {
  // Preparation is private until the factory resolves. Only the server supplies
  // event-loop yields; shared/browser callers retain the ordinary construction path.
  if (yieldControl) { await prepareMovementGeometry(map, yieldControl); await prepareSightIndex(map, yieldControl); }
  const sight = await initCoreSight();
  const itemAllocator = await initItemAllocation();
  const s = createGameRecord(seed, map, content, sight, itemAllocator);
  attachSight(s, sight);
  if (yieldControl) await yieldControl();
  // The core's collision upload, sight index and gate set, which the match's opening placement and its ticks query:
  // built with the map, so neither the start nor the first tick builds them (42.66).
  sight.prepareCollision(s.map);
  if (yieldControl) await yieldControl();
  validateActorPhysics(s.content.actorPhysics, s.map);
  validateBodyTemplates(s.content, s.map);
  // One door list: the records mirror the doors' state, which the core keeps (`doors.ts`), and collision and sight
  // read the same records as geometry.
  if (s.gates !== s.map.gates) throw new RangeError('gates must be the map gate list');
  if (s.content.dynamicNavigation !== true) throw new RangeError('dynamic navigation required');
  if (!s.content.itemInstances || typeof s.content.itemInstances !== 'object'
    || !Number.isSafeInteger(s.content.itemInstances.groundCapacity) || s.content.itemInstances.groundCapacity < 0)
    throw new RangeError('item instances required');
  const h = s.content.hook;
  if (!h || !s.content.kits?.hook || ![h.range, h.speed, h.maxForce, h.stiffness, h.damping,
    h.pullSpeed, h.durationTicks, h.cooldownTicks, h.standoff, h.targetDistance, h.breakDistance].every(n => Number.isFinite(n) && n > 0 && n <= 100000)
    || !Number.isInteger(h.durationTicks) || !Number.isInteger(h.cooldownTicks) || h.breakDistance < h.range
    || h.standoff > h.range || h.targetDistance >= h.standoff
    || h.targetDistance < s.content.actorPhysics.geometry.contestant.bodyRadius + s.content.actorPhysics.geometry.gladiator.bodyRadius)
    throw new RangeError('invalid hook profile');
  // Character and world physics profiles, hook tuning and authored props/surfaces are match-pinned.
  const profile = structuredClone(s.content.actorPhysics);
  Object.values(profile.geometry).forEach(Object.freeze); Object.freeze(profile.geometry); Object.freeze(profile);
  s.content = Object.freeze({ ...s.content, hook: Object.freeze({ ...h }),
    worldPhysics: Object.freeze({ ...s.content.worldPhysics, loot: Object.freeze({ ...s.content.worldPhysics.loot }), prop: Object.freeze({ ...s.content.worldPhysics.prop }) }),
    actorPhysics: profile });
  s.map.physicsProps = structuredClone(s.map.physicsProps ?? []);
  s.map.physicsProps.forEach(Object.freeze); Object.freeze(s.map.physicsProps);
  Object.defineProperty(s.map, 'physicsProps', { writable: false, configurable: false });
  if (s.map.motorSurfaces) {
    s.map.motorSurfaces = structuredClone(s.map.motorSurfaces);
    s.map.motorSurfaces.forEach(Object.freeze); Object.freeze(s.map.motorSurfaces);
  }
  Object.defineProperty(s.map, 'motorSurfaces', { writable: false, configurable: false });
  if (s.players.length > 27) throw new RangeError('physics actor capacity is 27');
  if (yieldControl) {
    // The swept caches over the map's geometry, in its source order, built while yielding.
    await prepareSweptGeometry(s.map, buildPhysicsGeometry(s.map), yieldControl);
    await yieldControl();
  }
  // Authored static geometry stays pinned; bots' detours overlay what they observe of dynamic bodies locally.
  for (const obstacle of s.map.obstacles) {
    if (obstacle.points) { obstacle.points.forEach(Object.freeze); Object.freeze(obstacle.points); }
    Object.freeze(obstacle);
  }
  Object.freeze(s.map.obstacles);
  if (s.map.playableArea) {
    for (const row of s.map.playableArea.rows) { row.runs.forEach(Object.freeze); Object.freeze(row.runs); Object.freeze(row); }
    Object.freeze(s.map.playableArea.rows); Object.freeze(s.map.playableArea);
  }
  for (const gate of s.gates) for (const key of ['id', 'x', 'y', 'w', 'h', 'kind'] as const) Object.defineProperty(gate, key, { writable: false, configurable: false });
  Object.freeze(s.gates);
  // The doors' state is the core's from here on; the records mirror it (#1214 stage 6a).
  ownDoors(s);
  for (const key of ['width', 'height', 'obstacles', 'playableArea', 'gates'] as const) Object.defineProperty(s.map, key, { writable: false, configurable: false });
  // Return control after pinning geometry; small gate caches may finish without yielding.
  if (yieldControl) await yieldControl();
  if (yieldControl) {
    const before = profiling() ? performance.now() : undefined;
    await prepareSweptGates(s.gates, yieldControl);
    if (before !== undefined) observe('prepare.sweptGates', performance.now() - before);
  }
  // The core's swept upload for the hook's rules, read from the swept caches just built while yielding (#1229).
  sight.prepareSwept(s.map);
  if (yieldControl) await yieldControl();
  if (yieldControl) {
    const before = profiling() ? performance.now() : undefined;
    await prepareBotGates(s.map, yieldControl);
    if (before !== undefined) observe('prepare.botGates', performance.now() - before);
  }
  Object.defineProperty(s, 'version', { value: PHYSICS_VERSION, enumerable: true, writable: false });
  return s;
}
