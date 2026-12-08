import { renderedPlayerView as playerView } from './helpers/relational.js';
import { identifyItems } from './helpers/item-identity.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, setInput, stateOf, step, snapshot, } from '../shared/simulation.ts';
import { WEAPONS, TOOL_SLOT } from '../shared/equipment.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { itemCatalogue, SHIPPED_ITEMS, toolCooldown } from '../shared/simulation/item-catalogue.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

// Equipment on the shipped content and its engine (#920): a contestant on open ground, another in sight to the north
// and a gladiator far off, all played by the test.
const scene = (body, content = defaultContent()) => async () => {
  const { map } = openField(3000);
  const { s, players: [p] } = await stagePhysics(map, { content, actors: [{ role: 'contestant', bot: false, x: 600, y: 576 },
    { role: 'contestant', bot: false, x: 600, y: 200 }, { role: 'gladiator', bot: false, x: 2400, y: 1000 }] });
  for (const q of s.players) q.input = {};
  try { await body({ s, p }); } finally { disposePhysics(s); }
};
// The pickup rules (a duplicate weapon topping up, utility stacks capping, a full inventory) are the core's: see
// `rust/core/src/tick/tests/item_tests.rs`, `a_duplicate_firearm_tops_up_to_capacity_and_the_rest_stays_on_the_ground`
// and `partial_stacks_fill_remaining_capacity_in_claim_order`. What follows arranges inventory on the game before the start.
const carried = (s, p, slot, fields) => {
  p.inventory[slot] = { instanceId: `held-${slot}`, lineageId: `held-${slot}`, ...fields };
  identifyItems(s);
};

test('weapons stop firing at zero ammo', scene(({ s, p }) => {
  carried(s, p, 0, { kind: 'weapon', weaponType: 'pistol', ammo: 1 });
  setInput(s, p.id, { seq: 1, attack: true }); step(s);
  assert.equal(now(s, p).inventory[0].ammo, 0); assert.equal(stateOf(s).projectiles.length, 1);
  for (let i = 0; i < WEAPONS.pistol.life; i++) step(s);
  setInput(s, p.id, { seq: 2, attack: true }); step(s);
  assert.equal(stateOf(s).projectiles.length, 0);
}));

// Stack merging, swapping by quality and the rejected requests are the core's: `rust/core/src/tick/tests/item_tests.rs`,
// `slot_moves_merge_compatible_stacks_swap_otherwise_follow_selection_and_reject_invalid_requests`.

test('slot moves follow selection and swap cells', scene(({ s, p }) => {
  p.inventory[2] = { kind: 'cell', charge: 71, instanceId: 'cell-71', lineageId: 'cell-71' };
  identifyItems(s);
  setInput(s, p.id, { seq: 1, slot: 2 }); step(s);
  setInput(s, p.id, { seq: 2, moveSlot: { from: 2, to: 3 } }); step(s);
  let me = now(s, p);
  assert.equal(me.selectedSlot, 3); assert.equal(me.inventory[3].charge, 71); assert.equal(me.inventory[2], null);
  const settled = structuredClone(me.inventory);
  step(s);
  assert.deepEqual(now(s, p).inventory, settled, 'an input a tick already spent is not applied again');
  const before = structuredClone(now(s, p).inventory);
  setInput(s, p.id, { seq: 3, moveSlot: { from: 3, to: 999 } }); step(s);
  assert.deepEqual(now(s, p).inventory, before);
}));

test('dropped weapons keep remaining ammo and a sixth-slot item can be selected under content-12', scene(({ s, p }) => {
  p.inventory[5] = { kind: 'weapon', weaponType: 'rifle', ammo: 7, instanceId: 'held-rifle', lineageId: 'held-rifle' };
  identifyItems(s);
  setInput(s, p.id, { seq: 1, slot: 5 }); step(s);
  setInput(s, p.id, { seq: 2, drop: true }); step(s);
  assert.equal(now(s, p).selectedSlot, 5); assert.equal(now(s, p).inventory[5], null);
  assert.equal(stateOf(s).items.find(i => i.weaponType === 'rifle').ammo, 7);
}, contentById('content-12')));

