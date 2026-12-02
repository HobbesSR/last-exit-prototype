import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, setInput, step, snapshot, playerView, PHYSICS_VERSION } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { POTENTIAL } from '../shared/simulation/visibility.ts';
import { minimumReaderForMatch, MIN_SCHEMA, SCHEMA } from '../shared/recording.ts';
import { createMatch } from '../server/match.js';
import { createRoomService } from '../server/room-service.js';
import { createLayerEncoder, settledLayer } from '../shared/frame-layers.ts';
import { authorizePresentation } from '../shared/simulation/physics-presentation.ts';
import { distance } from '../shared/vector.ts';
import { openArea } from './helpers/arena.js';
import { identifyItems } from './helpers/item-identity.js';

const content = () => ({ ...structuredClone(contentById('content-7')), roster: { contestants: ['A'], gladiators: [] } });
const arena = () => ({ width: 600, height: 400, playableArea: openArea(600, 400, 100),
  obstacles: [], gates: [], hazards: [], spawns: [{ x: 100, y: 200 }], stations: [], chargers: [], sensors: [], items: [], traps: [], buildings: [], exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [] });
const body = (id, x, y, shape = { kind: 'circle', radius: 5 }, extra = {}) => ({ id, owner: { kind: 'prop', propId: id }, kind: 'prop', shape, x, y, angle: 0.4, vx: 2, vy: -3, omega: 0.2, sleeping: false, generation: 4, ...extra });

test('published body grids cull distant cells and preserve frame order and authorization', () => {
  const at = { x: 0, y: 0 }, reach = 100, players = new Set([0, 2]), items = [{ id: 1 }];
  const actor = (id, x, playerIdx) => body(id, x, 0, undefined, { kind: 'actor', owner: { kind: 'actor', playerIdx } });
  const right = body(10, 105, 0, { kind: 'circle', radius: 6 });
  const left = body(20, -95, 0);
  const huge = body(30, -500, 0, { kind: 'circle', radius: 450 });
  const loot = body(40, 30, 0, undefined, { owner: { kind: 'item', itemId: 1 } });
  const own = actor(50, 0, 0), revealed = actor(60, 7000, 2), hidden = actor(70, 2, 1);
  const edge = body(80, 105, 0), diagonal = body(81, 75, 75);
  const orphan = body(82, 20, 0, undefined, { owner: { kind: 'item', itemId: 2 } });
  let shapeReads = 0, rangeCalls = 0;
  const distant = Array.from({ length: 128 }, (_, i) => body(100 + i, 1000 + i * 200, 0));
  const shape = distant[0].shape;
  Object.defineProperty(distant[0], 'shape', { get() { shapeReads++; return shape; } });
  const bodies = [right, edge, revealed, distant[0], left, hidden, own, huge, loot, diagonal, orphan, ...distant.slice(1)];
  const tethers = [{ id: 1, a: own.id, b: left.id }, { id: 2, a: own.id, b: hidden.id }, { id: 3, a: own.id, b: orphan.id }];
  const hookFlights = [{ id: 4, a: revealed.id, x: 10, y: 0 }, { id: 5, a: hidden.id, x: 10, y: 0 }, { id: 6, a: own.id, x: 100, y: 0 }];
  const inRange = p => { rangeCalls++; return distance(at, p) < reach + (p.radius ?? 0); };
  const query = list => authorizePresentation({ bodies: list, tethers, hookFlights }, at, players, items, reach, inRange);
  settledLayer(bodies);
  const expected = { bodies: [right, revealed, left, own, huge, loot], tethers: [tethers[0]], hookFlights: [hookFlights[0]] };
  for (let i = 0; i < 2; i++) {
    rangeCalls = 0;
    const view = query(bodies);
    assert.deepEqual(view, expected);
    assert.ok(rangeCalls < 12, 'range checks are limited to nearby cells and large bodies');
    assert.equal(shapeReads, 1, 'viewers share the grid for the published list');
  }
  const moved = { ...left, x: -5000 }, next = bodies.map(b => b === left ? moved : b);
  settledLayer(next);
  assert.deepEqual(query(next).bodies, expected.bodies.filter(b => b !== left));
  assert.deepEqual(query(bodies), expected, 'a later list does not change the historical grid');
  const mutable = [{ ...left }];
  assert.deepEqual(query(mutable).bodies, mutable);
  mutable[0].x = -5000;
  assert.deepEqual(query(mutable).bodies, [], 'a caller-owned list can move in place');
});

