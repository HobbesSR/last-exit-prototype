import { isDeepStrictEqual } from 'node:util';
import { AMMO_FAMILIES, canonicalAmmoFamily, canonicalItemNames, reserveForFamily } from '../shared/equipment.ts';
import { AMMO_NAMES_SCHEMA, CONTENT_SETUP_SCHEMA, CORE_FRAMES_SCHEMA, EXIT_SLOTS_SCHEMA, LOOT_SCHEDULE_SCHEMA, REACHES_SCHEMA, ROLE_GEOMETRY_SCHEMA, STANCE_REMOVED_SCHEMA, TICK_RECORDING_SCHEMA } from '../shared/recording.ts';
import { mapExits } from '../shared/map/world.ts';
import { contentById, recordedContent } from '../shared/simulation/content.ts';
import { PHYSICS_VERSION } from '../shared/simulation/rules.ts';
import { HZ, MAX_PLAYER_NAME } from '../shared/simulation/rules.ts';
import { playerName } from '../shared/simulation/state.ts';
import { BOT_PLANNER_VERSION, createMatch } from './match.js';

function renamedPlayer(player) {
  const result = { ...player };
  if (player.inventory) result.inventory = player.inventory.map(canonicalItemNames);
  if (player.reserves) {
    result.reserves = Object.fromEntries(AMMO_FAMILIES.map(family => [family, reserveForFamily(player.reserves, family)]));
  }
  return result;
}

export function renamedReplayCommands(commands) {
  return commands.map(command => {
    const dropAmmo = command?.input?.dropAmmo;
    if (!dropAmmo) return command;
    return { ...command, input: { ...command.input, dropAmmo: { ...dropAmmo, family: canonicalAmmoFamily(dropAmmo.family) } } };
  });
}

/**
 * A schema 30 opening frame in schema 31's shape (26): its `cellChargeTicks` dropped, each exit at the content's full
 * slots, and a player's `charging` as `channel`. Nobody channels at tick zero, so only "none" translates; a held charge
 * is left as it was stored, so the comparison reports it.
 */
function exitSlotsOpening(state, map, content) {
  const { cellChargeTicks: _retired, ...rest } = state;
  const players = state.players.map(player => {
    if (!('charging' in player) || player.charging) return player;
    const { charging: _none, ...kept } = player;
    return { ...kept, channel: null };
  });
  return { ...rest, exitSlots: mapExits(map).map(() => content.exitSlots), players };
}

/**
 * A schema 45 to 47 archive's actor geometry in schema 48's shape (26, #1982): the stored hurt radius, and the hit radius and
 * navigation clearance those matches ran with, become `legacy`. Only the contestant and gladiator lines are touched.
 */
function roleGeometry(stored) {
  const old = { contestant: { hit: 15, clearance: 14 }, gladiator: { hit: 26, clearance: 25 } };
  const geometry = {};
  for (const role of ['contestant', 'gladiator']) {
    if (!stored[role] || typeof stored[role] !== 'object') throw new RangeError(`Replay setup.content has no ${role} geometry`);
    const { headRadius, bodyRadius, hurtRadius } = stored[role];
    geometry[role] = { headRadius, bodyRadius, legacy: { hurtRadius, hitRadius: old[role].hit, navigationClearance: old[role].clearance } };
  }
  return geometry;
}

/**
 * The interaction reaches and respawn rules every match ran under before content stated them (26, #1982): all measured from
 * centres. An archive older than `REACHES_SCHEMA` replays with these.
 */
const LEGACY_REACHES = Object.freeze({
  basis: 'centre', gate: 85, extraction: 65, charge: 70, pickup: 45, transit: 70, container: 60, melee: 86, warden: 130,
  specter: 450, stunPulse: 30,
});
const LEGACY_RESPAWN = Object.freeze({ hazardMargin: 400, contestantDistance: 1000, clearance: 25 });

/** A schema 45 archive's own content: required, and the set its header names (26). */
function recordedReplayContent(archive) {
  if (archive.setup.content === undefined) throw new RangeError('Missing replay setup.content');
  let stored = archive.setup.content;
  if (archive.schema < ROLE_GEOMETRY_SCHEMA && stored?.actorPhysics?.geometry) {
    stored = { ...stored, actorPhysics: { ...stored.actorPhysics, geometry: roleGeometry(stored.actorPhysics.geometry) } };
  }
  if (archive.schema < REACHES_SCHEMA && stored && typeof stored === 'object') {
    stored = { ...stored, reaches: { ...LEGACY_REACHES }, respawn: { ...LEGACY_RESPAWN } };
  }
  const content = recordedContent(stored);
  if (content.id !== archive.contentId) throw new RangeError(`Replay setup.content is ${content.id}, not ${archive.contentId}`);
  return content;
}

