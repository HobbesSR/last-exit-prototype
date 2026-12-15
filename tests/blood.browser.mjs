// Blood decals in the arena (#1558 step 4; 17.8 "Blood colour and age"; 29.4): real Phaser pixels on a small map. A
// landed decal the player sees is drawn opaque in its age's colour, aging retints it only on crossing a step, it stays
// known and keeps aging once out of sight, and it is gone at its until tick. Ticks and lifetimes are test-local.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';

await mkdir('test-results', { recursive: true });
const { server, base, browser } = await serveWithBrowser({ profileSummary: false });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  collectBrowserErrors(page, errors);
  await page.route('**/blood-fixture', route => route.fulfill({ contentType: 'text/html', body: '<html><body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body></html>' }));
  await page.goto(`${base}/blood-fixture`);
  await page.evaluate(async () => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const map = { seed: 1, width: 3000, height: 2000, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 50 }, (_, y) => ({ y, runs: [[0, 75]] })) },
      // A wall between the player and the far decal: out of sight, never learned.
      obstacles: [{ id: 'wall', kind: 'wall', x: 700, y: 250, w: 40, h: 300 }] };
    const player = { id: 'self', name: 'Tester', role: 'contestant', x: 500, y: 400, heading: 0, status: 'active', hp: 100, maxHp: 100 };
    // Lands at tick 4 and leaves at 84: 80 ticks of life over BLOOD_AGE_STEPS steps.
    const near = { id: 0, x: 560, y: 470, fromX: 500, fromY: 400, thrown: 0, landed: 4, until: 84, radius: 9 };
    const hidden = { id: 1, x: 800, y: 400, fromX: 820, fromY: 400, thrown: 0, landed: 4, until: 84, radius: 9 };
    const state = { tick: 4, players: [player], gates: [], items: [], traps: [], projectiles: [], effects: [], blood: [near, hidden] };
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const api = { sight: await initCoreSight(), map: () => window.fixture.map, state: () => window.fixture.state, self: () => player, playerId: () => player.id,
      directed: () => false, follow: () => null, replay: () => false, onFrame() {}, onReady(scene) { window.fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 };
    window.fixture = { map, player, state, near };
    window.fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 900, height: 700, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene: makeArenaScene(api) });
  });
  // The static drawing is recorded (the map has no tree or roof, so no overhead group to wait on).
  await page.waitForFunction(() => window.fixture.scene?.tileCache?.drawings.length);
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const f = window.fixture, s = f.scene;
    s.scene.pause();
    // Ordinary progression: no cut, as a live view advances.
    f.at = async tick => { f.state = { ...f.state, tick }; s.update(performance.now(), 16); await new Promise(r => requestAnimationFrame(r)); s.update(performance.now(), 16); };
    f.pixel = (wx, wy) => {
      const c = s.cameras.main, gl = f.game.renderer.gl, rgba = new Uint8Array(4);
      const px = Math.round((wx - c.worldView.x) * c.zoom), py = Math.round((wy - c.worldView.y) * c.zoom);
      gl.readPixels(px, gl.drawingBufferHeight - py - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return [...rgba].slice(0, 3);
    };
  });
  const { colours, steps } = await page.evaluate(async () => {
    const { bloodColour, BLOOD_AGE_STEPS } = await import('/blood-drawing.js');
    return { steps: BLOOD_AGE_STEPS, colours: Array.from({ length: BLOOD_AGE_STEPS + 1 }, (_, i) => bloodColour(i / BLOOD_AGE_STEPS)) };
  });
  const rgb = c => [c >> 16 & 255, c >> 8 & 255, c & 255];
  const close = (a, b, label) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 3), `${label}: ${a} vs ${b}`);
  const sample = () => page.evaluate(() => { const f = window.fixture; return { pixel: f.pixel(f.near.x, f.near.y), redraws: f.scene.bloodDecals.redraws, known: [...f.scene.bloodMemory.keys()] }; });

  await page.evaluate(async () => { window.fixture.scene.cutTo(); await window.fixture.at(4); });
  const fresh = await sample();
  await page.screenshot({ path: 'test-results/blood-decal.png' });
  close(fresh.pixel, rgb(colours[0]), 'a fresh decal is drawn in the first stop');
  assert.deepEqual(fresh.known, [0], 'the decal behind the wall is not learned');
  assert.equal(fresh.redraws, 1);
  // Within a step, aging redraws nothing; across one, it retints once.
  const lifetime = 80, stepTicks = lifetime / steps;
  await page.evaluate(t => window.fixture.at(t), 4 + Math.floor(stepTicks / 2) - 1);
  assert.equal((await sample()).redraws, 1, 'no redraw within a step');
  await page.evaluate(t => window.fixture.at(t), 4 + Math.ceil(stepTicks / 2) + 1);
  assert.equal((await sample()).redraws, 2, 'one redraw on crossing a step');
  // Out of sight and no longer sent, it is still drawn, in its colour at the current tick.
  await page.evaluate(() => { const f = window.fixture; f.state = { ...f.state, blood: [] }; f.player.x = 900; f.player.y = 1500; });
  await page.evaluate(t => window.fixture.at(t), 4 + lifetime / 2);
  const remembered = await page.evaluate(() => { const f = window.fixture, d = f.scene.bloodDecals.decals.get(0); return { known: [...f.scene.bloodMemory.keys()], step: d?.step }; });
  assert.deepEqual(remembered.known, [0], 'a seen decal stays known out of sight');
  assert.equal(remembered.step, steps / 2, 'and ages at the current tick');
  // A cut that keeps the subject and the time (the tab coming back) keeps what it knows.
  await page.evaluate(async t => { window.fixture.scene.cutTo(); await window.fixture.at(t); }, 4 + lifetime / 2 + 1);
  assert.deepEqual((await sample()).known, [0], 'a same-subject cut keeps the memory');
  // A seek back, or another subject, has not seen it.
  await page.evaluate(async t => { window.fixture.scene.cutTo(); await window.fixture.at(t); }, 10);
  assert.deepEqual((await sample()).known, [], 'a seek back starts the memory empty');
  await page.evaluate(async t => {
    const f = window.fixture; f.state = { ...f.state, blood: [f.near] }; f.player.x = 500; f.player.y = 400;
    await f.at(t);
  }, 12);
  assert.deepEqual((await sample()).known, [0], 'learned again in sight');
  await page.evaluate(async t => { const f = window.fixture; f.player.id = 'other'; f.player.playerIdx = 1; f.state = { ...f.state, blood: [] }; f.player.x = 900; f.player.y = 1500; await f.at(t); }, 13);
  assert.deepEqual((await sample()).known, [], 'another subject has not seen it');
  await page.evaluate(async t => { const f = window.fixture; f.player.id = 'self'; delete f.player.playerIdx; f.state = { ...f.state, blood: [f.near] }; f.player.x = 500; f.player.y = 400; await f.at(t); }, 14);
  await page.evaluate(async t => { const f = window.fixture; f.state = { ...f.state, blood: [] }; await f.at(t); }, 4 + lifetime);
  assert.deepEqual((await sample()).known, [], 'gone at its until tick');
  assert.equal(await page.evaluate(() => window.fixture.scene.bloodDecals.decals.size), 0);
  assert.deepEqual(errors, []);
  console.log('blood browser check passed');
} finally {
  await browser.close();
  await server.close();
}
