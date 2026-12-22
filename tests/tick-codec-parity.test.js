import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { EntityId, CarriedId, EffectId, EquipmentId, FactId, KitId, ObservationId, PresenceId, RejectionId, TargetId, carriedId, carriedName, effectId, effectName, entityId, entityName,
  equipmentId, equipmentName, factId, factName, kitId, kitName, observationId, observationName, presenceId, presenceName, rejectionId, rejectionName,
  targetId, targetName } from '../shared/enum-tables.ts';
import { inboundOfRecorded, recordedInbound } from '../shared/simulation/tick-record.ts';
import { CORE_ADAPTER_VERSION } from '../shared/core.ts';
import { TRUNK_LOOT_RADIUS, TRUNK_MARKER_OFFSET, TRUNK_SPILL_OFFSET } from '../shared/map/trunk.ts';
import { createGame, disposePhysics, playerView, snapshot, step } from '../shared/simulation.ts';
import { currentViews } from '../shared/simulation/tick.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { EFFECT_LIFE, PROJECTOR_CAPACITY_RATIO } from '../shared/simulation/rules.ts';
import * as codec from '../shared/simulation/tick-codec.ts';
import { createTickMatch } from '../shared/simulation/tick-match.ts';
import { arena } from './helpers/arena.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** Evaluate simple integer/float Rust `const` expressions (`+`, `-`, `*`, parentheses, prior consts). */
function evalConst(expr, env) {
  const substituted = expr.replace(/\b[A-Z][A-Z0-9_]*\b/g, name => {
    if (!(name in env)) throw new Error(`unknown Rust const ${name} in "${expr}"`);
    return String(env[name]);
  });
  if (!/^[\d.\s+\-*()]+$/.test(substituted)) throw new Error(`unsupported Rust const expr: ${expr}`);
  return Function(`"use strict"; return (${substituted});`)();
}

function parseRustConsts(source, pattern, seed = {}) {
  const values = { ...seed };
  for (const match of source.matchAll(pattern)) {
    values[match[1]] = evalConst(match[2].trim(), values);
  }
  return values;
}

test('TS and Rust tick-codec layout constants and ADAPTER_VERSION stay in sync', () => {
  const libSource = read('rust/core/src/lib.rs');
  const versionMatch = libSource.match(/pub const ADAPTER_VERSION:\s*u32\s*=\s*(\d+)\s*;/);
  assert.ok(versionMatch, 'ADAPTER_VERSION not found in rust/core/src/lib.rs');
  assert.equal(CORE_ADAPTER_VERSION, Number(versionMatch[1]));

  const inventorySource = read('rust/core/src/tick/inventory.rs');
  const inventoryConsts = parseRustConsts(inventorySource, /pub const (SLOT_COUNT):\s*usize\s*=\s*([^;]+);/g);
  assert.ok('SLOT_COUNT' in inventoryConsts, 'SLOT_COUNT not found in rust/core/src/tick/inventory.rs');

  const codecSource = read('rust/core/src/tick/codec.rs');
  const rustConsts = parseRustConsts(
    codecSource,
    /pub const ([A-Z][A-Z0-9_]*):\s*usize\s*=\s*([^;]+);/g,
    { SLOT_COUNT: inventoryConsts.SLOT_COUNT },
  );

  // Every Rust layout constant (`inventory.rs` SLOT_COUNT + `codec.rs` pub const usize) and every
  // numeric export of `tick-codec.ts` must match in both directions.
  const tsConsts = Object.fromEntries(
    Object.entries(codec).filter(([, val]) => typeof val === 'number'),
  );
  assert.deepEqual(
    Object.keys(tsConsts).sort(),
    Object.keys(rustConsts).sort(),
    'TS and Rust tick-codec layout constant sets drifted',
  );
  for (const [name, rustValue] of Object.entries(rustConsts)) {
    assert.equal(tsConsts[name], rustValue, `layout constant ${name} drifted: TS=${tsConsts[name]}, Rust=${rustValue}`);
  }
});

