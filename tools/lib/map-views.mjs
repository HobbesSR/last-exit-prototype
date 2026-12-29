import { collectBrowserErrors, serveWithBrowser } from '../../tests/helpers/browser.js';

/**
 * Pictures of a game map through the game's own renderer. `views` are `[name, x, y, zoom]` in world units.
 * Calls `use(shots, browser)` with a PNG buffer per name while the browser is still open, and throws on any page error.
 */
export async function withMapViews(map, views, size, use) {
  const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    const page = await browser.newPage({ viewport: size }), errors = [], shots = {};
    collectBrowserErrors(page, errors, { consoleErrors: true });
    await page.route('**/map-views', route => route.fulfill({ contentType: 'text/html', body: `<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
      <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>` }));
    await page.goto(`${base}/map-views`);
    await page.evaluate(async ({ map, size }) => {
      const { makeArenaScene } = await import('/arena-scene.js'), { initCoreSight } = await import('/shared/sight-core.ts');
      const state = { tick: 1, players: [], bodies: [], gates: map.gates, items: [], traps: [], projectiles: [], effects: [] };
      const fixture = window.fixture = { camera: { x: map.width / 2, y: map.height / 2, zoom: 0.1 } };
      const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'director', directed: () => true,
        palette: () => 'signature', follow: () => null, replay: () => false, director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
        onFrame() {}, onReady(ready) { fixture.scene = ready; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
      new Phaser.Game({ type: Phaser.WEBGL, ...size, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene });
    }, { map, size });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    for (const [name, x, y, zoom] of views) {
      await page.evaluate(camera => Object.assign(window.fixture.camera, camera), { x, y, zoom });
      // The new view asks for its tiles over the next frames, and roofs take a moment to fade.
      await page.waitForTimeout(1500);
      await page.waitForFunction(() => window.fixture.scene.tileCache.settled, null, { timeout: 60000 });
      shots[name] = await page.screenshot();
    }
    if (errors.length) throw new Error(errors.join('\n'));
    return await use(shots, browser);
  } finally { await close(); }
}
