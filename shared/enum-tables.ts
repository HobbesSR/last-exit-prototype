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

// The core's IDs, generated from its declarations (docs/27.5). Records hold the numbers; the names are what a recording, a
// frame or a message carries, so a number may change with the core and a name may not.
import { CarriedId, EffectId, EntityId, EquipmentId, FactId, KitId, ObservationId, PresenceId, RejectionId, TargetId } from './simulation/tick-layout.generated.ts';
export { CarriedId, EffectId, EntityId, EquipmentId, FactId, KitId, ObservationId, PresenceId, RejectionId, TargetId };

/** Both directions between a simulation vocabulary's names and its IDs. Each refuses a value outside the vocabulary. */
function vocabulary<Name extends string, Id extends number>(ids: Readonly<Record<Name, Id>>, label: string) {
  const names = new Map((Object.keys(ids) as Name[]).map(name => [ids[name], name] as const));
  if (names.size !== Object.keys(ids).length) throw new Error(`Two names share one ${label} ID.`);
  return {
    id(name: Name): Id {
      if (typeof name !== 'string' || !Object.hasOwn(ids, name)) throw new RangeError(`Unknown ${label}: ${name}`);
      return ids[name];
    },
    name(id: Id): Name {
      const name = names.get(id);
      if (name === undefined) throw new RangeError(`Unknown ${label} ID: ${id}`);
      return name;
    },
  };
}

export const { id: kitId, name: kitName } = vocabulary<Kit, KitId>(KitId, 'kit');
export const { id: effectId, name: effectName } = vocabulary<EffectKind, EffectId>(EffectId, 'effect');

/** Where an actor stands in the core match. A player record carries the related `PlayerStatus` names. */
export const { id: presenceId, name: presenceName } = vocabulary(PresenceId, 'presence');

/** What an equipment instance is in the core's records. Item records and the catalogue carry `ItemKind` names. */
export const { id: equipmentId, name: equipmentName } = vocabulary(EquipmentId, 'equipment');

/** What a player's interaction nominates, as the core reads it. Client input and recorded commands carry the names. */
export const { id: targetId, name: targetName } = vocabulary(TargetId, 'target');
/** What an inbound observation row reports to the core. Recorded rows carry the names. */
export const { id: observationId, name: observationName } = vocabulary(ObservationId, 'observation');
/** What the core carries from one tick into the next. Recorded rows carry the names. */
export const { id: carriedId, name: carriedName } = vocabulary(CarriedId, 'carried row');

/** Why the core refused an actor's action. */
export const { id: rejectionId, name: rejectionName } = vocabulary(RejectionId, 'rejection');
/** What happened in a core tick. The public `GameEvent` kinds made from these keep their names (`EVENT_KINDS`). */
export const { id: factId, name: factName } = vocabulary(FactId, 'fact');

/** What an entity, or the body of one, is in the core's records. Presented bodies and their owners keep their names (`BODY_KINDS`). */
export const { id: entityId, name: entityName } = vocabulary(EntityId, 'entity');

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
