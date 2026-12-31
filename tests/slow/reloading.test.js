import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, stateOf } from '../../shared/simulation.ts';
import { startGame, stepGame } from '../../shared/simulation/tick.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { EquipmentId, FactId } from '../../shared/enum-tables.ts';
import { itemCatalogue, weaponVariant } from '../../shared/simulation/item-catalogue.ts';
import { drawLoot, siteWeights } from '../../shared/simulation/loot-tables.ts';
import { generatedMap } from '../helpers/room-harness.js';
import { rounds } from '../helpers/rounds.js';
import { identifyItems } from '../helpers/item-identity.js';

// Moved from tests/reloading.test.js (#1071): a whole bot match is slow-tier work (31). The fast file
// keeps the scripted reload, conservation and recording cases.
test('bots reload from their reserves, and a whole bot match conserves every round it does not fire', async t => {
  // The shipped content reloads, so the match plays the pregenerated room arena it was generated for (#1540).
  const s = await createGame(17, generatedMap(9), defaultContent());
  t.after(() => disposePhysics(s));
  // Each contestant starts with a pistol that needs a reload early: on this arena bots otherwise arm too rarely to be sure of one.
  for (const p of s.players) if (p.role === 'contestant') {
    p.inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: 2, instanceId: `${p.id}-gun`, lineageId: `${p.id}-gun` };
    p.reserves.pistol = 24;
  }
  identifyItems(s);
  // The game is the start's arrangement until it is stepped; after that the rounds are the core's records.
  const total = g => ['pistol', 'automatic', 'shotgun'].reduce((n, family) => n + rounds(g, family), 0);
  const start = total(s);
  // A container is rolled when opened (#1468 slice 3), so its rounds enter the match then. Each opening is credited
  // with the roll the catalogue says it holds, not with what appeared, so an extra or overfilled item stays visible:
  // a rolled weapon holds at most one magazine of its type as its reserve bundle, and an ammo pickup its count
  // (`rust/core/src/tick/loot.rs`, `loot_of`).
  const catalogue = itemCatalogue(s.content), opened = new Set();
  const expectedRounds = index => {
    const site = s.map.containers[index];
    const item = drawLoot(catalogue, s.seed, site.id, siteWeights(s.map, s.seed, site), site.labels);
    if (item?.kind === 'ammo') return item.count;
    return item?.kind === 'weapon' ? Math.min(item.spec.ammo, item.magazine.magazine) : 0;
  };
  // The first pickup of a fresh firearm adds a full magazine on top of the bundle already on the ground.
  const freshFirearms = new Map();
  const trackFreshFirearms = items => {
    for (const { id, value: item } of items) {
      if (item.droppedBy !== null || item.loot.kind !== 'equipment') continue;
      const { kind, quality } = item.loot.equipment;
      if (kind.kind !== EquipmentId.firearm) continue;
      const variant = weaponVariant(s.content, kind.weapon, quality);
      freshFirearms.set(id, (variant?.magazine ?? s.content.reloading.weapons[kind.weapon]).magazine);
    }
  };
  trackFreshFirearms(startGame(s).match.snapshot().state.items);
  let reloads = 0, shots = 0, released = 0, loadedAtPickup = 0;
  for (let i = 0; i < 1500 && s.phase === 'live'; i++) {
    const tick = stepGame(s);
    for (const { fact } of tick.changes.events) {
      // The core emits one shot fact per spent round, including shotgun volleys.
      if (fact.kind === FactId.shotFired) shots++;
      else if (fact.kind === FactId.reloaded) reloads++;
      else if (fact.kind === FactId.pickup && freshFirearms.has(fact.item)) {
        loadedAtPickup += freshFirearms.get(fact.item);
        freshFirearms.delete(fact.item);
      }
      else if (fact.kind === FactId.containerOpened) {
        assert.equal(opened.has(fact.container), false, `container ${fact.container} opens once`);
        opened.add(fact.container);
        released += expectedRounds(fact.container);
      }
    }
    trackFreshFirearms(tick.changes.items);
  }
  assert.ok(reloads > 0, 'some bot reloaded');
  assert.ok(shots > 0, 'bots fired');
  assert.ok(loadedAtPickup > 0, 'some bot picked up a fresh firearm');
  assert.equal(total({ content: s.content, ...stateOf(s) }), start + released + loadedAtPickup - shots);
});
