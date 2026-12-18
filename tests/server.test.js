import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createArenaServer, EMPTY_ROOM_GRACE_MS } from '../server/index.js';
import { WIRE_VERSION } from '../server/protocol.js';
import { VERSION, PHYSICS_VERSION } from '../shared/simulation/rules.ts';
import { MAX_INPUT_LEAD_TICKS } from '../shared/simulation/input.ts';
import { listen } from './helpers/listen.js';
import { until } from './helpers/until.js';
import { attachTestEdge, next, open, createRoom, readSocketMessage } from './helpers/arena-socket.js';
import { createLayerDecoder } from '../shared/frame-layers.ts';
import { generatedMap, reusedMap } from './helpers/room-harness.js';
import { archiveText, readArchive, storedDigest } from './helpers/recordings.js';
import { wireIds } from '../shared/simulation/wire-ids.ts';
import { ITEM_FIELDS, WIRE_ID_FIELDS } from '../shared/simulation/projection-contract.ts';

// A literal key, passed through the server's option rather than mocking its random source (#1164).
const WIRE_KEY = [0x9e3779b9, 0x7f4a7c15, 0xf39cc060, 0x5ced8f5b], wire = wireIds(WIRE_KEY);
/** A recorded record as a live view carries it: the declared counter IDs keyed (24, 26). */
// An item as frames carry it: its declared fields only, since the recording keeps the engine's whole record.
const ITEM_KEYS = new Set(ITEM_FIELDS.split(' '));
const declaredItem = record => record && Object.fromEntries(Object.entries(record).filter(([key]) => ITEM_KEYS.has(key)));
const outward = (kind, record) => {
  const copy = { ...record };
  for (const [field, domain] of Object.entries(WIRE_ID_FIELDS[kind])) if (typeof copy[field] === 'number') copy[field] = wire.id(copy[field], domain);
  return copy;
};

// Rooms here are about the server, not their maps: every seed, the random ones too, plays seed 9's map.
const fastMap = reusedMap;

test('abandoned live rooms keep a reconnect grace then stop simulation and finalize their replay', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'last-exit-abandoned-'));
  const server = await createArenaServer({ replayDir: dir, generateMap: fastMap, roomThreads: false });
  try {
    const base = await listen(server);
    await attachTestEdge(server);
    const created = await createRoom(server, base, '{"seed":9}');
    const ws = await open(base);
    const welcome = next(ws, 'welcome'); ws.send(JSON.stringify({ type: 'join', room: created.id, ownerKey: created.ownerKey })); await welcome;
    const live = next(ws, 'state'); ws.send(JSON.stringify({ type: 'start' })); await live;
    const room = server.rooms.get(created.id), closed = new Promise(resolve => ws.once('close', resolve)); ws.close(); await closed;
    await until(() => room.clients.size === 0 && room.emptySince, 'the room to empty');
    assert.equal(room.finished, false, 'reconnection grace preserves live match');
    room.emptySince = Date.now() - EMPTY_ROOM_GRACE_MS - 1;
    await until(() => room.finished, 'the room to finish');
    await until(async () => (await (await fetch(base + '/api/replays')).json()).some(r => r.id === room.id), 'the replay to be listed');
    const replay = readArchive(await readFile(path.join(dir, room.id + '.json.gz')));
    assert.equal(replay.frames.at(-1).state.phase, 'finished');
    assert.ok(replay.frames.at(-1).commands.some(c => c.type === 'abandoned'));
    const tick = room.game.tick; await new Promise(r => setTimeout(r, 100)); assert.equal(room.game.tick, tick);
    const health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.emptyLiveRooms, 0);
    assert.equal(health.rulesVersion, VERSION);
    assert.equal(health.physicsVersion, PHYSICS_VERSION);
    assert.equal(health.wireVersion, WIRE_VERSION);
    assert.equal('version' in health, false);
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

