import { canOccupy } from '../movement.ts';
import type { Game, MatchContent, GameMap, PhysicsPropProfile } from '../types.ts';
import type { BodySpec } from '../physics/types.ts';
import { hypot } from '../math.ts';

const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

const DEFAULT_BARREL_BODY = Object.freeze({ radius: 14, mass: 2.5, friction: 0.4, linearDamping: 2.5, angularDamping: 2.5 });

function propRadius(content: MatchContent, profile: PhysicsPropProfile): number {
  return profile === 'explosive-barrel'
    ? (content.explosiveBarrel?.radius ?? DEFAULT_BARREL_BODY.radius)
    : hypot(content.worldPhysics.prop.hx, content.worldPhysics.prop.hy);
}

/** Reject authoring before allocating a solver. All numbers are match-pinned tuning. */
export function validateBodyTemplates(content: MatchContent, map: Omit<GameMap, 'items' | 'traps'>): void {
  const profile = content.worldPhysics;
  if (!profile) throw new RangeError('world physics profile required');
  if (!content.itemInstances || !content.actorPhysics) throw new RangeError('world physics requires item instances and actor physics');
  if (![profile.loot.radius, profile.loot.mass, profile.prop.hx, profile.prop.hy, profile.prop.mass, profile.maxImpulse]
    .every(n => Number.isFinite(n) && n > 0 && n <= 10000)
    || ![profile.loot.linearDamping, profile.loot.angularDamping, profile.loot.dropSpeed,
      profile.prop.linearDamping, profile.prop.angularDamping, profile.prop.friction]
      .every(n => Number.isFinite(n) && n >= 0 && n <= 10000)
    || profile.loot.radius < 1 || profile.loot.radius > 16 || profile.prop.hx < 1 || profile.prop.hy < 1
    || profile.loot.mass < 1e-6 || profile.prop.mass < 1e-6 || profile.loot.dropSpeed > 60
    || profile.dropReserve !== undefined && (!Number.isInteger(profile.dropReserve) || profile.dropReserve < 0 || profile.dropReserve > 96)) throw new RangeError('invalid world physics profile');
  const ids = new Set<string>();
  if ((map.physicsProps?.length ?? 0) > 64) throw new RangeError('physics prop authoring capacity');
  // Conservative circumscribed footprint admits rotating crates and barrels without intersecting static geometry.
  for (const prop of map.physicsProps ?? []) {
    if (typeof prop.id !== 'string' || !prop.id || ids.has(prop.id)
      || (prop.profile !== 'crate' && prop.profile !== 'explosive-barrel')
      || ![prop.x, prop.y, prop.angle ?? 0].every(Number.isFinite))
      throw new RangeError('invalid physics prop placement');
    const radius = propRadius(content, prop.profile);
    if (!canOccupy(map, prop.x, prop.y, radius)
      || (map.physicsProps ?? []).some(other => other !== prop && hypot(other.x - prop.x, other.y - prop.y) < radius + propRadius(content, other.profile)))
      throw new RangeError('invalid physics prop placement');
    ids.add(prop.id);
  }
  for (const surface of map.motorSurfaces ?? []) if (surface.drag !== undefined
    && (!Number.isFinite(surface.drag) || surface.drag < 0 || surface.drag > 1)) throw new RangeError('invalid floor drag');
}

/** The authored props' body specs in ID order, each with its authored label and profile: what the match's setup admits. */
export function authoredProps(s: Game): Array<{ label: string; profile: PhysicsPropProfile; spec: BodySpec }> {
  const profile = s.content.worldPhysics;
  const barrel = s.content.explosiveBarrel ?? DEFAULT_BARREL_BODY;
  return [...s.map.physicsProps ?? []].sort((a, b) => order(a.id, b.id)).map(prop => ({
    label: prop.id,
    profile: prop.profile,
    spec: prop.profile === 'explosive-barrel'
      ? { id: `prop:${prop.id}`, kind: 'prop', shape: { kind: 'circle', radius: barrel.radius },
        x: prop.x, y: prop.y, angle: prop.angle ?? 0, mass: barrel.mass, friction: barrel.friction,
        linearDamping: barrel.linearDamping, angularDamping: barrel.angularDamping }
      : { id: `prop:${prop.id}`, kind: 'prop', shape: { kind: 'box', hx: profile.prop.hx, hy: profile.prop.hy },
        x: prop.x, y: prop.y, angle: prop.angle ?? 0, mass: profile.prop.mass, friction: profile.prop.friction,
        linearDamping: profile.prop.linearDamping, angularDamping: profile.prop.angularDamping },
  }));
}

/** Every actor body's mass, contestant or gladiator: what heavier and lighter bodies are judged against. */
export const ACTOR_MASS = 1;

/** The specs a match's actor and loot bodies are built from: fixed by its pinned content. */
export interface Templates { actor: Record<'contestant' | 'gladiator', BodySpec>; loot: BodySpec }
const templates = new WeakMap<Game['content'], Templates>();
export function templatesOf(s: Game): Templates {
  let cached = templates.get(s.content);
  if (!cached) {
    const actor = (role: 'contestant' | 'gladiator'): BodySpec => ({ id: 'template', kind: 'actor',
      shape: { kind: 'circle', radius: s.content.actorPhysics.geometry[role].bodyRadius }, x: 0, y: 0, mass: ACTOR_MASS, friction: 0, restitution: 0,
      maxSpeed: s.content.actorPhysics.maxSpeed });
    const profile = s.content.worldPhysics.loot;
    const loot: BodySpec = { id: 'template', kind: 'prop', collisionProfile: 'loot', shape: { kind: 'circle', radius: profile.radius },
      x: 0, y: 0, mass: profile.mass, friction: 0, restitution: 0, linearDamping: profile.linearDamping, angularDamping: profile.angularDamping,
      vx: 0, vy: 0 };
    cached = { actor: { contestant: actor('contestant'), gladiator: actor('gladiator') }, loot };
    templates.set(s.content, cached);
  }
  return cached;
}
