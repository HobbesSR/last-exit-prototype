import { SCALE, type Scale } from './scale.ts';

/**
 * How big each role is (52 "Units and scale", #1982). A content set states two sizes per role: the head, which is drawn,
 * and the body, which physics collides. Every other size derives from the body, so one number moves them all:
 * the radius combat and movement use is the body's, and a route keeps a margin beyond it (`cells.clearanceMargin` of
 * a cell). An older content set keeps the extra sizes it ran with in `legacy`, where each overrides its derived value;
 * a new set leaves `legacy` out. This module imports only its own folder, so the map kernel may read it (50).
 */
export interface RoleGeometry {
  headRadius: number;
  bodyRadius: number;
  /** The sizes that predate one size per role (#1982); each one present replaces the value the body would give. */
  legacy?: { hurtRadius?: number; hitRadius?: number; navigationClearance?: number };
}

/** Every size one role has, in world units. */
export interface RoleSizes {
  /** The head's drawn radius. */
  readonly head: number;
  /** The physics body's radius. */
  readonly body: number;
  /** The radius movement and combat treat the role as occupying. */
  readonly hurt: number;
  /** The radius a shot contacts. */
  readonly hit: number;
  /** The room a route keeps from geometry: a planned route never passes closer than this. */
  readonly clearance: number;
}

export interface ActorSizes {
  readonly contestant: RoleSizes;
  readonly gladiator: RoleSizes;
}

/** Keep historical endpoint sweeps unless the combat radius exceeds the route's clearance (#2037). */
export function routeBodyRadius(sizes: RoleSizes): number {
  return sizes.hurt > sizes.clearance ? sizes.body : sizes.hurt;
}

/**
 * The sizes of one role: the stated head and body, and the rest derived from the body unless `legacy` names them.
 * Derived, `hurt` and `hit` are the body, and `clearance` is the body plus the scale's margin (52).
 */
export function roleSizes(geometry: RoleGeometry, scale: Scale = SCALE): RoleSizes {
  const { headRadius, bodyRadius, legacy } = geometry;
  return Object.freeze({
    head: headRadius,
    body: bodyRadius,
    hurt: legacy?.hurtRadius ?? bodyRadius,
    hit: legacy?.hitRadius ?? bodyRadius,
    clearance: legacy?.navigationClearance ?? bodyRadius + scale.cells.clearanceMargin * scale.worldUnitsPerCell,
  });
}

/** Both roles' sizes from the geometry a content set's `actorPhysics` holds. */
export function actorSizes(geometry: { contestant: RoleGeometry; gladiator: RoleGeometry }, scale: Scale = SCALE): ActorSizes {
  return Object.freeze({ contestant: roleSizes(geometry.contestant, scale), gladiator: roleSizes(geometry.gladiator, scale) });
}
