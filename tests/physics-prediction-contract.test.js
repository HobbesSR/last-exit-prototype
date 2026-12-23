import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, playerView, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { openArea } from './helpers/arena.js';
import { predictionConstants } from '../shared/simulation/physics-presentation.ts';

const arena = () => ({ width: 600, height: 400,
  playableArea: openArea(600, 400, 100),
  obstacles: [], gates: [], hazards: [], spawns: [{ x: 100, y: 200 }], stations: [], chargers: [], sensors: [],
  items: [], traps: [], buildings: [],
  exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [] });
const content = id => ({ ...structuredClone(contentById(id)), roster: { contestants: ['A'], gladiators: [] } });

test('the match publishes only pinned motor tuning, once; no view repeats it', async () => {
  const tuned = content('content-6');
  Object.assign(tuned.actorPhysics, { acceleration: 4200, braking: 2200, maxSpeed: 540 });
  tuned.actorPhysics.maxImpulse = 777;
  const game = await createGame(1, arena(), tuned);
  try {
    step(game);
    const own = playerView(game, game.players[0].id);
    // Sent with the map in welcome and ready (server/match.js `constants`), built from the match's content.
    const { predictionMotor } = predictionConstants(game.version, game.content.actorPhysics);
    assert.deepEqual(predictionMotor, { acceleration: 4200, braking: 2200, maxSpeed: 540, surfaces: true });
    assert.deepEqual(Object.keys(predictionMotor), ['acceleration', 'braking', 'maxSpeed', 'surfaces']);
    assert.equal(JSON.stringify(predictionMotor).includes('777'), false);
    for (const view of [own, playerView(game, 'missing')]) assert.equal(Object.hasOwn(view, 'predictionMotor'), false);
    assert.equal(Object.hasOwn(playerView(game, 'missing'), 'predictionTethered'), false);
  } finally { disposePhysics(game); }

  const stripped = content('content-6');
  delete stripped.actorPhysics;
  await assert.rejects(createGame(1, arena(), stripped), /actor physics required/);
});
