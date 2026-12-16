// Render the adopted geometry (42.98) through the production scene.
import assert from 'node:assert/strict';
import { containerBody } from '../shared/simulation/containers.ts';
import { readFile, writeFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const zoomArg = process.argv.indexOf('--zoom');
const zoom = zoomArg < 0 ? 1.12 : Number(process.argv[zoomArg + 1]);
if (!Number.isFinite(zoom) || zoom <= 0) throw new Error('--zoom must be a positive number');
const freight = process.argv.includes('--freight');
const pilots = freight || process.argv.includes('--pilots');
const folder = pilots ? 'test-results/issue-1837' : 'test-results/issue-1895';
const viewport = { width: 1920, height: 1080 };
const clip = freight ? { x: 480, y: 300, width: 960, height: 480 } : { x: 320, y: 144, width: 1280, height: 792 };
const joins = [['yard', 12240, 4896], ['houses', 5760, 5616], ['block', 10656, 2736], ['breach', 6450, 5650], ['field', 8568, 1056]];
const pilotViews = [['yard', 6510, 2620], ['cover', 12720, 2328]];
// Follow the approach to the east end of seed 1's long through load.
const approach = [['outside', 6770, 2736], ['threshold', 6696, 2736], ['inside', 6450, 2736]];
const views = freight ? { 'pilot-1': approach } : pilots ? { 'base-1': pilotViews, 'pilot-1': pilotViews } : {
  default: [...joins, ['freight', 10464, 4944], ['service', 12240, 2304], ['park', 9360, 4992], ['works', 13224, 4704]],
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
    const bodies = pilots ? map.containers.map(c => ({
      ...containerBody(c), owner: { kind: 'container', variant: c.kind, opened: false },
    })) : [];
    await page.goto(`${base}/geometry-fixture`);
    await page.evaluate(async ({ map, viewport, zoom, bodies, items, start }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const state = { tick: 1, players: [], gates: map.gates, items, bodies, traps: [], projectiles: [], effects: [] };
      // Start at the first shot so the readiness check never waits on abandoned origin tiles.
      const [, x, y] = start;
      const fixture = window.fixture = { camera: { x, y, zoom } };
      const scene = makeArenaScene({
        sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'self',
        palette: () => 'signature', directed: () => true, follow: () => fixture.eye, replay: () => false,
        director: { step() {}, viewer: () => fixture.eye, fog: () => !!fixture.eye, followId: () => fixture.eye?.id, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
      });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
    }, { map, viewport, zoom, bodies, start: cameras[0], items: pilots ? map.items : [] });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    console.log(name, await page.evaluate(() => {
      const { drawings, shadows } = window.fixture.scene.tileCache;
      return { baseDrawings: drawings.length, zoomSensitive: drawings.filter(d => d.wall).length, shadows: shadows.length };
    }));
    for (const [view, x, y] of cameras) {
      await page.evaluate(({ x, y, freight }) => {
        Object.assign(window.fixture.camera, { x, y });
        if (freight) window.fixture.eye = { x, y, id: 'observer', role: 'contestant' };
      }, { x, y, freight });
      await page.waitForFunction(position => {
        const { scene, camera } = window.fixture;
        const view = scene.cameraView();
        if (view.x !== camera.x || view.y !== camera.y || view.zoom !== camera.zoom) return false;
        if (position) {
          if (!scene.eye || Math.abs(scene.eye.x - camera.x) > 1) return false;
          const load = scene.covers.find(c => c.x === 6192 && c.y === 2736);
          if (load?.group.alpha !== (position === 'outside' ? 1 : 0)) return false;
        } else if (scene.covers.some(cover => cover.group.alpha !== cover.revealedAlpha)) return false;
        const { tiles, overheadTiles, groups } = scene.tileCache;
        const ready = tile => tile.empty || tile.resolution > 0;
        // TileCache only queues overhead art for visible groups.
        return tiles.size > 0 && [...tiles.values()].every(ready)
          && [...overheadTiles.values()].every(tile => !groups.get(tile.group).visible || ready(tile));
      }, freight ? view : null);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const prefix = pilots ? `pilot-${zoom}` : '42.98-join';
      await page.screenshot({ path: `${folder}/${prefix}-${name}-${view}.png`, clip });
    }
  }
  if (pilots) {
    const sheets = freight ? ['freight'] : pilotViews.map(([view]) => view);
    for (const view of sheets) {
      const prefix = folder + '/pilot-' + zoom + '-';
      const files = freight ? approach.map(([position]) => 'pilot-1-' + position)
        : Object.keys(views).map(name => name + '-' + view);
      const frames = await Promise.all(files.map(async file =>
        'data:image/png;base64,' + (await readFile(prefix + file + '.png')).toString('base64')));
      const sheet = await page.evaluate(async ({ frames, view, zoom, clip }) => {
        const canvas = document.createElement('canvas');
        const step = clip.height + 44;
        canvas.width = clip.width;
        canvas.height = step * frames.length;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#142230';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.font = 'bold 21px sans-serif';
        ctx.fillStyle = '#f3e9cd';
        const labels = view === 'freight' ? ['Approach', 'Threshold', 'Inside']
          : view === 'yard' ? ['Market', 'Shipyard'] : ['Cover', 'Ambient cover'];
        for (const [i, src] of frames.entries()) {
          const image = new Image();
          image.src = src;
          await image.decode();
          ctx.fillText(labels[i] + '    /    seed 1    /    ' + zoom + 'x', 18, step * i + 29);
          ctx.drawImage(image, 0, step * i + 44);
        }
        return canvas.toDataURL().split(',')[1];
      }, { frames, view, zoom, clip });
      await writeFile(prefix + view + '.png', Buffer.from(sheet, 'base64'));
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await close();
}
