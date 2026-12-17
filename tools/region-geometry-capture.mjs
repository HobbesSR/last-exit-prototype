// Render the adopted geometry (42.98) through the production scene.
import assert from 'node:assert/strict';
import { containerBody } from '../shared/simulation/containers.ts';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const zoomArg = process.argv.indexOf('--zoom');
const zoom = zoomArg < 0 ? 1.12 : Number(process.argv[zoomArg + 1]);
if (!Number.isFinite(zoom) || zoom <= 0) throw new Error('--zoom must be a positive number');
const freight = process.argv.includes('--freight');
const salvage = process.argv.includes('--salvage');
const yards = process.argv.includes('--yards');
const huts = yards || process.argv.includes('--huts');
const pilots = salvage || huts || freight || process.argv.includes('--pilots');
const folder = salvage ? 'test-results/issue-1974' : yards ? 'test-results/issue-1970' : pilots ? 'test-results/issue-1837' : 'test-results/issue-1895';
await mkdir(folder, { recursive: true });
const viewport = { width: 1920, height: 1080 };
const clip = freight ? { x: 480, y: 300, width: 960, height: 480 } : { x: 320, y: 144, width: 1280, height: 792 };
const joins = [['yard', 12240, 4896], ['houses', 5760, 5616], ['block', 10656, 2736], ['breach', 6450, 5650], ['field', 8568, 1056]];
const pilotViews = [['yard', 6510, 2620], ['cover', 12720, 2328]];
// Follow the approach to the east end of seed 1's long through load.
const approach = [['outside', 6770, 2736], ['threshold', 6696, 2736], ['inside', 6450, 2736]];
const salvageViews = [['office', 8580, 2180], ['crane', 7850, 2350],
  ['under', 7632, 2376], ['cars', 8440, 2800], ['fence', 7310, 810], ['step', 8064, 2304]];
const views = salvage ? { 'park-1': salvageViews, 'pilot-1': salvageViews } : yards ? {
  'hut-after': [['field', 2648, 2576]],
  'hut-elbow': [['field', 2192, 2312]],
  'hut-ring': [['field', 2120, 2240]],
} : huts ? {
  'hut-before': [['field', 2648, 2576]],
  'hut-after': [['field', 2648, 2576]],
  'pilot-3': [['shop', 3600, 1824]],
  'pilot-5': [['bare', 10968, 6720], ['approach', 10968, 6440], ['landing', 10968, 6600]],
} : freight ? { 'pilot-1': approach } : pilots ? { 'base-1': pilotViews, 'pilot-1': pilotViews } : {
  default: [...joins, ['freight', 10464, 4944], ['service', 12240, 2304], ['park', 9360, 4992], ['works', 13224, 4704]],
  street: [['rail', 2460, 432], ['lots', 4788, 432]],
};

