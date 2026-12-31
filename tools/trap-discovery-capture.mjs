import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createGame, disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { cameraHeadings } from '../shared/simulation/security-cameras.ts';
import { arena } from '../tests/helpers/arena.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { renderedPlayerView } from '../tests/helpers/relational.js';
import { generatedMap } from '../tests/helpers/room-harness.js';
import { stagePhysics } from '../tests/helpers/scenario.js';

const out = process.env.TRAP_CAPTURE_OUTPUT || 'test-results/issue-2248/traps';
const motion = process.argv.includes('--motion');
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
      const self = () => fixture.state.players.find(p => p.id === fixture.owner);
      const scene = makeArenaScene({
        sight: await initCoreSight(), map: () => fixture.map, state: () => fixture.state, self,
        playerId: () => fixture.owner, directed: () => !fixture.owner, palette: () => 'signature',
        follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => self()?.heading ?? 0,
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
    if (motion) await captureRun(page, lane);
    // Also inspect the fittings among actual roofs, wear, props and lighting.
    // Find the closest pair each time so a stored arena refresh can move them.
    const game = await createGame(9, generatedMap(9));
    try {
      await page.evaluate(({ map, state }) => {
        const fixture = window.trapWitness;
        Object.assign(fixture, { map, state, owner: null });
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
      // Follow a runner past a camera at an actual building corner.
      const corner = game.map.sensors.findIndex(sensor => game.map.buildings.some(b =>
        Math.abs(sensor.x - b.x - b.w) <= 20 && Math.abs(sensor.y - b.y - b.h) <= 20));
      if (corner >= 0) evidence.building = await captureCamera(page, generatedMap(9), corner);
      if (process.argv.includes('--silk')) evidence.silk = await captureSilk(page);
    } finally { disposePhysics(game); }
    await writeFile(out + '/counts.json', JSON.stringify(evidence, null, 2) + '\n');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
} finally {
  await lock.release();
}

// Play back committed frames one at a time to keep slow screenshot reads off the clock.
async function showFrame(page, frame, owner) {
  const changed = await page.evaluate(async ({ frame, owner }) => {
    const f = window.trapWitness;
    const changed = f.owner !== owner;
    Object.assign(f, { state: frame, owner });
    if (changed) f.scene.buildMap();
    f.scene.eye = null;
    await new Promise(resolve => f.scene.game.events.once('postrender', resolve));
    return changed;
  }, { frame, owner });
  if (changed) await page.waitForFunction(() => window.trapWitness.scene.tileCache.settled);
}

async function captureCamera(page, map, index) {
  const sensor = map.sensors[index], { range, cone } = defaultContent().traps.camera;
  const heading = cameraHeadings(map, range)[index];
  const start = heading - Math.acos(cone) - .16;
  const at = (distance, angle) => ({
    role: 'contestant', bot: false, x: sensor.x + distance * Math.cos(angle), y: sensor.y + distance * Math.sin(angle),
  });
  const { s, players: [runner, observer] } = await stagePhysics(map, {
    seed: 9, actors: [at(240, start), at(180, start - .22)],
  });
  try {
    const stills = new Map([[1, 'building'], [48, 'building-tracking']]);
    let acquired, nearby;
    for (let tick = 1; tick <= 48; tick++) {
      const moving = tick > 8 && tick <= 23;
      setInput(s, runner.id, { seq: tick, x: moving ? -Math.sin(heading) : 0, y: moving ? Math.cos(heading) : 0, aim: heading + Math.PI / 2 });
      step(s);
      const frame = renderedPlayerView(s, runner.id);
      const flash = frame.effects.find(e => e.kind === 'camera-flash' && e.x === sensor.x && e.y === sensor.y);
      if (!acquired && flash) {
        acquired = tick;
        nearby = renderedPlayerView(s, observer.id);
        assert.ok(!nearby.effects.some(e => e.kind === 'camera-flash'), 'the bystander sees no flash');
        stills.set(tick, 'building-spotted');
      }
      if (tick === 48) assert.ok(frame.players[0].revealed && !flash, 'the mark outlasts the beam');
      if (!stills.has(tick) && !motion) continue;
      await showFrame(page, frame, runner.id);
      const image = await page.screenshot(motion ? { path: `${out}/camera/${tick}.png` } : {});
      if (stills.has(tick)) await writeFile(`${out}/street-${stills.get(tick)}.png`, image);
    }
    assert.ok(acquired, 'the runner crossed the mounted camera field');
    await showFrame(page, nearby, observer.id);
    await page.screenshot({ path: out + '/street-building-bystander.png' });
    return { sensor: sensor.id, runner: runner.id, observer: observer.id, acquired };
  } finally { disposePhysics(s); }
}

// A generated rubble seam. Pass the trip pin outside the mesh and stop on
// the far side. Preserve the actual runner view for the warning and pursuit.
async function captureSilk(page) {
  const trapId = 'trap-6685';
  const { s, players: [runner] } = await stagePhysics(generatedMap(9), { seed: 9, actors: [
    { role: 'contestant', bot: false, x: 4630, y: 5794 },
    { role: 'contestant', bot: false, x: 4560, y: 5940 },
  ] });
  try {
    const stills = new Map([[1, 'rest'], [15, 'contact'], [20, 'crawl'], [29, 'chase'], [36, 'grapple']]);
    for (let tick = 1; tick <= 36; tick++) {
      setInput(s, runner.id, { seq: tick, x: 0, y: tick > 2 && tick < 18 ? -1 : 0, aim: -Math.PI / 2 });
      step(s);
      if (!stills.has(tick)) continue;
      const frame = renderedPlayerView(s, runner.id);
      const trap = frame.traps.find(t => t.id === trapId);
      assert.ok(trap.web && trap.awake === (tick >= 15));
      if (tick === 1) {
        await showFrame(page, snapshot(s), null);
        for (const zoom of [1.12, .5, .2]) {
          await page.evaluate(async camera => {
            const f = window.trapWitness;
            Object.assign(f.camera, camera);
            await new Promise(resolve => f.scene.game.events.once('postrender', resolve));
          }, { x: trap.homeX, y: trap.homeY, zoom });
          await page.waitForFunction(() => window.trapWitness.scene.tileCache.settled);
          await page.screenshot({ path: `${out}/silk-street-${zoom}.png` });
        }
      }
      await showFrame(page, frame, runner.id);
      await page.screenshot({ path: `${out}/silk-${stills.get(tick)}.png` });
    }
    return { trapId, runner: runner.id, stills: Object.fromEntries(stills) };
  } finally { disposePhysics(s); }
}

// Cross a camera's beam, turn down the choke and break the turret's sight.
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
      await showFrame(page, renderedPlayerView(s, runner.id), runner.id);
      await page.screenshot({ path: `${out}/motion/${tick}.png` });
    }
  } finally { disposePhysics(s); }
}
