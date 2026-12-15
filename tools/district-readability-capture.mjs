import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const map = JSON.parse(await readFile('test-results/integrated-geometry/trial.json', 'utf8'));
const output = 'docs/reports/issue-1882';
await mkdir(output, { recursive: true });
const themes = ['signature', 'neonAftermath', 'sodiumGraveyard', 'deadMall', 'broadcastLockdown', 'signature-control', 'signature-wash', 'signature-pavement'];
const positions = { bright: [8076, 1452, -48], quiet: [8500, 2800, 0] };

// Remove one layer at a time at the same camera. The district field stays active.
function controlMap(theme) {
  const result = structuredClone(map);
  result.chargers = result.chargers.filter(charger => charger.id !== 'charger-3380');
  if (theme === 'signature-control') return result;
  const { appearance } = result;
  appearance.commercial = appearance.commercial.filter(mark => mark.id !== 'charging@162,24:charging-rig-stripes');
  appearance.scars = appearance.scars.filter(mark => mark.id !== 'charging@162,24:charging-rig-scorch');
  const pad = appearance.surfaces.find(surface => surface.id === 'charging@162,24:charging-rig-pad');
  pad.weathered = false;
  if (theme === 'signature-pavement') {
    appearance.lighting.fields = appearance.lighting.fields.filter(field => field.id !== 'charging@162,24:charging-rig-wash');
  }
  return result;
}
const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
const errors = [];
const counts = [];
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/district-fixture', route => route.fulfill({ contentType: 'text/html', body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>' }));
  for (const theme of themes) {
    const control = theme.startsWith('signature-');
    const sceneMap = control ? controlMap(theme) : map;
    await page.goto(`${base}/district-fixture`);
    await page.evaluate(async ({ map, theme }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const player = { id: 'self', name: '', role: 'contestant', x: 0, y: 0, heading: 0, status: 'active', hp: 100, maxHp: 100 };
      const body = { id: 'prop', kind: 'prop', x: 0, y: 0, angle: .25, generation: 1, shape: { kind: 'box', hx: 16, hy: 12 } };
      const state = { tick: 1, players: [player], bodies: [body], gates: map.gates, items: [], traps: [], projectiles: [], effects: [] };
      const fixture = window.fixture = { camera: { x: 0, y: 0, zoom: 1.12 }, player, body, state };
      const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null,
        playerId: () => 'director', directed: () => true, palette: () => theme, follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1920, height: 1080, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene });
    }, { map: sceneMap, theme: control ? 'signature' : theme });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    for (const [place, [x, y, shift]] of Object.entries(positions)) for (const zoom of [1.12, .5, .2]) {
      if (control && place !== 'bright') continue;
      if (control && theme !== 'signature-control' && zoom !== 1.12) continue;
      await page.evaluate(({ x, y, zoom, shift }) => {
        const f = window.fixture;
        Object.assign(f.camera, { x, y, zoom });
        Object.assign(f.player, { x: x + shift, y: y + shift });
        Object.assign(f.body, { x: x + shift + 65, y: y + shift });
        f.state.tick++;
      }, { x, y, zoom, shift });
      await page.waitForFunction(() => {
        const { scene, camera } = window.fixture;
        const v = scene.cameraView();
        const { tiles, overheadTiles, groups } = scene.tileCache;
        const ready = t => t.empty || t.resolution > 0;
        return v.x === camera.x && v.y === camera.y && v.zoom === camera.zoom && tiles.size > 0 && [...tiles.values()].every(ready) && [...overheadTiles.values()].every(t => !groups.get(t.group).visible || ready(t));
      }, null, { timeout: 60000 });
      await page.waitForTimeout(500);
      const tiles = await page.evaluate(() => { const c = window.fixture.scene.tileCache; return { base: c.tiles.size, overhead: c.overheadTiles.size, visibleGroups: [...c.groups.values()].filter(g => g.visible).length }; });
      counts.push({ theme, place, zoom, ...tiles });
      await page.screenshot({ path: `${output}/${theme}-${place}-${zoom}.png`, clip: { x: 510, y: 290, width: 900, height: 500 } });
      if (theme === 'signature' && place === 'quiet' && zoom !== 1.12) {
        for (const offset of [-400, 400]) {
          await page.evaluate(offset => { window.fixture.camera.x += offset; }, offset);
          await page.waitForTimeout(1000);
          const panTiles = await page.evaluate(() => { const c = window.fixture.scene.tileCache; return { base: c.tiles.size, overhead: c.overheadTiles.size, visibleGroups: [...c.groups.values()].filter(g => g.visible).length }; });
          counts.push({ theme, place, zoom, offset, ...panTiles });
          await page.screenshot({ path: `${output}/pan-${zoom}-${offset}.png`, clip: { x: 510, y: 290, width: 900, height: 500 } });
          await page.evaluate(offset => { window.fixture.camera.x -= offset; }, offset);
        }
      }
    }
  }
  await writeFile(`${output}/counts.json`, JSON.stringify({ chrome: browser.version(), counts }, null, 2) + '\n');
  assert.deepEqual(errors, []);
} finally { await close(); }
