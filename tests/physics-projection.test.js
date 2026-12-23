import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, setInput, step, snapshot, playerView, PHYSICS_VERSION } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { minimumReaderForMatch, MIN_SCHEMA, SCHEMA } from '../shared/recording.ts';
import { createMatch } from '../server/match.js';
import { createRoomService } from '../server/room-service.js';
import { openArea } from './helpers/arena.js';
import { identifyItems } from './helpers/item-identity.js';

const content = () => ({ ...structuredClone(contentById('content-7')), roster: { contestants: ['A'], gladiators: [] } });
const arena = () => ({ width: 600, height: 400, playableArea: openArea(600, 400, 100),
  obstacles: [], gates: [], hazards: [], spawns: [{ x: 100, y: 200 }], stations: [], chargers: [], sensors: [], items: [], traps: [], buildings: [], exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [] });

test('a moving loot body changes the body layer and leaves its item record alone', async () => {
  const game = await createGame(1, arena(), content());
  try {
    const me = game.players[0]; me.bot = false;
    me.inventory[0] = { kind: 'cell', charge: 100, instanceId: 'held', lineageId: 'held' };
    identifyItems(game);
    me.selectedSlot = 0;
    setInput(game, me.id, { seq: 1, drop: true }); step(game);
    const ground = () => snapshot(game).items, body = view => view.bodies.find(b => b.owner.kind === 'item');
    const first = playerView(game, me.id), before = ground();
    let view = first;
    for (let seq = 2; seq < 12 && isDeepStrictEqual(body(view), body(first)); seq++) {
      setInput(game, me.id, { seq }); step(game);
      view = playerView(game, me.id);
    }
    assert.ok(body(view).x !== body(first).x || body(view).y !== body(first).y, 'the dropped loot body moved');
    for (const items of [ground(), view.items]) assert.equal('x' in items[0], false);
    assert.deepEqual([ground(), view.items], [before, first.items], 'physical movement changes only the body layer');
  } finally { disposePhysics(game); }
});

test('real physics snapshot is detached and its public body is a closed display value', async () => {
  const game = await createGame(1, arena(), content());
  try {
    step(game);
    const frame = snapshot(game), own = frame.players[0], view = playerView(game, own.id);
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
  } finally { disposePhysics(game); }
});

test('an opponent\'s body is sent without its velocity, which its own player and a directed view are sent', async () => {
  const map = { ...arena(), spawns: [{ x: 100, y: 200 }, { x: 160, y: 200 }] };
  const game = await createGame(1, map, { ...content(), roster: { contestants: ['A', 'B'], gladiators: [] } });
  try {
    for (const p of game.players) p.bot = false;
    step(game);
    const [a, b] = game.players, moves = view => view.bodies.filter(body => body.owner.kind === 'actor')
      .map(({ owner, ...body }) => [owner.playerIdx, 'vx' in body, 'vy' in body]).sort(([x], [y]) => x - y);
    assert.deepEqual(moves(playerView(game, a.id)), [[0, true, true], [1, false, false]]);
    assert.deepEqual(moves(playerView(game, b.id)), [[0, false, false], [1, true, true]]);
    assert.deepEqual(moves(playerView(game, null)), [[0, true, true], [1, true, true]]);
  } finally { disposePhysics(game); }
});

test('physics recording floor is explicit and stamped by the room writer', async () => {
  assert.equal(SCHEMA, 51);
  // Lines with delta frames (#901) need a reader of at least schema 17; this build still reads from MIN_SCHEMA.
  assert.equal(minimumReaderForMatch(), SCHEMA);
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
    assert.equal(header.minSchema, SCHEMA);
    assert.equal(header.version, 'future-physics-rules');
  } finally { await service.close(); }
});
