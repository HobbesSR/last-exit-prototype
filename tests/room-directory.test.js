import { itemLabel } from '../shared/item-instances.ts';
import { wholeMap } from '../shared/simulation/state.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomDirectory, MAX_ROOMS } from '../server/room-directory.js';
import { host } from './helpers/room-hosts.js';
import { until } from './helpers/until.js';
import { roomName, MAX_ROOM_NAME } from '../server/protocol.js';
import { roomHarness, generatedMap, roomPolicyMap } from './helpers/room-harness.js';
import { readArena } from '../tools/room-arena.mjs';
import { JSON_STATE_REFUSED, STALE_CLIENT_REASON, WIRE_VERSION } from '../shared/protocol.ts';

test('a room summary is plain public data: kind, phase, size, players and open places by role', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap });
  try {
    const player = h.peer(); player.send({ type: 'match', role: 'gladiator', name: 'G' });
    const room = player.session.room; await room.ready;
    const [summary] = h.service.summaries();
    assert.deepEqual(JSON.parse(JSON.stringify(summary)), summary, 'survives the wire unchanged');
    assert.equal(summary.id, room.id); assert.equal(summary.name, null); assert.equal(summary.kind, 'matchmade'); assert.equal(summary.phase, 'lobby');
    assert.equal(summary.size, '12x6'); assert.equal(summary.createdAt, room.createdAt);
    assert.deepEqual(summary.players, { contestant: 0, gladiator: 1 });
    assert.deepEqual(summary.open, { contestant: room.match.capacity('contestant'), gladiator: room.match.capacity('gladiator') - 1 });
    assert.ok(!JSON.stringify(summary).includes(room.ownerKey), 'never the owner key');
  } finally { await h.service.close(); }
});

test('everyone sees named and matchmade rooms not yet started; unnamed private and live rooms only when dev tools admit everyone', async () => {
  for (const devTools of ['none', 'owner', 'all']) {
    // The unnamed room only exercises listing policy. The other two go live.
    const pendingMap = new Promise(() => {});
    const h = roomHarness({ devTools, fixtureMap: roomPolicyMap, generateMap: seed => seed === 9 ? roomPolicyMap(seed) : pendingMap });
    try {
      const priv = h.directory.createRoom(10), named = await h.created(9, false, undefined, 'Night shift');
      const player = h.peer(); player.send({ type: 'match' });
      const matchmade = player.session.room; await matchmade.ready;
      const listed = () => h.directory.list().map(room => room.id).sort();
      assert.deepEqual(listed(), (devTools === 'all' ? [priv.id, named.id, matchmade.id] : [named.id, matchmade.id]).sort(), devTools);
      assert.equal(h.directory.list().find(room => room.id === named.id).name, 'Night shift');
      h.wake(0, 15000); assert.equal(matchmade.started, true);
      const owner = h.joined(named, { ownerKey: named.ownerKey }); owner.send({ type: 'start' }); assert.equal(named.started, true);
      assert.deepEqual(listed(), devTools === 'all' ? [priv.id, named.id, matchmade.id].sort() : [], `${devTools}: live`);
      if (devTools === 'all') assert.equal(h.directory.list().find(room => room.id === matchmade.id).phase, 'live');
      h.service.disconnect(player.session); h.wake(0); h.wake(0, 30000); assert.equal(matchmade.finished, true);
      assert.ok(!listed().includes(matchmade.id), `${devTools}: a finished room leaves the list`);
    } finally { await h.service.close(); }
  }
});

test('a room name is trimmed text of at most 24 characters, unique among open rooms whatever its case', async () => {
  assert.equal(MAX_ROOM_NAME, 24);
  assert.equal(roomName({}), null); assert.equal(roomName({ name: '  ' }), null);
  assert.equal(roomName({ name: '  Night   shift ' }), 'Night shift');
  assert.equal(roomName({ name: 'x'.repeat(24) }), 'x'.repeat(24)); assert.equal(roomName({ name: 'x'.repeat(25) }), false);
  assert.equal(roomName({ name: 7 }), false); assert.equal(roomName({ name: 'a\u0000b' }), false);
  const h = roomHarness({ fixtureMap: roomPolicyMap });
  try {
    const first = await h.created(9, false, undefined, 'Night shift');
    assert.equal(h.directory.nameTaken('NIGHT SHIFT'), true);
    assert.equal(h.directory.createRoom(9, false, undefined, 'night shift'), null, 'taken while the first is open');
    const owner = h.joined(first, { ownerKey: first.ownerKey }); owner.send({ type: 'start' }); owner.send({ type: 'finish' });
    assert.equal(first.finished, true);
    assert.ok(await h.created(9, false, undefined, 'night shift'), 'free once that room has finished');
  } finally { await h.service.close(); }
});

test('matchmaking fills one room until no place is open, then makes another', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap });
  try {
    const first = h.peer(); first.send({ type: 'match' });
    const room = first.session.room; await room.ready;
    const places = room.match.capacity('contestant') + room.match.capacity('gladiator');
    for (let i = 1; i < places; i++) { const p = h.peer(); p.send({ type: 'match', role: 'gladiator' }); assert.equal(p.session.room, room); }
    assert.deepEqual(h.service.summaries()[0].open, { contestant: 0, gladiator: 0 });
    const overflow = h.peer(); overflow.send({ type: 'match' });
    assert.ok(overflow.session.room); assert.notEqual(overflow.session.room, room);
    assert.equal(h.directory.match(), overflow.session.room.id, 'the answer is a room id');
  } finally { await h.service.close(); }
});

