import { startGame } from '../shared/simulation/tick.ts';
import { identifyItems } from './helpers/item-identity.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultContent } from '../shared/simulation/content.ts';
import { createGame, disposePhysics, setInput, stateOf, step } from '../shared/simulation.ts';
import { now, nextSeq } from './helpers/scenario.js';
import { generatedMap } from './helpers/room-harness.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// The pregenerated room arena, seed 9's live map, costs no generation. The cases that read seed 1's
// built chain are in tests/slow/live-map.test.js: building a map is slow-tier work (31, #1071).
const live = () => generatedMap(9);

test('live sites allow charging, extraction, and safe hunter redeployment', async t => {
  const map = structuredClone(live()), game = await createGame(1, map, defaultContent()), contestant = game.players[0];
  t.after(() => disposePhysics(game));
  for (const player of game.players) player.bot = false;
  game.traps = [];
  const charger = map.chargers[0];
  Object.assign(contestant, { x: charger.x, y: charger.y });
  contestant.inventory[0] = { kind: 'cell', charge: 0, instanceId: 'carried-cell', lineageId: 'carried-cell' };
  identifyItems(game);
  const hunter = game.players.find(player => player.role === 'gladiator');
  hunter.status = 'respawning'; hunter.respawnAt = 1;
  const { room } = startGame(game);
  const press = (player, input) => { setInput(game, player.id, { seq: nextSeq(game, player), ...input }); step(game); };
  press(contestant, { interact: true });
  for (let i = 0; i < game.content.channelTicks; i++) step(game);
  assert.equal(now(game, contestant).inventory[0].charge, 1);
  assert.ok(room.teleport(contestant.id, [map.exit.x, map.exit.y]));
  step(game);
  press(contestant, { interact: true });
  for (let i = 0; i < game.content.channelTicks; i++) step(game);
  assert.equal(now(game, contestant).status, 'escaped');
  assert.equal(stateOf(game).slots, game.content.exitSlots * map.exits.length - 1, 'one slot of three single-slot exits is spent');
  assert.equal(now(game, hunter).status, 'active');
  // On a station, to the engine's single-precision positions.
  assert.ok(map.stations.some(site => distance(now(game, hunter), site) < 0.01));
});