// Keep the same lot and first building for a matched geometry-only comparison.
async function hutField(name) {
  const { buildHut } = await import('../map/micro/strategies/hut.ts');
  const { chainBrief } = await import('../tests/helpers/chain-briefs.js');
  const { cellsOf } = await import('../tests/helpers/cells.js');
  const { createGenerationContext } = await import('../shared/map/context.ts');
  const { placeElement } = await import('../shared/map/element.ts');
  const context = createGenerationContext(1);
  const elbow = name === 'hut-elbow', side = elbow ? 33 : 30;
  const lot = elbow || name === 'hut-ring' ? {
    id: elbow ? 'elbow' : 'ring', seed: 7,
    cells: cellsOf(side, side, (x, y) => elbow ? x < 12 || y < 12 : x < 8 || x >= 22 || y < 8 || y >= 22),
    portals: [{ id: 'east', axis: 'v', x: side, y: 2, length: 3 }, { id: 'south', axis: 'h', x: 2, y: side, length: 3 }],
  } : {
    id: 'multi-hut', seed: 1, cells: cellsOf(32, 24),
    portals: [{ id: 'w', axis: 'v', x: 0, y: 8, length: 3 }, { id: 'e', axis: 'v', x: 32, y: 12, length: 3 }],
  };
  const start = performance.now();
  const result = buildHut(chainBrief({ ...lot, type: 'hut', cellSize: 48, parameters: { hutPilot: name !== 'hut-before' } }));
  if (yards) {
    const ms = Math.round(performance.now() - start);
    const { diagnoseRegion } = await import('../map/micro/diagnose.ts');
    const { portalStands } = await import('../map/micro/portals.ts');
    const { microMetrics } = await import('../map/micro/metrics.ts');
    const { createAccessMask, elementShapes, findRegionRoute } = await import('../map/micro/geometry.ts');
    const errors = diagnoseRegion(result);
    if (errors.length) throw new Error(errors.join('\n'));
    const mask = createAccessMask(result.brief), from = portalStands(result.brief)[0].points[0];
    const blockers = result.elements.flatMap(e => elementShapes(e));
    const radius = microMetrics({ cellSize: 48, bodyProfile: 'live' }).clearance.contestant;
    for (const site of result.loot) {
      if (site.kind || !findRegionRoute(mask, blockers, from, site, radius))
        throw new Error(`Expected reachable loose supply in ${name} at ${site.x},${site.y}`);
    }
    console.log({ name, ms, loot: result.loot.length, transfers: result.relinquished?.map(r => [r.from.type, r.to.type, r.cells.length]) });
  }
  // Keep both oversized arms inside the borrowed ground frame.
  const inset = elbow || name === 'hut-ring' ? 480 : 0;
  for (const e of result.elements) {
    placeElement(context, e.template, e.x + 1880 - inset, e.y + 2000 - inset, { nodeId: 'field', locked: false });
  }
  // Borrow the live frame and off-camera objective metadata for the production scene.
  const frame = JSON.parse(await readFile('test-results/issue-1837/pilot-3.json', 'utf8'));
  return { ...frame, ...context.map, width: frame.width, height: frame.height, appearance: {}, containers: [], physicsProps: [] };
}

