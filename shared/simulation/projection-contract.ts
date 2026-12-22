// Closed field contracts for live frame projection. New simulation fields require deliberate opt-in, by declaring them in the
// wire schema (rust/room/src/schema.rs).
// Iterate source keys so existing serialized field order and optional-field presence are preserved.
import type { HeardCue, Inventory, ItemKey, Player, Projected, PlayerIdx } from '../types.ts';
import type { BodyShape, PhysicsBodyView, PhysicsTetherView } from '../physics/types.ts';
import { WIRE_ID_FIELDS, WIRE_RECORDS } from '../wire-schema.generated.ts';
import { mapIdField, wireCache, wireIds, type WireIdDomain, type WireIds } from './wire-ids.ts';

/**
 * `WIRE_ID_FIELDS` (generated) names the outward fields holding an ID from a match-wide counter (#1164, 24.4), each with the
 * counter (domain) it comes from: bodies, tethers, items and `s.serial`. Each projection below maps exactly these
 * through the match's keyed one-to-one function for that domain (wire-ids.ts), and the property test walks them.
 * `playerIdx`, `gateIdx` and `propId` are dense or authored slots, not counters, and are never mapped.
 */
type IdFields = readonly (readonly [string, WireIdDomain])[];
const idList = (fields: Readonly<Record<string, WireIdDomain>>): IdFields => Object.entries(fields);
const IDENTITY = wireIds();
const mapIds = (record: Record<string, unknown>, fields: IdFields, wire: WireIds) => {
  if (!wire.identity) for (const [field, domain] of fields) mapIdField(record, field, domain, wire);
};

/** A record's declared fields (`rust/room/src/schema.rs`), less those its projection builds rather than copies. */
const declared = (record: keyof typeof WIRE_RECORDS, built: readonly string[] = []): string[] =>
  WIRE_RECORDS[record].fields.map(f => f.name).filter(name => !built.includes(name));
