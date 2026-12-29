import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const out = process.env.TRAP_CAPTURE_OUTPUT || 'test-results/issue-1875';
await mkdir(out, { recursive: true });
const lock = await acquireMachineLock('bench');
try {
  const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 680 } });
    const errors = [];
    collectBrowserErrors(page, errors, { consoleErrors: true });
    await page.route('**/trap-witness', route => route.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
    }));
    await page.goto(base + '/trap-witness');
    await page.evaluate(async () => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const map = {
        seed: 17, width: 2000, height: 1400, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [],
        playableArea: { cellSize: 40, rows: Array.from({ length: 35 }, (_, y) => ({ y, runs: [[0, 50]] })) },
        obstacles: [{ id: 'cover', kind: 'building', x: 996, y: 703, w: 20, h: 105 }],
        appearance: {
          surfaces: [
            { id: 'concrete', bounds: { x: 555, y: 400, w: 445, h: 570 }, material: 'coolConcrete' },
            { id: 'asphalt', bounds: { x: 1000, y: 400, w: 445, h: 570 }, material: 'nightAsphalt' },
          ],
          wear: [
            { id: 'drain-west', kind: 'drain-stain', bounds: { x: 660, y: 574, w: 48, h: 28 } },
            { id: 'drain-east', kind: 'drain-stain', bounds: { x: 1170, y: 574, w: 48, h: 28 } },
            { id: 'repair', kind: 'patch-repair', bounds: { x: 970, y: 535, w: 130, h: 35 } },
          ],
          lighting: { fields: [{ id: 'wash', bounds: { x: 1050, y: 400, w: 340, h: 570 }, tint: 'cobaltBlue', intensity: .35, falloff: 45 }] },
        },
      };
      const player = { id: 'self', name: 'Runner', role: 'contestant', x: 920, y: 650, heading: 0, status: 'active', hp: 100, maxHp: 100 };
      const first = { id: 'flame-west', kind: 'flame', x: 795, y: 748, heading: -.15 };
      const second = { id: 'flame-east', kind: 'flame', x: 1160, y: 752, heading: 3.33 };
      const hardware = [
        { id: 'mine-west', kind: 'mine', x: 750, y: 570 },
        { id: 'mine-east', kind: 'mine', x: 1095, y: 590 },
        { id: 'spider', kind: 'spider', x: 1240, y: 800, homeX: 1240, homeY: 800, heading: 2.7 },
        { id: 'turret', kind: 'turret', x: 1270, y: 560, heading: 2.8 },
      ];
      const state = {
        tick: 1, players: [player], items: [{ id: 'pickup', kind: 'med', x: 825, y: 592 }],
        traps: [...hardware, first, second], gates: [], effects: [], projectiles: [], bodies: [],
      };
      const fixture = window.trapWitness = { zoom: 1.12 };
      const scene = makeArenaScene({
        sight: await initCoreSight(), map: () => map, state: () => state, self: () => null,
        playerId: () => 'director', directed: () => true, palette: () => 'signature',
        follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ x: 1000, y: 680, zoom: fixture.zoom }) },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
      });
      const game = new Phaser.Game({ type: Phaser.WEBGL, width: 1000, height: 680, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
      fixture.sample = async ({ phase, zoom, gray, reverse }) => {
        fixture.zoom = zoom;
        first.warning = phase === 'warning';
        first.firing = phase === 'active';
        second.warning = phase === 'active';
        state.traps = reverse ? [second, first, ...hardware] : [...hardware, first, second];
        state.tick += 30;
        game.canvas.style.filter = gray ? 'grayscale(1)' : '';
        await new Promise(resolve => game.events.once('postrender', resolve));
        return { hardwareImages: fixture.scene.trapImages.used, atlasEntries: fixture.scene.trapImages.bobUsed };
      };
    });
    await page.waitForFunction(() => window.trapWitness.scene?.trapImages?.used > 0);
    const evidence = {};
    async function capture(name, options) {
      evidence[name] = await page.evaluate(options => window.trapWitness.sample(options), options);
      await page.waitForFunction(() => window.trapWitness.scene.tileCache.settled);
      return page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' });
    }
    const idle = await capture('idle', { phase: 'idle', zoom: 1.12 });
    await capture('idle-gray', { phase: 'idle', zoom: 1.12, gray: true });
    await capture('idle-medium', { phase: 'idle', zoom: 0.5 });
    await capture('idle-compact', { phase: 'idle', zoom: 0.2 });
    await capture('idle-marker', { phase: 'idle', zoom: 0.16 });
    await capture('warning', { phase: 'warning', zoom: 1.12 });
    const active = await capture('active', { phase: 'active', zoom: 1.12 });
    const reversed = await capture('active-reversed', { phase: 'active', zoom: 1.12, reverse: true });
    await capture('active-gray', { phase: 'active', zoom: 1.12, gray: true });
    await capture('active-medium', { phase: 'active', zoom: 0.5 });
    await capture('active-compact', { phase: 'active', zoom: 0.2 });
    const returned = await capture('returned', { phase: 'idle', zoom: 1.12 });
    evidence.activeOrderChangedPixels = await page.evaluate(async ([first, second]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1000;
      canvas.height = 680;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      async function pixels(data) {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      }
      const [a, b] = [await pixels(first), await pixels(second)];
      let changed = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed++;
      }
      return changed;
    }, [active.toString('base64'), reversed.toString('base64')]);
    evidence.idleReturnMatches = idle.equals(returned);
    await writeFile(out + '/counts.json', JSON.stringify(evidence, null, 2) + '\n');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
} finally {
  await lock.release();
}
