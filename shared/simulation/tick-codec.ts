import { EntityId, entityName } from '../enum-tables.ts';
import { bloodRemains } from '../blood.ts';
import type { Blood, BodyId, Changes, Discontinuity, Input, Snapshot, State } from './tick-layout.generated.ts';
import type { Row } from './words.ts';

// What the match's records need beside their layouts (docs/27.3 "Live adapter (3d.1)"). The records themselves, and the
// words that carry them, are generated from the Rust declarations (`tick-layout.generated.ts`, 27.5): a Rust enum is a
// discriminated union, `null` is `None`, and a table is a list of `{ id, value }` rows in ascending ID order, which is a
// `BTreeMap`'s iteration order. An actor is its `actorWord` everywhere.

export type Point = readonly [number, number];
export type Tick = number;
export type { Row } from './words.ts';
export type * from './tick-layout.generated.ts';
/** A body in the core's records, apart from the presentation's `BodyId` (`types.ts`). */
export type BodyRef = BodyId;

/** The slots an inventory has (`SLOT_COUNT` in `inventory.rs`). */
export const SLOT_COUNT = 6;

/** `actor_word` (`tick/order.rs`): `(kind << 32) | seat`, as a plain number. */
export const actorWord = (kind: 'contestant' | 'gladiator', seat: number): number => (kind === 'contestant' ? 0 : 1) * 2 ** 32 + seat;

/** An input with nothing pressed. */
export const emptyInput = (): Input => ({ movement: [0, 0], aim: null, sneak: false, attack: false, utilitySlot: null, skill: false,
  interact: false, target: null, slot: null, moveSlot: null, drop: null, reload: false, dropAmmo: null, transit: null });

// ---------------------------------------------------------------------------
// Folding a change list into a snapshot (`Snapshot::apply`)
// ---------------------------------------------------------------------------

/** `blood::expire`: the blood still on the table at the close of `tick` (`bloodRemains`, `shared/blood.ts`). */
export function expireBlood(rows: readonly Row<number, Blood>[], tick: Tick): readonly Row<number, Blood>[] {
  return rows.every(e => bloodRemains(e.value.until, tick)) ? rows : rows.filter(e => bloodRemains(e.value.until, tick));
}

/** Replace by ID, or add, keeping ascending ID order. */
function upsert<T>(rows: readonly Row<number, T>[], changed: readonly Row<number, T>[]): readonly Row<number, T>[] {
  if (!changed.length) return rows;
  const byId = new Map(rows.map(row => [row.id, row] as const));
  for (const row of changed) byId.set(row.id, row);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}
const BODY_RANK: Record<BodyId['kind'], number> = {
  [EntityId.actor]: 0, [EntityId.item]: 1, [EntityId.prop]: 2, [EntityId.gate]: 3, [EntityId.geometry]: 4, [EntityId.container]: 5,
};
/** Bodies in `BodyId` order: actor, item, prop, gate, geometry, container, then ID. */
export const bodyOrder = (a: BodyRef, b: BodyRef): number => BODY_RANK[a.kind] - BODY_RANK[b.kind] || a.id - b.id;
/** A body's key in a map: `kind:id`, the kind by name, as the frame store's own lookups spell it. */
export const bodyKey = (body: BodyRef): string => `${entityName(body.kind)}:${body.id}`;

/**
 * `Snapshot::apply`: the previous tick's snapshot becomes this tick's. Changed records replace whole, removals follow, a
 * `removed` marker drops a body's pose, then the changed poses are written. Returns a new snapshot, sharing the rows it
 * leaves alone; poses stay in `BodyId` order (actor, item, prop, gate, geometry, then ID).
 */
export function foldChanges(snapshot: Snapshot, tick: Tick, changes: Changes, discontinuities: readonly Discontinuity[]): Snapshot {
  const s = snapshot.state;
  let items = upsert(s.items, changes.items), projectiles = upsert(s.projectiles, changes.projectiles), hooks = upsert(s.hooks, changes.hooks);
  let blood = upsert(expireBlood(s.blood, tick), changes.blood), barrels = upsert(s.barrels, changes.barrels);
  for (const gone of changes.removed) {
    if (gone.kind === EntityId.item) items = items.filter(e => e.id !== gone.id);
    else if (gone.kind === EntityId.projectile) projectiles = projectiles.filter(e => e.id !== gone.id);
    else if (gone.kind === EntityId.hook) hooks = hooks.filter(e => e.id !== gone.id);
    else if (gone.kind === EntityId.blood) blood = blood.filter(e => e.id !== gone.id);
    else if (gone.kind === EntityId.prop) barrels = barrels.filter(e => e.id !== gone.id);
    else throw new RangeError(`tick-codec: ${entityName(gone.kind)} is never removed`);
  }
  const state: State = { actors: upsert(s.actors, changes.actors), items, projectiles, hooks, gates: upsert(s.gates, changes.gates),
    traps: upsert(s.traps, changes.traps), stations: s.stations, containers: upsert(s.containers, changes.containers), barrels,
    exits: changes.exits.length ? changes.exits : s.exits, sensors: s.sensors, hazardX: changes.hazardX ?? s.hazardX,
    blood, bloodThrown: Math.max(s.bloodThrown, (changes.blood.at(-1)?.id ?? -1) + 1) };
  const poses = new Map(snapshot.poses.map(p => [bodyKey(p.id), p] as const));
  for (const marker of discontinuities) if (marker.kind === 'removed') poses.delete(bodyKey(marker.body));
  for (const pose of changes.poses) poses.set(bodyKey(pose.id), pose);
  return { tick, state, poses: [...poses.values()].sort((a, b) => bodyOrder(a.id, b.id)) };
}