test('shared simulation constants match their Rust core counterparts', () => {
  const projectorSource = read('rust/core/src/tick/projector.rs');
  const projectorConsts = parseRustConsts(projectorSource, /const ([A-Z][A-Z0-9_]*):\s*f64\s*=\s*([^;]+);/g);
  assert.equal(PROJECTOR_CAPACITY_RATIO, projectorConsts.CAPACITY_RATIO);

  const presentationSource = read('rust/core/src/tick/presentation.rs');
  const presentationConsts = parseRustConsts(presentationSource, /const ([A-Z][A-Z0-9_]*):\s*Tick\s*=\s*([^;]+);/g);
  assert.equal(EFFECT_LIFE, presentationConsts.EFFECT_LIFE);

  const stateSource = read('rust/core/src/tick/state.rs');
  const stateConsts = parseRustConsts(stateSource, /const (FROM_MARKER):\s*f64\s*=\s*([^;]+);/g);
  assert.equal(TRUNK_SPILL_OFFSET - TRUNK_MARKER_OFFSET, stateConsts.FROM_MARKER);

  const placementSource = read('rust/core/src/tick/placement.rs');
  const placementConsts = parseRustConsts(placementSource, /const (LOOT_RADIUS):\s*f64\s*=\s*([^;]+);/g);
  assert.equal(TRUNK_LOOT_RADIUS, placementConsts.LOOT_RADIUS, 'LOOT_RADIUS drifted in placement.rs');
});

test('decodeBotTraces round-trips live WASM bot traces and validates header width, u64 routeGen, and tags', async () => {
  const { map } = arena({
    cols: 6, rows: 4, seed: 11,
    spawns: [{ x: 150, y: 300 }],
    hunterSpawns: [{ x: 1000, y: 300 }],
  });
  const content = structuredClone(defaultContent());
  content.roster = { contestants: ['C0'], gladiators: [{ name: 'G', kit: 'striker' }] };
  const s = await createGame(11, map, content);
  let match;
  try {
    match = await createTickMatch(s);
    match.step([]);
    const traces = match.botTraces();
    assert.ok(traces.length > 0, 'expected at least one bot trace after stepping');
    for (const trace of traces) {
      assert.ok(Number.isFinite(trace.pos.x) && Number.isFinite(trace.pos.y));
      assert.ok(Number.isInteger(trace.routeGen) && trace.routeGen >= 0);
      assert.equal(typeof trace.goalKind, 'string');
      assert.equal(typeof trace.routeStatus, 'string');
    }
  } finally {
    match?.dispose();
    disposePhysics(s);
  }

  // A valid 20-word trace with a >2^32 u64 routeGen decodes cleanly.
  const largeGen = 2 ** 32 + 7;
  const validWords = [
    1, // count
    0, 1, 100, 200, // actor, tick, pos
    0, 0, // goalKind='none', goalId
    10, 20, 30, 40, 50, 60, 70, 80, // target, leg, waypoint, steered
    largeGen, 0, 0, // routeGen (u64), routeStatus='none', flags
    1, 0, // movement
    0, // route point count
  ];
  const [decoded] = codec.decodeBotTraces(validWords);
  assert.equal(decoded.routeGen, largeGen);
  assert.equal(decoded.goalKind, 'none');
  assert.equal(decoded.routeStatus, 'none');

  // Truncated 19-word trace is rejected by count(20).
  assert.throws(() => codec.decodeBotTraces(validWords.slice(0, 20)), /count exceeds the buffer/);

  // Unknown goalKind or routeStatus tags are rejected instead of silently coerced to 'none'.
  const badGoal = validWords.slice();
  badGoal[5] = 999;
  assert.throws(() => codec.decodeBotTraces(badGoal), /unknown tag/);

  const badStatus = validWords.slice();
  badStatus[16] = 999;
  assert.throws(() => codec.decodeBotTraces(badStatus), /unknown tag/);
});