test('a moving loot body changes recorded and projected item layers without mutating gameplay during capture', async () => {
  const game = await createGame(1, arena(), content());
  try {
    const me = game.players[0]; me.bot = false;
    me.inventory[0] = { kind: 'cell', charge: 100, instanceId: 'held', lineageId: 'held' };
    identifyItems(game);
    me.selectedSlot = 0;
    setInput(game, me.id, { seq: 1, drop: true }); step(game);
    const encoder = createLayerEncoder(), initial = encoder.encode(playerView(game, snapshot(game), me.id));
    const before = snapshot(game).bodies.find(b => b.owner.kind === 'item');
    let moved, captured, projected;
    for (let seq = 2; seq < 12; seq++) {
      setInput(game, me.id, { seq }); step(game);
      captured = snapshot(game); projected = playerView(game, captured, me.id);
      moved = encoder.encode(projected);
      if (moved.bodies.changes?.set?.some(b => b.owner.kind === 'item')) break;
    }
    const now = captured.bodies.find(b => b.owner.kind === 'item');
    assert.ok(now.x !== before.x || now.y !== before.y, 'the dropped loot body moved');
    assert.equal('x' in captured.items[0], false);
    assert.equal('x' in projected.items[0], false);
    assert.equal(moved.items.k, initial.items.k);
    assert.equal(moved.items.changes.set, undefined, 'physical movement changes only the body layer');
  } finally { disposePhysics(game); }
});

test('real physics snapshot is detached and its public body is a closed display value', async () => {
  const game = await createGame(1, arena(), content());
  try {
    step(game);
    const frame = snapshot(game), own = frame.players[0], view = playerView(game, frame, own.id);
    assert.equal(frame.version, PHYSICS_VERSION);
    assert.equal(frame.physics, undefined);
    assert.equal(frame.bodies.some(b => b.kind === 'static'), false);
    assert.equal(frame.bodies.length, 1);
    assert.deepEqual(frame.bodies[0].owner, { kind: 'actor', playerIdx: own.playerIdx });
    assert.equal(view.physics, undefined);
    assert.equal(Object.hasOwn(view, 'physicsProfile'), false, 'a match constant, sent with the map');
    // The view is the recorded body less the angular velocity and sleep no client reads (#1131 stage 3).
    assert.deepEqual(view.bodies, frame.bodies.map(({ omega, sleeping, ...shown }) => shown));
    assert.deepEqual(view.tethers, []);
    // Body records are kept from frame to frame, so they are frozen: no frame can change another's (#1374).
    assert.throws(() => { frame.bodies[0].vx = 999; }, TypeError);
    assert.notEqual(snapshot(game).bodies[0].vx, 999);
  } finally { disposePhysics(game); }
});

