import { carriedName, entityName, equipmentName, factName, kitName, observationName, presenceName, rejectionName, targetName } from '../../shared/enum-tables.ts';

// The names the frozen physics trace stores for the core records' numeric IDs (23, 27.3). The trace predates the IDs, so
// its digests and frames read through this mapping. Each spread keeps the record's key order, which the digests cover.

const equipment = e => ({ ...e, kind: { ...e.kind, kind: equipmentName(e.kind.kind) } });
const loot = l => l.kind === 'equipment' ? { ...l, equipment: equipment(l.equipment) } : l;
const actorEntry = entry => {
  const { actor } = entry, { inventory } = actor;
  return { ...entry, actor: { ...actor, presence: presenceName(actor.presence), kit: actor.kit === null ? null : kitName(actor.kit),
    inventory: { ...inventory, slots: inventory.slots.map(slot => slot && { ...slot, equipment: equipment(slot.equipment) }) } } };
};
const itemEntry = entry => ({ ...entry, item: { ...entry.item, loot: loot(entry.item.loot) } });

const entity = e => ({ ...e, kind: entityName(e.kind) });
/** `record` with the entities it holds under `keys` named; a key it lacks, or holds null under, stays as it is. */
const entitiesIn = (record, ...keys) => ({ ...record, ...Object.fromEntries(keys.filter(key => record[key]).map(key => [key, entity(record[key])])) });

/** A state's tables, or a tick's changes to them. */
const tables = t => ({ ...t, actors: t.actors.map(actorEntry), items: t.items.map(itemEntry),
  projectiles: t.projectiles.map(e => ({ ...e, projectile: entitiesIn(e.projectile, 'source') })),
  ...(t.barrels ? { barrels: t.barrels.map(e => ({ ...e, barrel: entitiesIn(e.barrel, 'igniter') })) } : {}) });
const bodies = rows => rows.map(row => entitiesIn(row, 'body'));

const target = t => t && { ...t, kind: targetName(t.kind) };
const inboundRow = row => row.type === 'command' ? { ...row, command: { ...row.command, input: { ...row.command.input, target: target(row.command.input.target) } } }
  : row.type === 'observation' ? { ...row, observation: { ...entitiesIn(row.observation, 'body'), kind: observationName(row.observation.kind),
    ...(row.observation.kit === undefined ? {} : { kit: kitName(row.observation.kit) }) } }
  : { ...row, carried: { ...entitiesIn(row.carried, 'body'), kind: carriedName(row.carried.kind) } };

const reason = r => ({ ...r, kind: rejectionName(r.kind), ...(r.target ? { target: target(r.target) } : {}) });
const event = e => ({ ...e, fact: { ...entitiesIn(e.fact, 'source', 'placed', 'a', 'b'), kind: factName(e.fact.kind), ...(e.fact.reason ? { reason: reason(e.fact.reason) } : {}) } });

export const namedSnapshot = snapshot => ({ ...snapshot, state: tables(snapshot.state), poses: bodies(snapshot.poses) });
export const namedTick = completed => ({ ...completed, inbound: completed.inbound.map(inboundRow), changes: { ...tables(completed.changes), removed: completed.changes.removed.map(entity),
  poses: bodies(completed.changes.poses), events: completed.changes.events.map(event) }, discontinuities: bodies(completed.discontinuities) });