test('Rust match_admit (currentView) and TS decideByRules (playerView) produce identical views', async () => {
  const { map } = arena({
    cols: 12, rows: 6, seed: 19,
    obstacles: [{ id: 'w0', kind: 'wall', x: 600, y: 200, w: 30, h: 200 }],
    gates: [{ id: 'g0', x: 400, y: 300, w: 26, h: 54, open: false, locked: false, kind: 'door' }],
    physicsProps: [{ id: 'p0', profile: 'crate', x: 300, y: 300 }, { id: 'p1', profile: 'crate', x: 2000, y: 300 }],
    items: [
      { id: 'i0', kind: 'med', x: 240, y: 300 },
      { id: 'i1', kind: 'access', x: 2100, y: 300 },
    ],
    traps: [{ id: 't0', kind: 'mine', x: 350, y: 300, homeX: 350, homeY: 300, heading: 0, offset: 0, cooldown: 0, spent: false }],
    spawns: [{ x: 180, y: 300 }, { x: 2200, y: 300 }],
    hunterSpawns: [{ x: 1100, y: 300 }],
  });
  const content = structuredClone(defaultContent());
  content.roster = { contestants: ['C0', 'C1'], gladiators: [{ name: 'G0', kit: 'striker' }] };
  const s = await createGame(19, map, content);
  try {
    step(s);
    const frame = snapshot(s);
    const rustViews = currentViews(s, s.players.map(p => p.id));
    for (let i = 0; i < s.players.length; i++) {
      const p = s.players[i];
      assert.deepEqual(
        rustViews[i],
        playerView(s, frame, p.id),
        `admission.rs and visibility.ts disagreed for viewer ${p.id}`,
      );
    }
  } finally {
    disposePhysics(s);
  }
});

// A step starts with tick and inbound rows, then changes, discontinuities and discovery, then effects.
const emptyChangesAndDiscovery = Array(18).fill(0);

test('kit tick words and saved join names agree in both directions', () => {
  const ids = { playerOfActor: new Map([[0, 'g']]), actorOfPlayer: new Map([['g', 0]]) };
  const kits = ['warden', 'specter', 'striker', 'hook'];
  for (const [code, name] of kits.entries()) {
    const id = KitId[name];
    assert.equal(kitId(name), id);
    assert.equal(kitName(id), name);
    const inbound = [{ type: 'observation', observation: { kind: ObservationId.join, actor: 0, kit: id } }];
    const saved = [{ type: 'observation', kind: 'join', id: 'g', kit: name }];
    assert.deepEqual(recordedInbound(ids, inbound), saved);
    assert.deepEqual(inboundOfRecorded(ids, saved), inbound);
    const words = [1, 2, 0, 1, code, ...Array(codec.INBOUND_STRIDE - 5).fill(0)];
    assert.deepEqual(Array.from(codec.encodeInbound(inbound)), words);
    assert.deepEqual(codec.decodeStep([0, 1, ...words, ...emptyChangesAndDiscovery, 0]).completed.inbound, inbound);
  }
  assert.throws(() => kitId('constructor'), RangeError);
});

test('effect tick words map to the named simulation IDs in both directions', () => {
  const effects = ['slash', 'shock', 'scan', 'upgrade', 'loot', 'rail', 'charge', 'grapple', 'stun-pulse', 'dash', 'explosion', 'flash', 'concussion'];
  for (const [code, name] of effects.entries()) {
    const id = EffectId[name];
    assert.equal(effectId(name), id);
    assert.equal(effectName(id), name);
    assert.equal(codec.effectCode(id), code);
    const decoded = codec.decodeStep([0, 0, ...emptyChangesAndDiscovery, 1, 0, code, 0, 0, 0, 1]);
    assert.equal(decoded.presented.effects[0].kind, id);
  }
  assert.throws(() => effectId('0'), RangeError);
});

