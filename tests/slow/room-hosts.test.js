import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { MAX_BUFFERED_BYTES } from '../../server/protocol.js';
import { readServerMessage } from '../../shared/wire-schema.ts';
import { generatedMap } from '../helpers/room-harness.js';
import { host } from '../helpers/room-hosts.js';
import { until } from '../helpers/until.js';
import { readArchive } from '../helpers/recordings.js';

test('both hosts record the same frames for the same map and seed', async () => {
  const runs = {};
  for (const threads of [false, true]) {
    const h = await host(threads);
    try {
      const room = h.service.makeRoom(9, false, undefined, generatedMap(9));
      await room.ready;
      const dev = h.join(room, { mode: 'dev', ownerKey: room.ownerKey });
      const owner = h.join(room, { ownerKey: room.ownerKey, name: 'Owner' });
      await until(() => dev.has('welcome') && owner.has('welcome'), 'welcomes');
      owner.send({ type: 'start' });
      await until(() => dev.frames.some(f => f.phase === 'live' && f.tick >= 40), 'tick 40');
      owner.send({ type: 'finish' });
      await until(() => owner.has('saved'), 'saved message');
      const archive = readArchive(await readFile(path.join(h.dir, `${room.id}.json.gz`)));
      const recorded = new Map(archive.frames.map(f => [f.state.tick, f.state]));
      const seen = new Map(dev.frames.filter(f => f.phase !== 'waiting').map(f => [f.tick, f]));
      // Player ids are random per join; the owner's stands for itself in both runs.
      const own = owner.welcome().id, plain = value => {
        // The physics world lists bodies, with their generations, in an order that follows the random ids; what the players are is the claim.
        const { physics, bodies, ...rest } = JSON.parse(JSON.stringify(value).replaceAll(own, 'OWNER'));
        return rest;
      };
      runs[threads] = { recorded: new Map([...recorded].map(([k, v]) => [k, plain(v)])), seen: new Map([...seen].map(([k, v]) => [k, plain(v)])) };
      assert.deepEqual(h.errors, []);
    } finally { await h.finish(); }
  }
  const [a, b] = [runs.false, runs.true];
  // `finish` follows a real-time wait, so each run ends at its own tick; compare only what precedes both ends.
  const end = Math.min(...[a, b].map(run => Math.min(...[...run.recorded].filter(([, s]) => s.phase !== 'live').map(([tick]) => tick))));
  const shared = [...a.recorded.keys()].filter(tick => b.recorded.has(tick) && tick < end);
  // `finish` was sent only after tick 40 was seen live, so both archives are live through tick 39.
  assert.ok(end >= 40 && shared.includes(end - 1), 'the archives overlap up to the earlier finish');
  for (const tick of shared) assert.deepEqual(b.recorded.get(tick), a.recorded.get(tick), `archived tick ${tick}`);
  const seenBoth = [...a.seen.keys()].filter(tick => b.seen.has(tick) && tick < end);
  assert.ok(seenBoth.length > 0, 'the dev watchers share a tick');
  for (const tick of seenBoth) assert.deepEqual(b.seen.get(tick), a.seen.get(tick), `dev frame at tick ${tick}`);
});

test('a socket that drains after blocking state frames gets them again with no other message (threads)', async () => {
  // The room decides drops against the backlog the host reports (#1089). A report over the limit stops state
  // frames, so no delivery prompts the next report; the host must re-read a blocked socket until it drains.
  const h = await host(true);
  try {
    const room = h.service.makeRoom(9, false, undefined, generatedMap(9));
    await room.ready;
    const owner = h.join(room, { ownerKey: room.ownerKey });
    await until(() => owner.has('welcome'), 'the owner welcome');
    owner.send({ type: 'start' });
    let backlog = MAX_BUFFERED_BYTES;
    const states = [];
    const session = h.service.connect({ buffered: () => backlog, close() {},
      deliver: payload => { const data = readServerMessage(payload); if (data.type === 'state') states.push(data.state.tick); } });
    h.service.receive(session, { type: 'join', room: room.id, mode: 'dev', ownerKey: room.ownerKey });
    // The welcome is not droppable; once the full backlog it leaves is reported, state frames stop.
    await until(() => owner.frames.length > 20, 'the match running');
    const blockedAt = states.length;
    await until(() => owner.frames.length > 40, 'more ticks while blocked');
    assert.equal(states.length, blockedAt, 'no state frames while the socket is full');
    backlog = 0;
    await until(() => states.length > blockedAt, 'state frames once the socket drains');
    assert.deepEqual(h.errors, []);
  } finally { await h.finish(); }
});
