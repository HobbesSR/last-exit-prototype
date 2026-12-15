// Reproduce the #1880 loose-prop evidence through the production arena scene.
// Writes native crops to test-results. Each pair shows the initial and moved poses.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

await mkdir('test-results', { recursive: true });
const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
const errors = [];
try {
  for (const sceneKind of ['audit', 'contact']) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    collectBrowserErrors(page, errors, { consoleErrors: true });
    await page.route('**/wall-fixture', route => route.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
    }));
    await page.goto(`${base}/wall-fixture`);
    await page.evaluate(async sceneKind => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const map = {
        seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [],
        playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) },
        obstacles: [
          { kind: 'building', x: 2240, w: 108 }, { kind: 'window', x: 2348, w: 64 },
          { kind: 'building', x: 2412, w: 45 }, { kind: 'building', x: 2521, w: 104 },
          { kind: 'ruin-wall', x: 2689, w: 71 },
        ].map((o, i) => ({ ...o, id: `w${i}`, h: 12, y: 1544 })).concat([{ id: 'foliage', kind: 'tree', x: 2650, y: 1430, r: 40 }]),
        appearance: {
          ...(sceneKind === 'contact' ? { surfaces: [
            { id: 'light', bounds: { x: 2150, y: 1330, w: 800, h: 130 }, material: 'coolConcrete' },
            { id: 'dark', bounds: { x: 2150, y: 1460, w: 800, h: 130 }, material: 'nightAsphalt' },
          ] } : {}),
          outlines: [{ id: 'run', runKind: 'ruin', points: [{ x: 2250, y: 1450 }, { x: 2350, y: 1450 }, { x: 2400, y: 1400 }], gaps: [{ at: 55, span: 30 }] }],
          lighting: { fields: [{ id: 'cool', bounds: { x: 2600, y: 1200, w: 400, h: 520 }, tint: 'cobaltBlue', intensity: .42, falloff: 50 }] },
          marks: [{ id: 'patch', kind: 'patch-repair', bounds: { x: 2260, y: 1489, w: 85, h: 30 } }],
        },
      };
      if (sceneKind === 'audit') map.obstacles.push(
        { id: 'poly', kind: 'crate', x: 2290, y: 1345, w: 50, h: 35, points: [{ x: 0, y: 5 }, { x: 40, y: 0 }, { x: 50, y: 25 }, { x: 10, y: 35 }] },
        { id: 'rubble', kind: 'low-rubble', x: 2390, y: 1340, w: 60, h: 40, points: [{ x: 10, y: 10 }, { x: 30, y: 0 }, { x: 50, y: 5 }, { x: 60, y: 20 }, { x: 50, y: 35 }, { x: 30, y: 40 }, { x: 10, y: 35 }, { x: 0, y: 20 }] },
      );
      const state = { tick: 1, players: [], items: [], traps: [], projectiles: [], effects: [],
        gates: [{ id: 'd', kind: 'door', x: 2489, y: 1550, w: 64, h: 12, side: 'N', open: true, locked: false },
          { id: 'e', kind: 'door', x: 2657, y: 1550, w: 64, h: 12, side: 'N', open: true, locked: false }],
        bodies: [[-220, 16 / 1.12, 16 / 1.12], [-175, 32, 24, .25], [-93, 80, 46], [-5, 32], [81, 105, 16, .41], [176, 32, 24, .25], [242, 72]]
          .map(([dx, w, h, angle], i) => ({ id: `p${i}`, kind: 'prop', x: 2500 + dx, y: 1468, angle: angle || 0, generation: 1,
            shape: h ? { kind: 'box', hx: w / 2, hy: h / 2 } : { kind: 'circle', radius: w / 2 } })),
      };
      state.bodies.push({ id: 'cask', kind: 'prop', x: 2593, y: 1514, angle: .3, generation: 1,
        shape: { kind: 'circle', radius: 16 }, owner: { kind: 'prop', profile: 'explosive-barrel' } });
      if (sceneKind === 'audit') {
        const vertices = [{ x: -25, y: -15 }, { x: 12, y: -20 }, { x: 26, y: 2 }, { x: 13, y: 18 }, { x: -19, y: 14 }];
        state.bodies.push({ id: 'convex', kind: 'prop', x: 2500, y: 1375, angle: .4, generation: 1, shape: { kind: 'convex', vertices } });
      } else {
        state.gates = [];
        state.bodies = [];
        for (let row = 0; row < 2; row++) for (let i = 0; i < 8; i++) {
          const shape = i % 3 === 0 ? { kind: 'circle', radius: 16 } :
            i % 3 === 1 ? { kind: 'box', hx: 16, hy: 12 } : { kind: 'box', hx: 52.5, hy: 8 };
          state.bodies.push({ id: `r${row}-${i}`, kind: 'prop', x: 2200 + i * 85, y: 1400 + row * 130, angle: i * .21, generation: 1, shape });
        }
      }
      const fixture = window.fixture = { state, zoom: 1.12 };
      const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null,
        playerId: () => 'director', directed: () => true, palette: () => 'signature', follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ x: 2500, y: 1500, zoom: fixture.zoom }) },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => -1.57 });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1920, height: 1080, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
    }, sceneKind);
    await page.waitForFunction(() => window.fixture.scene?.propImages?.used > 0);
    const zooms = [1.12, .5, .35];
    const clip = sceneKind === 'audit' ? { x: 568, y: 320, width: 752, height: 440 } : { x: 518, y: 290, width: 900, height: 500 };
    const original = await page.evaluate(() => window.fixture.state.bodies);
    for (const zoom of zooms) {
      for (const moved of [false, true]) {
        await page.evaluate(({ zoom, moved, sceneKind, original }) => {
          const { state } = window.fixture;
          window.fixture.zoom = zoom;
          state.bodies = original;
          if (moved) {
            for (const body of state.bodies) {
              if (sceneKind === 'audit') {
                body.x += 10;
                body.y += 20;
              } else {
                body.y += body.id.startsWith('r1-') ? -130 : 130;
              }
              body.angle += Math.PI / 2;
            }
          }
          state.tick++;
        }, { zoom, moved, sceneKind, original });
        await page.waitForTimeout(600);
        const counts = await page.evaluate(() => {
          const pool = window.fixture.scene.propImages;
          return { placements: pool.used, shadows: pool.states.filter(state => state.svis).length };
        });
        console.log({ sceneKind, zoom, moved, ...counts });
        const prefix = sceneKind === 'audit' ? 'prop-audit' : 'prop-contact';
        const suffix = moved ? '-turned' : '';
        await page.screenshot({ path: `test-results/${prefix}-${zoom}${suffix}.png`, clip });
      }
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await close();
}
