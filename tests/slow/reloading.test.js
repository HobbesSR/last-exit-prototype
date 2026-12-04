import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, stateOf } from '../../shared/simulation.ts';
import { stepGame } from '../../shared/simulation/tick.ts';
import { contentById } from '../../shared/simulation/content.ts';
import { itemCatalogue } from '../../shared/simulation/item-catalogue.ts';
import { drawLoot, siteWeights } from '../../shared/simulation/loot-tables.ts';
import { generatedMap } from '../helpers/room-harness.js';
import { rounds } from '../helpers/rounds.js';
import { withReloading } from '../helpers/reloading-content.js';

// Moved from tests/reloading.test.js (#1071): a whole bot match is slow-tier work (31). The fast file
// keeps the scripted reload, conservation and recording cases.
test('bots reload from their reserves, and a whole bot match conserves every round it does not fire', async t => {
  const content = withReloading(contentById('content-7'));
  const s = await createGame(17, generatedMap(9, undefined, content), content);
  t.after(() => disposePhysics(s));
  // The game is the start's arrangement until it is stepped; after that the rounds are the core's records.
  const total = g => ['pistol', 'automatic', 'shotgun'].reduce((n, family) => n + rounds(g, family), 0);
  const start = total(s);
  // A container is rolled when opened (#1468 slice 3), so its rounds enter the match then. Each opening is credited
  // with the roll the catalogue says it holds, not with what appeared, so an extra or overfilled item stays visible:
  // a rolled weapon holds at most one magazine when reloading is on (`rust/core/src/tick/loot.rs`, `loot_of`).
  const catalogue = itemCatalogue(s.content), opened = new Set();
  const expectedRounds = index => {
    const site = s.map.containers[index];
    const item = drawLoot(catalogue, s.seed, site.id, siteWeights(s.map, site), site.labels);
    return item?.kind === 'weapon' ? Math.min(item.spec.ammo, s.content.reloading.weapons[item.id].magazine) : 0;
  };
  let reloads = 0, shots = 0, released = 0;
  for (let i = 0; i < 1500 && s.phase === 'live'; i++) {
    const tick = stepGame(s);
    for (const { fact } of tick.changes.events) {
      // The core emits one shot fact per spent round, including shotgun volleys.
      if (fact.kind === 'shotFired') shots++;
      else if (fact.kind === 'reloaded') reloads++;
      else if (fact.kind === 'containerOpened') {
        assert.equal(opened.has(fact.container), false, `container ${fact.container} opens once`);
        opened.add(fact.container);
        released += expectedRounds(fact.container);
      }
    }
  }
  assert.ok(reloads > 0, 'some bot reloaded');
  assert.ok(shots > 0, 'bots fired');
  assert.equal(total({ content: s.content, ...stateOf(s) }), start + released - shots);
});
