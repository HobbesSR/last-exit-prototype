import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameRecord, snapshot, playerView } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { physicsBodyFields } from '../shared/simulation/projection-contract.ts';
import { observed } from '../shared/simulation/visibility.ts';
import { WIRE_RECORDS } from '../shared/wire-schema.generated.ts';
import { wireIds } from '../shared/simulation/wire-ids.ts';
import { generatedMap } from './helpers/room-harness.js';

test('unlisted internal fields stay out of own, other-player and directed frame projections', () => {
  const game = createGameRecord(9, generatedMap(9), defaultContent()), me = game.players[0];
  me.serverSecret = 'private'; game.map.gates[0].serverSecret = 'private'; me.inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: 7, serverSecret: 'private' };
  const frame = snapshot(game); frame.serverSecret = 'private';
  frame.players[1].x = me.x + 40; frame.players[1].y = me.y;
  frame.players[1].serverSecret = 'private';
  frame.items = [{ id: 'item', kind: 'cell', charge: 100, x: me.x, y: me.y, serverSecret: 'private' }];
  frame.traps = [{ id: 'trap', kind: 'spider', x: me.x, y: me.y, targetId: me.id, serverSecret: 'private' }];
  frame.projectiles = [{ id: 1, owner: me.id, x: me.x, y: me.y, dx: 1, dy: 0, life: 3, damage: 2, serverSecret: 'private' }];
  frame.effects = [{ id: 2, x: me.x, y: me.y, kind: 'loot', radius: 10, life: 2, serverSecret: 'private' }];
  frame.events = [{ id: 3, tick: 0, text: 'Visible message', serverSecret: 'private' }];
  for (const id of [me.id, frame.players[1].id, null]) {
    const view = playerView(game, frame, id), encoded = JSON.stringify(view);
    assert.ok(view.players.some(p => p.playerIdx === (id === me.id ? 1 : 0)), 'the other marked player is visible');
    assert.equal(view.gates[0].gateIdx, 0);
    assert.equal(view.traps[0].id, 'trap');
    assert.equal(view.effects[0].id, 2);
    assert.equal(encoded.includes('serverSecret'), false); assert.equal(encoded.includes('targetId'), false);
    assert.equal(view.events[0].text, 'Visible message'); assert.equal(view.items[0].charge, 100);
    assert.equal(view.projectiles[0].damage, 2);
  }
  assert.equal(playerView(game, frame, me.id).self.inventory[0].ammo, 7);
  assert.equal(frame.players[0].serverSecret, 'private', 'projection does not edit recorded state');
});

test('an opponent is sent exactly these fields', () => {
  // Written out, not read from the schema: a field declared there is copied to every opponent in range, so one that
  // belongs here is added on purpose.
  const sent = ['playerIdx', 'heading', 'status', 'hp', 'maxHp', 'shield', 'weapon', 'cloak', 'revealed', 'x', 'y'];
  const every = new Proxy({}, { get: () => 1 });
  assert.deepEqual(Object.keys(observed(every, 1)).sort(), sent.toSorted());
  assert.deepEqual(Object.keys(observed(every, 1, false)).sort(), sent.filter(f => f !== 'x' && f !== 'y').sort());
  assert.deepEqual(WIRE_RECORDS.Observed.fields.map(f => f.name).sort(), sent.toSorted());
});

test('immutable physics body projections are shared only for the same mapping and visibility', () => {
  const vertices = [Object.freeze({ x: 1, y: 2 }), Object.freeze({ x: 3, y: 4 })];
  const shape = Object.freeze({ kind: 'convex', vertices: Object.freeze(vertices) });
  const body = Object.freeze({ id: 7, kind: 'prop', shape, x: 10, y: 20, angle: 0, vx: 4, vy: 5,
    generation: 1, owner: Object.freeze({ kind: 'item', itemId: 9 }) });
  const firstWire = wireIds([1, 2, 3, 4]), secondWire = wireIds([5, 6, 7, 8]);
  const full = physicsBodyFields(body, true, firstWire);
  const observed = physicsBodyFields(body, false, firstWire);
  const other = physicsBodyFields(body, true, secondWire);
  assert.strictEqual(physicsBodyFields(body, true, firstWire), full);
  assert.strictEqual(physicsBodyFields(body, false, firstWire), observed);
  assert.notStrictEqual(full, observed);
  assert.notStrictEqual(full, other);
  assert.equal(full.id, firstWire.id(body.id, 'body'));
  assert.equal(full.owner.itemId, firstWire.id(body.owner.itemId, 'item'));
  assert.equal(other.id, secondWire.id(body.id, 'body'));
  assert.equal(other.owner.itemId, secondWire.id(body.owner.itemId, 'item'));
  assert.equal(full.vx, 4);
  assert.equal('vx' in observed, false);
  assert.ok(Object.isFrozen(full) && Object.isFrozen(full.owner) && Object.isFrozen(full.shape));
  assert.ok(Object.isFrozen(full.shape.vertices) && full.shape.vertices.every(Object.isFrozen));
});

test('physics bodies with mutable nested data are reprojected', () => {
  const vertex = { x: 1, y: 2 };
  const vertices = [vertex];
  const shape = Object.freeze({ kind: 'convex', vertices });
  const owner = { kind: 'item', itemId: 9 };
  const body = Object.freeze({ id: 7, kind: 'prop', shape, x: 10, y: 20, angle: 0, generation: 1, owner });
  const first = physicsBodyFields(body);
  vertex.x = 8; owner.itemId = 12;
  const second = physicsBodyFields(body);
  assert.notStrictEqual(first, second);
  assert.equal(second.shape.vertices[0].x, 8);
  assert.equal(second.owner.itemId, 12);
  Object.freeze(owner); Object.freeze(vertices);
  const third = physicsBodyFields(body);
  vertex.x = 11;
  assert.equal(physicsBodyFields(body).shape.vertices[0].x, 11);
  assert.notStrictEqual(physicsBodyFields(body), third);
});
