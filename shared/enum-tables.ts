/** Closed, explicitly ordered vocabularies for relational tables and outward descriptors. */
import type { AmmoFamily, EffectKind, GameEventPayload, ItemKind, Kit, Phase, PlayerStatus, Role, ToolKind, TrapKind, WeaponType } from './types.ts';
import type { BodyKind, BodyShape } from './physics/types.ts';
export const ROLES = Object.freeze(['contestant', 'gladiator'] as const);
export const KITS = Object.freeze(['warden', 'specter', 'striker', 'hook'] as const);
export const WEAPONS = Object.freeze(['pistol', 'rifle', 'shotgun', 'smg'] as const);
export const PHASES = Object.freeze(['live', 'finished'] as const);
export const AMMO_FAMILIES = Object.freeze(['pistol', 'automatic', 'shotgun'] as const);
export const ITEM_KINDS = Object.freeze(['weapon', 'med', 'cell', 'access', 'ammo', 'bandage', 'tool'] as const);
export const TOOL_KINDS = Object.freeze(['grappling-hook', 'shield-projector', 'stun-pulse', 'dash', 'explosive-grenade', 'flashbang', 'concussion-grenade', 'throwing-star'] as const);
export const BODY_KINDS = Object.freeze(['actor', 'prop', 'static'] as const);
export const SHAPE_KINDS = Object.freeze(['circle', 'box', 'convex'] as const);
export const EFFECT_KINDS = Object.freeze(['shock', 'scan', 'slash', 'loot', 'upgrade', 'rail', 'charge', 'grapple', 'stun-pulse', 'dash', 'explosion', 'flash', 'concussion'] as const);
export const TRAP_KINDS = Object.freeze(['mine', 'turret', 'flame', 'spider'] as const);
export const EVENT_KINDS = Object.freeze(['pod_powered', 'cell_charged', 'eliminated', 'respawned', 'match_finished', 'shield_cracked', 'stun_pulse'] as const);
export const PLAYER_STATUSES = Object.freeze(['active', 'eliminated', 'respawning', 'escaped', 'stranded', 'transit'] as const);

// Simulation IDs. Each adapter orders its own codes independently of these values.
export const KitId = Object.freeze({ warden: 0, specter: 1, striker: 2, hook: 3 } as const satisfies Record<Kit, number>);
export type KitId = typeof KitId[Kit];
export const EffectId = Object.freeze({
  slash: 0, shock: 1, scan: 2, upgrade: 3, loot: 4, rail: 5, charge: 6, grapple: 7,
  'stun-pulse': 8, dash: 9, explosion: 10, flash: 11, concussion: 12,
} as const satisfies Record<EffectKind, number>);
export type EffectId = typeof EffectId[EffectKind];

const kitNames = new Map(KITS.map(name => [KitId[name], name]));
const effectNames = new Map(EFFECT_KINDS.map(name => [EffectId[name], name]));

export function kitId(name: Kit): KitId {
  if (typeof name !== 'string' || !Object.hasOwn(KitId, name)) throw new RangeError('Unknown kit: ' + name);
  return KitId[name];
}

export function effectId(name: EffectKind): EffectId {
  if (typeof name !== 'string' || !Object.hasOwn(EffectId, name)) throw new RangeError('Unknown effect: ' + name);
  return EffectId[name];
}

export function kitName(id: KitId): Kit {
  const name = kitNames.get(id);
  if (name === undefined) throw new RangeError('Unknown kit ID: ' + id);
  return name;
}

export function effectName(id: EffectId): EffectKind {
  const name = effectNames.get(id);
  if (name === undefined) throw new RangeError('Unknown effect ID: ' + id);
  return name;
}

// Generic bounds reject extra entries; Exclude rejects missing members when a union grows.
type Missing<T, Entries extends readonly T[]> = Exclude<T, Entries[number]>;
type Complete<T extends never> = T;
export type EnumTableCoverage = Complete<
  Missing<Role, typeof ROLES> | Missing<Kit, typeof KITS> | Missing<WeaponType, typeof WEAPONS>
  | Missing<Phase, typeof PHASES> | Missing<AmmoFamily, typeof AMMO_FAMILIES>
  | Missing<ItemKind, typeof ITEM_KINDS> | Missing<ToolKind, typeof TOOL_KINDS> | Missing<BodyKind, typeof BODY_KINDS>
  | Missing<BodyShape['kind'], typeof SHAPE_KINDS> | Missing<EffectKind, typeof EFFECT_KINDS>
  | Missing<TrapKind, typeof TRAP_KINDS> | Missing<GameEventPayload['kind'], typeof EVENT_KINDS>
  | Missing<PlayerStatus, typeof PLAYER_STATUSES>
>;

/** Check a content key against the build's closed vocabulary at the boundary. */
export function assertEnumKeys(table: object, ordered: readonly string[], label: string): void {
  for (const key of Object.keys(table)) {
    if (!ordered.includes(key)) throw new RangeError(`Unknown ${label}: ${key}`);
  }
}
