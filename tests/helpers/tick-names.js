import { carriedName, entityName, equipmentName, factName, FactId, kitName, observationName, presenceName, rejectionName, targetName } from '../../shared/enum-tables.ts';
import { PhaseNames } from '../../shared/simulation/tick-layout.generated.ts';

// The shapes the frozen physics trace stores for the core's records (23, 27.3). The trace predates the generated records
// (27.5), so its digests and frames read through this mapping: names for numeric IDs, vitals beside the actor's other
// fields, a record under its own name in a table row, and an optional field left out instead of null or zero. The digests
// cover the order of the keys, so each record lists them in the trace's.

const ACTORS = ['contestant', 'gladiator'];
/** `{ [key]: value }` when there is a value worth storing: neither null nor zero. */
const some = (key, value) => value ? { [key]: value } : {};
const filled = (key, rows) => rows?.length ? { [key]: rows } : {};

const equipment = ({ kind: { kind, capacity, count, ...rest }, quality }) => ({
  kind: { kind: equipmentName(kind), ...rest, ...some('capacity', capacity), ...some('count', count) }, quality });
const loot = l => l.kind === 'equipment' ? { ...l, equipment: equipment(l.equipment) } : l;
const channelTarget = t => t.kind === 'station' ? { kind: t.kind, id: t.station } : t.kind === 'exit' ? { kind: t.kind, index: t.exit } : t;
const actorEntry = ({ id, value: a }) => {
  const { vitals: v, projector: p } = a, { reloadsCompleted, slots, ...inventory } = a.inventory;
  return { kind: ACTORS[Math.floor(id / 2 ** 32)], seat: id % 2 ** 32, word: id, actor: {
    presence: presenceName(a.presence), kit: a.kit === null ? null : kitName(a.kit), level: a.level, kills: a.kills,
    hp: v.health.current, maxHp: v.health.max, shield: v.shield.current, maxShield: v.shield.max, aim: a.aim, sneak: false, viewLag: a.viewLag,
    inventory: { slots: slots.map(slot => slot && { ...slot, equipment: equipment(slot.equipment) }), ...inventory, ...some('reloadsCompleted', reloadsCompleted) },
    channel: a.channel && { ...a.channel, target: channelTarget(a.channel.target) }, respawnAt: a.respawnAt, transit: a.transit, bot: a.bot, aggression: a.aggression,
    ...some('bleed', v.bleed), ...some('burnt', v.burnt), ...some('bleedDrained', v.bleedDrained), ...some('hitDamaged', v.hitDamaged),
    ...some('projector', p && { item: p.item, phase: PhaseNames.indexOf(p.phase), deadline: p.readyAt, shield: p.shield }), ...some('dash', a.dash), ...some('fling', a.fling),
    deadlines: a.deadlines, statuses: Object.fromEntries(a.statuses.map(row => [row.id, row.value])),
    ...some('hunter', a.hunter), ...filled('frost', a.frost), ...some('launchedBy', a.launchedBy), ...some('slamAt', a.slamAt) } };
};

const entity = e => ({ kind: entityName(e.kind), id: e.id ?? 0 });
const rows = (table, key, record) => table.map(({ id, value }) => ({ id, [key]: record(value) }));
const same = record => record;
/** The building was never in a stored row. */
const unbuilt = ({ building: _building, ...record }) => record;
const projectile = ({ source, position, velocity, damage, bleed, activeFrom, expiresAt, tool }) =>
  ({ source: entity(source), position, velocity, damage, ...some('bleed', bleed), activeFrom, expiresAt, ...some('tool', tool) });
const container = ({ kind: { kind, ...face }, opened, roll }) => ({ kind, ...(kind === 'trunk' ? { face } : {}), opened, roll });
const blood = ({ radius, ...record }) => ({ ...record, radius });
// The pinned content has instant turrets. Preserve every nonzero deadline in newer traces.
const trap = ({ kind, ...record }) => {
  if (kind.kind !== 'turret') return { ...record, kind };
  const { deployedAt, retractAt, ...mount } = kind;
  return { ...record, kind: { ...mount, ...some('deployedAt', deployedAt), ...some('retractAt', retractAt) } };
};

