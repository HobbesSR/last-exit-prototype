// Captures for the shared building styles experiment (#2013 stage 2, 56 "Shared building styles").
// For each seed, generate the live map with `buildingStyles` off and on (geometry is identical),
// frame one building of every style the styled map uses, and render both through the production
// scene. Each seed gets a sheet with the default paints on the left and the styles on the right.
// Usage: node tools/building-style-capture.mjs [--seeds 1,42] [--zoom 1.12] [--styles 'storefront: violet-brick']
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { generateLiveMap } from '../map/live.ts';
import { BUILDING_STYLES } from '../shared/building-styles.ts';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
const seeds = arg('--seeds', '1,42').split(',').map(Number);
const zoom = Number(arg('--zoom', '1.12'));
const styles = arg('--styles', true);
if (!Number.isFinite(zoom) || zoom <= 0) throw new Error('--zoom must be a positive number');
const folder = 'test-results/issue-2013';
await mkdir(folder, { recursive: true });
const viewport = { width: 1920, height: 1080 };
const clip = { x: 560, y: 290, width: 800, height: 500 };

/**
 * One camera per style. The styles began as the presets' paints, so many buildings look the same
 * either way; each row prefers the first roof whose preset paint differs from its style's.
 */
function cameras(map, presets) {
  const byId = new Map((map.buildings ?? []).map(b => [b.id, b]));
  const presetById = new Map((presets.roofs ?? []).map(r => [r.id, r]));
  const seen = new Map();
  for (const roof of map.roofs ?? []) {
    const style = ((roof.buildingId && byId.get(roof.buildingId)?.appearance) || roof.appearance)?.style;
    if (!style || seen.get(style)?.changed) continue;
    const changed = presetById.get(roof.id)?.appearance?.roofPaint !== BUILDING_STYLES[style].roofPaint;
    if (seen.has(style) && !changed) continue;
    seen.set(style, {
      style, roof: roof.id, changed,
      x: Math.round(roof.bounds.x + roof.bounds.w / 2), y: Math.round(roof.bounds.y + roof.bounds.h / 2),
      // The eye stands just below the roof, outside it, and sees its whole face.
      eyeY: Math.round(roof.bounds.y + roof.bounds.h + 72),
    });
  }
  return [...seen.values()];
}

const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
const counts = { chrome: browser.version(), zoom, styles, seeds: {} };
try {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/style-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0">
      <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
      <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>`,
  }));
  for (const seed of seeds) {
    const maps = { paints: generateLiveMap(seed), styles: generateLiveMap(seed, undefined, undefined, false, false, styles) };
    const shots = cameras(maps.styles, maps.paints);
    counts.seeds[seed] = shots;
    const files = [];
    for (const [variant, map] of Object.entries(maps)) {
      await page.goto(`${base}/style-fixture`);
      await page.evaluate(async ({ map, viewport, zoom, start }) => {
        const { makeArenaScene } = await import('/arena-scene.js');
        const { initCoreSight } = await import('/shared/sight-core.ts');
        const state = { tick: 1, players: [], gates: map.gates, items: [], bodies: [], traps: [], projectiles: [], effects: [] };
        const fixture = window.fixture = { camera: { x: start.x, y: start.y, zoom } };
        const scene = makeArenaScene({
          sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'self',
          palette: () => 'signature', directed: () => true, follow: () => null, replay: () => false,
          // A fogged eye outside the roof keeps every roof closed, so its paint shows (15 "Covers").
          director: { step() {}, viewer: () => fixture.eye, fog: () => true, followId: () => fixture.eye?.id, frame: () => fixture.camera },
          onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
        });
        fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true },
          render: { preserveDrawingBuffer: true }, scene });
      }, { map: JSON.parse(JSON.stringify(map)), viewport, zoom, start: shots[0] });
      await page.waitForFunction(() => window.fixture.scene?.ready);
      for (const shot of shots) {
        await page.evaluate(({ x, y, eyeY }) => {
          Object.assign(window.fixture.camera, { x, y });
          window.fixture.eye = { id: 'observer', role: 'contestant', x, y: eyeY };
        }, shot);
        await page.waitForFunction(() => {
          const { scene, camera } = window.fixture;
          const view = scene.cameraView();
          if (view.x !== camera.x || view.y !== camera.y || view.zoom !== camera.zoom) return false;
          // Every roof in frame has faded fully closed.
          const inFrame = cover => Math.abs(cover.x - camera.x) < 500 && Math.abs(cover.y - camera.y) < 320;
          if (scene.covers.some(cover => cover.revealedAlpha === 0 && inFrame(cover) && cover.group.alpha < 1)) return false;
          const { tiles, overheadTiles, groups } = scene.tileCache;
          const ready = tile => tile.empty || tile.resolution > 0;
          return tiles.size > 0 && [...tiles.values()].every(ready)
            && [...overheadTiles.values()].every(tile => !groups.get(tile.group).visible || ready(tile));
        });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const file = `${folder}/seed-${seed}-${shot.style}-${variant}.png`;
        await page.screenshot({ path: file, clip });
        files.push(file);
      }
    }
    // One sheet per seed: a row per style, the presets' paints left and the style right.
    const { readFile } = await import('node:fs/promises');
    const frames = await Promise.all(files.map(async file => 'data:image/png;base64,' + (await readFile(file)).toString('base64')));
    const sheet = await page.evaluate(async ({ frames, shots, clip, seed, zoom }) => {
      const head = 44, gap = 12, rows = shots.length;
      const canvas = document.createElement('canvas');
      canvas.width = clip.width * 2 + gap;
      canvas.height = rows * (clip.height + head);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#142230';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = 'bold 21px sans-serif';
      ctx.fillStyle = '#f3e9cd';
      for (const [i, shot] of shots.entries()) {
        const top = i * (clip.height + head);
        ctx.fillText(`seed ${seed} · ${zoom}x · ${shot.roof} · presets' paints`, 18, top + 29);
        ctx.fillText(`style ${shot.style}${shot.changed ? '' : ' (same paint as its preset)'}`, clip.width + gap + 18, top + 29);
        for (const [column, index] of [[0, i], [1, rows + i]]) {
          const image = new Image();
          image.src = frames[index];
          await image.decode();
          ctx.drawImage(image, column * (clip.width + gap), top + head);
        }
      }
      return canvas.toDataURL().split(',')[1];
    }, { frames, shots, clip, seed, zoom });
    await writeFile(`${folder}/sheet-seed-${seed}.png`, Buffer.from(sheet, 'base64'));
    console.log(seed, shots.map(s => s.style).join(', '));
  }
  await writeFile(`${folder}/counts.json`, JSON.stringify(counts, null, 2) + '\n');
  assert.deepEqual(errors, []);
} finally {
  await close();
}