const deadlines = { skillReadyAt: 0, weaponReadyAt: 0, transitReadyAt: 0 };
const emptyInventory = () => ({ slots: Array(codec.SLOT_COUNT).fill(null), selected: 0, reserves: [0, 0, 0], keys: 0, reload: null });
/** One contestant's record with nothing in progress. */
const plainActor = fields => ({ presence: PresenceId.active, kit: null, level: 1, kills: 0, hp: 100, maxHp: 100, shield: 0, maxShield: 0, aim: 0,
  sneak: false, viewLag: 0, inventory: emptyInventory(), channel: null, respawnAt: null, transit: null, bot: false, aggression: null,
  deadlines, statuses: {}, ...fields });
const plainState = fields => ({ actors: [], items: [], projectiles: [], hooks: [], gates: [], traps: [], stations: [], exits: [], sensors: [], hazardX: null, ...fields });
/** A state's words, and the state a snapshot of them (tick 0, no poses) decodes to. */
function stateWords(state) {
  const w = new codec.Writer();
  codec.putState(w, state);
  return { words: w.words, decoded: codec.decodeSnapshot([0, ...w.words, 0]).state };
}

/** A member added to `ids` must join the known values. */
const coversEvery = (ids, names) => assert.deepEqual(Object.keys(ids).sort(), names.toSorted());

test('presence tick words map to the named simulation IDs in both directions', () => {
  const presences = ['pending', 'active', 'eliminated', 'escaped', 'transit', 'stranded'];
  coversEvery(PresenceId, presences);
  for (const [code, name] of presences.entries()) {
    const id = PresenceId[name];
    assert.equal(presenceId(name), id);
    assert.equal(presenceName(id), name);
    const { words, decoded } = stateWords(plainState({ actors: [{ kind: 'contestant', seat: 0, word: 0, actor: plainActor({ presence: id }) }] }));
    assert.deepEqual(words.slice(0, 3), [1, 0, code], 'one actor, its word, its presence');
    assert.equal(decoded.actors[0].actor.presence, id);
  }
  assert.throws(() => presenceId('respawning'), RangeError, 'a player status is not a presence');
});

test('equipment tick words map to the named simulation IDs in both directions', () => {
  // Each kind's payload, and its two words after the tag.
  const kinds = [['firearm', { weapon: 'rifle', rounds: 7 }, [1, 7]], ['stack', { utility: 'medkit', count: 2 }, [0, 2]],
    ['cell', { charge: 30, capacity: 90 }, [30, 90]], ['tool', { tool: 'dash', count: 4 }, [3, 4]]];
  coversEvery(EquipmentId, kinds.map(([name]) => name));
  for (const [code, [name, payload, words]] of kinds.entries()) {
    const id = EquipmentId[name];
    assert.equal(equipmentId(name), id);
    assert.equal(equipmentName(id), name);
    const item = { loot: { kind: 'equipment', equipment: { kind: { kind: id, ...payload }, quality: 3 } }, lineage: null, unplacedAt: null, droppedBy: null, pickupReadyAt: 0 };
    const state = stateWords(plainState({ items: [{ id: 5, item }] }));
    assert.deepEqual(state.words.slice(0, 7), [0, 1, 5, 1, code, ...words], 'no actors, one item, its ID, its loot tag, then the equipment');
    assert.deepEqual(state.decoded.items[0].item.loot, item.loot);
  }
  assert.throws(() => equipmentId('weapon'), RangeError, 'an item kind is not an equipment kind');
});

/** One inbound row's words from its type tag on, checked to decode back to the row. */
function inboundWords(row) {
  const words = Array.from(codec.encodeInbound([row]));
  assert.deepEqual(codec.decodeStep([0, 1, ...words, ...emptyChangesAndDiscovery, 0]).completed.inbound, [row]);
  return words;
}

