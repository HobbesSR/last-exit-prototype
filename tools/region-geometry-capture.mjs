// Render the saved geometry comparison (42.98) through the production scene.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const folder = 'test-results/integrated-geometry';
const viewport = { width: 1920, height: 1080 };
const clip = { x: 320, y: 144, width: 1280, height: 792 };
const joins = [['yard', 12240, 4896], ['houses', 5760, 5616], ['block', 10656, 2736]];
const views = {
  default: joins,
  trial: [...joins, ['service', 12240, 2304], ['park', 9360, 4992], ['works', 13224, 4704]],
  street: [['rail', 2460, 432], ['lots', 4788, 432]],
};

const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
try {
  const page = await browser.newPage({ viewport });
  const errors = [];
  collectBrowserErrors(page, errors);
  await page.route('**/geometry-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><body style="margin:0">
      <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
      <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>`,
  }));
  for (const [name, cameras] of Object.entries(views)) {
    const map = JSON.parse(await readFile(`${folder}/${name}.json`, 'utf8'));
    await page.goto(`${base}/geometry-fixture`);
    await page.evaluate(async ({ map, viewport }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const state = { tick: 1, players: [], gates: map.gates, items: [], traps: [], projectiles: [], effects: [] };
      const fixture = window.fixture = { camera: { x: 0, y: 0, zoom: 1.12 } };
      const scene = makeArenaScene({
        sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'self',
        palette: () => 'signature', directed: () => true, follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
      });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
    }, { map, viewport });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    for (const [view, x, y] of cameras) {
      await page.evaluate(({ x, y }) => Object.assign(window.fixture.camera, { x, y }), { x, y });
      await page.waitForTimeout(1800);
      await page.screenshot({ path: `${folder}/${name}-${view}.png`, clip });
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await close();
}
