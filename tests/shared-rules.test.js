import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, snapshot, stateOf, step, setInput } from '../shared/simulation.ts';
import { actorRadius } from '../shared/simulation/actor-physics.ts';
import { contentById, contentReach, defaultContent } from '../shared/simulation/content.ts';
import { reachLimit } from '../shared/config/reach.ts';
import { nearbyGate } from '../shared/gate-query.ts';
import { canOccupy } from '../shared/movement.ts';
import { setDoor } from '../shared/simulation/doors.ts';
import { sightOf } from '../shared/simulation/sight-runtime.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics, nextSeq } from './helpers/scenario.js';

const gate = (id, x, y, extra = {}) => ({ id, x, y, w: 26, h: 54, open: false, locked: false, kind: 'door', ...extra });
const area = (gates, obstacles = []) => ({ width: 4000, height: 4000, obstacles, gates });
const any = () => true;
const { reaches: REACHES, respawn: RESPAWN } = defaultContent();
const GATE_REACH = contentReach(defaultContent(), 'gate', 'contestant');
const RESPAWN_HAZARD_MARGIN = RESPAWN.hazardMargin, RESPAWN_CLEARANCE_RADIUS = RESPAWN.clearance;

test('a gate is reachable strictly inside the reach, with only itself ignored for sight', () => {
  const at = { x: 1000, y: 1000 };
  for (const [offset, found] of [[GATE_REACH - 0.001, true], [GATE_REACH, false], [GATE_REACH + 0.001, false]]) {
    const map = area([gate('g', 1000 + offset, 1000)]);
    assert.equal(nearbyGate(map, at, { accepts: any, order: 'nearest', reach: GATE_REACH })?.id, found ? 'g' : undefined, `offset ${offset}`);
    assert.equal(nearbyGate(map, at, { accepts: any, order: 'map', reach: GATE_REACH })?.id, found ? 'g' : undefined, `offset ${offset}`);
  }
  const walled = area([gate('g', 1070, 1000)], [{ id: 'wall', x: 1030, y: 950, w: 10, h: 100 }]);
  assert.equal(nearbyGate(walled, at, { accepts: any, order: 'nearest', reach: GATE_REACH }), undefined, 'a wall blocks the line');
  const behind = area([gate('far', 1080, 1000), gate('near', 1040, 1000, { w: 10, h: 100 })]);
  assert.equal(nearbyGate(behind, at, { accepts: g => g.id === 'far', order: 'nearest', reach: GATE_REACH }), undefined, 'another closed gate blocks the line');
  behind.gates[1].open = true;
  assert.equal(nearbyGate(behind, at, { accepts: g => g.id === 'far', order: 'nearest', reach: GATE_REACH })?.id, 'far', 'an open one does not');
});

test('nearest keeps map order among equal distances; map order takes the first qualifying gate', () => {
  const at = { x: 1000, y: 1000 };
  const gates = [gate('far', 1000, 1070), gate('east', 1040, 1000), gate('west', 960, 1000)];
  const map = area(gates);
  assert.equal(nearbyGate(map, at, { accepts: any, order: 'nearest', reach: GATE_REACH }).id, 'east');
  assert.equal(nearbyGate(map, at, { accepts: any, order: 'map', reach: GATE_REACH }).id, 'far');
  assert.deepEqual(map.gates.map(g => g.id), ['far', 'east', 'west'], 'the gate array is not sorted in place');
  assert.equal(nearbyGate(map, at, { accepts: any, order: 'nearest', reach: GATE_REACH }), gates[1], 'the original gate, not a copy');
  map.gates = [...gates].reverse();
  assert.equal(nearbyGate(map, at, { accepts: any, order: 'nearest', reach: GATE_REACH }).id, 'west');
  assert.equal(nearbyGate(map, at, { accepts: g => g.kind === 'door' && g.id !== 'west', order: 'map', reach: GATE_REACH }).id, 'east');
});

// On the shipped content and its engine (#920): one player of `role` on open ground with everything else far off,
// all played by the test. The engine pins the map's gates and obstacles at creation, so each case builds its own.
const y = 576;
async function arena({ gates = [], obstacles = [], stations = [], role = 'contestant', content = defaultContent() } = {}) {
  const { map } = openField(4000, { gates, obstacles, stations });
  const at = { x: 3000, y }, park = [{ x: 200, y: 200 }, { x: 200, y: 900 }];
  const actors = role === 'contestant'
    ? [{ role: 'contestant', bot: false, ...at }, { role: 'contestant', bot: false, ...park[0] }, { role: 'gladiator', bot: false, ...park[1] }]
    : [{ role: 'gladiator', bot: false, ...at }, { role: 'contestant', bot: false, ...park[0] }, { role: 'contestant', bot: false, ...park[1] }];
  const { s, players } = await stagePhysics(map, { content, actors });
  for (const q of s.players) q.input = {};
  return { s, p: players[0] };
}
const press = (s, p, values) => { setInput(s, p.id, { seq: nextSeq(s, p), ...values }); step(s); };
const dispose = async (made, body) => { try { await body(made); } finally { disposePhysics(made.s); } };