test('projection gates actors, prop bounds, item associations and both tether endpoints from the stored frame', async () => {
  const game = await createGame(1, arena(), content());
  try {
    step(game);
    const frame = snapshot(game), own = frame.players[0];
    own.x = 100; own.y = 200;
    const near = { ...own, id: 'near', playerIdx: 1, x: 110, y: 200, status: 'active' };
    const far = { ...own, id: 'far', playerIdx: 2, x: POTENTIAL + 500, y: 200, status: 'active' };
    frame.players.push(near, far);
    // A frame's ground list is shared and frozen (22.1 "Frames"), so the scenario gets its own.
    frame.items = [...frame.items, { id: 'loot', x: 120, y: 200 }, { id: 'hidden-loot', x: POTENTIAL + 500, y: 200 }];
    const ownBody = { ...frame.bodies[0], x: 100, y: 200, vx: 7, generation: 8, secret: 'own-secret', shape: { ...frame.bodies[0].shape, backend: 'shape-secret' } };
    const nearBody = body('actor:near', 110, 200, undefined, { kind: 'actor', owner: { kind: 'actor', playerIdx: 1 }, pendingForce: 'private' });
    const farBody = body('actor:far', far.x, far.y, undefined, { kind: 'actor', owner: { kind: 'actor', playerIdx: 2 } });
    const edge = body('edge', POTENTIAL + 103, 200, { kind: 'circle', radius: 110 });
    const hidden = body('hidden', POTENTIAL + 130, 200, { kind: 'box', hx: 2, hy: 3 });
    const loot = body('item:loot', 120, 200, undefined, { owner: { kind: 'item', itemId: 'loot' } });
    const hiddenLoot = body('item:hidden-loot', POTENTIAL + 500, 200, undefined, { owner: { kind: 'item', itemId: 'hidden-loot' } });
    const orphan = body('item:orphan', 120, 200, undefined, { owner: { kind: 'item', itemId: 'orphan' } });
    frame.secretSetting = 'settings-secret';
    frame.bodies = [ownBody, nearBody, farBody, edge, hidden, loot, hiddenLoot, orphan];
    frame.tethers = [{ id: 'shown', a: ownBody.id, b: nearBody.id, anchor: 'private' }, { id: 'hidden', a: ownBody.id, b: farBody.id }, { id: 'orphan', a: ownBody.id, b: orphan.id }];
    const view = playerView(game, frame, own.id);
    assert.deepEqual(view.bodies.map(b => b.id), [ownBody.id, nearBody.id, edge.id, loot.id]);
    assert.deepEqual(view.tethers, [{ id: 'shown', a: ownBody.id, b: nearBody.id }]);
    assert.equal(view.bodies[0].vx, 7);
    assert.equal(view.bodies[0].generation, 8);
    const seenOpponent = view.bodies.find(b => b.id === nearBody.id);
    for (const key of ['omega', 'sleeping']) {
      for (const id of [near.id, null]) assert.equal(Object.hasOwn(playerView(game, frame, id).bodies.find(b => b.id === nearBody.id), key), false, `no view carries ${key}`);
      assert.equal(frame.bodies.find(b => b.id === nearBody.id)[key], nearBody[key], `recorded body retains ${key}`);
    }
    for (const key of ['vx', 'vy']) {
      assert.equal(Object.hasOwn(seenOpponent, key), false, `observed actor omits ${key}`);
      assert.equal(playerView(game, frame, near.id).bodies.find(b => b.id === nearBody.id)[key], nearBody[key], `own body retains ${key}`);
      assert.equal(playerView(game, frame, null).bodies.find(b => b.id === nearBody.id)[key], nearBody[key], `directed body retains ${key}`);
      assert.equal(frame.bodies.find(b => b.id === nearBody.id)[key], nearBody[key], `recorded body retains ${key}`);
    }
    assert.equal(view.physics, undefined);
    const wire = JSON.stringify(view);
    for (const secret of ['own-secret', 'shape-secret', 'private', 'settings-secret', 'actor:far', 'item:hidden-loot', 'item:orphan']) assert.equal(wire.includes(secret), false, secret);

    // Delayed projection reads the captured frame, never the live positions after it was captured.
    game.players[0].x = far.x; game.players[0].y = far.y;
    const delayed = playerView(game, frame, own.id);
    assert.deepEqual(delayed.bodies.map(b => b.id), view.bodies.map(b => b.id));
  } finally { disposePhysics(game); }
});

test('physics recording floor is explicit and stamped by the room writer', async () => {
  assert.equal(SCHEMA, 27);
  // Lines with delta frames (#901) need a reader of at least schema 17; this build still reads from MIN_SCHEMA.
  assert.equal(minimumReaderForMatch(), 20);
  assert.equal(MIN_SCHEMA, 10);
  let header;
  const service = createRoomService({ content, matchFactory: async (...args) => {
    const match = await createMatch(...args);
    // A future version must inherit the format floor through capability, without editing a version list.
    Object.defineProperty(match, 'version', { value: 'future-physics-rules' });
    return match;
  },
    replays: { start(h) { header = h; return { append() { return true; }, finish() { return {}; } }; } } });
  const created = service.makeRoom(1, false, undefined, arena()), room = service.rooms.get(created.id);
  try {
    await room.ready;
    const peer = service.connect({ deliver() { return true; }, close() {} });
    service.receive(peer, { type: 'join', room: room.id, ownerKey: room.ownerKey, role: 'contestant', name: 'Test' });
    service.receive(peer, { type: 'start' });
    assert.equal(header.schema, SCHEMA);
    assert.equal(header.minSchema, 20);
    assert.equal(header.version, 'future-physics-rules');
  } finally { await service.close(); }
});
