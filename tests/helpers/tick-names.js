import { equipmentName, kitName, presenceName } from '../../shared/enum-tables.ts';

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

/** A state's tables, or a tick's changes to them. */
const tables = t => ({ ...t, actors: t.actors.map(actorEntry), items: t.items.map(itemEntry) });

export const namedSnapshot = snapshot => ({ ...snapshot, state: tables(snapshot.state) });
export const namedTick = completed => ({ ...completed, changes: tables(completed.changes) });
