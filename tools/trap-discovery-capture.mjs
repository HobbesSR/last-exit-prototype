import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createGame, disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { arena } from '../tests/helpers/arena.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { generatedMap } from '../tests/helpers/room-harness.js';
import { stagePhysics } from '../tests/helpers/scenario.js';

const out = process.env.TRAP_CAPTURE_OUTPUT || 'test-results/issue-2248/traps';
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
    const lane = await page.evaluate(async () => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const { defaultContent } = await import('/shared/simulation/content.ts');
      const cooldown = defaultContent().traps.turret.cooldown;
      const map = {
        seed: 17, width: 2000, height: 1400, hazards: [], gaps: [], stations: [],
        sensors: [{ id: 'camera', x: 700, y: 472 }], gates: [], buildings: [],
        playableArea: { cellSize: 40, rows: Array.from({ length: 35 }, (_, y) => ({ y, runs: [[0, 50]] })) },
        obstacles: [{ id: 'cover', kind: 'building', x: 938, y: 682, w: 20, h: 105 }],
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
      const fixture = window.trapWitness = { map, state, camera: { x: 1000, y: 680, zoom: 1.12 } };
      const scene = makeArenaScene({
        sight: await initCoreSight(), map: () => fixture.map, state: () => fixture.state, self: () => null,
        playerId: () => 'director', directed: () => true, palette: () => 'signature',
        follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
      });
      const game = new Phaser.Game({ type: Phaser.WEBGL, width: 1000, height: 680, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
      fixture.sample = async ({ phase, zoom, gray, reverse, tick = 31 }) => {
        fixture.camera.zoom = zoom;
        first.warning = phase === 'warning';
        first.firing = phase === 'active' || phase === 'jet';
        second.warning = phase === 'active';
        hardware[3].aiming = first.firing;
        hardware[3].cooldown = phase === 'jet' ? cooldown - (tick - 31) : 0;
        player.y = phase === 'spotted' ? 510 : 650;
        state.effects = phase === 'spotted'
          ? [{ ...map.sensors[0], kind: 'camera-flash', radius: 25, life: 12 }] : [];
        state.traps = reverse ? [second, first, ...hardware] : [...hardware, first, second];
        state.tick = tick;
        game.canvas.style.filter = gray ? 'grayscale(1)' : '';
        await new Promise(resolve => game.events.once('postrender', resolve));
        return { hardwareImages: fixture.scene.trapImages.used, atlasEntries: fixture.scene.trapImages.bobUsed };
      };
      return { obstacles: map.obstacles, sensors: map.sensors, traps: [first, hardware[3]] };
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
    await capture('spotted', { phase: 'spotted', zoom: 1.12 });
    await capture('jet', { phase: 'jet', zoom: 1.12 });
    await capture('jet-later', { phase: 'jet', zoom: 1.12, tick: 35 });
    const active = await capture('active', { phase: 'active', zoom: 1.12 });
    await capture('active-later', { phase: 'active', zoom: 1.12, tick: 35 });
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
    if (process.argv.includes('--motion')) await captureRun(page, lane);
    // Also inspect the fittings among actual roofs, wear, props and lighting.
    // Find the closest pair each time so a stored arena refresh can move them.
    const game = await createGame(9, generatedMap(9));
    try {
      await page.evaluate(({ map, state }) => {
        const fixture = window.trapWitness;
        Object.assign(fixture, { map, state });
        fixture.scene.buildMap();
      }, { map: game.map, state: snapshot(game) });
      for (const kind of ['turret', 'flame', 'mine']) {
        evidence[kind] = await page.evaluate(async kind => {
          const { map, state, camera } = window.trapWitness;
          const pairs = state.traps.filter(t => t.kind === kind).flatMap(trap => map.sensors.map(sensor =>
            ({ trap, sensor, distance: Math.hypot(trap.x - sensor.x, trap.y - sensor.y) })));
          const { trap, sensor } = pairs.sort((a, b) => a.distance - b.distance)[0];
          camera.x = (trap.x + sensor.x) / 2;
          camera.y = (trap.y + sensor.y) / 2;
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          return { sensor: sensor.id, trap: trap.id, camera };
        }, kind);
        await page.waitForFunction(() => window.trapWitness.scene.tileCache.settled);
        await page.screenshot({ path: out + '/street-' + kind + '.png' });
      }
    } finally { disposePhysics(game); }
    await writeFile(out + '/counts.json', JSON.stringify(evidence, null, 2) + '\n');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
} finally {
  await lock.release();
}

// Cross a camera's beam, turn down the choke and break the turret's sight.
// Play back committed frames one at a time to keep slow screenshot reads off the clock.
async function captureRun(page, lane) {
  const traps = lane.traps.map(t => ({ ...t, homeX: t.x, homeY: t.y, offset: 0, cooldown: 0, spent: false }));
  const { map } = arena({ cols: 50, rows: 35, cellSize: 40, seed: 17, ...lane, traps });
  const { s, players: [runner] } = await stagePhysics(map, {
    seed: 17, actors: [{ role: 'contestant', bot: false, x: 590, y: 485 }],
  });
  try {
    for (let tick = 1; tick <= 124; tick++) {
      const x = tick > 9 && tick <= 44 ? 1 : 0, y = tick > 44 && tick <= 88 ? 1 : 0;
      setInput(s, runner.id, { seq: tick, x, y, aim: tick > 44 ? Math.PI / 2 : 0 });
      step(s);
      await page.evaluate(async frame => {
        frame.players[0].name = 'Runner';
        const f = window.trapWitness;
        f.state = frame;
        await new Promise(resolve => f.scene.game.events.once('postrender', resolve));
      }, snapshot(s));
      await page.screenshot({ path: `${out}/motion/${tick}.png` });
    }
  } finally { disposePhysics(s); }
}
