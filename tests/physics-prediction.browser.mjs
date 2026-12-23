import assert from 'node:assert/strict';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { contentById } from '../shared/simulation/content.ts';
import { PHYSICS_VERSION } from '../shared/simulation.ts';

// Delivery is scheduled here, not sent through a real WebSocket. Chrome loads
// the production prediction module and the Rust core's Rapier, through its production loader.
const content = structuredClone(contentById('content-6'));
content.roster = { contestants: ['Self', 'Other'], gladiators: [] };
const map = { seed: 441, width: 1200, height: 800,
  playableArea: { cellSize: 100, rows: Array.from({ length: 8 }, (_, y) => ({ y, runs: [[0, 12]] })) },
  buildings: [], obstacles: [], gates: [], hazards: [], gaps: [], stations: [],
  chargers: [], sensors: [], items: [], traps: [],
  entry: { x: 100, y: 400 }, exit: { x: 1100, y: 400 },
  spawns: [{ x: 300, y: 400 }, { x: 900, y: 400 }], hunterSpawns: [] };
const { server, base, browser } = await serveWithBrowser({ profileSummary: false,
  replayDir: 'test-results/physics-p4-replays', content: () => structuredClone(content),
  generateMap: () => structuredClone(map) });
try {
  const page = await browser.newPage();
  const errors = [];
  collectBrowserErrors(page, errors);
  await page.goto(base);
  const result = await page.evaluate(async () => {
    const { createPhysicsPrediction } = await import('/physics-prediction.js');
    const map = { width: 600, height: 400, obstacles: [], gates: [],
      playableArea: { cellSize: 100, rows: Array.from({ length: 4 }, (_, y) => ({ y, runs: [[0, 6]] })) } };
    const own = (x = 100, vx = 0) => ({ id: 1, actorId: 'self', kind: 'actor',
      shape: { kind: 'circle', radius: 9.6 }, x, y: 200, vx, vy: 0, angle: 0, generation: 1 });
    const frame = (tick, lastSeq = -1, x = 100, vx = 0) => ({ tick, physicsProfile: 'P2',
      predictionMotor: { acceleration: 3600, braking: 3600, maxSpeed: 614.4 },
      players: [{ id: 'self', role: 'contestant', x, y: 200, status: 'active', boost: 0, stun: 0, lastSeq, hp: 100 }],
      bodies: [own(x, vx)], tethers: [], gates: [] });
    const predictor = await createPhysicsPrediction(map, 'self');
    try {
      predictor.correct(frame(1));
      // Stamped a tick ahead of the next, as the client's clock aims (#1096), so frame 2 leaves it pending.
      const afterInput = { ...predictor.input({ seq: 0, tick: 3, x: 1, y: 0, attack: true }) };
      const beforeCorrection = { ...predictor.value() };
      predictor.correct(frame(2, -1));
      const afterReplay = { ...predictor.value() };
      const replayed = predictor.stats().replayed;
      predictor.correct(frame(3, 0, afterInput.x, afterInput.vx));
      const acknowledged = { ...predictor.value() };
      // The frames stop for 30 ticks, then one arrives.
      for (let seq = 1; seq <= 30; seq++) predictor.input({ seq, tick: 3 + seq, x: 1, y: 0 });
      const silent = predictor.stats().tick;
      predictor.correct(frame(30, 27, 300, 180));
      return { afterInput, beforeCorrection, afterReplay, replayed, acknowledged, silent, resumed: predictor.stats(),
        resources: performance.getEntriesByType('resource').map(entry => entry.name) };
    } finally { predictor.dispose(); }
  });
  assert.ok(result.afterInput.x > 100, 'real WASM motor advances own pose');
  assert.equal(result.beforeCorrection.x, result.afterInput.x);
  assert.ok(Math.abs(result.afterReplay.x - result.afterInput.x) < 0.001, 'delayed correction replays pending input once');
  assert.equal(result.replayed, 1);
  assert.ok(Math.abs(result.acknowledged.x - result.afterInput.x) < 0.001, 'acknowledged input is not replayed');
  assert.equal(result.silent, 19, 'prediction stops 16 ticks past the last frame');
  assert.deepEqual([result.resumed.tick, result.resumed.replayed], [33, 3], 'and the next frame resumes it, with the inputs still unspent');
  assert.ok(result.resources.some(name => /core-wasm\.generated/.test(name)), 'Chrome loaded the core, which holds Rapier (#1192)');
  assert.deepEqual(errors, []);
  await page.close();

  // This pass traverses the actual page, input controller, WebSocket, server
  // match, physics projection, predictor and presentation wiring.
  const live = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  collectBrowserErrors(live, errors, { consoleErrors: true });
  await live.goto(`${base}/?seed=441`);
  await live.getByRole('button', { name: 'Start match', exact: true }).click();
  await live.waitForFunction(version => window.arenaDebug?.().phase === 'live' &&
    window.arenaDebug().version === version &&
    window.arenaDebug().physicsPrediction?.tick > 0, PHYSICS_VERSION, { timeout: 15000 });
  const initial = await live.evaluate(() => window.arenaDebug());
  await live.evaluate(() => {
    window.__predictionSamples = [];
    window.__predictionSampler = setInterval(() => {
      const d = window.arenaDebug();
      if (d.predicted && d.me) window.__predictionSamples.push({ predicted: d.predicted.x, authority: d.me.x,
        actor: d.actors?.find(actor => actor.id === d.me.id)?.x });
    }, 10);
  });
  await live.keyboard.down('KeyD');
  await live.waitForTimeout(650);
  await live.keyboard.up('KeyD');
  const moved = await live.evaluate(() => {
    clearInterval(window.__predictionSampler);
    return { debug: window.arenaDebug(), samples: window.__predictionSamples };
  });
  assert.ok(moved.debug.me.x > initial.me.x + 40, 'real server consumed browser movement');
  assert.ok(moved.samples.some(sample => sample.predicted > sample.authority + 0.1),
    'own predicted pose leads the received authoritative frame');
  assert.ok(moved.debug.physicsPrediction.hold === null && moved.debug.physicsPrediction.replayed <= 16);
  const previousId = moved.debug.me.id;
  await live.reload();
  await live.waitForFunction(id => window.arenaDebug?.().phase === 'live' &&
    window.arenaDebug().me?.id === id && window.arenaDebug().physicsPrediction?.tick > 0,
  previousId, { timeout: 15000 });
  const resumed = await live.evaluate(() => window.arenaDebug());
  await live.keyboard.down('KeyD'); await live.waitForTimeout(650); await live.keyboard.up('KeyD');
  await live.waitForFunction(x => window.arenaDebug().me.x > x + 40, resumed.me.x, { timeout: 5000 });
  assert.ok((await live.evaluate(() => window.arenaDebug().physicsPrediction.replayed)) <= 16);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, browser: browser.version(), scheduling: 'late and missing frames, plus live socket',
    checks: ['production predictor and Rapier in the core', 'own pose', 'delayed correction', 'prediction horizon',
      'live input/projection/presentation wiring', 'reload reconnect'] }));
  await live.close();
} finally { await browser.close(); await server.close(); }
