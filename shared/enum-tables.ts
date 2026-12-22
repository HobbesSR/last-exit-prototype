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

export const { id: kitId, name: kitName } = vocabulary(KitId, 'kit');
export const { id: effectId, name: effectName } = vocabulary(EffectId, 'effect');

/** Where an actor stands in the core match. A player record carries the related `PlayerStatus` names. */
export const PresenceId = Object.freeze({ pending: 0, active: 1, eliminated: 2, escaped: 3, transit: 4, stranded: 5 } as const);
export type PresenceId = typeof PresenceId[keyof typeof PresenceId];
export const { id: presenceId, name: presenceName } = vocabulary(PresenceId, 'presence');

/** What an equipment instance is in the core's records. Item records and the catalogue carry `ItemKind` names. */
export const EquipmentId = Object.freeze({ firearm: 0, stack: 1, cell: 2, tool: 3 } as const);
export type EquipmentId = typeof EquipmentId[keyof typeof EquipmentId];
export const { id: equipmentId, name: equipmentName } = vocabulary(EquipmentId, 'equipment');

/** What a player's interaction nominates, as the core reads it. Client input and recorded commands carry the names. */
export const TargetId = Object.freeze({ extraction: 0, station: 1, gate: 2, item: 3, unresolved: 4, container: 5 } as const);
export type TargetId = typeof TargetId[keyof typeof TargetId];
export const { id: targetId, name: targetName } = vocabulary(TargetId, 'target');
/** What an inbound observation row reports to the core. Recorded rows carry the names. */
export const ObservationId = Object.freeze({ viewLag: 0, inputLead: 1, join: 2, leave: 3, teleport: 4, arrive: 5, depart: 6 } as const);
export type ObservationId = typeof ObservationId[keyof typeof ObservationId];
export const { id: observationId, name: observationName } = vocabulary(ObservationId, 'observation');
/** What the core carries from one tick into the next. Recorded rows carry the names. */
export const CarriedId = Object.freeze({ impulse: 0, killReward: 1, gateObserved: 2 } as const);
export type CarriedId = typeof CarriedId[keyof typeof CarriedId];
export const { id: carriedId, name: carriedName } = vocabulary(CarriedId, 'carried row');

/** Why the core refused an actor's action. */
export const RejectionId = Object.freeze({
  skillCooldown: 0, hookCapacity: 1, drop: 2, dropAmmo: 3, reload: 4, selectSlot: 5, moveSlot: 6, pickup: 7, swap: 8, interaction: 9,
  gateLocked: 10, gateOccupied: 11, gateContested: 12, transit: 13,
} as const);
export type RejectionId = typeof RejectionId[keyof typeof RejectionId];
export const { id: rejectionId, name: rejectionName } = vocabulary(RejectionId, 'rejection');
/** What happened in a core tick. The public `GameEvent` kinds made from these keep their names (`EVENT_KINDS`). */
export const FactId = Object.freeze({
  hit: 0, rejected: 1, eliminated: 2, respawned: 3, killCredited: 4, assisted: 5, killRewarded: 6, placed: 7, boosted: 8, shotFired: 9,
  reloadStarted: 10, reloaded: 11, pickup: 12, escaped: 13, channelStarted: 14, channelStopped: 15, cellCharged: 16, gateChanged: 17,
  gateObserved: 18, transitDeparted: 19, transitLanded: 20, utilityUsed: 21, meleeSwung: 22, wardenPulsed: 23, specterScanned: 24,
  hookFired: 25, hookAttached: 26, hookReleased: 27, mineExploded: 28, spiderGrappled: 29, heard: 30, contact: 31, finished: 32,
  containerOpened: 33, shieldCracked: 34, stunPulse: 35, dashed: 36, throwableDetonated: 37, barrelExploded: 38,
} as const);
export type FactId = typeof FactId[keyof typeof FactId];
export const { id: factId, name: factName } = vocabulary(FactId, 'fact');

/** What an entity, or the body of one, is in the core's records. Presented bodies and their owners keep their names (`BODY_KINDS`). */
export const EntityId = Object.freeze({
  actor: 0, item: 1, projectile: 2, hook: 3, gate: 4, trap: 5, station: 6, prop: 7, geometry: 8, match: 9, container: 10, blood: 11,
} as const);
export type EntityId = typeof EntityId[keyof typeof EntityId];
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