test('inbound action tick words map to the named simulation IDs and saved row names in both directions', () => {
  const ids = { playerOfActor: new Map([[0, 'c']]), actorOfPlayer: new Map([['c', 0]]), stations: [{ id: 's' }], gateIds: ['d'], gateIndex: new Map([['d', 0]]),
    containerIds: ['b'], containerIndex: new Map([['b', 0]]), propLabels: [], propNumber: new Map() };
  const at = [3, 4], here = { kind: EntityId.actor, id: 0 };
  const observations = [['viewLag', { actor: 0, ticks: 2 }, { id: 'c', ticks: 2 }], ['inputLead', { actor: 0, ticks: 2 }, { id: 'c', ticks: 2 }], ['join', { actor: 0 }, { id: 'c' }],
    ['leave', { actor: 0 }, { id: 'c' }], ['teleport', { body: here, to: at }, { body: 'actor:c', x: 3, y: 4 }], ['arrive', { actor: 0, at, aim: 1 }], ['depart', { actor: 0 }]];
  coversEvery(ObservationId, observations.map(([name]) => name));
  for (const [code, [name, fields, saved]] of observations.entries()) {
    const kind = ObservationId[name], row = { type: 'observation', observation: { kind, ...fields } };
    assert.deepEqual([observationId(name), observationName(kind)], [kind, name]);
    assert.deepEqual(inboundWords(row).slice(0, 2), [1, code], name);
    if (!saved) { assert.throws(() => recordedInbound(ids, [row]), new RegExp(`never records an ${name}`)); continue; }
    assert.deepEqual(recordedInbound(ids, [row]), [{ type: 'observation', kind: name, ...saved }]);
    assert.deepEqual(inboundOfRecorded(ids, [{ type: 'observation', kind: name, ...saved }]), [row]);
  }
  const carriedRows = [['impulse', { body: here, impulse: at }, { body: 'actor:c', x: 3, y: 4 }], ['killReward', { actor: 0 }, { id: 'c' }],
    ['gateObserved', { actor: 0, gate: 0, open: true, locked: false }, { id: 'c', gate: 'd', open: true, locked: false }]];
  coversEvery(CarriedId, carriedRows.map(([name]) => name));
  for (const [code, [name, fields, saved]] of carriedRows.entries()) {
    const kind = CarriedId[name], row = { type: 'carried', carried: { kind, ...fields } };
    assert.deepEqual([carriedId(name), carriedName(kind)], [kind, name]);
    assert.deepEqual(inboundWords(row).slice(0, 2), [2, code], name);
    assert.deepEqual(recordedInbound(ids, [row]), [{ type: 'carried', kind: name, ...saved }]);
  }
  const targets = [['extraction'], ['station', 's'], ['gate', 'd'], ['item', 0], ['unresolved'], ['container', 'b']];
  coversEvery(TargetId, targets.map(([name]) => name));
  // After the 5 words of row and command headers and 10 of input, the target is an option of a tag and an ID.
  const plain = inboundWords({ type: 'command', command: { actor: 0, source: 'player', tick: 1, seq: 1, input: codec.emptyInput() } });
  for (const [code, [name, saved]] of targets.entries()) {
    const kind = TargetId[name], target = saved === undefined ? { kind } : { kind, id: 0 };
    assert.deepEqual([targetId(name), targetName(kind)], [kind, name]);
    const row = { type: 'command', command: { actor: 0, source: 'player', tick: 1, seq: 1, input: { ...codec.emptyInput(), target } } };
    const words = inboundWords(row), expected = plain.slice();
    expected.splice(15, 3, 1, code, 0);
    assert.deepEqual(words, expected, name);
    const recorded = recordedInbound(ids, [row]);
    assert.deepEqual(recorded[0].input, { target: saved === undefined ? { kind: name } : { kind: name, id: saved } });
    assert.deepEqual(inboundOfRecorded(ids, recorded), [row]);
  }
  assert.throws(() => targetId('door'), RangeError);
  const saved = target => [{ type: 'command', id: 'c', source: 'player', tick: 1, seq: 1, input: { target } }];
  for (const target of [{ kind: 'gate' }, { kind: 'station' }, { kind: 'container' }, { kind: 'door' }])
    assert.throws(() => inboundOfRecorded(ids, saved(target)), RangeError, `a saved ${target.kind} target needs a known kind and ID`);
});

