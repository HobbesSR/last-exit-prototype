// Run from the repository root with `node tools/freight-capture.mjs before` or `after`.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { serveWithBrowser, collectBrowserErrors } from '../tests/helpers/browser.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';

const folder = 'test-results/issue-2259';
const phase = process.argv[2] ?? 'after';
const viewport = { width: 1440, height: 900 };
if (!['before', 'after'].includes(phase)) throw new Error('Expected before or after');

async function loadRegions() {
  await mkdir(folder, { recursive: true });
  let fixture;
  try { fixture = JSON.parse(await readFile(`${folder}/regions.json`, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const scenes = ['shipyard', 'depot'].map(type => {
      const brief = regionExample({ type, seed: 2, shape: 'rectangle', width: 48, height: 48 });
      const result = buildRegion(brief), context = createGenerationContext(2);
      for (const element of result.elements) placeElement(context, element.template, element.x, element.y, { nodeId: type, locked: false });
      const map = { ...context.map, width: 2304, height: 2304,
        playableArea: { cellSize: 48, rows: Array.from({ length: 48 }, (_, y) => ({ y, runs: [[0, 48]] })) } };
      const loads = map.roofs.filter(roof => roof.appearance?.freightPaint);
      if (!loads.length) throw new Error(`No freight in ${type}`);
      const roof = loads.find(roof => roof.thresholds?.length) ?? loads[0];
      const box = roof.bounds;
      return { map, view: { type, region: brief.id, roof: roof.id,
        camera: { x: box.x + box.w / 2, y: box.y + box.h / 2 },
        actor: roof.thresholds?.length ? { x: box.x + box.w / 2, y: box.y + box.h / 2 }
          : { x: box.x + box.w / 2, y: box.y + box.h + 48 } } };
    });
    fixture = { seed: 2, shape: 'rectangle', width: 48, height: 48, scenes };
    await writeFile(`${folder}/regions.json`, JSON.stringify(fixture));
  }
  return fixture;
}

async function settled(page) {
  await page.waitForFunction(() => {
    const scene = window.fixture.scene;
    if (!scene?.ready || scene.cameraView().zoom !== window.fixture.camera.zoom) return false;
    const cache = scene.tileCache, ready = tile => tile.empty || tile.resolution > 0;
    return cache.settled !== false && cache.tiles.size > 0 && [...cache.tiles.values()].every(ready)
      && [...cache.overheadTiles.values()].every(tile => !cache.groups.get(tile.group).visible || ready(tile));
  }, undefined, { timeout: 60_000 });
}

// Include all retained sets in the texture estimate, including the backdrop during zoom.
async function retained(page) {
  return page.evaluate(() => {
    const cache = window.fixture.scene.tileCache;
    const textures = new Set();
    for (const set of cache.sets()) {
      for (const layer of [set.tiles, set.overheadTiles]) {
        for (const tile of layer.values()) if (tile.texture) textures.add(tile.texture);
      }
    }
    const pixels = [...textures].reduce((sum, t) => sum + t.width * t.height, 0);
    return { tiles: cache.tiles.size, overhead: cache.overheadTiles.size, textures: textures.size, pixels };
  });
}

async function panAndRestyle(page, home) {
  const snapshots = {};
  for (const [stage, x, zoom, palette] of [
    ['pan', home.x + 288, 1.12],
    ['zoom', home.x + 288, 0.5],
    ['restyle', home.x + 288, 0.5, 'prototype'],
    ['return', home.x, 1.12, 'signature'],
  ]) {
    await page.evaluate(async ({ x, zoom, palette }) => {
      const { camera, scene } = window.fixture;
      Object.assign(camera, { x, zoom });
      if (palette) scene.setArtOptions({ palette });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, { x, zoom, palette });
    await settled(page);
    snapshots[stage] = await retained(page);
  }
  return snapshots;
}

async function capture({ base, browser }, fixture) {
  const evidence = [];
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 }), errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  if (phase === 'before') {
    const baseline = execFileSync('git', ['show', 'e7ea5855:public/static-drawing.js'], { encoding: 'utf8' });
    await page.route('**/static-drawing.js', route => route.fulfill({ contentType: 'text/javascript', body: baseline }));
  }
  await page.route('**/freight-witness', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;overflow:hidden"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>` }));
  for (const { map, view } of fixture.scenes) for (const zoom of [1.12, 0.5, 0.2]) for (const covered of [false, true]) {
    const start = performance.now();
    await page.goto(`${base}/freight-witness`);
    await page.evaluate(async ({ map, view, zoom, viewport }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const camera = { ...view.camera, zoom };
      const players = [{ id: 'scale', name: '', role: 'contestant', x: view.actor.x, y: view.actor.y,
        heading: 0, status: 'active', hp: 100, maxHp: 100 }];
      const state = { tick: 1, players, gates: map.gates, items: [], bodies: [], traps: [], projectiles: [], effects: [] };
      const fixture = window.fixture = { camera };
      const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state,
        self: () => null, playerId: () => 'director', palette: () => 'signature', directed: () => true,
        follow: () => null, replay: () => false,
        director: { step() {}, viewer: () => null, fog: () => false, followId: () => null, frame: () => camera },
        onFrame() {}, onReady(scene) {
          fixture.scene = scene;
        }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene });
    }, { map, view, zoom, viewport });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    if (covered) await page.evaluate(() => {
      for (const { group } of window.fixture.scene.covers) Object.defineProperty(group, 'alpha', { get: () => 1, set() {} });
    });
    await settled(page);
    const settledMs = performance.now() - start;
    await page.waitForTimeout(700);
    const file = `${phase}-${view.type}-${zoom}-${covered ? 'covered' : 'revealed'}.png`;
    await page.screenshot({ path: `${folder}/${file}` });
    if (phase === 'after' && zoom === 1.12 && !covered) {
      const cdp = await page.context().newCDPSession(page);
      for (const type of ['achromatopsia', 'deuteranopia', 'protanopia']) {
        await cdp.send('Emulation.setEmulatedVisionDeficiency', { type });
        await page.screenshot({ path: `${folder}/${view.type}-${type}.png` });
      }
      await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'none' });
      await cdp.detach();
    }
    const counts = await retained(page);
    const cycle = zoom === 1.12 && !covered ? await panAndRestyle(page, view.camera) : undefined;
    evidence.push({ file, ...view, zoom, covered, settledMs, ...counts, cycle });
    console.log(file);
  }
  if (errors.length) throw new Error(errors.join('\n'));
  await writeFile(`${folder}/${phase}.json`, JSON.stringify({ phase, seed: fixture.seed, viewport, pixelRatio: 1,
    theme: 'signature', fog: false, evidence }, null, 2));
}

const lock = await acquireMachineLock('bench', { mode: 'shared' });
try {
  const fixture = await loadRegions();
  const session = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    await capture(session, fixture);
  } finally {
    await session.close();
  }
} finally {
  lock.release();
}