test('a room created with no seed is answered with a pooled map\'s seed, and health reports the pool', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'last-exit-pool-'));
  // Every size gets the small map: only the default size is taken here, and the large ones are slow inline.
  const asked = [], generateMap = seed => { asked.push(seed); return Promise.resolve(generatedMap(9)); };
  const server = await createArenaServer({ replayDir: dir, generateMap, mapPool: 1, roomThreads: false });
  try {
    const base = await listen(server), health = async () => (await (await fetch(base + '/api/health')).json()).mapPool;
    const deadline = Date.now() + 30000;
    while (Object.values(await health()).some(count => count < 1)) { assert.ok(Date.now() < deadline, 'pool never filled'); await new Promise(r => setTimeout(r, 15)); }
    const pooledSeed = asked[0], before = asked.length;
    const created = await (await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(created.seed, pooledSeed, 'the default size\'s pooled map');
    const room = server.rooms.get(created.id);
    assert.ok(room, 'the pooled room exists before preparation finishes');
    await room.ready;
    assert.ok(room.match, 'the pooled map still goes through match preparation');
    assert.equal(asked.length, before + 1, 'only the pool\'s refill was generated');
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

test('resume credentials restore the same player even while the previous socket is open', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'last-exit-resume-'));
  const server = await createArenaServer({ replayDir: dir, generateMap: fastMap, roomThreads: false });
  try {
    const base = await listen(server);
    await attachTestEdge(server);
    const room = await createRoom(server, base, '{"seed":9}');
    const join = async extra => {
      const ws = await open(base);
      const welcome = next(ws, 'welcome'); ws.send(JSON.stringify({ type: 'join', room: room.id, ...extra })); return { ws, welcome: await welcome };
    };
    const a = await join({ ownerKey: room.ownerKey, role: 'gladiator', kit: 'striker' });
    const p = server.rooms.get(room.id).game.players.find(p => p.id === a.welcome.id); p.hp = 215;
    const b = await join({ ownerKey: room.ownerKey, resumeKey: a.welcome.resumeKey });
    assert.equal(b.welcome.id, a.welcome.id); assert.equal(b.welcome.owner, true);
    // Before the start a player is shown the waiting area (#236); the place resumed is the match's own.
    assert.equal(server.rooms.get(room.id).game.players.find(p => p.id === b.welcome.id), p); assert.equal(p.hp, 215);
    assert.ok(b.welcome.state.players.some(p => p.id === b.welcome.id));
    assert.notEqual(b.welcome.resumeKey, a.welcome.resumeKey, 'resume token rotates');
    assert.equal(p.bot, false); assert.equal(p.kit, 'striker');
    const guest = await join({}); assert.notEqual(guest.welcome.id, b.welcome.id); assert.equal(guest.welcome.owner, false);
    a.ws.close(); b.ws.close(); guest.ws.close();
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

test('spectators hold no slot, need the owner key, and receive the directed view', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'last-exit-spectator-'));
  const server = await createArenaServer({ replayDir: dir, generateMap: fastMap, roomThreads: false });
  try {
    const base = await listen(server);
    await attachTestEdge(server);
    const room = await createRoom(server, base, '{"seed":9}');
    const denied = await open(base);
    const refusal = next(denied, 'error'); denied.send(JSON.stringify({ type: 'join', room: room.id, mode: 'spectator' }));
    assert.match((await refusal).message, /owner key/); denied.close();
    const eye = await open(base);
    const welcomeEye = next(eye, 'welcome'); eye.send(JSON.stringify({ type: 'join', room: room.id, ownerKey: room.ownerKey, mode: 'spectator' }));
    const we = await welcomeEye;
    assert.equal(we.id, null); assert.equal(we.spectator, true);
    assert.equal(we.state, null); assert.equal(we.map, null);
    assert.equal(server.rooms.get(room.id).started, false);
    eye.send(JSON.stringify({ type: 'input', seq: 1, tick: 1, x: 1 }));
    assert.equal(server.rooms.get(room.id).game.players.every(p => p.bot), true);
    const player = await open(base);
    const welcomePlayer = next(player, 'welcome'); player.send(JSON.stringify({ type: 'join', room: room.id, role: 'contestant', name: 'P' }));
    const wp = await welcomePlayer;
    assert.ok(wp.state.self, 'a player view');
    const game = server.rooms.get(room.id).game;
    const playerCount = game.players.length, internal = game.items.map(item => item.id);
    const readyEye = next(eye, 'ready');
    eye.send(JSON.stringify({ type: 'start' }));
    const ready = await readyEye;
    assert.equal(ready.state.tick, 0);
    assert.equal(ready.state.players.length, playerCount);
    const sent = ready.map.items.map(item => item.id);
    assert.equal(sent.length, internal.length);
    assert.notDeepEqual(sent, internal, 'createArenaServer draws a non-identity key');
    assert.equal(new Set(sent).size, sent.length);
    const [spectated, played] = await Promise.all([next(eye, 'state'), next(player, 'state')]);
    assert.equal(Object.hasOwn(spectated.state, 'self'), false, 'directed');
    assert.ok(spectated.state.items.length > played.state.items.length, 'directed view is unfogged');
    assert.ok(spectated.state.players.length >= played.state.players.length);
    assert.equal(spectated.state.tick, 0, 'spectators remain at the initial frame during delay warmup');
    // The delay's length is room-service's and room-integration's claim (SPECTATOR_DELAY_TICKS), not
    // waited out here in real time (#1071).
    const historical = await next(eye, 'state');
    assert.equal(historical.state.contestantsActive, historical.state.players.filter(p => p.role === 'contestant' && p.status === 'active').length);
    eye.close(); player.close();
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

test('HTTP room creation validates requests and lists named rooms', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'last-exit-directory-'));
  // Room metadata is available while the map is pending. These requests never join.
  const pendingMap = new Promise(() => {});
  const server = await createArenaServer({ replayDir: dir, generateMap: () => pendingMap, roomThreads: false });
  try {
    const base = await listen(server);
    assert.equal((await fetch(base + '/api/health')).status, 200);
    assert.equal((await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"seed":-1}' })).status, 400);
    const refused = await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"size":"5x5"}' });
    assert.equal(refused.status, 400); assert.match((await refused.json()).error, /12x6, 24x12, 36x18/);
    const unseeded = await (await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.ok(Number.isInteger(unseeded.seed) && unseeded.seed !== 4217 && unseeded.size === '12x6' && unseeded.name === null);
    const post = body => fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ name: 'x'.repeat(25) })).status, 400);
    const named = await (await post({ name: ' Night shift ' })).json();
    assert.equal(named.name, 'Night shift');
    const duplicate = await post({ name: 'night shift' });
    assert.equal(duplicate.status, 409); assert.match((await duplicate.json()).error, /already called/);
    assert.deepEqual((await (await fetch(base + '/api/rooms')).json()).map(r => [r.id, r.name]), [[named.id, 'Night shift']], 'a named room is listed');
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

