import { profileStreet, trackStreetTextures } from './street-profile.mjs';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { integratedGeometry } from './region-geometry-integrated.mjs';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

let map;
const profile = process.argv.includes('--profile-street');
const integrated = profile || process.argv.includes('--street');
const contestants = process.argv.includes('--contestants');
const output = contestants ? 'test-results/issue-2016' : integrated ? 'test-results/issue-1889' : 'test-results/issue-1882';
await mkdir(output, { recursive: true });
const palettes = ['signature', 'neonAftermath', 'sodiumGraveyard', 'deadMall', 'broadcastLockdown'];
const themes = [...palettes, 'signature-control', 'signature-wash', 'signature-pavement'];
const zooms = [1.12, 0.5, 0.2];
const positions = { quiet: [8500, 2800, 0] };
const rigs = [];

function locateRigs() {
  for (const field of map.appearance.lighting.fields) {
    if (!field.id.endsWith(':charging-rig-wash')) continue;
    const { x, y, w, h } = field.bounds;
    const charger = map.chargers.find(c => c.x === x + w / 2 && c.y === y + h / 2);
    assert.ok(charger, `Missing charger at ${field.id}`);
    const place = rigs.length ? 'rig-' + (rigs.length + 1) : 'bright';
    positions[place] = [charger.x, charger.y, -48];
    rigs.push({ place, id: charger.id, prefix: field.id.slice(0, -'wash'.length) });
  }
  assert.ok(rigs.length, 'Expected a charging pad in the integrated map');
}

// Remove one layer at a time at the same camera. The district field stays active.
function controlMap(theme) {
  const result = structuredClone(map);
  result.chargers = result.chargers.filter(charger => !rigs.some(rig => rig.id === charger.id));
  if (theme === 'signature-control') return result;
  const { appearance } = result;
  for (const { prefix } of rigs) {
    appearance.commercial = appearance.commercial.filter(mark => mark.id !== prefix + 'stripes');
    appearance.scars = appearance.scars.filter(mark => mark.id !== prefix + 'scorch');
    const pad = appearance.surfaces.find(surface => surface.id === prefix + 'pad');
    assert.ok(pad, `Missing ${prefix}pad`);
    pad.weathered = false;
  }
  if (theme === 'signature-pavement') {
    appearance.lighting.fields = appearance.lighting.fields.filter(field => !rigs.some(rig => field.id === rig.prefix + 'wash'));
  }
  return result;
}

async function waitForTiles(page) {
  await page.waitForFunction(() => {
    const { scene, camera } = window.fixture;
    const v = scene.cameraView();
    const { tiles, overheadTiles, groups } = scene.tileCache;
    const ready = t => t.empty || t.resolution > 0;
    return v.x === camera.x && v.y === camera.y && v.zoom === camera.zoom && scene.tileCache.settled !== false && tiles.size > 0 && [...tiles.values()].every(ready) && [...overheadTiles.values()].every(t => !groups.get(t.group).visible || ready(t));
  }, null, { timeout: 60000 });
}

