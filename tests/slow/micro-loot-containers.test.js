import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLiveMap } from '../../map/live.ts';
import { checkContainerIds } from '../../shared/simulation/containers.ts';
import { createGame, disposePhysics, setInput, stateOf, step } from '../../shared/simulation.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { rollLoot } from '../../shared/simulation/loot-tables.ts';
import { itemCatalogue } from '../../shared/simulation/item-catalogue.ts';

test('a full 12x6 live map (seed 9) starts and opens containers in match', async t => {
  const content = defaultContent();
  const map = generateLiveMap(9, content);
  assert.ok(Array.isArray(map.containers) && map.containers.length > 0, 'live map places containers');
  assert.ok(map.containers.some(c => c.kind === 'gun-case'), 'places gun cases');
  assert.ok(map.containers.some(c => c.kind === 'starred-case' && c.labels.includes('tool')), 'some stars still offer tools');
  checkContainerIds(map.containers);
  assert.ok(map.items.length > content.roster.contestants.length, 'naked spawn points resolve to ground items');

  const game = await createGame(9, map, { ...content, discovery: false });
  t.after(() => disposePhysics(game));
  for (const p of game.players) { p.bot = false; p.input = {}; }
  const contestant = game.players.find(p => p.role === 'contestant');
  const index = map.containers.findIndex(c => c.kind === 'starred-case' && c.schedule === 'high');
  assert.ok(index >= 0, 'there are high-tier starred cases');
  const target = map.containers[index];
  assert.deepEqual(target.labels, ['weapon']);
  const expected = rollLoot(itemCatalogue(content), map, 9, target);
  assert.ok(expected.kind === 'weapon' && expected.tier >= 3);
  contestant.x = target.x;
  contestant.y = target.y;
  setInput(game, contestant.id, { seq: 1, interact: true });
  // The first step builds the match and enforces the dynamic-body guard.
  step(game);
  const state = stateOf(game);
  assert.equal(state.containers.length, map.containers.length);
  assert.equal(state.containers[index].opened, true, 'contestant opens generated container in match');
  assert.ok(state.items.some(item => item.weaponType === expected.weaponType && item.quality === expected.tier
    && Math.hypot(item.x - target.x, item.y - target.y) < 60), 'the core spills the high-tier weapon at the star');
});