test('two clients share authority; replay preserves each recorded frame and survives restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'last-exit-test-'));
  const server = await createArenaServer({ replayDir: dir, generateMap: fastMap, wireKey: WIRE_KEY });
  let restarted;
  try {
    const base = await listen(server);
    await attachTestEdge(server);
    const room = await createRoom(server, base, '{"seed":9}');
    assert.equal(room.size, '12x6');
    const a = await open(base);
    const welcomeA = next(a, 'welcome'); a.send(JSON.stringify({ type: 'join', room: room.id, ownerKey: room.ownerKey, name: 'A' }));
    const wa = await welcomeA; assert.equal(wa.owner, true);
    assert.equal(wa.started, false);
    // Decoded as the client does, so the check below covers what layered items and gates rebuild to (#250).
    const received = [], layers = createLayerDecoder(), frameKinds = new Set();
    // The lobby's waiting-yard frames (#236) run on a real timer and are never recorded, so only the match's are compared.
    a.on('message', (raw, binary) => {
      const data = readSocketMessage(raw, binary); if (data.type !== 'state') return;
      frameKinds.add(binary ? 'binary' : 'text');
      const frame = layers.decode(data.state); if (frame.phase !== 'waiting') received.push(frame);
    });
    const b = await open(base);
    const welcomeB = next(b, 'welcome'); b.send(JSON.stringify({ type: 'join', room: room.id, role: 'gladiator' }));
    const wb = await welcomeB; assert.notEqual(wb.id, wa.id); assert.equal(wb.owner, false);
    b.send(JSON.stringify({ type: 'finish' }));
    a.send(JSON.stringify({ type: 'start' }));
    // A yard frame can already be on the socket when the start is sent, as in server-matchmaking.test.js.
    const live = await next(a, 'state', 5000, frame => frame.state.phase !== 'waiting'); assert.equal(live.state.phase, 'live');
    // Let the start-of-match ready/map burst settle, then stamp comfortably ahead within
    // MAX_INPUT_LEAD_TICKS (28) so CI scheduling jitter cannot make the stamp late (#1096).
    const current = await next(a, 'state', 5000, frame => frame.state.phase === 'live');
    const targetTick = current.state.tick + Math.max(10, MAX_INPUT_LEAD_TICKS - 6);
    a.send(JSON.stringify({ type: 'input', seq: 1, tick: targetTick, x: 1, hp: 99999, interact: true, moveSlot: { from: 0, to: 5 } }));
    const reached = await next(a, 'state', 5000, frame => frame.state.phase === 'live' && frame.state.tick >= targetTick);
    const saved = next(a, 'saved'); a.send(JSON.stringify({ type: 'finish' })); const metadata = (await saved).replay;
    const served = await (await fetch(base + `/api/replays/${room.id}`)).text();
    const replay = readArchive(served);
    assert.equal(replay.frames.length, metadata.frames);
    assert.equal(replay.frames[0].state.tick, 0);
    assert.equal(replay.frames.at(-1).state.phase, 'finished');
    const accepted = replay.frames.flatMap(f => f.commands).find(c => c.type === 'command' && c.seq === 1);
    if (!accepted) {
      const margins = received
        .filter(f => f.tick >= current.state.tick && f.self?.inputMargin !== undefined)
        .map(f => ({ tick: f.tick, inputMargin: f.self.inputMargin, lastSeq: f.self.lastSeq }));
      const liveLastSeq = reached.state.self?.lastSeq ?? null;
      const status = liveLastSeq !== null && liveLastSeq >= 1 ? 'spent live (missing from archive)'
        : margins.some(m => m.inputMargin < 0) ? 'rejected late (negative inputMargin observed)'
        : 'acknowledgement unobserved';
      assert.fail(`command seq 1 stamped for tick ${targetTick} (from ${current.state.tick}, ${status}) missing from replay ticks 0..${replay.frames.at(-1)?.state.tick}; reached tick=${reached.state.tick} lastSeq=${liveLastSeq}; margins=${JSON.stringify(margins)}; recorded commands=${JSON.stringify(replay.frames.flatMap(f => f.commands).filter(c => c.type === 'command'))}`);
    }
    assert.equal(accepted.input.interact, true, 'spent one-shot input remains intact in the recording');
    assert.deepEqual(accepted.input.moveSlot, [0, 5]);
    assert.equal(Object.hasOwn(accepted.input, 'hp'), false, 'record sanitized input, not injected state');
    // Over a real socket the state goes as binary frames (24.1), and reads back as the recording's projection.
    assert.deepEqual([...frameKinds], ['binary']);
    for (const frame of received) {
      const archived = replay.frames.find(r => r.state.tick === frame.tick && r.state.phase === frame.phase)?.state;
      assert.ok(archived, `live tick ${frame.tick} retained`);
      for (const p of frame.players) {
        // A live view is a projection of the recording: narrower for other players, never different.
        const recorded = archived.players[p.playerIdx];
        for (const [field, value] of Object.entries(p)) {
          if (field === 'discovered' || field === 'heard') {
            assert.equal(recorded[field], undefined, `${field} is left out of recorded frames`);
            continue;
          }
          // Carried items and the reload show only what a client reads (#1131 stage 3).
          const expected = field === 'inventory' ? recorded.inventory.map(declaredItem)
            : field === 'reload' ? { slot: recorded.reload.slot, until: recorded.reload.until } : recorded[field];
          assert.deepEqual(value, expected, `player ${p.id} field ${field}`);
        }
        for (const field of ['path', 'input', 'inputTick', 'bot']) assert.equal(Object.hasOwn(p, field), false, `${field} withheld`);
      }
      // Live counter IDs are a keyed view of the recorded ones (#1164); everything else is the same.
      for (const field of ['gates', 'hazardX', 'slots']) assert.deepEqual(frame[field], archived[field]);
      assert.deepEqual(frame.events, archived.events.map(event => outward('event', event)));
      for (const [field, kind] of [['items', 'item'], ['projectiles', 'projectile'], ['effects', 'effect']])
        for (const visible of frame[field]) {
          const record = archived[field].find(record => wire.id(record.id, WIRE_ID_FIELDS[kind].id) === visible.id);
          assert.deepEqual(visible, outward(kind, kind === 'item' ? declaredItem(record) : record));
        }
    }
    assert.equal(storedDigest(served), metadata.sha256);
    assert.equal(archiveText(await readFile(path.join(dir, `${room.id}.json.gz`))), served);
    a.close(); b.close(); await server.close();
    restarted = await createArenaServer({ replayDir: dir, generateMap: fastMap });
    const archive = await (await fetch(await listen(restarted) + '/api/replays')).json();
    assert.equal(archive[0].id, room.id);
  } finally {
    await server.close(); if (restarted) await restarted.close();
    await rm(dir, { recursive: true, force: true });
  }
});
