// Rebuild #2261's station, turret and sight-memory witnesses with the live renderer.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { trunkContainers } from '../shared/simulation/containers.ts';
import { startGame } from '../shared/simulation/tick.ts';
import { arena } from '../tests/helpers/arena.js';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { nextSeq, stagePhysics } from '../tests/helpers/scenario.js';

const out = 'test-results/issue-2261';
const zoom = 1.12;
const lock = await acquireMachineLock('bench');
try {
  await mkdir(out, { recursive: true });
  const witness = await play();
  const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    await capture(base, browser, witness);
  } finally {
    await close();
  }
} finally {
  await lock.release();
}

async function play() {
  const car = {
    id: 'sedan', kind: 'container', x: 700, y: 490, w: 120, h: 58,
    appearance: { material: 'metal', car: 'W' }, interaction: { kind: 'trunk', side: 'E', table: 'common' },
  };
  const { map } = arena({
    seed: 17, cols: 28, rows: 12, cellSize: 100, obstacles: [car],
    stations: [{ id: 'station', nodeId: 'n0', x: 680, y: 600 }, { id: 'origin', nodeId: 'n1', x: 2340, y: 600 }],
    traps: [{ id: 'turret', kind: 'turret', x: 920, y: 600, heading: 0, homeX: 920, homeY: 600, cooldown: 0, offset: 0 }],
    appearance: { surfaces: [{ id: 'concrete', bounds: { x: 400, y: 350, w: 800, h: 500 }, material: 'coolConcrete' }] },
  });
  map.containers = trunkContainers([car]);
  const arenaMap = structuredClone(map);
  const content = { ...defaultContent(), transitTime: { base: 20, perUnit: 0 } };
  const { s, players: [runner, hunter] } = await stagePhysics(map, {
    content, actors: [
      { role: 'contestant', bot: false, x: 1800, y: 600 },
      { role: 'gladiator', kit: 'brawler', bot: false, x: 2340, y: 600 },
      { role: 'contestant', bot: false, x: 2540, y: 190 },
    ],
  });
  try {
    const { room } = startGame(s);
    const frames = [];
    const move = (player, x, y) => assert.ok(room.teleport(player.id, [x, y]));
    const send = (player, input) => setInput(s, player.id, { seq: nextSeq(s, player), ...input });
    // Only the runner is a target. Return five ticks into the downstroke.
    for (let tick = 1; tick <= 110; tick++) {
      if (tick === 10) {
        send(hunter, { transit: 'station' });
        move(runner, 1300, 600);
      }
      if (tick === 22 || tick === 53) move(runner, 1800, 600);
      if (tick === 47) move(runner, 1300, 700);
      if (tick === 44) move(hunter, 530, 730);
      step(s);
      frames.push(snapshot(s));
    }
    assert.equal(frames[19].traps[0].aiming, true);
    assert.equal(frames[46].traps[0].deployedAt, 52);
    assert.equal(frames[82].traps[0].deployedAt, undefined);
    assert.deepEqual(frames[68].litStations, ['station']);
    assert.equal(frames[69].litStations, undefined);
    move(runner, 850, 520);
    send(runner, { interact: true, target: { kind: 'container', id: 0 } });
    step(s);
    move(runner, 870, 675);
    for (let i = 0; i < 15; i++) step(s);
    const seen = snapshot(s);
    assert.deepEqual(seen.openedTrunks, [0]);
    move(runner, 1800, 600);
    for (let i = 0; i < 32; i++) step(s);
    const hidden = snapshot(s);
    assert.equal(hidden.traps[0].deployedAt, undefined);
    // Exercise the missing-record case as well as obscuring the old positions.
    hidden.traps = [];
    hidden.openedTrunks = [];
    return { map: arenaMap, frames, runner: runner.id, seen, hidden };
  } finally {
    disposePhysics(s);
  }
}

async function capture(base, browser, { map, frames, runner, seen, hidden }) {
  const page = await browser.newPage({ viewport: { width: 800, height: 520 } });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/feedback-witness', route => route.fulfill({
    contentType: 'text/html', body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
  }));
  await page.goto(base + '/feedback-witness');
  await page.evaluate(async ({ map, initial, runner, zoom }) => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const fixture = window.feedbackWitness = { state: initial, camera: { x: 800, y: 620, zoom }, fog: false };
    const viewer = () => fixture.fog ? fixture.state.players.find(p => p.id === runner) : null;
    const scene = makeArenaScene({
      sight: await initCoreSight(), map: () => map, state: () => fixture.state, self: () => null,
      playerId: () => null, directed: () => true, palette: () => 'signature', follow: viewer, replay: () => false,
      director: { step() {}, viewer, fog: () => fixture.fog, followId: () => viewer()?.id, frame: () => fixture.camera },
      onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
    });
    const game = new Phaser.Game({
      type: Phaser.WEBGL, width: 800, height: 520, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene,
    });
    fixture.draw = async ({ frame, fog, scale }) => {
      fixture.state = frame;
      fixture.fog = fog;
      fixture.camera.zoom = scale;
      await new Promise(resolve => game.events.once('postrender', resolve));
      return game.canvas.toDataURL('image/png').split(',')[1];
    };
  }, { map, initial: frames[0], runner, zoom });
  await page.waitForFunction(() => window.feedbackWitness.scene?.trapImages?.used && window.feedbackWitness.scene.tileCache.settled);
  const draw = (frame, scale = zoom, fog = false) =>
    page.evaluate(options => window.feedbackWitness.draw(options), { frame, scale, fog });
  for (const frame of frames) {
    const png = await draw(frame);
    await writeFile(`${out}/tick-${frame.tick}.png`, Buffer.from(png, 'base64'));
  }
  for (const [name, scale] of [['directed', 0.5], ['inside', 1.288]]) {
    await draw(frames[32], scale);
    await page.waitForFunction(() => window.feedbackWitness.scene.tileCache.settled);
    await page.screenshot({ path: `${out}/${name}.png` });
  }
  for (const frame of [seen, hidden]) {
    await draw(frame, zoom, true);
    const memory = await page.evaluate(async () => {
      // Let the same eye and shade transitions used in play settle.
      for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame);
      const { scene } = window.feedbackWitness;
      return { trunks: [...scene.trunkMemory], traps: [...scene.trapMemory.keys()], lit: scene.view.lit(920, 600) };
    });
    assert.equal(memory.lit, frame === seen);
    assert.deepEqual(memory.trunks, [[0, true]]);
    assert.deepEqual(memory.traps, ['turret']);
    await page.screenshot({ path: `${out}/memory-${frame === seen ? 'seen' : 'hidden'}.png` });
  }
  assert.deepEqual(errors, []);
  console.log(`${frames.length} frames at 20 Hz, two camera scales and a sight-memory pair in ${out}`);
}
