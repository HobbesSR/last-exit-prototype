import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRoomService } from '../server/room-service.js';
import { createFileReplayStore } from '../server/replay-store.js';
import { readServerMessage } from '../shared/wire-schema.ts';

async function until(condition, description, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${description}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function settled(promise, description) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${description}`)), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

function heldMap() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function host() {
  const dir = await mkdtemp(path.join(tmpdir(), 'room-worker-operations-'));
  const errors = [];
  const service = createRoomService({
    replays: await createFileReplayStore(dir), threads: true,
    reportError: error => errors.push(error),
  });
  const peer = () => {
    const messages = [];
    const session = service.connect({ deliver: payload => messages.push(readServerMessage(payload)), close() {} });
    return { session, messages, join: room => service.receive(session, { type: 'join', room: room.id, mode: 'spectator', ownerKey: room.ownerKey }) };
  };
  return { service, errors, peer, async finish() { await settled(service.close(), 'service shutdown'); await rm(dir, { recursive: true, force: true }); } };
}

for (const [description, badMap] of [
  ['host packing', { invalid: () => {} }],
  ['worker decoding', { kind: 'packed-map', bytes: new Uint8Array([1, 2, 3]), tiles: [] }],
]) {
  test(`a ${description} failure abandons the room and informs its client`, async () => {
    const h = await host();
    try {
      const map = heldMap();
      const room = h.service.makeRoom(9, false, undefined, map.promise);
      const client = h.peer();
      client.join(room);
      await until(() => client.messages.some(message => message.type === 'welcome'), 'spectator welcome');
      map.resolve(badMap);
      await settled(room.ready, 'room readiness after map failure');
      await until(() => !h.service.rooms.has(room.id), 'failed room retirement');
      await until(() => client.messages.some(message => message.type === 'error'), 'map error to client');
      assert.deepEqual(client.messages.filter(message => message.type === 'error').map(message => message.message),
        ['The arena could not be generated. Try again.']);
      assert.equal(h.errors.length, 1);
    } finally { await h.finish(); }
  });
}

test('a worker join exception retires only its room and releases the pending session', async () => {
  const h = await host();
  try {
    const failedMap = heldMap(), healthyMap = heldMap();
    const failed = h.service.makeRoom(9, false, undefined, failedMap.promise);
    const healthy = h.service.makeRoom(10, false, undefined, healthyMap.promise);
    const thread = h.service.rooms.get(failed.id);
    const worker = thread.worker;
    const originalPost = worker.postMessage;
    const client = h.peer();
    try {
      worker.postMessage = function (message, ...args) {
        if (message.op === 'join') message = { ...message, options: null };
        return originalPost.call(this, message, ...args);
      };
      client.join(failed);
    } finally { worker.postMessage = originalPost; }
    const profile = thread.profile(10000);
    await settled(failed.ready, 'failed room readiness');
    assert.equal(await settled(profile, 'in-flight profile'), null);
    await until(() => !h.service.rooms.has(failed.id), 'failed room retirement');
    await until(() => client.messages.some(message => message.type === 'error'), 'unexpected-stop notice');
    assert.deepEqual(client.messages.filter(message => message.type === 'error').map(message => message.message),
      ['This arena stopped unexpectedly. Start a new match.']);
    assert.equal(h.errors.length, 1);
    assert.ok(h.service.rooms.has(healthy.id));
    client.join(healthy);
    await until(() => client.messages.some(message => message.type === 'welcome'), 'welcome in healthy room');
    assert.equal(client.session.roomId, healthy.id);
  } finally { await h.finish(); }
});