/** A state's tables, or a tick's changes to them. */
const tables = t => ({
  actors: t.actors.map(actorEntry), items: rows(t.items, 'item', i => ({ ...unbuilt(i), loot: loot(i.loot) })),
  projectiles: rows(t.projectiles, 'projectile', projectile), hooks: rows(t.hooks, 'hook', same), gates: rows(t.gates, 'gate', unbuilt), traps: rows(t.traps, 'trap', trap),
  ...filled('stationLights', t.stationLights),
  ...(t.stations ? { stations: rows(t.stations, 'station', same) } : {}), ...filled('containers', rows(t.containers, 'container', container)),
  ...filled('barrels', rows(t.barrels, 'barrel', b => ({ ...b, igniter: b.igniter && entity(b.igniter) }))),
  exits: t.exits, ...(t.sensors ? { sensors: t.sensors } : {}), hazardX: t.hazardX, ...filled('blood', rows(t.blood, 'blood', blood)) });
const poses = table => table.map(({ id, value }) => ({ body: entity(id), ...value }));

const target = t => t && { ...t, kind: targetName(t.kind) };
const observation = ({ kind, kit, botLabel, ...rest }) => ({ kind: observationName(kind), ...rest, ...(rest.body ? { body: entity(rest.body) } : {}),
  ...(kit == null ? {} : { kit: kitName(kit) }), ...some('botLabel', botLabel) });
// The pinned trace includes the retired stance on actors and commands. Its bots and script never used it.
// It predates station and ultimate pulses. Retain a pulse if a command actually has one.
const input = ({ movement, aim, ultimate, recover, stationOpen, draft, ...prior }) => ({ movement, aim, sneak: false, ...prior, target: target(prior.target),
  ...some('ultimate', ultimate), ...some('recover', recover), ...some('stationOpen', stationOpen), ...some('draft', draft) });
const inboundRow = row => row.kind === 'command' ? { type: 'command', command: { ...row.command, input: input(row.command.input) } }
  : row.kind === 'observation' ? { type: 'observation', observation: observation(row.observation) }
  : { type: 'carried', carried: { ...row.carried, kind: carriedName(row.carried.kind), ...(row.carried.body ? { body: entity(row.carried.body) } : {}) } };

const reason = r => ({ ...r, kind: rejectionName(r.kind), ...(r.target ? { target: target(r.target) } : {}) });
function fact(f) {
  const kind = factName(f.kind);
  switch (f.kind) {
    case FactId.hit: return { ...f, kind, source: entity(f.source) };
    case FactId.placed: return { ...f, kind, source: entity(f.source), placed: entity(f.placed) };
    case FactId.rejected: return { ...f, kind, reason: reason(f.reason) };
    case FactId.channelStarted: case FactId.channelStopped: return { ...f, kind, target: channelTarget(f.target) };
    case FactId.transitDeparted: case FactId.transitLanded: return { kind, actor: f.actor, station: f.destination };
    case FactId.contact: return { kind, substep: f.contact.substep, a: entity(f.contact.a), b: entity(f.contact.b), contact: f.contact.kind };
    default: return { ...f, kind };
  }
}

export const namedSnapshot = ({ tick, state, poses: table }) => ({ tick, state: { ...tables(state), ...some('bloodThrown', state.bloodThrown) }, poses: poses(table) });
export const namedTick = ({ tick, inbound, changes, discontinuities, discovery }) => ({ tick, inbound: inbound.map(inboundRow),
  changes: { ...tables(changes), removed: changes.removed.map(entity), poses: poses(changes.poses), events: changes.events.map(e => ({ ...e, fact: fact(e.fact) })) },
  discontinuities: discontinuities.map(d => ({ ...d, body: entity(d.body) })), discovery });