test('an edge basis lets the core reach a door from beyond the centre reach (#1982 step 3c)', async () => {
  // A door 90 from the contestant's centre: past the shipped 85, inside 85 + 12 (its hurt radius) from its edge.
  for (const [basis, opens] of [['centre', false], ['edge', true]]) {
    const shipped = defaultContent(), content = { ...shipped, reaches: { ...shipped.reaches, basis } };
    await dispose(await arena({ gates: [gate('door', 3090, y)], content }), ({ s, p }) => {
      press(s, p, { interact: true });
      assert.equal(stateOf(s).gates[0].open, opens, basis);
    });
  }
});

test('the nearest gate takes the interaction even when it cannot be used', async () => {
  await dispose(await arena({ gates: [gate('locked', 3040, y, { locked: true }), gate('free', 3060, y)] }), ({ s, p }) => {
    press(s, p, { interact: true });
    assert.deepEqual(stateOf(s).gates.map(g => g.open), [false, false], 'a locked keyless door does not fall through to the next');
  });
  await dispose(await arena({ gates: [gate('old', 3040, y, { kind: 'gate', locked: undefined })] }), ({ s, p }) => {
    press(s, p, { interact: true });
    assert.equal(stateOf(s).gates[0].open, false, 'a non-door gate without a lock flag is locked');
  });
});

// The door state has two owners. The game's sight and its gate records (`doors.ts`) are the arrangement a match starts
// from, and `setDoor` writes both; a started match keeps its own, which `stateOf` and the frame read (27.2 "Test API").
test('setDoor keeps the setup records and sight masks in sync', async () => {
  const unflagged = gate('old', 3040, y, { kind: 'gate' });
  delete unflagged.locked;
  await dispose(await arena({ gates: [unflagged, gate('free', 3100, y)] }), ({ s }) => {
    // The game before its first step: the rules that arrange it write the sight and the records together.
    const sight = sightOf(s), gates = s.map.gates;
    const core = () => gates.map((_, i) => sight.readGate(s.map, i));
    const mirror = () => gates.map(g => ({ open: g.open, locked: g.locked == null ? 0 : g.locked ? 1 : 2 }));
    assert.deepEqual(core(), mirror(), 'the core takes the records\' state when the game is made');
    assert.throws(() => { gates[1].open = true; }, TypeError, 'direct writes cannot bypass setDoor');
    setDoor(s, 1, { open: true, locked: true });
    assert.deepEqual(core(), mirror(), 'setDoor updates both');
    assert.deepEqual([gates[1].open, gates[1].locked], [true, true]);
    setDoor(s, 1, { open: false, locked: undefined });
    assert.deepEqual(core(), mirror(), 'an undefined field leaves that field on both sides');
    assert.equal(gates[1].locked, true);
    // lineClear ignoring a closed door holds it open for that query only.
    const west = { x: 3070, y }, east = { x: 3130, y };
    assert.equal(sight.lineClear(s.map, west, east), false, 'the closed door blocks the line');
    assert.equal(sight.lineClear(s.map, west, east, gates[1].id), true, 'ignored, it does not');
    assert.deepEqual(core(), mirror(), 'and the core keeps it closed afterwards');
    assert.equal(sight.lineClear(s.map, west, east), false);
  });
});

test('a started match keeps the doors\' state in the core, and the frame follows it (#1214 stage 6a)', async () => {
  const unflagged = gate('old', 3040, y, { kind: 'gate' });
  delete unflagged.locked;
  await dispose(await arena({ gates: [unflagged, gate('free', 3100, y)] }), ({ s, p }) => {
    // The game's records are the start's; what the match did is read through `stateOf` and the frame.
    const records = s.map.gates.map(g => ({ open: g.open, locked: g.locked }));
    const core = () => stateOf(s).gates.map(g => ({ open: g.open, locked: g.locked }));
    const framed = () => snapshot(s).gates.map(g => ({ open: g.open, locked: g.locked }));
    p.keys = 1; press(s, p, { interact: true });
    assert.deepEqual(core().map(g => g.open), [true, false], 'an interaction reaches the core');
    assert.deepEqual(framed(), core(), 'and the frame');
    assert.deepEqual(s.map.gates.map(g => g.open), records.map(g => g.open), 'the records are the start\'s: the match does not write them');
    assert.deepEqual(core()[0], { open: true, locked: false }, 'a key opens the gate that carried no lock flag, and the core holds its lock as a boolean');
    assert.deepEqual(snapshot(s).gates.map(g => g.gateIdx), [0, 1], 'the frame names each gate by its slot');
  });
});

