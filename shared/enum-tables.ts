/** Closed, explicitly ordered vocabularies for relational tables and outward descriptors. */
import type { AmmoFamily, EffectKind, GameEventPayload, ItemKind, Kit, Phase, PlayerStatus, Role, ToolKind, TrapKind, WeaponType } from './types.ts';
import type { BodyKind, BodyShape } from './physics/types.ts';
export const ROLES = Object.freeze(['contestant', 'gladiator'] as const);
export const KITS = Object.freeze(['warden', 'specter', 'striker', 'hook'] as const);
export const WEAPONS = Object.freeze(['pistol', 'rifle', 'shotgun', 'smg'] as const);
export const PHASES = Object.freeze(['live', 'finished'] as const);
export const AMMO_FAMILIES = Object.freeze(['pistol', 'automatic', 'shotgun'] as const);
export const ITEM_KINDS = Object.freeze(['weapon', 'med', 'shield', 'cell', 'access', 'ammo', 'bandage', 'tool'] as const);
export const TOOL_KINDS = Object.freeze(['grappling-hook', 'shield-projector', 'stun-pulse', 'dash', 'explosive-grenade', 'flashbang', 'concussion-grenade', 'throwing-star'] as const);
export const BODY_KINDS = Object.freeze(['actor', 'prop', 'static'] as const);
export const SHAPE_KINDS = Object.freeze(['circle', 'box', 'convex'] as const);
export const EFFECT_KINDS = Object.freeze(['shock', 'scan', 'slash', 'loot', 'upgrade', 'rail', 'charge', 'grapple', 'stun-pulse', 'dash', 'explosion', 'flash', 'concussion'] as const);
export const TRAP_KINDS = Object.freeze(['mine', 'turret', 'flame', 'spider'] as const);
export const EVENT_KINDS = Object.freeze(['pod_powered', 'cell_charged', 'eliminated', 'respawned', 'match_finished', 'shield_cracked', 'stun_pulse'] as const);
export const PLAYER_STATUSES = Object.freeze(['active', 'eliminated', 'respawning', 'escaped', 'stranded', 'transit'] as const);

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
