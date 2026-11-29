import { bodyRadius } from '../movement.ts';
import type { ActorPhysics, GameMap, Player } from '../types.ts';

export const actorRadius = (s: { content: { actorPhysics: ActorPhysics } }, p: Player): number => s.content.actorPhysics.geometry[p.role].bodyRadius;

/** Reject malformed tuning before allocating a world. */
export function validateActorPhysics(profile: ActorPhysics, map: Omit<GameMap, 'items' | 'traps'>): void {
  if (!profile || typeof profile !== 'object' || !profile.geometry?.contestant || !profile.geometry?.gladiator)
    throw new RangeError('invalid actor physics profile');
  for (const role of ['contestant', 'gladiator'] as const) {
    const g = profile.geometry[role];
    if (![g.bodyRadius, g.headRadius, g.hurtRadius, profile.acceleration, profile.braking, profile.maxImpulse, profile.maxSpeed]
      .every(n => Number.isFinite(n) && n > 0 && n <= 100000)) throw new RangeError('invalid actor physics profile');
    if (g.bodyRadius >= g.headRadius || g.hurtRadius !== bodyRadius({ role }))
      throw new RangeError('narrow body and unchanged combat hurt radius required');
  }
  const ids = new Set<string>();
  if ((map.motorSurfaces?.length ?? 0) > 1024) throw new RangeError('motor surface capacity');
  for (const surface of map.motorSurfaces ?? []) {
    if (!surface.id || ids.has(surface.id) || ![surface.x, surface.y, surface.w, surface.h, surface.priority].every(Number.isFinite)
      || surface.w <= 0 || surface.h <= 0 || ![surface.speed, surface.traction, surface.braking].every(n => Number.isFinite(n) && n >= 0 && n <= 1))
      throw new RangeError('invalid motor surface');
    ids.add(surface.id);
  }
}
