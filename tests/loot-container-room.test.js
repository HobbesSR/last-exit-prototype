import test from 'node:test';
import { TargetId } from '../shared/enum-tables.ts';
import assert from 'node:assert/strict';
import { roomHarness, roomPolicyMap } from './helpers/room-harness.js';
import { wireCodec } from '../shared/wire-schema.ts';
import { WIRE_VERSION } from '../shared/protocol.ts';
import { createGame, disposePhysics, setInput, step, snapshot, playerView } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { targetOf } from '../shared/simulation/tick-boundary.ts';
import { matchSetup } from '../shared/simulation/tick-match.ts';
import { wireIds } from '../shared/simulation/wire-ids.ts';
import { sanitizeInput } from '../shared/simulation/input.ts';
import { openArea } from './helpers/arena.js';

// Loot containers reach players (#1468 slice 1): a room projects each one to the viewers in range as a body whose owner
// names its kind and whether it is open, never what it rolls; an open reaches the viewer; a nomination opens one.

const container = (id, x, y, kind = 'gun-case') => ({ id, x, y, kind, schedule: 'starter', labels: ['weapon'] });
const withContainers = seed => {
  const map = roomPolicyMap(seed);
  // Runner 0 spawns at (96, 96): one case a few steps away, one starred case on the far side of the map.
  map.containers = [container('near-case', 140, 96), container('far-case', 1400, 1300, 'starred-case')];
  return map;
};
const containerBodies = state => (state.bodies ?? []).filter(b => b.owner?.kind === 'container');

test('a room sends a container to the viewer in range, opens it for the viewer, and never sends its roll', async () => {
  const h = roomHarness({ fixtureMap: withContainers }), made = await h.room();
  try {
    const owner = h.joined(made, { ownerKey: made.ownerKey });
    const spectator = h.joined(made, { mode: 'spectator', ownerKey: made.ownerKey });
    h.wake(50);
    owner.send({ type: 'start' });
    for (let i = 0; i < 20; i++) h.wake(50);
    const states = () => owner.messages.filter(m => m.type === 'state' && m.state.phase === 'live');
    const before = containerBodies(states().at(-1).state);
    assert.deepEqual(before.map(b => [b.owner.containerId, b.owner.variant, b.owner.opened]), [[0, 'gun-case', false]], 'only the case in range, shut');
    assert.equal(before[0].shape.kind, 'box');
    owner.send({ type: 'input', seq: 1, interact: true });
    for (let i = 0; i < 6; i++) h.wake(50);
    const after = containerBodies(states().at(-1).state);
    assert.deepEqual(after.map(b => [b.owner.containerId, b.owner.opened]), [[0, true]], 'the viewer sees it open');
    const directed = spectator.messages.find(m => m.type === 'state');
    assert.ok(directed && containerBodies(directed.state).length === 2, 'the spectator sees both cases');
    // Clients see numeric indices and public appearance, never the source records or loot choices.
    for (const body of [...before, ...after, ...containerBodies(directed.state)]) {
      assert.deepEqual(Object.keys(body.owner).sort(), ['containerId', 'kind', 'opened', 'variant']);
    }
    for (const message of [...owner.rawMessages, ...spectator.rawMessages]) {
      const text = JSON.stringify(message);
      assert.ok(!/near-case|far-case|"starter"|"containers"/.test(text), `${message.type} reveals a container's record`);
    }
    // The binary codec carries the owner exactly.
    const message = owner.rawMessages.filter(m => m.type === 'state').at(-1);
    assert.deepEqual(wireCodec().decode(wireCodec().encode(message)), message);
    assert.equal(WIRE_VERSION, 33);
  } finally { await h.service.close(); }
});

const arena = containers => ({ width: 600, height: 400, playableArea: openArea(600, 400, 100), obstacles: [], gates: [], hazards: [],
  spawns: [{ x: 120, y: 200 }, { x: 500, y: 100 }], stations: [], chargers: [], sensors: [], items: [], traps: [], buildings: [],
  exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [], containers });
const content = () => ({ ...structuredClone(contentById('content-7')), roster: { contestants: ['A', 'B'], gladiators: [] }, discovery: false });

test('a nomination of a container maps through the boundary and opens it', async t => {
  const s = await createGame(17, arena([container('case-1', 160, 200), container('case-2', 400, 300)]), content());
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  const { ids } = matchSetup(s);
  assert.deepEqual(targetOf(ids, { kind: 'container', id: 1 }, wireIds()), { kind: TargetId.container, id: 1 });
  assert.equal(targetOf(ids, { kind: 'container', id: 2 }, wireIds()), null, 'a container the map lacks names nothing');
  assert.deepEqual(sanitizeInput({ seq: 1, interact: true, target: { kind: 'container', id: 0 } }, 1).target, { kind: 'container', id: 0 });
  assert.equal(sanitizeInput({ seq: 1, interact: true, target: { kind: 'container', id: -1 } }, 1).target.kind, 'unresolved');
  const [a] = s.players;
  setInput(s, a.id, { seq: 1, interact: true, target: { kind: 'container', id: 0 } });
  step(s);
  const view = playerView(s, snapshot(s), a.id);
  assert.deepEqual(containerBodies(view).map(b => [b.owner.containerId, b.owner.opened]), [[0, true], [1, false]]);
  assert.equal(JSON.stringify(view).includes('"roll"'), false);
});
