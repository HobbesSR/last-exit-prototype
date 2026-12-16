// Reproduce the #1880 loose-prop evidence through the production arena scene.
// Native crops, contiguous interpolated movement and matched WebGL submission counts.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const sweep = process.argv.includes('--zoom');
const output = process.env.PROP_CAPTURE_OUTPUT || (sweep ? 'test-results/issue-1855' : 'test-results/issue-1880');
await mkdir(output, { recursive: true });
const results = [];
const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
const errors = [];
try {
  const scenes = sweep ? [['audit', 1], ['audit', 2]] : [['audit', 1], ['motion', 1]];
  for (const [sceneKind, deviceScaleFactor] of scenes) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor });
    collectBrowserErrors(page, errors, { consoleErrors: true });
    await page.route('**/wall-fixture', route => route.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
    }));
    await page.goto(`${base}/wall-fixture`);
    await page.evaluate(async ({ sceneKind, sweep }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { createSnapshotBuffer } = await import('/snapshot-buffer.js');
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
          ...(sceneKind === 'motion' ? { surfaces: [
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
      if (sweep) {
        const door = state.gates[0];
        state.gates.push(
          { ...door, id: 'closed', x: 2410, y: 1650, open: false },
          { ...door, id: 'open', x: 2500, y: 1650 },
          { ...door, id: 'across', x: 2580, y: 1650, w: 12, h: 64, side: 'E' },
          { ...door, id: 'shut', x: 2650, y: 1650, w: 12, h: 64, side: 'E', open: false },
        );
      }
      state.bodies.push({ id: 'cask', kind: 'prop', x: 2593, y: 1514, angle: .3, generation: 1,
        shape: { kind: 'circle', radius: 16 }, owner: { kind: 'prop', profile: 'explosive-barrel' } });
      if (sceneKind === 'audit') {
        const vertices = [{ x: -25, y: -15 }, { x: 12, y: -20 }, { x: 26, y: 2 }, { x: 13, y: 18 }, { x: -19, y: 14 }];
        state.bodies.push({ id: 'convex', kind: 'prop', x: 2500, y: 1375, angle: .4, generation: 1, shape: { kind: 'convex', vertices } });
      } else {
        state.gates = [];
        state.bodies = [];
        for (let row = 0; row < 4; row++) for (let i = 0; i < 8; i++) {
          const shape = i % 3 === 0 ? { kind: 'circle', radius: 16 } :
            i % 3 === 1 ? { kind: 'box', hx: 16, hy: 12 } : { kind: 'box', hx: 52.5, hy: 8 };
          state.bodies.push({ id: `r${row}-${i}`, kind: 'prop', x: 2190 + i * 86 + (row % 2) * 30, y: 1350 + row * 43, angle: i * .21, generation: 1, shape,
            ...(i === 3 ? { owner: { kind: 'prop', profile: 'explosive-barrel' } } : {}) });
        }
      }
      const fixture = window.fixture = { state, zoom: 1.12 };
      let now = 0;
      let shown = state;
      const buffer = createSnapshotBuffer({ hz: 30, delayTicks: 0, clock: () => now });
      for (let tick = 0; tick <= 24; tick++) {
        now = tick * 1000 / 30;
        const t = tick / 24;
        buffer.push({ ...state, tick, bodies: state.bodies.map(body => ({
          ...body, x: body.x + 106 * t, y: body.y + 100 * t, angle: body.angle + Math.PI / 2 * t,
        })) });
      }
      fixture.measure = (zoom, steps, clip, empty) => new Promise(resolve => {
        fixture.zoom = zoom;
        const { game } = fixture;
        const gl = game.renderer.gl;
        const methods = ['drawArrays', 'drawElements'];
        const native = methods.map(name => gl[name]);
        let calls = 0, vertices = 0;
        methods.forEach((name, i) => {
          gl[name] = function (...args) {
            calls++;
            vertices += args[i === 0 ? 2 : 1];
            return native[i].apply(this, args);
          };
        });
        const crop = document.createElement('canvas');
        crop.width = clip.width;
        crop.height = clip.height;
        const ctx = crop.getContext('2d');
        const frames = [];
        const pre = () => {
          now = steps[frames.length].tick * 1000 / 30;
          shown = buffer.frame();
          shown = { ...shown, tick: state.tick++, bodies: empty ? [] : shown.bodies };
        };
        const resetDraws = () => { calls = vertices = 0; };
        const post = () => {
          const { tick, capture } = steps[frames.length];
          const pool = fixture.scene.propImages;
          const frame = { tick, calls, vertices, placements: pool.used + pool.bobUsed, textures: pool.keys.size,
            shadows: pool.states.filter(entry => entry.svis).length };
          if (capture) {
            ctx.drawImage(game.canvas, clip.x, clip.y, clip.width, clip.height, 0, 0, clip.width, clip.height);
            frame.png = crop.toDataURL('image/png').split(',')[1];
          }
          frames.push(frame);
          if (frames.length < steps.length) return;
          game.events.off('prestep', pre);
          game.events.off('prerender', resetDraws);
          game.events.off('postrender', post);
          methods.forEach((name, i) => { gl[name] = native[i]; });
          resolve(frames);
        };
        game.events.on('prestep', pre);
        game.events.on('prerender', resetDraws);
        game.events.on('postrender', post);
      });
      const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => shown, self: () => null,
        playerId: () => 'director', directed: () => true, palette: () => 'signature', follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ x: 2500, y: 1500, zoom: fixture.zoom }) },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => -1.57 });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1920, height: 1080, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
    }, { sceneKind, sweep });
    await page.waitForFunction(() => window.fixture.scene?.propImages?.used > 0);
    if (sweep) {
      const frames = await page.evaluate(async () => {
        const f = window.fixture;
        const samples = [];
        for (const direction of [-1, 1]) {
          for (let step = 0; step <= 113; step++) {
            const zoom = (direction < 0 ? 129 - step : 16 + step) / 100;
            const [frame] = await f.measure(zoom, [{ tick: 0 }], { x: 0, y: 0, width: 1, height: 1 }, false);
            samples.push({ zoom, ...frame });
          }
        }
        return samples;
      });
      results.push({ deviceScaleFactor, frames });
      for (const zoom of [1.288, 1.12, .51, .5, .49, .21, .2, .19, .16]) {
        await page.evaluate(async zoom => {
          const f = window.fixture;
          f.zoom = zoom;
          for (let i = 0; i < 3; i++) await new Promise(resolve => f.game.events.once('postrender', resolve));
        }, zoom);
        const width = Math.ceil(560 * zoom / 2) * 2;
        const height = Math.ceil(400 * zoom / 2) * 2;
        await page.screenshot({ path: output + '/dpr-' + deviceScaleFactor + '-' + zoom + '.png',
          clip: { x: 960 - width / 2, y: 540 - height / 2, width, height } });
      }
      await page.close();
      continue;
    }
    const clip = { x: 510, y: 315, width: 920, height: 450 };
    for (const zoom of [1.12, 0.5, 0.35, 0.2, 0.16]) {
      const steps = sceneKind === 'audit'
        ? [{ tick: 0, capture: false }, { tick: 0, capture: true }]
        : Array.from({ length: 48 }, (_, i) => ({ tick: i / 2, capture: [0, 11, 23, 35, 47].includes(i) }));
      const measure = empty => page.evaluate(({ zoom, clip, steps, empty }) => window.fixture.measure(zoom, steps, clip, empty),
        { zoom, clip, steps: empty ? steps.slice(0, 12).map(({ tick }) => ({ tick })) : steps, empty });
      const frames = await measure(false);
      const empty = sceneKind === 'motion' ? await measure(true) : [];
      const captures = frames.filter(frame => frame.png);
      for (const frame of captures) {
        const name = [sceneKind, zoom, frame.tick].join('-');
        await writeFile(output + '/' + name + '.png', Buffer.from(frame.png, 'base64'));
      }
      if (captures.length > 1) {
        const sheet = await page.evaluate(async ({ captures, clip }) => {
          const canvas = document.createElement('canvas');
          canvas.width = clip.width * 2;
          canvas.height = (clip.height + 24) * Math.ceil(captures.length / 2);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.font = '16px sans-serif';
          for (const [i, frame] of captures.entries()) {
            const image = new Image();
            image.src = 'data:image/png;base64,' + frame.png;
            await image.decode();
            const x = (i % 2) * clip.width, y = Math.floor(i / 2) * (clip.height + 24);
            ctx.fillText('Source tick ' + frame.tick, x + 8, y + 18);
            ctx.drawImage(image, x, y + 24);
          }
          return canvas.toDataURL('image/png').split(',')[1];
        }, { captures, clip });
        await writeFile(output + '/' + sceneKind + '-' + zoom + '-sheet.png', Buffer.from(sheet, 'base64'));
      }
      const summarize = samples => Object.fromEntries(['placements', 'textures', 'shadows', 'calls', 'vertices']
        .map(key => [key, [Math.min(...samples.map(frame => frame[key])), Math.max(...samples.map(frame => frame[key]))]]));
      results.push({ sceneKind, zoom, rendered: summarize(frames.slice(1)), ...(empty.length && { empty: summarize(empty.slice(1)) }) });
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  if (!sweep) console.log(JSON.stringify(results, null, 2));
  await writeFile(output + '/counts.json', JSON.stringify(results, null, 2) + '\n');
} finally {
  await close();
}
