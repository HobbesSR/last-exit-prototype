// Opt-in capture and timing witness. Run from the repository root.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { arena } from '../../../tests/helpers/arena.js';
import { serveWithBrowser, collectBrowserErrors } from '../../../tests/helpers/browser.js';
import { acquireMachineLock } from '../../../tests/helpers/machine-lock.js';
import { archiveText } from '../../../tests/helpers/recordings.js';
import { readRecording } from '../../../shared/recording-format.ts';

const [baseRef = '90ad07127b37d7f08b871dec1a65f1353019361f', archivePath] = process.argv.slice(2);
const out = 'test-results/pickup-witness';
await mkdir(out, { recursive: true });
const baseFiles = new Map(['arena-scene.js', 'frame-drawing.js', 'equipment-ui.js'].map(file =>
  [file, execFileSync('git', ['show', `${baseRef}:public/${file}`], { encoding: 'utf8' })]));
const lock = await acquireMachineLock('bench');
try {
  const session = await serveWithBrowser({ edge: false, profileSummary: false });
  try { await run(session); } finally { await session.close(); }
} finally { lock.release(); }

async function run({ base, browser }) {
  const { map } = arena({ cols: 8, rows: 5, obstacles: [{ id: 'wall', kind: 'wall', x: 775, y: 220, w: 26, h: 280 }] });
  const pistol = { kind: 'weapon', weaponType: 'pistol', ammo: 18 };
  const rifle = { kind: 'weapon', weaponType: 'rifle', ammo: 0 };
  const cell = { kind: 'cell', charge: 100 };
  const emptyCell = { kind: 'cell', charge: 0 };
  const items = [pistol, rifle, cell, emptyCell, rifle].map((item, i) => ({
    ...item, id: i + 1, x: [533, 596, 659, 722, 844][i], y: 340,
  }));
  const unknown = { kind: 'weapon', weaponType: 'unknown', ammo: 7 };
  items.push({ ...unknown, id: 6, x: 470, y: 340 });
  const player = { id: 'self', name: 'Viewer', role: 'contestant', x: 625, y: 470, heading: 0, status: 'active', hp: 100, maxHp: 100 };
  const state = { players: [player], items, gates: [], traps: [], projectiles: [], effects: [], tick: 1,
    bodies: [{ id: 45, kind: 'prop', owner: { kind: 'item', itemId: 2 }, x: 596, y: 340, angle: 0, shape: { kind: 'circle', radius: 10 } }] };
  const dense = Array.from({ length: 240 }, (_, i) => ({ ...items[i % 4], id: i + 100,
    x: 264 + (i % 20) * 38, y: 113 + Math.floor(i / 20) * 42 }));
  const errors = [];

  async function open(baseline) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 680 }, deviceScaleFactor: 1 });
    collectBrowserErrors(page, errors, { consoleErrors: true });
    if (baseline) await page.route(/\/(arena-scene|frame-drawing|equipment-ui)\.js$/, route =>
      route.fulfill({ contentType: 'text/javascript', body: baseFiles.get(new URL(route.request().url()).pathname.slice(1)) }));
    await page.route('**/pickup-witness', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <meta charset="utf-8"><style>body{margin:0;background:#162b33;color:#eef;font:14px system-ui} canvas{display:block}
      #equipment-slots button{color:inherit}</style><link rel="stylesheet" href="/touch.css">
      <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
      <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script><div id="equipment-slots"></div>` }));
    await page.goto(`${base}/pickup-witness`);
    await page.evaluate(async ({ map, state, inventory }) => {
      const f = window.pickups = { map, state, zoom: 1.12, x: 625, y: 390, fog: false };
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const { slotPresentation } = await import('/equipment-ui.js');
      f.profiler = await import('/shared/profiler.ts');
      f.hud = items => { document.getElementById('equipment-slots').innerHTML = items.map((item, i) => {
        const slot = slotPresentation(item, 100);
        return `<button title="${slot.name}"><span class="slot-number">${i + 1}</span>${slot.glyph}<span class="slot-count">${slot.count}</span></button>`;
      }).join(''); };
      f.hud(inventory);
      const viewer = () => f.fog ? f.state.players[0] : null;
      const api = { sight: await initCoreSight(), map: () => f.map, state: () => f.state, self: viewer,
        playerId: () => viewer()?.id, directed: () => true, follow: viewer, replay: () => !!f.legacy,
        onFrame() {}, onReady(scene) { f.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
        director: { frame: () => ({ x: f.x, y: f.y, zoom: f.zoom }), step() {}, fog: () => f.fog, viewer, followId: () => viewer()?.id } };
      f.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1000, height: 680, audio: { noAudio: true },
        scene: makeArenaScene(api), render: { preserveDrawingBuffer: true } });
      f.game.events.on('prerender', () => f.profiler.start('render.draw'));
      f.game.events.on('postrender', () => f.profiler.stop('render.draw'));
      f.afterFrame = () => new Promise(resolve => f.game.events.once('postrender', resolve));
    }, { map, state, inventory: [pistol, rifle, cell, emptyCell, unknown] });
    await page.waitForFunction(() => window.pickups.scene?.ready);
    return page;
  }

  async function capture(page, name, change) {
    await page.evaluate(async change => {
      const f = window.pickups;
      Object.assign(f, change);
      if (change.movedX) f.state.bodies[0].x = change.movedX;
      await f.afterFrame();
      await f.afterFrame();
    }, change);
    await page.screenshot({ path: `${out}/${name}.png` });
  }

  async function timing(baseline) {
    const page = await open(baseline);
    try {
      if (baseline) await capture(page, 'procedural-normal', {});
      return await page.evaluate(async items => {
        const f = window.pickups;
        f.state.items = items;
        for (let i = 0; i < 60; i++) await f.afterFrame();
        f.profiler.enable();
        for (let i = 0; i < 240; i++) await f.afterFrame();
        const renderer = f.game.renderer.gl;
        const info = renderer.getExtension('WEBGL_debug_renderer_info');
        return { renderer: info && renderer.getParameter(info.UNMASKED_RENDERER_WEBGL), frames: f.profiler.frameCount(),
          visibleImages: f.scene.pickupImages?.used ?? null,
          series: f.profiler.report().filter(row => ['render.draw', 'render.delta', 'render.frame'].includes(row.name)) };
      }, dense);
    } finally { await page.close(); }
  }

  const page = await open(false);
  const exportErrors = await page.evaluate(async () => {
    const { PICKUP_ART, pickupArt } = await import('/pickup-art.js');
    const allowed = { svg: ['xmlns', 'width', 'height', 'viewBox'],
      path: ['d', 'fill', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap'] };
    const errors = [];
    if (pickupArt(null) !== undefined || pickupArt(undefined) !== undefined) errors.push('Empty slots resolve to art');
    for (const { url } of PICKUP_ART.values()) {
      const response = await fetch(url);
      const root = new DOMParser().parseFromString(await response.text(), 'image/svg+xml').documentElement;
      if (!response.ok || root.localName !== 'svg' || root.getAttribute('viewBox') !== '0 0 64 64' ||
          root.getAttribute('width') !== '64' || root.getAttribute('height') !== '64') errors.push(`${url}: expected 64 × 64 SVG`);
      for (const element of [root, ...root.querySelectorAll('*')]) {
        if (!Object.hasOwn(allowed, element.localName)) {
          errors.push(`${url}: unsupported ${element.localName}`);
          continue;
        }
        for (const attr of element.attributes) {
          if (!allowed[element.localName].includes(attr.name) || /url\s*\(/i.test(attr.value)) {
            errors.push(`${url}: unsupported ${element.localName}.${attr.name}`);
          }
        }
      }
    }
    return errors;
  });
  assert.deepEqual(exportErrors, []);
  assert.equal(await page.locator('#equipment-slots img').count(), 4);
  assert.equal(await page.locator('#equipment-slots button:last-child svg').count(), 1);
  assert.deepEqual(await page.locator('.slot-count').allTextContents(), ['18', '0', '100%', '0%', '7']);
  await capture(page, 'svg-normal', {});
  const chargeCue = await page.evaluate(async () => {
    const f = window.pickups, { foreground, world, pickupImages } = f.scene;
    const original = foreground.fillCircle;
    const positions = [];
    foreground.fillCircle = function (x, y, radius) {
      positions.push([x, radius]);
      return original.call(this, x, y, radius);
    };
    try {
      await f.afterFrame();
      return { aboveArt: world.getIndex(foreground) > world.getIndex(pickupImages.layer), positions };
    } finally { foreground.fillCircle = original; }
  });
  assert.deepEqual(chargeCue, { aboveArt: true, positions: [[667, 2]] });
  const reuse = await page.evaluate(async () => {
    const f = window.pickups, pool = f.scene.pickupImages;
    const [pistol, moving, charged, empty, stationary] = pool.images;
    const original = moving.texture;
    let textureAdds = 0;
    const added = () => textureAdds++;
    f.scene.textures.on('addtexture', added);
    f.state.bodies[0].x += 30;
    await f.afterFrame();
    f.scene.textures.off('addtexture', added);
    return { position: moving.x, sameImage: moving === pool.images[1], sameTexture: original === moving.texture && moving.texture === stationary.texture,
      sharedCell: charged.texture === empty.texture, distinctWeapons: pistol.texture !== moving.texture, textureAdds };
  });
  assert.deepEqual(reuse, { position: 626, sameImage: true, sameTexture: true, sharedCell: true, distinctWeapons: true, textureAdds: 0 });
  await capture(page, 'svg-moving', { movedX: 626 });
  await capture(page, 'svg-distant', { zoom: 0.19 });
  assert.equal(await page.evaluate(() => window.pickups.scene.pickupImages.used), 0);
  await capture(page, 'svg-fog', { zoom: 1.12, fog: true });
  assert.equal(await page.evaluate(() => window.pickups.scene.pickupImages.used), 4);

  if (archivePath) {
    const archive = readRecording(archiveText(await readFile(archivePath)));
    const frame = archive.frames.find(({ state }) => state.items.some(item => item.kind === 'weapon' && item.weaponType === 'pistol'));
    assert.ok(frame, 'older recording contains a pistol in a retained frame');
    const pistol = frame.state.items.find(item => item.kind === 'weapon' && item.weaponType === 'pistol');
    await page.evaluate(async ({ map, state, x, y }) => {
      const f = window.pickups;
      Object.assign(f, { map, state, x, y, zoom: 1.12, fog: false, legacy: true });
      f.hud([]);
      f.scene.buildMap();
      await f.afterFrame();
      await f.afterFrame();
    }, { map: archive.map, state: frame.state, x: pistol.x, y: pistol.y });
    await page.screenshot({ path: `${out}/legacy-recording.png` });
  }
  await page.close();

  const samples = [];
  for (const baseline of [true, false, false, true]) samples.push({ baseline, ...await timing(baseline) });
  assert.deepEqual(errors, []);
  assert.ok(samples.filter(sample => !sample.baseline).every(sample => sample.visibleImages === dense.length));
  await writeFile(`${out}/timing.json`, JSON.stringify({ baseRef, pickups: dense.length, reuse, samples, contention: lock.contention() }, null, 2));
}