test('slot selection is validated and held; firing uses the selected weapon and utilities consume charges', scene(({ s, p }) => {
  // Three firearms and a medkit fill the four ordinary slots; the default content's other models stay on the ground.
  ['pistol', 'rifle', 'shotgun'].forEach((weaponType, slot) => carried(s, p, slot, { kind: 'weapon', weaponType, ammo: WEAPONS[weaponType].ammo }));
  carried(s, p, 3, { kind: 'med', count: 1 });
  p.hp = 50;
  setInput(s, p.id, { seq: 1, slot: 2 }); step(s);
  assert.equal(now(s, p).selectedSlot, 2);
  setInput(s, p.id, { seq: 2, attack: true, aim: 0 }); step(s);
  assert.equal(stateOf(s).projectiles.length, 5); assert.equal(now(s, p).attackCd, WEAPONS.shotgun.cooldown);
  setInput(s, p.id, { seq: 3, slot: 999 }); step(s); assert.equal(now(s, p).selectedSlot, 2);
  while (now(s, p).attackCd > 0) step(s);
  setInput(s, p.id, { seq: 4, slot: 3 }); step(s);
  // The default kit channels (since content-17, #1558): it heals once the holder has held still through the channel.
  setInput(s, p.id, { seq: 5, attack: true }); step(s);
  assert.equal(now(s, p).hp, 50); assert.ok(now(s, p).channel);
  for (let i = 0; i < s.content.channelTicks; i++) step(s);
  assert.equal(now(s, p).hp, 90); assert.equal(now(s, p).inventory[3], null); assert.equal(now(s, p).weapon, 0);
  const view = playerView(s, snapshot(s), s.players[1].id);
  assert.equal(Object.hasOwn(view.players.find(other => other.id === p.id), 'inventory'), false);
}));

test('toolCooldown matches the simulation cooldown applied on tool activation (#1646)', async () => {
  assert.equal(toolCooldown('shield-projector'), undefined);
  assert.equal(toolCooldown('stun-pulse'), undefined);
  for (const [tool, extra] of [
    ['dash', {}],
    ['grappling-hook', {}],
    ['explosive-grenade', { count: 2 }],
    ['throwing-star', { count: 2 }],
  ]) {
    const { map } = openField(3000);
    const { s, players: [p] } = await stagePhysics(map, {
      content: defaultContent(),
      actors: [{ role: 'contestant', bot: false, x: 600, y: 576 }, { role: 'gladiator', bot: false, x: 2400, y: 1000 }],
    });
    try {
      p.input = {};
      carried(s, p, TOOL_SLOT, { kind: 'tool', tool, ...extra });
      setInput(s, p.id, { seq: 1, skill: true, aim: 0 });
      step(s);
      assert.equal(now(s, p).cooldown, toolCooldown(tool), `${tool} simulation cooldown matches item-catalogue`);
    } finally { disposePhysics(s); }
  }
});

test('itemCatalogue requires dash/grapple cooldowns and rejects mixing tool cooldown with throwable tuning (#1646)', t => {
  const savedDash = SHIPPED_ITEMS.dash;
  const savedGrenade = SHIPPED_ITEMS['explosive-grenade'];
  t.after(() => {
    SHIPPED_ITEMS.dash = savedDash;
    SHIPPED_ITEMS['explosive-grenade'] = savedGrenade;
  });
  SHIPPED_ITEMS.dash = { kind: 'tool', id: 'dash', tier: 2, labels: ['tool'] };
  assert.throws(() => itemCatalogue(defaultContent()), /requires a tool cooldown/);
  SHIPPED_ITEMS.dash = savedDash;
  SHIPPED_ITEMS['explosive-grenade'] = { ...savedGrenade, cooldown: 15 };
  assert.throws(() => itemCatalogue(defaultContent()), /cannot set both tool cooldown and throwable tuning/);
});
