import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, playerView, snapshot, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { createMotorQuery } from '../shared/motor-core.ts';
import { MOVEMENT_SPEED } from '../shared/movement.ts';
import { HZ } from '../shared/simulation/rules.ts';
import { openArea } from './helpers/arena.js';
import { predictionConstants } from '../shared/simulation/physics-presentation.ts';

const arena = () => ({ width: 600, height: 400,
  playableArea: openArea(600, 400, 100),
  obstacles: [], gates: [], hazards: [], spawns: [{ x: 100, y: 200 }], stations: [], chargers: [], sensors: [],
  items: [], traps: [], buildings: [],
  exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [] });
const content = id => ({ ...structuredClone(contentById(id)), roster: { contestants: ['A'], gladiators: [] } });

// The cases are shared with the core's motor: `rust/core/src/tick/motor.rs` `motor_matches_the_parity_table` reads the
// same file, so neither side can move without the other.
test('batched core motor query equals the shared parity table across speed modifiers, surface ties and braking', async () => {
  const surfaces = [], rows = [];
  let tuning;
  for (const line of readFileSync(new URL('./fixtures/motor-parity.txt', import.meta.url), 'utf8').split('\n')) {
    const [kind, ...f] = line.split(' ');
    if (kind === 'tuning') tuning = f.map(Number);
    else if (kind === 'surface') {
      const [priority, x, y, w, h, speed, traction, braking] = f.slice(1).map(Number);
      surfaces.push({ id: f[0], priority, x, y, w, h, speed, traction, braking });
    } else if (kind === 'row') rows.push(f);
  }
  const [contestant, gladiator, contestantBoost, gladiatorBoost, stun, sneakScale, acceleration, braking] = tuning;
  assert.deepEqual([contestant / HZ, gladiator / HZ, contestantBoost, gladiatorBoost, stun, sneakScale],
    Object.values(MOVEMENT_SPEED), 'the table is tuned like the game');
  const motorTuning = {
    baseSpeed: [contestant, gladiator],
    boost: [contestantBoost, gladiatorBoost],
    stun, sneak: sneakScale, acceleration, braking,
  };
  assert.equal(rows.length, 64);
  const query = await createMotorQuery(surfaces);
  try {
    const batch = query.evalBatch(motorTuning, rows.map(row => {
      const [role, ...n] = row, [boost, stunFlag, sneakFlag, x, y, px, py] = n.map(Number);
      return { role, x: px, y: py, input: { x, y, sneak: sneakFlag === 1 }, boost, stun: stunFlag };
    }));
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i], [, , , , , , , , , mx, my, accel] = row.map(Number);
      assert.deepEqual(batch[i], { x: mx, y: my, accel }, row.join(' '));
    }
    // Beside the table: surfaces disabled, and the tie's winner at a fixed speed.
    assert.deepEqual(query.eval({ ...motorTuning, baseSpeed: [200, 200], acceleration: 3600, braking: 3600 },
      { role: 'contestant', x: 10, y: 10, input: { x: 3, y: 4 } }, false), { x: 120, y: 160, accel: 3600 });
    assert.deepEqual(query.eval({ ...motorTuning, baseSpeed: [200, 200] },
      { role: 'contestant', x: 10, y: 10, input: { x: 3, y: 4 } }, true), { x: 60, y: 80, accel: 840 });
  } finally {
    query.dispose();
  }
});

test('the match publishes only pinned motor tuning, once; no view repeats it', async () => {
  const tuned = content('content-6');
  Object.assign(tuned.actorPhysics, { acceleration: 4200, braking: 2200, maxSpeed: 540 });
  tuned.actorPhysics.maxImpulse = 777;
  const game = await createGame(1, arena(), tuned);
  try {
    step(game);
    const frame = snapshot(game), id = frame.players[0].id;
    frame.secretSetting = 'private-setting';
    const own = playerView(game, frame, id);
    // Sent with the map in welcome and ready (server/match.js `constants`), built from the match's content.
    const { predictionMotor } = predictionConstants(game.version, game.content.actorPhysics);
    assert.deepEqual(predictionMotor, { acceleration: 4200, braking: 2200, maxSpeed: 540, surfaces: true });
    assert.deepEqual(Object.keys(predictionMotor), ['acceleration', 'braking', 'maxSpeed', 'surfaces']);
    assert.equal(JSON.stringify(predictionMotor).includes('777'), false);
    assert.equal(JSON.stringify(own).includes('private-setting'), false);
    for (const view of [own, playerView(game, frame, 'missing')]) assert.equal(Object.hasOwn(view, 'predictionMotor'), false);
    const ownBody = frame.bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === 0).id;
    frame.tethers = [{ id: 7, a: ownBody, b: 987654 }]; // the far endpoint is on no body of the frame
    const tethered = playerView(game, frame, id);
    assert.equal(tethered.predictionTethered, true, 'own fallback survives omission of a hidden tether endpoint');
    assert.deepEqual(tethered.tethers, []);
    assert.equal(JSON.stringify(tethered).includes('987654'), false);
    assert.equal(Object.hasOwn(playerView(game, frame, 'missing'), 'predictionTethered'), false);
  } finally { disposePhysics(game); }

  const stripped = content('content-6');
  delete stripped.actorPhysics;
  await assert.rejects(createGame(1, arena(), stripped), /actor physics required/);
});
