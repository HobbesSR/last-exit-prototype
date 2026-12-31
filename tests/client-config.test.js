import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createArenaServer } from '../server/index.js';
import { MATCHMAKING_COUNTDOWN_MS } from '../server/room-service.js';
import { WIRE_VERSION, MAX_ROOM_NAME, ROOM_SIZE_NAMES, isWebTransportOffer, isWebSocketOffer } from '../server/protocol.js';
import { listen } from './helpers/listen.js';
import { roomHarness, generatedMap } from './helpers/room-harness.js';
import { createGameRecord, joinGame } from '../shared/simulation.ts';
import { MAX_ARENA_SEED, MAX_PLAYER_NAME } from '../shared/simulation/rules.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { describeContent } from '../shared/presentation.ts';
import { GAME_ZONE_SIZE } from '../map/live.ts';

const injected = () => { const c = structuredClone(defaultContent()); c.id = 'config-content'; c.kits.pyromaniac.name = 'Guard'; return c; };

test('client configuration states each owner\'s values, the server\'s default content, and nothing of a room', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'last-exit-config-'));
  // Configuration and room names are served before either room needs a map.
  const pendingMap = new Promise(() => {});
  const server = await createArenaServer({ replayDir: dir, generateMap: () => pendingMap, content: injected, roomThreads: false, defaultSize: GAME_ZONE_SIZE });
  try {
    const base = await listen(server), post = name => fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seed: 9, name }) });
    const room = await (await post('Configured')).json();
    assert.equal(room.size, '24x12', 'a room that names no size opens at the server\'s default');
    const response = await fetch(base + '/api/client-config');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const config = await response.json();
    assert.deepEqual(config, {
      wireVersion: WIRE_VERSION, devTools: 'none',
      presentation: describeContent(injected(), GAME_ZONE_SIZE),
      seed: { min: 1, max: MAX_ARENA_SEED }, roomNameMaxLength: MAX_ROOM_NAME, playerNameMaxLength: MAX_PLAYER_NAME,
      sizes: ROOM_SIZE_NAMES, defaultSize: '24x12', matchmakingCountdownMs: MATCHMAKING_COUNTDOWN_MS, webTransport: null, webSocket: null,
    });
    assert.deepEqual(config.presentation, server.rooms.get(room.id).presentation, 'the form describes the room it opens by default');
    assert.notEqual(config.presentation.durationTicks, describeContent(injected()).durationTicks, 'whose match length follows its size');
    const text = JSON.stringify(config);
    assert.ok(!text.includes(room.id) && !text.includes(room.ownerKey), 'no room or credential');
    const transport = await fetch(base + '/api/transport');
    assert.equal(transport.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await transport.json(), { webTransport: null, webSocket: null });

    // Room names count code points, so astral characters fit 24 where the old UTF-16 limit allowed 12.
    const astral = n => '\u{1F680}'.repeat(n);
    assert.equal(astral(24).length, 48);
    assert.equal((await post(astral(24))).status, 201);
    const refused = await post(astral(25));
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /at most 24 characters/);
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

test('player names keep the 16-unit cut and each layer keeps its own default name', async () => {
  const h = roomHarness({ reuseMaps: true }), created = h.service.makeRoom(9, false, undefined, generatedMap(9)), room = h.service.rooms.get(created.id);
  try {
    const named = h.joined(room, { name: '\u{1F680}'.repeat(10) }), unnamed = h.joined(room, {}), blank = h.joined(room, { name: '   ' });
    const name = peer => room.seats.player(peer.session.playerId).name;
    assert.equal(name(named), '\u{1F680}'.repeat(8), 'sixteen UTF-16 code units');
    assert.equal(name(named).length, MAX_PLAYER_NAME);
    assert.deepEqual([name(unnamed), name(blank)], ['Player', 'Player'], 'the transport\'s default');
  } finally { await h.service.close(); }
  const s = createGameRecord(4217, generatedMap(), defaultContent());
  assert.equal(joinGame(s, 'direct')?.name, 'You', 'the simulation\'s own default');
});

test('the WebTransport offer is a port and a SHA-256 hex hash or null, and nothing else', () => {
  const hash = 'ab'.repeat(32);
  for (const good of [{ port: 4433, certificateHash: hash }, { port: 1, certificateHash: null }, { port: 65535, certificateHash: hash.toUpperCase() }])
    assert.equal(isWebTransportOffer(good), true, JSON.stringify(good));
  for (const bad of [null, {}, { port: 0, certificateHash: null }, { port: 65536, certificateHash: null }, { port: 4433.5, certificateHash: null },
    { port: '4433', certificateHash: null }, { port: 4433, certificateHash: 'ab' }, { port: 4433, certificateHash: 'zz'.repeat(32) },
    { port: 4433, certificateHash: null, url: 'x' }, { port: 4433 }])
    assert.equal(isWebTransportOffer(bad), false, JSON.stringify(bad));
});

test('the WebSocket offer is a port and a tls boolean, and nothing else', () => {
  for (const good of [{ port: 4434, tls: false }, { port: 1, tls: true }, { port: 65535, tls: false }])
    assert.equal(isWebSocketOffer(good), true, JSON.stringify(good));
  for (const bad of [null, {}, { port: 0, tls: false }, { port: 65536, tls: false }, { port: 4434.5, tls: false },
    { port: '4434', tls: false }, { port: 4434, tls: 'false' }, { port: 4434, tls: false, url: 'x' }, { port: 4434 }])
    assert.equal(isWebSocketOffer(bad), false, JSON.stringify(bad));
});