/**
 * An opening player whose name was cut through a surrogate pair, named as a match cuts it now (26). Matches once stored the
 * cut as it fell, and no schema marks the change. Only the very cut of the name the player joined with is translated, so any
 * other name still has to match. Before schema 55 a player also recorded an idle stance at the opening.
 */
function openingPlayers(players, commands, schema) {
  const joined = new Map(commands.filter(command => command.type === 'join').map(({ id, name }) => [id, name]));
  return players.map(player => {
    const name = joined.get(player.id);
    const current = { ...player };
    if (typeof name === 'string' && player.name === name.slice(0, MAX_PLAYER_NAME)) current.name = playerName(name);
    if (schema < STANCE_REMOVED_SCHEMA && isDeepStrictEqual(player.input, { sneak: false })) delete current.input;
    return current;
  });
}

const seatCommands = new Set(['join', 'resume', 'choose', 'leave']);

/**
 * Rebuild an already-started match at tick zero from a decoded archive. The caller owns
 * the match and must dispose it. Subsequent ticks require replaying the spent inbound queue.
 */
export async function reconstructReplayStart(archive) {
  if (!archive || typeof archive !== 'object') throw new RangeError('Missing or invalid replay archive');
  if (archive.setup?.items === undefined) throw new RangeError('Missing replay setup.items');
  if (!Array.isArray(archive.setup.items)) throw new RangeError('Invalid replay setup.items');
  if (archive.setup.portalGraph === undefined) throw new RangeError('Missing replay setup.portalGraph');
  if (!Number.isSafeInteger(archive.schema) || archive.schema < CORE_FRAMES_SCHEMA || archive.schema > TICK_RECORDING_SCHEMA) throw new RangeError(`Unsupported replay schema: ${archive.schema}`);
  if (archive.version !== PHYSICS_VERSION) throw new RangeError(`Unsupported replay rules: ${archive.version}`);
  if (archive.botPlannerVersion !== BOT_PLANNER_VERSION) {
    throw new RangeError(`Unsupported replay bot planner: ${archive.botPlannerVersion}`);
  }
  if (archive.hz !== HZ) throw new RangeError(`Unsupported replay tick rate: ${archive.hz}`);
  if (!Number.isSafeInteger(archive.seed)) throw new RangeError('Missing or invalid replay seed');
  if (!archive.map || !Array.isArray(archive.map.gates) || !Array.isArray(archive.map.traps)) {
    throw new RangeError('Missing or invalid replay map');
  }
  if (archive.schema < LOOT_SCHEDULE_SCHEMA && archive.map.containers?.length) {
    throw new RangeError('Replay containers predate explicit loot schedules');
  }
  // Schema 45 records the values the match ran under (#1566); an older archive names only its shipped set.
  const content = archive.schema < CONTENT_SETUP_SCHEMA ? contentById(archive.contentId) : recordedReplayContent(archive);
  const first = archive.frames?.[0];
  if (first?.state?.tick !== 0 || first.state.phase !== 'live') throw new RangeError('Missing replay opening frame');
  const { commands } = first;
  if (!Array.isArray(commands) || commands.at(-1)?.type !== 'start' ||
      !commands.slice(0, -1).every(command => seatCommands.has(command?.type))) {
    throw new RangeError('Missing or invalid replay opening roster commands');
  }
  if (!Array.isArray(first.state.players)) throw new RangeError('Missing replay opening roster');
  const measurements = first.state.players.filter(player => player.viewLagTicks !== undefined || player.inputLeadTicks !== undefined);
  const legacy = archive.schema < AMMO_NAMES_SCHEMA;
  const map = structuredClone({ ...archive.map, items: archive.setup.items });
  if (legacy) map.items = map.items.map(canonicalItemNames);
  const renamed = legacy ? {
    ...first.state,
    ...(first.state.items && { items: first.state.items.map(canonicalItemNames) }),
    players: first.state.players.map(renamedPlayer),
  } : first.state;
  const opening = archive.schema < EXIT_SLOTS_SCHEMA ? exitSlotsOpening(renamed, map, content) : renamed;
  const expected = { ...opening, players: openingPlayers(opening.players, commands, archive.schema) };
  const duration = Number.isSafeInteger(first.state.duration) && first.state.duration > 0 ? first.state.duration : undefined;
  const match = await createMatch(archive.seed, undefined, map, content, { archivedGraph: archive.setup.portalGraph, timeLimit: duration });
  try {
    match.seat(commands.slice(0, -1));
    match.start({ measurements });
    // Compare in the archive's JSON representation, which omits undefined fields and normalizes -0.
    const rebuilt = JSON.parse(JSON.stringify(match.frame()));
    const fields = new Set([...Object.keys(rebuilt), ...Object.keys(expected)]);
    for (const field of fields) {
      if (!isDeepStrictEqual(rebuilt[field], expected[field])) {
        throw new RangeError(`Reconstructed replay opening frame differs at ${field}`);
      }
    }
    return match;
  } catch (error) {
    match.dispose();
    throw error;
  }
}
