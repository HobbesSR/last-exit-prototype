import test from 'node:test';
import assert from 'node:assert/strict';
import { createLayerDecoder } from '../shared/frame-layers.ts';
import { createMatch } from '../server/match.js';
import { broadcast, viewState } from '../server/room-views.js';
import { readServerMessage } from '../shared/wire-schema.ts';
import { generatedMap } from './helpers/room-harness.js';

// What the room crate sends as layers (rust/room/src/layers.rs has the encoder's own tests), rebuilt by a client's decoder.

test('directed views rebuild exactly from keyframes and changes, through a late join and skips, at a fraction of their size (#250, #269)', async () => {
  // On the pregenerated arena (#849): the encoding, not the map, is under test.
  const match = await createMatch(9, undefined, generatedMap(9));
  const LAYERS = ['items', 'gates', 'bodies', 'tethers'];
  let whole = 0, sent = 0, keyframes = 0;
  const session = (number, { from = 0, skips = () => false } = {}) => {
    const decoder = createLayerDecoder();
    return { number, fastAck: null, dev: true, playerId: null, from, frames: 0, deliver(payload, droppable) {
      const message = readServerMessage(payload);
      if (message.type !== 'state') return true;
      const tick = message.state.tick;
      if (droppable && skips(tick)) return false;
      if (number === 1) {
        if ('all' in message.state.items) keyframes++;
        for (const layer of LAYERS) if (message.state[layer]) sent += JSON.stringify(message.state[layer]).length;
      }
      const { rosterRevision, ...state } = decoder.decode(message.state);
      assert.equal(state.stale, undefined);
      assert.deepEqual(state, view, `session ${number}, tick ${tick}`);
      this.frames++;
      return true;
    } };
  };
  const sessions = [session(1), session(2, { from: 40 }), session(3, { skips: tick => tick % 7 < 3 })];
  let view;
  try {
    match.start();
    const room = { id: 'layers', match, clients: new Set(), ...viewState() };
    for (let tick = 0; tick < 300; tick++) {
      for (const s of sessions) if (s.from === tick) room.clients.add(s);
      match.advance();
      view = match.view({ kind: 'dev' });
      // Only the layered lists: the rest goes whole either way, so a whole-frame ratio would measure the map's item count.
      for (const layer of LAYERS) if (view[layer]) whole += JSON.stringify(view[layer]).length;
      broadcast(room);
    }
    assert.deepEqual(sessions.slice(0, 2).map(s => s.frames), [300, 260]);
    assert.ok(sessions[2].frames > 150 && sessions[2].frames < 200, `${sessions[2].frames} frames taken around the skips`);
    assert.ok(sent < whole / 10, `sent ${sent} of ${whole} bytes`);
    assert.ok(keyframes < 10, `${keyframes} item keyframes`);
  } finally { match.dispose(); }
});

test('changes against a keyframe the decoder lacks keep the last list and say which layer is stale', () => {
  const decoder = createLayerDecoder();
  const gates = [{ id: 'a', open: false }];
  assert.deepEqual(decoder.decode({ gates: { k: 1, all: gates } }).gates, gates);
  const stale = decoder.decode({ gates: { k: 2, set: [{ id: 'a', open: true }] } });
  assert.deepEqual(stale.gates, gates); assert.deepEqual(stale.stale, ['gates']);
  assert.deepEqual(decoder.decode({ gates: [{ id: 'b' }] }).gates, [{ id: 'b' }], 'a plain list passes through');
});

test('gate layers address canonical map slots, including zero, and retain legacy id support (#1153)', () => {
  const decoder = createLayerDecoder(), gates = [{ gateIdx: 0, open: false }, { gateIdx: 3, open: false }];
  assert.deepEqual(decoder.decode({ gates: { k: 1, all: gates } }).gates, gates);
  assert.deepEqual(decoder.decode({ gates: { k: 1, set: [{ gateIdx: 0, open: true }], drop: [3] } }).gates, [{ gateIdx: 0, open: true }]);
  const byId = [{ id: 'door-28', open: false }, { id: 'door-29', open: false }];
  decoder.decode({ gates: { k: 2, all: byId } });
  assert.deepEqual(decoder.decode({ gates: { k: 2, drop: ['door-28'] } }).gates, [byId[1]]);
  assert.deepEqual(decoder.decode({ gates: { k: 2 } }).gates, byId, 'a return to the keyframe');
});

test('body shape reconstruction reads the immutable baseline rather than the previous generation (#1153)', () => {
  const decoder = createLayerDecoder();
  const firstShape = { kind: 'circle', radius: 1 }, secondShape = { kind: 'circle', radius: 2 };
  decoder.decode({ bodies: { k: 1, all: [{ id: 1, generation: 1, shape: firstShape, x: 0 }] } });
  decoder.decode({ bodies: { k: 1, set: [{ id: 1, generation: 2, shape: secondShape, x: 1 }] } });
  const restored = decoder.decode({ bodies: { k: 1, set: [{ id: 1, generation: 1, x: 2 }] } });
  assert.deepEqual(restored.bodies, [{ id: 1, generation: 1, x: 2, shape: firstShape }]);
  const unknown = decoder.decode({ bodies: { k: 1, set: [{ id: 1, generation: 2, x: 3 }] } });
  assert.equal(Object.hasOwn(unknown.bodies[0], 'shape'), false, 'a missing new-generation shape cannot be borrowed');
});
