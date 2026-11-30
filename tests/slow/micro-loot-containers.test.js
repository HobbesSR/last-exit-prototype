import test from 'node:test';
import assert from 'node:assert/strict';
import { LIVE_LOOT, generateLiveMap } from '../../map/live.ts';
import { checkContainerIds } from '../../shared/simulation/containers.ts';
import { createGame, disposePhysics, setInput, stateOf, step } from '../../shared/simulation.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { DYNAMIC_BODY_CAPACITY } from '../../shared/simulation/tick-match.ts';

test('a full 12x6 live map with lootContainers enabled fits within 128 opening bodies and opens containers in match', async t => {
  const content = defaultContent();
  const map = generateLiveMap(9, content, undefined, LIVE_LOOT, { lootContainers: true });
  assert.ok(Array.isArray(map.containers) && map.containers.length > 0, 'live map places containers');
  assert.ok(map.containers.some(c => c.kind === 'gun-case'), 'places gun cases');
  assert.ok(map.containers.some(c => c.kind === 'starred-case'), 'places starred cases');
  checkContainerIds(map.containers);
  const openingBodies = content.roster.contestants.length + content.roster.gladiators.length + map.containers.length;
  assert.ok(openingBodies <= DYNAMIC_BODY_CAPACITY, `opening bodies (${openingBodies}) stay within 128 capacity`);
  assert.ok(map.items.length > content.roster.contestants.length, 'naked spawn points resolve to ground items');

  const game = await createGame(9, map, { ...content, discovery: false });
  t.after(() => disposePhysics(game));
  for (const p of game.players) { p.bot = false; p.input = {}; }
  const contestant = game.players.find(p => p.role === 'contestant');
  const target = map.containers[0];
  contestant.x = target.x;
  contestant.y = target.y;
  setInput(game, contestant.id, { seq: 1, interact: true });
  step(game);
  assert.equal(stateOf(game).containers[0].opened, true, 'contestant opens generated container in match');
});