// Since content-24 a gladiator picks a station and travels for a time (gladiator-station.test.js).
test('before content-24, a rail station carries a gladiator at once when in reach', async () => {
  await dispose(await arena({ stations: [{ id: 'clear', x: 3000, y }, { id: 'far', x: 1800, y }], role: 'gladiator', content: contentById('content-23') }), ({ s, p }) => {
    press(s, p, { interact: true });
    assert.deepEqual([now(s, p).x, Math.round(now(s, p).y)], [1800, y], 'carries the gladiator to the destination station');
  });
});

test('closing a door is refused while an active body overlaps it, at each body radius', async () => {
  for (const role of ['contestant', 'gladiator']) {
    for (const closes of [true, false]) {
      const door = gate('door', 3040, y, { open: true });
      await dispose(await arena({ gates: [door] }), ({ s, p }) => {
        const other = s.players.find(q => q !== p && q.role === role), radius = actorRadius(s, other);
        // The door box spans x 3027..3053; stand the other body to its right, just clear of it or just inside.
        // The engine's own occupancy query counts touching as inside, so the clear body stands off by a hair.
        const gap = closes ? radius + 0.01 : radius - 0.01;
        Object.assign(other, { x: 3053 + gap, y, status: 'active' });
        press(s, p, { interact: true });
        assert.equal(stateOf(s).gates[0].open, !closes, `${role} at ${gap}`);
      });
    }
  }
  await dispose(await arena({ gates: [gate('door', 3040, y, { open: true })] }), ({ s, p }) => {
    const g = s.players.find(q => q.role === 'gladiator');
    Object.assign(g, { x: 3060, y, status: 'respawning', respawnAt: s.tick + 1000 });
    press(s, p, { interact: true });
    assert.equal(stateOf(s).gates[0].open, false, 'only active players block');
  });
});

test('respawn needs the 25-unit clearance, not the gladiator body', async () => {
  for (const [gap, returns] of [[24, false], [26, true]]) {
    const station = { id: 'st', x: 1600, y };
    await dispose(await arena({ stations: [station], obstacles: [{ id: 'crowd', x: station.x + gap, y: y - 50, w: 20, h: 100 }] }), ({ s }) => {
      const g = s.players.find(q => q.role === 'gladiator');
      assert.ok(station.x > s.hazardX + RESPAWN_HAZARD_MARGIN);
      assert.equal(canOccupy(s.map, station.x, station.y, actorRadius(s, g)), true);
      assert.equal(canOccupy(s.map, station.x, station.y, RESPAWN_CLEARANCE_RADIUS), returns);
      Object.assign(g, { status: 'respawning', respawnAt: s.tick + 1 });
      step(s);
      assert.equal(now(s, g).status, returns ? 'active' : 'respawning', `gap ${gap}`);
    });
  }
});

test('a reach limit is the reach from centres and grows by the radii from edges', () => {
  assert.deepEqual([REACHES.basis, REACHES.gate, REACHES.melee], ['centre', 85, 86], 'the shipped set plays from centres');
  assert.equal(reachLimit(86, 'centre', 12, 23), 86);
  assert.equal(reachLimit(86, 'edge', 12, 23), 121);
  assert.equal(reachLimit(45, 'edge', 12), 57);
  const content = defaultContent(), edge = { actorPhysics: content.actorPhysics, reaches: { ...content.reaches, basis: 'edge' } };
  assert.equal(contentReach(content, 'melee', 'gladiator', 'contestant'), 86);
  assert.equal(contentReach(edge, 'melee', 'gladiator', 'contestant'), 86 + 23 + 12, 'both hurt radii');
  assert.equal(contentReach(edge, 'pickup', 'contestant'), 45 + 12, 'only the actor, which has a point to reach');
  assert.equal(nearbyGate(area([gate('g', 1000 + 90, 1000)]), { x: 1000, y: 1000 }, { accepts: any, order: 'map', reach: contentReach(edge, 'gate', 'contestant') })?.id, 'g', 'a gate 90 away is within 85 + 12');
});