const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
try {
  console.log('Chrome', browser.version());
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/geometry-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0">
      <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
      <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>`,
  }));
  for (const [name, cameras] of Object.entries(views)) {
    const map = name.startsWith('hut-') ? await hutField(name) : JSON.parse(await readFile(`${folder}/${name}.json`, 'utf8'));
    const bodies = pilots ? map.containers.map(c => ({
      ...containerBody(c), owner: { kind: 'container', variant: c.kind, opened: false },
    })) : [];
    await page.goto(`${base}/geometry-fixture`);
    await page.evaluate(async ({ map, viewport, zoom, bodies, items, start, witness }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const state = { tick: 1, players: [], gates: map.gates, items, bodies, traps: [], projectiles: [], effects: [] };
      if (witness) state.players.push({ id: 'visitor', name: '', role: 'contestant', x: 7632, y: 2350,
        heading: 0, status: 'active', hp: 100, maxHp: 100 });
      // Start at the first shot so the readiness check never waits on abandoned origin tiles.
      const [, x, y] = start;
      const fixture = window.fixture = { camera: { x, y, zoom } };
      const scene = makeArenaScene({
        sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'self',
        palette: () => 'signature', directed: () => true, follow: () => fixture.eye, replay: () => false,
        director: { step() {}, viewer: () => fixture.eye, fog: () => !!fixture.eye, followId: () => fixture.eye?.id, frame: () => fixture.camera },
        onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
      });
      fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true },
        render: { preserveDrawingBuffer: true }, scene });
    }, { map, viewport, zoom, bodies, start: cameras[0], witness: salvage && name === 'pilot-1', items: pilots ? map.items : [] });
    await page.waitForFunction(() => window.fixture.scene?.ready);
    console.log(name, await page.evaluate(() => {
      const { drawings, shadows } = window.fixture.scene.tileCache;
      return { baseDrawings: drawings.length, zoomSensitive: drawings.filter(d => d.wall).length, shadows: shadows.length };
    }));
    for (const [view, x, y] of cameras) {
      const follow = (salvage && ['office', 'crane', 'under'].includes(view)) || freight || view === 'landing' || view === 'approach';
      await page.evaluate(({ x, y, follow }) => {
        Object.assign(window.fixture.camera, { x, y });
        window.fixture.eye = follow ? { x, y, id: 'observer', role: 'contestant' } : null;
      }, { x, y, follow });
      await page.waitForFunction(({ position, pilot }) => {
        const { scene, camera } = window.fixture;
        const view = scene.cameraView();
        if (view.x !== camera.x || view.y !== camera.y || view.zoom !== camera.zoom) return false;
        if (position) {
          if (!scene.eye || Math.hypot(scene.eye.x - camera.x, scene.eye.y - camera.y) > 1) return false;
          if (pilot && (position === 'crane' || position === 'under')) {
            const boom = scene.covers.find(c => c.group.layer === 'canopy' && Math.abs(c.x - 7632) < 48 && Math.abs(c.y - 2410) < 96);
            if (!boom || boom.group.alpha !== (position === 'crane' ? .8 : .4)) return false;
          } else if (pilot && position === 'office') {
            const roof = scene.covers.find(c => c.x === 8784 && c.y === 2136);
            if (!roof || roof.group.alpha !== 1) return false;
          } else if (!['office', 'under', 'crane'].includes(position)) {
            const roof = position === 'landing' || position === 'approach'
              ? scene.covers.find(c => c.x === 10968 && c.y === 6720)
              : scene.covers.find(c => c.x === 6192 && c.y === 2736);
            if (roof?.group.alpha !== (position === 'outside' || position === 'approach' ? 1 : 0)) return false;
          }
        } else if (scene.covers.some(cover => cover.group.alpha !== cover.revealedAlpha)) return false;
        const { tiles, overheadTiles, groups } = scene.tileCache;
        const ready = tile => tile.empty || tile.resolution > 0;
        // TileCache only queues overhead art for visible groups.
        return tiles.size > 0 && [...tiles.values()].every(ready)
          && [...overheadTiles.values()].every(tile => !groups.get(tile.group).visible || ready(tile));
      }, { position: follow ? view : null, pilot: salvage && name === 'pilot-1' });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const prefix = yards ? `yard-${zoom}` : pilots ? `pilot-${zoom}` : '42.98-join';
      await page.screenshot({ path: `${folder}/${prefix}-${name}-${view}.png`, clip });
    }
  }
  if (pilots && !huts) {
    const sheets = freight ? ['freight'] : (salvage ? salvageViews : pilotViews).map(([view]) => view);
    for (const view of sheets) {
      const prefix = folder + '/pilot-' + zoom + '-';
      const files = freight ? approach.map(([position]) => 'pilot-1-' + position)
        : Object.keys(views).map(name => name + '-' + view);
      const frames = await Promise.all(files.map(async file =>
        'data:image/png;base64,' + (await readFile(prefix + file + '.png')).toString('base64')));
      const sheet = await page.evaluate(async ({ frames, view, zoom, clip }) => {
        const canvas = document.createElement('canvas');
        const step = clip.height + 44;
        canvas.width = clip.width;
        canvas.height = step * frames.length;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#142230';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.font = 'bold 21px sans-serif';
        ctx.fillStyle = '#f3e9cd';
        const labels = ['office', 'crane', 'under', 'step', 'cars', 'fence'].includes(view) ? ['Park', 'Junkyard / Refuse']
          : view === 'freight' ? ['Approach', 'Threshold', 'Inside']
          : view === 'yard' ? ['Market', 'Shipyard'] : ['Cover', 'Ambient cover'];
        for (const [i, src] of frames.entries()) {
          const image = new Image();
          image.src = src;
          await image.decode();
          ctx.fillText(labels[i] + '    /    seed 1    /    ' + zoom + 'x', 18, step * i + 29);
          ctx.drawImage(image, 0, step * i + 44);
        }
        return canvas.toDataURL().split(',')[1];
      }, { frames, view, zoom, clip });
      await writeFile(prefix + view + '.png', Buffer.from(sheet, 'base64'));
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await close();
}
