import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, disposePhysics, setInput, snapshot, stateOf, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { emptyInput } from '../shared/simulation/tick-codec.ts';
import { matchSetup, TickMatch } from '../shared/simulation/tick-match.ts';
import { generateLiveMap, DEFAULT_LIVE_ZONE_SIZE } from '../map/live.ts';
import { identifyItems } from './helpers/item-identity.js';
import { now } from './helpers/scenario.js';

// A real 12x6 map has hundreds of ground items. Give the first case a budget 128 bodies above its solid cases,
// which count in the opening (#1468), to exercise saturation: without a reserve the opening loot takes every
// available slot (#523).
const map = generateLiveMap(4217, contentById('content-6'), DEFAULT_LIVE_ZONE_SIZE);

// A world without a drop reserve is content-6 with the field absent.
async function room(content = contentById('content-6')) {
  const s = await createGame(4217, structuredClone(map), content);
  const p = s.players.find(q => q.role === 'contestant');
  p.bot = false;
  p.inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: 48, instanceId: 'held-1', lineageId: 'held-1' };
  identifyItems(s);
  p.selectedSlot = 0;
  return { s, p };
}

test('content without a reserve fills the world with map items, so no drop can be admitted', async () => {
  const noReserve = structuredClone(contentById('content-6'));
  delete noReserve.worldPhysics.dropReserve;
  const { s, p } = await room(noReserve);
  let match;
  try {
    const { setup, ids } = matchSetup(s);
    // A trunk is part of a static car and consumes no dynamic body slot.
    const cases = setup.bodies.filter(body => body.id.kind === 'container');
    setup.tuning.items.drops.bodyCapacity = 128 + cases.length;
    const actor = ids.actorOfPlayer.get(p.id);
    match = new TickMatch(s, setup, ids);
    match.step();
    const full = match.snapshot();
    assert.equal(full.poses.length, setup.tuning.items.drops.bodyCapacity, 'opening loot fills the configured budget');
    const held = full.state.actors.find(row => row.word === actor).actor.inventory.slots[0];
    assert.ok(held);
    const input = { ...emptyInput(), drop: { kind: 'selected' } };
    assert.deepEqual(match.submit(2, [{ type: 'command', command: { actor, source: 'player', tick: 2, seq: 1, input } }]), [true]);
    match.step();
    const after = match.snapshot();
    assert.deepEqual(after.state.actors.find(row => row.word === actor).actor.inventory.slots[0], held);
    assert.equal(after.state.items.some(row => row.item.droppedBy === actor), false);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('the shipped content leaves a reserve, so a player can drop and the item gets a body', async () => {
  const { s, p } = await room();
  try {
    assert.ok(s.content.worldPhysics.dropReserve > 0, 'the content reserves body slots for drops');
    const held = p.inventory[0].instanceId;
    setInput(s, p.id, { seq: 1, drop: true }); step(s);
    assert.equal(now(s, p).inventory[0], null, 'the drop empties the slot');
    assert.ok(stateOf(s).items.some(item => item.id === held), 'and the item is on the ground');
    const frame = snapshot(s);
    assert.ok(frame.bodies.some(body => body.owner.kind === 'item' && body.owner.itemId === held), 'with a body, admitted from the reserve');
  } finally { disposePhysics(s); }
});

test('a reserve that is not a small nonnegative integer is refused before a solver is built', async () => {
  for (const dropReserve of [-1, 1.5, 97, Number.NaN]) {
    const content = structuredClone(contentById('content-6'));
    content.worldPhysics.dropReserve = dropReserve;
    await assert.rejects(() => createGame(4217, structuredClone(map), content), /invalid world physics profile/, String(dropReserve));
  }
});
