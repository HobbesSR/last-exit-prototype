import test from 'node:test';
import assert from 'node:assert/strict';
import { generatedMap } from './helpers/room-harness.js';
import { host } from './helpers/room-hosts.js';
import { until } from './helpers/until.js';
import { profileFields } from '../server/http-api.js';
import { profileResponse } from '../shared/protocol.ts';
import { wireCodec } from '../shared/wire-schema.ts';

// Fast state delivery on both room hosts, plus profiling from a real room thread.
for (const threads of [false, true]) {
  const label = threads ? 'threads' : 'inline';

  test(`a player with datagrams is sent fast state on them, as deltas once it acknowledges (${label})`, async () => {
    const h = await host(threads);
    try {
      const room = h.service.makeRoom(9, false, undefined, generatedMap(9));
      await room.ready;
      const owner = h.join(room, { ownerKey: room.ownerKey }), fast = h.join(room, { role: 'gladiator' }, { datagrams: true });
      await until(() => owner.has('welcome') && fast.has('welcome'), 'welcomes');
      owner.send({ type: 'start' });
      const codec = wireCodec(), held = new Map();
      // Each datagram read as a client would, holding every frame; the baseline each one asked for, if any.
      let read = 0;
      const next = () => fast.datagrams.slice(read).map(bytes => {
        read++;
        let asked = null;
        const { state } = codec.decode(bytes, { baseline: tick => { asked = tick; return held.get(tick); } });
        held.set(state.tick, state);
        return { tick: state.tick, asked };
      });
      await until(() => fast.datagrams.length >= 3 && fast.has('slow'), 'fast frames and the slow layers on the stream');
      const whole = next();
      assert.deepEqual(whole.map(m => m.asked), whole.map(() => null), 'whole until acknowledged');
      assert.ok(!fast.frames.some(f => f.phase === 'live'), 'no live `state` for it');
      const acked = whole.at(-1).tick;
      h.service.acknowledge(fast.session, acked);
      await until(() => next().some(m => m.asked === acked), 'a delta against the acknowledged frame');
      assert.ok(owner.frames.some(f => f.phase === 'live'), 'a stream player still gets `state`');
      // The room's count of them reaches the host's health metrics, from its own thread too.
      await until(() => h.service.metrics().fastDatagrams >= fast.datagrams.length, 'the fast datagrams counted');
      assert.equal(h.service.metrics().fastStreamed + h.service.metrics().fastFragmentedDeltas, 0, 'none fragmented or streamed');
      assert.deepEqual(h.errors, []);
    } finally { await h.finish(); }
  });
}

test('the profile endpoint reports each threaded room\'s own series (#1115)', async () => {
  const h = await host(true);
  try {
    // Profiling on before the room exists, so its thread also records preparation.
    h.service.setProfiling(true);
    const room = h.service.makeRoom(9, false, undefined, generatedMap(9));
    const owner = h.join(room, { ownerKey: room.ownerKey, name: 'Owner' });
    await room.ready;
    await until(() => owner.has('welcome'), 'welcome');
    owner.send({ type: 'start' });
    await until(() => owner.frames.filter(f => f.phase === 'live').length >= 5, 'live frames');

    const payload = profileResponse(await profileFields(h.service));
    assert.equal(payload.roomProfiles.length, 1);
    const [own] = payload.roomProfiles, names = new Set(own.series.map(s => s.name));
    assert.equal(own.id, room.id);
    assert.ok(own.frames > 0 && names.has('loop.tick') && names.has('sim.tickPacing') && names.has('prepare.botGates'), [...names].join());
    assert.ok(own.effectiveHz > 0 && payload.effectiveHz > 0, 'pacing from the room thread');
    assert.ok(!payload.series.some(s => s.name === 'sim.tickPacing'), 'the host thread paces no room itself');

    await h.service.close();
    assert.deepEqual(await h.service.roomProfiles(), [], 'a closed room reports nothing');
    assert.deepEqual(h.errors, []);
  } finally { h.service.setProfiling(false); await h.finish(); }
});
