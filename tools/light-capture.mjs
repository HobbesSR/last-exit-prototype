// Captures a live map's light (29.4.2): the whole map, then its west end, middle and east end at play height, as one sheet.
//
//   node tools/light-capture.mjs [--seed=9] [--out=test-results/light-capture]
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { generateLiveMap } from '../map/live.ts';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { cliArgs } from '../tests/helpers/args.js';

const args = cliArgs(), seed = Number(args.get('seed') ?? 9), out = path.resolve(args.get('out') ?? 'test-results/light-capture');
const map = generateLiveMap(seed), { width: W, height: H } = map, SIZE = { width: 1500, height: 800 }, CLOSE = 0.7;
const views = [['map', W / 2, H / 2, Math.min(SIZE.width / W, SIZE.height / H) * 0.98], ['west', W * 0.08, H / 2, CLOSE], ['middle', W / 2, H * 0.35, CLOSE], ['east', W * 0.92, H / 2, CLOSE]];
await mkdir(out, { recursive: true });
const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
try {
  const page = await browser.newPage({ viewport: SIZE }), errors = [], shots = {};
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/light-capture', route => route.fulfill({ contentType: 'text/html', body: `<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
    <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>` }));
  await page.goto(`${base}/light-capture`);
  await page.evaluate(async ({ map, size }) => {
    const { makeArenaScene } = await import('/arena-scene.js'), { initCoreSight } = await import('/shared/sight-core.ts');
    const state = { tick: 1, players: [], bodies: [], gates: map.gates, items: [], traps: [], projectiles: [], effects: [] };
    const fixture = window.fixture = { camera: { x: map.width / 2, y: map.height / 2, zoom: 0.1 } };
    const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'director', directed: () => true,
      palette: () => 'signature', follow: () => null, replay: () => false, director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
      onFrame() {}, onReady(ready) { fixture.scene = ready; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
    new Phaser.Game({ type: Phaser.WEBGL, ...size, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene });
  }, { map, size: SIZE });
  await page.waitForFunction(() => window.fixture.scene?.ready);
  for (const [name, x, y, zoom] of views) {
    await page.evaluate(camera => Object.assign(window.fixture.camera, camera), { x, y, zoom });
    // The new view asks for its tiles over the next frames, and roofs take a moment to fade.
    await page.waitForTimeout(1500);
    await page.waitForFunction(() => window.fixture.scene.tileCache.settled, null, { timeout: 60000 });
    shots[name] = `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;
  }
  if (errors.length) throw new Error(errors.join('\n'));
  const sheet = await browser.newPage({ viewport: { width: 1500, height: 1070 } });
  await sheet.setContent(`<body style="margin:0;background:#000"><img src="${shots.map}" width="1500" style="display:block"><div style="display:flex;gap:6px;margin-top:6px">
    ${['west', 'middle', 'east'].map(name => `<img src="${shots[name]}" width="496">`).join('')}</div></body>`);
  await sheet.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth));
  await sheet.screenshot({ path: path.join(out, `light-seed-${seed}.png`) });
  const meta = { generator: map.generator, seed, size: [W, H], gradient: map.appearance.lighting.gradient, fields: map.appearance.lighting.fields.length, views };
  await writeFile(path.join(out, `light-seed-${seed}.json`), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(JSON.stringify(meta));
} finally { await close(); }
