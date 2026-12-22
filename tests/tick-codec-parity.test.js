import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { EntityId, CarriedId, KitId, ObservationId, TargetId, carriedId, carriedName, entityId, entityName, kitId, kitName, observationId, observationName,
  targetId, targetName } from '../shared/enum-tables.ts';
import { inboundOfRecorded, recordedInbound } from '../shared/simulation/tick-record.ts';
import { CORE_ADAPTER_VERSION } from '../shared/core.ts';
import { TRUNK_LOOT_RADIUS, TRUNK_MARKER_OFFSET, TRUNK_SPILL_OFFSET } from '../shared/map/trunk.ts';
import { createGame, disposePhysics, playerView, snapshot, step } from '../shared/simulation.ts';
import { currentViews } from '../shared/simulation/tick.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { EFFECT_LIFE, PROJECTOR_CAPACITY_RATIO } from '../shared/simulation/rules.ts';
import { SLOT_COUNT, bodyKey, emptyInput } from '../shared/simulation/tick-codec.ts';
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

test('the TypeScript and Rust adapter versions and slot counts agree', () => {
  const version = read('rust/core/src/lib.rs').match(/pub const ADAPTER_VERSION:\s*u32\s*=\s*(\d+)\s*;/);
  assert.equal(CORE_ADAPTER_VERSION, Number(version[1]));
  const slots = read('rust/core/src/tick/inventory.rs').match(/pub const SLOT_COUNT:\s*usize\s*=\s*(\d+)\s*;/);
  assert.equal(SLOT_COUNT, Number(slots[1]));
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

test('a live match gives its bot traces in the shape the diagnostics read', async () => {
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
    match = createTickMatch(s);
    match.step();
    const traces = match.botTraces();
    assert.equal(traces.length, 2);
    for (const trace of traces) {
      for (const at of [trace.pos, trace.target, trace.leg, trace.waypoint, trace.steered, trace.movement, ...trace.route]) assert.ok(Number.isFinite(at.x) && Number.isFinite(at.y));
      assert.ok(Number.isInteger(trace.routeGen) && trace.routeGen >= 0);
      assert.equal(typeof trace.goalKind, 'string');
      assert.ok(trace.routeStatus === null || typeof trace.routeStatus === 'string');
    }
    assert.deepEqual(match.botRoute(s.players[0].id), traces[0].route);
  } finally {
    match?.dispose();
    disposePhysics(s);
  }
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

// A recording names what the core numbers (docs/26), so these names are its format: the numbers come from the core.

/** Every member of a vocabulary is here, so one added to the core must be given a saved name. */
const coversEvery = (ids, names) => assert.deepEqual(Object.keys(ids).sort(), names.toSorted());

test('kits and saved join names agree in both directions', () => {
  const ids = { playerOfActor: new Map([[0, 'g']]), actorOfPlayer: new Map([['g', 0]]) };
  const kits = ['warden', 'specter', 'striker', 'hook'];
  coversEvery(KitId, kits);
  for (const name of kits) {
    const id = KitId[name];
    assert.deepEqual([kitId(name), kitName(id)], [id, name]);
    const inbound = [{ kind: 'observation', observation: { kind: ObservationId.join, actor: 0, kit: id, botLabel: null } }];
    const saved = [{ type: 'observation', kind: 'join', id: 'g', kit: name }];
    assert.deepEqual(recordedInbound(ids, inbound), saved);
    assert.deepEqual(inboundOfRecorded(ids, saved), inbound);
  }
  assert.throws(() => kitId('constructor'), RangeError);
});

test('inbound rows and saved row names agree in both directions', () => {
  const ids = { playerOfActor: new Map([[0, 'c']]), actorOfPlayer: new Map([['c', 0]]), stations: [{ id: 's' }], gateIds: ['d'], gateIndex: new Map([['d', 0]]),
    containerIds: ['b'], containerIndex: new Map([['b', 0]]), propLabels: [], propNumber: new Map() };
  const at = [3, 4], here = { kind: EntityId.actor, id: 0 };
  const observations = [['viewLag', { actor: 0, ticks: 2 }, { id: 'c', ticks: 2 }], ['inputLead', { actor: 0, ticks: 2 }, { id: 'c', ticks: 2 }], ['join', { actor: 0, kit: null, botLabel: null }, { id: 'c' }],
    ['leave', { actor: 0 }, { id: 'c' }], ['teleport', { body: here, to: at }, { body: 'actor:c', x: 3, y: 4 }], ['arrive', { actor: 0, at, aim: 1 }], ['depart', { actor: 0 }]];
  coversEvery(ObservationId, observations.map(([name]) => name));
  for (const [name, fields, saved] of observations) {
    const kind = ObservationId[name], row = { kind: 'observation', observation: { kind, ...fields } };
    assert.deepEqual([observationId(name), observationName(kind)], [kind, name]);
    if (!saved) { assert.throws(() => recordedInbound(ids, [row]), new RegExp(`never records an ${name}`)); continue; }
    assert.deepEqual(recordedInbound(ids, [row]), [{ type: 'observation', kind: name, ...saved }]);
    assert.deepEqual(inboundOfRecorded(ids, [{ type: 'observation', kind: name, ...saved }]), [row]);
  }
  const carriedRows = [['impulse', { body: here, impulse: at }, { body: 'actor:c', x: 3, y: 4 }], ['killReward', { actor: 0 }, { id: 'c' }],
    ['gateObserved', { actor: 0, gate: 0, open: true, locked: false }, { id: 'c', gate: 'd', open: true, locked: false }]];
  coversEvery(CarriedId, carriedRows.map(([name]) => name));
  for (const [name, fields, saved] of carriedRows) {
    const kind = CarriedId[name], row = { kind: 'carried', carried: { kind, ...fields } };
    assert.deepEqual([carriedId(name), carriedName(kind)], [kind, name]);
    assert.deepEqual(recordedInbound(ids, [row]), [{ type: 'carried', kind: name, ...saved }]);
  }
  const targets = [['extraction'], ['station', 's'], ['gate', 'd'], ['item', 0], ['unresolved'], ['container', 'b']];
  coversEvery(TargetId, targets.map(([name]) => name));
  for (const [name, saved] of targets) {
    const kind = TargetId[name], target = saved === undefined ? { kind } : { kind, id: 0 };
    assert.deepEqual([targetId(name), targetName(kind)], [kind, name]);
    const row = { kind: 'command', command: { actor: 0, source: 'player', tick: 1, seq: 1, input: { ...emptyInput(), target } } };
    const recorded = recordedInbound(ids, [row]);
    assert.deepEqual(recorded[0].input, { target: saved === undefined ? { kind: name } : { kind: name, id: saved } });
    assert.deepEqual(inboundOfRecorded(ids, recorded), [row]);
  }
  assert.throws(() => targetId('door'), RangeError);
  const saved = target => [{ type: 'command', id: 'c', source: 'player', tick: 1, seq: 1, input: { target } }];
  for (const target of [{ kind: 'gate' }, { kind: 'station' }, { kind: 'container' }, { kind: 'door' }])
    assert.throws(() => inboundOfRecorded(ids, saved(target)), RangeError, `a saved ${target.kind} target needs a known kind and ID`);
});

test('entities keep the names recordings and body keys use', () => {
  coversEvery(EntityId, ['actor', 'item', 'projectile', 'hook', 'gate', 'trap', 'station', 'prop', 'geometry', 'match', 'container', 'blood']);
  for (const [name, kind] of Object.entries(EntityId)) assert.deepEqual([entityId(name), entityName(kind), bodyKey({ kind, id: 3 })], [kind, name, `${name}:3`]);
});
