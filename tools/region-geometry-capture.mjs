// Render the saved geometry comparison (42.98) through the production scene.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const zoomArg = process.argv.indexOf('--zoom');
const zoom = zoomArg < 0 ? 1.12 : Number(process.argv[zoomArg + 1]);
if (!Number.isFinite(zoom) || zoom <= 0) throw new Error('--zoom must be a positive number');
const folder = 'test-results/integrated-geometry';
const viewport = { width: 1920, height: 1080 };
const clip = { x: 320, y: 144, width: 1280, height: 792 };
const joins = [['yard', 12240, 4896], ['houses', 5760, 5616], ['block', 10656, 2736], ['breach', 6450, 5650], ['field', 8568, 1056]];
const views = {
  default: joins,
  trial: [...joins, ['service', 12240, 2304], ['park', 9360, 4992], ['works', 13224, 4704]],
  street: [['rail', 2460, 432], ['lots', 4788, 432]],
};

const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
try {
  console.log('Chrome', browser.version());
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/geometry-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0">
      <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
      <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>`,
  }));
  for (const [name, cameras] of Object.entries(views)) {
    const map = JSON.parse(await readFile(`${folder}/${name}.json`, 'utf8'));
    await page.goto(`${base}/geometry-fixture`);
    await page.evaluate(async ({ map, viewport, zoom }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const state = { tick: 1, players: [], gates: map.gates, items: [], traps: [], projectiles: [], effects: [] };
      const fixture = window.fixture = { camera: { x: 0, y: 0, zoom } };
      const scene = makeArenaScene({
        sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'self',
        palette: () => 'signature', directed: () => true, follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
      });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
    }, { map, viewport, zoom });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    console.log(name, await page.evaluate(() => {
      const { drawings, shadows } = window.fixture.scene.tileCache;
      return { baseDrawings: drawings.length, zoomSensitive: drawings.filter(d => d.wall).length, shadows: shadows.length };
    }));
    for (const [view, x, y] of cameras) {
      await page.evaluate(({ x, y }) => Object.assign(window.fixture.camera, { x, y }), { x, y });
      await page.waitForFunction(() => {
        const { scene, camera } = window.fixture;
        const view = scene.cameraView();
        if (view.x !== camera.x || view.y !== camera.y || view.zoom !== camera.zoom) return false;
        // The unfogged director reveals every roof and crown, even off camera.
        if (scene.covers.some(cover => cover.group.alpha !== cover.revealedAlpha)) return false;
        const { tiles, overheadTiles, groups } = scene.tileCache;
        const ready = tile => tile.empty || tile.resolution > 0;
        // TileCache only queues overhead art for visible groups.
        return tiles.size > 0 && [...tiles.values()].every(ready)
          && [...overheadTiles.values()].every(tile => !groups.get(tile.group).visible || ready(tile));
      });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: `${folder}/42.98-join-${name}-${view}.png`, clip });
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await close();
}
