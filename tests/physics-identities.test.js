import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, step, snapshot, playerView, stateOf } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { POTENTIAL } from '../shared/simulation/visibility.ts';
import { arena } from './helpers/arena.js';

const fixture = (cols = 8) => ({
  content: { ...structuredClone(contentById('content-7')), roster: { contestants: ['C'], gladiators: [{ name: 'G', kit: 'hook' }] }, discovery: false },
  map: arena({ seed: 446, cols, rows: 8, cellSize: 100,
    items: [{ id: 'loot', kind: 'cell', charge: 100, x: 300, y: 400 }],
    physicsProps: [{ id: 'crate', profile: 'crate', x: 350, y: 400 }],
    entry: { x: 80, y: 400 }, exit: { x: 750, y: 400 },
    spawns: [{ x: 250, y: 400 }], hunterSpawns: [{ x: 150, y: 400 }] }).map,
});
/** A body of the started match's frame by its owner. */
const byLabel = (p, label) => p.bodies.find(b => label === 'actor:c0' ? b.owner.kind === 'actor' && b.owner.playerIdx === 0 : label === 'actor:g0' ? b.owner.kind === 'actor' && b.owner.playerIdx === 1 : label.startsWith('item:') ? b.owner.kind === 'item' : b.owner.kind === 'prop');

test('typed owners and captured relations survive metadata changes and viewer visibility', async () => {
  const { map, content } = fixture(Math.ceil((POTENTIAL + 1000) / 100)), s = await createGame(446, map, content);
  try {
    for (const q of s.players) q.bot = false;
    step(s);
    const frame = snapshot(s), p = frame, actor = byLabel(p, 'actor:c0'), prop = byLabel(p, 'prop:crate');
    assert.deepEqual(actor.owner, { kind: 'actor', playerIdx: 0 });
    assert.equal(prop.owner.kind, 'prop');
    assert.ok(Number.isInteger(prop.owner.propId));
    assert.ok(Number.isInteger(stateOf(s).items[0].id), 'a resting item is carried by its record, not a body');
    const retained = structuredClone(p);
    const visible = playerView(s, frame, 'c0');
    assert.ok(visible.bodies.some(b => b.id === prop.id));

    for (const viewer of ['c0', 'g0', null]) {
      const view = playerView(s, frame, viewer);
      assert.deepEqual(view.bodies.map(b => b.id), p.bodies.map(b => b.id),
        'all authorized viewers share the match capture identities');
    }
    // A prop outside potential range is hidden from the viewer, and the stored frame is not rewritten by the view.
    const viewer = s.players.find(q => q.id === 'c0');
    const outside = structuredClone(frame);
    Object.assign(outside.bodies.find(b => b.id === prop.id), { x: viewer.x + POTENTIAL + 100, y: viewer.y });
    assert.equal(playerView(s, outside, 'c0').bodies.some(b => b.id === prop.id), false, 'a prop outside potential range is hidden');
    assert.equal(playerView(s, frame, 'c0').bodies.find(b => b.id === prop.id).id, prop.id, 'the same prop is visible again in the frame it was in');
    s.players[0].id = 'renamed';
    assert.deepEqual(structuredClone(p), retained, 'metadata changes cannot rewrite captured relations');
    assert.equal(retained.bodies.find(b => b.id === actor.id).owner.playerIdx, 0);
  } finally { disposePhysics(s); }
});