// Keep the existing district controls intact. Add a second, populated pass
// on the same generated street, then restore the single-actor fixture.
async function street(page) {
  await page.evaluate(() => {
    const f = window.fixture;
    f.original = f.state;
    const x = 8500, y = 2800;
    const players = [[0, 0], [-180, 24, 'hook'], [-48, -96], [110, -134, 'hook'],
      [-214, -130], [-18, -170], [128, 32], [44, -66]].map(([dx, dy, kit], seat) => ({
      ...f.player, x: x + dx, y: y + dy, seat, id: 'street-' + seat, kit,
      role: kit ? 'gladiator' : 'contestant', heading: dx > 0 ? Math.PI : 0, hp: 76,
    }));
    f.state = {
      ...f.original, players, tick: 20,
      bodies: [{ ...f.body, x: x + 65, y }, ...players.map(({ id, x, y }) => ({
        id, actorId: id, kind: 'actor', x, y, angle: 0, generation: 1, shape: { kind: 'circle', radius: 16 },
      }))],
      traps: [{ id: 'fire', kind: 'flame', x: x - 230, y: y - 50, heading: -0.12, firing: true },
        { id: 'mine', kind: 'mine', x: x - 82, y: y + 24 }],
      items: [{ id: 'cell', kind: 'cell', x: x + 105, y: y - 64, charge: 1, capacity: 3 }],
    };
    f.camera = { x, y, zoom: 1.12 };
    f.next = () => new Promise(resolve => f.game.events.once('postrender', resolve));
  });
  for (const zoom of zooms) {
    await page.evaluate(async zoom => {
      const f = window.fixture;
      f.camera.zoom = zoom;
      await f.next();
      await f.next();
    }, zoom);
    await waitForTiles(page);
    await page.screenshot({ path: output + '/street-' + zoom + '.png', clip: { x: 510, y: 290, width: 900, height: 500 } });
  }
  if (profile) {
    const result = await page.evaluate(profileStreet);
    result.chrome = page.context().browser().version();
    result.contention = lock.contention();
    await writeFile(output + '/gpu.json', JSON.stringify(result, null, 2));
    await page.evaluate(() => {
      const f = window.fixture;
      f.camera.zoom = 1.12;
      f.state.traps[0].firing = false;
    });
    await waitForTiles(page);
    const clip = { x: 510, y: 290, width: 900, height: 500 };
    await page.screenshot({ path: output + '/street-idle.png', clip });
    await page.addStyleTag({ url: '/touch.css' });
    await page.evaluate(async () => {
      const { HUD_FRAME } = await import('/art-catalog.js');
      const { applyHudPalette } = await import('/hud-palette.js');
      applyHudPalette('signature');
      const { slotPresentation } = await import('/equipment-ui.js');
      const f = window.fixture;
      const slots = document.createElement('div');
      slots.id = 'equipment-slots';
      slots.style.cssText = 'top:716px;bottom:auto;color:white;font-family:Arial';
      document.body.append(slots);
      for (const [i, weaponType] of ['pistol', 'smg', 'shotgun', 'rifle'].entries()) {
        const item = { id: 'trial-' + i, kind: 'weapon', weaponType, quality: i + 1, ammo: 5,
          x: 8395 + 58 * i, y: 2855 };
        f.state.items.push(item);
        const slot = slotPresentation(item);
        const button = document.createElement('button');
        button.style.color = 'inherit';
        if (slot.tier) button.style.setProperty('--weapon-tier-colour', slot.tier.colour);
        button.innerHTML = HUD_FRAME + slot.glyph + '<span class="slot-count">' + slot.count + '</span>';
        slots.append(button);
      }
      await Promise.all([...slots.querySelectorAll('img')].map(image => image.decode()));
      await f.next();
      await f.next();
    });
    await page.screenshot({ path: output + '/street-slots.png', clip });
    return;
  }
  const samples = [];
  for (const zoom of [0.5, 0.2]) {
    await page.evaluate(zoom => { window.fixture.camera.zoom = zoom; }, zoom);
    await waitForTiles(page);
    const pan = await page.evaluate(async () => {
      const f = window.fixture;
      const rows = [];
      for (let i = 0; i <= 100; i++) {
        f.camera.x = 8500 + 8 * (i <= 50 ? i : 100 - i);
        await f.next();
        const cache = f.scene.tileCache;
        rows.push({ zoom: f.camera.zoom, x: f.camera.x, tiles: cache.tiles.size, overhead: cache.overheadTiles.size,
          textures: f.game.textures.getTextureKeys().length });
      }
      return rows;
    });
    samples.push(...pan);
  }
  await page.evaluate(() => { window.fixture.state = window.fixture.original; });
  await writeFile(output + '/street-pan.json', JSON.stringify(samples, null, 2));
}

