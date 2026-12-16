// Authored snapshots through the live arena renderer, at 20 ticks per second.
import assert from 'node:assert/strict';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const markers = process.argv.includes('--markers');
const output = markers ? 'test-results/issue-1855' : 'test-results/issue-1887';
await mkdir(output, { recursive: true });
const lock = await acquireMachineLock('bench');
try {
  const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    await captureOverlap(base, browser);
  } finally {
    await close();
  }
} finally {
  await lock.release();
}

async function captureOverlap(base, browser) {
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 840, height: 420 }, deviceScaleFactor: 1 });
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/wall-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
  }));
  if (markers) {
    // Trial only. Keep the actor atlas selection, label size and rings on the normal path.
    const source = await readFile('public/arena-scene.js', 'utf8');
    const line = 'this.marker = api.directed() ? markerScale(zoom) : 1;';
    assert.ok(source.includes(line));
    await page.route('**/arena-scene.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: source.replace(line, line + '\nif (window.fixture.compact && api.directed()) this.marker = Math.max(1, 0.45 / zoom);'),
    }));
  }
  await page.goto(`${base}/wall-fixture`);
  await page.evaluate(async () => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const map = {
      seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) },
      obstacles: [{ id: 'wall', x: 2220, y: 1590, w: 540, h: 12, kind: 'building' },
        { id: 'cover', x: 2418, y: 1450, w: 12, h: 76, kind: 'building' }],
    };
    const players = [
      ['subject', -188, -12, 'hook'], ['target', 178, 6], ['second', 187, -90, 'hook'],
      ['third', -175, 58, 'hook'], ['other', 143, 57], ['a', -85, -55],
      ['b', -47, 36], ['c', 92, -40], ['d', 45, 30], ['e', 10, -88],
    ].map(([id, dx, dy, kit], seat) => ({
      id, seat, kit, role: kit ? 'gladiator' : 'contestant', name: '', status: 'active',
      x: 2500 + dx, y: 1500 + dy, heading: dx > 0 ? Math.PI : 0, hp: 74, maxHp: 100,
    }));
    const state = { players, tick: 1, gates: [], items: [{ id: 'cell', kind: 'cell', x: 2370, y: 1420, charge: 1, capacity: 3 }], projectiles: [], effects: [],
      traps: [{ id: 'crossing', kind: 'mine', x: 2410, y: 1493 },
        { id: 'field', kind: 'flame', x: 2320, y: 1540, heading: -.24, firing: true },
        { id: 'incoming', kind: 'flame', x: 2580, y: 1430, heading: 2.7 }],
      bodies: players.map(({ id, x, y }) => ({ kind: 'actor', id, actorId: id, x, y, angle: 0,
        generation: 1, shape: { kind: 'circle', radius: 16 } })),
    };
    state.bodies.push({ kind: 'prop', id: 'barrel', x: 2510, y: 1500, angle: 0, generation: 1, shape: { kind: 'circle', radius: 16 }, owner: { kind: 'prop', profile: 'explosive-barrel', fuse: 3 } });
    const fixture = window.fixture = { map, state, zoom: 1.12, players };
    const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => fixture.fog ? players[0] : null,
      playerId: () => fixture.fog ? 'subject' : null, directed: () => !fixture.fog, palette: () => 'signature', follow: () => fixture.fog ? players[0] : null, replay: () => false,
      director: { step() {}, viewer: () => fixture.fog ? players[0] : null, followId: () => fixture.fog ? players[0].id : null, fog: () => fixture.fog, frame: () => ({ x: 2500, y: 1500, zoom: fixture.zoom }) },
      onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => -1.57 });
    fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 840, height: 420, audio: { noAudio: true },
      render: { preserveDrawingBuffer: true }, scene });
  });
  await page.waitForFunction(() => window.fixture.scene?.actors?.size === 10);
  await page.evaluate(() => {
    const f = window.fixture;
    const { state, game, scene } = f;
    const barrel = state.bodies.pop();
    const actors = state.bodies.slice();
    const origins = actors.map(({ x, y }) => ({ x, y }));
    const pulse = { id: 2, kind: 'stun-pulse', x: 2300, y: 1488, radius: 30 };
    const blast = { id: 1, kind: 'explosion', x: 2510, y: 1500, radius: 160 };
    f.pose = tick => {
      state.tick = tick + 20;
      for (const [i, origin] of origins.entries()) {
        const x = f.spaced ? 2500 + (origin.x - 2500) * 5 : origin.x;
        const y = f.spaced ? 1500 + (origin.y - 1500) * 5 : origin.y - (i === 0 ? Math.max(0, tick) * 2 : 0);
        Object.assign(actors[i], { x, y });
        Object.assign(state.players[i], { x, y });
      }
      state.players[0].stun = tick > 0 ? Math.max(0, 31 - tick) : 0;
      state.traps[1].firing = tick >= 0 && tick < 10;
      state.traps[1].warning = tick < 0;
      state.traps[2].warning = tick >= 3 && tick < 10;
      barrel.owner.fuse = -tick;
      state.bodies = tick < 0 ? [...actors, barrel] : actors;
      state.effects = tick >= 0 && tick < 12 ? [
        { ...blast, life: 12 - tick }, { ...pulse, life: 12 - tick },
        { id: 3, kind: 'slash', x: 2520, y: 1490, radius: 45, life: 12 - tick },
      ] : [];
      state.projectiles = tick >= 0 && tick < 10 ? [{ id: 1, x: 2470 + tick * 14, y: 1505, dx: 14, dy: 0 }] : [];
    };
    f.frame = () => new Promise(resolve => game.events.once('postrender', resolve));
    f.play = async zoom => {
      f.zoom = zoom;
      const start = performance.now();
      const frames = [];
      while (true) {
        const tick = Math.floor((performance.now() - start) / 50) - 6;
        f.pose(tick);
        const before = performance.now();
        await f.frame();
        frames.push({ tick, commands: scene.foreground.commandBuffer.length, interval: performance.now() - before });
        if (tick >= 31) break;
      }
      return frames;
    };
  });
  if (markers) {
    const files = [];
    for (const compact of [false, true]) {
      await page.evaluate(compact => {
        const f = window.fixture;
        f.compact = compact;
        for (const [id, actor] of f.scene.actors) actor.name.setText(id);
      }, compact);
      for (const zoom of [.5, .2, .16]) {
        const name = (compact ? 'compact-' : 'current-') + zoom;
        await capture(name, zoom, 3);
        const scale = await page.evaluate(() => window.fixture.scene.marker);
        assert.equal(scale, Math.max(1, (compact ? .45 : .8) / zoom));
        files.push(name);
      }
    }
    await sheet('markers', files, 350, 216, 3);
    assert.deepEqual(errors, []);
    return;
  }
  const metrics = {};
  metrics.sweep = await page.evaluate(async () => {
    const f = window.fixture;
    f.pose(3);
    const rows = [];
    for (const direction of [-1, 1]) {
      for (let step = 0; step <= 113; step++) {
        f.zoom = (direction < 0 ? 129 - step : 16 + step) / 100;
        await f.frame();
        rows.push({ zoom: f.scene.cameras.main.zoom, marker: f.scene.marker,
          textures: f.game.textures.getTextureKeys().length, commands: f.scene.foreground.commandBuffer.length });
      }
    }
    return rows;
  });
  metrics.missingTicks = {};
  const expected = Array.from({ length: 38 }, (_, i) => i - 6);
  for (const zoom of [1.12, .5, .2]) {
    const frames = await page.evaluate(z => window.fixture.play(z), zoom);
    metrics[zoom] = frames;
    const sampled = new Set(frames.map(frame => frame.tick));
    metrics.missingTicks[zoom] = expected.filter(tick => !sampled.has(tick));
  }
  async function capture(name, zoom, tick, fog = false, lighting = true) {
    const visible = await page.evaluate(async ({ zoom, tick, fog, lighting }) => {
      const f = window.fixture;
      f.fog = fog;
      f.zoom = zoom;
      if (lighting !== f.scene.lighting) f.scene.setArtOptions({ lighting });
      f.pose(tick);
      await f.frame();
      await f.frame();
      return {
        effects: f.state.effects.filter(e => f.scene.view.lit(e.x, e.y)).map(e => e.kind),
        ring: f.scene.actors.get('subject').ring.commandBuffer.length,
        commands: f.scene.foreground.commandBuffer.length,
      };
    }, { zoom, tick, fog, lighting });
    await page.screenshot({ path: output + '/' + name + '.png' });
    return visible;
  }
  for (const tick of [-4, 0, 5, 12, 31]) await capture('tick-' + tick, 1.12, tick);
  for (const zoom of [1.288, .83, .51, .5, .49, .35, .21, .2, .19, .16]) await capture('zoom-' + zoom, zoom, 3);
  await page.evaluate(() => { window.fixture.spaced = true; });
  await capture('spaced', .2, 3);
  await page.evaluate(() => { window.fixture.spaced = false; });
  metrics.owner = [];
  for (const tick of [0, 3, 12, 30, 31]) metrics.owner.push(await capture('owner-' + tick, 1.12, tick, true));
  const [start, hit, expired, last, free] = metrics.owner;
  assert.deepEqual(hit.effects, ['stun-pulse']);
  assert.deepEqual(expired.effects, []);
  assert.ok(hit.ring > start.ring && expired.ring === last.ring && last.ring === hit.ring);
  assert.equal(free.ring, start.ring);
  await capture('unlit', 1.12, 3, false, false);
  async function sheet(name, files, width, height, columns) {
    const images = await Promise.all(files.map(async file =>
      (await readFile(output + '/' + file + '.png')).toString('base64')));
    const png = await page.evaluate(async ({ images, width, height, columns }) => {
      const canvas = document.createElement('canvas');
      canvas.width = columns * width;
      canvas.height = Math.ceil(images.length / columns) * height;
      const ctx = canvas.getContext('2d');
      for (const [i, data] of images.entries()) {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        ctx.drawImage(img, (img.width - width) / 2, (img.height - height) / 2, width, height,
          i % columns * width, Math.floor(i / columns) * height, width, height);
      }
      return canvas.toDataURL().split(',')[1];
    }, { images, width, height, columns });
    await writeFile(output + '/' + name + '.png', Buffer.from(png, 'base64'));
  }
  await sheet('overlap', ['tick--4', 'tick-0', 'tick-5', 'tick-12'], 660, 360, 2);
  await sheet('owner', ['owner-0', 'owner-3', 'owner-30', 'owner-31'], 300, 220, 2);
  await sheet('reduction', ['zoom-0.51', 'zoom-0.5', 'zoom-0.49', 'zoom-0.35', 'zoom-0.21', 'zoom-0.2',
    'zoom-0.19', 'zoom-0.16', 'spaced'], 400, 232, 3);
  await writeFile(output + '/playback.json', JSON.stringify(metrics, null, 2));
  assert.deepEqual(errors, []);
}