const projection = (fields: readonly string[], ids?: Readonly<Record<string, WireIdDomain>>) => {
  const allowed = new Set(fields), idFields = ids ? idList(ids) : [];
  return <T extends object>(value: T, wire: WireIds = IDENTITY): Projected<T> => {
    const result = {} as Projected<T>;
    for (const key of Object.keys(value) as (keyof T & string)[]) if (allowed.has(key)) result[key] = value[key];
    mapIds(result as Record<string, unknown>, idFields, wire);
    return result;
  };
};
// What a frame's projection copies from it. `phase` is the state union's tag, and the rest of a match's record is built.
// Match constants (`version`, `duration`) stay in snapshots and recordings, but not in frames:
// a client has them from its welcome or ready, and the content descriptor (24.3 proposal 3, #1131).
const FRAME = ['tick', 'hazardX', 'slots', 'exitSlots'];
for (const field of FRAME) if (!declared('MatchState').includes(field)) throw new Error(`the wire schema's MatchState has no ${field}`);
export const frameFields = projection(['phase', ...FRAME]);
const OWN_BUILT = ['playerIdx', 'heard'];
/** Optional own fields the engine holds as `null` for none; a projection omits them instead (24.3 proposal 6). */
const ABSENT_WHEN_NONE = ['reload', 'channel', 'respawnAt'] as const;
const ownFields = projection(declared('Own', OWN_BUILT));
// An actor with a body carries its pose there only (24.4): built without it rather than copied again (#1163).
const ownFieldsWithoutPose = projection(declared('Own', [...OWN_BUILT, 'x', 'y']));
/** What `observed` (visibility.ts) copies of another player. It adds `playerIdx` and, for one without a body, the pose. */
export const OBSERVED = declared('Observed', ['playerIdx', 'x', 'y']);
export const itemFields = projection(declared('Item'), WIRE_ID_FIELDS.item);
export const trapFields = projection(declared('Trap'));
export const projectileFields = projection(declared('Projectile'), WIRE_ID_FIELDS.projectile);
export const bloodFields = projection(declared('Blood'), WIRE_ID_FIELDS.blood);
export const effectFields = projection(declared('Effect'), WIRE_ID_FIELDS.effect);
const projectEvent = projection(declared('Event'), WIRE_ID_FIELDS.event);
export function eventFields(event: import('../types.ts').GameEvent, wire: WireIds = IDENTITY) {
  const result = projectEvent(event, wire);
  for (const key of ['actor', 'target', 'source'] as const) {
    const participant = (result as Record<string, unknown>)[key] as import('../types.ts').EventParticipant | undefined;
    if (participant) (result as Record<string, unknown>)[key] = { playerIdx: participant.playerIdx, name: participant.name };
  }
  return result;
}
// Physics display records use the same closed boundary as other live fields, including nested shapes.
function physicsShapeFields(shape: BodyShape): BodyShape {
  if (shape.kind === 'circle') return { kind: 'circle', radius: shape.radius };
  if (shape.kind === 'box') return { kind: 'box', hx: shape.hx, hy: shape.hy };
  return { kind: 'convex', vertices: shape.vertices.map(({ x, y }) => ({ x, y })) };
}
const BODY_IDS = idList(WIRE_ID_FIELDS.body), BODY_OWNER_IDS = idList(WIRE_ID_FIELDS.ownerItem);
const TETHER_IDS = idList(WIRE_ID_FIELDS.tether), FLIGHT_IDS = idList(WIRE_ID_FIELDS.hookFlight);
export function physicsBodyFields(body: PhysicsBodyView, full = true, wire: WireIds = IDENTITY): PhysicsBodyView {
  const cache = Object.isFrozen(body) ? wireCache<PhysicsBodyView, PhysicsBodyView>(wire, full ? 'physicsBodyFull' : 'physicsBodyObserved') : undefined;
  const cached = cache?.get(body);
  if (cached) return cached;
  const { id, kind, shape, x, y, angle, vx, vy, generation } = body;
  const owner = body.owner.kind === 'actor' ? { kind: 'actor' as const, playerIdx: body.owner.playerIdx }
    : body.owner.kind === 'item' ? { kind: 'item' as const, itemId: body.owner.itemId }
    : body.owner.kind === 'container' ? { kind: 'container' as const, containerId: body.owner.containerId, variant: body.owner.variant, opened: body.owner.opened }
    : { kind: 'prop' as const, propId: body.owner.propId,
      ...(body.owner.profile !== undefined ? { profile: body.owner.profile } : {}),
      ...(body.owner.fuse !== undefined ? { fuse: body.owner.fuse } : {}) };
  const result: PhysicsBodyView = { id, kind, shape: physicsShapeFields(shape), x, y, angle,
    // Velocity for bodies the viewer predicts; angular velocity and sleep had no reader (#1131 stage 3, 17.4 #17).
    ...(full ? { vx, vy } : {}), generation, owner,
    ...(body.discontinuity === 'placed' ? { discontinuity: 'placed' as const } : {}) };
  mapIds(result as unknown as Record<string, unknown>, BODY_IDS, wire);
  mapIds(owner as Record<string, unknown>, BODY_OWNER_IDS, wire);
  // The frame store freezes the entire record. Tools can supply a body with mutable nested data.
  if (cache && Object.isFrozen(body.owner) && Object.isFrozen(shape)
    && (shape.kind !== 'convex' || (Object.isFrozen(shape.vertices) && shape.vertices.every(Object.isFrozen)))) {
    if (result.shape.kind === 'convex') {
      result.shape.vertices.forEach(Object.freeze);
      Object.freeze(result.shape.vertices);
    }
    Object.freeze(result.shape);
    Object.freeze(owner);
    Object.freeze(result);
    cache.set(body, result);
  }
  return result;
}
export function physicsTetherFields({ id, a, b }: PhysicsTetherView, wire: WireIds = IDENTITY): PhysicsTetherView {
  const result = { id, a, b };
  mapIds(result as unknown as Record<string, unknown>, TETHER_IDS, wire);
  return result;
}
export function physicsHookFlightFields({ id, a, casterIdx, x, y, anchored }: import('../physics/types.ts').NumericHookFlight, wire: WireIds = IDENTITY) {
  const result = { id, a, casterIdx, x, y, ...(anchored ? { anchored } : {}) };
  mapIds(result as unknown as Record<string, unknown>, FLIGHT_IDS, wire);
  return result;
}
export function ownPlayerFields<I extends ItemKey>(player: Player<I>, discovery?: { discovered: Iterable<number> } | null, heard?: readonly HeardCue[], playerIdx?: PlayerIdx, wire: WireIds = IDENTITY, posed = true): Projected<Player<I>> {
  const result = (posed ? ownFields : ownFieldsWithoutPose)(player);
  if (playerIdx !== undefined) result.playerIdx = playerIdx;
  // Carried items are projected through the same item contract; both sides are wire records.
  if (Array.isArray(result.inventory)) result.inventory = result.inventory.map(item => item ? itemFields(item, wire) : item) as Inventory<I>;
  // The reloading slot names the item; its instance identity left with the item's (#1131 stage 3).
  if (result.reload) result.reload = { slot: result.reload.slot, until: result.reload.until } as typeof result.reload;
  for (const key of ABSENT_WHEN_NONE) if (result[key] === null) delete result[key];
  if (discovery) result.discovered = Array.from(discovery.discovered);
  // Heard gunfire is the hearer's own (15): present only while a cue lasts, so other contents' frames are unchanged.
  if (heard?.length) result.heard = heard.map(({ x, y, tick, until }) => ({ x, y, tick, until }));
  return result;
}

/**
 * A map payload's item list as a client is sent it: each record through the item contract, as frames carry
 * it, with its outward IDs (#1164). The engine's other item fields stay with the server and its recordings
 * (#1131 stage 3). Records and lists are cached per source and per mapping, so an unchanged ground projects
 * nothing again and frozen sources yield frozen, reusable records whose JSON the published-list cache keeps.
 */
export function wireItemRecords<T extends object>(list: readonly T[], wire: WireIds): readonly T[] {
  const lists = wireCache<readonly T[], readonly T[]>(wire, 'itemLists');
  let mapped = lists.get(list);
  if (!mapped) {
    const records = wireCache<T, T>(wire, 'itemRecords');
    mapped = list.map(item => {
      let record = records.get(item);
      if (!record) {
        record = itemFields(item, wire) as T;
        if (Object.isFrozen(item)) { Object.freeze(record); records.set(item, record); }
      }
      return record;
    });
    lists.set(list, mapped);
  }
  return mapped;
}