// Keep the district light on throughout. A projected explosion adds its own
// short-lived glow, independently of the baked scorch and painted stripes.
async function crossing(page, name) {
  const [x, y] = positions.bright;
  const rows = [];
  for (const wear of [true, false]) {
    await page.evaluate(({ x, y, wear }) => {
      const f = window.fixture;
      Object.assign(f.camera, { x, y, zoom: 1.12 });
      Object.assign(f.player, { x: x - 156, y: y - 48 });
      Object.assign(f.body, { x: f.player.x + 65, y: f.player.y });
      f.state.effects = [];
      f.scene.setArtOptions({ wear });
    }, { x, y, wear });
    await waitForTiles(page);
    for (const [label, offset, life] of [['approach', -156, 0], ['crossing', -96, 0],
      ['pad', -48, 0], ['impact', -48, 10], ['fade', -48, 3], ['exit', 100, 0]]) {
      const lit = await page.evaluate(async ({ x, y, offset, life }) => {
        const f = window.fixture;
        const next = () => new Promise(resolve => f.game.events.once('postrender', resolve));
        const start = f.player.x;
        const steps = Math.max(1, Math.ceil(Math.abs(x + offset - start) / 4));
        for (let i = 1; i <= steps; i++) {
          Object.assign(f.player, { x: start + (x + offset - start) * i / steps, y: y - 48 });
          Object.assign(f.body, { x: f.player.x + 65, y: f.player.y });
          f.state.effects = life ? [{ id: 677, kind: 'explosion', x, y, life, radius: 48 }] : [];
          f.state.tick++;
          await next();
        }
        await next();
        return f.scene.eventLight.visible;
      }, { x, y, offset, life });
      assert.equal(lit, life > 0, label + ' event light');
      const file = `${name}-${wear ? 'worn' : 'clean'}-${label}`;
      await page.screenshot({ path: `${output}/${file}.png`, clip: { x: 510, y: 290, width: 900, height: 500 } });
      rows.push({ label: file, file });
    }
  }
  await writeSheet(page, name, rows);
}

async function writeSheet(page, name, rows, paired = false) {
  const images = await Promise.all(rows.map(async ({ label, file }) => {
    const png = await readFile(`${output}/${file}.png`);
    return { label, url: `data:image/png;base64,${png.toString('base64')}` };
  }));
  const data = await page.evaluate(async ({ images, paired }) => {
    const canvas = document.createElement('canvas');
    canvas.width = paired ? 1800 : 900;
    canvas.height = paired ? 500 : images.length * 270;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    ctx.font = '14px sans-serif';
    ctx.imageSmoothingQuality = 'high';
    for (const [index, { label, url }] of images.entries()) {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (paired) {
        ctx.drawImage(image, index * 900, 0);
        continue;
      }
      const top = index * 270;
      ctx.fillText(label, 5, top + 15);
      ctx.drawImage(image, 0, top + 20, 450, 250);
      ctx.filter = 'grayscale(1)';
      ctx.drawImage(image, 450, top + 20, 450, 250);
      ctx.filter = 'none';
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }, { images, paired });
  await writeFile(`${output}/${name}.png`, Buffer.from(data, 'base64'));
}

const lock = profile && await acquireMachineLock('bench');
try {
  map = integratedGeometry().map;
  if (!profile) locateRigs();
  const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    await capture(base, browser);
  } finally {
    await close();
  }
} finally {
  if (lock) await lock.release();
}

// Hold the baked street fixed to isolate the light falling on the costumes.
async function captureContestants(page) {
  await page.evaluate(() => {
    const f = window.fixture;
    f.camera = { x: 8500, y: 2800, zoom: 1.12 };
    f.state.bodies = [];
    f.state.players = ['self', 'peer', ...Array.from({ length: 8 }, (_, i) => 'c' + i)].map((id, i) => ({
      ...f.player, id, seat: i < 2 ? i : i - 2, x: 8500 + (i - 4.5) * 60, y: 2800,
      heading: i < 2 ? 0 : (i - 2) * Math.PI / 4,
    }));
    f.next = () => new Promise(resolve => f.game.events.once('postrender', resolve));
    return f.next();
  });
  const samples = {};
  for (const [name, zoom] of [['base', 1.12], ['district', 1.12], ['burst', 1.12], ['mid', 0.5], ['wide', 0.2]]) {
    samples[name] = await page.evaluate(async ({ name, zoom }) => {
      const f = window.fixture;
      f.scene.lighting = name !== 'base';
      f.camera.zoom = zoom;
      f.state.effects = name === 'burst'
        ? [{ id: 'light', kind: 'explosion', x: 8260, y: 2840, radius: 130, life: 10 }] : [];
      f.state.tick++;
      await f.next();
      await f.next();
      const { sprite, back, identity } = f.scene.actors.get('peer');
      return [sprite, back, identity].map(image => image.tintTopLeft.toString(16));
    }, { name, zoom });
    await waitForTiles(page);
    await page.screenshot({ path: `${output}/${name}.png`, clip: { x: 600, y: 465, width: 720, height: 150 } });
  }
  await page.evaluate(async ([x, y]) => {
    const f = window.fixture;
    f.camera = { x, y, zoom: 1.12 };
    f.state.players = f.state.players.slice(0, 8).map((player, i) => ({
      ...player, x: x + (i % 4 - 1.5) * 78, y: y + (i < 4 ? -48 : 48),
    }));
    f.state.players.push({ ...f.player, id: 'hunter', role: 'gladiator', kit: 'warden', x: x + 224, y });
    await f.next();
    await f.next();
  }, positions.bright);
  await waitForTiles(page);
  await page.screenshot({ path: output + '/pad.png', clip: { x: 600, y: 385, width: 720, height: 310 } });
  console.log(samples);
  for (const i of [0, 1, 2]) {
    assert.notEqual(samples.base[i], samples.district[i]);
    assert.notEqual(samples.district[i], samples.burst[i]);
  }
}