/** The fact a step's one event row decodes to: the fact's tag, then its payload. */
function decodedFact(tag, ...payload) {
  const events = 14, row = [1, 2, tag, ...payload, ...Array(codec.FACT_PAYLOAD - payload.length).fill(0)];
  const { changes } = codec.decodeStep([0, 0, ...emptyChangesAndDiscovery.toSpliced(events, 1, 1, ...row), 0]).completed;
  assert.equal(changes.events.length, 1);
  return changes.events[0].fact;
}

test('fact and rejection tick words map to the named simulation IDs in both directions', () => {
  const facts = ['hit', 'rejected', 'eliminated', 'respawned', 'killCredited', 'assisted', 'killRewarded', 'placed', 'boosted', 'shotFired',
    'reloadStarted', 'reloaded', 'pickup', 'escaped', 'channelStarted', 'channelStopped', 'cellCharged', 'gateChanged', 'gateObserved',
    'transitDeparted', 'transitLanded', 'utilityUsed', 'meleeSwung', 'wardenPulsed', 'specterScanned', 'hookFired', 'hookAttached',
    'hookReleased', 'mineExploded', 'spiderGrappled', 'heard', 'contact', 'finished', 'containerOpened', 'shieldCracked', 'stunPulse',
    'dashed', 'throwableDetonated', 'barrelExploded'];
  coversEvery(FactId, facts);
  for (const [code, name] of facts.entries()) {
    assert.deepEqual([factId(name), factName(FactId[name])], [FactId[name], name]);
    assert.equal(decodedFact(code).kind, FactId[name], name);
  }
  assert.throws(() => decodedFact(facts.length), /unknown tag/);
  const rejections = ['skillCooldown', 'hookCapacity', 'drop', 'dropAmmo', 'reload', 'selectSlot', 'moveSlot', 'pickup', 'swap', 'interaction',
    'gateLocked', 'gateOccupied', 'gateContested', 'transit'];
  coversEvery(RejectionId, rejections);
  for (const [code, name] of rejections.entries()) {
    assert.deepEqual([rejectionId(name), rejectionName(RejectionId[name])], [RejectionId[name], name]);
    assert.equal(decodedFact(1, 0, code).reason.kind, RejectionId[name], name);
  }
  assert.throws(() => decodedFact(1, 0, rejections.length), /unknown tag/);
});

test('entity and body tick words map to the named simulation IDs in both directions', () => {
  const entities = ['actor', 'item', 'projectile', 'hook', 'gate', 'trap', 'station', 'prop', 'geometry', 'match', 'container', 'blood'];
  const bodies = new Set(['actor', 'item', 'prop', 'gate', 'geometry', 'container']), removed = 12, discontinuities = 15;
  coversEvery(EntityId, entities);
  const step = (at, ...row) => codec.decodeStep([0, 0, ...emptyChangesAndDiscovery.toSpliced(at, 1, 1, ...row), 0]).completed;
  for (const [code, name] of entities.entries()) {
    const kind = EntityId[name], w = new codec.Writer();
    assert.deepEqual([entityId(name), entityName(kind)], [kind, name]);
    w.entity({ kind, id: 0 });
    assert.deepEqual(w.words, [code, 0]);
    assert.deepEqual(step(removed, code, 0).changes.removed, [{ kind, id: 0 }]);
    // A body is one of six kinds; the frame store looks it up by a named key.
    if (bodies.has(name)) {
      assert.deepEqual(step(discontinuities, 0, code, 0, 0).discontinuities, [{ kind: 'placed', body: { kind, id: 0 } }]);
      assert.equal(codec.bodyKey({ kind, id: 3 }), `${name}:3`);
    } else {
      assert.throws(() => step(discontinuities, 0, code, 0, 0), /not a body/);
      assert.throws(() => w.body({ kind, id: 0 }), /unknown body/);
    }
  }
});