test('threaded matchmaking reserves the last seat before the worker replies', async () => {
  const h = await host(true);
  const maps = Promise.withResolvers();
  try {
    const directory = createRoomDirectory({ host: h.service, generateMap: () => maps.promise });
    const room = directory.createRoom(9, true);
    const [empty] = directory.list();
    const capacity = empty.open.contestant + empty.open.gladiator;
    const seated = Array.from({ length: capacity - 1 }, () => h.join(room));
    await until(() => seated.every(p => p.session.playerId), 'all but one seat admitted');
    const [lobby] = directory.list();
    assert.equal(lobby.open.contestant + lobby.open.gladiator, 1);

    // Stay in this turn until both routes are fixed. Only the reservation can close the lobby.
    const first = h.peer(), second = h.peer();
    directory.receive(first.session, { type: 'match' });
    assert.equal(first.session.roomId, room.id);
    const reserved = directory.list().find(summary => summary.id === room.id);
    assert.deepEqual(reserved?.open, { contestant: 0, gladiator: 0 });
    directory.receive(second.session, { type: 'match' });
    assert.equal(first.session.playerId, null);
    assert.equal(second.session.playerId, null);
    const other = directory.list().find(summary => summary.id !== room.id);
    assert.ok(other);
    assert.equal(second.session.roomId, other.id);
    assert.equal(other.open.contestant + other.open.gladiator, capacity - 1);

    await until(() => first.session.playerId && second.session.playerId, 'both matchmaking admissions');
    for (const [peer, expected] of [[first, room.id], [second, other.id]]) {
      assert.equal(peer.welcome().room, expected);
      assert.equal(peer.welcome().id, peer.session.playerId);
      assert.equal(peer.welcome().ready, false);
    }
  } finally {
    // Close both rooms first so their threads discard the held result before packing it.
    try { await h.finish(); } finally { maps.resolve(); }
  }
  assert.deepEqual(h.errors, []);
});

test(`the directory holds at most ${MAX_ROOMS} rooms, and a finished one frees its place`, async () => {
  // Pending rooms count against capacity. Only the room that starts and finishes needs a match.
  const pendingMap = Promise.withResolvers();
  const h = roomHarness({ generateMap: seed => seed === 9 ? roomPolicyMap(seed) : pendingMap.promise });
  try {
    const rooms = [h.directory.createRoom(9)];
    for (let i = 1; i < MAX_ROOMS; i++) rooms.push(h.directory.createRoom(10));
    await rooms[0].ready;
    assert.ok(rooms.every(Boolean)); assert.equal(h.directory.hasCapacity(), false); assert.equal(h.directory.createRoom(9), null);
    const refused = h.peer(); refused.send({ type: 'match' });
    assert.match(refused.messages.at(-1).message, /All arena slots are occupied/);
    const owner = h.joined(rooms[0], { ownerKey: rooms[0].ownerKey }); owner.send({ type: 'start' }); owner.send({ type: 'finish' });
    assert.ok(h.directory.createRoom(10));
  } finally {
    await h.service.close();
    pendingMap.resolve();
  }
});

test('a matchmaking request the server will not serve is answered, and makes no room', async () => {
  const pendingMap = new Promise(() => {});
  for (const devTools of ['none', 'owner', 'all']) {
    const h = roomHarness({ devTools, generateMap: () => pendingMap });
    try {
      // A stale page is told to reload, and JSON state needs dev tools, which only `all` grants a matchmade
      // join: it holds no owner key (24, State encoding).
      const stale = h.peer(); stale.send({ type: 'match', wireVersion: WIRE_VERSION - 1 });
      assert.equal(stale.messages.at(-1)?.message, STALE_CLIENT_REASON);
      const json = h.peer(); json.send({ type: 'match', wireVersion: WIRE_VERSION, stateEncoding: 'json' });
      if (devTools === 'all') {
        assert.equal(json.messages.find(m => m.type === 'welcome')?.stateEncoding, 'json', `${devTools}: granted`);
      } else {
        assert.deepEqual(json.messages.map(m => m.message), [JSON_STATE_REFUSED], `${devTools}: refused`);
        assert.deepEqual(h.service.summaries(), [], `${devTools}: no room was made for a refused request`);
      }
    } finally { await h.service.close(); }
  }
});

test('rooms that reuse a generated map each hold their own copy of it', async () => {
  const h = roomHarness({ reuseMaps: true });
  try {
    const first = await h.created(9), second = await h.created(9), pooled = await h.created();
    assert.equal(pooled.seed, 9, 'an unseeded room takes the reused map with its own seed');
    // The pregenerated arena, which tests/slow/room-arena keeps equal to inline generation (#849).
    // The match adds the physics props to its map, loads map weapons to one magazine when reloading is enabled,
    // and makes its obstacles read-only.
    const bare = game => { const { physicsProps, ...rest } = wholeMap(game);
      return { ...rest, items: rest.items.map(({ ammo: _ammo, ...item }) => ({ ...item, id: itemLabel(game, item.id) })) }; };
    // The arena's own props (region-placed barrels since types-72) are compared with generation below, whole.
    const arena = readArena().map, { physicsProps: _props, ...inline } = arena;
    const games = [first, second, pooled].map(room => room.game), maps = games.map(game => game.map);
    assert.deepEqual(bare(games[0]), inline, 'the map inline generation would have made');
    assert.equal(new Set(maps).size, 3);
    maps[0].spawns[0].x += 1; // the obstacles are read-only in a match, so the spawns are what one room can change
    assert.deepEqual(bare(games[1]), inline); assert.deepEqual(bare(games[2]), inline);
    assert.deepEqual(bare((await h.created(9)).game), inline, 'nor what later rooms are given');
    assert.deepEqual(generatedMap(), arena);
  } finally { await h.service.close(); }
});