async function capture(base, browser) {
  const errors = [];
  const counts = [];
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  if (profile) await page.addInitScript(trackStreetTextures);
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/district-fixture', route => route.fulfill({ contentType: 'text/html', body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>' }));
  for (const theme of themes) {
    const control = theme.startsWith('signature-');
    const sceneMap = control ? controlMap(theme) : map;
    await page.goto(`${base}/district-fixture`);
    await page.evaluate(async ({ map, theme, viewer }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const player = { id: 'self', name: '', role: 'contestant', x: 0, y: 0, heading: 0, status: 'active', hp: 100, maxHp: 100 };
      const body = { id: 'prop', kind: 'prop', x: 0, y: 0, angle: .25, generation: 1, shape: { kind: 'box', hx: 16, hy: 12 } };
      const state = { tick: 1, players: [player], bodies: [body], gates: map.gates, items: [], traps: [], projectiles: [], effects: [] };
      const fixture = window.fixture = { camera: { x: 0, y: 0, zoom: 1.12 }, player, body, state };
      const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => fixture.state, self: () => null,
        playerId: () => viewer, directed: () => true, palette: () => theme, follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1920, height: 1080, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene });
    }, { map: sceneMap, viewer: contestants ? 'self' : 'director', theme: control ? 'signature' : theme });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    if (contestants) {
      await captureContestants(page);
      assert.deepEqual(errors, []);
      return;
    }
    if (integrated && theme === 'signature') await street(page);
    if (profile) {
      assert.deepEqual(errors, []);
      return;
    }
    for (const [place, [x, y, shift]] of Object.entries(positions)) for (const zoom of zooms) {
      if (control && place === 'quiet') continue;
      if (place.startsWith('rig-') && zoom !== 1.12) continue;
      if (control && theme !== 'signature-control' && zoom !== 1.12) continue;
      await page.evaluate(({ x, y, zoom, shift }) => {
        const f = window.fixture;
        Object.assign(f.camera, { x, y, zoom });
        Object.assign(f.player, { x: x + shift, y: y + shift });
        Object.assign(f.body, { x: x + shift + 65, y: y + shift });
        f.state.tick++;
      }, { x, y, zoom, shift });
      await waitForTiles(page);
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
    if (theme === 'signature') await crossing(page, 'station');
    if (theme === 'signature-control') await crossing(page, 'crossing');
  }
  const sheet = await browser.newPage();
  if (integrated) await writeSheet(sheet, 'street', zooms.map(zoom => ({ label: String(zoom), file: 'street-' + zoom })));
  for (const zoom of zooms) {
    for (const place of Object.keys(positions)) {
      if (place.startsWith('rig-') && zoom !== 1.12) continue;
      const rows = palettes.map(label => ({ label, file: `${label}-${place}-${zoom}` }));
      await writeSheet(sheet, `sheet-${place}-${zoom}`, rows);
    }
    await writeSheet(sheet, `charger-comparison-${zoom}`, [
      { file: `signature-bright-${zoom}` },
      { file: `signature-control-bright-${zoom}` },
    ], true);
  }
  await writeFile(`${output}/counts.json`, JSON.stringify({ chrome: browser.version(), positions, rigs, counts }, null, 2) + '\n');
  assert.deepEqual(errors, []);
}
