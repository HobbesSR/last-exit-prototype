import { MOVEMENT_SPEED } from './movement.ts';
import { HZ } from './simulation/rules.ts';
import type { MotorSurface as CoreSurface, MotorTuning } from './simulation/tick-layout.generated.ts';
import type { MotorSurface } from './types.ts';

/**
 * The motor's tuning, for the match and the client's prediction alike. It takes speed per second, while `MOVEMENT_SPEED` is
 * per tick.
 */
export const motorTuning = ({ acceleration, braking }: { acceleration: number; braking: number }): MotorTuning => ({
  baseSpeed: [MOVEMENT_SPEED.contestant * HZ, MOVEMENT_SPEED.gladiator * HZ],
  boost: [MOVEMENT_SPEED.contestantBoost, MOVEMENT_SPEED.gladiatorBoost],
  stun: MOVEMENT_SPEED.stun, sneak: MOVEMENT_SPEED.sneak, acceleration, braking,
});

/** A map's floors as the core takes them. */
export const motorSurfaces = (surfaces: readonly MotorSurface[] = []): CoreSurface[] => surfaces.map(f => ({
  id: f.id, priority: f.priority, origin: [f.x, f.y], size: [f.w, f.h], speed: f.speed ?? 1, traction: f.traction ?? 1, braking: f.braking ?? 1, drag: f.drag ?? null }));
