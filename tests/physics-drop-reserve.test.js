import { EntityId } from '../shared/enum-tables.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, disposePhysics, setInput, snapshot, stateOf, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { emptyInput } from '../shared/simulation/tick-codec.ts';
import { matchSetup, TickMatch } from '../shared/simulation/tick-match.ts';
import { arena } from './helpers/arena.js';
import { identifyItems } from './helpers/item-identity.js';
import { now } from './helpers/scenario.js';

const { map } = arena({
  seed: 4217, cols: 6, rows: 4, cellSize: 100, spawns: [{ x: 120, y: 200 }],
  items: [
    { id: 'cell-1', kind: 'cell', charge: 41, x: 300, y: 100 },
    { id: 'cell-2', kind: 'cell', charge: 73, x: 300, y: 300 },
  ],
});

function arenaContent() {
  const profile = structuredClone(contentById('content-6'));
  profile.roster = { contestants: ['A'], gladiators: [] };
  return profile;
}

async function room(profile = arenaContent()) {
  const s = await createGame(4217, structuredClone(map), profile);
  const p = s.players.find(q => q.role === 'contestant');
  p.bot = false;
  p.inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: 48, instanceId: 'held-1', lineageId: 'held-1' };
  identifyItems(s);
  p.selectedSlot = 0;
  return { s, p };
}

// The actor and both cells fit exactly. Holding one slot back leaves one cell waiting at T1.
for (const [reserve, name] of [
  [0, 'without a reserve both cells get bodies and the selected drop is refused'],
  [1, 'with one reserved slot a cell waits and the selected drop gets a body'],
]) {
  test(name, async () => {
    const profile = arenaContent();
    if (reserve) profile.worldPhysics.dropReserve = reserve;
    else delete profile.worldPhysics.dropReserve;
    const { s, p } = await room(profile);
    let match;
    try {
      const { setup, ids } = matchSetup(s);
      setup.combat.items.drops.bodyCapacity = 3;
      const actor = ids.actorOfPlayer.get(p.id);
      const slot = frame => frame.state.actors.find(row => row.id === actor).value.inventory.slots[0];
      match = new TickMatch(s, setup, ids);
      match.step();
      const opening = match.snapshot();
      const held = slot(opening);
      assert.ok(held);
      assert.equal(held.id, p.inventory[0].instanceId);
      assert.equal(opening.poses.length, 3 - reserve);
      assert.equal(opening.state.items.length, 2);
      const admitted = opening.state.items.filter(row => row.value.unplacedAt === null);
      assert.equal(admitted.length, 2 - reserve);
      const itemPoses = opening.poses.filter(row => row.id.kind === EntityId.item);
      assert.deepEqual(new Set(itemPoses.map(row => row.id.id)), new Set(admitted.map(row => row.id)));

      const input = { ...emptyInput(), drop: { kind: 'selected' } };
      assert.deepEqual(match.submit(2, [{ kind: 'command', command: { actor, source: 'player', tick: 2, seq: 1, input } }]), [true]);
      match.step();
      const after = match.snapshot();
      const dropped = after.state.items.find(row => row.id === held.id);
      const hasBody = after.poses.some(({ id: body }) => body.kind === EntityId.item && body.id === held.id);
      if (reserve) {
        assert.equal(slot(after), null);
        assert.ok(dropped);
        assert.equal(dropped.value.droppedBy, actor);
        assert.equal(dropped.value.unplacedAt, null);
        assert.ok(hasBody);
        assert.equal(after.poses.length, 3);
        const waiting = opening.state.items.find(row => row.value.unplacedAt !== null);
        const stillWaiting = after.state.items.filter(row => row.value.unplacedAt !== null);
        assert.deepEqual(stillWaiting.map(row => row.id), [waiting.id]);
      } else {
        assert.deepEqual(slot(after), held);
        assert.equal(dropped, undefined);
        assert.equal(hasBody, false);
        assert.equal(after.state.items.some(row => row.value.droppedBy === actor), false);
      }
    } finally { match?.dispose(); disposePhysics(s); }
  });
}

test('a solo contestant drops an item with a body using the content-6 reserve', async () => {
  const { s, p } = await room();
  try {
    assert.ok(s.content.worldPhysics.dropReserve > 0, 'the content reserves body slots for drops');
    const held = p.inventory[0].instanceId;
    setInput(s, p.id, { seq: 1, drop: true }); step(s);
    assert.equal(now(s, p).inventory[0], null, 'the drop empties the slot');
    assert.ok(stateOf(s).items.some(item => item.id === held), 'and the item is on the ground');
    const frame = snapshot(s);
    assert.ok(frame.bodies.some(body => body.owner.kind === 'item' && body.owner.itemId === held), 'with a body for the dropped item');
  } finally { disposePhysics(s); }
});

test('a reserve that is not a small nonnegative integer is refused before a solver is built', async () => {
  for (const dropReserve of [-1, 1.5, 97, Number.NaN]) {
    const content = structuredClone(contentById('content-6'));
    content.worldPhysics.dropReserve = dropReserve;
    await assert.rejects(() => createGame(4217, structuredClone(map), content), /invalid world physics profile/, String(dropReserve));
  }
});
